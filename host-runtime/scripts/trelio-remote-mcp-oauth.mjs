/**
 * OAuth 2.1 public-client flow for the fixed MCP 2025-03-26 transport.
 *
 * Registration, metadata and token traffic use pinned public DNS and TLS.
 * Third-party MCP resources can name a separate issuer in their protected
 * resource metadata. Native Trelio OAuth keeps its fixed issuer.
 */
import crypto from "node:crypto";
import http from "node:http";
import https from "node:https";
import { getDesktopOAuthProfile } from "./trelio-component-versions.mjs";
import { isTransientConnectionCode, isTransientGatewayStatus,
  withSafeTransportRetries, withTrelioCallBudget } from "./trelio-hook-private-session.mjs";
import { openBrowser, browserOpenDiagnostics, renderLocalFormMessage, LOCAL_FORM_CSP } from "./trelio-workspace.mjs";

const MAX_OAUTH_RESPONSE_BYTES = 256 * 1024;
const OAUTH_TIMEOUT_MS = 20_000;
const OAUTH_METADATA_ATTEMPT_MS = 6_000;
const CALLBACK_TIMEOUT_MS = 10 * 60 * 1_000;
// Identify the Node HTTP client as Node, just as Node's own fetch does.
// Static-client providers can require a User-Agent on their public OAuth
// routes. Keep the pinned https transport, including its DNS and redirect checks.
export const REMOTE_MCP_NODE_USER_AGENT = "node";

// This public HTTPS URL is the OAuth client_id. The authorization server
// fetches the JSON from it, so it must match the published document exactly
// and stay stable across host releases and refreshes.
export const REMOTE_MCP_CLIENT_METADATA_ID =
  "https://cdn.jsdelivr.net/gh/trelio-ru/agent-workspaces-runtime@main/docs/remote-mcp-client-metadata.json";

// The native connection and the OAuth engine share this inventory so a client
// cannot reach the browser with a profile the engine does not recognize.
export const TRELIO_NATIVE_OAUTH_CLIENT_IDS = Object.freeze({
  codex: "trelio_agent_workspaces_v1",
  "kimi-work": "trelio_kimi_work_agent_workspaces_v1",
  "mimo-desktop": "trelio_mimo_desktop_agent_workspaces_v1",
  "minimax-code": "trelio_minimax_code_agent_workspaces_v1",
  cursor: getDesktopOAuthProfile("cursor").id,
  antigravity: getDesktopOAuthProfile("antigravity").id,
  multitool: "trelio_multitool_agent_workspaces_v1",
});
const TRELIO_NATIVE_OAUTH_RESOURCE = "https://trelio.ru/mcp";

export class RemoteMcpOAuthError extends Error {
  constructor(code, message, diagnostics, oauthStage) {
    super(message);
    this.code = code;
    // Only the opener's closed structural projection is accepted here. Never
    // attach the original process Error, callback URL, code or token response.
    if (diagnostics) this.browser = diagnostics;
    if (oauthStage) this.oauthStage = oauthStage;
  }
}

const fail = (code, message) => new RemoteMcpOAuthError(code, message);
// Keep retry evidence local to this transport. A typed HTTP/connection error
// keeps its old public code and cannot turn a TLS or authorization refusal
// into a retry based on its text.
const transientOAuthResponses = new WeakSet();
const OAUTH_TIMEOUT_MESSAGES = Object.freeze({
  metadata: "Не удалось вовремя получить настройки входа. Страница входа ещё не открывалась.",
  client_registration: "Сервер авторизации не подтвердил подготовку входа вовремя. Страница входа ещё не открывалась.",
  browser_confirmation: "За 10 минут подтверждение входа не поступило.",
  token_exchange: "Подтверждение из браузера получено. Сервер авторизации не ответил вовремя при завершении входа.",
});

