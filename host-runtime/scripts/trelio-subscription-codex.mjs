/** Private Codex transport for an already authorised communication subscription.
 * The source monitor and the durable one-send fence belong to the caller.
 * Never persist a CLI path, account, thread history or native diagnostics here.
 */
import { spawn } from "node:child_process";
import {
  buildCodexEnvironment, normalizeCodexNavigationThreadId, resolveCodexExecutable,
} from "./trelio-codex-conversation.mjs";

const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu;
class DeliveryError extends Error {
  constructor(reason) {
    super("TRELIO_SUBSCRIPTION_CODEX_" + reason);
    this.code = this.message;
  }
}

// threadId comes exclusively from the current native binding. A shared MCP's
// inherited CODEX_THREAD_ID can belong to a different conversation. Do not
// fall back to it or record any executable supplied with the subscription.
export function codexSubscriptionTarget({ threadId }) {
  const id = normalizeCodexNavigationThreadId(threadId);
  if (!id) throw new DeliveryError("TARGET_UNAVAILABLE");
  return { kind: "codex", threadId: id };
}

const matchesText = (input, text) => Array.isArray(input) && input.length === 1
  && input[0]?.type === "text" && input[0].text === text;
const matchesSubmission = (item, event) => item?.clientUserMessageId === event.id
  && UUID.test(item.id) && matchesText(item.input, event.text);

// Only a complete snapshot can prove absence or justify loading the thread:
// resuming can drain *all* outstanding prompts. A paginated queue can change
// between pages, so never join partial pages into a purported safe snapshot.
function completeQueue(page) {
  return Array.isArray(page?.data) && page.nextCursor == null
    && page.data.every(item => UUID.test(item?.id)) ? page.data : null;
}

/** One short-lived stdio App Server per operation. RPCs are serial. Once a
 * resume actually starts work, retain that writer until the matching terminal
 * notifications. Closing stdin at the (often idle) RPC reply interrupts it.
 */
function nativeSession(child, threadId) {
  let sequence = 0, pending, failure, buffer = "";
  const fail = reason => {
    failure ??= new DeliveryError(reason);
    pending?.reject(failure);
  };
  const closed = new Promise(resolve => child.once("close", () => { fail("CLOSED"); resolve(); }));
  child.on("error", () => fail("UNAVAILABLE"));
  child.stdin.on("error", () => fail("CLOSED"));
  child.stdout.on("error", () => fail("CLOSED"));
  child.stdout.setEncoding("utf8"); // A chunk may split a multibyte callback.
  const send = frame => child.stdin.write(JSON.stringify(frame) + "\n");
  child.stdout.on("data", chunk => {
    if (failure) return;
    buffer += chunk;
    // Bound individual frames, not the output accumulated during a long turn.
    let index;
    while ((index = buffer.indexOf("\n")) !== -1) {
      if (index > 2 * 1024 * 1024) return fail("FRAME_LIMIT");
      let frame;
      try { frame = JSON.parse(buffer.slice(0, index)); }
      catch { return fail("INVALID_FRAME"); }
      buffer = buffer.slice(index + 1);
      if (frame?.method) {
        // Inbound requests have their own id namespace. This connection
        // provides no Desktop tools and must never approve a new action.
        if (frame.id != null) send({ id: frame.id, error: { code: -32601, message: "Unsupported client request" } });
        else pending?.notify?.(frame);
      } else if (pending && frame?.id === pending.id) {
        if (frame.error) pending.reject(new DeliveryError("REFUSED"));
        else pending.resolve(frame.result);
      }
    }
    if (buffer.length > 2 * 1024 * 1024) fail("FRAME_LIMIT");
  });

  const request = async (method, params, { timeout = 30_000, notify } = {}) => {
    if (failure) throw failure;
    const id = ++sequence;
    const timer = setTimeout(() => fail("TIMEOUT"), timeout);
    try {
      return await new Promise((resolve, reject) => {
        pending = { id, resolve, reject, notify };
        send({ id, method, params });
      });
    } finally {
      clearTimeout(timer);
      pending = undefined;
    }
  };

  // The writer lock is arbitrated by Codex. No takeover, turn/start, second
  // queue/add or manual queue/start, even after an ambiguous resume outcome.
  const resume = async count => {
    if (failure) throw failure;
    const id = ++sequence;
    let timer;
    try {
      await new Promise((resolve, reject) => {
        let active;
        const awaitStart = () => { timer = setTimeout(() => fail("NO_START"), 30_000); };
        pending = {
          id, reject,
          resolve: result => {
            if (result?.thread?.id !== threadId) reject(new DeliveryError("THREAD_MISMATCH"));
          },
          notify({ method, params }) {
            if (params?.threadId !== threadId || !params.turn?.id) return;
            if (method === "turn/started") {
              // A start can precede the RPC reply, which can also be lost.
              // Bound only the wait for a start, never an actual model turn.
              clearTimeout(timer);
              active = params.turn.id;
            } else if (method === "turn/completed" && active === params.turn.id) {
              active = undefined;
              if (--count === 0) resolve();
              else awaitStart();
            }
          },
        };
        awaitStart();
        send({ id, method: "thread/resume", params: { threadId, excludeTurns: true } });
      });
    } finally {
      clearTimeout(timer);
      pending = undefined;
    }
  };

  return {
    request, resume,
    initialize: async () => {
      await request("initialize", {
        clientInfo: { name: "trelio_subscriptions", version: "1" },
        capabilities: { experimentalApi: true },
      });
      send({ method: "initialized", params: {} });
    },
    async close() {
      child.stdin.end();
      // Bound teardown independently. A late exit must not invalidate an
      // already matched add receipt and cause a duplicate submission.
      const timer = setTimeout(() => child.kill("SIGKILL"), 30_000);
      await closed;
      clearTimeout(timer);
    },
  };
}

