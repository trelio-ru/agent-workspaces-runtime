import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { acquireOfficeChat, createOfficeDispatcher, pollOfficeChat,
  releaseOfficeChat } from "../host-runtime/scripts/trelio-office-chat.mjs";
import { withOfficeCodex } from "../host-runtime/scripts/trelio-office-chat-codex.mjs";
import { codexLaunchFolderId } from "../host-runtime/scripts/trelio-codex-conversation.mjs";
import { handleLocalMcpMessage, loadLocalMcpCatalogPermissions } from "../host-runtime/scripts/trelio-remote-mcp.mjs";
import { withMcpConnection } from "../host-runtime/scripts/trelio-runtime-chat-binding.mjs";

const origin = "https://example.test";
const token = "twb_testing";
const folder = { state: "bound", folderPath: "/local/office", company: { slug: "studio" } };
const folderId = codexLaunchFolderId(token, origin, folder);
const threadId = randomUUID();
const actionId = randomUUID();
const text = "Тест из браузера 🚲";
const current = { id: threadId, name: "Отчёт", cwd: folder.folderPath, source: "vscode",
  originator: "Codex Desktop", ephemeral: false, updatedAt: 100 };
const list = { op: "list", folderId };
const read = { op: "read", threadId, folderId };
const send = { op: "send", threadId, folderId, actionId, text };
const envelope = command => ({ id: randomUUID(), companySlug: folder.company.slug, expiresAt: Date.now() + 20_000,
  folders: [{ id: folderId, path: folder.folderPath }], command });
const temporary = async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "fippo-office-test-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
};

function fixture(directory, overrides = {}) {
  const methods = [];
  const queue = [];
  const turns = [];
  const threads = [current];
  const withCodex = (_signal, operation) => operation(async (method, params) => {
    methods.push({ method, params });
    if (method === "thread/list") return { data: threads };
    if (method === "thread/queue/list") return { data: queue };
    if (method === "thread/turns/list") return { data: turns };
    if (method === "thread/queue/add") {
      const queuedSubmission = { ...params, id: randomUUID() };
      queue.push(queuedSubmission);
      return overrides.receipt?.(queuedSubmission) ?? { queuedSubmission };
    }
    throw new Error("Unsupported method");
  });
  const create = () => createOfficeDispatcher({ origin, token, directory, withCodex, inspect: async () => folder, ...overrides });
  const dispatch = create();
  return { queue, turns, threads, methods, create,
    run: (command, changes) => dispatch({ ...envelope(command), ...changes }, new AbortController().signal) };
}

test("office: native unified catalog opt-in is not exposed to tools, Claude, generic or legacy clients", async () => {
  const observations = [];
  for (const officeChat of [undefined, false, "true", true]) {
    const permissions = await loadLocalMcpCatalogPermissions(origin, {
      readToken: async () => token, requestCatalog: async () => ({
        json: async () => ({ schemaVersion: 1, companySkillManagement: false, officeChat }),
      }), updateOfficeChat: value => observations.push(value),
    });
    assert.deepEqual(permissions, { companySkillManagement: false });
  }
  assert.deepEqual(observations, [null, null, null, { origin, token }]);
  const modes = [];
  for (const [codexMcpUnified, platform, name] of [
    [false, "darwin", "codex-mcp-client"], [true, "darwin", "Claude"],
    [true, "win32", "codex-mcp-client"], [true, "darwin", "codex-mcp-client"],
  ]) {
    await handleLocalMcpMessage({ id: 1, jsonrpc: "2.0", method: "tools/list" }, {
      origin, codexMcpUnified, platform, clientInfo: { name },
      loadCatalogPermissions: async (_origin, { updateOfficeChat }) => {
        modes.push(typeof updateOfficeChat); return { companySkillManagement: false };
      },
    });
  }
  assert.deepEqual(modes, ["undefined", "undefined", "undefined", "function"]);
});

test("office: current-account Desktop threads only, explicit company, folder, thread and archive checks before read/add", async t => {
  const f = fixture(await temporary(t));
  for (const change of [{ parentThreadId: randomUUID() }, { attachedToThreadId: randomUUID() },
    { ephemeral: true }, { originator: "other" }, { source: "cli" }, { cwd: "/local/office/subdir" }, { archived: true }]) {
    f.threads.push({ ...current, id: randomUUID(), ...change });
  }
  const result = await f.run(list);
  assert.deepEqual(result.threads, [{ id: threadId, title: current.name, folderId, updatedAt: 100000, status: "idle" }]);
  assert.deepEqual(f.methods[0].params, { cwd: folder.folderPath, currentAccountOnly: true, archived: false,
    sourceKinds: ["vscode"], sortKey: "updated_at", sortDirection: "desc", limit: 100 });
  for (const thread of f.threads.slice(1)) {
    assert.equal((await f.run({ ...send, threadId: thread.id })).code, "NOT_FOUND");
    assert.deepEqual(f.methods.at(-1).params.includedThreadIds, [thread.id]);
  }
  assert.equal((await f.run(read, { companySlug: "other" })).code, "NOT_FOUND");
  assert.equal((await f.run(read, { folders: [] })).code, "NOT_FOUND");
  assert.equal((await f.run(read, { folders: [{ id: folderId, path: "/other" }] })).code, "NOT_FOUND");
  assert.equal((await f.run(send, { expiresAt: 1 })).code, "STALE");
  for (const invalid of [{ ...send, text: "x".repeat(16385) }, { ...send, threadId: undefined }, { ...read, op: "stop" }]) {
    assert.equal((await f.run(invalid)).code, "INVALID");
  }
  assert.ok(f.methods.every(item => item.method === "thread/list"));
});

