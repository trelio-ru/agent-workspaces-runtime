import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import vm from "node:vm";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import {
  assertBrowserFillBindingUnchanged, browserFillBinding, buildNativeSecretBrowserHelper,
  describeBackgroundSecretBrowserContinuation, diagnoseSecretBrowserAccessibility, EmbeddedBrowserUnavailable,
  nativeIdFromSecretSelector, openNativeSecretBrowserChannel,
  prepareSecretBrowserSession, nativeFieldFromSecretSelector, isNamedSecretBrowserSelector,
  withSecretBrowserPreflight,
} from "../host-runtime/scripts/trelio-secret-browser-native.mjs";
import { withTrelioCallBudget } from "../host-runtime/scripts/trelio-hook-private-session.mjs";
import {
  createSecretBrowserControllerExpression, observeSecretBrowserPostSubmit,
  prepareSecretBrowserControllerForExistingTab, prepareSecretBrowserControllerViaDevTools, prepareSecretBrowserFill,
  SecretBrowserFillError,
} from "../host-runtime/scripts/trelio-secret-browser.mjs";
import { ensurePrivateDirectory, formatBridgeCommandError } from "../host-runtime/scripts/trelio-workspace.mjs";

const targetUrl = "https://login.example.test/account?flow=1";
const context = {
  grantId: "66666666-6666-4666-8666-666666666663",
  runId: "66666666-6666-4666-8666-666666666662",
  secretVersion: 1, clientFamily: "codex", deliveryMode: "browser", executable: "trelio-workspace",
  fieldKeys: ["username", "password"], targetOrigin: new URL(targetUrl).origin,
  targetUrlSha256: createHash("sha256").update(targetUrl).digest("hex"),
};
context.browserSteps = [{
  targetOrigin: context.targetOrigin, targetUrlSha256: context.targetUrlSha256,
  fields: [{ fieldKey: "username", selector: "#username" }, { fieldKey: "password", selector: "#password" }],
  submitSelector: "#login",
}];
const values = { username: "CANARY-native-user", password: "CANARY-native-password" };
const fixture = (reply = { status: "ready" }) => {
  const requests = [];
  let closed = false, chromeCalls = 0, chromePreflights = 0, builds = 0;
  return {
    requests,
    get closed() { return closed; },
    get chromeCalls() { return chromeCalls; },
    get chromePreflights() { return chromePreflights; },
    get builds() { return builds; },
    args: {
      context: structuredClone(context), targetUrl, platform: "darwin",
      profileDirectory: "/synthetic/private/profile",
      ensurePrivateDirectory: async () => {},
      buildHelper: async () => { builds++; return "/synthetic/private/helper"; },
      openChannel: () => ({
        request: async (request) => {
          requests.push(request);
          return request.command === "prepare" ? reply : { status: "succeeded" };
        },
        close: () => { closed = true; },
      }),
      prepareChrome: async (input) => {
        chromePreflights++;
        assert.doesNotMatch(JSON.stringify(input), /CANARY/u);
        return {
          fill: async ({ secretValues }) => {
            chromeCalls++;
            assert.deepEqual(secretValues, values);
            return { outcome: "succeeded" };
          },
          close: () => { closed = true; },
        };
      },
    },
  };
};

test("native selectors preserve CSS id meaning and reject compound, type and pseudo selectors", () => {
  assert.equal(nativeIdFromSecretSelector("#login-password"), "login-password");
  assert.equal(nativeIdFromSecretSelector('[id="login.password"]'), "login.password");
  for (const selector of ["#password.hidden", "#password:focus", "input#password", "[name=password]", "#a #b", "#a\\:b"]) {
    assert.throws(() => nativeIdFromSecretSelector(selector), SecretBrowserFillError);
  }
});

test("native document and controls share the full preflight allowance on the original pipe", async () => {
  for (const platform of ["darwin", "win32"]) {
    const f = fixture();
    const budgets = [];
    const session = await prepareSecretBrowserSession({
      ...f.args, platform,
      openChannel: options => {
        budgets.push(options.timeoutMs);
        return f.args.openChannel(options);
      },
    });
    try {
      // The two native readiness loops are sequential. Readiness must not
      // spend the grant or open a second channel while the first is pending.
      assert.deepEqual(budgets, [45_000 + 45_000]);
      assert.deepEqual(f.requests.map(request => request.command), ["prepare"]);
    } finally {
      await session.close();
    }
  }
});