// Keep the existing timeout code for clients that already handle it. Only a
// host-owned OAuth boundary knows whether the browser confirmation arrived.
// In particular, a lost token response cannot authorize replay of its code.
export const withOAuthTimeoutStage = async (stage, run) => {
  try { return await run(); }
  catch (error) {
    if (!(error instanceof RemoteMcpOAuthError) || error.code !== "REMOTE_MCP_OAUTH_TIMEOUT") throw error;
    throw new RemoteMcpOAuthError(error.code, OAUTH_TIMEOUT_MESSAGES[stage], error.browser, stage);
  }
};
const baseOrigin = (endpoint) => new URL(endpoint).origin;
const sameOriginUrl = (candidate, origin) => {
  let url;
  try { url = new URL(candidate); } catch { throw fail("REMOTE_MCP_OAUTH_METADATA_INVALID", "OAuth endpoint некорректен."); }
  if (
    url.origin !== origin
    || url.protocol !== "https:"
    || url.username
    || url.password
    || url.hash
  ) {
    throw fail("REMOTE_MCP_OAUTH_ORIGIN_BLOCKED", "OAuth endpoint не совпал с origin сервера авторизации.");
  }
  return url.toString();
};

const readJson = (body) => {
  try {
    const value = JSON.parse(body.toString("utf8"));
    if (value && typeof value === "object" && !Array.isArray(value)) return value;
  } catch { /* A malformed provider response must remain a bounded error. */ }
  throw fail("REMOTE_MCP_OAUTH_RESPONSE_INVALID", "OAuth server вернул некорректный JSON.");
};