test("office: project only text from newest turns, hide process details and reconcile queue transitions", async t => {
  const f = fixture(await temporary(t));
  f.turns.push({ status: "inProgress", startedAt: 13, items: [
    { type: "userMessage", clientId: actionId, content: [{ type: "text", text }, { type: "localImage", path: "PRIVATE" }] },
  ] }, { status: "completed", startedAt: 2, completedAt: 3, items: [
    { type: "userMessage", content: [{ type: "text", text: "Привет" }] },
    { type: "commandExecution", text: "PRIVATE" }, { type: "reasoning", text: "PRIVATE" },
    { type: "agentMessage", text: "Здравствуйте", startedAtMs: 2700, memoryCitation: "PRIVATE" },
  ] });
  f.queue.push({ clientUserMessageId: actionId, input: [{ type: "text", text }] });
  const result = await f.run(read);
  assert.equal(result.thread.status, "running");
  assert.deepEqual(result.thread.messages, [
    { role: "user", text: "Привет", createdAt: 2000 },
    { role: "assistant", text: "Здравствуйте", createdAt: 2700 },
    { role: "user", text, createdAt: 13000 },
  ]);
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE|local\/office/u);
  f.turns[0].items.push({ type: "agentMessage", text: "🚲".repeat(600000) });
  const large = await f.run(read);
  assert.ok(Buffer.byteLength(JSON.stringify(large)) <= 1024 * 1024 - 512);
  assert.ok(large.thread.messages.at(-1).text.isWellFormed());
});

test("office: confirmed native queue receipt, no resume or turn, durable one-send fence with no text", async t => {
  const directory = await temporary(t);
  const f = fixture(directory);
  const result = await f.run(send);
  assert.equal(result.queued, true);
  assert.equal(result.thread.status, "queued");
  assert.deepEqual(result.thread.messages, [{ role: "user", text, queued: true }]);
  assert.deepEqual(f.methods.at(-1), { method: "thread/queue/add",
    params: { threadId, clientUserMessageId: actionId, input: [{ type: "text", text }] } });
  assert.deepEqual(await f.run(read), { ok: true, thread: result.thread });
  assert.equal((await f.run(list)).threads[0].status, "queued");
  const restarted = f.create();
  assert.equal((await restarted(envelope(send), new AbortController().signal)).queued, true);
  assert.equal((await f.run({ ...send, text: "Подмена" })).code, "STALE");
  assert.equal(f.methods.filter(item => item.method === "thread/queue/add").length, 1);
  assert.ok(f.methods.every(item => ["thread/list", "thread/turns/list", "thread/queue/list", "thread/queue/add"].includes(item.method)));
  const [record] = await readdir(directory);
  const contents = await readFile(path.join(directory, record), "utf8");
  for (const privateValue of [text, actionId, threadId, token, folder.folderPath]) assert.ok(!contents.includes(privateValue));
});

test("office: ambiguous response never replays, exact queue read-back can recover", async t => {
  const f = fixture(await temporary(t), { receipt() { throw new Error("PRIVATE"); } });
  assert.deepEqual(await f.run(send), { ok: false, code: "UNKNOWN" });
  const item = f.queue.pop();
  assert.equal((await f.run(send)).code, "UNKNOWN");
  f.queue.push(item);
  assert.equal((await f.run(send)).queued, true);
  assert.equal(f.methods.filter(entry => entry.method === "thread/queue/add").length, 1);
});

test("office: folder removed during read cannot receive a queued prompt", async t => {
  let count = 0;
  const f = fixture(await temporary(t), { inspect: async () => ++count === 1 ? folder : null });
  assert.deepEqual(await f.run(send), { ok: false, code: "NOT_FOUND" });
  assert.equal(f.queue.length, 0);
});

test("office: long poll routes one result, no credential in RPC data, revoke terminates consumer", async () => {
  const command = envelope(read);
  const expected = { ok: false, code: "NOT_FOUND" };
  const calls = [];
  await pollOfficeChat({ origin, token, signal: AbortSignal.timeout(5000),
    dispatch: async msg => { assert.deepEqual(msg, command); return expected; },
    post: async (host, auth, route, options) => {
      assert.equal(host, origin);
      assert.equal(auth, token);
      calls.push([route, JSON.parse(options.body)]);
      if (calls.length === 4) throw Object.assign(new Error(), { statusCode: 403 });
      return { json: async () => [null, { id: null }, command, { ok: true }][calls.length] };
    },
  });
  const url = "/api/agent-workspaces/bridge/office-chat/";
  assert.deepEqual(calls, [[url + "poll", {}], [url + "poll", {}],
    [url + "result", { id: command.id, result: expected }], [url + "poll", {}]]);
});