test("parallel Secret Browser preflights share one cold launch per profile", { timeout: 120_000 }, async (t) => {
  const profileDirectory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "trelio-secret-launch-")));
  const sockets = new Set();
  const server = createServer();
  server.on("upgrade", (request, socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
    const accept = createHash("sha1")
      .update(`${request.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest("base64");
    // The stub only publishes Chrome's loopback handshake. The two
    // preflights attach independent controllers without opening a website.
    socket.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
      + `Sec-WebSocket-Accept: ${accept}\r\n\r\n`);
  });
  t.after(async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise((resolve) => server.close(resolve));
    await fs.rm(profileDirectory, { recursive: true, force: true });
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  let launches = 0;
  const stalePort = "closed browser's old endpoint";
  let observedPortBeforeLaunch;
  const activePortPath = path.join(profileDirectory, "DevToolsActivePort");
  const options = {
    targetUrl,
    targetOrigin: context.targetOrigin,
    targetUrlSha256: context.targetUrlSha256,
    fieldSelector: "#password",
    profileDirectory,
    ensurePrivateDirectory,
    resolveBrowserExecutable: async () => "/synthetic/chrome",
    launchBrowser: async () => {
      launches++;
      observedPortBeforeLaunch = await fs.readFile(activePortPath, "utf8").catch((error) => {
        if (error.code === "ENOENT") return null;
        throw error;
      });
      // Both workers can reach the cold path before Chrome publishes the
      // port. A lock scoped to a request or a lock released at spawn is too short.
      await delay(250);
      await fs.writeFile(activePortPath, `${server.address().port}\n/devtools/browser/mock-browser\n`);
    },
    prepareController: async () => ({ targetId: "test-target" }),
  };
  const sessions = await Promise.allSettled([prepareSecretBrowserFill(options), prepareSecretBrowserFill(options)]);
  for (const session of sessions) {
    if (session.status === "fulfilled") session.value.close();
  }
  for (const session of sessions) {
    if (session.status === "rejected") throw session.reason;
  }
  assert.equal(launches, 1);
  assert.equal(observedPortBeforeLaunch, null);

  // A stale endpoint must survive until the newly launched Chrome replaces
  // it. A failed handshake alone is equally consistent with a live browser.
  await fs.writeFile(activePortPath, stalePort);
  const restored = await prepareSecretBrowserFill(options);
  restored.close();
  assert.equal(launches, 2);
  assert.equal(observedPortBeforeLaunch, stalePort);
});

test("a stalled Chrome fallback reports its pre-consume phase inside the ordinary MCP budget", async () => {
  const fake = fixture({ status: "failed", reasonCode: "field_not_found" });
  let allowLateReady;
  let closeLateHandle;
  const lateHandleClosed = new Promise(resolve => { closeLateHandle = resolve; });
  let consumes = 0;
  const prepareChrome = async ({ onPreflightPhase }) => {
    onPreflightPhase("chrome_document");
    await new Promise(resolve => { allowLateReady = resolve; });
    return { close: closeLateHandle };
  };
  await assert.rejects(withTrelioCallBudget(async () => {
    await withSecretBrowserPreflight(async onPreflightPhase => ({
      browserSession: await prepareSecretBrowserSession({ ...fake.args, prepareChrome, onPreflightPhase }),
    }), 800);
    consumes++;
  }, { timeoutMs: 4000 }), error =>
    error instanceof SecretBrowserFillError && error.preflight === true
      && error.reasonCode === "timeout" && error.phase === "chrome_document");
  assert.equal(fake.closed, true, "native helper closed before fallback");
  assert.equal(consumes, 0);
  allowLateReady();
  await lateHandleClosed;
  assert.equal(consumes, 0, "a late ready handle is closed, never used for checkout");
});

test("a timed-out native helper build cannot open the browser after the deadline", async () => {
  const fake = fixture();
  let finishBuild;
  let buildCompleted;
  const built = new Promise(resolve => { buildCompleted = resolve; });
  await assert.rejects(withSecretBrowserPreflight(async onPreflightPhase => ({
    browserSession: await prepareSecretBrowserSession({
      ...fake.args,
      onPreflightPhase,
      buildHelper: async () => {
        await new Promise(resolve => { finishBuild = resolve; });
        buildCompleted();
        return "/synthetic/private/helper";
      },
    }),
  }), 400), error => error.preflight === true && error.phase === "native_helper");
  finishBuild();
  await built;
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(fake.requests, []);
  assert.equal(fake.chromePreflights, 0);
});

test("native id-less password binding is explicit; names never become guessed AX ids", async () => {
  assert.deepEqual(nativeFieldFromSecretSelector('input[type="password"]'), { passwordInput: true });
  assert.deepEqual(nativeFieldFromSecretSelector("input[type=password]"), { passwordInput: true });
  assert.deepEqual(nativeFieldFromSecretSelector("#password"), { id: "password" });
  assert.equal(isNamedSecretBrowserSelector('input[name="cfsw"]'), true);
  for (const selector of ['input[name="cfsw"] + input', '[name=password]', 'input[type="text"]']) {
    assert.equal(isNamedSecretBrowserSelector(selector), false);
    assert.throws(() => nativeFieldFromSecretSelector(selector), SecretBrowserFillError);
  }
  const f = fixture();
  f.args.context.fieldKeys = ["password"];
  f.args.context.browserSteps[0].fields = [{ fieldKey: "password", selector: 'input[type="password"]' }];
  delete f.args.context.browserSteps[0].submitSelector;
  const session = await prepareSecretBrowserSession({ ...f.args, mode: "embedded" });
  assert.deepEqual(f.requests[0].steps[0].fields, [{ fieldKey: "password", passwordInput: true }]);
  assert.equal(f.chromePreflights, 0, "the existing authenticated tab must not be replaced");
  assert.doesNotMatch(JSON.stringify(f.requests), /CANARY/u);
  await session.fill({ secretValues: { password: values.password } });
  assert.equal(f.requests[1].values.password, values.password);
  await session.close();
});

test("a private challenge address fills the exact native document without receiving the URL", async () => {
  const f = fixture({ status: "ready", application: "client" });
  const targetUrlSha256 = createHash("sha256").update("https://login.example.test/verify?flow=PRIVATE_ADDRESS_CANARY").digest("hex");
  const args = { ...f.args, targetUrl: undefined, mode: "embedded",
    context: { ...f.args.context, targetUrlSha256, fieldKeys: ["totp"], browserSteps: [{
      targetOrigin: f.args.context.targetOrigin, targetUrlSha256, privateTarget: true,
      fields: [{ fieldKey: "totp", selector: "#code" }],
    }] },
  };
  for (const unsafe of [{ mode: "auto" }, { mode: "chrome" }, { targetUrl }, { prepareManaged: async () => assert.fail("unexpected managed browser") }]) {
    await assert.rejects(prepareSecretBrowserSession({ ...args, ...unsafe }), error =>
      error.preflight && error.reasonCode === "target_url_changed");
  }
  assert.deepEqual(f.requests, []);
  const session = await prepareSecretBrowserSession(args);
  assert.equal(session.application, "client");
  assert.deepEqual(f.requests, [{ command: "prepare", clientFamily: "codex", steps: [{
    targetOrigin: args.context.targetOrigin, targetUrlSha256, fields: [{ fieldKey: "totp", id: "code" }],
  }] }]);
  const changed = structuredClone(args.context);
  delete changed.browserSteps[0].privateTarget;
  assert.throws(() => assertBrowserFillBindingUnchanged(args.context, changed), SecretBrowserFillError);
  assert.deepEqual(await session.fill({ secretValues: { totp: "123456" } }), { outcome: "succeeded" });
  assert.deepEqual(f.requests[1], { command: "fill", values: { totp: "123456" } });
  await session.close();
  assert.equal(f.chromePreflights, 0);
  assert.doesNotMatch(JSON.stringify(f.requests), /PRIVATE_ADDRESS_CANARY|\/verify/u);
});

test("quoted name selectors select DOM before any native helper or value delivery", async () => {
  const f = fixture();
  f.args.context.browserSteps[0].fields = [
    { fieldKey: "username", selector: 'input[name="cfsl"]' },
    { fieldKey: "password", selector: 'input[name="cfsw"]' },
  ];
  const session = await prepareSecretBrowserSession(f.args);
  assert.equal(session.surface, "chrome");
  assert.equal(f.builds, 0);
  assert.equal(f.requests.length, 0);
  assert.equal(f.chromePreflights, 1);
  assert.equal(f.chromeCalls, 0);
  await session.fill({ secretValues: values });
  assert.equal(f.chromeCalls, 1);
  await session.close();
  const onlyEmbedded = fixture();
  onlyEmbedded.args.context = f.args.context;
  await assert.rejects(prepareSecretBrowserSession({ ...onlyEmbedded.args, mode: "embedded" }),
    (error) => error.reasonCode === "field_selector_invalid" && /unique input/u.test(error.message));
  assert.equal(onlyEmbedded.chromePreflights, 0);
});

for (const platform of ["darwin", "win32"]) for (const clientFamily of ["codex", "claude-code"]) {
  test("auto prefers embedded with no secret in preflight: " + platform + "/" + clientFamily, async () => {
    const f = fixture();
    const session = await prepareSecretBrowserSession({ ...f.args, platform, context: { ...context, clientFamily } });
    assert.equal(session.surface, "embedded");
    assert.equal(f.chromeCalls, 0);
    assert.equal(f.requests.length, 1);
    assert.doesNotMatch(JSON.stringify(f.requests), /CANARY/);
    assert.equal(f.requests[0].steps[0].submitId, "login");
    assert.deepEqual(await session.fill({ secretValues: values }), { outcome: "succeeded" });
    assert.equal(f.requests[1].command, "fill");
    assert.equal(f.requests[1].values, values);
    await assert.rejects(session.fill({ secretValues: values }));
    assert.equal(f.requests.length, 2);
    assert.equal(f.chromeCalls, 0);
    await session.close();
    assert.ok(f.closed);
  });
}

for (const reasonCode of ["access_required", "application_unavailable", "accessibility_unavailable"]) {
  test("only preflight unavailability permits Chrome: " + reasonCode, async () => {
    const f = fixture({ status: "unavailable", reasonCode });
    const session = await prepareSecretBrowserSession(f.args);
    assert.equal(session.surface, "chrome");
    assert.equal(session.fallbackReason, reasonCode);
    assert.equal(f.chromePreflights, 1, "isolated Chrome must be ready before checkout");
    assert.equal(f.requests.length, reasonCode === "accessibility_unavailable" ? 3 : 1);
    assert.equal(f.chromeCalls, 0);
    assert.ok(f.closed);
    await session.fill({ secretValues: values });
    assert.equal(f.chromeCalls, 1);
    assert.doesNotMatch(JSON.stringify(f.requests), /CANARY/);
  });
}
for (const mode of ["embedded", "auto"]) {
  test("a temporarily missing accessibility tree recovers on the same surface: " + mode, async () => {
    const f = fixture();
    // A field-only plan reproduces the same-tab contract: there is no granted
    // native submit and the next browser-tool click must use this document.
    delete f.args.context.browserSteps[0].submitSelector;
    let opened = 0;
    const closed = [];
    const requests = [];
    f.args.openChannel = () => {
      const attempt = ++opened;
      return {
        request: async (request) => {
          requests.push(request);
          return request.command === "prepare"
            ? attempt < 3 ? { status: "unavailable", reasonCode: "accessibility_unavailable" } : { status: "ready" }
            : { status: "succeeded" };
        },
        close: async () => { closed.push(attempt); },
      };
    };
    const session = await prepareSecretBrowserSession({ ...f.args, mode });
    assert.equal(session.surface, "embedded");
    assert.equal(opened, 3);
    assert.deepEqual(closed, [1, 2]);
    assert.equal(f.builds, 1);
    assert.deepEqual(requests, Array(3).fill(requests[0]), "all retries retain the exact binding");
    assert.doesNotMatch(JSON.stringify(requests), /CANARY/u);
    assert.equal(f.chromePreflights, 0);
    assert.deepEqual(await session.fill({ secretValues: values }), { outcome: "succeeded" });
    assert.deepEqual(requests.map(({ command }) => command), ["prepare", "prepare", "prepare", "fill"]);
    await assert.rejects(session.fill({ secretValues: values }));
    await session.close();
    assert.deepEqual(closed, [1, 2, 3]);
  });
}
test("persistent same-tab tree failure returns bounded pre-consume recovery, never Chrome", async () => {
  const f = fixture({ status: "unavailable", reasonCode: "accessibility_unavailable" });
  delete f.args.context.browserSteps[0].submitSelector;
  await assert.rejects(prepareSecretBrowserSession({ ...f.args, mode: "embedded" }), (error) => (
    error instanceof EmbeddedBrowserUnavailable
    && error.nativeReason === "accessibility_unavailable"
    && /grant не израсходован этой попыткой/u.test(error.message)
    && /исходную вкладку через нативное управление окном/u.test(error.message)
    && /Повторите проверку один раз, только если/u.test(error.message)
  ));
  assert.equal(f.requests.length, 3);
  assert.ok(f.requests.every(({ command }) => command === "prepare"));
  assert.doesNotMatch(JSON.stringify(f.requests), /CANARY/u);
  assert.equal(f.chromePreflights, 0);
  assert.ok(f.closed);
});
for (const reply of [
  { status: "unavailable", reasonCode: "accessibility_unavailable" },
  { status: "failed", reasonCode: "target_document_unavailable" },
]) {
  test(`native discovery failure never recommends replay of activation: ${reply.reasonCode}`, async () => {
    const f = fixture(reply);
    f.args.context.browserSteps[0].activationSelector = "#login-mode";
    await assert.rejects(prepareSecretBrowserSession({ ...f.args, mode: "embedded" }), (error) => (
      error instanceof SecretBrowserFillError && error.preflight === true
      && !/Повторите проверку один раз/u.test(error.message)
      && /Не повторяйте действие с activation автоматически/u.test(error.message)
    ));
    assert.deepEqual(f.requests.map(({ command }) => command), ["prepare"]);
    assert.equal(f.chromePreflights, 0);
    assert.ok(f.closed);
  });
}
test("a hidden embedded tab selects an isolated background profile before checkout", async () => {
  const f = fixture({ status: "unavailable", reasonCode: "accessibility_unavailable" });
  let preparedInput;
  f.args.prepareChrome = async (input) => {
    preparedInput = input;
    return { fill: async () => ({ outcome: "succeeded" }), close: () => {} };
  };
  const session = await prepareSecretBrowserSession(f.args);
  assert.equal(session.surface, "chrome");
  assert.equal(session.background, true);
  assert.equal(preparedInput.headless, true);
  assert.equal(preparedInput.profileDirectory,
    path.join(path.dirname(f.args.profileDirectory), `${path.basename(f.args.profileDirectory)}-background`));
  assert.doesNotMatch(JSON.stringify(preparedInput), /CANARY/u);
  await session.close();

  const explicit = fixture();
  let explicitInput;
  explicit.args.prepareChrome = async (input) => {
    explicitInput = input;
    return { fill: async () => ({ outcome: "succeeded" }), close: () => {} };
  };
  const explicitSession = await prepareSecretBrowserSession({ ...explicit.args, mode: "chrome" });
  assert.equal(explicitSession.background, false);
  assert.equal(explicitInput.headless, false);
  assert.equal(explicitInput.profileDirectory, "/synthetic/private/profile");
});
test("background continuation points only to the exact validated target", async () => {
  const f = fixture({ status: "failed", reasonCode: "field_not_found" });
  const targetId = "B27FAC46EA5ECDCA14C660B2F008425A";
  f.args.prepareChrome = async () => ({
    targetId,
    fill: async () => ({ outcome: "succeeded" }),
    close: () => {},
  });
  const session = await prepareSecretBrowserSession(f.args);
  assert.equal(session.targetId, targetId);
  // The profile path is built by the host OS. Compare using the same path
  // operation so the Windows security run checks the target, not slashes.
  assert.equal(session.profileDirectory,
    path.join(path.dirname(f.args.profileDirectory), `${path.basename(f.args.profileDirectory)}-background`));
  const hint = describeBackgroundSecretBrowserContinuation(session);
  assert.match(hint, /profile-background/u);
  assert.match(hint, new RegExp(targetId, "u"));
  assert.doesNotMatch(hint, /CANARY|password/u);
  assert.equal(describeBackgroundSecretBrowserContinuation({ ...session, targetId: "bad\nsecret" }), null);
  assert.equal(describeBackgroundSecretBrowserContinuation({ ...session, background: false }), null);
  await session.close();
});
test("background Chrome preflight never activates a window or sends a secret", async () => {
  const requests = [];
  const client = {
    request: async (method, params = {}) => {
      requests.push({ method, params });
      if (method === "Target.createTarget") return { targetId: "background-target" };
      if (method === "Target.getTargetInfo") return { targetInfo: { url: targetUrl } };
      if (method === "Target.attachToTarget") return { sessionId: "background-session" };
      if (method === "Page.enable" || method === "Runtime.enable") return {};
      if (method === "Page.getFrameTree") return { frameTree: { frame: { id: "background-frame", url: targetUrl } } };
      if (method === "Page.createIsolatedWorld") return { executionContextId: 7 };
      if (method === "Runtime.evaluate") {
        return params.expression.includes("__trelioSecretBrowserController?.()")
          ? { result: { value: { status: "ready" } } }
          : { result: {} };
      }
      throw new Error("unexpected CDP command");
    },
  };
  const controller = await prepareSecretBrowserControllerViaDevTools({
    client, targetUrl, targetOrigin: context.targetOrigin,
    targetUrlSha256: context.targetUrlSha256,
    fieldSelector: "#username", headless: true, fillTimeoutMs: 1_000,
  });
  assert.equal(controller.targetId, "background-target");
  assert.deepEqual(requests.find(({ method }) => method === "Target.createTarget")?.params,
    { url: targetUrl, newWindow: false });
  assert.equal(requests.some(({ method }) => method === "Target.activateTarget"), false);
  assert.doesNotMatch(JSON.stringify(requests), /CANARY/u);
});

test("existing-tab preflight binds the exact accessible field and refuses its replacement", async () => {
  const requests = [];
  let nodeId = 42;
  const field = { fieldKey: "username", accessibleName: "Email" };
  const client = {
    async request(method, params, sessionId) {
      requests.push({ method, params, sessionId });
      assert.equal(sessionId, method === "Target.getTargetInfo" ? undefined : "existing-session");
      if (method === "Target.getTargetInfo") {
        assert.equal(params.targetId, "selected-tab");
        return { targetInfo: { url: targetUrl } };
      }
      if (method === "Page.getFrameTree") return { frameTree: { frame: { id: "top", url: targetUrl } } };
      if (method === "Page.createIsolatedWorld") return { executionContextId: 5 };
      if (method === "DOM.getDocument") return { root: { backendNodeId: 1 } };
      if (method === "Accessibility.queryAXTree") {
        assert.deepEqual(params, { backendNodeId: 1, accessibleName: "Email" });
        return { nodes: [
          { ignored: true, name: { value: "Email" }, role: { value: "textbox" }, backendDOMNodeId: 11 },
          { ignored: false, name: { value: "Email" }, role: { value: "textbox" }, backendDOMNodeId: 12, frameId: "other" },
          { ignored: false, name: { value: "Email" }, role: { value: "textbox" }, backendDOMNodeId: nodeId, frameId: "top" },
        ] };
      }
      if (method === "DOM.resolveNode") {
        assert.deepEqual(params, { backendNodeId: 42, executionContextId: 5 });
        return { object: { subtype: "node", objectId: "bound-input" } };
      }
      if (method === "Runtime.callFunctionOn") {
        assert.equal(params.executionContextId, 5);
        assert.deepEqual(params.arguments.at(-1), { objectId: "bound-input" });
        return {};
      }
      if (method === "Runtime.evaluate") {
        assert.equal(params.expression, "globalThis.__trelioSecretBrowserController?.()");
        return { result: { value: { status: "ready" } } };
      }
      assert.fail(`Unexpected browser command: ${method}`);
    },
  };
  const controller = await prepareSecretBrowserControllerForExistingTab({ client, targetId: "selected-tab",
    sessionId: "existing-session", targetUrl, fillTimeoutMs: 1_000,
    steps: [{ targetOrigin: context.targetOrigin, targetUrlSha256: context.targetUrlSha256, fields: [field] }] });
  assert.equal(controller.targetId, "selected-tab");
  assert.equal(requests.filter(({ method }) => /^Target\.(create|attach|activate)/u.test(method)).length, 0);
  nodeId = 71;
  assert.deepEqual(await controller.fill({ secretValues: { username: "PRIVATE_CANARY" } }),
    { outcome: "failed", reasonCode: "field_write_failed" });
  await assert.rejects(controller.fill({ secretValues: { username: "PRIVATE_CANARY" } }), SecretBrowserFillError);
  assert.doesNotMatch(JSON.stringify(requests), /PRIVATE_CANARY/u);
});

test("post-submit observation reports only bound form state, never credential values", async () => {
  const requests = [];
  const client = {
    request: async (method, params) => {
      requests.push({ method, params });
      if (method === "Target.getTargetInfo") return { targetInfo: { url: targetUrl } };
      if (method === "Page.getFrameTree") return { frameTree: { frame: { id: "frame", url: targetUrl } } };
      if (method === "Page.createIsolatedWorld") return { executionContextId: 17 };
      if (method === "Runtime.evaluate") return { result: { value: true } };
      throw new Error("unexpected request");
    },
  };
  const result = await observeSecretBrowserPostSubmit({
    client, sessionId: "session", targetId: "target", targetUrl,
    targetOrigin: context.targetOrigin, step: context.browserSteps[0],
    waitAfterSubmit: async () => {},
  });
  assert.deepEqual(result, { state: "bound_controls_visible" });
  assert.equal(requests.some((item) => JSON.stringify(item).includes("CANARY-native")), false);
  assert.ok(requests.at(-1).params.expression.includes(JSON.stringify("#password")));
  assert.ok(!requests.at(-1).params.expression.includes(".value"));
  assert.equal(requests.at(-1).params.contextId, 17);
});

test("post-submit observation treats navigation and missing controls as evidence, not login success", async () => {
  const step = context.browserSteps[0];
  const waitAfterSubmit = async () => {};
  const navigated = await observeSecretBrowserPostSubmit({
    client: { request: async () => ({ targetInfo: { url: "https://login.example.test/home" } }) },
    sessionId: "session", targetId: "target", targetUrl,
    targetOrigin: context.targetOrigin, step, waitAfterSubmit,
  });
  assert.deepEqual(navigated, { state: "navigation_observed" });
  const missing = await observeSecretBrowserPostSubmit({
    client: { request: async (method) => {
      if (method === "Target.getTargetInfo") return { targetInfo: { url: targetUrl } };
      if (method === "Page.getFrameTree") return { frameTree: { frame: { id: "frame", url: targetUrl } } };
      if (method === "Page.createIsolatedWorld") return { executionContextId: 17 };
      return { result: { value: false } };
    } },
    sessionId: "session", targetId: "target", targetUrl,
    targetOrigin: context.targetOrigin, step, waitAfterSubmit,
  });
  assert.deepEqual(missing, { state: "bound_controls_missing" });
  const unreadable = await observeSecretBrowserPostSubmit({
    client: { request: async () => { throw new Error("closed"); } },
    sessionId: "session", targetId: "target", targetUrl,
    targetOrigin: context.targetOrigin, step, waitAfterSubmit,
  });
  assert.deepEqual(unreadable, { state: "unknown" });
});

test("Chrome fill returns the post-submit observation without promoting it to auth success", async () => {
  const requests = [];
  const client = {
    request: async (method, params) => {
      requests.push({ method, params });
      if (method === "Target.createTarget") return { targetId: "target" };
      if (method === "Target.getTargetInfo") return { targetInfo: { url: targetUrl } };
      if (method === "Target.attachToTarget") return { sessionId: "session" };
      if (method === "Page.getFrameTree") return { frameTree: { frame: { id: "frame", url: targetUrl } } };
      if (method === "Page.createIsolatedWorld") return { executionContextId: 1 };
      if (method === "Runtime.evaluate" && params.expression.includes("__trelioSecretBrowserController?.()")) {
        return { result: { value: { status: "ready" } } };
      }
      if (method === "Runtime.evaluate" && params.expression.includes("__trelioSecretBrowserApply")) {
        return { result: { value: { outcome: "submit_ready" } } };
      }
      if (method === "Runtime.evaluate" && params.expression.includes("__trelioSecretBrowserSubmitPoint")) {
        return { result: { value: { x: 25, y: 40 } } };
      }
      if (method === "Input.dispatchMouseEvent") return {};
      if (method === "Runtime.evaluate" || method === "Page.enable" || method === "Runtime.enable") return { result: {} };
      throw new Error(`unexpected request: ${method}`);
    },
  };
  const controller = await prepareSecretBrowserControllerViaDevTools({
    client, targetUrl, targetOrigin: context.targetOrigin,
    targetUrlSha256: context.targetUrlSha256, browserSteps: context.browserSteps,
    headless: true,
    observePostSubmit: async () => ({ state: "bound_controls_visible" }),
  });
  assert.deepEqual(await controller.fill({ secretValues: values }), {
    outcome: "succeeded", postSubmit: { state: "bound_controls_visible" },
  });
  assert.deepEqual(requests.filter(({ method }) => method === "Input.dispatchMouseEvent").map(({ params }) => ({
    type: params.type, x: params.x, y: params.y, button: params.button, clickCount: params.clickCount,
  })), [
    { type: "mousePressed", x: 25, y: 40, button: "left", clickCount: 1 },
    { type: "mouseReleased", x: 25, y: 40, button: "left", clickCount: 1 },
  ]);
  assert.doesNotMatch(JSON.stringify(requests.filter(({ method }) => method === "Input.dispatchMouseEvent")), /CANARY/u);
});
test("Chrome refuses to dispatch mouse input when the bound button is obstructed", async () => {
  const requests = [];
  const client = {
    request: async (method, params) => {
      requests.push({ method, params });
      if (method === "Target.createTarget") return { targetId: "target" };
      if (method === "Target.getTargetInfo") return { targetInfo: { url: targetUrl } };
      if (method === "Target.attachToTarget") return { sessionId: "session" };
      if (method === "Page.getFrameTree") return { frameTree: { frame: { id: "frame", url: targetUrl } } };
      if (method === "Page.createIsolatedWorld") return { executionContextId: 1 };
      if (method === "Runtime.evaluate" && params.expression.includes("__trelioSecretBrowserController?.()")) {
        return { result: { value: { status: "ready" } } };
      }
      if (method === "Runtime.evaluate" && params.expression.includes("__trelioSecretBrowserApply")) {
        return { result: { value: { outcome: "submit_ready" } } };
      }
      if (method === "Runtime.evaluate" && params.expression.includes("__trelioSecretBrowserSubmitPoint")) {
        return { result: { value: null } };
      }
      if (method === "Runtime.evaluate" || method === "Page.enable" || method === "Runtime.enable") return { result: {} };
      throw new Error(`unexpected request: ${method}`);
    },
  };
  const controller = await prepareSecretBrowserControllerViaDevTools({
    client, targetUrl, targetOrigin: context.targetOrigin,
    targetUrlSha256: context.targetUrlSha256, browserSteps: context.browserSteps,
    headless: true,
  });
  assert.deepEqual(await controller.fill({ secretValues: values }), {
    outcome: "failed", reasonCode: "field_write_failed",
  });
  assert.equal(requests.some(({ method }) => method === "Input.dispatchMouseEvent"), false);
  await assert.rejects(controller.fill({ secretValues: values }), /Повторная передача/u);
});
for (const reasonCode of ["target_url_changed", "target_document_unavailable", "field_not_found"]) {
  test("value-free native document/field miss may use a separately verified Chrome tab: " + reasonCode, async () => {
    const f = fixture({ status: "failed", reasonCode });
    const session = await prepareSecretBrowserSession(f.args);
    assert.equal(session.surface, "chrome");
    assert.equal(session.fallbackReason, reasonCode === "target_document_unavailable" ? "target_url_changed" : reasonCode);
    assert.equal(f.chromePreflights, 1);
    assert.equal(f.chromeCalls, 0);
    assert.ok(f.closed);
    await session.fill({ secretValues: values });
    assert.equal(f.chromeCalls, 1);
  });
}
test("a refusal after native tab selection never repeats selection or opens a different profile", async () => {
  for (const reply of [
    { status: "failed", reasonCode: "tab_selection_failed" },
    { status: "failed", reasonCode: "target_url_changed" },
    { status: "failed", reasonCode: "field_not_found" },
    { status: "failed", reasonCode: "field_value_unsettable" },
    { status: "unavailable", reasonCode: "accessibility_unavailable" },
  ]) {
    const f = fixture({ ...reply, tabSelectionAttempted: true });
    await assert.rejects(prepareSecretBrowserSession(f.args), error => {
      assert.equal(error.preflight, true);
      assert.equal(error.reasonCode, ["tab_selection_failed", "accessibility_unavailable"].includes(reply.reasonCode)
        ? "target_url_changed" : reply.reasonCode);
      assert.ok(!error.message.includes(targetUrl));
      return true;
    });
    assert.deepEqual(f.requests.map(r => r.command), ["prepare"]);
    assert.ok(f.closed);
    assert.equal(f.chromePreflights, 0);
    assert.equal(f.chromeCalls, 0);
  }
});

test("an unobserved native document requires a fresh native-window check before repeating preflight", async () => {
  const f = fixture({ status: "failed", reasonCode: "target_document_unavailable" });
  delete f.args.context.browserSteps[0].submitSelector;
  await assert.rejects(prepareSecretBrowserSession({ ...f.args, mode: "embedded" }), (error) => (
    error.reasonCode === "target_url_changed" && error.preflight === true
    && /исходную вкладку через нативное управление окном/u.test(error.message)
    && /чтение вкладки через расширение само по себе не подтверждает/u.test(error.message)
    && /Повторите проверку один раз, только если.*точный адрес совпадает/u.test(error.message)
    && /Секрет не запрошен/u.test(error.message) && !error.message.includes(targetUrl)
  ));
  assert.deepEqual(f.requests.map(({ command }) => command), ["prepare", "prepare", "prepare"]);
  assert.ok(f.requests.every(request => !Object.hasOwn(request, "values")));
  assert.equal(f.chromePreflights, 0);
  assert.equal(f.chromeCalls, 0);
  assert.ok(f.closed);
});
test("late native document is rediscovered in the original Chrome tab before checkout", async () => {
  const f = fixture();
  delete f.args.context.browserSteps[0].submitSelector;
  const requests = [], closed = [];
  f.args.openChannel = () => {
    const attempt = requests.length;
    return {
      request: async (request) => {
        requests.push(request);
        return attempt === 0 ? { status: "failed", reasonCode: "target_document_unavailable" }
          : { status: "ready", application: "chrome" };
      },
      close: async () => { closed.push(attempt); },
    };
  };
  const session = await prepareSecretBrowserSession({ ...f.args, mode: "embedded" });
  assert.equal(session.surface, "embedded");
  assert.equal(session.application, "chrome");
  assert.equal(requests.length, 2);
  assert.deepEqual(requests[0], requests[1]);
  assert.equal(requests[0].command, "prepare");
  assert.equal(Object.hasOwn(requests[0], "values"), false);
  assert.deepEqual(closed, [0]);
  assert.equal(f.chromePreflights, 0);
  await session.close();
  assert.deepEqual(closed, [0, 1]);
});
test("a pinned URL change remains terminal in the original tab", async () => {
  const f = fixture({ status: "failed", reasonCode: "target_url_changed" });
  delete f.args.context.browserSteps[0].submitSelector;
  await assert.rejects(prepareSecretBrowserSession({ ...f.args, mode: "embedded" }),
    (error) => error.reasonCode === "target_url_changed" && error.preflight === true
      && !/Повторите проверку один раз/u.test(error.message));
  assert.deepEqual(f.requests.map(({ command }) => command), ["prepare"]);
  assert.equal(f.chromePreflights, 0);
  assert.ok(f.closed);
});
test("a native field miss explains exact accessible names before requesting values", async () => {
  const f = fixture({ status: "failed", reasonCode: "field_not_found" });
  delete f.args.context.browserSteps[0].submitSelector;
  await assert.rejects(prepareSecretBrowserSession({ ...f.args, mode: "embedded" }), (error) => (
    error.reasonCode === "field_not_found" && error.preflight === true
    && /пустую форму.*точным accessibleName/u.test(error.message) && /Секрет не запрошен/u.test(error.message)
  ));
  assert.deepEqual(f.requests.map(({ command }) => command), ["prepare"]);
  assert.equal(f.chromePreflights, 0);
});
test("Chrome preflight failure after a native miss never receives a secret", async () => {
  const f = fixture({ status: "failed", reasonCode: "target_url_changed" });
  f.args.prepareChrome = async () => {
    throw new SecretBrowserFillError("Synthetic exact URL mismatch.", "target_url_changed");
  };
  await assert.rejects(prepareSecretBrowserSession(f.args), (error) => (
    error instanceof SecretBrowserFillError && error.reasonCode === "target_url_changed"
  ));
  assert.ok(f.closed);
  assert.equal(f.chromeCalls, 0);
});
test("transient native field write preflight retries only before secret delivery", async () => {
  const f = fixture();
  const attempts = [], closed = [];
  f.args.openChannel = () => {
    const index = attempts.length;
    attempts.push([]);
    return {
      request: async (request) => {
        attempts[index].push(request);
        return request.command === "prepare"
          ? index < 2 ? { status: "failed", reasonCode: "field_write_failed" } : { status: "ready" }
          : { status: "succeeded" };
      },
      close: async () => { closed.push(index); },
    };
  };
  const session = await prepareSecretBrowserSession(f.args);
  assert.equal(session.surface, "embedded");
  assert.deepEqual(closed, [0, 1]);
  assert.equal(attempts.length, 3);
  assert.deepEqual(attempts.map((requests) => requests.map(({ command }) => command)),
    [["prepare"], ["prepare"], ["prepare"]]);
  assert.doesNotMatch(JSON.stringify(attempts), /CANARY/u);
  assert.equal(f.chromePreflights, 0);
  assert.deepEqual(await session.fill({ secretValues: values }), { outcome: "succeeded" });
  assert.deepEqual(attempts[2].map(({ command }) => command), ["prepare", "fill"]);
  await session.close();
  assert.deepEqual(closed, [0, 1, 2]);
});
test("transient native AXValue preflight keeps the bounded retry", async () => {
  const f = fixture();
  let opened = 0;
  f.args.openChannel = () => {
    const attempt = ++opened;
    return {
      request: async (request) => request.command === "prepare"
        ? attempt < 3 ? { status: "failed", reasonCode: "field_value_unsettable" } : { status: "ready" }
        : { status: "succeeded" },
      close: async () => {},
    };
  };
  const session = await prepareSecretBrowserSession(f.args);
  assert.equal(opened, 3);
  assert.equal(session.surface, "embedded");
  assert.equal(f.chromeCalls, 0);
  await session.close();
});
test("persistent native field write preflight stays terminal after bounded checks", async () => {
  const f = fixture();
  let opened = 0, closed = 0, prepareCalls = 0;
  f.args.openChannel = () => {
    opened++;
    return {
      request: async (request) => {
        assert.equal(request.command, "prepare");
        assert.doesNotMatch(JSON.stringify(request), /CANARY/u);
        prepareCalls++;
        return { status: "failed", reasonCode: "field_write_failed" };
      },
      close: async () => { closed++; },
    };
  };
  await assert.rejects(prepareSecretBrowserSession(f.args), (error) => (
    error instanceof SecretBrowserFillError && error.reasonCode === "field_write_failed"
  ));
  assert.equal(opened, 3);
  assert.equal(closed, 3);
  assert.equal(prepareCalls, 3);
  assert.equal(f.chromePreflights, 0);
});
test("missing AXPress on a submit button gives a field-only recovery without consuming a secret", async () => {
  const f = fixture({ status: "failed", reasonCode: "submit_press_unavailable" });
  let opened = 0;
  const originalOpen = f.args.openChannel;
  f.args.openChannel = (...args) => { opened++; return originalOpen(...args); };
  await assert.rejects(prepareSecretBrowserSession(f.args), (error) => (
    error instanceof SecretBrowserFillError
    && error.reasonCode === "submit_press_unavailable"
    && /field-only grant/u.test(error.message)
    && /той же embedded-вкладке/u.test(error.message)
  ));
  assert.equal(opened, 1);
  assert.equal(f.requests.length, 1);
  assert.equal(f.requests[0].command, "prepare");
  assert.equal(f.chromeCalls, 0);
  assert.ok(f.closed);
});
test("macOS native preflight distinguishes an unwritable field from an unpressable submit", async () => {
  const source = await fs.readFile(new URL("../host-runtime/scripts/native-secret-browser/SecretBrowser.swift", import.meta.url), "utf8");
  assert.match(source, /Stop\.failed\("submit_press_unavailable"\)/u);
  assert.match(source, /Stop\.failed\("field_value_unsettable"\)/u);
});
for (const mode of ["auto", "embedded"]) {
  test("nested-document refusal explains the limit before checkout without retry/fallback: " + mode, async () => {
    const f = fixture({ status: "failed", reasonCode: "nested_document_unbound" });
    await assert.rejects(prepareSecretBrowserSession({ ...f.args, mode }), (error) => {
      // The private helper's capability detail must not expand the server's
      // outcome schema or turn into the generic field-miss Chrome fallback.
      assert.equal(error.reasonCode, "field_not_found");
      assert.match(error.message, /iframe без привязки, но helper не проверял/u);
      assert.match(error.message, /frames.*только для подтверждённой вложенной формы/u);
      assert.match(error.message, /точный accessibleName/u);
      assert.match(error.message, /Секрет не запрошен этой попыткой/u);
      assert.match(error.message, /ошибка не означает, что сохранённый пароль неверный/u);
      assert.match(error.message, /остаётся в исходной вкладке/u);
      return true;
    });
    assert.equal(f.requests.length, 1);
    assert.equal(f.requests[0].command, "prepare");
    assert.equal(f.chromePreflights, 0);
    assert.equal(f.chromeCalls, 0);
    assert.ok(f.closed);
    assert.doesNotMatch(JSON.stringify(f.requests), /CANARY/u);
  });
}

// Keep all production waits in the synthetic tree. Its last missing field
// consumes the full readiness interval *after* seven Chrome accessibility
// rescans. Compilation and fixture execution are sequential child processes,
// so the test must also leave time to stage sources and remove the binary.
const axCompileMs = 120_000;
const axFixtureMs = 45_000 + 7 * 2_500 + 30_000;
test("macOS production resolver binds explicit nested documents and rejects stale native objects", {
  skip: process.platform !== "darwin", timeout: axCompileMs + axFixtureMs + 30_000,
}, async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "trelio-native-ax-tree-test-"));
  try {
    const source = await fs.readFile(new URL("../host-runtime/scripts/native-secret-browser/SecretBrowser.swift", import.meta.url), "utf8");
    const section = (start, end) => {
      assert.equal(source.split(start).length, 2, "production start anchor must be unique");
      assert.equal(source.split(end).length, 2, "production end anchor must be unique");
      const body = source.slice(source.indexOf(start), source.indexOf(end));
      assert.ok(body.length > 0);
      return body;
    };
    // Compile the unchanged production traversal/resolver/readiness methods
    // against an in-memory AX tree. No TCC grant, signed-app bypass or fixture
    // mode enters the shipped helper. The separate native-helper test still
    // compiles the complete source against actual macOS AX APIs.
    const fixtureSource = await fs.readFile(new URL("./fixtures/native-secret-browser-macos.swift", import.meta.url), "utf8");
    const code = fixtureSource.replace("// PRODUCTION_CORE", [
      section("enum Stop: Error", "struct Request: Decodable"),
      section("func matchesTarget(", "func belongs("),
      section("func matchesField(", "final class Session {"),
      "final class Session {",
      "static func trust(_ app: NSRunningApplication, _ requirement: SecRequirement) -> Bool { return app.validSignature }",
      section("    static func documents(", "    init(_ request: Request, selectingTab: () -> Void) throws {"),
      "}",
    ].join("\n"));
    assert.notEqual(code, fixtureSource);
    const main = path.join(directory, "main.swift");
    const executable = path.join(directory, "fixture");
    await fs.writeFile(main, code);
    const exec = promisify(execFile);
    await exec("/usr/bin/swiftc", [main, "-o", executable], { timeout: axCompileMs });
    const result = await exec(executable, [], { timeout: axFixtureMs });
    assert.equal(result.stdout.trim(), "Native AX nested-document diagnostics passed");
    assert.equal(result.stderr, "");
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});
for (const [stage, label] of [["tab", "вкладку"], ["frame", "вложенный фрейм"], ["field", "поле"], ["button", "кнопку"]]) {
  test(`ambiguous native ${stage} explains the preflight refusal without retry or secret delivery`, async () => {
    const f = fixture({ status: "failed", reasonCode: "field_ambiguous", diagnostic: { stage } });
    await assert.rejects(prepareSecretBrowserSession(f.args), error => {
      assert.equal(error.reasonCode, "field_ambiguous");
      assert.equal(error.preflight, true);
      assert.ok(error.message.includes(label));
      return true;
    });
    assert.deepEqual(f.requests.map(request => request.command), ["prepare"]);
    assert.equal(f.chromePreflights, 0);
    assert.ok(f.closed);
  });
}
test("native ambiguity cannot reflect arbitrary page data", async () => {
  for (const diagnostic of [{ stage: "CANARY" }, { stage: "field", name: "CANARY" }]) {
    const f = fixture({ status: "failed", reasonCode: "field_ambiguous", diagnostic });
    await assert.rejects(prepareSecretBrowserSession(f.args), error =>
      error.reasonCode === "adapter_error" && !error.message.includes("CANARY"));
  }
});
// Timeout details remain local closed diagnostics; they cannot become another
// browser selection or a value-consuming retry, even for an otherwise auto plan.
for (const stage of ["document_discovery", "frame_discovery", "field_resolution", "activation_resolution"]) {
  for (const limit of ["node_count", "deadline"]) {
    test(`native traversal refusal identifies ${stage}/${limit} before any value delivery`, async () => {
      const f = fixture({ status: "failed", reasonCode: "timeout", diagnostic: { stage, limit } });
      await assert.rejects(prepareSecretBrowserSession(f.args), error => {
        assert.equal(error.reasonCode, "timeout");
        assert.ok(error.message.includes(`stage=${stage}; limit=${limit}`));
        return true;
      });
      assert.deepEqual(f.requests.map(request => request.command), ["prepare"]);
      assert.equal(f.chromePreflights, 0); assert.equal(f.chromeCalls, 0); assert.ok(f.closed);
      assert.doesNotMatch(JSON.stringify(f.requests), /CANARY/u);
    });
  }
}
for (const diagnostic of [null, { stage: "https://private.example.test/", limit: "deadline" },
  { stage: "document_discovery", limit: "CANARY-private" },
  { stage: "document_discovery", limit: "deadline", url: "https://private.example.test/" }]) {
  test(`native traversal refuses malformed diagnostic ${JSON.stringify(diagnostic)}`, async () => {
    const f = fixture({ status: "failed", reasonCode: "timeout", diagnostic });
    await assert.rejects(prepareSecretBrowserSession(f.args), error => {
      assert.equal(error.reasonCode, "adapter_error");
      assert.doesNotMatch(error.message, /private|CANARY/u); return true;
    });
    assert.equal(f.chromePreflights, 0); assert.deepEqual(f.requests.map(request => request.command), ["prepare"]);
  });
}

test("native activation preflight is never repeated after a write failure", async () => {
  const f = fixture({ status: "failed", reasonCode: "field_write_failed" });
  f.args.context.browserSteps[0].activationSelector = "#login-mode";
  let opened = 0;
  const originalOpen = f.args.openChannel;
  f.args.openChannel = (...args) => { opened++; return originalOpen(...args); };
  await assert.rejects(prepareSecretBrowserSession(f.args), (error) => (
    error instanceof SecretBrowserFillError && error.reasonCode === "field_write_failed"
  ));
  assert.equal(opened, 1);
  assert.equal(f.requests.length, 1);
  assert.equal(f.chromePreflights, 0);
});
for (const reasonCode of ["field_ambiguous", "adapter_error", "timeout"]) {
  test("preflight failure cannot downgrade: " + reasonCode, async () => {
    const f = fixture({ status: "failed", reasonCode });
    await assert.rejects(prepareSecretBrowserSession(f.args), SecretBrowserFillError);
    assert.ok(f.closed);
    assert.equal(f.chromeCalls, 0);
    assert.equal(f.requests.length, 1);
  });
}
test("macOS permission diagnosis and the original two-field private tab give the same app-specific guidance", async () => {
  for (const [accessOwner, label] of [["codex", "Codex"], ["chatgpt", "ChatGPT"], ["claude", "Claude"],
    ["terminal", "Терминал (Terminal)"], [undefined, null]]) {
    const reply = { status: "unavailable", reasonCode: "access_required", accessOwner };
    const calls = [];
    const diagnosis = await diagnoseSecretBrowserAccessibility({
      buildHelper: async () => "synthetic",
      openChannel: () => ({
        request: async request => { calls.push(request); return reply; },
        close: async () => calls.push("closed"),
      }),
    });
    assert.deepEqual(calls, [{ command: "check_accessibility" }, "closed"]);
    assert.equal(diagnosis.status, "access_required");
    assert.equal(diagnosis.application, label);
    assert.match(diagnosis.nextStep, /Системные настройки.*Конфиденциальность и безопасность.*Универсальный доступ/u);
    if (label) assert.ok(diagnosis.nextStep.includes(`Включите доступ для «${label}»`));
    else assert.doesNotMatch(diagnosis.nextStep, /Включите|Codex|ChatGPT|Claude|Terminal/u);

    // The native permission owner may differ from the Run client. No grant,
    // retry or fallback can be inferred from obtaining a readable warning.
    const f = fixture(reply);
    const step = f.args.context.browserSteps[0];
    step.privateTarget = true;
    delete step.submitSelector;
    await assert.rejects(prepareSecretBrowserSession({ ...f.args, mode: "embedded", targetUrl: undefined }), error => {
      const frame = JSON.parse(formatBridgeCommandError(error));
      assert.equal(frame.code, "SECRET_BROWSER_PREFLIGHT_FAILED");
      assert.equal(frame.reasonCode, "browser_unavailable");
      assert.equal(frame.stage, "preflight");
      assert.equal(frame.secretRequested, false);
      assert.equal(frame.grantConsumedByAttempt, false);
      assert.ok(frame.message.includes(diagnosis.nextStep));
      assert.match(frame.message, /access_required/u);
      return true;
    });
    assert.deepEqual(f.requests.map(request => request.command), ["prepare"]);
    assert.equal(f.requests[0].steps[0].fields.length, 2);
    assert.equal(f.chromePreflights, 0);
    assert.ok(f.closed);
  }
});

test("macOS accessibility diagnostics distinguish a grant from an unavailable probe and respect cancellation", async () => {
  for (const [reply, expected] of [
    [{ status: "granted", accessOwner: "chatgpt" }, { status: "granted", application: "ChatGPT" }],
    [{ status: "unavailable", reasonCode: "accessibility_unavailable" }, { status: "not_checked", reasonCode: "helper_unavailable" }],
    [null, { status: "not_checked", reasonCode: "helper_unavailable" }],
  ]) {
    const result = await diagnoseSecretBrowserAccessibility({
      buildHelper: async () => { if (!reply) throw Error("CANARY-compiler-path"); return "fixture"; },
      openChannel: () => ({ request: async () => reply, close: async () => {} }),
    });
    assert.deepEqual(result, expected);
  }
  const signal = AbortSignal.abort();
  await assert.rejects(diagnoseSecretBrowserAccessibility({ signal }), { name: "AbortError" });
});

test("embedded-only forbids fallback; explicit Chrome does not inspect other apps", async () => {
  const f = fixture({ status: "unavailable", reasonCode: "access_required" });
  await assert.rejects(prepareSecretBrowserSession({ ...f.args, mode: "embedded" }), EmbeddedBrowserUnavailable);
  const g = fixture();
  const chrome = await prepareSecretBrowserSession({ ...g.args, mode: "chrome" });
  assert.equal(chrome.surface, "chrome");
  assert.equal(g.chromePreflights, 1);
  assert.equal(g.builds, 0);
});

test("Chrome with a dynamic password id and id-less final button retains one original native fill", async () => {
  const f = fixture({ status: "ready", application: "chrome" });
  // The caller identified a non-id login button on the empty page and retains
  // it for its ordinary browser click. It must not send that selector to AX/UIA
  // or let auto switch the value delivery to a different browser profile.
  delete f.args.context.browserSteps[0].submitSelector;
  f.args.context.fieldKeys = ["password"];
  f.args.context.browserSteps[0].fields = [{ fieldKey: "password", selector: "#floatingLabelInput14" }];
  const session = await prepareSecretBrowserSession({ ...f.args, mode: "embedded" });
  assert.equal(session.surface, "embedded");
  assert.equal(session.application, "chrome");
  assert.deepEqual(f.requests[0].steps[0].fields, [{ fieldKey: "password", id: "floatingLabelInput14" }]);
  assert.equal(Object.hasOwn(f.requests[0].steps[0], "submitId"), false);
  const passwordOnly = { password: values.password };
  assert.deepEqual(await session.fill({ secretValues: passwordOnly }), { outcome: "succeeded" });
  assert.equal(f.requests.length, 2);
  assert.deepEqual(f.requests[1].values, passwordOnly);
  assert.equal(f.chromeCalls, 0);
  await session.close();

  const unavailable = fixture({ status: "unavailable", reasonCode: "access_required" });
  delete unavailable.args.context.browserSteps[0].submitSelector;
  await assert.rejects(prepareSecretBrowserSession({ ...unavailable.args, mode: "embedded" }), EmbeddedBrowserUnavailable);
  assert.equal(unavailable.chromeCalls, 0);
  assert.equal(unavailable.requests.length, 1, "no value delivery when this same-tab plan cannot be prepared");
});

test("only preparation failures attest that this attempt did not request the secret", async () => {
  for (const reasonCode of ["field_ambiguous", "field_not_found", "timeout"]) {
    const f = fixture({ status: "failed", reasonCode });
    await assert.rejects(prepareSecretBrowserSession({ ...f.args, mode: "embedded" }), error => {
      assert.equal(error.preflight, true);
      assert.equal(error.reasonCode, reasonCode);
      return true;
    });
    assert.equal(f.requests.length, 1);
    assert.equal(f.chromeCalls, 0);
    assert.equal(f.closed, true);
  }
  const f = fixture({ status: "ready", application: "chrome" });
  f.args.openChannel = () => ({
    request: async request => {
      if (request.command === "prepare") return { status: "ready", application: "chrome" };
      throw new Error("Synthetic lost setter response");
    }, close: async () => {},
  });
  const session = await prepareSecretBrowserSession({ ...f.args, mode: "embedded" });
  await assert.rejects(session.fill({ secretValues: values }), error => {
    assert.equal(error.preflight, undefined, "a lost setter response must never advertise a safe delivery retry");
    return true;
  });
  await session.close();
});

test("preflight diagnostics reject unknown native app text and redact unexpected exceptions", async () => {
  const f = fixture({ status: "ready", application: "PRIVATE_CANARY" });
  await assert.rejects(prepareSecretBrowserSession(f.args), error => {
    assert.equal(error.preflight, true);
    assert.doesNotMatch(error.message, /PRIVATE_CANARY/u);
    return true;
  });
  f.args.buildHelper = async () => { throw new Error("PRIVATE_CANARY"); };
  await assert.rejects(prepareSecretBrowserSession(f.args), error => {
    assert.equal(error.preflight, true);
    assert.equal(error.reasonCode, "adapter_error");
    assert.doesNotMatch(error.message, /PRIVATE_CANARY/u);
    return true;
  });
});

test("missing Run identity and invalid current selectors fail before delivery", async () => {
  const missingIdentity = fixture();
  missingIdentity.args.context.clientFamily = null;
  await assert.rejects(prepareSecretBrowserSession({ ...missingIdentity.args, mode: "embedded" }),
    (error) => error instanceof EmbeddedBrowserUnavailable && error.nativeReason === "client_unsupported");
  const invalidSelector = fixture();
  invalidSelector.args.context.browserSteps[0].submitSelector = 'button[type="submit"]';
  await assert.rejects(prepareSecretBrowserSession(invalidSelector.args),
    (error) => error instanceof SecretBrowserFillError && error.reasonCode === "field_selector_invalid");
  assert.equal(invalidSelector.chromePreflights, 0);
  assert.equal(invalidSelector.builds, 0);
  assert.equal(invalidSelector.requests.length, 0);
});

test("native capability errors expose only allowlisted reason codes", () => {
  const error = new EmbeddedBrowserUnavailable("CANARY-private-helper-diagnostic");
  assert.equal(error.nativeReason, "helper_unavailable");
  assert.equal(error.reasonCode, "browser_unavailable");
  assert.doesNotMatch(error.message, /CANARY/u);
});

test("macOS background window discovery never activates or raises the client", async () => {
  // Electron can omit AXChildren and AXWindows after losing foreground status.
  // Keep the alternate window handles in the signed native adapter while
  // guarding against a future 'fix' that steals the user's application focus.
  const source = await fs.readFile(new URL("../host-runtime/scripts/native-secret-browser/SecretBrowser.swift", import.meta.url), "utf8");
  assert.match(source, /kAXMainWindowAttribute/u);
  assert.match(source, /kAXFocusedWindowAttribute/u);
  assert.match(source, /applicationDocuments\(source\.ax, chrome: source\.chrome,/u);
  assert.doesNotMatch(source, /\.(?:activate|unhide|hide)\s*\(|kAXRaiseAction/u);
});

test("lost native reply after a setter never calls Chrome or repeats the write", async () => {
  const f = fixture();
  let calls = 0;
  const session = await prepareSecretBrowserSession({
    ...f.args,
    openChannel: () => ({
      request: async () => {
        if (++calls === 1) return { status: "ready" };
        throw new Error("synthetic broken pipe after mutation");
      }, close: () => {},
    }),
  });
  await assert.rejects(session.fill({ secretValues: values }));
  await assert.rejects(session.fill({ secretValues: values }));
  assert.equal(calls, 2);
  assert.equal(f.chromeCalls, 0);
});
test("consume must preserve every binding including application, submit control, version and field order", () => {
  assertBrowserFillBindingUnchanged(context, { ...context, values, encryptedPayload: { canary: true } });
  for (const mutation of [
    (c) => { c.clientFamily = "claude-code"; },
    (c) => { c.secretVersion++; },
    (c) => { c.runId = context.grantId; },
    (c) => { c.browserSteps[0].activationSelector = "#other-mode"; },
    (c) => { c.browserSteps[0].submitSelector = "#other-button"; },
    (c) => { c.browserSteps[0].fields.reverse(); },
  ]) {
    const candidate = structuredClone(context);
    mutation(candidate);
    assert.throws(() => assertBrowserFillBindingUnchanged(context, candidate));
  }
});
test("a grant for an observed document keeps its frame binding and never opens a fallback browser", async () => {
  const marked = structuredClone(context);
  marked.browserSteps[0].observedFrameSha256 = "a".repeat(64);
  const changed = structuredClone(marked);
  changed.browserSteps[0].observedFrameSha256 = "b".repeat(64);
  assert.throws(() => assertBrowserFillBindingUnchanged(marked, changed));
  assert.throws(() => assertBrowserFillBindingUnchanged(marked, context));
  assert.throws(() => assertBrowserFillBindingUnchanged(marked, { ...marked, holder: 'other' }));
  assert.throws(() => assertBrowserFillBindingUnchanged({ ...marked, holder: 'other' }, marked));
  assert.throws(() => browserFillBinding({ ...marked, holder: 'company' }));
  const f = fixture();
  for (const mode of ["auto", "embedded", "chrome"]) {
    await assert.rejects(prepareSecretBrowserSession({ ...f.args, context: marked, mode, prepareManaged: async () => null }),
      { reasonCode: "browser_unavailable" });
  }
  assert.equal(f.builds, 0);
  assert.equal(f.chromeCalls, 0);
});
test("different URL, duplicate target ids and missing fields fail before any native process", async () => {
  const f = fixture();
  await assert.rejects(prepareSecretBrowserSession({ ...f.args, targetUrl: targetUrl + "changed" }));
  const duplicate = structuredClone(context);
  duplicate.browserSteps[0].fields[1].selector = '[id="username"]';
  await assert.rejects(prepareSecretBrowserSession({ ...f.args, context: duplicate }), (e) => e.reasonCode === "field_ambiguous");
  const missing = structuredClone(context);
  missing.browserSteps[0].fields.pop();
  assert.throws(() => browserFillBinding(missing));
  assert.equal(f.builds, 0);
});
test("multi-step native fill requires an exact advance button", async () => {
  const c = structuredClone(context);
  c.browserSteps = [
    { ...c.browserSteps[0], fields: [c.browserSteps[0].fields[0]] },
    { ...c.browserSteps[0], fields: [c.browserSteps[0].fields[1]] },
  ];
  const f = fixture();
  assert.equal((await prepareSecretBrowserSession({ ...f.args, context: c })).surface, "embedded");
  delete c.browserSteps[0].submitSelector;
  const g = fixture();
  await assert.rejects(prepareSecretBrowserSession({ ...g.args, context: c }),
    (error) => error instanceof SecretBrowserFillError && error.reasonCode === "field_selector_invalid");
  assert.equal(g.chromePreflights, 0);
  assert.equal(g.builds, 0);
});
test("native pipe accepts only the closed traversal diagnostic emitted by production Swift", {
  skip: process.platform !== "darwin", timeout: 180_000,
}, async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "trelio-native-diagnostic-pipe-"));
  try {
    const source = await fs.readFile(new URL("../host-runtime/scripts/native-secret-browser/SecretBrowser.swift", import.meta.url), "utf8");
    const section = (start, end) => {
      assert.equal(source.split(start).length, 2); assert.equal(source.split(end).length, 2);
      return source.slice(source.indexOf(start), source.indexOf(end));
    };
    // Real child stdin/stdout boundary, with the unchanged production reply
    // encoder. The test-only invalid branch proves arbitrary native detail
    // cannot reach a tool message, even if it resembles an accepted timeout.
    const code = ["import Foundation", section("enum Stop: Error", "struct Request: Decodable"),
      section("func reply(", "func attribute("), `
while let line = readLine() {
  if line.contains("chrome") { reply("ready", application: "chrome") }
  else if line.contains("client") { reply("ready", application: "client") }
  else if line.contains("bad-app") { reply("ready", application: "CANARY-private-app") }
  else if line.contains("failed-app") { reply("failed", "timeout", application: "chrome") }
  else if line.contains("bad-owner") { reply("unavailable", "access_required", accessOwner: "CANARY-owner") }
  else if line.contains("wrong-status") { reply("ready", accessOwner: "codex") }
  else if line.contains("denied") { reply("unavailable", "access_required", accessOwner: "chatgpt") }
  else if line.contains("prepare") || line.contains("fill") { reply("failed", "tab_selection_failed", tabSelectionAttempted: true) }
  else if line.contains("ambiguous") { reply("failed", "field_ambiguous", ambiguity: .frame) }
  else if line.contains("valid") { reply("failed", "timeout", WalkDiagnostic(stage: .documentDiscovery, limit: .nodeCount)) }
  else { let raw = #"{"status":"failed","reasonCode":"timeout","diagnostic":{"stage":"document_discovery","limit":"deadline","url":"CANARY-private-detail"}}"#; FileHandle.standardOutput.write(Data(raw.utf8)); FileHandle.standardOutput.write(Data([10])) }
}
`].join("\n");
    const main = path.join(directory, "main.swift"), executable = path.join(directory, "fixture");
    await fs.writeFile(main, code);
    await promisify(execFile)("/usr/bin/swiftc", [main, "-o", executable], { timeout: 120_000 });
    for (const command of ["valid", "extra", "chrome", "client", "bad-app", "failed-app", "bad-owner", "wrong-status", "denied", "ambiguous", "prepare", "fill"]) {
      const channel = openNativeSecretBrowserChannel({ executable });
      try {
        if (command === "valid") assert.deepEqual(await channel.request({ command }), {
          status: "failed", reasonCode: "timeout", diagnostic: { stage: "document_discovery", limit: "node_count" },
        });
        else if (command === "prepare") assert.deepEqual(await channel.request({ command }), {
          status: "failed", reasonCode: "tab_selection_failed", tabSelectionAttempted: true,
        });
        else if (command === "ambiguous") assert.deepEqual(await channel.request({ command }), {
          status: "failed", reasonCode: "field_ambiguous", diagnostic: { stage: "frame" },
        });
        else if (command === "denied") assert.deepEqual(await channel.request({ command }), {
          status: "unavailable", reasonCode: "access_required", accessOwner: "chatgpt",
        });
        else if (["chrome", "client"].includes(command)) assert.deepEqual(await channel.request({ command }), {
          status: "ready", application: command,
        });
        else await assert.rejects(channel.request({ command }), error => {
          assert.equal(error.reasonCode, "adapter_error"); assert.doesNotMatch(error.message, /CANARY|detail/u); return true;
        });
      } finally { await channel.close(); }
    }
  } finally { await fs.rm(directory, { recursive: true, force: true }); }
});

test("native helper compiles locally, caches exact bytes and rejects an unprepared value without UI access", {
  // macOS can try both fixed system compilers (60s each) before the access
  // probe and the independent pipe request. The last allowance covers cleanup.
  // Windows has a single build and two pipe requests within this same bound.
  skip: !["darwin", "win32"].includes(process.platform), timeout: 2 * 60_000 + 90_000 + 60_000 + 30_000,
}, async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "trelio-native-helper-test-"));
  const ensurePrivateDirectory = async (directory) => {
    await fs.mkdir(directory, { recursive: true, mode: 0o700 });
    if (process.platform !== "win32") await fs.chmod(directory, 0o700);
  };
  let channel,originalFailure;
  try {
    const executable = await buildNativeSecretBrowserHelper({ directory, ensurePrivateDirectory });
    assert.equal(await buildNativeSecretBrowserHelper({ directory, ensurePrivateDirectory }), executable);
    if (process.platform === "darwin") {
      // Test the actual signed-host process context without assuming a CI
      // runner has any GUI permission. No AX document or fill lease is needed.
      const access = await diagnoseSecretBrowserAccessibility({ directory, ensurePrivateDirectory });
      assert.ok(["granted", "access_required"].includes(access.status));
      assert.ok(!(await fs.readdir(directory)).includes("active.lock"));
    }
    channel = openNativeSecretBrowserChannel({ executable });
    // No "prepare": the adapter must reject this command without enumerating,
    // selecting or inspecting Codex, Claude or any other application.
    assert.deepEqual(await channel.request({ command: "fill", values }), { status: "failed", reasonCode: "adapter_error" });
    await channel.close();
    if (process.platform === "win32") {
      // Exercise the constructor and its native lease without selecting an
      // application: this family is rejected before any process/UI discovery.
      channel = openNativeSecretBrowserChannel({ executable });
      assert.deepEqual(await channel.request({ command: "prepare", clientFamily: "other" }), {
        status: "unavailable", reasonCode: "client_unsupported",
      });
      await channel.close();
    }
    await fs.appendFile(executable, "modified");
    await assert.rejects(buildNativeSecretBrowserHelper({ directory, ensurePrivateDirectory }), /изменён/);
  } catch(error) {originalFailure=error;} finally {
    await channel?.close();
    // Only this disposable fixture is removed after its owned channel closes.
    // Preserve the original assertion/timeout instead of masking it with EBUSY.
    try{await fs.rm(directory, { recursive: true, force: true, maxRetries:5, retryDelay:100 });}
    catch(error){if(!originalFailure)throw error;}
  }
  if(originalFailure)throw originalFailure;
});

test("Windows UIA core fills a real synthetic document without keyboard focus and rejects stale bindings", {
  // Build the native helper first, then compile and execute its UIA fixture.
  // Do not let their outer deadline consume the cleanup window on slow CI.
  skip: process.platform !== "win32", timeout: 60_000 + 30_000 + 240_000 + 30_000,
}, async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "trelio-native-uia-test-"));
  try {
    const executable = await buildNativeSecretBrowserHelper({
      directory, ensurePrivateDirectory: (p) => fs.mkdir(p, { recursive: true }),
    });
    const framework = path.join(process.env.SystemRoot, "Microsoft.NET", "Framework64", "v4.0.30319");
    const output = path.join(path.dirname(executable), "TrelioNativeFixture.exe");
    const exec = promisify(execFile);
    await exec(path.join(framework, "csc.exe"), [
      "/nologo", "/target:exe", "/out:" + output, "/reference:" + executable,
      "/reference:System.Xaml.dll",
      ...["UIAutomationClient", "UIAutomationTypes", "UIAutomationProvider", "WindowsBase", "PresentationCore", "PresentationFramework"]
        .map((name) => "/reference:" + path.join(framework, "WPF", name + ".dll")),
      fileURLToPath(new URL("./fixtures/native-secret-browser-windows.cs", import.meta.url)),
    ], { timeout: 30_000 }).catch((error) => {
      // This compiler only sees a synthetic fixture, never a real secret.
      throw new Error("Windows fixture compiler: " + (error.stdout || error.stderr || error.message));
    });
    const result = await exec(output, [], { timeout: 240_000 });
    assert.match(result.stdout, /Windows UIA:.*passed/);
    assert.doesNotMatch(result.stdout + result.stderr, /synthetic-native-user|synthetic-native-password/);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

// Exercise the actual isolated-world function instead of mirroring its logic.
// The synthetic DOM has two fields and a granted submit; input/change can
// synchronously mutate URL, which must stop the next secret before its setter.
const controllerFixture = (navigateAfterFirst = false) => {
  const location = { origin: context.targetOrigin, href: targetUrl };
  const events = [];
  class Element {
    constructor(id) { this.id = id; this.isConnected = true; this.disabled = false; }
    getBoundingClientRect() { return this.rect ?? { left: 10, top: 20, width: 10, height: 10 }; }
    scrollIntoView() { this.onScroll?.(); }
    hasAttribute(name) { return name === "disabled" && this.disabled; }
    matches(selector) { return selector === ':disabled' && this.disabled; }
    contains(other) { return other === this; }
  }
  class Input extends Element {
    constructor(id) { super(id); this.type = "text"; this.readOnly = false; }
    get value() { return this.stored || ""; }
    set value(value) { this.stored = value; events.push(this.id); }
    dispatchEvent() { if (navigateAfterFirst && this.id === "username") location.href += "changed"; }
  }
  class Label extends Element {
    constructor(id, control) { super(id); this.control = control; this.htmlFor = control.id; }
    click() { events.push(this.id); this.control.checked = true; }
  }
  const document = {
    querySelectorAll: (selector) => fields[selector] ? [fields[selector]] : [],
    elementFromPoint: () => fields["#login"],
  };
  class Button extends Element {
    click() { events.push("synthetic-submit"); }
  }
  const fields = { "#username": new Input("username"), "#password": new Input("password"), "#login": new Button("login") };
  const realm = vm.createContext({
    location, HTMLElement: Element, HTMLInputElement: Input, HTMLLabelElement: Label,
    HTMLTextAreaElement: class extends Input {}, HTMLButtonElement: Button,
    InputEvent: class {}, Event: class {},
    getComputedStyle: () => ({ display: "block", visibility: "visible" }),
    document, innerWidth: 100, innerHeight: 100,
  });
  vm.runInContext(createSecretBrowserControllerExpression(context.targetOrigin, context.browserSteps[0].fields, "#login", targetUrl), realm);
  return { realm, events, fields };
};
test("Chrome fallback fills both fields and binds the exact visible submit point", () => {
  const f = controllerFixture();
  assert.equal(f.realm.__trelioSecretBrowserController().status, "ready");
  assert.equal(f.realm.__trelioSecretBrowserApply(values).outcome, "submit_ready");
  assert.deepEqual({ ...f.realm.__trelioSecretBrowserSubmitPoint() }, { x: 15, y: 25 });
  assert.deepEqual(f.events, ["username", "password"]);
});

test("the password click remains pinned to the unique named continuation after fill", () => {
  const f = controllerFixture();
  const password = f.fields["#password"], next = f.fields["#login"];
  const recovery = new f.realm.HTMLButtonElement("recover");
  const form = { action: targetUrl, target: "" };
  Object.assign(password, { type: "password", form });
  Object.assign(next, { type: "submit", innerText: "Continue", form });
  Object.assign(recovery, { type: "submit", innerText: "Forgot password", form });
  f.realm.HTMLElement.prototype.closest = () => null;
  f.realm.HTMLElement.prototype.getAttribute = () => null;
  f.realm.URL = URL;
  const buttons = [recovery, next];
  f.realm.document.querySelectorAll = selector => selector === 'input[type="password"]' ? [password] : buttons;
  vm.runInContext(createSecretBrowserControllerExpression(context.targetOrigin,
    [{ fieldKey: "password", selector: 'input[type="password"]' }],
    undefined, targetUrl, undefined, true, true), f.realm);
  assert.equal(f.realm.__trelioSecretBrowserController().status, "ready");
  assert.equal(f.realm.__trelioSecretBrowserApply({ password: values.password }).outcome, "succeeded");
  assert.equal(f.realm.__trelioSecretBrowserCheckFollowingClick(15, 25), true);

  f.realm.document.elementFromPoint = () => recovery;
  assert.equal(f.realm.__trelioSecretBrowserCheckFollowingClick(15, 25), false);
  f.realm.document.elementFromPoint = () => next;
  recovery.innerText = "Next";
  assert.equal(f.realm.__trelioSecretBrowserCheckFollowingClick(15, 25), false);
  recovery.innerText = "Forgot password";
  next.innerText = "Recover account";
  buttons.shift();
  assert.equal(f.realm.__trelioSecretBrowserCheckFollowingClick(15, 25), false);
});

test("Enter resolves only the live native submit pinned to the filled form", () => {
  const { realm, fields } = controllerFixture();
  const submit = new realm.HTMLInputElement("submit");
  const form = { action: targetUrl, target: "", elements: [submit] };
  Object.assign(submit, { type: "submit", form, disabled: true, getAttribute: () => null });
  fields["#username"].form = fields["#password"].form = form;
  realm.URL = URL;
  // A page full of unrelated buttons used to disable all follow-up input,
  // even if the form itself had only one possible submit.
  const toolbar = Array.from({ length: 80 }, (_, index) => Object.assign(
    new realm.HTMLButtonElement("helper"), { type: "button", form: index < 70 ? form : null }));
  realm.document.querySelectorAll = selector => fields[selector] ? [fields[selector]] : [...toolbar, ...form.elements];
  realm.document.elementFromPoint = () => submit;
  vm.runInContext(createSecretBrowserControllerExpression(context.targetOrigin,
    context.browserSteps[0].fields, undefined, targetUrl, undefined, true), realm);
  assert.equal(realm.__trelioSecretBrowserController().status, "ready");
  assert.equal(realm.__trelioSecretBrowserApply(values).outcome, "succeeded");
  const point = realm.__trelioSecretBrowserFollowingSubmitPoint;
  const allowed = () => realm.__trelioSecretBrowserCheckFollowingClick(15, 25, true);
  assert.equal(point(), null);
  submit.disabled = false;
  assert.deepEqual({ ...point() }, { x: 15, y: 25 });
  assert.equal(allowed(), true);
  // A new competing submit must not receive Enter. An explicit choice
  // of the original visible control is still legitimate on this form.
  const alternative = Object.assign(new realm.HTMLButtonElement("other"), { form, type: "submit" });
  form.elements.push(alternative);
  assert.equal(point(), null);
  assert.equal(allowed(), false);
  assert.equal(realm.__trelioSecretBrowserCheckFollowingClick(15, 25), true);
  form.elements.shift();
  assert.equal(point(), null, "a replacement cannot inherit the original submit");
  form.elements = [submit];
  assert.ok(point());
  assert.equal(allowed(), true);
  form.action = "https://other.test/";
  assert.equal(allowed(), false);
  form.action = targetUrl;
  assert.equal(allowed(), true);
  submit.form = { ...form };
  assert.equal(allowed(), false);
});

test("SMTP-style named controls and input submit fill without returning credential bytes", () => {
  const f = controllerFixture();
  const username = f.fields["#username"], password = f.fields["#password"];
  username.id = ""; password.id = ""; password.type = "password";
  const submit = new f.realm.HTMLInputElement("focus");
  submit.type = "submit";
  f.fields['input[name="cfsl"]'] = username;
  f.fields['input[name="cfsw"]'] = password;
  f.fields["#focus"] = submit;
  f.realm.document.elementFromPoint = () => submit;
  vm.runInContext(createSecretBrowserControllerExpression(context.targetOrigin, [
    { fieldKey: "username", selector: 'input[name="cfsl"]' },
    { fieldKey: "password", selector: 'input[name="cfsw"]' },
  ], "#focus", targetUrl), f.realm);
  const ready = f.realm.__trelioSecretBrowserController();
  assert.equal(ready.status, "ready");
  const result = f.realm.__trelioSecretBrowserApply(values);
  assert.equal(result.outcome, "submit_ready");
  assert.doesNotMatch(JSON.stringify({ ready, result }), /CANARY/u);
  assert.equal(password.value, values.password);
  assert.deepEqual({ ...f.realm.__trelioSecretBrowserSubmitPoint() }, { x: 15, y: 25 });
  submit.type = "file";
  assert.equal(f.realm.__trelioSecretBrowserSubmitPoint(), null);
});

for (const failure of ["duplicate", "disabled", "readonly", "missing", "url"]) {
  test("id-less SMTP preflight refuses " + failure + " without requesting values", () => {
    const f = controllerFixture();
    const password = f.fields["#password"];
    password.type = "password";
    f.fields['input[name="cfsw"]'] = password;
    const original = f.realm.document.querySelectorAll;
    if (failure === "duplicate") f.realm.document.querySelectorAll = (selector) => (
      selector === 'input[name="cfsw"]' ? [password, new f.realm.HTMLInputElement("")] : original(selector)
    );
    if (failure === "disabled") password.disabled = true;
    if (failure === "readonly") password.readOnly = true;
    if (failure === "missing") delete f.fields['input[name="cfsw"]'];
    if (failure === "url") f.realm.location.href += "&changed";
    vm.runInContext(createSecretBrowserControllerExpression(context.targetOrigin, [
      { fieldKey: "password", selector: 'input[name="cfsw"]' },
    ], "#login", targetUrl), f.realm);
    const ready = f.realm.__trelioSecretBrowserController();
    assert.notEqual(ready.status, "ready");
    assert.equal(password.value, "");
    assert.deepEqual(f.events, []);
    assert.doesNotMatch(JSON.stringify(ready), /CANARY/u);
  });
}

test("id-less native secure-role aliases cannot receive two different secret fields", async () => {
  const f = fixture();
  f.args.context.browserSteps[0].fields = [
    { fieldKey: "username", selector: "input[type=password]" },
    { fieldKey: "password", selector: 'input[type="password"]' },
  ];
  await assert.rejects(prepareSecretBrowserSession(f.args), (error) => error.reasonCode === "field_ambiguous");
  assert.equal(f.builds, 0);
  assert.equal(f.chromePreflights, 0);
});
test("Chrome clicks the visible part when the button centre falls below the hidden viewport", () => {
  const f = controllerFixture();
  f.fields["#login"].rect = { left: 10, top: 84, width: 40, height: 40 };
  f.fields["#login"].onScroll = () => { throw new Error("partly visible button must not scroll"); };
  f.realm.__trelioSecretBrowserController();
  assert.equal(f.realm.__trelioSecretBrowserApply(values).outcome, "submit_ready");
  const point = f.realm.__trelioSecretBrowserSubmitPoint();
  assert.deepEqual({ ...point }, { x: 30, y: 92 });
  assert.deepEqual(f.events, ["username", "password"]);
});
test("Chrome scrolls a fully clipped button and rechecks its exact identity", () => {
  const f = controllerFixture();
  const button = f.fields["#login"];
  button.rect = { left: 10, top: 150, width: 40, height: 40 };
  button.onScroll = () => { button.rect = { left: 10, top: 40, width: 40, height: 40 }; };
  f.realm.__trelioSecretBrowserController();
  assert.equal(f.realm.__trelioSecretBrowserApply(values).outcome, "submit_ready");
  assert.deepEqual({ ...f.realm.__trelioSecretBrowserSubmitPoint() }, { x: 30, y: 60 });
  button.rect = { left: 10, top: 150, width: 40, height: 40 };
  button.onScroll = () => { f.fields["#login"] = new f.realm.HTMLButtonElement("replacement"); };
  assert.equal(f.realm.__trelioSecretBrowserSubmitPoint(), null);
});
test("Chrome blocks mouse input if the granted button is covered or replaced", () => {
  const f = controllerFixture();
  assert.equal(f.realm.__trelioSecretBrowserController().status, "ready");
  assert.equal(f.realm.__trelioSecretBrowserApply(values).outcome, "submit_ready");
  f.realm.document.elementFromPoint = () => f.fields["#password"];
  assert.equal(f.realm.__trelioSecretBrowserSubmitPoint(), null);
  f.realm.document.elementFromPoint = () => f.fields["#login"];
  f.fields["#login"] = new f.realm.HTMLButtonElement("different-login");
  assert.equal(f.realm.__trelioSecretBrowserSubmitPoint(), null);
  assert.deepEqual(f.events, ["username", "password"]);
});
test("a synchronous page navigation stops the next Chrome setter and submit", () => {
  const f = controllerFixture(true);
  assert.equal(f.realm.__trelioSecretBrowserController().status, "ready");
  assert.equal(f.realm.__trelioSecretBrowserApply(values).outcome, "failed");
  assert.deepEqual(f.events, ["username"]);
  assert.equal(f.fields["#password"].value, "");
});

test("a signed activation action exposes the exact fields before any value is delivered", () => {
  const f = controllerFixture();
  const mode = new f.realm.HTMLElement("phone-mode");
  mode.click = () => {
    f.events.push("activate");
    f.fields["#username"] = new f.realm.HTMLInputElement("username");
  };
  f.fields["#phone-mode"] = mode;
  delete f.fields["#username"];
  vm.runInContext(createSecretBrowserControllerExpression(
    context.targetOrigin,
    context.browserSteps[0].fields,
    "#login",
    targetUrl,
    "#phone-mode",
  ), f.realm);
  assert.deepEqual(
    { ...f.realm.__trelioSecretBrowserController() },
    { status: "waiting", activationPerformed: true },
  );
  assert.equal(f.realm.__trelioSecretBrowserController().status, "ready");
  assert.deepEqual(f.events, ["activate"], "preflight remains value-free");
  assert.equal(f.realm.__trelioSecretBrowserApply(values).outcome, "submit_ready");
  assert.deepEqual(f.events, ["activate", "username", "password"]);
});

test("a hidden exact radio activates through its sole visible for=id label", () => {
  const f = controllerFixture();
  const radio = new f.realm.HTMLInputElement("phone-mode");
  radio.type = "radio";
  radio.getBoundingClientRect = () => ({ width: 0, height: 0 });
  const label = new f.realm.HTMLLabelElement("phone-label", radio);
  radio.labels = [label];
  label.click = () => {
    f.events.push("activate-label");
    radio.checked = true;
    f.fields["#username"] = new f.realm.HTMLInputElement("username");
  };
  f.fields["#phone-mode"] = radio;
  delete f.fields["#username"];
  vm.runInContext(createSecretBrowserControllerExpression(
    context.targetOrigin, context.browserSteps[0].fields, "#login", targetUrl, "#phone-mode",
  ), f.realm);
  assert.deepEqual({ ...f.realm.__trelioSecretBrowserController() }, {
    status: "waiting", activationPerformed: true,
  });
  assert.equal(f.realm.__trelioSecretBrowserController().status, "ready");
  assert.deepEqual(f.events, ["activate-label"], "switching remains value-free");
  assert.equal(f.realm.__trelioSecretBrowserApply(values).outcome, "submit_ready");
  assert.deepEqual(f.events, ["activate-label", "username", "password"]);
});

test("hidden input with multiple exact labels fails closed before a click", () => {
  const f = controllerFixture();
  const radio = new f.realm.HTMLInputElement("phone-mode");
  radio.type = "radio";
  radio.getBoundingClientRect = () => ({ width: 0, height: 0 });
  radio.labels = [new f.realm.HTMLLabelElement("one", radio), new f.realm.HTMLLabelElement("two", radio)];
  f.fields["#phone-mode"] = radio;
  vm.runInContext(createSecretBrowserControllerExpression(
    context.targetOrigin, context.browserSteps[0].fields, "#login", targetUrl, "#phone-mode",
  ), f.realm);
  assert.deepEqual({ ...f.realm.__trelioSecretBrowserController() }, {
    status: "failed", reasonCode: "field_ambiguous",
  });
  assert.deepEqual(f.events, []);
});

test("controller compares the normalized verified URL, not TargetInfo spelling", async () => {
  const rawTargetUrl = "HTTPS://LOGIN.EXAMPLE.TEST/account?flow=1";
  let controllerExpression = null;
  const client = {
    request: async (method, parameters) => {
      if (method === "Target.createTarget") return { targetId: "synthetic-tab" };
      if (method === "Target.getTargetInfo") return { targetInfo: { url: rawTargetUrl } };
      if (method === "Target.attachToTarget") return { sessionId: "synthetic-session" };
      if (method === "Page.getFrameTree") return { frameTree: { frame: { id: "synthetic-frame", url: targetUrl } } };
      if (method === "Page.createIsolatedWorld") return { executionContextId: 1 };
      if (method === "Runtime.evaluate") {
        if (!parameters.expression.startsWith("globalThis.")) {
          controllerExpression = parameters.expression;
          return { result: { value: undefined } };
        }
        return { result: { value: { status: "ready" } } };
      }
      return {};
    },
  };
  await prepareSecretBrowserControllerViaDevTools({
    client, targetUrl, targetOrigin: context.targetOrigin,
    targetUrlSha256: context.targetUrlSha256, browserSteps: context.browserSteps,
  });
  assert.ok(controllerExpression?.includes(JSON.stringify(targetUrl)));
  assert.ok(!controllerExpression.includes(JSON.stringify(rawTargetUrl)));
});

test("Chrome waits for the committed document and compares its separate CDP fragment", async () => {
  const urlFragment = "#identifier";
  const fullTargetUrl = targetUrl + urlFragment;
  const fullTargetUrlSha256 = createHash("sha256").update(fullTargetUrl).digest("hex");
  let frameReads = 0;
  let controllerCreatedAfterFrame = false;
  const client = {
    request: async (method, parameters) => {
      if (method === "Target.createTarget") return { targetId: "synthetic-tab" };
      if (method === "Target.getTargetInfo") return { targetInfo: { url: fullTargetUrl } };
      if (method === "Target.attachToTarget") return { sessionId: "synthetic-session" };
      if (method === "Page.getFrameTree") {
        frameReads += 1;
        return { frameTree: { frame: {
          id: "synthetic-frame",
          // Chrome can report the requested TargetInfo URL while the main
          // frame is still about:blank and has no committed URL at all.
          url: frameReads < 3 ? "" : targetUrl,
          ...(frameReads >= 3 ? { urlFragment } : {}),
        } } };
      }
      if (method === "Page.createIsolatedWorld") {
        controllerCreatedAfterFrame = frameReads >= 3;
        return { executionContextId: 1 };
      }
      if (method === "Runtime.evaluate") {
        return parameters.expression.startsWith("globalThis.")
          ? { result: { value: { status: "ready" } } }
          : { result: { value: undefined } };
      }
      return {};
    },
  };
  await prepareSecretBrowserControllerViaDevTools({
    client, targetUrl: fullTargetUrl, targetOrigin: context.targetOrigin,
    targetUrlSha256: fullTargetUrlSha256,
    browserSteps: [{ ...context.browserSteps[0], targetUrlSha256: fullTargetUrlSha256 }],
    fillTimeoutMs: 2_000,
  });
  assert.ok(frameReads >= 3);
  assert.equal(controllerCreatedAfterFrame, true);
});

test("Chrome rejects an unrelated committed document before installing its controller", async () => {
  let controllerCreated = false;
  const client = {
    request: async (method) => {
      if (method === "Target.createTarget") return { targetId: "synthetic-tab" };
      if (method === "Target.getTargetInfo") return { targetInfo: { url: targetUrl } };
      if (method === "Target.attachToTarget") return { sessionId: "synthetic-session" };
      if (method === "Page.getFrameTree") {
        return { frameTree: { frame: { id: "synthetic-frame", url: `${targetUrl}?changed=1` } } };
      }
      if (method === "Page.createIsolatedWorld") controllerCreated = true;
      return {};
    },
  };
  await assert.rejects(prepareSecretBrowserControllerViaDevTools({
    client, targetUrl, targetOrigin: context.targetOrigin,
    targetUrlSha256: context.targetUrlSha256, browserSteps: context.browserSteps,
    fillTimeoutMs: 1_000,
  }), (error) => error?.reasonCode === "target_url_changed");
  assert.equal(controllerCreated, false);
});

test("Chrome accepts exact selector replacements and presentation-only phone masks", () => {
  const f = controllerFixture();
  const originalPhone = f.fields["#username"];
  originalPhone.type = "tel";
  originalPhone.dispatchEvent = () => {
    const replacement = new f.realm.HTMLInputElement("username");
    replacement.type = "tel";
    replacement.stored = "+7 (999) 111-22-33";
    f.fields["#username"] = replacement;
    f.fields["#login"] = new f.realm.HTMLButtonElement("login");
  };
  const maskedValues = { username: "79991112233", password: values.password };
  assert.equal(f.realm.__trelioSecretBrowserController().status, "ready");
  assert.equal(f.realm.__trelioSecretBrowserApply(maskedValues).outcome, "submit_ready");
  assert.deepEqual(f.events, ["username", "password"]);
});

test("native preparation carries an exact activation id without credential values", async () => {
  const f = fixture();
  f.args.context.browserSteps[0].activationSelector = "#phone-mode";
  const session = await prepareSecretBrowserSession(f.args);
  assert.equal(session.surface, "embedded");
  assert.equal(f.requests[0].steps[0].activationId, "phone-mode");
  assert.doesNotMatch(JSON.stringify(f.requests[0]), /CANARY/u);
  await session.close();
});


for (const platform of ["darwin", "win32"]) {
  test("explicit frame/name plan pins the same native surface: " + platform, async () => {
    const f = fixture();
    f.args.context.browserSteps[0].frames = [{ targetOrigin: context.targetOrigin, targetUrlSha256: "a".repeat(64) }];
    f.args.context.browserSteps[0].fields[0] = { fieldKey: "username", accessibleName: "Código de empresa" };
    delete f.args.context.browserSteps[0].submitSelector;
    const session = await prepareSecretBrowserSession({ ...f.args, platform });
    assert.equal(session.surface, "embedded");
    assert.deepEqual(f.requests[0].steps[0].frames, f.args.context.browserSteps[0].frames);
    assert.deepEqual(f.requests[0].steps[0].fields[0], { fieldKey: "username", accessibleName: "Código de empresa" });
    const changed = structuredClone(f.args.context); changed.browserSteps[0].frames[0].targetUrlSha256 = "b".repeat(64);
    assert.throws(() => assertBrowserFillBindingUnchanged(f.args.context, changed));
    await session.fill({ secretValues: values });
    await assert.rejects(session.fill({ secretValues: values }));
    assert.equal(f.requests.length, 2); assert.equal(f.chromePreflights, 0);
    await session.close();
    for (const reason of ["field_not_found", "target_url_changed", "accessibility_unavailable"]) {
      const missing = fixture({ status: reason === "accessibility_unavailable" ? "unavailable" : "failed", reasonCode: reason });
      missing.args.context = structuredClone(f.args.context);
      await assert.rejects(prepareSecretBrowserSession({ ...missing.args, platform }));
      assert.equal(missing.chromePreflights, 0, "a bound iframe plan must never select a new profile");
    }
  });
}

// Developer smoke against the installed signed Chrome and real AX helper.
// No existing profile or browser setting is modified. The private test leaf
// is accepted only by this process and never installed into the trust store.
test("signed Chrome fills an anonymous split PIN by row and by observed centers", {
  skip: process.platform !== "darwin" || process.env.TRELIO_SECRET_CHROME_TEST !== "1", timeout: 180_000,
}, async t => {
  const { codeForm } = await import("./fixtures/secret-code-form.mjs");
  const { createServer } = await import("node:https");
  const { spawn } = await import("node:child_process");
  const { X509Certificate } = await import("node:crypto");
  const { once } = await import("node:events");
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "private-chrome-pin-"));
  const { observeVisualForeground } = await import("./fixtures/visual-foreground.mjs");
  const { backgroundPersistentLaunchOptions } = await import("../host-runtime/scripts/trelio-browser-session.mjs");
  let server, chrome, session, closed, observer;
  // Only the disposable fixture controls its Chrome process. This pipe
  // creates the synthetic tabs and closes the fixture, never selects the target,
  // inspects the form, provides tab IDs to Fippo or injects a value.
  let sequence = 0;
  const send = (method, params = {}) => {
    chrome.stdio[3].write(JSON.stringify({ id: ++sequence, method, params }) + "\0");
  };
  const stop = async () => {
    if (chrome && chrome.exitCode === null && !chrome.signalCode) {
      send("Browser.close");
      if (!await Promise.race([closed, delay(8000, null, { ref: false })])) chrome.kill();
      await closed;
    }
    await observer?.close();
    observer = null;
  };
  try {
    const key = path.join(directory, "key"), cert = path.join(directory, "cert");
    await promisify(execFile)("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
      "-subj", "/CN=127.0.0.1", "-keyout", key, "-out", cert]);
    const leaf = await fs.readFile(cert);
    const spki = new X509Certificate(leaf).publicKey.export({ type: "spki", format: "der" });
    const other = Promise.withResolvers();
    let currentForm, geometry, submitted, hidden, shown, pendingHidden, attempts = 0;
    server = createServer({ key: await fs.readFile(key), cert: leaf }, async (req, res) => {
      if (req.url === "/hidden") {
        if (--pendingHidden === 0) hidden.resolve(true);
      }
      else if (req.url === "/shown") shown.resolve(true);
      else if (req.url === "/geometry") {
        let locator = "";
        for await (const chunk of req) locator += chunk;
        // A delayed layout notification from the prior page can arrive
        // after its synthetic edits have already been removed.
        if (req.headers.referer === currentForm) geometry.resolve(locator);
      } else if (["/accepted", "/rejected"].includes(req.url)) {
        attempts++;
        submitted.resolve(req.url === "/accepted");
      } else if (req.url.endsWith("?other")) {
        // Same origin and pathname. A match that discards the query
        // would mistake this selected tab for the intended hidden one.
        res.setHeader("content-type", "text/html");
        res.end("<title>Login</title><main>Other tab</main>");
        other.resolve(true);
        return;
      } else if (req.url.startsWith("/pin")) {
        res.setHeader("content-type","text/html");
        res.end(codeForm(req.url === "/pin2" ? "<input type=text>" : "") + `
          <title>Login</title><script>
            // An inactive page can start with a 0x0 viewport. Cancel
            // its pending resize callback until it actually becomes visible.
            removeEventListener("resize", settled);
            clearTimeout(timer);
            if (document.hidden) fetch("/hidden");
            addEventListener("visibilitychange", () => {
              if (!document.hidden && !inputs) { fetch("/shown"); report(); }
            });
          </script>`);
        return;
      }
      res.end();
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const targetOrigin = "https://127.0.0.1:" + server.address().port;
    const { args } = backgroundPersistentLaunchOptions(path.join(directory, "profile"));
    chrome = spawn("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", [
      ...args, "--disable-features=ChromeWhatsNewUI",
      "--ignore-certificate-errors-spki-list=" + createHash("sha256").update(spki).digest("base64"),
    ], { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] });
    closed = once(chrome, "close");
    chrome.stdio[4].resume();
    send("Target.createTarget", { url: targetOrigin + "/pin1?other", background: true, newWindow: true, focus: false });
    assert.ok(await Promise.race([other.promise, delay(15000, false, { ref: false })]), "other tab loaded");
    // Observe the whole supported operation on an already open browser,
    // separately from launching a test process. A test-owned foreground
    // window could conceal an accidental application activation.
    observer = await observeVisualForeground(t.signal);
    const frontPid = Number((await promisify(execFile)("/usr/bin/swift", ["-e",
      "import AppKit; print(NSWorkspace.shared.frontmostApplication?.processIdentifier ?? 0)"])).stdout);
    assert.ok(frontPid > 0 && frontPid !== chrome.pid, "fixture must begin behind another application");
    for (const index of [1, 2, 3]) {
      geometry = Promise.withResolvers();
      submitted = Promise.withResolvers();
      const targetUrl = targetOrigin + "/pin" + index;
      currentForm = targetUrl;
      const targetUrlSha256 = createHash("sha256").update(targetUrl).digest("hex");
      hidden = Promise.withResolvers();
      shown = Promise.withResolvers();
      pendingHidden = index === 3 ? 2 : 1;
      for (let copy = 0; copy < pendingHidden; copy++) {
        send("Target.createTarget", { url: targetUrl, background: true, focus: false });
      }
      assert.ok(await Promise.race([hidden.promise, delay(15000, null, { ref: false })]), "the form starts in an inactive tab");
      let centers;
      t.diagnostic("Checking layout " + index);
      const prepare = selector => prepareSecretBrowserSession({ directory, ensurePrivateDirectory, targetUrl, mode: "embedded",
        context: { ...context, fieldKeys: ["password"], targetOrigin, targetUrlSha256, browserSteps: [
          { targetOrigin, targetUrlSha256, fields: [{ fieldKey: "password", selector }] },
        ] } });
      if (index === 3) {
        // Identical URLs in two inactive tabs must be rejected before
        // selecting either. No native URL or contents appear in a receipt.
        await assert.rejects(prepare("cells:4"), error =>
          error.preflight && error.reasonCode === "field_ambiguous" && /вкладку/u.test(error.message));
        assert.equal(await Promise.race([shown.promise, delay(250, false)]), false);
        assert.equal(attempts, 2);
        observer.assertUnchanged("ambiguous targets must never take focus");
        continue;
      }
      // The extra anonymous edit makes a row-only plan ambiguous. No
      // credential crosses that preflight. Use the four observed centers.
      if (index === 2) {
        await assert.rejects(prepare("cells:4"), error =>
          error.preflight && error.reasonCode === "field_ambiguous" && /centers:/u.test(error.message));
        assert.equal(attempts, 1);
        centers = await Promise.race([geometry.promise, delay(5000, null, { ref: false })]);
        assert.ok(centers, "only a visible, still empty form can report usable geometry");
        shown = Promise.withResolvers();
      }
      session = await prepare(index === 1 ? "cells:4" : centers);
      assert.equal(session.surface, "embedded");
      assert.equal(session.application, "chrome");
      assert.ok(await Promise.race([shown.promise, delay(5000, null, { ref: false })]), "the exact tab became visible before delivery");
      observer.assertUnchanged("tab selection must leave the foreground application untouched");
      assert.deepEqual(await session.fill({ secretValues: { password: "0731" } }), { outcome: "succeeded" });
      assert.equal(await Promise.race([submitted.promise, delay(5000, false, { ref: false })]), true);
      assert.equal(attempts, index);
      await delay(250);
      observer.assertUnchanged("protected fill must never take focus, even transiently");
      await session.close(); session = null;
    }
  } finally {
    await session?.close();
    await stop();
    server?.closeAllConnections();
    server?.close();
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 5 });
  }
});

// Execute the exact serialized renderer, including its local helpers, without
// requiring browser downloads in routine CI. Only the synthetic page records
// input; the API result is an outcome with no value or partial digits.
function controlFixture(selector, count = 4) {
  const writes = [];
  class Edit {
    constructor(index) {
      this.index = index;
      this.isConnected = true;
      this.type = "text";
      this.form = null;
      this.maxLength = 1;
      this.stored = "";
    }
    get value() { return this.stored; }
    set value(value) { this.stored = value; writes.push([this.index, value]); }
    matches() { return false; }
    closest() { return null; }
    getAttribute() { return null; }
    getClientRects() { return [this.getBoundingClientRect()]; }
    getBoundingClientRect() {
      const left = this.index * 50;
      return { left, top: 0, width: 40, height: 40, right: left + 40, bottom: 40 };
    }
    dispatchEvent() { this.afterWrite?.(); }
  }
  const inputs = Array.from({ length: count }, (_, i) => new Edit(i));
  const document = {
    querySelectorAll: selector => selector.startsWith('input[type="password"]') ? [] : inputs,
    elementFromPoint: x => inputs[Math.floor(x / 50)],
  };
  const realm = vm.createContext({ location: { origin: context.targetOrigin, href: targetUrl },
    HTMLInputElement: Edit, HTMLTextAreaElement: class {}, InputEvent: class {}, Event: class {},
    getComputedStyle: () => ({ visibility: "visible", opacity: "1" }), document, innerWidth: 800, innerHeight: 600 });
  vm.runInContext(createSecretBrowserControllerExpression(context.targetOrigin,
    [{ fieldKey: "password", selector }], undefined, targetUrl), realm);
  return { inputs, document, writes, Edit, prepare: () => realm.__trelioSecretBrowserController(),
    fill: password => realm.__trelioSecretBrowserApply({ password }) };
}

test("one logical key is delivered to an ordered group, or a single observed control", () => {
  const six = controlFixture("cells:6", 6);
  assert.equal(six.prepare().status, "ready");
  assert.equal(six.fill("032719").outcome, "succeeded");
  assert.equal(six.writes.map(pair => pair[1]).join(""), "032719");
  const single = controlFixture("centers:800x600:70,20");
  single.inputs[1].maxLength = -1;
  assert.equal(single.prepare().status, "ready");
  assert.equal(single.fill("synthetic-password").outcome, "succeeded");
  assert.deepEqual(single.writes, [[1, "synthetic-password"]]);
  const ordered = controlFixture("centers:800x600:170,20;120,20;70,20;20,20");
  assert.equal(ordered.prepare().status, "ready");
  assert.equal(ordered.fill("0731").outcome, "succeeded");
  assert.deepEqual(ordered.writes, [[3, "0"], [2, "7"], [1, "3"], [0, "1"]]);
});

test("a PIN never writes a prefix on mismatch or continues on a replacement node", () => {
  for (const value of ["123", "12345", "12a3", " 123"]) {
    const f = controlFixture("cells:4");
    assert.equal(f.prepare().status, "ready");
    assert.equal(f.fill(value).outcome, "failed");
    assert.deepEqual(f.writes, []);
  }
  const f = controlFixture("cells:4");
  assert.equal(f.prepare().status, "ready");
  f.inputs[0].afterWrite = () => { f.inputs[1] = new f.Edit(1); };
  assert.equal(f.fill("0731").outcome, "failed");
  assert.equal(f.fill("0731").outcome, "failed");
  assert.deepEqual(f.writes, [[0, "0"]]);
  const last = controlFixture("cells:4");
  assert.equal(last.prepare().status, "ready");
  last.inputs[3].afterWrite = () => { last.inputs[3].isConnected = false; };
  assert.equal(last.fill("0731").outcome, "failed");
  const stale = controlFixture("centers:800x600:20,20");
  assert.equal(stale.prepare().status, "ready");
  stale.inputs[0] = new stale.Edit(0);
  assert.equal(stale.fill("secret").outcome, "failed");
  assert.deepEqual(stale.writes, []);
});

test("hidden, extra, covered, moved and disabled cells cannot silently select another field", () => {
  for (const mutate of [
    f => { f.inputs[1].readOnly = true; }, f => { f.inputs[2].isConnected = false; },
    f => { f.inputs[1].form = {}; }, f => { f.inputs[2].stored = "x"; },
    f => { f.inputs.push(new f.Edit(4)); }, f => { f.document.elementFromPoint = () => null; },
  ]) {
    const f = controlFixture("cells:4");
    mutate(f);
    assert.equal(f.prepare().status, "failed");
    assert.deepEqual(f.writes, []);
  }
  for (const selector of ["centers:900x600:20,20", "centers:800x600:31,20", "centers:800x600:20,20;21,20"]) {
    assert.equal(controlFixture(selector).prepare().status, "failed");
  }
});

test("native control bindings preserve the original surface, exact count and centers through consume", async () => {
  for (const selector of ["cells:4", "centers:800x600:20,20;70,20"]) {
    const f = fixture();
    const grant = f.args.context;
    grant.fieldKeys = ["password"];
    grant.browserSteps = [{ targetOrigin: grant.targetOrigin, targetUrlSha256: grant.targetUrlSha256,
      fields: [{ fieldKey: "password", selector }] }];
    const session = await prepareSecretBrowserSession({ ...f.args, mode: "embedded" });
    assert.equal(f.requests[0].steps[0].fields[0].controls.count, selector === "cells:4" ? 4 : 2);
    assert.equal(f.chromePreflights, 0);
    await session.close();
    const changed = structuredClone(grant);
    changed.browserSteps[0].fields[0].selector = selector === "cells:4" ? "cells:6" : "centers:800x600:70,20;20,20";
    assert.throws(() => assertBrowserFillBindingUnchanged(grant, changed));
    for (const invalid of ["cells:1", "centers:800x600:800,0", "centers:800x600:1,2;01,02"]) {
      changed.browserSteps[0].fields[0].selector = invalid;
      assert.throws(() => browserFillBinding(changed));
    }
  }
});