export const oauthHttpJson = async (
  url,
  { method = "GET", contentType = null, body = null, signal } = {},
  { resolveEndpoint, identifyNodeClient = false } = {},
) => {
  if (typeof resolveEndpoint !== "function") throw new TypeError("resolveEndpoint is required");
  if (signal?.aborted) throw fail("REMOTE_MCP_OAUTH_CANCELLED", "OAuth-подключение отменено.");
  const startedAt = Date.now();
  let lookupTimer;
  let lookupAbort;
  let safe;
  try {
    // DNS resolution is inside the same absolute bound as the HTTP request.
    // A late resolver cannot start network I/O after cancellation or timeout.
    safe = await Promise.race([
      resolveEndpoint(url),
      new Promise((_, reject) => {
        lookupTimer = setTimeout(() => reject(fail(
          "REMOTE_MCP_OAUTH_TIMEOUT", "OAuth server не ответил вовремя.",
        )), OAUTH_TIMEOUT_MS);
      }),
      new Promise((_, reject) => {
        lookupAbort = () => reject(fail("REMOTE_MCP_OAUTH_CANCELLED", "OAuth-подключение отменено."));
        signal?.addEventListener("abort", lookupAbort, { once: true });
      }),
    ]);
  } finally {
    if (lookupTimer) clearTimeout(lookupTimer);
    if (lookupAbort) signal?.removeEventListener("abort", lookupAbort);
  }
  if (signal?.aborted) throw fail("REMOTE_MCP_OAUTH_CANCELLED", "OAuth-подключение отменено.");
  const remainingMs = OAUTH_TIMEOUT_MS - (Date.now() - startedAt);
  if (remainingMs <= 0) throw fail("REMOTE_MCP_OAUTH_TIMEOUT", "OAuth server не ответил вовремя.");
  const source = body === null ? null : Buffer.from(body, "utf8");
  if (source && source.length > MAX_OAUTH_RESPONSE_BYTES) {
    throw fail("REMOTE_MCP_OAUTH_REQUEST_TOO_LARGE", "OAuth request превысил лимит.");
  }
  const transport = safe.endpoint.protocol === "https:" ? https : http;
  return new Promise((resolve, reject) => {
    let settled = false;
    let outgoing;
    const finish = (error, result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      if (error) {
        outgoing?.destroy();
        const failure = error instanceof RemoteMcpOAuthError
          ? error : fail("REMOTE_MCP_OAUTH_NETWORK_ERROR", "OAuth server недоступен.");
        if (isTransientConnectionCode(error.code)) transientOAuthResponses.add(failure);
        reject(failure);
      } else resolve(result);
    };
    const onAbort = () => finish(fail("REMOTE_MCP_OAUTH_CANCELLED", "OAuth-подключение отменено."));
    const timer = setTimeout(() => finish(fail("REMOTE_MCP_OAUTH_TIMEOUT", "OAuth server не ответил вовремя.")), remainingMs);
    if (signal?.aborted) { onAbort(); return; }
    signal?.addEventListener("abort", onAbort, { once: true });
    outgoing = transport.request({
      protocol: safe.endpoint.protocol,
      hostname: safe.endpoint.hostname,
      port: safe.endpoint.port || undefined,
      path: `${safe.endpoint.pathname}${safe.endpoint.search}`,
      servername: safe.endpoint.hostname,
      method,
      headers: {
        accept: "application/json",
        ...(identifyNodeClient ? { "user-agent": REMOTE_MCP_NODE_USER_AGENT } : {}),
        ...(contentType ? { "content-type": contentType } : {}),
        ...(source ? { "content-length": String(source.length) } : {}),
      },
      lookup: (_hostname, options, callback) => {
        if (options?.all) callback(null, [{ address: safe.address, family: safe.family }]);
        else callback(null, safe.address, safe.family);
      },
    }, (incoming) => {
      const statusCode = incoming.statusCode || 0;
      // Redirects are intentionally never followed. A provider metadata or
      // token endpoint cannot move the host to an unreviewed network target.
      if (statusCode >= 300 && statusCode < 400) {
        incoming.resume();
        finish(fail("REMOTE_MCP_OAUTH_REDIRECT_BLOCKED", "OAuth server ответил перенаправлением."));
        return;
      }
      const chunks = [];
      let size = 0;
      incoming.on("data", (chunk) => {
        size += chunk.length;
        if (size > MAX_OAUTH_RESPONSE_BYTES) {
          incoming.destroy();
          finish(fail("REMOTE_MCP_OAUTH_RESPONSE_TOO_LARGE", "OAuth response превысил лимит."));
        } else chunks.push(chunk);
      });
      incoming.on("error", (error) => finish(error));
      incoming.on("end", () => {
        if (settled) return;
        const responseBody = Buffer.concat(chunks);
        if (statusCode === 404) {
          finish(null, { statusCode, body: null });
          return;
        }
        if (statusCode < 200 || statusCode >= 300) {
          const failure = fail(
            statusCode === 400 || statusCode === 401 || statusCode === 403
              ? "REMOTE_MCP_OAUTH_REJECTED"
              : "REMOTE_MCP_OAUTH_HTTP_ERROR",
            `OAuth server завершил запрос с HTTP ${statusCode}.`,
          );
          if (isTransientGatewayStatus(statusCode)) transientOAuthResponses.add(failure);
          finish(failure);
          return;
        }
        try { finish(null, { statusCode, body: readJson(responseBody) }); }
        catch (error) { finish(error); }
      });
    });
    outgoing.on("error", (error) => finish(error));
    outgoing.end(source);
  });
};

// This entry point sends only the pinned metadata GET. Registration, token
// exchange/refresh and the browser callback continue through their own paths.
export const readRemoteMcpOAuthMetadata = (url, { httpJson = oauthHttpJson, signal, ...transport }) => {
  const timeout = () => fail("REMOTE_MCP_OAUTH_TIMEOUT", "OAuth server не ответил вовремя.");
  return withTrelioCallBudget(budget => withSafeTransportRetries(
    attemptBudget => withTrelioCallBudget(
      attemptSignal => httpJson(url, { signal: attemptSignal }, transport),
      { signal: attemptBudget, timeoutMs: OAUTH_METADATA_ATTEMPT_MS, timeoutError: timeout },
    ), {
      signal: budget,
      isRetryable: error => (error instanceof RemoteMcpOAuthError && error.code === "REMOTE_MCP_OAUTH_TIMEOUT")
        || transientOAuthResponses.has(error) || (error instanceof Error && isTransientConnectionCode(error.code)),
    },
  ), { signal, timeoutMs: OAUTH_TIMEOUT_MS, timeoutError: timeout });
};

