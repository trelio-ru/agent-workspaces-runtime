/** One passive page from a reviewed provider. The host owns live admission,
 * account selection, the durable position and the wake receipt. In particular
 * this module cannot run a skill, accept arbitrary commands or write an ACK. */
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";

const failure = code => Object.assign(new Error(code), { code });
function requireFilter(condition) {
  if (!condition) throw failure("SUBSCRIPTION_FILTER_INVALID");
}
function requireSource(condition) {
  // Never put message content, the provider envelope or a private pattern in
  // an error. The host must keep its old cursor when this page cannot be used.
  if (!condition) throw failure("SUBSCRIPTION_SOURCE_INVALID");
}

const string = value => typeof value === "string" && value.length > 0;
const shape = (value, fields) => value !== null && typeof value === "object"
  && !Array.isArray(value) && Object.keys(value).every(key => fields.includes(key));
const positiveId = value => string(value) && /^[1-9]\d{0,18}$/u.test(value) && BigInt(value) < 2n ** 63n;
const peerId = value => string(value) && positiveId(value.startsWith("-") ? value.slice(1) : value);
const digest = value => typeof value === "string" && /^[a-f0-9]{64}$/u.test(value);
// Baileys identifies a direct peer by phone JID or opaque linked ID. Older
// groups can have a two-part numeric address. Neither a group nor a display
// name can stand in for the author of an incoming message.
const waUser = value => string(value) && /^\d+@(?:s\.whatsapp\.net|lid)$/u.test(value);
const waGroup = value => string(value) && /^\d+(?:-\d+)?@g\.us$/u.test(value);
const protocols = new Map([
  ["telegram-mtproto", "telegram"],
  ["whatsapp-web", "whatsapp"],
  ["email-imap-smtp", "email"],
]);

// The native providers sign or scope their own opaque positions. Do not
// reinterpret counters or synthesize a starting point from an unread flag.
// Only transport-safe tokens may occupy the value slot after --cursor.
const validCursor = value => string(value) && /^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/u.test(value);

function condition(value) {
  if (value === undefined) return undefined;
  if (string(value)) return value.toLowerCase();
  requireFilter(shape(value, ["pattern", "flags"]) && string(value.pattern));
  const flags = value.flags === undefined ? "iu" : value.flags;
  // A subscription is a boolean predicate. Disallow stateful global/sticky
  // expressions, and do all parsing of the supplied pattern inside the worker.
  requireFilter(typeof flags === "string" && /^[imsu]*$/u.test(flags));
  return { pattern: value.pattern, flags };
}

const workerKind = "subscription-regex";
if (!isMainThread && workerData?.kind === workerKind) {
  // Both expressions and bodies travel by structured clone, never via source
  // interpolation, shell, environment or argv. A syntax error can contain the
  // entire expression, so the only response is a boolean or a fixed code.
  try {
    const result = workerData.tests.every(({ pattern, flags, input }) => {
      const expression = new RegExp(pattern, flags);
      return input === undefined || expression.test(input);
    });
    parentPort.postMessage(result);
  } catch (error) {
    parentPort.postMessage(error instanceof SyntaxError ? "SUBSCRIPTION_REGEX_INVALID" : "SUBSCRIPTION_REGEX_FAILED");
  }
}

