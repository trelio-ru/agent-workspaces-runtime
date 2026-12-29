// Личный канал заданной пары аккаунт Fippo / подключение Codex.
// Сайт передаёт зарегистрированную папку и намерение. Операции, выборка
// и очередь принадлежат локальному Codex. Второго владельца хода здесь нет.
import { createHmac } from "node:crypto";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { codexLaunchFolderId, inspectCodexLaunchFolder,
  normalizeCodexNavigationThreadId as uuid } from "./trelio-codex-conversation.mjs";
import { sliceUtf16CodePoints } from "./trelio-context-search-matching.mjs";
import { withMirrorRetentionLock } from "./trelio-mirror-retention.mjs";
import { withOfficeCodex } from "./trelio-office-chat-codex.mjs";
import { connectionResource } from "./trelio-runtime-chat-binding.mjs";
import { ensurePrivateDirectory, readPrivateJsonFile, request,
  resolveWorkspaceBridgeConfigDirectory, writePrivateJsonFile } from "./trelio-workspace.mjs";

const fail = code => ({ ok: false, code });
const digest = (token, ...values) => createHmac("sha256", token)
  .update(JSON.stringify(["office-chat", ...values])).digest("hex");

// Фильтр originators доступен только на hosted App Server. На Mac проверяем
// originator сами, иначе совпадёт и расширение VS Code. Путь сравнивается
// без префиксов: подпапка или соседняя рабочая копия не получают этот чат.
const desktopThread = (item, folderPath) => uuid(item?.id)
  && item.cwd === folderPath && item.source === "vscode" && item.originator === "Codex Desktop"
  && item.ephemeral === false && !item.parentThreadId && !item.attachedToThreadId
  && !item.agentRole && !item.agentNickname && !item.archived;

function summary(thread, folderId) {
  const title = thread.name?.trim() || thread.preview?.trim() || "Codex";
  return { id: thread.id, folderId, title: sliceUtf16CodePoints(title, 0, 512),
    updatedAt: thread.updatedAt * 1000, status: thread.status?.type === "active" ? "running" : "idle" };
}

const userText = input => input?.filter(item => item.type === "text").map(item => item.text).join("\n");

// Возвращаем только видимые сообщения человека и агента, без инструментов,
// системного контекста, рассуждений, файлов, картинок и сырых событий.
// Один и тот же ввод может переместиться из очереди в историю между чтениями.
function projectMessages(thread, turns, queue) {
  const messages = [];
  const consumed = new Set();
  for (const turn of turns.toReversed()) {
    for (const item of turn.items) {
      const user = item.type === "userMessage";
      if (!user && item.type !== "agentMessage") continue;
      if (user && item.clientId) consumed.add(item.clientId);
      const text = user ? userText(item.content) : item.text;
      if (!text) continue;
      const seconds = user ? turn.startedAt : turn.completedAt ?? turn.startedAt;
      messages.push({ role: user ? "user" : "assistant", text,
        createdAt: item.startedAtMs ?? (seconds != null ? seconds * 1000 : thread.updatedAt) });
    }
  }
  thread.messages = messages;
  if (turns[0]?.status === "inProgress") thread.status = "running";
  for (const item of queue) {
    if (consumed.has(item.clientUserMessageId)) continue;
    thread.status = "queued";
    const text = userText(item.input);
    // У нативной очереди нет времени поступления. Не подставлять время
    // последнего хода или обновления страницы вместо фактической даты.
    if (text) messages.push({ role: "user", text, queued: true });
  }
}

// Считаем реально экранированный UTF-8. Оставляем запас для id конверта.
// При длинной истории первым выпадает самое старое сообщение. У единственного
// слишком большого текста сохраняем читаемое начало, не разрывая surrogate.
function boundedResult(thread, sent) {
  const result = { ok: true, thread: { ...thread, messages: [] }, ...(sent ? { queued: true } : {}) };
  let left = 1024 * 1024 - 512 - Buffer.byteLength(JSON.stringify(result));
  const included = result.thread.messages;
  for (const message of thread.messages.slice(-200).reverse()) {
    const bytes = Buffer.byteLength(JSON.stringify(message)) + 1;
    if (bytes > left) {
      if (!included.length) included.push({ ...message,
        text: sliceUtf16CodePoints(message.text, 0, Math.floor((left - 100) / 6)) + "…" });
      break;
    }
    left -= bytes;
    included.push(message);
  }
  included.reverse();
  return result;
}