const authorizationMetadataUrl = (issuer) => {
  let url;
  try { url = new URL(issuer); } catch {
    throw fail("REMOTE_MCP_OAUTH_METADATA_INVALID", "Некорректный OAuth issuer.");
  }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) {
    throw fail("REMOTE_MCP_OAUTH_METADATA_INVALID", "OAuth issuer должен быть HTTPS URL без query и fragment.");
  }
  // RFC 8414 inserts the well-known prefix before a tenant path.
  return `${url.origin}/.well-known/oauth-authorization-server${url.pathname === "/" ? "" : url.pathname}`;
};

const isMetadataAccessRefusal = (error) => error instanceof RemoteMcpOAuthError
  && error.code === "REMOTE_MCP_OAUTH_REJECTED";

const readProtectedResourceIssuer = async (resource, readMetadata, previousIssuer) => {
  const { origin, pathname } = new URL(resource);
  const root = `${origin}/.well-known/oauth-protected-resource`;
  // RFC 9728 publishes a path-specific document before the host-wide fallback.
  // Both requests target the declared MCP host and carry no credentials.
  for (const url of pathname === "/" ? [root] : [`${root}${pathname}`, root]) {
    let response;
    try { response = await readMetadata(url); } catch (error) {
      if (!isMetadataAccessRefusal(error)) throw error;
      continue;
    }
    if (response.statusCode === 404) continue;
    const metadata = response.body;
    if (metadata?.resource !== resource || !Array.isArray(metadata.authorization_servers)
      || typeof metadata.authorization_servers[0] !== "string") {
      throw fail("REMOTE_MCP_OAUTH_METADATA_INVALID", "OAuth-метаданные не совпали с объявленным MCP-ресурсом.");
    }
    // Keep an existing session on the issuer that issued its token even when
    // the provider advertises more issuers or changes their order.
    if (previousIssuer && !metadata.authorization_servers.includes(previousIssuer)) {
      throw fail("REMOTE_MCP_OAUTH_ISSUER_MISMATCH", "OAuth issuer изменился. Подключите Remote MCP заново.");
    }
    return previousIssuer ?? metadata.authorization_servers[0];
  }
  return null;
};

