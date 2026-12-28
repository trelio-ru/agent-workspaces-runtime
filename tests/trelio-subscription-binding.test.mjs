import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  loadNativeCodexBridgeToken, loadSubscriptionBridge, nativeCodexBridge,
  nativeCodexBridgeChildEnvironment, saveNativeCodexBridge, saveSubscriptionBridge,
  withNativeCodexBridge, withNativeCodexBridgeChild,
} from "../host-runtime/scripts/trelio-runtime-chat-binding.mjs";
import { subscriptionHostDirectory } from "../host-runtime/scripts/trelio-workspace.mjs";
import { subscriptionJournal } from "../host-runtime/scripts/trelio-subscriptions.mjs";

const origin = "https://fixture.invalid";
const local = "C:\\Users\\Fixture\\LocalMCP\\Trelio\\workspace-bridge";
const remote = "C:\\Users\\Fixture\\RemoteMCP\\Trelio\\workspace-bridge";
const lifetime = 24 * 60 * 60 * 1000;

// Exercise the real index, child and journal code against private storage in
// memory. None of these tests can open the current Windows user's credentials.
function fixture() {
  const files = new Map(), opened = [];
  const deps = {
    platform: "win32", homeDirectory: "C:\\Users\\Fixture", now: Date.UTC(2026, 11, 1),
    localBridgeDirectory: local,
    readPrivateJsonFile: async file => structuredClone(files.get(file) ?? {}),
    writePrivateJsonFile: async (file, value) => { files.set(file, structuredClone(value)); },
    readProtectedSession: async (scope, value) => {
      opened.push(scope);
      if (scope !== origin || !value?.protected) throw new Error("private DPAPI diagnostic");
      return value.protected;
    },
  };
  const context = { origin, threadId: randomUUID(), runtimeSessionId: randomUUID(), configDirectory: local };
  const credential = (directory, token) => files.set(path.win32.join(directory, "credentials.json"),
    { [origin]: { protected: token } });
  const register = () => saveNativeCodexBridge({ ...context, bridgeDirectory: remote,
    expiresAt: new Date(deps.now + lifetime).toISOString() }, deps);
  const load = (key, scope = origin) => loadSubscriptionBridge({ origin: scope, key }, deps);
  const child = (key, run) => withNativeCodexBridgeChild(run,
    { ...deps, environment: { TRELIO_CODEX_BRIDGE_BINDING: key } });
  const journal = () => subscriptionJournal({ origin, directory: deps.homeDirectory,
    read: deps.readPrivateJsonFile, write: deps.writePrivateJsonFile, lock: (_directory, run) => run() });
  return { context, deps, files, opened, credential, register, load, child, journal };
}

test("a Windows watch outlives the native session without allowing a child to inherit its device", async () => {
  const f = fixture();
  f.credential(remote, "twb_remote");
  f.credential(local, "twb_different");
  await f.register();
  let oldKey;
  const watchKey = await withNativeCodexBridge(f.context, async () => {
    oldKey = nativeCodexBridge().key;
    assert.equal(await loadNativeCodexBridgeToken(origin, f.deps), "twb_remote");
    await assert.rejects(saveSubscriptionBridge({ ...f.context, threadId: randomUUID() }, f.deps));
    return saveSubscriptionBridge(f.context, f.deps);
  }, f.deps);
  assert.match(watchKey, /^subscription-v1-[0-9a-f]{64}$/u);
  assert.notEqual(oldKey, watchKey);
  assert.equal(await f.child(oldKey, () => loadNativeCodexBridgeToken(origin, f.deps)), "twb_remote");
  await assert.rejects(f.child(watchKey, assert.fail));
  const [file, pointer] = [...f.files].find(([name]) => name.includes("subscription-bridges"));
  assert.deepEqual(pointer, { schemaVersion: 1, origin, bridgeDirectory: remote, configDirectory: local });
  assert.ok(file.endsWith(watchKey + ".json"));
  f.deps.now += 80 * lifetime;
  // A pre-upgrade watch may use an old index solely as a DPAPI locator.
  // Its expired credential locator never becomes an active chat binding.
  await assert.rejects(f.child(oldKey, assert.fail));
  assert.equal(await withNativeCodexBridge(f.context, async () => nativeCodexBridge(), f.deps), undefined);
  assert.deepEqual(await f.load(oldKey), { token: "twb_remote", bridgeDirectory: remote, configDirectory: undefined });
  assert.deepEqual(await f.load(watchKey), { token: "twb_remote", bridgeDirectory: remote, configDirectory: local });
  assert.equal(nativeCodexBridge(), undefined);
  assert.deepEqual(nativeCodexBridgeChildEnvironment({}), {});
  await assert.rejects(f.child(oldKey, assert.fail));
  await assert.rejects(f.child(watchKey, assert.fail));
});

test("the same redirected local store survives restart but a replaced pairing cannot adopt its journal", async () => {
  const f = fixture();
  f.credential(local, "twb_first");
  const key = await saveSubscriptionBridge(f.context, f.deps);
  // Neither conversation metadata nor a new runtime session creates another
  // durable reference to the same pair of Windows storage directories.
  assert.equal(await saveSubscriptionBridge({ ...f.context, threadId: randomUUID(),
    runtimeSessionId: randomUUID() }, f.deps), key);
  const first = await f.load(key);
  assert.deepEqual(first, { token: "twb_first", bridgeDirectory: local, configDirectory: local });
  await f.journal().connect(first.token).transaction(async (rows, commit) => {
    rows.push({ binding: key, cursor: "private-cursor" });
    await commit();
  });
  f.deps.now += 40 * lifetime;
  assert.deepEqual(await f.journal().keys(), [key]);
  const rows = async () => f.journal().connect((await f.load(key)).token).transaction(book => book);
  assert.equal((await rows())[0].cursor, "private-cursor");
  f.credential(local, "twb_replacement");
  assert.deepEqual(await rows(), []);
  f.credential(local, "twb_first");
  assert.equal((await rows())[0].cursor, "private-cursor");
});