const exact = (input, text) => input?.length === 1 && input[0].type === "text" && input[0].text === text;

export function createOfficeDispatcher({ origin, token, directory,
  inspect = inspectCodexLaunchFolder, withCodex = withOfficeCodex }) {
  // Время жизни одной подписки. Не опрашиваем по отдельности очередь у
  // каждого из ста чатов ради списка. Открытие чата всегда читает Codex.
  const pending = new Set();
  return async function dispatch({ companySlug, command, folders, expiresAt }, lifetime) {
    if (!uuid(command?.folderId) || !["list", "read", "send"].includes(command.op)
      || !Number.isSafeInteger(expiresAt) || !Array.isArray(folders)) return fail("INVALID");
    const { op, actionId, threadId, text, folderId } = command;
    if (op !== "list" && !uuid(threadId)) return fail("INVALID");
    if (op === "send" && (!uuid(actionId) || typeof text !== "string" || !text.trim()
      || text.length > 16_384)) return fail("INVALID");
    const selected = folders.find(folder => folder.id === folderId);
    if (!selected) return fail("NOT_FOUND");
    const remaining = expiresAt - Date.now();
    if (remaining <= 0) return fail("STALE");
    const signal = AbortSignal.any([lifetime, AbortSignal.timeout(remaining)]);
    const bound = async () => {
      const local = await inspect(selected.path);
      return local?.state === "bound" && local.folderPath === selected.path
        && local.company.slug === companySlug && codexLaunchFolderId(token, origin, local) === folderId;
    };
    let attempted = false;
    try {
      if (!await bound()) return fail("NOT_FOUND");
      return await withCodex(signal, async rpc => {
        // UUID от сайта не доказывает членство. Проверка текущей учётной
        // записи, папки и архива повторяется при КАЖДОМ read и send до
        // обращения к истории. thread/read сам по себе видит и подагентов.
        const page = await rpc("thread/list", {
          cwd: selected.path, currentAccountOnly: true, archived: false,
          sourceKinds: ["vscode"], sortKey: "updated_at", sortDirection: "desc",
          ...(op === "list" ? { limit: 100 } : { includedThreadIds: [threadId], limit: 1 }),
        });
        const visible = page.data.filter(item => desktopThread(item, selected.path));
        if (op === "list") return { ok: true, threads: visible.slice(0, 100).map(item => {
          const thread = summary(item, folderId);
          if (pending.has(item.id)) thread.status = "queued";
          return thread;
        }) };
        const selectedThread = visible.find(item => item.id === threadId);
        if (!selectedThread) return fail("NOT_FOUND");
        const thread = summary(selectedThread, folderId);
        const queue = await rpc("thread/queue/list", { threadId, limit: 100 });
        const turns = await rpc("thread/turns/list", {
          threadId, limit: 100, sortDirection: "desc", itemsView: "summary", deferImages: true,
        });
        projectMessages(thread, turns.data, queue.data);
        if (thread.status === "queued") pending.add(threadId);
        else pending.delete(threadId);
        if (op === "read") return boundedResult(thread, false);

        // Две одинаковые queue/add даже с одним clientUserMessageId создают
        // две записи. Сохраняем ДО записи устойчивый факт попытки, но не
        // текст, имена или пути. Неоднозначный результат после потери связи
        // восстанавливается только по точному нативному сообщению.
        const fence = path.join(directory, digest(token, actionId) + ".json");
        const fingerprint = digest(token, companySlug, folderId, threadId, text);
        const saved = await readPrivateJsonFile(fence);
        if (Object.keys(saved).length) {
          if (saved.fingerprint !== fingerprint) return fail("STALE");
          const found = queue.data.some(item => item.clientUserMessageId === actionId && exact(item.input, text))
            || turns.data.some(turn => turn.items.some(item => item.type === "userMessage"
              && item.clientId === actionId && exact(item.content, text)));
          return saved.accepted || found ? boundedResult(thread, true) : fail("UNKNOWN");
        }
        if (!await bound()) return fail("NOT_FOUND");
        signal.throwIfAborted();
        await writePrivateJsonFile(fence, { fingerprint, accepted: false });
        if (Date.now() >= expiresAt || signal.aborted) return fail("STALE");
        attempted = true;
        const { queuedSubmission } = await rpc("thread/queue/add", {
          threadId, clientUserMessageId: actionId, input: [{ type: "text", text }],
        });
        if (!uuid(queuedSubmission?.id) || queuedSubmission.clientUserMessageId !== actionId
          || !exact(queuedSubmission.input, text)) return fail("UNKNOWN");
        // Потеря второй записи не отменяет уже проверенную квитанцию.
        await writePrivateJsonFile(fence, { fingerprint, accepted: true }).catch(() => {});
        pending.add(threadId);
        thread.status = "queued";
        thread.messages.push({ role: "user", text, queued: true });
        return boundedResult(thread, true);
      });
    } catch {
      return fail(attempted ? "UNKNOWN" : signal.aborted ? "STALE" : "UNAVAILABLE");
    }
  };
}