export const discoverRemoteMcpOAuth = async (config, {
  resourceDiscovery = false, previousResourceIssuer = null, previousClientId = null, ...options
} = {}) => {
  const usesStaticClient = config.authentication?.clientRegistration === "static";
  const resumingMetadataClient = !usesStaticClient && previousClientId === REMOTE_MCP_CLIENT_METADATA_ID;
  const readMetadata = (url) => readRemoteMcpOAuthMetadata(url, {
    ...options,
    identifyNodeClient: usesStaticClient,
  });
  let issuer = baseOrigin(config.endpoint);
  let metadata;
  let legacyRefusal;
  let resource;
  if (!previousResourceIssuer) {
    // Existing providers keep their successful same-origin flow. A conclusive
    // HTTP refusal can mean their OAuth server is only advertised by the MCP.
    try { metadata = await readMetadata(authorizationMetadataUrl(issuer)); } catch (error) {
      if (!resourceDiscovery || !isMetadataAccessRefusal(error)) throw error;
      legacyRefusal = error;
    }
  }
  if (previousResourceIssuer || (resourceDiscovery && (!metadata || metadata.statusCode === 404))) {
    const resourceIssuer = await readProtectedResourceIssuer(config.endpoint, readMetadata, previousResourceIssuer);
    if (resourceIssuer !== null) {
      issuer = resourceIssuer;
      resource = config.endpoint;
      metadata = await readMetadata(authorizationMetadataUrl(issuer));
    } else if (previousResourceIssuer) {
      throw fail("REMOTE_MCP_OAUTH_ISSUER_MISMATCH", "MCP-ресурс больше не объявляет OAuth issuer сохранённой сессии.");
    }
  }
  if (!metadata) throw legacyRefusal;
  const origin = baseOrigin(issuer);
  if (metadata.statusCode === 404) {
    if (usesStaticClient || resumingMetadataClient || resource) {
      throw fail("REMOTE_MCP_OAUTH_METADATA_INVALID", "OAuth server не опубликовал метаданные.");
    }
    // The pinned protocol explicitly defines these fallback paths. A timeout,
    // 5xx or malformed document never causes this fallback.
    return {
      issuer: origin,
      authorizationEndpoint: `${origin}/authorize`,
      tokenEndpoint: `${origin}/token`,
      registrationEndpoint: `${origin}/register`,
    };
  }
  const value = metadata.body;
  // Keep the existing registration path for releases whose provider offers
  // DCR. Otherwise a third-party issuer can opt into the host's public
  // metadata client. Refresh keeps the original client even if DCR is added.
  const usesMetadataClient = resumingMetadataClient
    || (!usesStaticClient && resourceDiscovery && previousClientId === null
      && !value?.registration_endpoint && value?.client_id_metadata_document_supported === true);
  if (value?.issuer !== issuer || (!usesStaticClient && !usesMetadataClient && !value.registration_endpoint)) {
    throw fail("REMOTE_MCP_OAUTH_METADATA_INVALID", "OAuth issuer или registration endpoint не прошёл проверку.");
  }
  if (
    (usesMetadataClient && previousClientId === null && !Array.isArray(value.code_challenge_methods_supported))
    || (Array.isArray(value.code_challenge_methods_supported)
      && !value.code_challenge_methods_supported.includes("S256"))
  ) {
    throw fail("REMOTE_MCP_OAUTH_PKCE_UNSUPPORTED", "OAuth server не объявил PKCE S256.");
  }
  if (usesStaticClient && (!Array.isArray(value.code_challenge_methods_supported)
    || !Array.isArray(value.token_endpoint_auth_methods_supported)
    || !value.token_endpoint_auth_methods_supported.includes("none"))) {
    throw fail("REMOTE_MCP_OAUTH_METADATA_INVALID", "OAuth server должен объявить PKCE S256 и поддержку публичного клиента.");
  }
  return {
    issuer,
    ...(resource ? { resource } : {}),
    authorizationEndpoint: sameOriginUrl(value.authorization_endpoint, origin),
    tokenEndpoint: sameOriginUrl(value.token_endpoint, origin),
    // A published public client is bound to this issuer. Never use a provider's
    // registration endpoint for that client, even when the provider offers DCR.
    registrationEndpoint: usesStaticClient || usesMetadataClient
      ? null : sameOriginUrl(value.registration_endpoint, origin),
    ...(usesMetadataClient ? { metadataClientId: REMOTE_MCP_CLIENT_METADATA_ID } : {}),
  };
};

const tokenFromResponse = (body, previousRefreshToken = null, maximumLifetimeSeconds = 86_400) => {
  if (
    typeof body?.token_type !== "string"
    || body.token_type.toLowerCase() !== "bearer"
    || typeof body.access_token !== "string"
    || body.access_token.length < 8
    || body.access_token.length > 16_384
    || /[\r\n\0]/u.test(body.access_token)
    || !Number.isFinite(body.expires_in)
    || body.expires_in <= 0
    || body.expires_in > maximumLifetimeSeconds
  ) {
    throw fail("REMOTE_MCP_OAUTH_TOKEN_INVALID", "OAuth token response не прошёл проверку.");
  }
  const refreshToken = body.refresh_token ?? previousRefreshToken;
  if (refreshToken !== null && (typeof refreshToken !== "string" || refreshToken.length < 8 || refreshToken.length > 16_384 || /[\r\n\0]/u.test(refreshToken))) {
    throw fail("REMOTE_MCP_OAUTH_TOKEN_INVALID", "OAuth refresh token не прошёл проверку.");
  }
  return {
    accessToken: body.access_token,
    refreshToken,
    expiresAt: Date.now() + body.expires_in * 1_000,
  };
};