test("a wrong origin, changed directory or malformed index cannot select the protected store", async () => {
  const f = fixture();
  await f.register();
  const oldKey = await withNativeCodexBridge(f.context, async () => nativeCodexBridge().key, f.deps);
  const key = await saveSubscriptionBridge(f.context, f.deps);
  for (const value of [oldKey, key]) await assert.rejects(f.load(value, "https://other.invalid"));
  for (const value of ["../credentials", "subscription-v1-../../credentials", null, {}])
    await assert.rejects(f.load(value));
  const [file, record] = [...f.files].find(([name]) => name.includes("subscription-bridges"));
  for (const edit of [{ bridgeDirectory: remote }, { configDirectory: remote }, { schemaVersion: 2 }]) {
    f.files.set(file, { ...record, ...edit });
    await assert.rejects(f.load(key));
  }
  f.files.delete(file);
  assert.equal(await f.load(key), null);
  assert.deepEqual(f.opened, []);
  f.files.set(file, record);
  await assert.rejects(f.load(key), error => !/DPAPI|Fixture/u.test(error.message));
  assert.deepEqual(f.opened, [origin]);
  f.deps.platform = "darwin";
  assert.equal(await saveSubscriptionBridge(f.context, f.deps), undefined);
  assert.equal(await f.load(key), null);
  assert.deepEqual(f.opened, [origin]);
});

// Hosted Windows also exercises private creation, owner ACLs and real DPAPI.
// Only synthetic stores under this test's directory can be opened. No account
// login, public API or task registration is needed to test recovery after TTL.
test("Windows DPAPI restores the original subscription stores long after Codex admission expires", {
  skip: process.platform !== "win32",
}, async t => {
  const { protectWindowsBridgeSessionToken, unprotectWindowsBridgeSessionToken,
    readPrivateJsonFile, writePrivateJsonFile } = await import("../host-runtime/scripts/trelio-workspace.mjs");
  const homeDirectory = await mkdtemp(path.join(os.tmpdir(), "trelio-watch-stores-"));
  t.after(() => rm(homeDirectory, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 }));
  const bridgeDirectory = path.join(homeDirectory, "remote", "Trelio", "workspace-bridge");
  const configDirectory = path.join(homeDirectory, "local", "Trelio", "workspace-bridge");
  const context = { origin, threadId: randomUUID(), runtimeSessionId: randomUUID(), configDirectory };
  const now = Date.now();
  const deps = { homeDirectory, readPrivateJsonFile, writePrivateJsonFile, now,
    localBridgeDirectory: configDirectory,
    readProtectedSession: (scope, credential) =>
      unprotectWindowsBridgeSessionToken(scope, credential.bridgeSessionTokenProtected.ciphertext) };
  const token = "twb_fixture_" + randomUUID();
  const ciphertext = await protectWindowsBridgeSessionToken(origin, token);
  await writePrivateJsonFile(path.join(bridgeDirectory, "credentials.json"), { [origin]: {
    bridgeSessionTokenProtected: { schemaVersion: 1, provider: "windows-dpapi-current-user", ciphertext },
  } });
  await saveNativeCodexBridge({ ...context, bridgeDirectory, expiresAt: new Date(now + lifetime).toISOString() }, deps);
  const key = await withNativeCodexBridge(context, () => saveSubscriptionBridge(context, deps), deps);
  const restored = await loadSubscriptionBridge({ origin, key }, { ...deps, now: now + 60 * lifetime });
  assert.ok(restored.token === token, "the protected store returned its original device session");
  assert.equal(restored.configDirectory, configDirectory);
  assert.equal(restored.bridgeDirectory, bridgeDirectory);
});

test("Windows desktop OAuth watches use their own device grant and the shared personal account root", async () => {
  const f = fixture();
  f.credential(local, "twb_codex");
  for (const kind of ["opencode-desktop", "multitool", "antigravity"]) {
    const threadId = kind === "antigravity" ? randomUUID() : "ses_abc123";
    const target = { kind, threadId };
    const profile = path.win32.join(local, "native-clients", kind);
    f.credential(profile, "twb_" + kind);
    const key = await saveSubscriptionBridge({ origin, threadId, target, configDirectory: local }, f.deps);
    const bound = await f.load(key);
    assert.equal(bound.token, "twb_" + kind);
    assert.equal(bound.bridgeDirectory, profile);
    if (kind !== "opencode-desktop") {
      assert.equal(subscriptionHostDirectory(kind, bound, "win32"),
        kind === "multitool" ? path.win32.join(profile, "skill-call-receipts") : profile);
      assert.throws(() => subscriptionHostDirectory("deepseek-harness", bound, "win32"));
    }
    assert.equal(bound.configDirectory, local);
    await assert.rejects(saveSubscriptionBridge({ ...f.context, target, threadId }, f.deps));
  }
});


test("DeepSeek IPC uses the Windows MCP root after a scheduler environment change", async () => {
  const f = fixture();
  f.credential(remote, "twb_harness");
  const threadId = "session-" + randomUUID();
  const key = await saveSubscriptionBridge({ ...f.context, threadId, configDirectory: remote,
    target: { kind: "deepseek-harness", threadId } }, f.deps);
  assert.equal(subscriptionHostDirectory("deepseek-harness", await f.load(key), "win32"), remote);
});