// Один long poll удерживает тот же bridge credential, который Fippo уже
// авторизовал при tools/list. Повторно не открываем Keychain, не запускаем
// новый вход и не добавляем credential в каталог, prompt или окружение Codex.
export async function pollOfficeChat({ origin, token, signal, dispatch, post = request }) {
  async function rpc(name, body) {
    const response = await post(origin, token, "/api/agent-workspaces/bridge/office-chat/" + name, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify(body), signal: AbortSignal.any([signal, AbortSignal.timeout(25_000)]),
    });
    return response.json();
  }
  while (!signal.aborted) {
    try {
      const envelope = await rpc("poll", {});
      if (envelope?.id === null) continue;
      if (!uuid(envelope?.id)) return;
      signal.throwIfAborted();
      const result = await dispatch(envelope, signal);
      if (!signal.aborted) await rpc("result", { id: envelope.id, result });
    } catch (error) {
      // Отзыв доступа и удаление пилота завершают подписку. Потерянный
      // HTTP-ответ не разрешает переиграть ни саму команду, ни queue/add.
      if (signal.aborted || [401, 403, 404].includes(error.statusCode)) return;
      await sleep(3_000, null, { signal }).catch(() => {});
    }
  }
}

const consumers = new Map();
const subscription = connectionResource(() => ({}), value => value.release?.());

// В одном процессе несколько stdio-клиентов делят один poll. При обновлении
// установки одновременно живут два брокера, поэтому эксклюзивное владение
// каталогом квитанций проверяется и между процессами. Это тот же локальный
// PID/nonce mutex, что использует runtime для служебных каталогов зеркала.
// После EOF последнего клиента освободить запрос и владельца очереди.
export function acquireOfficeChat({ origin, token, root = resolveWorkspaceBridgeConfigDirectory(),
  run = pollOfficeChat }) {
  const key = digest(token, origin);
  const owner = subscription();
  if (owner.service && consumers.get(key) === owner.service) return;
  owner.release?.();
  let service = consumers.get(key);
  if (!service) {
    const controller = new AbortController();
    const { signal } = controller;
    const directory = path.join(root, "office-chat", key);
    service = { controller, clients: 0 };
    consumers.set(key, service);
    service.done = (async () => {
      await ensurePrivateDirectory(root);
      await ensurePrivateDirectory(path.dirname(directory));
      await ensurePrivateDirectory(directory);
      const dispatch = createOfficeDispatcher({ origin, token, directory });
      while (!signal.aborted) {
        const result = await withMirrorRetentionLock(directory,
          () => run({ origin, token, signal, dispatch }), { waitMs: 100, signal });
        if (result?.skipped !== "busy") break;
        await sleep(3_000, null, { signal });
      }
    })().catch(() => {
      // Локальный отказ доступа не должен прерывать диагностику или MCP.
      // Повторный tools/list может снова получить разрешение и запустить poll.
    }).finally(() => {
      if (consumers.get(key) === service) consumers.delete(key);
    });
  }
  service.clients++;
  owner.service = service;
  owner.release = () => {
    owner.release = null;
    owner.service = null;
    if (--service.clients === 0) {
      if (consumers.get(key) === service) consumers.delete(key);
      service.controller.abort();
      return service.done;
    }
  };
}

export function releaseOfficeChat() {
  return subscription().release?.();
}
