import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, verify } from "node:crypto";
import { spawn } from "node:child_process";
import dns from "node:dns/promises";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";

import {
  REMOTE_MCP_CLIENT_METADATA_ID,
  RemoteMcpOAuthError,
  connectRemoteMcpOAuth,
  discoverRemoteMcpOAuth,
  oauthHttpJson,
  parseRemoteMcpBearerChallenge,
  refreshRemoteMcpOAuth,
} from "../host-runtime/scripts/trelio-remote-mcp-oauth.mjs";
import {
  loadPersonalCredential, forgetPersonalCredential, createHarnessConnection,
  executeRemoteMcpTool, RemoteMcpHostError, remoteMcpHttpRequest, resolveSafeRemoteMcpEndpoint,
} from "../host-runtime/scripts/trelio-remote-mcp.mjs";
import { BrowserOpenError, withWorkspaceExecutionProfile, writePrivateJsonFile, readPrivateJsonFile } from "../host-runtime/scripts/trelio-workspace.mjs";
import { createRemoteMcpOAuthVault } from "../host-runtime/scripts/trelio-remote-mcp-oauth-vault.mjs";

const config = {
  endpoint: "https://dodo-service.example.com/mcp",
};

const callbackConfig = { ...config, authentication: { scopes: ["synthetic:read", "synthetic:write"] } };
const issuer = new URL(config.endpoint).origin;
const createOAuthTransport = (onToken = () => assert.fail("нельзя обменивать code после отказа")) => async (url, request) => {
  if (url.endsWith("/.well-known/oauth-authorization-server")) return { statusCode: 200, body: {
    issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`,
    registration_endpoint: `${issuer}/register`, code_challenge_methods_supported: ["S256"],
  } };
  if (url.endsWith("/register")) return { statusCode: 201, body: {
    client_id: "synthetic-client", token_endpoint_auth_method: "none",
    redirect_uris: JSON.parse(request.body).redirect_uris,
  } };
  if (url.endsWith("/token")) return onToken(request);
  assert.fail("неожиданный synthetic OAuth endpoint");
};
const requestCallback = (url, headers = {}) => new Promise((resolve, reject) => {
  const request = http.get(url, { headers, agent: false }, (response) => {
    response.resume();
    response.on("end", () => resolve(response.statusCode));
  });
  request.on("error", reject);
});
const assertListenerClosed = async (callback) => {
  assert.ok(callback);
  await new Promise((resolve, reject) => {
    const socket = net.connect({ host: "127.0.0.1", port: Number(callback.port) });
    socket.once("connect", () => {
      socket.destroy();
      reject(new Error("OAuth callback listener остался открыт"));
    });
    socket.once("error", (error) => error.code === "ECONNREFUSED" ? resolve() : reject(error));
    socket.setTimeout(1_000, () => {
      socket.destroy();
      reject(new Error("проверка закрытого callback не завершилась"));
    });
  });
};

test("fixed native OAuth profiles reject unknown IDs and resources before I/O", async () => {
  const nativeEndpoint = "https://trelio.ru/mcp";
  const multiToolClient = "trelio_multitool_agent_workspaces_v1";
  const unexpectedIO = () => assert.fail("invalid fixed profiles must fail before discovery or browser launch");
  for (const [endpoint, resource, publicClientId] of [
    [nativeEndpoint, nativeEndpoint, "unregistered-native-client"],
    [config.endpoint, config.endpoint, multiToolClient],
    [nativeEndpoint, null, multiToolClient],
    [nativeEndpoint, "https://trelio.ru/mcp/other", multiToolClient],
  ]) {
    await assert.rejects(connectRemoteMcpOAuth({ ...callbackConfig, endpoint }, {
      publicClientId, resource, httpJson: unexpectedIO, openBrowserFn: unexpectedIO,
    }), { code: "REMOTE_MCP_OAUTH_PROFILE_INVALID" });
  }
});

test("static Remote MCP client uses the same loopback and PKCE flow without DCR", async () => {
  const staticConfig = {
    ...config,
    authentication: { type: "oauth2_pkce", clientRegistration: "static", clientId: "kb_public_client", scopes: ["kb:read"] },
  };
  const metadata = {
    issuer,
    authorization_endpoint: `${issuer}/oauth/authorize`,
    token_endpoint: `${issuer}/oauth/token`,
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
  };
  let authorize;
  const grants = [];
  const httpJson = async (url, request) => {
    if (url.endsWith("/.well-known/oauth-authorization-server")) return { statusCode: 200, body: metadata };
    assert.equal(url, metadata.token_endpoint, "the provider does not publish a registration endpoint");
    const body = new URLSearchParams(request.body);
    assert.equal(body.get("client_id"), staticConfig.authentication.clientId);
    assert.equal(body.get("resource"), staticConfig.endpoint);
    assert.equal(body.has("client_secret"), false);
    const grant = body.get("grant_type");
    grants.push(grant);
    if (grant === "authorization_code") {
      assert.equal(body.get("redirect_uri"), authorize.searchParams.get("redirect_uri"));
      assert.equal(createHash("sha256").update(body.get("code_verifier")).digest("base64url"),
        authorize.searchParams.get("code_challenge"));
    } else {
      assert.equal(body.get("refresh_token"), "synthetic-refresh");
    }
    return { statusCode: 200, body: {
      token_type: "Bearer", access_token: "synthetic-access", refresh_token: "synthetic-refresh", expires_in: 3600,
    } };
  };
  const session = await connectRemoteMcpOAuth(staticConfig, {
    httpJson,
    openBrowserFn: async (url) => {
      authorize = new URL(url);
      assert.equal(authorize.origin + authorize.pathname, metadata.authorization_endpoint);
      assert.equal(authorize.searchParams.get("client_id"), staticConfig.authentication.clientId);
      assert.equal(authorize.searchParams.get("resource"), staticConfig.endpoint);
      assert.equal(authorize.searchParams.get("code_challenge_method"), "S256");
      const callback = new URL(authorize.searchParams.get("redirect_uri"));
      assert.equal(callback.hostname, "127.0.0.1");
      assert.equal(callback.pathname, "/callback");
      callback.searchParams.set("state", authorize.searchParams.get("state"));
      callback.searchParams.set("code", "synthetic-authorization-code");
      callback.searchParams.set("iss", issuer);
      assert.equal(await requestCallback(callback), 200);
    },
  });
  await assertListenerClosed(new URL(authorize.searchParams.get("redirect_uri")));
  await refreshRemoteMcpOAuth(staticConfig, session, { httpJson });
  await assert.rejects(refreshRemoteMcpOAuth(staticConfig, { ...session, clientId: "other-client" }, { httpJson }),
    { code: "REMOTE_MCP_OAUTH_RECONNECT_REQUIRED" });
  assert.deepEqual(grants, ["authorization_code", "refresh_token"]);
  await assert.rejects(discoverRemoteMcpOAuth(staticConfig, {
    httpJson: async () => ({ statusCode: 404, body: null }),
  }), { code: "REMOTE_MCP_OAUTH_METADATA_INVALID" });
  await assert.rejects(discoverRemoteMcpOAuth(staticConfig, {
    httpJson: async () => ({ statusCode: 200, body: { ...metadata, token_endpoint_auth_methods_supported: ["client_secret_post"] } }),
  }), { code: "REMOTE_MCP_OAUTH_METADATA_INVALID" });
});

test("confidential clients authenticate only at the pinned token endpoint, including during step-up and refresh", async (t) => {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const pem = privateKey.export({ type: "pkcs8", format: "pem" });
  const secret = "synthetic:secret +";
  for (const method of ["client_secret_basic", "client_secret_post", "private_key_jwt"]) {
    await t.test(method, async () => {
      const fixed = { ...config, authentication: {
        type: "oauth2_pkce", clientRegistration: "static", tokenEndpointAuthMethod: method,
        clientId: "test-client", clientIssuer: issuer, scopes: ["read"], optionalScopes: ["extra"],
        ...(method === "private_key_jwt" ? { clientKeyId: "test-key" } : {}),
      } };
      const credential = method === "private_key_jwt" ? pem : secret;
      const tokenEndpoint = `${issuer}/token`;
      const grants = [], assertionIds = [];
      const httpJson = async (url, request) => {
        if (request.method !== "POST") {
          assert.equal(request.authorization, undefined);
          assert.equal(request.body, undefined);
          return { statusCode: 200, body: {
            issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: tokenEndpoint,
            code_challenge_methods_supported: ["S256"], token_endpoint_auth_methods_supported: [method],
            token_endpoint_auth_signing_alg_values_supported: ["ES256"],
          } };
        }
        assert.equal(url, tokenEndpoint, "there is no registration or secret delivery to the browser");
        const form = new URLSearchParams(request.body);
        assert.equal(form.get("resource"), fixed.endpoint);
        grants.push(form.get("grant_type"));
        if (method === "client_secret_basic") {
          assert.equal(Buffer.from(request.authorization.slice(6), "base64").toString("utf8"), "test-client:synthetic%3Asecret+%2B");
          assert.equal(form.has("client_secret") || form.has("client_id"), false);
        } else {
          assert.equal(request.authorization, undefined);
          assert.equal(form.get("client_id"), "test-client");
          if (method === "client_secret_post") assert.equal(form.get("client_secret"), secret);
          else {
            assert.equal(form.has("client_secret"), false);
            assert.equal(form.get("client_assertion_type"), "urn:ietf:params:oauth:client-assertion-type:jwt-bearer");
            const [head, body, signature] = form.get("client_assertion").split(".");
            const decode = (value) => JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
            assert.deepEqual(decode(head), { alg: "ES256", typ: "JWT", kid: "test-key" });
            const claims = decode(body);
            assert.equal(claims.aud, tokenEndpoint);
            assert.equal(claims.iss, "test-client");
            assert.equal(claims.sub, "test-client");
            assert.equal(claims.exp - claims.iat, 60);
            assert.ok(verify("sha256", Buffer.from(`${head}.${body}`), {
              key: publicKey, dsaEncoding: "ieee-p1363",
            }, Buffer.from(signature, "base64url")));
            assertionIds.push(claims.jti);
          }
        }
        return { statusCode: 200, body: {
          token_type: "Bearer", access_token: "synthetic-access", refresh_token: "synthetic-refresh",
          expires_in: 3600, scope: "read extra",
        } };
      };
      const connect = (additionalScopes) => connectRemoteMcpOAuth(fixed, {
        additionalScopes, clientCredential: credential, httpJson,
        openBrowserFn: async (startUrl) => {
          const authorize = new URL(startUrl);
          assert.equal(authorize.searchParams.get("scope"), "read extra");
          for (const field of ["client_secret", "client_assertion"]) assert.equal(authorize.searchParams.has(field), false);
          const callback = new URL(authorize.searchParams.get("redirect_uri"));
          callback.searchParams.set("state", authorize.searchParams.get("state"));
          callback.searchParams.set("code", "synthetic-code");
          assert.equal(await requestCallback(callback), 200);
        },
      });
      await assert.rejects(connect(["not-allowed"]), { code: "REMOTE_MCP_OAUTH_SCOPE_MISMATCH" });
      const session = await connect(["extra"]);
      assert.deepEqual(session.requestedScopes, ["read", "extra"]);
      await refreshRemoteMcpOAuth(fixed, session, { httpJson });
      assert.deepEqual(grants, ["authorization_code", "refresh_token"]);
      assert.equal(new Set(assertionIds).size, assertionIds.length);
    });
  }
});

test("OAuth opener failure and cancellation close the exact loopback listener", async (t) => {
  for (const cancel of [false, true]) {
    await t.test(cancel ? "cancel during browser handoff" : "opener failure", async () => {
      const controller = new AbortController();
      let callback;
      await assert.rejects(connectRemoteMcpOAuth(callbackConfig, {
        signal: controller.signal, httpJson: createOAuthTransport(),
        openBrowserFn: async (url) => {
          callback = new URL(new URL(url).searchParams.get("redirect_uri"));
          if (cancel) controller.abort();
          throw new Error(url);
        },
      }), (error) => {
        assert.equal(error.code, cancel ? "REMOTE_MCP_OAUTH_CANCELLED" : "REMOTE_MCP_OAUTH_BROWSER_OPEN_FAILED");
        assert.ok(!error.message.includes("state="));
        assert.equal(error.cause, undefined);
        return true;
      });
      await assertListenerClosed(callback);
    });
  }
});

test("OAuth cancellation while waiting closes the exact loopback listener", async () => {
  const controller = new AbortController();
  let callback;
  await assert.rejects(connectRemoteMcpOAuth(callbackConfig, {
    signal: controller.signal, httpJson: createOAuthTransport(),
    openBrowserFn: async (url) => {
      callback = new URL(new URL(url).searchParams.get("redirect_uri"));
      setImmediate(() => controller.abort());
    },
  }), (error) => error.code === "REMOTE_MCP_OAUTH_CANCELLED");
  await assertListenerClosed(callback);
});

test("OAuth callback timeout closes the listener without exchanging a code", async (t) => {
  let callback;
  try {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    await assert.rejects(connectRemoteMcpOAuth(callbackConfig, {
      httpJson: createOAuthTransport(),
      openBrowserFn: async (url) => {
        callback = new URL(new URL(url).searchParams.get("redirect_uri"));
        // Виртуализируем только JS timer; сам loopback server настоящий.
        setImmediate(() => t.mock.timers.tick(10 * 60 * 1_000));
      },
    }), { code: "REMOTE_MCP_OAUTH_TIMEOUT", oauthStage: "browser_confirmation" });
  } finally {
    t.mock.timers.reset();
  }
  await assertListenerClosed(callback);
});

test("OAuth timeout after the browser confirmation identifies token exchange without replay", async () => {
  let callback, exchanges = 0;
  await assert.rejects(connectRemoteMcpOAuth(callbackConfig, {
    httpJson: createOAuthTransport(() => {
      exchanges++;
      throw new RemoteMcpOAuthError("REMOTE_MCP_OAUTH_TIMEOUT", "Synthetic network timeout");
    }),
    openBrowserFn: async url => {
      const start = new URL(url);
      callback = new URL(start.searchParams.get("redirect_uri"));
      callback.searchParams.set("state", start.searchParams.get("state"));
      callback.searchParams.set("code", "synthetic-authorization-code");
      assert.equal(await requestCallback(callback), 200);
    },
  }), {
    code: "REMOTE_MCP_OAUTH_TIMEOUT",
    oauthStage: "token_exchange",
    message: /Подтверждение из браузера получено/u,
  });
  assert.equal(exchanges, 1);
  await assertListenerClosed(callback);
});

test("a slow OAuth metadata GET keeps its first attempt and honours caller cancellation", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const started = Promise.withResolvers();
  const controller = new AbortController();
  let calls = 0;
  const pending = discoverRemoteMcpOAuth(callbackConfig, {
    signal: controller.signal,
    httpJson: async (_url, { signal }) => {
      calls++;
      started.resolve(signal);
      return new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
    },
  });
  const active = await started.promise;
  t.mock.timers.tick(29_999);
  assert.equal(active.aborted, false);
  const cancelled = new Error("synthetic cancellation");
  controller.abort(cancelled);
  await assert.rejects(pending, error => error === cancelled);
  assert.equal(active.aborted, true);
  assert.equal(calls, 1);
});

test("only the pinned OAuth metadata GET is retried and stops after three attempts", async () => {
  const requests = [];
  let failAlways = false;
  const options = { httpJson: async (url, request) => {
    requests.push([url, request.method ?? "GET"]);
    if (failAlways || requests.length < 3) {
      throw new RemoteMcpOAuthError("REMOTE_MCP_OAUTH_TIMEOUT", "Synthetic network timeout");
    }
    return createOAuthTransport()(url, request);
  } };
  const expected = [`${issuer}/.well-known/oauth-authorization-server`, "GET"];
  assert.equal((await discoverRemoteMcpOAuth(callbackConfig, options)).issuer, issuer);
  assert.deepEqual(requests.splice(0), [expected, expected, expected]);
  failAlways = true;
  await assert.rejects(discoverRemoteMcpOAuth(callbackConfig, options), { code: "REMOTE_MCP_OAUTH_TIMEOUT" });
  assert.deepEqual(requests, [expected, expected, expected]);
});

for (const nativeClient of ["codex", "kimi-work", "multitool", "deepseek-harness", "mimo-desktop", "minimax-code", "opencode-desktop",
  "claude-code", "cursor", "antigravity"]) {
  test(`${nativeClient}: manual fallback survives the tool result and resumes the exact OAuth attempt`, async t => {
    let stored, authorization, opens = 0, exchanges = 0, writes = 0;
    let releaseToken;
    const tokenGate = new Promise(resolve => { releaseToken = resolve; });
    const fakeAddress = "240.0.0.42";
    t.mock.method(dns, "lookup", async hostname => {
      assert.ok(["trelio.ru", "fippo.to"].includes(hostname));
      return { address: fakeAddress, family: 4 };
    });
    const checkNativeEndpoint = async (url, resolveEndpoint) => {
      const { endpoint, address, family } = await resolveEndpoint(url);
      assert.equal(endpoint.href, url);
      assert.equal(address, fakeAddress);
      assert.equal(family, 4);
    };
    const httpJson = async (url, request = {}, { resolveEndpoint }) => {
      // Exercise the resolver that production supplies to OAuth discovery,
      // registration and exchange. Only the DNS answer and HTTP peer are fake.
      await checkNativeEndpoint(url, resolveEndpoint);
      if (url === "https://fippo.to/.well-known/oauth-protected-resource") {
        return { body: { resource: "https://fippo.to/mcp", authorization_servers: ["https://fippo.to"] } };
      }
      if (url.startsWith("https://trelio.ru/")) return { body: { issuer: "https://trelio.ru", scopes_supported: ["mcp:read", "mcp:workspaces:read", "mcp:workspaces:write", "mcp:secrets:read", "mcp:secrets:checkout", "mcp:secrets:write", "mcp:tasks:create", "mcp:comments:create"] } };
      if (url.includes(".well-known")) return { body: { issuer: "https://fippo.to",
        authorization_endpoint: "https://fippo.to/oauth/authorize", token_endpoint: "https://fippo.to/oauth/token",
        registration_endpoint: "https://fippo.to/oauth/register", code_challenge_methods_supported: ["S256"],
        scopes_supported: ["mcp:read", "mcp:workspaces:read", "mcp:workspaces:write", "mcp:secrets:read", "mcp:secrets:checkout", "mcp:secrets:write", "mcp:tasks:create", "mcp:comments:create"] } };
      if (url.endsWith("/register")) return { body: { client_id: "synthetic-native", token_endpoint_auth_method: "none",
        redirect_uris: JSON.parse(request.body).redirect_uris } };
      assert.equal(url, "https://fippo.to/oauth/token");
      exchanges++;
      const params = new URLSearchParams(request.body);
      assert.equal(params.get("resource"), "https://fippo.to/mcp");
      assert.equal(params.get("code"), "synthetic-manual-code");
      assert.equal(createHash("sha256").update(params.get("code_verifier")).digest("base64url"), authorization.searchParams.get("code_challenge"));
      await tokenGate;
      return { body: { token_type: "Bearer", access_token: "synthetic-private-token", expires_in: 3600 } };
    };
    // Also exercise a real PKCE browser handoff with an installed profile.
    // Only the old cell exists before the first callback and token exchange.
    const original = { issuer: "https://trelio.ru", accessToken: "synthetic-legacy", expiresAt: Date.now() + 3600_000 };
    const connection = createHarnessConnection({ nativeClient, httpJson,
      vault: {
        read: async (_origin, key) => key.fixedCodexGrant?.resource === "https://trelio.ru/mcp" ? original : stored,
        write: async (_origin, _identity, value) => { stored = value; writes++; },
      },
      connectOAuth: (config, options) => connectRemoteMcpOAuth(config, { ...options, httpJson,
        openBrowserFn: async url => {
          opens++; authorization = new URL(url);
          throw new BrowserOpenError("safe diagnostic", { stage: "shell_execute", nativeCode: 5, exitCode: 1 });
        } }),
      httpRequest: async ({ config, payload }, { resolveEndpoint }) => {
        assert.equal(config.endpoint, "https://fippo.to/mcp");
        await checkNativeEndpoint(config.endpoint, resolveEndpoint);
        await assert.rejects(resolveEndpoint("https://other.example/mcp"), { code: "REMOTE_MCP_ENDPOINT_BLOCKED" });
        return { message: { jsonrpc: "2.0", id: payload.id,
          result: { protocolVersion: "2025-03-26" } } };
      },
    });
    const tool = new AbortController();
    try {
      const pending = await connection.connect(tool.signal, true);
      assert.equal(pending.status, "awaiting_authorization");
      assert.equal(pending.connected, false);
      assert.equal(pending.authorizationUrl, authorization.href);
      assert.equal(authorization.origin, "https://fippo.to");
      assert.equal(authorization.searchParams.get("resource"), "https://fippo.to/mcp");
      assert.doesNotMatch(authorization.href, /trelio/i);
      if (nativeClient === "multitool") {
        assert.deepEqual(authorization.searchParams.get("scope").split(" ").sort(),
          ["mcp:comments:create", "mcp:read", "mcp:secrets:checkout", "mcp:secrets:read", "mcp:secrets:write",
            "mcp:tasks:create", "mcp:workspaces:read", "mcp:workspaces:write"]);
      }
      assert.equal(pending.browser.nativeCode, 5);
      assert.ok(Date.parse(pending.expiresAt) > Date.now() + 590_000);
      tool.abort(); // The completed call no longer owns the live listener.
      assert.deepEqual(await connection.connect(undefined, true), pending);
      assert.deepEqual(await connection.connect(), pending);
      assert.equal(opens, 1); assert.equal(exchanges, 0); assert.equal(writes, 0);
      assert.ok(!JSON.stringify(pending).includes("code_verifier"));
      const callback = new URL(authorization.searchParams.get("redirect_uri"));
      callback.searchParams.set("state", authorization.searchParams.get("state"));
      callback.searchParams.set("code", "synthetic-manual-code");
      const forged = new URL(callback); forged.searchParams.set("state", "forged");
      assert.equal(await requestCallback(forged), 403);
      assert.equal(await requestCallback(callback), 200);
      const confirming = await connection.connect();
      assert.equal(confirming.status, "confirming_authorization");
      assert.equal(confirming.authorizationUrl, undefined);
      assert.equal(writes, 0);
      releaseToken();
      // Completion persists without a second tool call. Poll only after that
      // background pipeline has had a turn; it must not start OAuth again.
      for (let i = 0; i < 20 && !stored; i++) await new Promise(resolve => setImmediate(resolve));
      assert.equal(writes, 1);
      await new Promise(resolve => setImmediate(resolve));
      const result = await connection.connect(undefined, true);
      assert.equal(result.connected, true);
      assert.equal(result.authorizationUrl, undefined);
      assert.ok(!JSON.stringify(result).includes("synthetic-private-token"));
      assert.equal(opens, 1); assert.equal(exchanges, 1);
      await assertListenerClosed(callback);
      t.mock.timers.enable({ apis: ["setTimeout"] });
      const replacement = await connection.connect(undefined, true);
      t.mock.timers.tick(600_000);
      await new Promise(resolve => setImmediate(resolve));
      await assert.rejects(connection.connect(undefined, true), { code: "REMOTE_MCP_OAUTH_TIMEOUT" });
      t.mock.timers.reset();
      assert.equal(opens, 2, "checking an expired attempt reports its outcome before starting another");
      await assertListenerClosed(new URL(new URL(replacement.authorizationUrl).searchParams.get("redirect_uri")));
      const final = await connection.connect(undefined, true);
      await connection.close();
      await assertListenerClosed(new URL(new URL(final.authorizationUrl).searchParams.get("redirect_uri")));
      assert.equal(exchanges, 1); assert.equal(writes, 1);
    } finally { releaseToken(); await connection.close(); }
  });
}

test("manual OAuth keeps one deadline and closes on timeout or host cancellation", async t => {
  for (const cancel of [false, true]) await t.test(cancel ? "host closes" : "deadline expires", async t => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const controller = new AbortController();
    let handoff;
    const ready = new Promise(resolve => { handoff = resolve; });
    const completion = connectRemoteMcpOAuth(callbackConfig, {
      httpJson: createOAuthTransport(), signal: controller.signal,
      openBrowserFn: async () => { throw new BrowserOpenError("safe", { stage: "spawn", causeCode: "ENOENT" }); },
      onManualAuthorization: handoff,
    });
    const pending = await ready;
    const callback = new URL(new URL(pending.authorizationUrl).searchParams.get("redirect_uri"));
    if (cancel) controller.abort(); else t.mock.timers.tick(600_000);
    await assert.rejects(completion, error => {
      assert.equal(error.code, cancel ? "REMOTE_MCP_OAUTH_CANCELLED" : "REMOTE_MCP_OAUTH_TIMEOUT");
      if (!cancel) assert.equal(error.browser.causeCode, "ENOENT");
      assert.ok(!JSON.stringify(error).includes("state="));
      return true;
    });
    t.mock.timers.reset();
    await assertListenerClosed(callback);
  });
});

test("a callback that beats a slow opener completes without publishing a stale manual URL", async () => {
  let callback;
  const session = await connectRemoteMcpOAuth(callbackConfig, {
    httpJson: createOAuthTransport(() => ({ body: { token_type: "Bearer", access_token: "synthetic-race", expires_in: 3600 } })),
    onManualAuthorization: () => assert.fail("callback already consumed"),
    openBrowserFn: async (url, { signal }) => {
      const start = new URL(url); callback = new URL(start.searchParams.get("redirect_uri"));
      callback.searchParams.set("state", start.searchParams.get("state")); callback.searchParams.set("code", "synthetic-code");
      const closed = new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Error("helper stopped")), { once: true }));
      void requestCallback(callback).catch(() => {});
      return closed;
    },
  });
  assert.equal(session.accessToken, "synthetic-race");
  await assertListenerClosed(callback);
});

test("OAuth callback rejects forged state, duplicate fields and wrong host before PKCE exchange", async () => {
  let authorization;
  let callback;
  let tokenCalls = 0;
  const session = await connectRemoteMcpOAuth(callbackConfig, {
    httpJson: createOAuthTransport((request) => {
      tokenCalls += 1;
      const body = new URLSearchParams(request.body);
      assert.equal(body.get("code"), "synthetic-code");
      assert.equal(body.get("redirect_uri"), authorization.searchParams.get("redirect_uri"));
      assert.equal(createHash("sha256").update(body.get("code_verifier")).digest("base64url"),
        authorization.searchParams.get("code_challenge"));
      assert.equal(authorization.searchParams.get("code_challenge_method"), "S256");
      assert.equal(authorization.searchParams.get("scope"), "synthetic:read synthetic:write");
      return { statusCode: 200, body: {
        token_type: "Bearer", access_token: "synthetic-access-token", expires_in: 3_600,
      } };
    }),
    openBrowserFn: async (url) => {
      authorization = new URL(url);
      callback = new URL(authorization.searchParams.get("redirect_uri"));
      callback.searchParams.set("state", authorization.searchParams.get("state"));
      callback.searchParams.set("code", "synthetic-code");
      callback.searchParams.set("iss", issuer);
      const forged = new URL(callback);
      forged.searchParams.set("state", "forged-state");
      assert.equal(await requestCallback(forged), 403);
      for (const field of ["state", "code", "iss"]) {
        const duplicate = new URL(callback);
        duplicate.searchParams.append(field, duplicate.searchParams.get(field));
        assert.equal(await requestCallback(duplicate), 403);
      }
      assert.equal(await requestCallback(callback, { host: "other.example.test" }), 403);
      assert.equal(await requestCallback(callback), 200);
    },
  });
  assert.equal(session.accessToken, "synthetic-access-token");
  assert.equal(tokenCalls, 1);
  await assertListenerClosed(callback);
});

test("OAuth callback issuer mismatch closes the listener without exchanging a code", async () => {
  let callback;
  await assert.rejects(connectRemoteMcpOAuth(callbackConfig, {
    httpJson: createOAuthTransport(),
    openBrowserFn: async (url) => {
      const authorization = new URL(url);
      callback = new URL(authorization.searchParams.get("redirect_uri"));
      callback.searchParams.set("state", authorization.searchParams.get("state"));
      callback.searchParams.set("code", "synthetic-code");
      callback.searchParams.set("iss", "https://other.example.test");
      assert.equal(await requestCallback(callback), 403);
    },
  }), (error) => error.code === "REMOTE_MCP_OAUTH_ISSUER_MISMATCH");
  await assertListenerClosed(callback);
});

test("OAuth metadata cannot move the host to another authorization origin", async () => {
  await assert.rejects(() => discoverRemoteMcpOAuth(config, {
    httpJson: async () => ({ statusCode: 200, body: {
      issuer: "https://dodo-service.example.com",
      authorization_endpoint: "https://other.example.com/authorize",
      token_endpoint: "https://dodo-service.example.com/token",
      registration_endpoint: "https://dodo-service.example.com/register",
    } }),
  }), (error) => error.code === "REMOTE_MCP_OAUTH_ORIGIN_BLOCKED");
});

test("Remote MCP connects and refreshes with the separate issuer advertised for its resource", async () => {
  const providerIssuer = "https://login.example.com/tenant";
  const authorizationEndpoint = "https://login.example.com/authorize";
  const tokenEndpoint = "https://login.example.com/token";
  const providerConfig = {
    ...config,
    authentication: { type: "oauth2_pkce", clientRegistration: "static", clientId: "provider-client", scopes: ["catalog:read"] },
  };
  const resourceMetadata = `${issuer}/.well-known/oauth-protected-resource/mcp`;
  const grants = [];
  let advertisedIssuers = [providerIssuer];
  const httpJson = async (url, request) => {
    if (url === `${issuer}/.well-known/oauth-authorization-server`) {
      throw new RemoteMcpOAuthError("REMOTE_MCP_OAUTH_REJECTED", "HTTP 403");
    }
    if (url === resourceMetadata) return { statusCode: 200, body: {
      resource: config.endpoint, authorization_servers: advertisedIssuers,
    } };
    if (url === "https://login.example.com/.well-known/oauth-authorization-server/tenant") {
      return { statusCode: 200, body: {
        issuer: providerIssuer, authorization_endpoint: authorizationEndpoint, token_endpoint: tokenEndpoint,
        code_challenge_methods_supported: ["S256"], token_endpoint_auth_methods_supported: ["none"],
      } };
    }
    assert.equal(url, tokenEndpoint, "token requests must stay with the advertised issuer");
    const form = new URLSearchParams(request.body);
    assert.equal(form.get("resource"), config.endpoint);
    assert.equal(form.get("client_id"), providerConfig.authentication.clientId);
    grants.push(form.get("grant_type"));
    return { statusCode: 200, body: {
      token_type: "Bearer", access_token: "synthetic-cross-origin", refresh_token: "synthetic-refresh", expires_in: 3600,
    } };
  };
  const session = await connectRemoteMcpOAuth(providerConfig, {
    httpJson, resourceDiscovery: true,
    openBrowserFn: async (url) => {
      const authorize = new URL(url);
      assert.equal(authorize.origin + authorize.pathname, authorizationEndpoint);
      assert.equal(authorize.searchParams.get("resource"), config.endpoint);
      const callback = new URL(authorize.searchParams.get("redirect_uri"));
      callback.searchParams.set("state", authorize.searchParams.get("state"));
      callback.searchParams.set("code", "synthetic-authorization-code");
      callback.searchParams.set("iss", providerIssuer);
      assert.equal(await requestCallback(callback), 200);
    },
  });
  assert.equal(session.issuer, providerIssuer);
  assert.equal(session.resource, config.endpoint);
  advertisedIssuers = ["https://new-login.example.com", providerIssuer];
  await refreshRemoteMcpOAuth(providerConfig, session, { httpJson });
  advertisedIssuers = ["https://new-login.example.com"];
  await assert.rejects(refreshRemoteMcpOAuth(providerConfig, session, { httpJson }),
    { code: "REMOTE_MCP_OAUTH_ISSUER_MISMATCH" });
  assert.deepEqual(grants, ["authorization_code", "refresh_token"]);
});

test("Remote MCP uses the published client document for OAuth without registration", async (t) => {
  const document = JSON.parse(await readFile(
    new URL("../docs/remote-mcp-client-metadata.json", import.meta.url), "utf8",
  ));
  assert.equal(document.client_id, REMOTE_MCP_CLIENT_METADATA_ID);
  assert.equal(document.application_type, "native");
  assert.equal(document.token_endpoint_auth_method, "none");
  const dynamicConfig = {
    ...config,
    authentication: { type: "oauth2_pkce", clientRegistration: "dynamic", scopes: ["catalog:read"] },
  };
  for (const providerIssuer of [issuer, "https://login.example.com/tenant"]) {
    await t.test(providerIssuer === issuer ? "same origin" : "advertised issuer", async () => {
      const { origin, pathname } = new URL(providerIssuer);
      const metadataUrl = `${origin}/.well-known/oauth-authorization-server${pathname === "/" ? "" : pathname}`;
      const tokenEndpoint = `${origin}/token`;
      const metadata = {
        issuer: providerIssuer,
        authorization_endpoint: `${origin}/authorize`,
        token_endpoint: tokenEndpoint,
        client_id_metadata_document_supported: true,
        code_challenge_methods_supported: ["S256"],
      };
      let authorize;
      const grants = [];
      const httpJson = async (url, request) => {
        if (url === metadataUrl) return { statusCode: 200, body: metadata };
        if (url === `${issuer}/.well-known/oauth-authorization-server`) return { statusCode: 404 };
        if (url === `${issuer}/.well-known/oauth-protected-resource/mcp`) return { statusCode: 200, body: {
          resource: config.endpoint, authorization_servers: [providerIssuer],
        } };
        assert.equal(url, tokenEndpoint, "the only POSTs are to the issuer's token endpoint");
        const form = new URLSearchParams(request.body);
        assert.equal(form.get("client_id"), document.client_id);
        assert.equal(form.get("resource"), config.endpoint);
        assert.equal(form.has("client_secret"), false);
        const grant = form.get("grant_type");
        grants.push(grant);
        if (grant === "authorization_code") {
          assert.equal(form.get("redirect_uri"), authorize.searchParams.get("redirect_uri"));
          assert.equal(createHash("sha256").update(form.get("code_verifier")).digest("base64url"),
            authorize.searchParams.get("code_challenge"));
        } else {
          assert.equal(form.get("refresh_token"), "synthetic-refresh");
        }
        return { statusCode: 200, body: {
          token_type: "Bearer", access_token: "synthetic-access", refresh_token: "synthetic-refresh", expires_in: 3600,
        } };
      };
      const session = await connectRemoteMcpOAuth(dynamicConfig, {
        httpJson, resourceDiscovery: true,
        openBrowserFn: async (url) => {
          authorize = new URL(url);
          assert.equal(authorize.searchParams.get("client_id"), document.client_id);
          assert.equal(authorize.searchParams.get("resource"), config.endpoint);
          assert.equal(authorize.searchParams.get("scope"), "catalog:read");
          assert.equal(authorize.searchParams.get("code_challenge_method"), "S256");
          const callback = new URL(authorize.searchParams.get("redirect_uri"));
          assert.ok(callback.port, "the OS chose a loopback port for this attempt");
          const advertisedCallback = new URL(callback);
          advertisedCallback.port = "";
          assert.deepEqual(document.redirect_uris, [advertisedCallback.href]);
          callback.searchParams.set("state", authorize.searchParams.get("state"));
          callback.searchParams.set("code", "synthetic-authorization-code");
          callback.searchParams.set("iss", providerIssuer);
          assert.equal(await requestCallback(callback), 200);
        },
      });
      assert.equal(session.clientId, document.client_id);
      assert.equal(session.issuer, providerIssuer);
      // Adding DCR affects a new login and must not change this session's client ID.
      metadata.registration_endpoint = `${origin}/register`;
      const discovery = await discoverRemoteMcpOAuth(dynamicConfig, { httpJson, resourceDiscovery: true });
      assert.equal(discovery.registrationEndpoint, metadata.registration_endpoint);
      await refreshRemoteMcpOAuth(dynamicConfig, session, { httpJson });
      assert.deepEqual(grants, ["authorization_code", "refresh_token"]);
    });
  }
});

test("OAuth reads the Bearer challenge without using parameters from another scheme", () => {
  const challenge = 'Basic realm="example, fallback", Bearer resource_metadata = "https://docs.example.com/custom?list=1,2",'
    + ' error="insufficient_scope", scope="catalog:read catalog:export", Basic realm="ignored"';
  assert.deepEqual(parseRemoteMcpBearerChallenge(challenge), {
    resource_metadata: "https://docs.example.com/custom?list=1,2",
    error: "insufficient_scope", scope: "catalog:read catalog:export",
  });
  assert.equal(parseRemoteMcpBearerChallenge('Basic realm="Bearer", scope="ignored"'), null);
  assert.equal(parseRemoteMcpBearerChallenge('Bearer scope="a", scope="b"'), null);
  // Some gateways omit the comma between two quoted parameters. Supporting
  // that spelling must not hide duplicate fields or import a Basic challenge.
  const resource = `${issuer}/.well-known/oauth-protected-resource/mcp`;
  const compact = `Bearer resource_metadata="${resource}" scope="sites:manage", error="insufficient_scope"`;
  assert.deepEqual(parseRemoteMcpBearerChallenge(`${compact}, Basic scope="ignored"`), {
    resource_metadata: resource, scope: "sites:manage", error: "insufficient_scope",
  });
  assert.equal(parseRemoteMcpBearerChallenge('Bearer scope="a" scope="b"'), null);
  assert.equal(parseRemoteMcpBearerChallenge(`Basic resource_metadata="${resource}" scope="ignored"`), null);
});

test("explicit Bearer metadata can identify an issuer that publishes only tenant OIDC discovery", async () => {
  const resourceMetadataUrl = "https://docs.example.com/mcp-resource";
  const providerIssuer = "https://login.example.com/tenant";
  const oidcMetadataUrl = `${providerIssuer}/.well-known/openid-configuration`;
  const fixed = { ...config, authentication: { clientRegistration: "static", clientId: "test-client", scopes: ["read"] } };
  const reads = [];
  let resource = config.endpoint;
  const httpJson = async (url, request) => {
    if (request.method === "POST") {
      assert.equal(url, "https://login.example.com/exchange");
      assert.equal(new URLSearchParams(request.body).get("resource"), config.endpoint);
      return { statusCode: 200, body: { token_type: "Bearer", access_token: "synthetic-access", expires_in: 3600 } };
    }
    reads.push(url);
    if (url === resourceMetadataUrl) return { statusCode: 200, body: { resource, authorization_servers: [providerIssuer] } };
    if (url === oidcMetadataUrl) return { statusCode: 200, body: {
      issuer: providerIssuer, authorization_endpoint: "https://login.example.com/start",
      token_endpoint: "https://login.example.com/exchange",
      code_challenge_methods_supported: ["S256"], token_endpoint_auth_methods_supported: ["none"],
    } };
    assert.ok(url.startsWith("https://login.example.com/.well-known/"));
    return { statusCode: 404 };
  };
  const metadata = await discoverRemoteMcpOAuth(fixed, { resourceMetadataUrl, httpJson });
  assert.deepEqual(reads, [
    resourceMetadataUrl, "https://login.example.com/.well-known/oauth-authorization-server/tenant",
    "https://login.example.com/.well-known/openid-configuration/tenant", oidcMetadataUrl,
  ]);
  reads.length = 0;
  await refreshRemoteMcpOAuth(fixed, { ...metadata, clientId: "test-client", refreshToken: "synthetic-refresh" }, { httpJson });
  assert.deepEqual(reads, [resourceMetadataUrl, oidcMetadataUrl]);
  resource = "https://wrong.example.com/mcp";
  await assert.rejects(discoverRemoteMcpOAuth(fixed, { resourceMetadataUrl, httpJson }), {
    code: "REMOTE_MCP_OAUTH_METADATA_INVALID",
  });
});

test("protected resource metadata for a different MCP endpoint cannot select an issuer", async () => {
  const requests = [];
  const httpJson = async (url) => {
    requests.push(url);
    if (requests.length === 1) return { statusCode: 404 };
    return { statusCode: 200, body: {
      resource: `${issuer}/another-resource`, authorization_servers: ["https://login.example.com"],
    } };
  };
  await assert.rejects(discoverRemoteMcpOAuth(config, { httpJson, resourceDiscovery: true }),
    { code: "REMOTE_MCP_OAUTH_METADATA_INVALID" });
  assert.deepEqual(requests, [
    `${issuer}/.well-known/oauth-authorization-server`,
    `${issuer}/.well-known/oauth-protected-resource/mcp`,
  ]);
});

test("OAuth metadata falls back only after explicit 404", async () => {
  const metadata = await discoverRemoteMcpOAuth(config, {
    httpJson: async () => ({ statusCode: 404, body: null }),
  });
  assert.equal(metadata.tokenEndpoint, "https://dodo-service.example.com/token");
  await assert.rejects(() => discoverRemoteMcpOAuth(config, {
    httpJson: async () => { throw new Error("network failed"); },
  }), /network failed/u);
});

test("OAuth HTTP transport rejects redirects without contacting their target", async () => {
  let hits = 0;
  const server = http.createServer((_request, response) => {
    hits += 1;
    response.writeHead(302, { location: "http://127.0.0.1/elsewhere" }).end();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const endpoint = `http://127.0.0.1:${server.address().port}/metadata`;
    await assert.rejects(() => oauthHttpJson(endpoint, {}, {
      resolveEndpoint: async (raw) => ({
        endpoint: new URL(raw), address: "127.0.0.1", family: 4,
      }),
    }), (error) => error.code === "REMOTE_MCP_OAUTH_REDIRECT_BLOCKED");
    assert.equal(hits, 1);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("OAuth DNS cancellation stops before any late network request", async () => {
  const controller = new AbortController();
  let finishLookup;
  const lookup = new Promise((resolve) => { finishLookup = resolve; });
  const request = oauthHttpJson("https://dodo-service.example.com/token", {
    signal: controller.signal,
  }, { resolveEndpoint: async () => lookup });
  controller.abort();
  await assert.rejects(request, (error) => error.code === "REMOTE_MCP_OAUTH_CANCELLED");
  finishLookup({ endpoint: new URL("https://dodo-service.example.com/token"), address: "8.8.8.8", family: 4 });
});

const resolved = (fingerprint) => ({
  localIdentity: {
    companyId: "11111111-1111-4111-8111-111111111111",
    memberId: "22222222-2222-4222-8222-222222222222",
    skillId: "dodo-is",
  },
  remoteMcp: { configFingerprint: fingerprint },
});

test("OAuth vault binds a Keychain session to one exact declaration", async () => {
  const items = new Map();
  const keychain = {
    read: async (service, account) => items.get(`${service}:${account}`) || null,
    write: async (service, account, value) => { items.set(`${service}:${account}`, value); },
    remove: async (service, account) => { items.delete(`${service}:${account}`); },
  };
  const vault = createRemoteMcpOAuthVault({
    platform: "darwin", credentialFile: "/unused/personal-credential.json", keychain,
  });
  const session = {
    issuer: "https://dodo-service.example.com",
    clientId: "synthetic-client",
    accessToken: "synthetic-secret-access-token",
    refreshToken: "synthetic-secret-refresh-token",
    expiresAt: Date.now() + 3_600_000,
  };
  await vault.write("https://trelio.ru", resolved("a".repeat(64)), session);
  assert.equal((await vault.read("https://trelio.ru", resolved("a".repeat(64)))).accessToken, session.accessToken);
  assert.equal(await vault.read("https://trelio.ru", resolved("b".repeat(64))), null);
  assert.equal(await vault.remove("https://trelio.ru", resolved("a".repeat(64))), true);
  assert.equal(await vault.read("https://trelio.ru", resolved("a".repeat(64))), null);
});

test("the private Codex cell accepts its legacy grant with fixed audience and client", async () => {
  let serialized;
  const vault = createRemoteMcpOAuthVault({
    platform: "darwin", credentialFile: "/unused/codex.json", nativeClient: "codex",
    namespace: "native-trelio-codex-v1",
    keychain: {
      read: async () => serialized,
      write: async (_service, _account, value) => { serialized = value; },
    },
  });
  const origin = "https://trelio.ru", resource = origin + "/mcp";
  const clientId = "trelio_agent_workspaces_v1";
  const session = { issuer: origin, clientId, expiresAt: Date.now() + 60_000, accessToken: "fixture-grant" };
  const oldIdentity = resolved("a".repeat(64));
  const fixedIdentity = { fixedCodexGrant: { clientId, resource } };
  for (const grant of [session, { ...session, resource }]) {
    await vault.write(origin, oldIdentity, grant);
    assert.equal((await vault.read(origin, fixedIdentity)).accessToken, session.accessToken);
  }
  for (const grant of [{ ...session, issuer: "https://different.invalid" },
    { ...session, clientId: "different-client" }, { ...session, resource: origin + "/other" }]) {
    await vault.write(origin, oldIdentity, grant);
    assert.equal(await vault.read(origin, fixedIdentity), null);
  }
});

test("OAuth Windows vault writes only DPAPI ciphertext and rejects another fingerprint", async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "trelio-oauth-vault-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  let plaintext = null;
  const vault = createRemoteMcpOAuthVault({
    platform: "win32",
    credentialFile: path.join(directory, "personal-credential.json"),
    dpapi: {
      protect: async (_origin, value) => { plaintext = value; return "opaque-dpapi-ciphertext"; },
      unprotect: async (_origin, ciphertext) => {
        assert.equal(ciphertext, "opaque-dpapi-ciphertext");
        return plaintext;
      },
    },
  });
  await vault.write("https://trelio.ru", resolved("c".repeat(64)), {
    issuer: "https://dodo-service.example.com",
    clientId: "synthetic-client",
    accessToken: "synthetic-secret-access-token",
    refreshToken: null,
    expiresAt: Date.now() + 3_600_000,
  });
  const bytes = await readFile(path.join(directory, "oauth-session.json"), "utf8");
  assert.equal(bytes.includes("synthetic-secret-access-token"), false);
  assert.equal((await vault.read("https://trelio.ru", resolved("c".repeat(64)))).clientId, "synthetic-client");
  assert.equal(await vault.read("https://trelio.ru", resolved("d".repeat(64))), null);
});

test('same OAuth vault isolates human and managed devices even for identical provider identity', async () => {
  const items=new Map(), keychain={read:async(s,a)=>items.get(`${s}:${a}`)||null,
    write:async(s,a,v)=>{items.set(`${s}:${a}`,v);},remove:async(s,a)=>{items.delete(`${s}:${a}`);}};
  const make=namespace=>createRemoteMcpOAuthVault({platform:'darwin',credentialFile:'/unused/same.json',keychain,namespace});
  const human=make(null),first=make('isolated:synthetic:device-one'),second=make('isolated:synthetic:device-two');
  const declaration=resolved('f'.repeat(64)), session={issuer,clientId:'synthetic-client',accessToken:'synthetic-only-token',refreshToken:null,expiresAt:Date.now()+60000};
  await human.write('https://trelio.ru',declaration,session);
  assert.equal(await first.read('https://trelio.ru',declaration),null);
  await first.write('https://trelio.ru',declaration,session);
  assert.equal(await second.read('https://trelio.ru',declaration),null);
  await first.remove('https://trelio.ru',declaration);
  assert.equal((await human.read('https://trelio.ru',declaration)).clientId,session.clientId);
  assert.equal(items.size,1);
});


test("native OAuth uses the same S256 loopback with resource binding and explicit token lifetime", async () => {
  let authorization;
  const session = await connectRemoteMcpOAuth(callbackConfig, {
    clientName: "Trelio native synthetic", resource: "https://trelio.ru/mcp", maximumLifetimeSeconds: 365 * 86400,
    httpJson: createOAuthTransport(request => {
      const body = new URLSearchParams(request.body);
      assert.equal(body.get("resource"), "https://trelio.ru/mcp");
      assert.equal(createHash("sha256").update(body.get("code_verifier")).digest("base64url"), authorization.searchParams.get("code_challenge"));
      return { statusCode: 200, body: { token_type: "Bearer", access_token: "synthetic-native", expires_in: 365 * 86400 } };
    }),
    openBrowserFn: async url => {
      authorization = new URL(url); assert.equal(authorization.searchParams.get("resource"), "https://trelio.ru/mcp");
      const callback = new URL(authorization.searchParams.get("redirect_uri"));
      callback.searchParams.set("state", authorization.searchParams.get("state")); callback.searchParams.set("code", "synthetic-code");
      callback.searchParams.set("iss", issuer); assert.equal(await requestCallback(callback), 200);
    },
  });
  assert.ok(session.expiresAt > Date.now() + 300 * 86400000);
});

test("partial token responses name only missing Fippo permissions and keep provider scopes private", async () => {
  for (const resource of ["https://fippo.to/mcp", null]) {
    await assert.rejects(connectRemoteMcpOAuth({ ...config, authentication: { scopes: ["mcp:read", "mcp:messenger:read"] } }, {
      resource,
      httpJson: createOAuthTransport(() => ({ body: { scope: "mcp:read private-response", access_token: "private-token" } })),
      openBrowserFn: async url => {
        const params = new URL(url).searchParams;
        const callback = new URL(params.get("redirect_uri"));
        callback.searchParams.set("state", params.get("state"));
        callback.searchParams.set("code", "synthetic-code");
        callback.searchParams.set("iss", issuer);
        assert.equal(await requestCallback(callback), 200);
      },
    }), error => {
      assert.equal(error.code, "REMOTE_MCP_OAUTH_SCOPE_MISMATCH");
      assert.equal(error.message.includes("mcp:messenger:read"), Boolean(resource));
      assert.doesNotMatch(error.message, /mcp:read|private-/u);
      return true;
    });
  }
});

test("native OAuth vault cannot borrow an external skill or another namespace", async () => {
  const items = new Map(), keychain = {
    read: async (service, account) => items.get(service + account) ?? null,
    write: async (service, account, value) => { items.set(service + account, value); },
    remove: async (service, account) => { items.delete(service + account); },
  };
  const native = createRemoteMcpOAuthVault({ platform: "darwin", credentialFile: "/unused/native.json", keychain,
    nativeClient: "deepseek-harness", namespace: "native-trelio-deepseek-harness-v1" });
  const external = createRemoteMcpOAuthVault({ platform: "darwin", credentialFile: "/unused/external.json", keychain });
  const id = resolved("a".repeat(64));
  await native.write("https://trelio.ru", id, { issuer, clientId: "synthetic", accessToken: "synthetic-native", expiresAt: Date.now() + 10000 });
  assert.equal(await external.read("https://trelio.ru", id), null);
  assert.equal((await native.read("https://trelio.ru", { remoteMcp: id.remoteMcp })).accessToken, "synthetic-native");
});


// Drive the production credential loader with the real vault identity/codec.
// Only the OS keyring and remote token endpoint are synthetic; no real user
// credential, browser, Trelio request or filesystem vault is consulted.
const refreshFixture = () => {
  const items = new Map();
  const keychain = {
    read: async (service, account) => items.get(service + account) ?? null,
    write: async (service, account, value) => { items.set(service + account, value); },
    remove: async (service, account) => { items.delete(service + account); },
  };
  const createVault = options => createRemoteMcpOAuthVault({ ...options, platform: "darwin", keychain });
  const declaration = { ...resolved("e".repeat(64)), remoteMcp: {
    configFingerprint: "e".repeat(64), config: { ...config, authentication: { type: "oauth2_pkce" } },
  } };
  const session = label => ({ issuer, clientId: "synthetic-client", accessToken: "synthetic-old-" + label,
    refreshToken: "synthetic-refresh-" + label, expiresAt: Date.now() - 1000 });
  const managedProfile = namespace => ({ kind: "fixture", remoteMcpCredentialNamespace: namespace,
    requireToken: async () => assert.fail("no native HTTP"), prepareRequest: async () => assert.fail("no native HTTP"),
    assertRemoteMcpCurrent: async () => {}, resolveRemoteMcpCredentialDirectory: () => "/unused/managed" });
  return { createVault, declaration, session, managedProfile };
};
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
// These codec tests use an in-memory OS vault. Cross-process locking and native
// private I/O are exercised separately below in a disposable real directory.
const withSyntheticCredentialState = async (_root, operation) => operation();

// Use the real two account locks and the OS vault codec. Only the provider,
// browser and Keychain implementation are synthetic. In particular forget
// must complete while the consent window is still waiting for its callback.
const interactiveSkill = async (t, { rejectConsent = false } = {}) => {
  const home = await realpath(await mkdtemp(path.join(os.tmpdir(), "trelio-skill-consent-")));
  const previous = process.env.TRELIO_CONFIG_HOME;
  process.env.TRELIO_CONFIG_HOME = home;
  t.after(async () => {
    if (previous === undefined) delete process.env.TRELIO_CONFIG_HOME;
    else process.env.TRELIO_CONFIG_HOME = previous;
    await rm(home, { recursive: true, force: true });
  });
  const origin = "https://trelio.example";
  const { declaration, session, createVault } = refreshFixture();
  const { companyId, skillId } = declaration.localIdentity;
  const args = { companyId, skillId, projectId: null, releaseId: "11111111-1111-4111-8111-111111111111" };
  const release = { ...declaration, localIdentity: { ...declaration.localIdentity, projectId: args.projectId },
    releaseId: args.releaseId, skill: { id: skillId }, remoteMcp: {
    ...declaration.remoteMcp, config: { ...config, schemaVersion: 6, protocolVersion: "2025-03-26", headers: {},
      authentication: { type: "oauth2_pkce", clientRegistration: "dynamic", scopes: ["read"], optionalScopes: ["extra"] },
      toolPolicy: { mode: "server_catalog", confirmationTools: [] } },
  } };
  const vault = createVault({ credentialFile: path.join(home, "personal.json") });
  const grant = name => ({ ...session(name), expiresAt: Date.now() + 3600_000 });
  const opened = deferred(), finish = deferred(), browser = { opens: 0 };
  t.after(() => finish.resolve());
  const calls = [];
  const deps = {
    resolveDeclaration: async () => release, createOAuthVault: () => vault,
    loadCredential: (o, r, options) => loadPersonalCredential(o, r, { ...options, createOAuthVault: createVault }),
    // Exercise the real authorization URL and local callback. The simulated
    // browser can stay open while a second chat changes the same vault cell.
    authorizeOAuth: (config, options) => connectRemoteMcpOAuth(config, {
      ...options,
      httpJson: createOAuthTransport(() => ({ statusCode: 200, body: {
        token_type: "Bearer", expires_in: 3600, access_token: grant(rejectConsent ? "rejected" : "consent").accessToken,
      } })),
      openBrowserFn: async url => {
        const params = new URL(url).searchParams;
        browser.opens++;
        browser.scopes = params.get("scope");
        opened.resolve();
        await finish.promise;
        if (options.signal?.aborted) return;
        const callback = new URL(params.get("redirect_uri"));
        callback.searchParams.set("state", params.get("state"));
        callback.searchParams.set("code", "synthetic-consent");
        callback.searchParams.set("iss", issuer);
        assert.equal(await requestCallback(callback), 200);
      },
    }),
    httpRequest: async ({ payload, credential }) => {
      if (credential === grant("rejected").accessToken) throw new RemoteMcpHostError("REMOTE_MCP_AUTH_REJECTED", "expired");
      // The OAuth gateway accepts discovery even after the underlying
      // account has lost its own session. This is a tool error over HTTP 200.
      if (payload.method === "tools/call") {
        calls.push(payload.params.name);
        const result = credential === grant("consent").accessToken
          ? { content: [{ type: "text", text: "ok" }] }
          : { isError: true, content: [{ type: "text", text: "DODO_RECONNECT_REQUIRED" }] };
        return { message: { jsonrpc: "2.0", id: payload.id, result } };
      }
      const result = payload.method === "initialize" ? { protocolVersion: "2025-03-26" } : { tools: [{ name: "sample" }] };
      return { message: { jsonrpc: "2.0", id: payload.id, result } };
    },
  };
  const connect = (extra = {}, signal) => executeRemoteMcpTool(origin, "connect_remote_agent_skill", { ...args, ...extra }, { ...deps, signal });
  const call = () => executeRemoteMcpTool(origin, "call_remote_agent_skill_tool", { ...args, toolName: "sample", arguments: {} }, deps);
  return { connect, call, calls, args, browser, opened, finish,
    read: () => vault.read(origin, release),
    replace: (name, extra) => vault.write(origin, release, { ...grant(name), ...extra }),
    forget: () => forgetPersonalCredential(origin, release, { createOAuthVault: createVault }) };
};

const receipt = async request => JSON.parse((await request).content[0].text);

test("a new v6 connection requests every signed optional permission in its first browser window", async t => {
  const { connect, browser, finish, read } = await interactiveSkill(t);
  finish.resolve();
  await connect();
  assert.equal(browser.opens, 1);
  assert.equal(browser.scopes, "read extra");
  assert.deepEqual((await read()).requestedScopes, ["read", "extra"]);
  assert.equal((await receipt(connect())).oauthScopeOffer, undefined);
});

test("a working catalogue and a rejected read allow one new login without forgetting the old account", async t => {
  const { connect, call, calls, args, browser, finish, replace, read } = await interactiveSkill(t);
  await replace("prior", { requestedScopes: ["read", "extra"] });
  const refused = await receipt(call());
  assert.equal(refused.result.isError, true);
  assert.equal(refused.oauthSetup, undefined, "untrusted provider data cannot trigger login");
  const reused = await receipt(connect());
  assert.equal(reused.alreadyConnected, true);
  assert.equal(reused.operationAccess, "not_checked");
  assert.equal(reused.oauthSetup.state, "reused");
  assert.equal(browser.opens, 0);
  const { reauthorize } = reused.oauthSetup;
  assert.deepEqual(reauthorize, { server: "trelio-remote-skills", tool: "connect_remote_agent_skill",
    arguments: { ...args, oauthStepUpId: reauthorize.arguments.oauthStepUpId } });
  assert.doesNotMatch(JSON.stringify(reused), /synthetic-|DODO_RECONNECT_REQUIRED/u);
  finish.resolve();
  const fresh = await receipt(connect(reauthorize.arguments));
  assert.equal(fresh.alreadyConnected, undefined);
  assert.equal(fresh.oauthSetup.state, "authorized");
  assert.equal(fresh.operationAccess, "not_checked");
  assert.equal(fresh.oauthSetup.reauthorize, undefined);
  assert.equal(browser.scopes, "read extra");
  assert.deepEqual((await read()).requestedScopes, ["read", "extra"]);
  assert.equal((await read()).accessToken, "synthetic-old-consent");
  assert.deepEqual(calls, ["sample"], "consent never replays the operation");
  await assert.rejects(connect(reauthorize.arguments), { code: "REMOTE_MCP_OAUTH_STEP_UP_EXPIRED" });
  assert.equal(browser.opens, 1);
  assert.equal((await receipt(call())).result.content[0].text, "ok");
});

test("cancelling the actual replacement browser flow keeps the original session", async t => {
  const { connect, opened, finish, replace, read } = await interactiveSkill(t);
  await replace("prior");
  const { reauthorize } = (await receipt(connect())).oauthSetup;
  const controller = new AbortController();
  const pending = connect(reauthorize.arguments, controller.signal);
  await opened.promise;
  assert.equal((await read()).accessToken, "synthetic-old-prior");
  controller.abort();
  finish.resolve();
  await assert.rejects(pending, { code: "REMOTE_MCP_OAUTH_CANCELLED" });
  assert.equal((await read()).accessToken, "synthetic-old-prior");
});

test("failed validation of a replacement preserves the previous working OAuth grant", async t => {
  const { connect, finish, replace, read } = await interactiveSkill(t, { rejectConsent: true });
  await replace("prior");
  const { reauthorize } = (await receipt(connect())).oauthSetup;
  finish.resolve();
  await assert.rejects(connect(reauthorize.arguments), { code: "REMOTE_MCP_AUTH_REJECTED" });
  assert.equal((await read()).accessToken, "synthetic-old-prior");
});

test("a login continuation cannot override a newer account or a no-access decision", async t => {
  const { connect, browser, finish, replace, read } = await interactiveSkill(t);
  finish.resolve();
  await replace("prior");
  const first = (await receipt(connect())).oauthSetup.reauthorize;
  await replace("peer");
  await assert.rejects(connect(first.arguments), { code: "REMOTE_MCP_OAUTH_STEP_UP_EXPIRED" });
  const second = (await receipt(connect())).oauthSetup.reauthorize;
  await connect({ oauthSetupDecision: "no_access" });
  await assert.rejects(connect(second.arguments), error => error.details.oauthSetup.state === "no_access");
  const reused = await receipt(connect());
  assert.equal(reused.alreadyConnected, true);
  assert.equal(reused.oauthSetup.reauthorize, undefined);
  assert.equal((await read()).accessToken, "synthetic-old-peer");
  assert.equal(browser.opens, 0);
});

test("parallel skill connections open one browser and independently verify the saved grant", async t => {
  const { connect, browser, opened, finish } = await interactiveSkill(t);
  const first = connect();
  await opened.promise;
  const second = connect();
  // Hold the owner open while the other host reaches the account lock.
  await new Promise(resolve => setTimeout(resolve, 80));
  finish.resolve();
  const replies = (await Promise.all([first, second])).map(reply => JSON.parse(reply.content[0].text));
  assert.equal(browser.opens, 1);
  assert.equal(replies[0].connected, true);
  assert.equal(replies[1].alreadyConnected, true);
});

test("cancelling a skill consent waiter leaves the owner and a later connection usable", async t => {
  const { connect, browser, opened, finish } = await interactiveSkill(t);
  const first = connect();
  await opened.promise;
  const controller = new AbortController();
  const waiting = connect({}, controller.signal);
  try {
    await new Promise(resolve => setTimeout(resolve, 50));
    controller.abort();
    await assert.rejects(waiting, { name: "AbortError" });
  } finally { finish.resolve(); }
  await first;
  const later = await connect();
  assert.equal(JSON.parse(later.content[0].text).alreadyConnected, true);
  assert.equal(browser.opens, 1);
});

for (const action of ["forget", "replace", "no_access"]) {
  test(`a late interactive OAuth result cannot undo ${action} in another chat`, async t => {
    const { connect, browser, replace, read, forget, opened, finish } = await interactiveSkill(t);
    await replace("rejected");
    const pending = connect();
    await opened.promise;
    try {
      if (action === "forget") assert.equal(await forget(), true);
      if (action === "replace") await replace("peer");
      if (action === "no_access") await connect({ oauthSetupDecision: "no_access" });
    } finally { finish.resolve(); }
    await assert.rejects(pending, error => {
      if (action === "no_access") assert.equal(error.details.oauthSetup.state, "no_access");
      else assert.equal(error.code, "REMOTE_MCP_OAUTH_CONNECTION_CHANGED");
      return true;
    });
    assert.equal(browser.opens, 1);
    assert.equal((await read())?.accessToken, action === "forget" ? undefined
      : action === "replace" ? "synthetic-old-peer" : "synthetic-old-rejected");
  });
}

// Real HTTP distinguishes a transport rejection from provider-supplied JSON.
// Discovery succeeds under either grant. Only tools/call can trigger the
// provider's challenge, so every replay is visible to the scenario.
const challengeFixture = async (t, scenario, onCall) => {
  const directory = await realpath(await mkdtemp(path.join(os.tmpdir(), "trelio-oauth-step-up-")));
  const previousHome = process.env.TRELIO_CONFIG_HOME;
  process.env.TRELIO_CONFIG_HOME = directory;
  t.after(async () => {
    if (previousHome === undefined) delete process.env.TRELIO_CONFIG_HOME;
    else process.env.TRELIO_CONFIG_HOME = previousHome;
    await rm(directory, { recursive: true, force: true });
  });
  const origin = "https://trelio.example";
  const { declaration, session, createVault } = refreshFixture();
  const identity = { companyId: declaration.localIdentity.companyId, projectId: null,
    skillId: declaration.localIdentity.skillId, releaseId: "11111111-1111-4111-8111-111111111111" };
  const release = {
    ...declaration, localIdentity: { ...declaration.localIdentity, projectId: identity.projectId },
    releaseId: identity.releaseId, skill: { id: identity.skillId },
    remoteMcp: {
      ...declaration.remoteMcp, config: {
        ...config, schemaVersion: scenario.schemaVersion, protocolVersion: "2025-03-26", headers: {},
        authentication: { type: "oauth2_pkce", clientRegistration: "dynamic", scopes: ["read"],
          ...(scenario.optionalScopes && { optionalScopes: scenario.optionalScopes }) },
        toolPolicy: scenario.toolPolicy,
      },
    },
  };
  const vault = createVault({ credentialFile: path.join(directory, "personal.json") });
  const old = { ...session("prior"), expiresAt: Date.now() + 3600_000 };
  await vault.write(origin, release, old);
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (scenario.metadataUrl && body.method === "initialize" && !req.headers.authorization) {
      return res.writeHead(401, {
        "www-authenticate": `Bearer resource_metadata="${scenario.metadataUrl}"`,
      }).end();
    }
    if (body.method === "notifications/initialized") return res.writeHead(202).end();
    if (body.method === "tools/call") return onCall(req, res, body);
    const result = body.method === "initialize" ? { protocolVersion: "2025-03-26" }
      : { tools: [{ name: "sample", annotations: { readOnlyHint: true, destructiveHint: false } }] };
    res.writeHead(200).end(JSON.stringify({ jsonrpc: "2.0", id: body.id, result }));
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const deps = {
    resolveDeclaration: async () => release,
    createOAuthVault: () => vault,
    loadCredential: async () => (await vault.read(origin, release)).accessToken,
    httpRequest: (raw, options) => remoteMcpHttpRequest(raw, {
      ...options, resolveEndpoint: () => resolveSafeRemoteMcpEndpoint(
        `http://127.0.0.1:${server.address().port}/mcp`, { allowInsecureTestEndpoint: true },
      ),
    }),
  };
  return { origin, identity, release, vault, old, session, deps };
};

// Local authorization-server fixture. It deliberately advertises an unrelated
// scope on the issuer and can completely hide a tool until the grant changes.
// Only the transport and the human callback are simulated. The real host
// issues and consumes the offer, registers the client and saves the session.
const catalogFlow = async (t, options = {}) => {
  const fixture = await challengeFixture(t, {
    schemaVersion: 6, toolPolicy: { mode: "server_catalog", confirmationTools: [] }, ...options,
  }, () => assert.fail("discovery must not dispatch a tool"));
  const { origin, identity, release, vault, deps, old } = fixture;
  const resourceUrl = issuer + "/.well-known/oauth-protected-resource/mcp";
  const state = {
    document: { resource: config.endpoint, authorization_servers: [issuer], scopes_supported: ["read"] },
    registrations: [], consents: [], documents: [], calls: [],
  };
  const metadata = async (url, request) => {
    state.documents.push(url);
    assert.equal(request?.authorization, undefined);
    if (state.unavailable) throw new Error("unavailable");
    return { statusCode: 200, body: state.document };
  };
  const transport = createOAuthTransport(() => ({ statusCode: 200, body: {
    token_type: "Bearer", expires_in: 3600, access_token: "synthetic-new", refresh_token: "synthetic-refresh",
    ...(state.granted !== undefined && { scope: state.granted }),
  } }));
  const httpJson = async (url, request) => {
    if (url === resourceUrl) return metadata(url, request);
    if (url === issuer + "/register") state.registrations.push(JSON.parse(request.body).scope);
    const response = await transport(url, request);
    if (response.body.issuer) response.body.scopes_supported = ["other-api:admin"];
    return response;
  };
  const authorize = (declaration, input) => connectRemoteMcpOAuth(declaration, {
    ...input, httpJson, openBrowserFn: async url => {
      const params = new URL(url).searchParams;
      state.consents.push({ scope: params.get("scope"), resource: params.get("resource") });
      const callback = new URL(params.get("redirect_uri"));
      callback.searchParams.set("state", params.get("state"));
      callback.searchParams.set("iss", issuer);
      if (state.cancel) callback.searchParams.set("error", "access_denied");
      else callback.searchParams.set("code", "synthetic-approval");
      await requestCallback(callback);
    },
  });
  Object.assign(deps, {
    readOAuthMetadata: metadata, authorizeOAuth: authorize,
    httpRequest: async ({ payload, credential }) => {
      state.calls.push(payload.method);
      const tools = credential === old.accessToken ? [] : [{ name: "previously_hidden" }];
      const result = payload.method === "initialize" ? { protocolVersion: "2025-03-26" } : { tools };
      return { message: { jsonrpc: "2.0", id: payload.id, result } };
    },
  });
  const run = (name, args = {}) => receipt(executeRemoteMcpTool(origin, name, { ...identity, ...args }, deps));
  return { ...fixture, state, resourceUrl,
    login: () => authorize(release.remoteMcp.config, { resourceDiscovery: true }),
    refresh: session => refreshRemoteMcpOAuth(release.remoteMcp.config, session, { httpJson }),
    read: () => vault.read(origin, release), save: session => vault.write(origin, release, session),
    doctor: schemaToolName => run("doctor_remote_agent_skill", { schemaToolName }),
    connect: args => run("connect_remote_agent_skill", args),
    callHidden: () => run("call_remote_agent_skill_tool", { toolName: "previously_hidden", arguments: {} }),
  };
};

test("first mirror login discovers the resource even with a working issuer, including more than 16 scopes", async t => {
  const { state, login, refresh, resourceUrl } = await catalogFlow(t);
  const scopes = ["read", ...Array.from({ length: 20 }, (_, i) => "sites:permission-" + i)];
  state.document.scopes_supported = [...scopes, "read", null, "", "two words", "read\nother"];
  const session = await login();
  assert.deepEqual(state.documents, [resourceUrl]);
  assert.deepEqual(state.registrations, [scopes.join(" ")]);
  assert.deepEqual(state.consents, [{ scope: scopes.join(" "), resource: config.endpoint }]);
  assert.deepEqual(session.requestedScopes, scopes);
  state.document.scopes_supported.push("later");
  assert.deepEqual((await refresh(session)).requestedScopes, scopes);
  assert.equal(state.consents.length, 1, "refresh never widens a grant");
});

test("a legacy connection finds a custom resource URL through anonymous discovery and never sends a token there", async t => {
  const metadataUrl = issuer + "/tenant/metadata";
  const { origin, identity, deps } = await challengeFixture(t, {
    metadataUrl, schemaVersion: 6, toolPolicy: { mode: "server_catalog", confirmationTools: [] },
  }, () => assert.fail("discovery never dispatches a tool"));
  const reads = [];
  deps.readOAuthMetadata = async (url, options) => {
    reads.push([url, options.authorization]);
    return url === metadataUrl ? { statusCode: 200, body: {
      resource: config.endpoint, authorization_servers: [issuer], scopes_supported: ["read", "manage"],
    } } : { statusCode: 404, body: null };
  };
  const result = await receipt(executeRemoteMcpTool(origin, "doctor_remote_agent_skill", identity, deps));
  assert.deepEqual(result.oauthScopeOffer.scopes, ["manage"]);
  assert.deepEqual(reads, [
    [issuer + "/.well-known/oauth-protected-resource/mcp", undefined],
    [issuer + "/.well-known/oauth-protected-resource", undefined],
    [metadataUrl, undefined],
  ]);
});

test("the signed minimum still works when optional metadata is absent, unrelated or unavailable", async t => {
  const { state, login, doctor } = await catalogFlow(t);
  for (const document of [
    { resource: config.endpoint, authorization_servers: [issuer] },
    { ...state.document, resource: issuer + "/other", scopes_supported: ["admin"] },
    { ...state.document, authorization_servers: ["https://elsewhere.example"], scopes_supported: ["admin"] },
    null,
  ]) {
    state.document = document;
    state.unavailable = !document;
    assert.deepEqual((await login()).requestedScopes, ["read"]);
    assert.equal((await doctor()).oauthScopeOffer, undefined);
  }
  assert.deepEqual(state.registrations, Array(4).fill("read"));
});

test("a partial first grant stays usable without repeatedly suggesting declined scopes", async t => {
  const { state, save, login, doctor, connect, refresh } = await catalogFlow(t);
  state.document.scopes_supported = ["read", "write", "manage"];
  state.granted = "read write";
  const session = await login();
  assert.deepEqual(session.requestedScopes, ["read", "write"]);
  await save(await refresh(session));
  assert.equal((await doctor()).oauthScopeOffer, undefined);
  assert.deepEqual((await connect()).oauthScopeOffer.scopes, ["manage"]);
  state.document.scopes_supported.push("new");
  const offer = (await doctor()).oauthScopeOffer;
  assert.deepEqual(offer.scopes, ["new"]);
  state.granted = "read write new";
  await connect(offer.expandAccess.arguments);
  assert.equal((await doctor()).oauthScopeOffer, undefined);
  assert.deepEqual((await connect()).oauthScopeOffer.scopes, ["manage"]);
  state.granted = "write";
  await assert.rejects(login(), { code: "REMOTE_MCP_OAUTH_SCOPE_MISMATCH" });
  state.granted = ["read", "write"];
  await assert.rejects(login(), { code: "REMOTE_MCP_OAUTH_SCOPE_MISMATCH" });
});

test("empty and filtered catalogues offer a grant-bound upgrade before any tool can be called", async t => {
  const { state, old, doctor, callHidden, connect, read, save } = await catalogFlow(t);
  await save({ ...old, requestedScopes: ["read", "write"] });
  assert.equal((await doctor()).oauthScopeOffer, undefined);
  state.document.scopes_supported = ["read", "write", "sites:manage", "sites:manage", "bad scope"];
  const empty = await doctor();
  assert.deepEqual(empty.tools, []);
  assert.equal(empty.ok, true);
  assert.equal(empty.oauthSetup, undefined);
  const offer = empty.oauthScopeOffer;
  assert.deepEqual(offer.scopes, ["sites:manage"]);
  assert.doesNotMatch(JSON.stringify(offer), /synthetic-|accessToken/u);
  const schema = await doctor("previously_hidden");
  assert.equal(schema.schemaSelection.found, false);
  assert.deepEqual(schema.oauthScopeOffer, offer);
  await assert.rejects(callHidden(), error => {
    assert.equal(error.code, "REMOTE_MCP_TOOL_NOT_ALLOWED");
    assert.deepEqual(error.details.oauthScopeOffer, offer);
    return true;
  });
  const reused = await connect();
  assert.equal(reused.alreadyConnected, true);
  assert.deepEqual(reused.oauthScopeOffer, offer);
  assert.notEqual(reused.oauthSetup.reauthorize.arguments.oauthStepUpId, offer.expandAccess.arguments.oauthStepUpId);
  assert.deepEqual(state.consents, []);
  // Another permission arrives while the user is deciding. It belongs to
  // the next offer, never to the previously reviewed browser request.
  state.document.scopes_supported.push("next");
  const approved = await connect(offer.expandAccess.arguments);
  assert.equal(approved.connected, true);
  assert.deepEqual(state.consents, [{ scope: "read write sites:manage", resource: config.endpoint }]);
  assert.deepEqual((await read()).requestedScopes, ["read", "write", "sites:manage"]);
  await assert.rejects(connect(offer.expandAccess.arguments), { code: "REMOTE_MCP_OAUTH_STEP_UP_EXPIRED" });
  const next = await doctor();
  assert.deepEqual(next.tools.map(tool => tool.name), ["previously_hidden"]);
  assert.deepEqual(next.oauthScopeOffer.scopes, ["next"]);
  assert.ok(!state.calls.includes("tools/call"));
});

test("withdrawal, browser refusal, changed account and no_access all preserve the existing grant", async t => {
  const { state, doctor, connect, read, save, old } = await catalogFlow(t);
  const original = await read();
  const offer = async () => (await doctor()).oauthScopeOffer.expandAccess.arguments;
  state.document.scopes_supported.push("manage");
  const withdrawn = await offer();
  state.document.scopes_supported.pop();
  await assert.rejects(connect(withdrawn), { code: "REMOTE_MCP_OAUTH_SCOPE_MISMATCH" });
  assert.deepEqual(state.consents, []);
  state.document.scopes_supported.push("manage");
  state.cancel = true;
  await assert.rejects(connect(await offer()), { code: "REMOTE_MCP_OAUTH_REJECTED" });
  assert.deepEqual(await read(), original);
  const stale = await offer();
  await save({ ...old, accessToken: "synthetic-peer" });
  await assert.rejects(connect(stale), { code: "REMOTE_MCP_OAUTH_STEP_UP_EXPIRED" });
  await connect({ oauthSetupDecision: "no_access" });
  assert.equal((await doctor()).oauthScopeOffer, undefined);
  assert.equal((await connect()).oauthScopeOffer, undefined);
  assert.equal((await read()).accessToken, "synthetic-peer");
  assert.equal(state.consents.length, 1);
});

test("signed scope ceilings and managed hosts never request arbitrary resource permissions", async t => {
  const { state, doctor, connect, login } = await catalogFlow(t, { optionalScopes: ["extra"] });
  state.document.scopes_supported = ["read", "admin"];
  assert.deepEqual((await login()).requestedScopes, ["read", "extra"]);
  const offer = (await doctor()).oauthScopeOffer;
  assert.deepEqual(offer.scopes, ["extra"]);
  await withWorkspaceExecutionProfile(refreshFixture().managedProfile("scheduled"), async () => {
    assert.equal((await doctor()).oauthScopeOffer, undefined);
  });
  await connect(offer.expandAccess.arguments);
  assert.deepEqual(state.registrations, ["read extra", "read extra"]);
  assert.deepEqual(state.documents, []);
});

for (const scenario of [{
  name: "HTTP 401 on a declared read allows one same-scope login even when the catalogue works",
  schemaVersion: 3, toolPolicy: { mode: "exact_with_confirmed_writes", readTools: ["sample"], writeTools: [] },
  status: 401, refusal: "REMOTE_MCP_AUTH_REJECTED", code: "REMOTE_MCP_AUTH_REJECTED", state: "rejected",
}, {
  name: "step-up follows the exact published scope challenge and does not resend the operation",
  schemaVersion: 6, toolPolicy: { mode: "server_catalog", confirmationTools: [] },
  status: 403, refusal: "REMOTE_MCP_INSUFFICIENT_SCOPE", code: "REMOTE_MCP_OAUTH_STEP_UP_REQUIRED", state: "step_up",
  optionalScopes: ["extra"], requestedScopes: ["read", "extra"],
}]) test(scenario.name, async (t) => {
  let required = "outside-release", replaceDuringCall = false, status = 403;
  let calls = 0, opened = 0;
  const { origin, identity, release, vault, old, session, deps: gateway } = await challengeFixture(t, scenario, async (_req, res) => {
    calls++;
    if (replaceDuringCall) await vault.write(origin, release, session("different-account"));
    if (status === 401) return res.writeHead(401).end();
    return res.writeHead(403, { "www-authenticate": `Bearer error="insufficient_scope", scope="${required}"` }).end();
  });
  const deps = {
    ...gateway,
    readOAuthMetadata: async () => assert.fail("an explicit scope policy must not consult provider capabilities"),
    authorizeOAuth: async (_config, options) => {
      opened++;
      assert.deepEqual(options.additionalScopes, scenario.optionalScopes);
      assert.equal(options.previousSession.accessToken, old.accessToken);
      return { ...session("next"), requestedScopes: scenario.requestedScopes };
    },
  };
  const call = () => executeRemoteMcpTool(origin, "call_remote_agent_skill_tool",
    { ...identity, toolName: "sample", arguments: {} }, deps);
  await assert.rejects(call(), { code: "REMOTE_MCP_INSUFFICIENT_SCOPE" });
  if (scenario.schemaVersion === 6) {
    status = 401;
    await assert.rejects(call(), error => error.code === "REMOTE_MCP_AUTH_REJECTED" && !error.details);
  }
  status = scenario.status;
  required = "extra";
  // A challenge for the original account must not authorize consent on a
  // different grant saved before the HTTP response reached the host.
  replaceDuringCall = true;
  await assert.rejects(call(), error => !error.details && error.code === scenario.refusal);
  replaceDuringCall = false;
  await vault.write(origin, release, old);
  let nextCall;
  await assert.rejects(call(), (error) => {
    assert.equal(error.code, scenario.code);
    assert.equal(error.details.oauthSetup.state, scenario.state);
    nextCall = error.details.oauthSetup.nextCall;
    return true;
  });
  assert.equal(opened, 0);
  if (scenario.state === "step_up") {
    const reused = await receipt(executeRemoteMcpTool(origin, "connect_remote_agent_skill", identity, deps));
    assert.notEqual(reused.oauthSetup.reauthorize.arguments.oauthStepUpId, nextCall.arguments.oauthStepUpId);
  }
  const beforeLogin = calls;
  await executeRemoteMcpTool(origin, nextCall.tool, nextCall.arguments, deps);
  assert.equal(opened, 1);
  assert.equal(calls, beforeLogin, "finishing OAuth does not resend the original call");
  assert.deepEqual((await vault.read(origin, release)).requestedScopes, scenario.requestedScopes);
  await assert.rejects(executeRemoteMcpTool(origin, nextCall.tool, nextCall.arguments, deps),
    { code: "REMOTE_MCP_OAUTH_STEP_UP_EXPIRED" });
});

test("v6 server_catalog steps up only for a scope confirmed by the same MCP resource and issuer", async t => {
  const metadataUrl = `${issuer}/.well-known/oauth-protected-resource/mcp`;
  const challenge = `Bearer resource_metadata="${metadataUrl}" scope="sites:manage", error="insufficient_scope"`;
  const calls = [];
  const { origin, identity, release, vault, deps: gateway } = await challengeFixture(t, {
    schemaVersion: 6, toolPolicy: { mode: "server_catalog", confirmationTools: [] },
  }, (req, res, body) => {
    calls.push(req.headers.authorization);
    if (req.headers.authorization !== "Bearer synthetic-new") {
      return res.writeHead(403, { "www-authenticate": challenge }).end();
    }
    res.writeHead(200).end(JSON.stringify({ jsonrpc: "2.0", id: body.id,
      result: { content: [{ type: "text", text: "accepted" }] } }));
  });
  const previous = await vault.read(origin, release);
  const published = {
    resource: config.endpoint, authorization_servers: [issuer],
    scopes_supported: ["read", "sites:manage", "sites:delete"],
  };
  let metadata = published, approve = false;
  const reads = [], consent = [], registrations = [];
  let exchanges = 0;
  const readOAuthMetadata = async url => {
    reads.push(url);
    assert.equal(url, metadataUrl);
    return { statusCode: 200, body: metadata };
  };
  const oauth = createOAuthTransport(request => {
    exchanges++;
    assert.equal(new URLSearchParams(request.body).get("resource"), config.endpoint);
    return { statusCode: 200, body: {
      token_type: "Bearer", expires_in: 3600, access_token: "synthetic-new", scope: "read sites:manage",
    } };
  });
  const deps = {
    ...gateway, readOAuthMetadata,
    // Keep discovery, registration, PKCE and the loopback callback real.
    // Stub only the browser and provider I/O, including the second metadata
    // read during consent. Never copy all advertised scopes into the grant.
    authorizeOAuth: (declaration, options) => {
      assert.equal(options.resourceMetadataUrl, metadataUrl);
      assert.equal(declaration.authentication.optionalScopes, undefined);
      return connectRemoteMcpOAuth(declaration, {
        ...options,
        httpJson: async (url, request) => {
          if (url === metadataUrl) return readOAuthMetadata(url);
          if (url === `${issuer}/register`) registrations.push(JSON.parse(request.body).scope);
          return oauth(url, request);
        },
        openBrowserFn: async url => {
          const params = new URL(url).searchParams;
          consent.push({ resource: params.get("resource"), scope: params.get("scope") });
          const callback = new URL(params.get("redirect_uri"));
          assert.equal(callback.hostname, "127.0.0.1");
          callback.searchParams.set("iss", issuer);
          callback.searchParams.set("state", params.get("state"));
          if (approve) callback.searchParams.set("code", "synthetic-approval");
          else callback.searchParams.set("error", "access_denied");
          await requestCallback(callback);
        },
      });
    },
  };
  let requestedCalls = 0;
  const call = () => {
    requestedCalls++;
    return executeRemoteMcpTool(origin, "call_remote_agent_skill_tool",
      { ...identity, toolName: "sample", arguments: {} }, deps);
  };
  const prompt = async () => {
    let next;
    await assert.rejects(call(), error => {
      assert.equal(error.code, "REMOTE_MCP_OAUTH_STEP_UP_REQUIRED");
      const setup = error.details.oauthSetup;
      assert.equal(setup.state, "step_up");
      assert.deepEqual(setup.scopes, ["sites:manage"]);
      next = setup.nextCall;
      assert.equal(next.tool, "connect_remote_agent_skill");
      return true;
    });
    return () => executeRemoteMcpTool(origin, next.tool, next.arguments, deps);
  };

  // Neither an unrelated resource, an issuer switch nor a header alone can
  // request a browser login. A failed challenge leaves the old grant usable.
  for (const mismatch of [
    { resource: `${issuer}/different` },
    { authorization_servers: ["https://login.example.net"] },
    { scopes_supported: ["read", "sites:delete"] },
  ]) {
    metadata = { ...published, ...mismatch };
    await assert.rejects(call(), error => error.code === "REMOTE_MCP_INSUFFICIENT_SCOPE" && !error.details?.oauthSetup);
  }
  assert.deepEqual(reads, [metadataUrl, metadataUrl, metadataUrl]);
  metadata = published;
  // The metadata can also change between the challenge and the human action.
  // Re-read it before registration, with the previous grant's issuer pinned.
  const stale = await prompt();
  metadata = { ...published, authorization_servers: ["https://login.example.net"] };
  await assert.rejects(stale(), { code: "REMOTE_MCP_OAUTH_ISSUER_MISMATCH" });
  assert.deepEqual(registrations, []);
  assert.deepEqual(await vault.read(origin, release), previous);

  metadata = published;
  const decline = await prompt();
  assert.deepEqual(consent, []);
  await assert.rejects(decline(), { code: "REMOTE_MCP_OAUTH_REJECTED" });
  assert.equal(exchanges, 0);
  assert.deepEqual(await vault.read(origin, release), previous);
  await assert.rejects(decline(), { code: "REMOTE_MCP_OAUTH_STEP_UP_EXPIRED" });

  const accept = await prompt();
  approve = true;
  const result = await receipt(accept());
  assert.equal(result.oauthSetup.state, "authorized");
  assert.equal(result.operationAccess, "not_checked");
  assert.equal(exchanges, 1);
  assert.deepEqual(registrations, ["read sites:manage", "read sites:manage"]);
  const exact = { resource: config.endpoint, scope: "read sites:manage" };
  assert.deepEqual(consent, [exact, exact]);
  assert.deepEqual((await vault.read(origin, release)).requestedScopes, ["read", "sites:manage"]);
  assert.deepEqual(calls, Array(requestedCalls).fill(`Bearer ${previous.accessToken}`), "neither OAuth outcome replays tools/call");
  assert.equal((await receipt(call())).result.content[0].text, "accepted");
  assert.equal(calls.length, requestedCalls);
  assert.equal(calls.at(-1), "Bearer synthetic-new");
});

test("catalogue OAuth refuses invented permissions and withdrawn scope before registration", async () => {
  const declaration = { ...config, schemaVersion: 6, toolPolicy: { mode: "server_catalog" },
    authentication: { type: "oauth2_pkce", clientRegistration: "dynamic", scopes: ["read"] } };
  const resourceMetadataUrl = issuer + "/.well-known/oauth-protected-resource/mcp";
  const requests = [];
  const connect = options => connectRemoteMcpOAuth(declaration, {
    resourceDiscovery: true, resourceMetadataUrl, additionalScopes: ["manage"],
    previousSession: { issuer, requestedScopes: ["read", "write"] },
    openBrowserFn: () => assert.fail("No browser without current evidence"),
    httpJson: async url => {
      requests.push(url);
      assert.equal(url, resourceMetadataUrl);
      return { statusCode: 200, body: {
        resource: config.endpoint, authorization_servers: [issuer], scopes_supported: ["read", "write"],
      } };
    },
    ...options,
  });
  const mismatch = { code: "REMOTE_MCP_OAUTH_SCOPE_MISMATCH" };
  await assert.rejects(connect({}), mismatch);
  await assert.rejects(connect({ catalogChallengeScopes: ["other"] }), mismatch);
  await assert.rejects(connect({ previousSession: undefined, catalogChallengeScopes: ["manage"] }), mismatch);
  assert.deepEqual(requests, []);
  // A valid challenge cannot keep a permission alive after its withdrawal.
  await assert.rejects(connect({ catalogChallengeScopes: ["manage"] }), mismatch);
  assert.deepEqual(requests, [resourceMetadataUrl]);
});

test("catalogue OAuth discovers the resource, retains earlier grants and ignores repeated scope demands", async t => {
  let header;
  const { origin, identity, release, vault, old, deps } = await challengeFixture(t, {
    schemaVersion: 6, toolPolicy: { mode: "server_catalog", confirmationTools: [] },
  }, (_req, res) => res.writeHead(403, header ? { "www-authenticate": header } : {}).end());
  await vault.write(origin, release, { ...old, requestedScopes: ["read", "write"] });
  const urls = [];
  const metadataUrl = issuer + "/.well-known/oauth-protected-resource/mcp";
  deps.readOAuthMetadata = async url => {
    urls.push(url);
    return { statusCode: 200, body: { resource: config.endpoint, authorization_servers: [issuer],
      scopes_supported: ["manage", "unrelated"] } };
  };
  // Supplying scope names in the tool's arguments must never drive OAuth.
  const call = () => executeRemoteMcpTool(origin, "call_remote_agent_skill_tool", {
    ...identity, toolName: "sample", arguments: { scopes: ["unrelated"] },
  }, deps);
  const denied = error => error.code === "REMOTE_MCP_INSUFFICIENT_SCOPE" && !error.details;
  for (header of [
    undefined, 'Bearer scope="manage"', 'Bearer error="insufficient_scope"',
    'Bearer error="insufficient_scope", scope="write read"',
    'Bearer error="insufficient_scope", scope="manage", resource_metadata="https://another.example/meta"',
  ]) await assert.rejects(call(), denied);
  assert.deepEqual(urls, []);
  header = 'Bearer error="insufficient_scope", scope="manage read manage"';
  let next;
  await assert.rejects(call(), error => {
    assert.equal(error.code, "REMOTE_MCP_OAUTH_STEP_UP_REQUIRED");
    assert.deepEqual(error.details.oauthSetup.scopes, ["manage"]);
    next = error.details.oauthSetup.nextCall;
    return true;
  });
  assert.deepEqual(urls, [metadataUrl]);
  deps.authorizeOAuth = async (_declaration, options) => {
    assert.deepEqual(options.additionalScopes, ["write", "manage"]);
    assert.equal(options.resourceMetadataUrl, metadataUrl);
    return { ...old, accessToken: "synthetic-upgrade", requestedScopes: ["read", "write", "manage"] };
  };
  await executeRemoteMcpTool(origin, next.tool, next.arguments, deps);
  await assert.rejects(call(), denied);
  // Once the provider denies an already-granted scope, a new login would loop.
  assert.deepEqual(urls, [metadataUrl]);
  await executeRemoteMcpTool(origin, "connect_remote_agent_skill", { ...identity, oauthSetupDecision: "no_access" }, deps);
  header = 'Bearer error="insufficient_scope", scope="unrelated"';
  await assert.rejects(call(), denied);
  assert.deepEqual(urls, [metadataUrl]);
});

test("interactive OAuth first use exposes one exact continuation and honors a persisted user refusal", async (t) => {
  const directory = await realpath(await mkdtemp(path.join(os.tmpdir(), "trelio-oauth-preference-")));
  const previousHome = process.env.TRELIO_CONFIG_HOME;
  process.env.TRELIO_CONFIG_HOME = directory;
  t.after(async () => {
    if (previousHome === undefined) delete process.env.TRELIO_CONFIG_HOME;
    else process.env.TRELIO_CONFIG_HOME = previousHome;
    await rm(directory, { recursive: true, force: true });
  });

  const { declaration, createVault, managedProfile } = refreshFixture();
  const origin = "https://trelio.ru";
  const { companyId, memberId, skillId } = declaration.localIdentity;
  const args = { companyId, projectId: null, skillId, releaseId: "11111111-1111-4111-8111-111111111111" };
  const connect = "connect_remote_agent_skill";
  const doctor = "doctor_remote_agent_skill";
  let openings = 0;
  const dependencies = {
    createOAuthVault: () => createVault({ credentialFile: path.join(directory, "personal.json") }),
    resolveDeclaration: async (_origin, input) => ({ ...declaration, skill: { id: skillId },
      localIdentity: { companyId: input.companyId, projectId: input.projectId, memberId, skillId },
      releaseId: input.releaseId }),
    loadCredential: (requestOrigin, exact, options) => loadPersonalCredential(requestOrigin, exact, { ...options,
      createOAuthVault: createVault, withCredentialState: withSyntheticCredentialState }),
    authorizeOAuth: async () => {
      openings++;
      throw new Error("Synthetic browser handoff");
    },
  };
  const run = (name, input = args, deps = dependencies) => executeRemoteMcpTool(origin, name, input, deps);

  let firstUse;
  await assert.rejects(run(doctor), error => {
    firstUse = error.details?.oauthSetup;
    assert.equal(error.code, "REMOTE_MCP_OAUTH_RECONNECT_REQUIRED");
    assert.equal(firstUse.state, "required");
    assert.deepEqual(firstUse.nextCall, { server: "trelio-remote-skills", tool: connect, arguments: args });
    return true;
  });
  assert.equal(openings, 0, "a doctor is always read-only");
  await assert.rejects(run(firstUse.nextCall.tool, firstUse.nextCall.arguments), /Synthetic browser handoff/u);
  assert.equal(openings, 1);

  const { tool, arguments: decision } = firstUse.recordNoAccess;
  const recorded = await run(tool, decision);
  assert.equal(JSON.parse(recorded.content[0].text).oauthSetup.state, "no_access");

  const nextRelease = { ...args, releaseId: "22222222-2222-4222-8222-222222222222" };
  let retry;
  const expectSuppressed = error => {
    assert.equal(error.code, "REMOTE_MCP_OAUTH_RECONNECT_REQUIRED");
    const setup = error.details.oauthSetup;
    assert.equal(setup.state, "no_access");
    assert.equal(setup.nextCall, undefined);
    retry = setup.retry;
    return true;
  };
  await assert.rejects(run(doctor, nextRelease), expectSuppressed);
  await assert.rejects(run("call_remote_agent_skill_tool", { ...nextRelease, toolName: "search", arguments: {} }), expectSuppressed);
  await assert.rejects(run(connect, nextRelease), expectSuppressed);
  assert.equal(openings, 1, "later calls must not open the browser");
  assert.deepEqual(retry.arguments, { ...nextRelease, oauthSetupDecision: "retry" });

  await assert.rejects(run(doctor, { ...args, companyId: "33333333-3333-4333-8333-333333333333" }),
    error => error.details.oauthSetup.state === "required");
  await assert.rejects(run(doctor, args, { ...dependencies, loadCredential: async () => {
    throw new RemoteMcpHostError("REMOTE_MCP_OAUTH_RECONNECT_REQUIRED", "Synthetic uncertain refresh");
  } }), error => error.details === null);
  await assert.rejects(run(retry.tool, retry.arguments), /Synthetic browser handoff/u);
  assert.equal(openings, 2);
});

for (const variation of ["company", "skill", "managed namespace"]) {
  test("OAuth refresh never shares tokens across " + variation, async () => {
    const { createVault, declaration, session, managedProfile } = refreshFixture();
    const other = { ...declaration, localIdentity: { ...declaration.localIdentity,
      ...(variation === "company" ? { companyId: "33333333-3333-4333-8333-333333333333" } : {}),
      ...(variation === "skill" ? { skillId: "other-mcp" } : {}),
    } };
    const namespace = variation === "managed namespace" ? "isolated:synthetic:other-device" : null;
    const firstVault = createVault({ credentialFile: "/unused/first.json", namespace: null });
    const otherVault = createVault({ credentialFile: "/unused/second.json", namespace });
    await firstVault.write("https://trelio.ru", declaration, session("first"));
    await otherVault.write("https://trelio.ru", other, session("second"));
    const started = deferred(), release = deferred(); let refreshes = 0;
    const options = { withCredentialState: withSyntheticCredentialState, createOAuthVault: createVault, refreshOAuth: async (_config, current) => {
      refreshes++; if (current.refreshToken === "synthetic-refresh-first") { started.resolve(); await release.promise; }
      return { ...current, accessToken: current.refreshToken + "-new", expiresAt: Date.now() + 3600000 };
    } };
    const first = loadPersonalCredential("https://trelio.ru", declaration, options);
    await started.promise;
    const second = namespace ? withWorkspaceExecutionProfile(managedProfile(namespace),
      () => loadPersonalCredential("https://trelio.ru", other, options)) : loadPersonalCredential("https://trelio.ru", other, options);
    // Let the second caller observe the already active first rotation. A single
    // event-loop boundary is a scheduling barrier, not a timing-based assertion.
    await new Promise(setImmediate); release.resolve();
    const result = await Promise.all([first, second]);
    assert.deepEqual(result, ["synthetic-refresh-first-new", "synthetic-refresh-second-new"]);
    assert.equal(refreshes, 2);
    assert.equal((await otherVault.read("https://trelio.ru", other)).accessToken, result[1]);
  });
}

test("OAuth caller joins its active refresh instead of reporting false reconnect", async () => {
  const { createVault, declaration, session } = refreshFixture();
  await createVault({ credentialFile: "/unused/shared.json" }).write("https://trelio.ru", declaration, session("shared"));
  const started = deferred(), release = deferred(); let refreshes = 0;
  const options = { withCredentialState: withSyntheticCredentialState, createOAuthVault: createVault, refreshOAuth: async (_config, current) => {
    refreshes++; started.resolve(); await release.promise;
    return { ...current, accessToken: "synthetic-shared-new", expiresAt: Date.now() + 3600000 };
  } };
  const first = loadPersonalCredential("https://trelio.ru", declaration, options);
  await started.promise;
  const second = loadPersonalCredential("https://trelio.ru", declaration, options);
  const outcome = Promise.allSettled([first, second]);
  await new Promise(setImmediate); release.resolve();
  assert.deepEqual(await outcome, [{ status: "fulfilled", value: "synthetic-shared-new" },
    { status: "fulfilled", value: "synthetic-shared-new" }]);
  assert.equal(refreshes, 1);
});

test("OAuth session removed before rotation returns reconnect without a TypeError or provider call", async () => {
  const { declaration, session } = refreshFixture(); let reads = 0, writes = 0, refreshes = 0;
  await assert.rejects(loadPersonalCredential("https://trelio.ru", declaration, {
    withCredentialState: withSyntheticCredentialState,
    createOAuthVault: () => ({ read: async () => ++reads === 1 ? session("removed") : null,
      write: async () => { writes++; } }),
    refreshOAuth: async () => { refreshes++; assert.fail("missing session cannot rotate"); },
  }), error => error.code === "REMOTE_MCP_OAUTH_RECONNECT_REQUIRED");
  assert.equal(writes, 0); assert.equal(refreshes, 0);
});

test("OAuth unknown refresh remains fenced and never retries its provider POST", async () => {
  const { createVault, declaration, session } = refreshFixture();
  await createVault({ credentialFile: "/unused/fenced.json" }).write("https://trelio.ru", declaration, session("fenced"));
  let refreshes = 0;
  const options = { withCredentialState: withSyntheticCredentialState, createOAuthVault: createVault, refreshOAuth: async () => {
    refreshes++; throw new Error("synthetic uncertain refresh");
  } };
  await assert.rejects(loadPersonalCredential("https://trelio.ru", declaration, options), /synthetic uncertain refresh/);
  await assert.rejects(loadPersonalCredential("https://trelio.ru", declaration, options),
    error => error.code === "REMOTE_MCP_OAUTH_RECONNECT_REQUIRED");
  assert.equal(refreshes, 1);
});


test("OAuth issuer changed between reads refuses before returning a replacement token", async () => {
  const { declaration, session } = refreshFixture(); let reads = 0, writes = 0, refreshes = 0;
  await assert.rejects(loadPersonalCredential("https://trelio.ru", declaration, {
    withCredentialState: withSyntheticCredentialState,
    createOAuthVault: () => ({ read: async () => ++reads === 1 ? session("before") : {
      ...session("replacement"), issuer: "https://other.example.test", expiresAt: Date.now() + 3600000,
    }, write: async () => { writes++; } }),
    refreshOAuth: async () => { refreshes++; assert.fail("changed issuer cannot rotate"); },
  }), error => error.code === "REMOTE_MCP_OAUTH_RECONNECT_REQUIRED");
  assert.equal(writes, 0); assert.equal(refreshes, 0);
});

test("Remote MCP accepts a protected-resource session for the exact published endpoint", async () => {
  const { createVault, declaration, session } = refreshFixture();
  const origin = "https://trelio.ru";
  const vault = createVault({ credentialFile: "/unused/cross-origin.json" });
  const external = { ...session("external"), issuer: "https://login.example.com",
    resource: config.endpoint, expiresAt: Date.now() + 3600000 };
  const options = { createOAuthVault: () => vault, withCredentialState: withSyntheticCredentialState };
  await vault.write(origin, declaration, external);
  assert.equal(await loadPersonalCredential(origin, declaration, options), external.accessToken);
  await vault.write(origin, declaration, { ...external, resource: `${config.endpoint}/other` });
  await assert.rejects(loadPersonalCredential(origin, declaration, options),
    { code: "REMOTE_MCP_OAUTH_RECONNECT_REQUIRED" });
});

test("OAuth cancelled joiner cannot receive another caller's eventual token", async () => {
  const { createVault, declaration, session } = refreshFixture();
  await createVault({ credentialFile: "/unused/cancel.json" }).write("https://trelio.ru", declaration, session("cancel"));
  const started = deferred(), release = deferred(); const controller = new AbortController(); let refreshes = 0;
  const options = { withCredentialState: withSyntheticCredentialState, createOAuthVault: createVault, refreshOAuth: async (_config, current) => {
    refreshes++; started.resolve(); await release.promise;
    return { ...current, accessToken: "synthetic-not-for-cancelled-caller", expiresAt: Date.now() + 3600000 };
  } };
  const first = loadPersonalCredential("https://trelio.ru", declaration, options);
  await started.promise;
  const second = loadPersonalCredential("https://trelio.ru", declaration, { ...options, signal: controller.signal });
  const outcomes = Promise.allSettled([first, second]);
  await new Promise(setImmediate); controller.abort(); release.resolve();
  const [success, cancelled] = await outcomes;
  assert.equal(success.status, "fulfilled"); assert.equal(cancelled.status, "rejected");
  assert.equal(cancelled.reason.name, "AbortError"); assert.equal(refreshes, 1);
});

test('forget waits for an active OAuth rotation and cannot resurrect its credential', async () => {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'trelio-oauth-forget-race-')));
  const { createVault, declaration, session, managedProfile } = refreshFixture();
  const profile = { ...managedProfile('isolated:synthetic:forget-race'), resolveRemoteMcpCredentialDirectory: () => root };
  const started = deferred(), release = deferred();
  try {
    await withWorkspaceExecutionProfile(profile, async () => {
      const vault = createVault({ credentialFile: '/unused/synthetic', namespace: profile.remoteMcpCredentialNamespace });
      await vault.write('https://trelio.ru', declaration, session('forget'));
      const options = { createOAuthVault: createVault, refreshOAuth: async (_config, current) => {
        started.resolve(); await release.promise;
        return { ...current, accessToken: 'synthetic-rotated', expiresAt: Date.now() + 3600000 };
      } };
      const first = loadPersonalCredential('https://trelio.ru', declaration, options);
      await started.promise;
      const forgotten = forgetPersonalCredential('https://trelio.ru', declaration, options);
      await new Promise(setImmediate); release.resolve();
      await first; assert.equal(await forgotten, true);
      assert.equal(await vault.read('https://trelio.ru', declaration), null);
    });
  } finally { release.resolve(); await rm(root, { recursive: true, force: true }); }
});

