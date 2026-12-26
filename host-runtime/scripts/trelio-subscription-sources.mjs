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
  const telegram = skillId === "telegram-mtproto";
  requireFilter(telegram || skillId === "email-imap-smtp");
  requireFilter(shape(filter, telegram
    ? ["chatId", "conversationKey", "sender", "text"]
    : ["folder", "conversationKey", "sender", "subject", "text"]));
  const { chatId, conversationKey, folder = "INBOX", sender } = filter;
  const validKey = value => string(value) && (telegram
    ? /^telegram-conversation\/v1\.[a-f0-9]{64}$/u
    : /^email-conversation\/v1\.[a-f0-9]{64}$/u).test(value);
  requireFilter(conversationKey === undefined || validKey(conversationKey));
  if (telegram) {
    requireFilter(peerId(chatId) && (sender === undefined || positiveId(sender)));
  } else {
    requireFilter(string(folder) && !/[\r\n\0]/u.test(folder) && (sender === undefined || string(sender)));
  }

  // Resolve structured selectors once. A caller editing its filter while a
  // poll awaits the provider cannot redirect a read into another mailbox/chat.
  const tests = telegram ? { text: condition(filter.text) } : {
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
  return { telegram, chatId, conversationKey, folder, sender, validKey,
    validate: () => testExpressions(expressions), needsContent: fields.length > 0, matchesContent };
}

export function subscriptionSource(skillId, filter) {
  const { telegram, chatId, conversationKey, folder, sender, validKey,
    validate, needsContent, matchesContent } = subscriptionFilter(skillId, filter);

  // Telegram's marked channel/supergroup IDs use -(10^12 + channel_id).
  // Private chats and basic groups share getDifference on the account; --chat
  // there would select the wrong protocol. Pin a channel directly at baseline
  // so its separate position never has to be inferred from account hints.
  const channel = telegram && BigInt(chatId) < -1_000_000_000_000n;
  const mailbox = folder.startsWith("-") ? ["--folder=" + folder] : ["--folder", folder];
  const source = telegram ? (channel ? ["--chat", chatId] : []) : [...mailbox, "--conversation-references"];
  const monitor = ["monitor", ...source, "--limit", telegram ? "100" : "20"];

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
    if (telegram) requireSource(result.stream?.kind === (channel ? "channel" : "account_cloud")
      && result.stream.chatId === (channel ? chatId : null));
    return result;
  }

  function candidate(event) {
    // Only incoming originals can wake the task. Do not infer 'incoming'
    // from an absent flag, an edit or a forwarded author's identity.
    if (telegram && (event?.kind === "edit" || event?.kind === "delete")) return null;
    requireSource(event?.kind === "new");
    let reference;
    if (telegram) {
      requireSource(peerId(event.chatId) && typeof event.outgoing === "boolean");
      if (event.chatId !== chatId || event.outgoing || (sender !== undefined && sender !== event.senderUserId)) return null;
      requireSource(positiveId(event.messageId) && event.id === "message:" + chatId + ":" + event.messageId);
      reference = { chatId, messageId: event.messageId };
    } else {
      requireSource(positiveId(event.uid) && positiveId(event.uidValidity)
        && event.id === "uid:" + event.uidValidity + ":" + event.uid);
      reference = { folder, uid: event.uid, uidValidity: event.uidValidity };
    }
    requireSource(digest(event.revision) && validKey(event.conversationKey));
    if (conversationKey !== undefined && event.conversationKey !== conversationKey) return null;
    // Whitelist the fields crossing the private boundary. Even future provider
    // versions returning extra metadata cannot add it to a wake or journal.
    return { id: event.id, revision: event.revision, conversationKey: event.conversationKey, ...reference };
  }

  async function matchesReference(run, ref) {
    if (!needsContent) return true;
    const selector = telegram ? ["--chat", ref.chatId, "--message-id", ref.messageId]
      : [...mailbox, "--uid", ref.uid, "--uid-validity", ref.uidValidity];
    const read = await run(["read-reference", ...selector, "--expected-revision", ref.revision,
      "--expected-conversation-key", ref.conversationKey]);
    // A stale revision, truncated result or another thread is never usable
    // for a predicate. No fallback to ordinary read, no receipt and no skip.
    const identity = read?.reference;
    requireSource(read?.schemaVersion === 1 && read.protocol === (telegram ? "telegram-message-read/v1" : "email-message-read/v1")
      && read.coverage?.textComplete === true && read.readState?.marksRead === false && read.readState.readReceiptsSent === false
      && identity?.id === ref.id && identity.revision === ref.revision && identity.conversationKey === ref.conversationKey);
    if (telegram) requireSource(identity.chatId === chatId && identity.messageId === ref.messageId
      && identity.outgoing === false && read.message?.outgoing === false && String(read.message.id) === ref.messageId);
    else requireSource(identity.uid === ref.uid && identity.uidValidity === ref.uidValidity
      && read.message?.folder === folder && read.message.uid === ref.uid);
    return matchesContent(read.message);
  }

  return {
    async baseline(run) {
      // Validate syntax even if no matching message arrives for days.
      await validate();
      return (await page(run)).nextCursor;
    },
    async poll(cursor, run) {
      requireSource(validCursor(cursor)); // never silently rebaseline on a lost position
      const { events, nextCursor, hasMore } = await page(run, cursor);
      const matches = [];
      for (const event of events) {
        const ref = candidate(event);
        if (ref && await matchesReference(run, ref)) matches.push(ref);
      }
      return { cursor: nextCursor, matches, hasMore };
    },
  };
}