test("office: shared poll survives one client EOF but stops on last EOF", async t => {
  const root = await temporary(t);
  let starts = 0;
  const ready = Promise.withResolvers();
  const options = { origin, token, root, run: async ({ signal }) => {
    starts++;
    ready.resolve(signal);
    await new Promise(resolve => signal.addEventListener("abort", resolve, { once: true }));
  } };
  const timeout = AbortSignal.timeout(5000);
  const signal = await withMcpConnection(async () => {
    acquireOfficeChat(options);
    acquireOfficeChat(options);
    const live = await Promise.race([ready.promise,
      new Promise((_, reject) => timeout.addEventListener("abort", () => reject(new Error("missing poll"))))]);
    await withMcpConnection(async () => {
      acquireOfficeChat(options);
      await releaseOfficeChat();
    });
    assert.equal(live.aborted, false);
    return live;
  });
  assert.equal(signal.aborted, true);
  assert.equal(starts, 1);
});

// Реальный дочерний процесс проверяет EOF, разделение id и отсутствие
// аргументов с данными. Он не читает профиль пользователя, сеть или Keychain.
test("office: private stdio, no authentication, early-exit and unsupported old versions fail closed", async () => {
  for (const mode of ["exit", "old", "normal"]) {
    const environment = { HOME: os.homedir(), PATH: "/invalid", OPENAI_API_KEY: "PRIVATE", CODEX_THREAD_ID: threadId };
    let args;
    const execute = () => withOfficeCodex(AbortSignal.timeout(8000), rpc => rpc("thread/list", {}), {
      environment, resolveExecutable: async env => { assert.equal(env.PATH, undefined); return process.execPath; },
      spawnProcess: (exe, cliArgs, options) => {
        args = cliArgs;
        assert.equal(options.env.OPENAI_API_KEY, undefined);
        assert.equal(options.env.CODEX_THREAD_ID, undefined);
        assert.equal(options.shell, false);
        return spawn(exe, ["--input-type=module", "-e", `
          import { createInterface } from "node:readline";
          const send = frame => console.log(JSON.stringify(frame));
          if ("${mode}" === "exit") process.exit(7);
          let refused = false;
          for await (const line of createInterface({input: process.stdin})) {
            const {id, method, error} = JSON.parse(line);
            if (method === "initialize") {
              send({id, method:"item/commandExecution/requestApproval", params:{}});
              send({id, result:{userAgent:"fippo_office_chat/0.${mode === "old" ? "167" : "180"}.0-alpha"}});
            } else if (error?.code === -32601) refused = true;
            else if (method === "thread/list") send({id,result:{refused}});
            else if (method !== "initialized") process.exit(4);
          }
        `], options);
      },
    });
    if (mode === "normal") assert.deepEqual(await execute(), { refused: true });
    else await assert.rejects(execute(), /OFFICE_CODEX_UNAVAILABLE/u);
    assert.deepEqual(args, ["app-server", "--listen", "stdio://", "-c",
      'cli_auth_credentials_store="file"', "-c", 'mcp_oauth_credentials_store="file"']);
  }
});

test("office: reconnect cancels a sleeping poll and the new bridge has exactly one consumer", async t => {
  const root = await temporary(t);
  const opened = new Map();
  const starts = [];
  for (const key of [token, "twb_replaced"]) opened.set(key, Promise.withResolvers());
  const run = options => pollOfficeChat({ ...options, post: async (_origin, key, route, request) => {
    assert.ok(route.endsWith("/poll"));
    starts.push(key);
    opened.get(key).resolve(request.signal);
    await new Promise((_, reject) => request.signal.addEventListener("abort", () => reject(request.signal.reason)));
  } });
  await withMcpConnection(async () => {
    acquireOfficeChat({ root, origin, token, run });
    const first = await opened.get(token).promise;
    acquireOfficeChat({ root, origin, token: "twb_replaced", run });
    const next = await opened.get("twb_replaced").promise;
    assert.equal(first.aborted, true);
    assert.equal(next.aborted, false);
    await releaseOfficeChat();
    assert.equal(next.aborted, true);
  });
  assert.deepEqual(starts, [token, "twb_replaced"]);
});

test("office: titles fit the 512 UTF-16 contract even at surrogate boundaries", async t => {
  const f = fixture(await temporary(t));
  f.threads.splice(0, 1, { ...current, name: "x".repeat(511) + "🚲" });
  const { threads } = await f.run(list);
  assert.equal(threads[0].title.length, 511);
  assert.ok(threads[0].title.isWellFormed());
});