// The factory allows subprocess fixtures to supply the transport without a
// model-facing executable switch. Production always uses the signed host
// resolver. Omitting PATH restricts discovery to the fixed macOS bundles,
// verified Windows Store relocation and validated standalone installation. The
// subprocess itself needs the real profile and normal Windows MCP launcher.
export function createCodexSubscriptionDelivery({
  environment = process.env, resolveExecutable = resolveCodexExecutable, spawnProcess = spawn,
} = {}) {
  const withServer = async (target, run) => {
    const threadId = normalizeCodexNavigationThreadId(target?.threadId);
    if (target?.kind !== "codex" || !threadId) throw new DeliveryError("TARGET_UNAVAILABLE");
    let server;
    try {
      const executable = await resolveExecutable({ LOCALAPPDATA: environment.LOCALAPPDATA,
        USERPROFILE: environment.USERPROFILE, CODEX_HOME: environment.CODEX_HOME });
      if (!executable) throw new DeliveryError("UNAVAILABLE");
      const env = buildCodexEnvironment(environment);
      const child = spawnProcess(executable, ["app-server", "--listen", "stdio://"], {
        shell: false, windowsHide: true, env, stdio: ["pipe", "pipe", "ignore"],
        cwd: process.platform === "win32" ? env.USERPROFILE : env.HOME,
      });
      server = nativeSession(child, threadId);
      await server.initialize();
      const queue = () => server.request("thread/queue/list", { threadId, limit: 50 });
      return await run({ threadId, queue, request: server.request, resume: server.resume });
    } catch (error) {
      // Never forward provider prose, process errors, local paths or inputs.
      throw error instanceof DeliveryError ? error : new DeliveryError("UNAVAILABLE");
    } finally { await server?.close(); }
  };
  return {
    async enqueue(target, event, beforeAdd) {
      if (!UUID.test(event.id) || typeof event.text !== "string") throw new DeliveryError("INVALID_EVENT");
      return withServer(target, async ({ threadId, request }) => {
        const params = { threadId, clientUserMessageId: event.id, input: [{ type: "text", text: event.text }] };
        // Slow startup precedes the durable send fence. From this instant
        // onward the only possible recovery is a positive native read-back.
        await beforeAdd();
        const result = await request("thread/queue/add", params, { timeout: 120_000 });
        if (!matchesSubmission(result?.queuedSubmission, event)) throw new DeliveryError("RECEIPT_MISMATCH");
        return result.queuedSubmission.id;
      });
    },
    async reconcile(target, event) {
      return withServer(target, async ({ threadId, queue, request }) => {
        const page = await queue();
        const receipt = page?.data?.find(item => matchesSubmission(item, event));
        if (receipt) return { status: "queued", queuedId: receipt.id };
        // Only a native user item can prove consumption. Quoted markers in
        // tools or assistant replies and an empty queue prove nothing.
        const history = await request("thread/turns/list", { threadId, limit: 10, itemsView: "summary" });
        const consumed = history?.data?.some(turn => turn.items?.some(item => item.type === "userMessage"
          && item.clientId === event.id && matchesText(item.content, event.text)));
        return { status: consumed ? "consumed" : "unknown" };
      });
    },
    async wake(target, items) {
      if (!items.length) return { consumed: [] };
      return withServer(target, async ({ queue, resume }) => {
        const initial = completeQueue(await queue());
        if (!initial) return { consumed: [] };
        // The host serialises adds and wakes per target. The existing
        // Desktop writer may already have taken some of our receipts.
        const absent = snapshot => items.filter(event => !snapshot.some(item => item.id === event.queuedId))
          .map(event => event.id);
        const consumed = absent(initial);
        const own = initial.every(item => items.some(event =>
          event.queuedId === item.id && matchesSubmission(item, event)));
        if (!initial.length || !own) return { consumed };
        try {
          await resume(initial.length);
        } catch (error) {
          if (error.code === "TRELIO_SUBSCRIPTION_CODEX_REFUSED") return { consumed };
          throw error;
        }
        // Counted turn notifications do not establish which envelopes were
        // removed. Confirm absence after the last turn on this same server.
        const after = completeQueue(await queue());
        return { consumed: after ? absent(after) : consumed };
      });
    },
  };
}

export const codexSubscriptionDelivery = createCodexSubscriptionDelivery();