const waitForOAuthCallback = async ({ issuer, openBrowserFn, buildAuthorizeUrl, signal, expiresAt, onManualAuthorization }) => {
  if (signal?.aborted) throw fail("REMOTE_MCP_OAUTH_CANCELLED", "OAuth-подключение отменено.");
  let expectedPort = 0;
  const state = crypto.randomBytes(32).toString("base64url");
  let resolveCallback;
  let rejectCallback;
  let callbackSettled = false;
  let browser;
  const openerController = new AbortController();
  const openerSignal = signal ? AbortSignal.any([signal, openerController.signal]) : openerController.signal;
  const callback = new Promise((resolve, reject) => {
    resolveCallback = value => { callbackSettled = true; resolve(value); };
    rejectCallback = error => { callbackSettled = true; reject(error); };
  });
  callback.catch(() => undefined);
  const server = http.createServer((incoming, outgoing) => {
    const host = `127.0.0.1:${expectedPort}`;
    if (
      incoming.method !== "GET"
      || callbackSettled
      || Date.now() >= expiresAt
      || incoming.headers.host !== host
      || incoming.socket.remoteAddress !== "127.0.0.1"
      || incoming.socket.localAddress !== "127.0.0.1"
      || incoming.socket.localPort !== expectedPort
    ) {
      outgoing.writeHead(403, { "cache-control": "no-store" }).end("Forbidden");
      return;
    }
    const url = new URL(incoming.url || "/", `http://${host}`);
    if (
      url.pathname !== "/callback"
      || url.searchParams.getAll("state").length !== 1
      || url.searchParams.get("state") !== state
      || url.searchParams.getAll("code").length > 1
      || url.searchParams.getAll("iss").length > 1
    ) {
      outgoing.writeHead(403, { "cache-control": "no-store" }).end("Forbidden");
      return;
    }
    if (url.searchParams.has("iss") && url.searchParams.get("iss") !== issuer) {
      outgoing.writeHead(403, { "cache-control": "no-store" }).end("Forbidden");
      rejectCallback(fail("REMOTE_MCP_OAUTH_ISSUER_MISMATCH", "OAuth callback issuer не совпал."));
      return;
    }
    const code = url.searchParams.get("code");
    if (!code || code.length > 4_096 || url.searchParams.has("error")) {
      outgoing.writeHead(400, { "cache-control": "no-store" }).end("Authorization failed");
      rejectCallback(fail("REMOTE_MCP_OAUTH_REJECTED", "OAuth-подключение отклонено."));
      return;
    }
    outgoing.writeHead(200, {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "content-security-policy": LOCAL_FORM_CSP,
      "referrer-policy": "no-referrer",
    }).end(renderLocalFormMessage("Авторизация получена", "Ответ сервиса получен. Подключение проверяется в приложении; эту вкладку можно закрыть.", "pending"));
    resolveCallback(code);
  });
  let timeout;
  let onAbort;
  try {
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    expectedPort = server.address().port;
    const redirectUri = `http://127.0.0.1:${expectedPort}/callback`;
    // One deadline covers registration, OS handoff and manual completion.
    // Polling or choosing a different browser never renews state/PKCE/port.
    timeout = setTimeout(() => rejectCallback(new RemoteMcpOAuthError("REMOTE_MCP_OAUTH_TIMEOUT",
      OAUTH_TIMEOUT_MESSAGES.browser_confirmation, browser, "browser_confirmation")), Math.max(1, expiresAt - Date.now()));
    onAbort = () => rejectCallback(fail("REMOTE_MCP_OAUTH_CANCELLED", "OAuth-подключение отменено."));
    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) onAbort();
    const handoff = (async () => {
      const authorizeUrl = await buildAuthorizeUrl({ redirectUri, state });
      if (callbackSettled) return callback;
      try { await openBrowserFn(authorizeUrl, { signal: openerSignal }); }
      catch (error) {
        // A valid callback may beat a slow OS helper. Cancellation and an
        // already terminal callback must never expose a stale manual link.
        if (callbackSettled) return callback;
        if (signal?.aborted) throw fail("REMOTE_MCP_OAUTH_CANCELLED", "OAuth-подключение отменено.");
        browser = browserOpenDiagnostics(error);
        if (!onManualAuthorization) throw new RemoteMcpOAuthError("REMOTE_MCP_OAUTH_BROWSER_OPEN_FAILED",
          "Не удалось открыть OAuth-страницу в браузере.", browser);
        // The caller may return this START URL to the human via ordinary tool
        // output. Verifier, callback code and tokens remain process-only.
        onManualAuthorization(Object.freeze({ authorizationUrl: authorizeUrl,
          expiresAt: new Date(expiresAt).toISOString(), browser }));
      }
      return callback;
    })();
    const code = await Promise.race([callback, handoff]);
    return { code, redirectUri };
  } finally {
    openerController.abort();
    if (timeout) clearTimeout(timeout);
    if (onAbort) signal?.removeEventListener("abort", onAbort);
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
};

