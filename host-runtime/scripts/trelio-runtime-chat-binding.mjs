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

/** The foreground host selects a target from native call evidence. The
 * provider only sees the minimal wire identity, never the project directory,
 * process, endpoint or executable. Old Codex grants retain their exact shape.
 */
const watchUuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu;
const openCodeSession = /^ses_[A-Za-z0-9]{1,87}$/u;
const families = new Map([
  ["codex", watchUuid], ["claude-code", watchUuid], ["deepseek-harness", /^session-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u],
  ["opencode-desktop", openCodeSession], ["multitool", openCodeSession], ["antigravity", watchUuid],
]);

// These clients are admitted by their bound OAuth registration. Never
// manufacture a runtime session on their behalf or accept a model's UUID.
export const oauthWatch = kind => ["opencode-desktop", "multitool", "antigravity"].includes(kind);
export const subscriptionProfile = kind => oauthWatch(kind) ? kind : null;
export const validWatchTarget = target => typeof target?.threadId === "string"
  && families.get(target.kind)?.test(target.threadId) === true;

export function subscriptionWire(target, runtimeSessionId) {
  if (!validWatchTarget(target) || (oauthWatch(target.kind)
    ? runtimeSessionId != null : !watchUuid.test(runtimeSessionId ?? ""))) {
    throw Object.assign(new Error("SUBSCRIPTION_ADMISSION_REQUIRED"), { code: "SUBSCRIPTION_ADMISSION_REQUIRED" });
  }
  return { ...(target.kind !== "codex" && { clientFamily: target.kind }), threadId: target.threadId };
}

// Also embedded by value in the native project extension. Only observe a
// conversation for the watch/guide routes. Do not start a new SDK lookup
// for ordinary messages or a provider whose free-text argument is "watch".
export function watchSkillCall(input) {
  const args = input?.parameters?.arguments;
  if (input?.operation !== "skill_run" || !Array.isArray(args)
    || !["email-imap-smtp", "telegram-mtproto", "whatsapp-web"].includes(input.parameters.skillId)) return false;
  const command = args[args[0] === "--local-account" ? 2 : args[0] === "--local-guest" ? 1 : 0];
  return command === "watch" || command === "guides";
}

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

/**
 * A signed extension owns its native SDK, but the scheduler owns admission
 * and the durable send fence. Meet on a private local stream, without ever
 * exposing a tool that accepts a prompt, destination, executable or endpoint.
 * This function is also embedded by value in the standalone MultiTool module:
 * all its dependencies must be built-ins, with no imports from a user project.
 */