async function testExpressions(tests) {
  if (!tests.length) return true;
  // A pathological expression against even a single incoming letter can
  // monopolize the scheduler. Its lifetime is limited independently of any
  // slow network operation. Never convert a timeout into a negative match.
  const worker = new Worker(new URL(import.meta.url), {
    workerData: { kind: workerKind, tests }, execArgv: [], env: {}, stdout: true, stderr: true,
  });
  let timer;
  try {
    return await new Promise((resolve, reject) => {
      const failed = () => reject(failure("SUBSCRIPTION_REGEX_FAILED"));
      // Start the regex budget at thread startup. Waiting for an OS thread
      // under load should not make an ordinary expression time out before it
      // has even been parsed. Startup failures still reject via error/exit.
      worker.once("online", () => {
        // Bound runaway matching without counting thread scheduling against
        // the filter. The parent stays responsive and preserves its cursor.
        timer = setTimeout(() => reject(failure("SUBSCRIPTION_REGEX_TIMEOUT")), 30_000);
      });
      worker.once("message", result => {
        if (typeof result === "boolean") resolve(result);
        else if (result === "SUBSCRIPTION_REGEX_INVALID") reject(failure(result));
        else failed();
      });
      worker.once("error", failed);
      worker.once("exit", failed);
    });
  } finally {
    clearTimeout(timer);
    await worker.terminate();
  }
}

function subscriptionFilter(skillId, filter) {
  const protocol = protocols.get(skillId);
  requireFilter(protocol);
  const chat = protocol !== "email";
  requireFilter(shape(filter, chat
    ? ["chatId", "conversationKey", "sender", "text"]
    : ["folder", "conversationKey", "sender", "subject", "text"]));
  const { chatId, conversationKey, folder = "INBOX", sender } = filter;
  const prefix = protocol + "-conversation/v1.";
  const validKey = value => string(value) && value.startsWith(prefix) && digest(value.slice(prefix.length));
  requireFilter(conversationKey === undefined || validKey(conversationKey));
  if (protocol === "whatsapp") {
    requireFilter((waUser(chatId) || waGroup(chatId)) && (sender === undefined || waUser(sender)));
  } else if (protocol === "telegram") {
    requireFilter(peerId(chatId) && (sender === undefined || positiveId(sender)));
  } else {
    requireFilter(string(folder) && !/[\r\n\0]/u.test(folder) && (sender === undefined || string(sender)));
  }

  // Resolve structured selectors once. A caller editing its filter while a
  // poll awaits the provider cannot redirect a read into another mailbox/chat.
  const tests = chat ? { text: condition(filter.text) } : {
    from: sender?.toLowerCase(), subject: condition(filter.subject), body: condition(filter.text),
  };
  const fields = Object.entries(tests).filter(([, test]) => test !== undefined);
  const expressions = fields.map(([, test]) => test).filter(test => typeof test === "object");
  const matchesContent = async message => {
    const pending = [];
    for (const [field, test] of fields) {
      const input = message?.[field];
      requireSource(typeof input === "string");
      if (typeof test === "string") {
        if (!input.toLowerCase().includes(test)) return false;
      } else pending.push({ ...test, input });
    }
    return testExpressions(pending);
  };
  return { protocol, chat, chatId, conversationKey, folder, sender, validKey,
    validate: () => testExpressions(expressions), needsContent: fields.length > 0, matchesContent };
}