export const connectRemoteMcpOAuth = async (
  config,
  { resolveEndpoint, openBrowserFn = openBrowser, httpJson = oauthHttpJson, signal,
    // Host-only options: the native Trelio client shares this SAME S256/state/
    // origin-bound callback engine. External skill declarations cannot set them.
    clientName = "Trelio Remote MCP host", resource = null, maximumLifetimeSeconds = 86_400,
    resourceDiscovery = false,
    publicClientId = null, onManualAuthorization, onAuthorizationReceived } = {},
) => {
  const expiresAt = Date.now() + CALLBACK_TIMEOUT_MS;
  const usesStaticClient = config.authentication.clientRegistration === "static";
  // The native Trelio shortcut remains a separate host-owned profile. The
  // external preregistered client ID comes from the validated provider release.
  if (publicClientId !== null && (usesStaticClient || !Object.values(TRELIO_NATIVE_OAUTH_CLIENT_IDS).includes(publicClientId)
    || config.endpoint !== TRELIO_NATIVE_OAUTH_RESOURCE || resource !== TRELIO_NATIVE_OAUTH_RESOURCE)) {
    throw fail("REMOTE_MCP_OAUTH_PROFILE_INVALID", "Недопустимый public OAuth profile.");
  }
  const metadata = await withOAuthTimeoutStage("metadata", () =>
    discoverRemoteMcpOAuth(config, { resolveEndpoint, httpJson, signal, resourceDiscovery }));
  const verifier = crypto.randomBytes(32).toString("base64url");
  const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
  const scopes = config.authentication.scopes.join(" ");
  const fixedClientId = usesStaticClient
    ? config.authentication.clientId
    : publicClientId ?? metadata.metadataClientId ?? null;
  const oauthResource = metadata.resource ?? (usesStaticClient || metadata.metadataClientId
    ? config.endpoint : resource);
  let clientId = fixedClientId;
  const { code, redirectUri } = await waitForOAuthCallback({
    issuer: metadata.issuer,
    openBrowserFn,
    signal,
    expiresAt,
    onManualAuthorization,
    buildAuthorizeUrl: async ({ redirectUri: callbackUrl, state }) => {
      if (fixedClientId === null) {
        const registration = await withOAuthTimeoutStage("client_registration", () => httpJson(metadata.registrationEndpoint, {
          method: "POST",
          contentType: "application/json",
          body: JSON.stringify({
            client_name: clientName,
            application_type: "native",
            redirect_uris: [callbackUrl],
            grant_types: ["authorization_code", "refresh_token"],
            response_types: ["code"],
            token_endpoint_auth_method: "none",
            scope: scopes,
          }),
          signal,
        }, { resolveEndpoint }));
        clientId = registration.body?.client_id;
        if (
          typeof clientId !== "string"
          || !clientId
          || clientId.length > 1_024
          || registration.body?.token_endpoint_auth_method !== "none"
          || (Array.isArray(registration.body?.redirect_uris)
            && !registration.body.redirect_uris.includes(callbackUrl))
        ) {
          throw fail("REMOTE_MCP_OAUTH_REGISTRATION_INVALID", "OAuth client registration не вернул client_id.");
        }
      }
      const url = new URL(metadata.authorizationEndpoint);
      url.searchParams.set("response_type", "code");
      url.searchParams.set("client_id", clientId);
      url.searchParams.set("redirect_uri", callbackUrl);
      url.searchParams.set("code_challenge", challenge);
      url.searchParams.set("code_challenge_method", "S256");
      url.searchParams.set("state", state);
      url.searchParams.set("scope", scopes);
      if (oauthResource !== null) url.searchParams.set("resource", oauthResource);
      return url.toString();
    },
  });
  onAuthorizationReceived?.();
  const tokenResponse = await withOAuthTimeoutStage("token_exchange", () => httpJson(metadata.tokenEndpoint, {
    method: "POST",
    contentType: "application/x-www-form-urlencoded",
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      client_id: clientId,
      redirect_uri: redirectUri,
      code_verifier: verifier,
      ...(oauthResource === null ? {} : { resource: oauthResource }),
    }).toString(),
    signal,
  }, { resolveEndpoint, identifyNodeClient: usesStaticClient }));
  if (typeof tokenResponse.body?.scope === "string") {
    const granted = new Set(tokenResponse.body.scope.split(/\s+/u));
    if (config.authentication.scopes.some((scope) => !granted.has(scope))) {
      throw fail("REMOTE_MCP_OAUTH_SCOPE_MISMATCH", "OAuth server не предоставил объявленные scopes.");
    }
  }
  return {
    issuer: metadata.issuer,
    ...(metadata.resource ? { resource: metadata.resource } : {}),
    clientId,
    ...tokenFromResponse(tokenResponse.body, null, maximumLifetimeSeconds),
  };
};