for (const uncertain of [false, true]) test(`independent MCP processes share one OAuth rotation; uncertain=${uncertain}`, { timeout: 45_000 }, async () => {
  // Only the OS keyring and token endpoint are synthetic. Both child hosts use
  // production vault identity/codec, credential loader and native account lock.
  // A real POST is held while the second process enters; no token reaches the
  // parent stdout, model-visible error or process argv/environment.
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "trelio-oauth-two-hosts-")));
  const vaultFile = path.join(root, "synthetic-os-vault.json");
  const { declaration, session } = refreshFixture();
  const next = { ...session("cross-process"), accessToken: "synthetic-rotated", expiresAt: Date.now() + 3600000 };
  await writePrivateJsonFile(vaultFile, { serialized: JSON.stringify({ schemaVersion: 1,
    account: (await import("../host-runtime/scripts/trelio-remote-mcp-oauth-vault.mjs")).remoteMcpOAuthSessionAccount("https://trelio.ru", declaration),
    fingerprint: declaration.remoteMcp.configFingerprint, ...session("cross-process") }) });
  const started = deferred(), release = deferred(); let posts = 0;
  const server = http.createServer(async (request, response) => {
    posts++; request.resume(); started.resolve(); await release.promise;
    if (uncertain) response.destroy();
    else { response.setHeader("Content-Type", "application/json"); response.end(JSON.stringify(next)); }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const moduleUrl = name => new URL(`../host-runtime/scripts/${name}.mjs`, import.meta.url).href;
  const script = `
    import { loadPersonalCredential } from ${JSON.stringify(moduleUrl("trelio-remote-mcp"))};
    import { createRemoteMcpOAuthVault } from ${JSON.stringify(moduleUrl("trelio-remote-mcp-oauth-vault"))};
    import { readPrivateJsonFile, writePrivateJsonFile } from ${JSON.stringify(moduleUrl("trelio-workspace"))};
    const file = ${JSON.stringify(vaultFile)};
    const options = { createOAuthVault: input => { const vault = createRemoteMcpOAuthVault({ ...input, platform: "linux",
      linuxSecretTool: async (mode, _account, serialized) => mode === "lookup"
        ? (await readPrivateJsonFile(file)).serialized : writePrivateJsonFile(file, { serialized }) });
      return { ...vault, read: async (...args) => { const value = await vault.read(...args);
        if (value?.refreshInProgress) process.send({ stage: "contended" }); return value; } }; },
      refreshOAuth: async () => { const result = await fetch(${JSON.stringify(`http://127.0.0.1:${server.address().port}/token`)}, { method: "POST" }); return result.json(); } };
    process.send({ stage: "entered" });
    try { const token = await loadPersonalCredential("https://trelio.ru", ${JSON.stringify(declaration)}, options);
      process.send({ stage: "done", ready: token === "synthetic-rotated" }); }
    catch (error) { process.send({ stage: "done", refusal: error.code === "REMOTE_MCP_OAUTH_RECONNECT_REQUIRED" ? "reconnect" : "uncertain" }); }
  `;
  const children = [], closures = [];
  const start = () => {
    const child = spawn(process.execPath, ["--input-type=module", "-e", script], {
      env: { ...process.env, TRELIO_CONFIG_HOME: path.join(root, "config") }, timeout: 35_000,
      stdio: ["ignore", "pipe", "pipe", "ipc"],
    });
    children.push(child);
    let bytes = 0;
    for (const stream of [child.stdout, child.stderr]) stream.on("data", value => { bytes += value.length; });
    const entered = deferred(), contended = deferred(), done = deferred();
    child.on("message", value => { if (value.stage === "entered") entered.resolve(); if (value.stage === "contended") contended.resolve(); if (value.stage === "done") done.resolve(value); });
    const closed = new Promise((resolve, reject) => {
      child.on("error", reject);
      child.on("close", code => code === 0 && bytes === 0 ? resolve() : reject(new Error("synthetic child failed without diagnostic output")));
    });
    closures.push(closed.catch(() => undefined));
    return { entered: entered.promise, contended: contended.promise, done: done.promise, closed };
  };
  try {
    const beforeDone = (stage, child) => Promise.race([stage, child.done.then(value => {
      throw new Error(`synthetic child settled before barrier: ${value.refusal || 'ready'}`);
    }), child.closed.then(() => { throw new Error('synthetic child closed before barrier'); })]);
    const first = start(); await beforeDone(started.promise, first);
    const second = start(); await beforeDone(second.contended, second);
    release.resolve();
    const [one, two] = await Promise.all([first.done, second.done]);
    await Promise.all([first.closed, second.closed]);
    assert.equal(posts, 1, "the second process must not replay the POST");
    if (uncertain) { assert.equal(one.refusal, "uncertain"); assert.equal(two.refusal, "reconnect"); }
    else { assert.equal(one.ready, true); assert.equal(two.ready, true); }
    const saved = JSON.parse((await readPrivateJsonFile(vaultFile)).serialized);
    assert.equal(saved.refreshInProgress, uncertain);
  } finally {
    release.resolve();
    for (const child of children) if (child.exitCode === null) child.kill();
    await Promise.all(closures);
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  }
});