export function subscriptionSource(skillId, filter) {
  const { protocol, chat, chatId, conversationKey, folder, sender, validKey,
    validate, needsContent, matchesContent } = subscriptionFilter(skillId, filter);

  // Telegram's marked channel/supergroup IDs use -(10^12 + channel_id).
  // Private chats and basic groups share getDifference on the account; --chat
  // there would select the wrong protocol. Pin a channel directly at baseline
  // so its separate position never has to be inferred from account hints.
  // WhatsApp has one cursor per chat, regardless of how many senders or
  // text predicates the watchers select on that stream.
  const whatsapp = protocol === "whatsapp";
  const channel = protocol === "telegram" && BigInt(chatId) < -1_000_000_000_000n;
  const mailbox = folder.startsWith("-") ? ["--folder=" + folder] : ["--folder", folder];
  const source = chat ? (channel || whatsapp ? ["--chat", chatId] : []) : [...mailbox, "--conversation-references"];
  const pageSize = chat ? 100 : 20;
  const monitor = ["monitor", ...source, "--limit", String(pageSize)];

  // Keep a single, forward-only page as the unit of commit. hasMore lets
  // the host persist its matches and position before requesting another page.
  async function page(run, cursor) {
    const first = cursor === undefined;
    const result = await run(first ? [...monitor] : [...monitor, "--cursor", cursor]);
    requireSource(result?.schemaVersion === 1 && result.baselineOnly === first
      && Array.isArray(result.events) && typeof result.hasMore === "boolean"
      && validCursor(result.nextCursor) && result.readState?.readReceiptsSent === false);
    if (first) requireSource(!result.hasMore && !result.events.length);
    else if (result.hasMore) requireSource(result.nextCursor !== cursor);
    if (whatsapp) requireSource(result.stream?.kind === "chat" && result.stream.chatId === chatId);
    if (protocol === "telegram") requireSource(result.stream?.kind === (channel ? "channel" : "account_cloud")
      && result.stream.chatId === (channel ? chatId : null));
    return result;
  }

  // A single account page can belong to many Telegram peers. Validate each
  // incoming reference against its OWN peer before the journal can advance.
  // Keep the native sender just long enough to select each watch. A forwarded
  // author's name, attention flags and message contents never enter the queue.
  function candidate(event, singleWatch) {
    // Only incoming originals can wake the task. Do not infer 'incoming'
    // from an absent flag, an edit or a forwarded author's identity.
    if (chat && (event?.kind === "edit" || event?.kind === "delete")) return null;
    requireSource(event?.kind === "new");
    let reference;
    if (whatsapp) {
      // Unlike Telegram's account stream, a different JID means the provider
      // returned a different chat's page. Do not commit that page's cursor.
      requireSource(event.chatId === chatId && typeof event.outgoing === "boolean");
      if (event.outgoing) return null;
      requireSource(waUser(event.senderUserId) && (waGroup(chatId) || event.senderUserId === chatId)
        && digest(event.messageId) && event.id === "message:" + event.messageId);
      reference = { chatId, messageId: event.messageId, senderUserId: event.senderUserId };
    } else if (protocol === "telegram") {
      requireSource(peerId(event.chatId) && typeof event.outgoing === "boolean");
      if (event.outgoing) return null;
      // A direct poll can ignore unrelated peers before decoding their IDs.
      // A shared scan must retain every peer, including those hidden by the
      // filter of the particular watch that supplied the authorized reader.
      if (singleWatch && !selectedPeer(event)) return null;
      requireSource(positiveId(event.messageId) && event.id === "message:" + event.chatId + ":" + event.messageId);
      reference = { chatId: event.chatId, messageId: event.messageId };
      // Anonymous senders and channel posts legitimately have no user ID.
      if (event.senderUserId != null) {
        requireSource(positiveId(event.senderUserId));
        reference.senderUserId = event.senderUserId;
      }
    } else {
      requireSource(positiveId(event.uid) && positiveId(event.uidValidity)
        && event.id === "uid:" + event.uidValidity + ":" + event.uid);
      reference = { folder, uid: event.uid, uidValidity: event.uidValidity };
    }
    requireSource(digest(event.revision) && validKey(event.conversationKey));
    // Whitelist the fields crossing the private boundary. Even future provider
    // versions returning extra metadata cannot add it to a wake or journal.
    return { id: event.id, revision: event.revision, conversationKey: event.conversationKey, ...reference };
  }

  async function readReferences(cursor, run, singleWatch) {
    requireSource(validCursor(cursor)); // never silently rebaseline on a lost position
    const { events, nextCursor, hasMore } = await page(run, cursor);
    const refs = [];
    for (const event of events) {
      const ref = candidate(event, singleWatch);
      if (ref) refs.push(ref);
    }
    return { cursor: nextCursor, hasMore, refs };
  }

  function selectedPeer(ref) {
    return ref.chatId === chatId && (sender === undefined || sender === ref.senderUserId);
  }

  // Pure routing is safe even when the destination is waiting for a previous
  // delivery. Neither selecting a watch nor saving its pending refs requires
  // a body read. Build a fresh reference so another watch can still check the
  // original sender and the final delivery never exposes that extra field.
  function select(ref) {
    if (conversationKey !== undefined && ref.conversationKey !== conversationKey) return null;
    const { id, revision, conversationKey: key } = ref;
    if (chat) {
      if (!selectedPeer(ref)) return null;
      // The opaque WhatsApp ID can be resolved by itself. Never propagate
      // a phone-based JID in deliverable references, even for direct chats.
      if (whatsapp) return { id, revision, conversationKey: key, messageId: ref.messageId };
      return { id, revision, conversationKey: key, chatId, messageId: ref.messageId };
    }
    if (ref.folder !== folder) return null;
    return { id, revision, conversationKey: key, folder, uid: ref.uid, uidValidity: ref.uidValidity };
  }

  async function matchesReference(run, ref) {
    if (!needsContent) return true;
    const selector = chat ? ["--chat", chatId, "--message-id", ref.messageId]
      : [...mailbox, "--uid", ref.uid, "--uid-validity", ref.uidValidity];
    const read = await run(["read-reference", ...selector, "--expected-revision", ref.revision,
      "--expected-conversation-key", ref.conversationKey]);
    // Bind both possible responses to the exact reference the host requested.
    // A stale revision, another thread or a transport error is not evidence
    // that the requested item is permanently unavailable.
    const identity = read?.reference;
    requireSource(read?.schemaVersion === 1 && read.protocol === protocol + "-message-read/v1"
      && read.readState?.marksRead === false && read.readState.readReceiptsSent === false
      && identity?.id === ref.id && identity.revision === ref.revision && identity.conversationKey === ref.conversationKey);
    if (chat) requireSource(identity.chatId === chatId && identity.messageId === ref.messageId && identity.outgoing === false);
    if (whatsapp && Object.hasOwn(read, "unavailable")) {
      // A message can disappear after monitor but before a slower subscriber
      // evaluates its text. Only a confirmed deletion or replacement of this
      // exact version retires that candidate. Never match the replacement
      // body or treat an unknown ID, missing history or failed read as a skip.
      requireSource((read.unavailable === "deleted" || read.unavailable === "changed")
        && !Object.hasOwn(read, "message") && !Object.hasOwn(read, "coverage"));
      return false;
    }
    requireSource(read.coverage?.textComplete === true);
    if (chat) {
      // Telegram's message field may be numeric. WhatsApp's opaque ID is
      // always a string, so do not coerce a malformed provider value.
      requireSource(read.message?.outgoing === false
        && (whatsapp ? read.message.id : String(read.message.id)) === ref.messageId);
      if (whatsapp && sender !== undefined) requireSource(identity.senderUserId === sender);
    } else {
      requireSource(identity.uid === ref.uid && identity.uidValidity === ref.uidValidity
        && read.message?.folder === folder && read.message.uid === ref.uid);
    }
    return matchesContent(read.message);
  }

  return {
    // Account and authorization scope belong to the host. Within that scope
    // the base command distinguishes IMAP folders, WhatsApp chats and
    // channels. Telegram private chats and basic groups share one position.
    streamKey: JSON.stringify(monitor), pageSize,
    scan: (cursor, run) => readReferences(cursor, run, false),
    validate, select, matchesReference,
    async baseline(run) {
      // Validate syntax even if no matching message arrives for days.
      await validate();
      return (await page(run)).nextCursor;
    },
    async poll(cursor, run) {
      const { refs, cursor: nextCursor, hasMore } = await readReferences(cursor, run, true);
      const matches = [];
      for (const incoming of refs) {
        const ref = select(incoming);
        if (ref && await matchesReference(run, ref)) matches.push(ref);
      }
      return { cursor: nextCursor, matches, hasMore };
    },
  };
}
