/**
 * DeepSeek Harness Desktop keeps its own persisted Agent inbox. Use the Host
 * SessionController and the same next-turn API as native scheduled reminders.
 * The scheduler never opens Desktop storage, creates a session, switches
 * windows, or treats a CLI model/session supplied via arguments as the owner.
 */
import { subscriptionHost, subscriptionIpcDelivery } from "./trelio-runtime-chat-binding.mjs";

const kind = "deepseek-harness";
const sessionId = /^session-[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const unavailable = () => { throw new Error("TRELIO_SUBSCRIPTION_TARGET_UNAVAILABLE"); };

function ownsSession(ctx, id) {
  const registry = ctx.get("workspaceRegistry");
  return registry && !registry.archivedSessionIds.includes(id)
    && registry.list().filter(row => row.sessionIds.includes(id)).length === 1;
}

function liveAgent(ctx, threadId, agent) {
  return agent?.session?.header?.id === threadId && agent.session.header.origin !== "subagent"
    && agent.id === threadId && ctx.get("agents")?.get(threadId) === agent
    && ctx.get("sessions")?.get(threadId) === agent.session && ownsSession(ctx, threadId);
}

// A renderer observation identifies the desktop. Check the same execution
// against the Host registry as well before registering its destination.
export function deepseekSubscriptionTarget({ threadId, ctx, agent }) {
  if (typeof threadId !== "string" || !sessionId.test(threadId)) unavailable();
  if (ctx && (!liveAgent(ctx, threadId, agent) || !ctx.get("sessionController")?.resolveAgent)) unavailable();
  return { kind, threadId };
}

export function deepseekSubscriptionDelivery({ origin, directory }) {
  return subscriptionIpcDelivery({ kind, origin, directory });
}

export function startDeepseekSubscriptionHost({ ctx, origin, directory }) {
  // Optional Cordis services can become ready after the native Fippo plugin,
  // or be replaced on reconnect. Resolve them for the current dispatch.
  return subscriptionHost({ kind, origin, directory,
    async prepare({ threadId }, eventId) {
      deepseekSubscriptionTarget({ threadId });
      if (!ownsSession(ctx, threadId)) return;
      const { agent } = await ctx.get("sessionController").resolveAgent(threadId);
      const session = agent?.session;
      const live = () => liveAgent(ctx, threadId, agent);
      if (!live() || typeof agent.followup !== "function" || typeof ctx.get("sessions").flush !== "function"
        || typeof session.snapshotEvents !== "function" || !Number.isSafeInteger(session.inheritedEventCount)
        || !Array.isArray(agent.inbox?.nextTurn) || !Array.isArray(agent.inbox?.nextStep)) return;
      const persist = async () => {
        if (!await ctx.get("sessions").flush(session)) unavailable();
      };
      // A fork can inherit the source transcript. Count only this session's
      // own user input, never an assistant echo, copied JSON or quoted text.
      const history = () => session.snapshotEvents(session.inheritedEventCount);
      const recordedMessage = events => events.findLast(item => item.type === "user/message" && item.data.id === eventId)?.data;
      const pending = () => [...agent.inbox.nextTurn, ...agent.inbox.nextStep]
        .find(message => message.id === eventId);
      const matches = (message, event) => message?.role === "user" && message.source?.kind === "schedule"
        && message.content?.length === 1 && message.content[0].type === "text" && message.content[0].text === event.text;
      return {
        async send(event) {
          // The sender durably fenced this event while we waited. Repeat
          // the live agent/owner check immediately before the native call.
          if (!live() || recordedMessage(history()) || pending()) unavailable();
          // Fippo generates a fresh UUID per batch, also a valid Harness
          // message id. This identity survives a lost acknowledgement.
          const message = Object.freeze({
            role: "user", source: Object.freeze({ kind: "schedule" }), id: event.id,
            content: Object.freeze([Object.freeze({ type: "text", text: event.text })]),
          });
          agent.followup(message);
          await persist();
          return event.id;
        },
        async reconcile(_target, event) {
          if (!live() || event.queuedId != null && event.queuedId !== eventId) return { status: "unknown" };
          const events = history();
          const recorded = recordedMessage(events);
          if (recorded) {
            if (!matches(recorded, event)) return { status: "unknown" };
            await persist();
            return { status: "consumed" };
          }
          const queued = pending();
          if (!matches(queued, event)) return { status: "unknown" };
          // Mirror Harness's schedule restoration only for an ACKNOWLEDGED
          // queue after restart. Remove the exact item synchronously before
          // returning it to the native driver. Never replay a lost response
          // or interfere with an active turn or a user-cleared inbox.
          const insertion = events.findLast(item => item.type === "agent/inbox/spliced"
            && item.data.inserted.some(message => message.id === eventId));
          // firstLiveSeq is Harness's in-process boundary after the restored
          // prefix. A resumed item gets a new splice after that boundary.
          if (event.queuedId === eventId && agent.status === "idle" && insertion?.seq < session.firstLiveSeq
            && typeof agent.inbox.remove === "function" && agent.inbox.remove(eventId)) {
            agent.followup(queued);
          }
          await persist();
          return { status: "queued", queuedId: eventId };
        },
      };
    },
  });
}
