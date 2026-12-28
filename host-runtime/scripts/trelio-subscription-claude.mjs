// Claude Code keeps its conversation under the observed project and profile.
// Resume only this UUID. Never select the most recent session, use a project
// executable, switch accounts, fork a conversation or change permissions.
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { validWatchTarget } from "./trelio-runtime-chat-binding.mjs";

export function claudeSubscriptionTarget(evidence, environment = process.env) {
  const config = environment.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude");
  const observed = evidence?.observation;
  if (observed?.clientFamily !== "claude-code" || observed.source !== "claude_mcp"
    || observed.evidenceLevel !== "local_observed" || !path.isAbsolute(config)
    || typeof evidence.cwd !== "string" || !path.isAbsolute(evidence.cwd)) return null;
  const target = { kind: "claude-code", threadId: evidence.sessionId, directory: evidence.cwd, config };
  return validWatchTarget(target) ? target : null;
}

const unavailable = () => { throw new Error("SUBSCRIPTION_TARGET_UNAVAILABLE"); };
async function executable() {
  const local = path.join(os.homedir(), ".local", "bin");
  const files = process.platform === "win32"
    ? [path.join(local, "claude.exe"), path.join(os.homedir(), "AppData/Roaming/npm/node_modules/@anthropic-ai/claude-code/bin/claude.exe")]
    : [path.join(local, "claude"), "/opt/homebrew/bin/claude", "/usr/local/bin/claude", "/usr/bin/claude"];
  for (const file of files) {
    if (await fs.access(file, fs.constants.X_OK).then(() => true, () => false)) return file;
  }
  unavailable();
}

// Streaming avoids retaining private history. The last native turn controls
// whether a new prompt can start. A tool call, a user turn still waiting for
// an answer, or a partial last row must not race a running Claude agent.
async function transcript(target, event) {
  if (target?.kind !== "claude-code" || !validWatchTarget(target)
    || !path.isAbsolute(target.directory) || !path.isAbsolute(target.config)) unavailable();
  const canonical = await fs.realpath(target.directory);
  for (const directory of new Set([target.directory, canonical])) {
    const file = path.join(target.config, "projects", directory.replace(/[^A-Za-z0-9]/gu, "-"), target.threadId + ".jsonl");
    const stat = await fs.lstat(file).catch(() => null);
    if (!stat?.isFile()) continue;
    // Claude's path slug is lossy (/a-b and /a/b can collide). Match the
    // session and the native cwd before accepting a receipt or a final turn.
    let idle = false, queued = false, parent;
    const handle = await fs.open(file);
    try {
      for await (const line of handle.readLines()) {
        if (!line.trim()) continue;
        const row = JSON.parse(line);
        if (row.isSidechain) continue;
        if (row.sessionId !== target.threadId) {
          if (row.type === "user" || row.type === "assistant") idle = false;
          continue;
        }
        if (row.type === "queue-operation") {
          // An enqueue can be durable before the user row. It prevents a
          // second delivery, but cannot prove the model has seen the prompt.
          idle = false;
          if (row.operation === "enqueue" && row.content === event.text) queued = true;
          continue;
        }
        if (!["user", "assistant", "attachment"].includes(row.type)) continue;
        if (row.cwd !== target.directory && row.cwd !== canonical) {
          parent = undefined;
          idle = false;
          continue;
        }
        const content = row.message?.content;
        const uuid = typeof row.uuid === "string" && row.uuid ? row.uuid : undefined;
        if (row.type === "user") {
          idle = false;
          parent = !row.isMeta && row.message?.role === "user" && (content === event.text
            || (Array.isArray(content) && content.some(part => part.type === "text" && part.text === event.text)))
            ? uuid : undefined;
          if (parent) queued = true;
        } else if (row.type === "attachment") {
          // Actual --resume inserts agent_listing_delta, skill_listing and
          // budget reminders in the parent chain. Follow only linked rows,
          // never a nearby assistant response on a different branch.
          if (parent && row.parentUuid === parent) parent = uuid;
        } else {
          const answer = uuid && row.message?.role === "assistant" && !row.isApiErrorMessage;
          if (answer && parent && row.parentUuid === parent) return "consumed";
          idle = Boolean(answer && row.message.stop_reason === "end_turn"
            && !content?.some?.(part => part.type === "tool_use"));
        }
      }
    } finally { await handle.close(); }
    return queued ? "queued" : idle ? "ready" : "busy";
  }
  unavailable();
}

// A parked interactive process retains its own in-memory branch, even after
// writing end_turn. Never run a second writer behind that process. Claude
// deletes its per-PID registration on exit. Stale records from a crash are
// ignored only when the OS confirms the process no longer exists.
async function checkWriters(target) {
  const directory = path.join(target.config, "sessions");
  for (const name of await fs.readdir(directory)) {
    if (!/^[1-9][0-9]*\.json$/u.test(name)) continue;
    let record;
    try { record = JSON.parse(await fs.readFile(path.join(directory, name), "utf8")); }
    catch (error) { if (error.code === "ENOENT") continue; throw error; }
    if (record.sessionId !== target.threadId) continue;
    try { process.kill(Number.parseInt(name, 10), 0); }
    catch (error) { if (error.code === "ESRCH") continue; }
    unavailable();
  }
}

async function resume(file, target, event) {
  // Hold the scheduler's per-target slot until the writer exits. Otherwise
  // two due subscriptions can both start --resume before either registers.
  // Other chats run concurrently. No private model output goes to the host.
  const child = spawn(file, ["-p", "--resume", target.threadId, "--output-format", "json"], {
    shell: false, windowsHide: true, cwd: target.directory, detached: true,
    env: { ...process.env, CLAUDE_CONFIG_DIR: target.config }, stdio: ["pipe", "ignore", "ignore"],
  });
  await new Promise((resolve, reject) => {
    child.once("error", reject);
    child.stdin.once("error", reject);
    child.once("spawn", () => child.stdin.end(event.text));
    child.once("close", code => code === 0 ? resolve() : reject(new Error("SUBSCRIPTION_DELIVERY_UNKNOWN")));
  });
}

export function claudeDelivery({ resolve = executable, run = resume } = {}) {
  const reconcile = async (target, event) => {
    const state = await transcript(target, event);
    return state === "consumed" ? { status: state }
      : state === "queued" ? { status: state, queuedId: event.id } : { status: "unknown" };
  };
  return {
    async enqueue(target, event, beforeSend) {
      const state = await transcript(target, event);
      if (state === "busy") unavailable();
      if (state === "ready") {
        const file = await resolve();
        await checkWriters(target);
        await beforeSend();
        await run(file, target, event);
        // Neither a successful spawn nor exit status alone proves that
        // --resume targeted this session. Reconcile only, never auto-retry.
        if ((await reconcile(target, event)).status === "unknown") unavailable();
      }
      return event.id;
    },
    reconcile,
    async wake(target, events) {
      const consumed = [];
      for (const event of events) {
        if ((await reconcile(target, event)).status === "consumed") consumed.push(event.id);
      }
      return { consumed };
    },
  };
}
export const claudeSubscriptionDelivery = claudeDelivery();
