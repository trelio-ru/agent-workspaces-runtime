/**
 * The global Antigravity App plugin owns two separate processes. Only the
 * native PreToolUse hook sees the current conversation. Only the sidecar has
 * agentapi on its PATH. The shared MCP server never guesses a conversation
 * from a window title, a project folder or a previous call.
 */
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { validWatchTarget, watchSkillCall } from "./trelio-subscription-target.mjs";
import { subscriptionHost, subscriptionIpcDelivery } from "./trelio-subscription-ipc.mjs";

const kind = "antigravity";
const receiptField = "_fippoWatchReceipt";
const noncePattern = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/u;
const canonical = value => Array.isArray(value) ? value.map(canonical)
  : value && typeof value === "object"
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
const digest = value => createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");
const method = name => name === "continue_fippo_workspace_action" ? "continue_trelio_workspace_action" : name;
const record = (directory, nonce) => path.join(directory, "watch-hook-" + nonce + ".json");
const transcript = (home, id) => path.join(home, ".gemini", "antigravity", "brain", id,
  ".system_generated", "logs", "transcript.jsonl");
// Bound the lifetime of abandoned receipts when another hook or the user
// cancels a tool. This is a correlation lifetime, not a timeout on the job.
const lifetime = 5 * 60_000;

function watchInvocation(call) {
  // Lazy MCP uses a wrapper. In eager mode the tool name includes the local
  // server prefix. Never rewrite an identically named tool on a foreign MCP.
  const lazy = call?.name === "call_mcp_tool";
  const match = /^mcp_(?:trelio|fippo)[-_]remote[-_]skills_(.+)$/u.exec(call?.name);
  if (lazy ? !/^(?:trelio|fippo)-remote-skills$/u.test(call.args?.ServerName) : !match) return;
  const name = method(lazy ? call.args.ToolName : match[1]);
  let input = lazy ? call.args.Arguments : call.args;
  const encoded = typeof input === "string";
  if (encoded) input = JSON.parse(input);
  if (!input || typeof input !== "object" || Array.isArray(input) || Object.hasOwn(input, receiptField)) return;
  if (name !== "watch_task_events" && !(name === "continue_trelio_workspace_action" && watchSkillCall(input))) return;
  return { name, input, lazy, encoded };
}

export async function antigravityHook(data, { directory, home = os.homedir(), now = Date.now() }) {
  const target = { kind, threadId: data?.conversationId };
  if (data?.hookEventName !== "PreToolUse" || !validWatchTarget(target)
    || data.rootConversationId !== target.threadId || data.transcriptPath !== transcript(home, target.threadId)) return {};
  const call = watchInvocation(data.toolCall);
  if (!call) return {};
  const { name, input, lazy, encoded } = call;
  for (const file of await fs.readdir(directory)) {
    const base = file.endsWith(".claim") ? file.slice(0, -6) : file;
    if (!base.startsWith("watch-hook-") || !base.endsWith(".json") || !noncePattern.test(base.slice(11, -5))) continue;
    const stale = path.join(directory, file);
    const stat = await fs.lstat(stale).catch(() => null);
    if (!stat || now - stat.mtimeMs <= lifetime) continue;
    if (file !== base && stat.isDirectory()) await fs.rmdir(stale).catch(() => {});
    else if (file === base && stat.isFile()) await fs.unlink(stale).catch(() => {});
  }
  const nonce = randomUUID();
  // No tool arguments or content in the private receipt. Normal permission
  // checks run unchanged and a rejected call leaves no usable subscription.
  await fs.writeFile(record(directory, nonce), JSON.stringify({ target, at: now, hash: digest([name, input]) }),
    { mode: 0o600, flag: "wx" });
  const updated = { ...input, [receiptField]: nonce };
  return { overwrite: lazy ? { Arguments: encoded ? JSON.stringify(updated) : updated } : { [receiptField]: nonce } };
}

export async function consumeAntigravityReceipt({ name, input, directory, now = Date.now() }) {
  const nonce = input?.[receiptField];
  if (input && typeof input === "object") delete input[receiptField];
  if (typeof nonce !== "string" || !noncePattern.test(nonce)) return null;
  const file = record(directory, nonce);
  const claim = file + ".claim";
  let acquired = false;
  try {
    // APFS can report success to both competing unlink calls. Acquire
    // exclusive ownership before reading, as in the MultiTool handoff.
    await fs.mkdir(claim, { mode: 0o700 });
    acquired = true;
    const { readPrivateJsonFile } = await import("./trelio-workspace.mjs");
    const value = await readPrivateJsonFile(file, { maximumBytes: 1024 });
    await fs.unlink(file);
    return value?.target?.kind === kind && validWatchTarget(value.target)
      && Number.isFinite(value.at) && now >= value.at && now - value.at <= lifetime
      && value.hash === digest([method(name), input]) ? value.target : null;
  } catch { return null; }
  finally { if (acquired) await fs.rmdir(claim).catch(() => {}); }
}

const unavailable = () => new Error("SUBSCRIPTION_HOST_UNAVAILABLE");
async function agentApi() {
  // Antigravity injects its CLI into this process. Do not look in the
  // current directory or invoke a shell, even on Windows.
  for (const folder of (process.env.PATH || "").split(path.delimiter)) {
    if (!path.isAbsolute(folder)) continue;
    const file = path.join(folder, process.platform === "win32" ? "agentapi.exe" : "agentapi");
    if (await fs.access(file, fs.constants.X_OK).then(() => true, () => false)) return file;
  }
  throw unavailable();
}

export async function startAntigravityHost({ origin, directory, home = os.homedir(), resolve = agentApi,
  run = promisify(execFile), keepAlive = false }) {
  const file = await resolve();
  const acknowledged = new Set();
  const key = (target, event) => digest([target.threadId, event.id, event.text]);
  return subscriptionHost({ kind, origin, directory, keepAlive,
    async prepare(target, id, operation) {
      if (!validWatchTarget(target) || target.kind !== kind) return;
      if (operation === "reconcile") return {};
      if (!(await fs.lstat(transcript(home, target.threadId)).catch(() => null))?.isFile()) return;
      return { async send(event) {
        // Only the authenticated scheduler can supply the already formatted
        // reference notification. A failed/unknown send is never replayed.
        await run(file, ["send-message", target.threadId, event.text],
          { shell: false, windowsHide: true, timeout: 120_000 });
        const receipt = key(target, event);
        acknowledged.add(receipt);
        return receipt;
      } };
    },
    async reconcile(target, event) {
      const receipt = key(target, event);
      // After a sidecar restart a durable positive CLI receipt is sufficient.
      // A missing receipt cannot be inferred from the absence of errors.
      const accepted = acknowledged.has(receipt) || event.queuedId === receipt;
      if (event.queuedId === receipt) acknowledged.delete(receipt);
      return { status: accepted ? "consumed" : "unknown" };
    },
  });
}

export const antigravityDelivery = ({ origin, directory }) => subscriptionIpcDelivery({ kind, origin, directory });

export async function runAntigravityBridge({ command, directory, origin }) {
  if (command === "antigravity-subscription-hook") {
    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(chunk);
    const data = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    const output = await antigravityHook(data, { directory });
    process.stdout.write(JSON.stringify(output) + "\n");
    return;
  }
  const dispose = await startAntigravityHost({ origin, directory, keepAlive: true });
  for (const signal of ["SIGTERM", "SIGINT"]) process.once(signal, () => { void dispose(); });
}
