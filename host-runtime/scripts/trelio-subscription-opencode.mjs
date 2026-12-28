/**
 * Local delivery for the two OpenCode-family desktops. OpenCode v2 owns
 * an authenticated service. MultiTool owns an SDK in its project extension.
 * Neither accepts a URL, executable, working directory or session chosen
 * by a tool argument. Only the verified MCP call supplies the target.
 */
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { subscriptionIpcDelivery } from "./trelio-runtime-chat-binding.mjs";

const sessionPattern = /^ses_[A-Za-z0-9]{1,87}$/u;
const unavailable = () => { throw new Error("TRELIO_SUBSCRIPTION_TARGET_UNAVAILABLE"); };
const directoryPath = value => typeof value === "string" && !/[\u0000-\u001f\u007f]/u.test(value)
  && (process.platform === "win32" ? /^[A-Za-z]:[\\/].+/u : /^\/.+/u).test(value);

// The v2 service registration and /api/info handshake follow
// @opencode/client Service.discover. Service.ensure could replace a server
// and its terminals. Do not launch anything or read CLI conversation files.
// Use literal loopback and a fresh, direct request (no proxy or redirects).
// Registration passwords and native responses never leave this closure.
async function discover(base) {
  try {
    if (!path.isAbsolute(base)) unavailable();
    const file = path.join(base, "opencode", "service.json");
    const stat = await fs.lstat(file);
    if (!stat.isFile() || (process.platform !== "win32" &&
      (stat.uid !== process.getuid() || (stat.mode & 0o077) !== 0))) unavailable();
    const { pid, version, url, password } = JSON.parse(await fs.readFile(file, "utf8"));
    if (!Number.isSafeInteger(pid) || pid < 1 || typeof version !== "string" || !version.startsWith("2.")
      || typeof password !== "string" || !password || typeof url !== "string") unavailable();
    const address = new URL(url);
    if (address.protocol !== "http:" || !["127.0.0.1", "[::1]"].includes(address.hostname)
      || !address.port || address.username || address.password || address.pathname !== "/"
      || address.search || address.hash) unavailable();

    const authorization = "Basic " + Buffer.from("opencode:" + password).toString("base64");
    const request = async (route, payload, missing = false) => {
      try {
        const body = payload ? Buffer.from(JSON.stringify(payload)) : null;
        return await new Promise((resolve, reject) => {
          const req = http.request(new URL(route, address), {
            agent: false, signal: AbortSignal.timeout(120_000), method: body ? "POST" : "GET",
            headers: { authorization, ...(body && { "content-type": "application/json", "content-length": body.length }) },
          }, response => {
            response.on("error", reject);
            if (response.statusCode !== 200) {
              response.destroy();
              if (missing && response.statusCode === 404) resolve(null);
              else reject();
              return;
            }
            // /inbox can contain unrelated pending prompts. Bound this
            // transient read, do not persist a single byte of the response.
            const chunks = [];
            let size = 0;
            response.on("data", chunk => {
              if ((size += chunk.length) > 2 * 1024 * 1024) {
                response.destroy();
                reject();
              } else chunks.push(chunk);
            });
            response.once("end", () => {
              try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8"))); }
              catch { reject(); }
            });
          });
          req.once("error", reject);
          req.end(body);
        });
      } catch { unavailable(); }
    };
    const info = await request("/api/info");
    if (info?.pid !== pid || info.version !== version) unavailable();
    return request;
  } catch { unavailable(); }
}

async function observedTarget(request, sessionId) {
  if (typeof sessionId !== "string" || !sessionPattern.test(sessionId)) unavailable();
  const { data } = await request("/api/session/" + sessionId);
  if (data?.id !== sessionId || data.parentID || data.time?.archived != null
    || !Number.isSafeInteger(data.time?.created) || !directoryPath(data.location?.directory)
    || typeof data.projectID !== "string" || !data.projectID) unavailable();
  return { kind: "opencode-desktop", threadId: sessionId, directory: data.location.directory,
    projectId: data.projectID, createdAt: data.time.created };
}

// Invoked once per native MCP call. Even a same-ID re-import or a project
// move needs a new binding. Never select the newest / first active session.
export async function openCodeSubscriptionTarget({ sessionId }) {
  if (typeof sessionId !== "string" || !sessionPattern.test(sessionId)) unavailable();
  // The timer runs outside the desktop environment. Keep the observed
  // profile root in the sealed target, never its endpoint or password.
  const stateDirectory = process.env.XDG_STATE_HOME || path.join(os.homedir(), ".local", "state");
  return { ...await observedTarget(await discover(stateDirectory), sessionId), stateDirectory };
}

async function openSession(target) {
  if (target.kind !== "opencode-desktop") unavailable();
  const request = await discover(target.stateDirectory);
  const observed = await observedTarget(request, target.threadId);
  if (observed.directory !== target.directory || observed.projectId !== target.projectId
    || observed.createdAt !== target.createdAt) unavailable();
  return (suffix, body, missing) => request("/api/session/" + observed.threadId + suffix, body, missing);
}

// This ID survives a lost POST response. It is a lookup key, not permission
// to POST again. A matching assistant quote is never delivery evidence.
function messageId(event) {
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/u.test(event.id)) unavailable();
  return "msg_" + event.id.replaceAll("-", "");
}

function matchesInbox(data, target, event) {
  return data?.type === "user" && data.id === messageId(event) && data.sessionID === target.threadId
    && data.delivery === "queue" && data.payload?.text === event.text;
}