export async function subscriptionHost({ kind, origin, scope = "", directory, prepare, reconcile, keepAlive = false }, call) {
  const [fs, path, net, crypto] = await Promise.all([
    import("node:fs/promises"), import("node:path"), import("node:net"), import("node:crypto"),
  ]);
  const unavailable = () => new Error("SUBSCRIPTION_HOST_UNAVAILABLE");
  const windows = process.platform === "win32";
  // The signed loader has already hardened this exact directory, including
  // its inheritable Windows ACL. Neither the project nor the model chooses it.
  // Keep the marker separate even for two projects using the same extension.
  const stat = await fs.lstat(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink() || (windows
    ? await fs.realpath(directory) !== directory
    : stat.uid !== process.getuid() || (stat.mode & 0o777) !== 0o700)) throw unavailable();
  const digest = value => crypto.createHash("sha256").update(value).digest("hex");
  const route = digest(JSON.stringify(["fippo/subscription-ipc/v1", origin, kind, scope]));
  const record = path.join(directory, "watch-" + route + ".json");
  // Only a short-lived rendezvous capability is stored beside the existing
  // private receipts. No model input, thread, event, account or OAuth secret.
  // Replacing a crashed instance rotates BOTH its address and its key.
  const key = call ? await call.readKey(record) : crypto.randomBytes(32);
  if (key.length !== 32) throw unavailable();
  const name = "fippo-watch-" + digest(key).slice(0, 44);
  const address = windows ? "\\\\.\\pipe\\" + name : "/tmp/" + name + ".sock";

  // On Windows the named-pipe namespace is shared. A PID, a successful
  // connect, or even a previously authenticated packet cannot identify a
  // live peer. Each side supplies a fresh challenge, and every encrypted
  // record is bound to that conversation, the route and its single phase.
  // No application payload crosses the stream until the host has checked
  // the exact native session and answered the scheduler's challenge.
  function channel(socket) {
    socket.on("error", () => socket.destroy());
    socket.setTimeout(120_000, () => socket.destroy());
    const chunks = socket[Symbol.asyncIterator]();
    let bytes = Buffer.alloc(0);
    let context = route;
    const bind = nonce => {
      if (typeof nonce !== "string" || !/^[0-9a-f-]{36}$/u.test(nonce)) throw unavailable();
      context += "/" + nonce;
    };
    const send = (phase, value) => {
      const nonce = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv("aes-256-gcm", key, nonce);
      cipher.setAAD(Buffer.from(context + "/" + phase));
      const body = Buffer.concat([nonce, cipher.update(JSON.stringify(value)), cipher.final(), cipher.getAuthTag()]);
      const size = Buffer.alloc(4);
      size.writeUInt32BE(body.length);
      socket.write(Buffer.concat([size, body]));
    };
    const read = async phase => {
      const fill = async n => {
        while (bytes.length < n) {
          const next = await chunks.next();
          if (next.done) throw unavailable();
          bytes = Buffer.concat([bytes, next.value]);
        }
      };
      await fill(4);
      const size = bytes.readUInt32BE();
      // Covers the bounded page of opaque references, never a transcript.
      if (size <= 28 || size > 512 * 1024) throw unavailable();
      await fill(4 + size);
      const body = bytes.subarray(4, 4 + size);
      bytes = bytes.subarray(4 + size);
      const cipher = crypto.createDecipheriv("aes-256-gcm", key, body.subarray(0, 12));
      cipher.setAAD(Buffer.from(context + "/" + phase));
      cipher.setAuthTag(body.subarray(-16));
      return JSON.parse(Buffer.concat([cipher.update(body.subarray(12, -16)), cipher.final()]).toString());
    };
    return { bind, send, read };
  }

  if (call) {
    const { target, event, operation, beforeSend } = call;
    if (target.kind !== kind) throw unavailable();
    const socket = net.connect(address);
    try {
      const { send, read, bind } = channel(socket);
      bind(await read("hello"));
      const challenge = crypto.randomUUID();
      send("identify", { target, id: event.id, operation, challenge });
      bind(challenge);
      if (await read("ready") !== true || socket.destroyed) throw unavailable();
      // Cancellation or a stale row must win before the ONLY payload send.
      // If the response disappears after this commit, the next tick can
      // only read the native inbox/history, never reissue the command.
      if (operation === "enqueue") await beforeSend();
      send("event", event);
      return await read("receipt");
    } finally {
      socket.destroy();
      key.fill(0);
    }
  }

  const connections = new Set();
  let closed = false;
  const serve = async socket => {
    const { send, read, bind } = channel(socket);
    const challenge = crypto.randomUUID();
    send("hello", challenge);
    bind(challenge);
    const { target, id, operation, challenge: peer } = await read("identify");
    bind(peer);
    if (target?.kind !== kind || !["enqueue", "reconcile"].includes(operation)) throw unavailable();
    const lease = await prepare(target, id, operation);
    try {
      if (!lease || closed || (operation === "enqueue" && typeof lease.send !== "function")) throw unavailable();
      send("ready", true);
      const event = await read("event");
      if (closed || event?.id !== id || typeof event.text !== "string") throw unavailable();
      const result = operation === "enqueue" ? await lease.send(event)
        : await (lease.reconcile ?? reconcile)(target, event);
      send("receipt", result);
      socket.end();
    } finally { await lease?.dispose?.(); }
  };
  const server = net.createServer(socket => {
    connections.add(socket);
    socket.once("close", () => connections.delete(socket));
    void serve(socket).catch(() => socket.destroy());
  });
  const dispose = async () => {
    if (closed) return;
    closed = true;
    server.close();
    for (const socket of connections) socket.destroy();
    // A newly loaded extension may already own this project's address.
    const owner = await fs.readFile(record, "utf8").catch(() => null);
    if (owner === JSON.stringify({ capability: key.toString("hex") })) await fs.unlink(record).catch(() => {});
    key.fill(0);
  };
  const pending = record + "." + crypto.randomUUID();
  try {
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(address, resolve);
    });
    // A native sidecar exists solely for this socket. Embedded extensions
    // instead follow the lifecycle of their parent application.
    if (!keepAlive) server.unref();
    if (!windows) await fs.chmod(address, 0o600);
    await fs.writeFile(pending, JSON.stringify({ capability: key.toString("hex") }), { flag: "wx", mode: 0o600 });
    await fs.rename(pending, record);
    return dispose;
  } catch {
    await fs.unlink(pending).catch(() => {});
    await dispose();
    throw unavailable();
  }
}

export function subscriptionIpcDelivery(options) {
  const call = async (operation, target, event, beforeSend) => {
    try {
      return await subscriptionHost(options, { operation, target, event, beforeSend, async readKey(record) {
        // The scheduler uses the normal private-file reader, including the
        // Windows ACL worker. No path read from the marker is ever opened.
        const { readPrivateJsonFile } = await import("./trelio-workspace.mjs");
        const { capability } = await readPrivateJsonFile(record, { maximumBytes: 256 });
        if (typeof capability !== "string" || !/^[a-f0-9]{64}$/u.test(capability)) throw new Error();
        return Buffer.from(capability, "hex");
      } });
    } catch { throw new Error("SUBSCRIPTION_HOST_UNAVAILABLE"); }
  };
  const reconcile = (target, event) => call("reconcile", target, event);
  return {
    enqueue: (target, event, beforeSend) => call("enqueue", target, event, beforeSend),
    reconcile,
    async wake(target, events) {
      // Only the scheduler's queued phase supplies a queuedId. A native
      // client may resume its *existing* queue if it has positive evidence.
      // A missing/uncertain receipt never authorizes another enqueue.
      const consumed = [];
      for (const event of events) {
        const result = await reconcile(target, event);
        if (result?.status === "consumed") consumed.push(event.id);
      }
      return { consumed };
    },
  };
}