export const refreshRemoteMcpOAuth = async (
  config,
  session,
  { resolveEndpoint, httpJson = oauthHttpJson, signal } = {},
) => {
  if (!session.refreshToken) {
    throw fail("REMOTE_MCP_OAUTH_RECONNECT_REQUIRED", "OAuth-сессия истекла. Подключите Remote MCP заново.");
  }
  const usesStaticClient = config.authentication.clientRegistration === "static";
  if (usesStaticClient && session.clientId !== config.authentication.clientId) {
    throw fail("REMOTE_MCP_OAUTH_RECONNECT_REQUIRED", "OAuth клиент изменился. Подключите Remote MCP заново.");
  }
  const metadata = await discoverRemoteMcpOAuth(config, {
    resolveEndpoint, httpJson, signal,
    previousClientId: session.clientId,
    previousResourceIssuer: session.resource === config.endpoint ? session.issuer : null,
  });
  if (metadata.issuer !== session.issuer) {
    throw fail("REMOTE_MCP_OAUTH_ISSUER_MISMATCH", "OAuth issuer изменился. Подключите Remote MCP заново.");
  }
  const response = await httpJson(metadata.tokenEndpoint, {
    method: "POST",
    contentType: "application/x-www-form-urlencoded",
    body: new URLSearchParams({
      grant_type: "refresh_token",
      client_id: session.clientId,
      refresh_token: session.refreshToken,
      ...(metadata.resource || usesStaticClient || metadata.metadataClientId ? { resource: config.endpoint } : {}),
    }).toString(),
    signal,
  }, { resolveEndpoint, identifyNodeClient: usesStaticClient });
  return {
    ...session,
    ...tokenFromResponse(response.body, session.refreshToken),
  };
};