async function observeOpenCode(session, target, event) {
  const id = messageId(event);
  const message = (await session("/message/" + id, undefined, true))?.data;
  if (message?.type === "user" && message.id === id && message.text === event.text) return { status: "consumed" };
  const { data } = await session("/inbox");
  return Array.isArray(data) && data.some(item => matchesInbox(item, target, event))
    ? { status: "queued", queuedId: id } : { status: "unknown" };
}

export const openCodeSubscriptionDelivery = {
  async enqueue(target, event, beforeSend) {
    const session = await openSession(target);
    const id = messageId(event);
    // An existing queued item could be a user's paused draft. Resuming
    // the session would submit that too. Leave our event pending instead.
    const { data } = await session("/inbox");
    if (!Array.isArray(data) || data.length !== 0) unavailable();
    await beforeSend();
    const receipt = await session("/prompt", { id, text: event.text, delivery: "queue", resume: true });
    if (!matchesInbox(receipt.data, target, event)) unavailable();
    return id;
  },
  async reconcile(target, event) {
    return observeOpenCode(await openSession(target), target, event);
  },
  async wake(target, events) {
    // prompt(resume=true) is already the single native wake. Keep the
    // receipt until the exact user message appears in the original session.
    const session = await openSession(target);
    const consumed = [];
    for (const event of events) {
      if (event.queuedId === messageId(event) && (await observeOpenCode(session, target, event)).status === "consumed") {
        consumed.push(event.id);
      }
    }
    return { consumed };
  },
};

// MultiTool exposes its SDK to a signed project extension, not to the
// scheduler. The scope selects a rendezvous in the user's private directory.
// Moving a project or rebinding it to another company must not silently
// redirect subscriptions belonging to the previous project.
export function multiToolWatchScope(folder, scope) {
  return createHash("sha256").update(JSON.stringify([
    "multitool", folder, scope.companySlug, scope.projectSlug ?? null,
  ])).digest("hex");
}

export function multiToolSubscriptionTarget({ sessionId, directory, scope }) {
  if (typeof sessionId !== "string" || !sessionPattern.test(sessionId)
    || !directoryPath(directory) || !scope?.companySlug) unavailable();
  return { kind: "multitool", threadId: sessionId, directory, scopeHash: multiToolWatchScope(directory, scope) };
}

export function multiToolSubscriptionDelivery({ directory, origin }) {
  function adapter(target) {
    if (target.kind !== "multitool" || !sessionPattern.test(target.threadId)
      || !/^[a-f0-9]{64}$/u.test(target.scopeHash)) unavailable();
    return subscriptionIpcDelivery({ kind: "multitool", directory, origin, scope: target.scopeHash });
  }
  return {
    enqueue: (target, event, beforeSend) => adapter(target).enqueue(target, event, beforeSend),
    reconcile: (target, event) => adapter(target).reconcile(target, event),
    wake: (target, events) => adapter(target).wake(target, events),
  };
}

// Embedded by value in the signed module, including the IPC host. The SDK
// and its project never cross the boundary. The host checks the same root
// session before the scheduler commits its attempt and the payload is sent.
export function startMultiToolWatchHost({ client, scope, folder, directory, origin, subscriptionHost }) {
  const scopeHash = multiToolWatchScope(folder, scope);
  const verify = async target => {
    if (target.kind !== "multitool" || target.directory !== folder || target.scopeHash !== scopeHash
      || !/^ses_[A-Za-z0-9]{1,87}$/u.test(target.threadId)) unavailable();
    const { data, error } = await client.session.get({ path: { id: target.threadId } });
    if (error || data?.id !== target.threadId || data.parentID || data.time?.archived != null
      || typeof data.directory !== "string" || await fs.realpath(data.directory) !== folder) unavailable();
  };

  return subscriptionHost({
    kind: "multitool", origin, scope: scopeHash, directory,
    async prepare(target, id, operation) {
      const messageID = messageId({ id });
      await verify(target);
      if (operation === "reconcile") return {};
      // MultiTool has no v2 queue-delivery flag. Never steer an active
      // response; wait for its SDK to report the exact chat idle instead.
      const { data: states, error } = await client.session.status();
      if (error || !states || typeof states !== "object" || Array.isArray(states)
        || (Object.hasOwn(states, target.threadId) && states[target.threadId]?.type !== "idle")) unavailable();
      return {
        async send(event) {
          const reply = await client.session.promptAsync({
            path: { id: target.threadId }, body: { messageID, parts: [{ type: "text", text: event.text }] },
          });
          // A successful 204 says the request was accepted. Only a
          // subsequent read of this user item proves actual consumption.
          if (reply.error || reply.response?.status !== 204) unavailable();
          return messageID;
        },
      };
    },
    async reconcile(target, event) {
      const messageID = messageId(event);
      if (event.queuedId && event.queuedId !== messageID) return { status: "unknown" };
      const { data, error } = await client.session.message({ path: { id: target.threadId, messageID } });
      if (!error && data?.info?.role === "user" && data.info.id === messageID
        && data.info.sessionID === target.threadId && data.parts?.some(part => part.type === "text"
          && !part.synthetic && !part.ignored && part.text === event.text)) return { status: "consumed" };
      return { status: "unknown" };
    },
  });
}

export function embeddedMultiToolWatchSource() {
  return ["const unavailable = " + unavailable.toString() + ";",
    messageId, multiToolWatchScope, startMultiToolWatchHost].join("\n");
}
