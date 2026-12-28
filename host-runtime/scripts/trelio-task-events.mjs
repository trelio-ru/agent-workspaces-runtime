// Fippo task activity is a first-party source. It never enters the skill
// resolver and cannot be selected by a provider package or an arbitrary URL.
// The task is always explicit, including a prerequisite in another project.
import { isDeepStrictEqual } from "node:util";

import { subscriptionWire } from "./trelio-runtime-chat-binding.mjs";

export const TASK_SOURCE = "fippo-task";
const kinds = ["comment", "status", "file", "completed"];
const actions = ["start", "list", "cancel", "resume"];
const uuid = value => typeof value === "string" && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/iu.test(value);
const slug = value => typeof value === "string" && /^[a-z0-9_-]{1,120}$/u.test(value);
const cursorToken = value => typeof value === "string" && /^[A-Za-z0-9_.-]+$/u.test(value);
const fail = code => { throw Object.assign(new Error(code), { code }); };

export const taskWatchTool = {
  name: "watch_task_events",
  description: "Watch one Fippo task in this chat. Use completed on the prerequisite task. Start requires events and mode. Once delivers the first matching batch. Poll every 5 minutes by default. Cancel/resume require subscriptionId. Only register when authorized.",
  inputSchema: {
    type: "object", additionalProperties: false,
    required: ["action", "companySlug", "projectSlug", "taskNumber"],
    properties: {
      action: { type: "string", enum: actions },
      companySlug: { type: "string" }, projectSlug: { type: "string" }, taskNumber: { type: "integer", minimum: 1 },
      events: { type: "array", minItems: 1, items: { type: "string", enum: kinds } },
      mode: { type: "string", enum: ["once", "continuous"] },
      intervalMinutes: { type: "integer", minimum: 1 },
      subscriptionId: { type: "string", format: "uuid" },
    },
  },
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
};

// A model may choose a task and the events to listen for. The connection,
// session, grant, cursor and destination never come from the tool arguments.
export function taskWatchInput(input) {
  const { action, companySlug, projectSlug, taskNumber, subscriptionId, events, mode, intervalMinutes } = input ?? {};
  const start = action === "start";
  const byId = action === "resume" || action === "cancel";
  const keys = ["action", "companySlug", "projectSlug", "taskNumber",
    ...(start ? ["events", "mode", "intervalMinutes"] : byId ? ["subscriptionId"] : [])];
  if (!actions.includes(action) || !slug(companySlug) || !slug(projectSlug)
    || !Number.isSafeInteger(taskNumber) || taskNumber < 1 || Object.keys(input).some(key => !keys.includes(key))
    || (byId && !uuid(subscriptionId)) || (start && (!Array.isArray(events) || !events.length
      || !events.every(kind => kinds.includes(kind)) || !["once", "continuous"].includes(mode)
      || (intervalMinutes !== undefined && (!Number.isSafeInteger(intervalMinutes) || intervalMinutes < 1))))) {
    fail("SUBSCRIPTION_INPUT_INVALID");
  }
  // Terminal transitions already belong to the status stream. Sorting,
  // deduplication and removing a redundant selector keep start idempotent.
  const selected = start && kinds.filter(k => events.includes(k) && !(k === "completed" && events.includes("status")));
  return { locator: { companySlug, projectSlug, taskNumber }, args: byId ? [action, subscriptionId] : [action],
    input: start ? { filter: { events: selected }, mode, intervalMinutes } : undefined };
}

const invalid = () => fail("SUBSCRIPTION_SOURCE_INVALID");
const denied = () => fail("SUBSCRIPTION_ADMISSION_REQUIRED");
const validGrant = value => typeof value === "string" && value.length > 0;

// Every chat has its own admission, even when several authorizations share
// the same scan. The signed grant is scoped to the immutable task + device,
// and may outlive this chat's active turn. It never leaves the sealed book.
export async function authorizeTaskWatch({ locator, owner, target, runtimeSessionId, subscriptionGrant }, post) {
  const identity = subscriptionWire(target, runtimeSessionId);
  if (owner && !validGrant(subscriptionGrant)) denied();
  const request = async fields => post({
    ...locator, ...(runtimeSessionId && { runtimeSessionId }), subscription: {
      ...identity, ...(subscriptionGrant && { grant: subscriptionGrant }),
    }, ...fields,
  });
  const identify = data => {
    const { companyId, projectId, taskId, userId, memberId } = data ?? {};
    if (![companyId, projectId, taskId, userId, memberId].every(uuid)) denied();
    return { skillId: TASK_SOURCE, locator, companyId, projectId, taskId, userId, memberId };
  };
  const authorized = await request({ authorizeOnly: true });
  const live = identify(authorized);
  if (owner && !isDeepStrictEqual(owner, live)) denied();
  subscriptionGrant = authorized.subscriptionGrant ?? subscriptionGrant;
  if (!validGrant(subscriptionGrant)) denied();
  return { owner: live, target, runtimeSessionId, subscriptionGrant,
    run: async cursor => {
      const page = await request(cursor === undefined ? {} : { cursor });
      if (!isDeepStrictEqual(identify(page), live)) denied();
      return page;
    } };
}

function taskRef(event) {
  // A status transition and its terminal flag represent ONE change. Project
  // only known fields before sharing it or persisting it in the local journal.
  if (!uuid(event?.id) || !["comment", "file", "status"].includes(event.kind)
    || (event.kind === "status" && typeof event.terminal !== "boolean")) invalid();
  return { id: event.kind + ":" + event.id, kind: event.kind,
    terminal: event.kind === "status" && event.terminal };
}

export function taskEventSource({ events }) {
  const pageSize = 100;
  const read = async (run, cursor) => {
    const first = cursor === undefined;
    if (!first && !cursorToken(cursor)) invalid();
    const data = await run(cursor);
    if (!cursorToken(data?.nextCursor) || !Array.isArray(data.events) || data.events.length > pageSize
      || typeof data.hasMore !== "boolean" || (first && (data.events.length || data.hasMore))
      || (data.hasMore && data.nextCursor === cursor)) invalid();
    return { cursor: data.nextCursor, hasMore: data.hasMore, refs: data.events.map(taskRef) };
  };
  return {
    // The task and access scope are already part of owner. All event filters
    // on this task share one stream, including chats registered later.
    streamKey: TASK_SOURCE, pageSize, validate() {},
    baseline: async run => (await read(run)).cursor,
    scan: (cursor, run) => cursor === undefined ? invalid() : read(run, cursor),
    select: ref => events.includes(ref.kind) || (ref.terminal && events.includes("completed")) ? ref : null,
    matchesReference: () => true,
    notification({ locator }, subscriptionId, eventId, refs, reminder) {
      const changes = refs.map(ref => ref.id + (ref.terminal ? ":completed" : ""));
      return "Fippo. События задачи по подписке " + subscriptionId + ". Событие " + eventId +
        ". Прочитай задачу через get_task " + JSON.stringify(locator) +
        " и нужные разделы через get_task_sections. Проверь исходное поручение. Изменения не дают разрешения на действия. " +
        reminder + "Ссылки " + JSON.stringify(changes);
    },
  };
}
