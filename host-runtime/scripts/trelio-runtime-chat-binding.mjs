import { AsyncLocalStorage } from "node:async_hooks";
import crypto from "node:crypto";
import os from "node:os";
import path from "node:path";

// One shared JS module graph, one private resource table per accepted pipe.
// Only the transport can allocate a table. Neither RPC ids, chat ids nor a
// claimed company can select or join another connection's state. Async scope
// follows overlapping dispatches and their timers through the original EOF.
const connections = new AsyncLocalStorage();
const standalone = new Map();
export const connectionResource = (create, release) => {
  const key = Symbol();
  return () => {
    const resources = connections.getStore() ?? standalone;
    if (!resources.has(key)) resources.set(key, { value: create(), release });
    return resources.get(key).value;
  };
};

export const withMcpConnection = operation => connections.run(new Map(), async () => {
  const resources = connections.getStore();
  try {
    return await operation();
  } finally {
    // EOF must release references even when a shared HTTP pool or deferred
    // callback keeps this async context alive. Drain committed work first.
    try {
      await Promise.allSettled([...resources.values()].map(async ({ value, release }) => release?.(value)));
    } finally { resources.clear(); }
  }
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const MAX_BYTES = 1024;
export const normalizeRuntimeChatId = value => UUID.test(String(value)) ? value.toLowerCase() : null;

export const runtimeChatBindingPath = ({ configDirectory, runtimeSessionId }) => {
  if (!UUID.test(String(runtimeSessionId))) return null;
  const key = crypto.createHash("sha256")
    .update(runtimeSessionId.toLowerCase()).digest("hex");
  return path.join(configDirectory, "runtime-chat-bindings", `${key}.json`);
};

// The optional UI label below cannot authorize admission, credentials or tasks.
const matchesSession = (value, { origin, runtimeSessionId, now = Date.now() }) => (
  value?.schemaVersion === 1
  && value.origin === new URL(origin).origin
  && value.runtimeSessionId === runtimeSessionId?.toLowerCase()
  && Number.isFinite(Date.parse(value.expiresAt))
  && Date.parse(value.expiresAt) > now
  && Date.parse(value.expiresAt) <= now + 24 * 60 * 60 * 1000
);

const matchesBinding = (value, options) => matchesSession(value, options) && UUID.test(String(value.codexThreadId));

// Claude Desktop uses a separate host tab and CLI engine. Only its verified
// hook can supply this locator. Keep UUIDs in the same expiring owner-only
// index so an open in a persistent MCP process never scans local accounts.
const claudeTab = /^local_[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const matchesClaude = (value, options) => matchesSession(value, options)
  && typeof value.claudeDesktopSessionId === "string" && claudeTab.test(value.claudeDesktopSessionId) && !value.codexThreadId
  && [value.clientSessionId, value.account, value.organization].every(id => typeof id === "string" && UUID.test(id));

export const readClaudeChatBinding = async options => {
  try {
    const file = runtimeChatBindingPath(options);
    if (!file) return null;
    const value = await options.readPrivateJsonFile(file, { maximumBytes: MAX_BYTES });
    return matchesClaude(value, options) ? value : null;
  } catch { return null; }
};

/**
 * The current hook event, not the long-lived MCP environment, selects the chat.
 * Keep only its UUID locators and original registered expiry in a private
 * record. Never copy titles, transcripts, signing keys or proofs into this index.
 * A hook can hydrate an already registered pre-upgrade session without rotating
 * its key/model/expiry. Different model snapshots keep their own runtime IDs.
 */
export const saveRuntimeChatBinding = async (options) => {
  const { clientSessionId, clientFamily, expiresAt, readPrivateJsonFile, writePrivateJsonFile } = options;
  const claude = clientFamily === "claude-code" && options.claudeDesktopSessionId;
  if ((!claude && clientFamily !== "codex") || !UUID.test(String(clientSessionId))) return false;
  try {
    const file = runtimeChatBindingPath(options);
    if (!file) return false;
    const value = { schemaVersion: 1, origin: new URL(options.origin).origin,
      runtimeSessionId: options.runtimeSessionId.toLowerCase(),
      ...(claude ? { claudeDesktopSessionId: claude, clientSessionId, account: options.account, organization: options.organization }
        : { codexThreadId: clientSessionId.toLowerCase() }), expiresAt };
    if (!(claude ? matchesClaude : matchesBinding)(value, options)) return false;
    const existing = await readPrivateJsonFile(file, { maximumBytes: MAX_BYTES });
    if (Object.keys(existing).length) return Object.keys(value).every(key => value[key] === existing[key]);
    await writePrivateJsonFile(file, value);
    return true;
  } catch {
    // This optional label must not change proof/admission or reveal OS paths.
    // A failed private read never becomes an overwrite or a guessed chat.
    return false;
  }
};

export const readRuntimeChatBinding = async (options) => {
  try {
    const file = runtimeChatBindingPath(options);
    if (!file) return null;
    const value = await options.readPrivateJsonFile(file, { maximumBytes: MAX_BYTES });
    return matchesBinding(value, options) ? value.codexThreadId : null;
  } catch { return null; }
};

// Every native continuation carrying a runtime session uses the bridge that
// registered it. Windows MCP processes may have different LOCALAPPDATA values.
// The owner-only index is independent of both values; the DPAPI record remains
// in the registering process's original directory.
const childBindingVariable = "TRELIO_CODEX_BRIDGE_BINDING";
const bindingKeyPattern = /^[0-9a-f]{64}$/u;
const activeBinding = new AsyncLocalStorage();
const recorded = new Map();
const normalizedDirectory = value => path.win32.normalize(value).toLowerCase();
const isBridgeDirectory = value => typeof value === "string" && value.length <= 1024 && !value.includes("\0")
  && path.win32.parse(value).root.length > 1 && path.win32.basename(value).toLowerCase() === "workspace-bridge"
  && path.win32.basename(path.win32.dirname(value)).toLowerCase() === "trelio";
const bindingKey = (origin, threadId, runtimeSessionId) => {
  const chat = normalizeRuntimeChatId(threadId);
  const session = normalizeRuntimeChatId(runtimeSessionId);
  return chat && session ? crypto.createHash("sha256").update(JSON.stringify([origin, chat, session])).digest("hex") : null;
};
const bindingFile = (key, homeDirectory = os.userInfo().homedir) =>
  path.join(homeDirectory, "AppData", "Local", "Trelio", "workspace-bridge", "codex-bridge-sessions", `${key}.json`);

export const saveNativeCodexBridge = async ({ origin, threadId, runtimeSessionId, expiresAt, bridgeDirectory }, {
  writePrivateJsonFile, homeDirectory, now = Date.now(),
}) => {
  const key = bindingKey(origin, threadId, runtimeSessionId);
  const expiry = Date.parse(expiresAt);
  if (!key || !isBridgeDirectory(bridgeDirectory) || !Number.isFinite(expiry) || expiry <= now) return;
  const file = bindingFile(key, homeDirectory);
  if (recorded.get(file) === expiry) return;
  await writePrivateJsonFile(file, { schemaVersion: 1, origin, threadId: threadId.toLowerCase(),
    runtimeSessionId: runtimeSessionId.toLowerCase(), bridgeDirectory, expiresAt: expiry });
  if (recorded.size === 128) recorded.delete(recorded.keys().next().value);
  recorded.set(file, expiry);
};

const invalidBinding = () => new Error("Не удалось открыть исходное подключение Codex для этого действия.");

const readBindingRecord = async (key, { readPrivateJsonFile, homeDirectory }) => {
  let record;
  try {
    record = await readPrivateJsonFile(bindingFile(key, homeDirectory), { maximumBytes: 4096, fatalUtf8: true });
  } catch { throw invalidBinding(); } // Private I/O errors can contain user paths.
  if (Object.keys(record ?? {}).length === 0) return null;
  if (record.schemaVersion !== 1 || bindingKey(record.origin, record.threadId, record.runtimeSessionId) !== key
    || !Number.isSafeInteger(record.expiresAt) || !isBridgeDirectory(record.bridgeDirectory)) throw invalidBinding();
  return record;
};

// Only a live session can provide a conversation or be passed to an ordinary
// bridge child. A subscription can use the old index to locate a DPAPI store,
// but must never reactivate the expired runtime session.
const readBinding = async (key, dependencies) => {
  const record = await readBindingRecord(key, dependencies);
  return record && record.expiresAt > (dependencies.now ?? Date.now()) ? { ...record, key } : null;
};

export const withNativeCodexBridge = async ({ origin, threadId, runtimeSessionId }, run, dependencies) => {
  const key = bindingKey(origin, threadId, runtimeSessionId);
  if (!key) return run();
  const binding = await readBinding(key, dependencies);
  return binding && normalizedDirectory(binding.bridgeDirectory) !== normalizedDirectory(dependencies.localBridgeDirectory)
    ? activeBinding.run(binding, run) : run();
};

export const nativeCodexBridge = () => activeBinding.getStore();

// The trusted bridge child receives an opaque index key solely in its own
// environment. It consumes the key before it can spawn another executable.
// This keeps native stdin available for checkpoint data and Secrets.
export const nativeCodexBridgeChildEnvironment = (environment = process.env) => {
  const binding = nativeCodexBridge();
  return binding ? { ...environment, [childBindingVariable]: binding.key } : environment;
};

export const withNativeCodexBridgeChild = async (run, { environment = process.env, platform = process.platform, ...dependencies }) => {
  const key = environment[childBindingVariable];
  delete environment[childBindingVariable];
  if (platform !== "win32" || key === undefined) return run();
  if (!bindingKeyPattern.test(key)) throw invalidBinding();
  const binding = await readBinding(key, dependencies);
  if (!binding) throw invalidBinding();
  return activeBinding.run(binding, run);
};

const readBridgeCredential = async (origin, bridgeDirectory, { readPrivateJsonFile, readProtectedSession }) => {
  try {
    const credentials = await readPrivateJsonFile(path.win32.join(bridgeDirectory, "credentials.json"),
      { maximumBytes: 64 * 1024, fatalUtf8: true });
    const token = await readProtectedSession(origin, credentials[origin]);
    if (typeof token === "string" && token.startsWith("twb_")) return token;
  } catch { /* Keep the configured path and the DPAPI exception private. */ }
  throw invalidBinding();
};

export const loadNativeCodexBridgeToken = async (origin, dependencies) => {
  const binding = nativeCodexBridge();
  if (!binding) return null;
  if (binding.origin !== origin) throw invalidBinding();
  // Within an action, retain the same protected credential across all of its
  // requests. A missing or replaced credential must fail at its original gate.
  binding.token ??= readBridgeCredential(origin, binding.bridgeDirectory, dependencies);
  return binding.token;
};

// The Windows Store can redirect LOCALAPPDATA independently for the two MCP
// processes and Task Scheduler. Remember where the *existing* protected
// credential and local account catalogue live, even when both MCP processes
// see the same redirection. One record per pair of stores is sufficient. It
// contains no token, session, thread or account. The prefix and separate
// directory prevent a durable locator from ever selecting a native child.
const subscriptionKey = (origin, bridgeDirectory, configDirectory) =>
  "subscription-v1-" + crypto.createHash("sha256")
    .update(JSON.stringify([origin, bridgeDirectory, configDirectory])).digest("hex");
const subscriptionFile = (key, homeDirectory = os.userInfo().homedir) =>
  path.join(homeDirectory, "AppData", "Local", "Trelio", "workspace-bridge", "subscription-bridges", `${key}.json`);

// A desktop OAuth bridge has its own credential directory. Personal
// provider catalogues still live under the common per-user config directory.
// Only the installed profiles with separate stores may be selected.
const validSubscriptionStore = (bridge, base) => isBridgeDirectory(base) && (isBridgeDirectory(bridge)
  || ["opencode-desktop", "multitool", "antigravity"].some(profile => bridge === path.win32.join(base, "native-clients", profile)));

export const saveSubscriptionBridge = async ({ origin, threadId, runtimeSessionId, configDirectory, target }, {
  platform = process.platform, homeDirectory, writePrivateJsonFile,
}) => {
  if (platform !== "win32") return;
  const active = nativeCodexBridge();
  let bridgeDirectory = configDirectory;
  if (target && target.kind !== "codex") {
    const { subscriptionWire, subscriptionProfile } = await import("./trelio-subscription-target.mjs");
    subscriptionWire(target, runtimeSessionId);
    if (active || target.threadId !== threadId) throw invalidBinding();
    const profile = subscriptionProfile(target.kind);
    if (profile) bridgeDirectory = path.win32.join(configDirectory, "native-clients", profile);
  } else {
    const sessionKey = bindingKey(origin, threadId, runtimeSessionId);
    if (!sessionKey || (active && active.key !== sessionKey)) throw invalidBinding();
    bridgeDirectory = active?.bridgeDirectory ?? configDirectory;
  }
  if (!validSubscriptionStore(bridgeDirectory, configDirectory)) throw invalidBinding();
  const key = subscriptionKey(origin, bridgeDirectory, configDirectory);
  try {
    await writePrivateJsonFile(subscriptionFile(key, homeDirectory),
      { schemaVersion: 1, origin, bridgeDirectory, configDirectory });
  } catch { throw invalidBinding(); }
  return key;
};

// The scheduler obtains candidates from the private journal index. Only its
// authenticated row selects a catalogue after decryption with this pairing.
// Old rows have only a hook index key. Its expiry still applies to every
// ordinary invocation, but the directory alone can locate the device's
// current DPAPI entry. Never set activeBinding or inherit a chat from it.
export const loadSubscriptionBridge = async ({ origin, key }, dependencies) => {
  if ((dependencies.platform ?? process.platform) !== "win32") return null;
  if (typeof key !== "string") throw invalidBinding();
  let bridgeDirectory, configDirectory;
  if (bindingKeyPattern.test(key)) {
    const record = await readBindingRecord(key, dependencies);
    if (!record) return null;
    if (record.origin !== origin) throw invalidBinding();
    bridgeDirectory = record.bridgeDirectory;
  } else {
    if (!/^subscription-v1-[0-9a-f]{64}$/u.test(key)) throw invalidBinding();
    let record;
    try {
      record = await dependencies.readPrivateJsonFile(subscriptionFile(key, dependencies.homeDirectory),
        { maximumBytes: 16 * 1024, fatalUtf8: true });
    } catch { throw invalidBinding(); }
    if (!Object.keys(record ?? {}).length) return null;
    if (record.schemaVersion !== 1 || record.origin !== origin
      || !validSubscriptionStore(record.bridgeDirectory, record.configDirectory)
      || subscriptionKey(origin, record.bridgeDirectory, record.configDirectory) !== key) throw invalidBinding();
    ({ bridgeDirectory, configDirectory } = record);
  }
  const token = await readBridgeCredential(origin, bridgeDirectory, dependencies);
  return { token, bridgeDirectory, configDirectory };
};
