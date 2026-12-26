import assert from "node:assert/strict";
import test from "node:test";
import { subscriptionSource } from "../host-runtime/scripts/trelio-subscription-sources.mjs";

// Synthetic examples of the reviewed monitor / read-reference envelopes. No
// account, credential, provider process, host state or network is needed.
const telegram = "telegram-mtproto";
const mail = "email-imap-smtp";
const revision = "a".repeat(64);
const tgKey = "telegram-conversation/v1." + "b".repeat(64);
const mailKey = "email-conversation/v1." + "c".repeat(64);
const tgRef = { id: "message:77:1", revision, conversationKey: tgKey, chatId: "77", messageId: "1" };
const mailRef = { id: "uid:17:11", revision, conversationKey: mailKey, uid: "11", uidValidity: "17" };
const incoming = { ...tgRef, kind: "new", senderUserId: "77", outgoing: false, attention: "direct" };
const letter = { ...mailRef, kind: "new" };
const mailMonitor = ["monitor", "--folder", "INBOX", "--conversation-references", "--limit", "20"];
const tgMonitor = ["monitor", "--limit", "100"];
const tgRead = ["read-reference", "--chat", "77", "--message-id", "1",
  "--expected-revision", revision, "--expected-conversation-key", tgKey];
const mailRead = ["read-reference", "--folder", "INBOX", "--uid", "11", "--uid-validity", "17",
  "--expected-revision", revision, "--expected-conversation-key", mailKey];

function page(events, overrides = {}) {
  return {
    schemaVersion: 1, baselineOnly: false, events, nextCursor: "next", hasMore: false,
    readState: { readReceiptsSent: false }, coverage: { historicalBackfill: false },
    ...overrides,
  };
}
function tgPage(events, overrides = {}) {
  return page(events, { stream: { kind: "account_cloud", chatId: null }, ...overrides });
}
function exact(reference, message) {
  return {
    schemaVersion: 1, protocol: reference.chatId ? "telegram-message-read/v1" : "email-message-read/v1",
    reference, message, coverage: { textComplete: true },
    readState: { marksRead: false, readReceiptsSent: false },
  };
}
function tgMessage(text) {
  return exact({ ...tgRef, outgoing: false, senderUserId: "77" }, { id: 1, outgoing: false, text });
}
function mailMessage(fields = {}) {
  return exact(mailRef, { uid: "11", folder: "INBOX", from: "Example <notes@example.org>",
    subject: "Счёт №15", body: "Срок\nДо пятницы.", ...fields });
}

// An explicit command transcript catches accidental backfill, ACKs, broader
// reads, content leaking into argv and unexpected automatic retries alike.
function transcript(...steps) {
  const run = async argv => {
    assert.ok(steps.length, "unexpected provider call");
    const [expected, result] = steps.shift();
    assert.deepEqual(argv, expected);
    if (result instanceof Error) throw result;
    return result;
  };
  run.done = () => assert.deepEqual(steps, []);
  return run;
}

test("only the two reviewed skills and their own selectors are admitted", () => {
  for (const [skill, filter] of [
    ["browser", {}], [mail, null], [mail, []], [mail, { chatId: "1" }], [mail, { folder: "a\nb" }],
    [mail, { conversationKey: tgKey }], [mail, { sender: { pattern: ".*" } }], [mail, { subject: "" }],
    [mail, { text: { pattern: "ok", code: "other" } }], [mail, { text: { pattern: ".", flags: "g" } }],
    [telegram, {}], [telegram, { chatId: 77 }], [telegram, { chatId: "077" }], [telegram, { chatId: "@alias" }],
    [telegram, { chatId: "77", sender: "0" }], [telegram, { chatId: "77", conversationKey: mailKey }],
    [telegram, { chatId: "77", subject: "subject" }], [telegram, { chatId: "77", argv: ["send"] }],
  ]) assert.throws(() => subscriptionSource(skill, filter), { code: "SUBSCRIPTION_FILTER_INVALID" });
});

test("Telegram private stream survives silence and emits only the requested incoming original", async () => {
  const source = subscriptionSource(telegram, { chatId: "77", sender: "77", conversationKey: tgKey });
  const run = transcript(
    [tgMonitor, tgPage([], { baselineOnly: true, nextCursor: "old.sig" })],
    [[...tgMonitor, "--cursor", "old.sig"], tgPage([], { nextCursor: "old.sig" })],
    [[...tgMonitor, "--cursor", "old.sig"], tgPage([
      { ...incoming, chatId: "777", id: "message:777:1" },
      { ...incoming, kind: "edit" }, { ...incoming, kind: "delete" },
      { ...incoming, outgoing: true }, { ...incoming, senderUserId: "777" },
      { ...incoming, conversationKey: tgKey.replace("b", "d") },
      { ...incoming, name: "Private nickname", extra: "private material" },
    ], { hasMore: true, channelsToSync: [55], unresolvedDeletionIds: ["1"] })],
  );
  const old = await source.baseline(run);
  assert.equal(old, "old.sig");
  assert.deepEqual(await source.poll(old, run), { cursor: old, matches: [], hasMore: false });
  assert.deepEqual(await source.poll(old, run), { cursor: "next", matches: [tgRef], hasMore: true });
  run.done();
});

test("basic groups use the account, marked channels have their own exact stream", async () => {
  const group = subscriptionSource(telegram, { chatId: "-15" });
  const chatId = "-1000000000055";
  const channel = subscriptionSource(telegram, { chatId });
  const monitor = ["monitor", "--chat", chatId, "--limit", "100"];
  const stream = { kind: "channel", chatId };
  const ref = { ...tgRef, chatId, id: "message:" + chatId + ":1" };
  const run = transcript(
    [tgMonitor, tgPage([], { baselineOnly: true })],
    [monitor, tgPage([], { stream, baselineOnly: true, nextCursor: "channel.sig" })],
    [[...monitor, "--cursor", "channel.sig"], tgPage([{ ...incoming, ...ref }], { stream })],
  );
  await group.baseline(run);
  const cursor = await channel.baseline(run);
  assert.deepEqual((await channel.poll(cursor, run)).matches, [ref]);
  run.done();
  await assert.rejects(channel.poll(cursor, async () => tgPage([])), { code: "SUBSCRIPTION_SOURCE_INVALID" });
});

test("Telegram never rounds two adjacent decimal chat IDs together", async () => {
  const chatId = "9007199254740993";
  const source = subscriptionSource(telegram, { chatId });
  const ref = { ...tgRef, chatId, id: "message:" + chatId + ":1" };
  const result = await source.poll("old", async () => tgPage([
    { ...incoming, chatId: "9007199254740992", id: "message:9007199254740992:1" }, { ...incoming, ...ref },
  ]));
  assert.deepEqual(result.matches, [ref]);
});

test("Telegram text reads only the selected revision, treating a literal as a substring", async () => {
  const source = subscriptionSource(telegram, { chatId: "77", text: "А.Б" });
  const monitor = [...tgMonitor, "--cursor", "old"];
  const result = tgPage([{ ...incoming, outgoing: true }, { ...incoming, chatId: "-77" }, incoming]);
  const run = transcript([monitor, result], [tgRead, tgMessage("Проверка а.б!")],
    [monitor, result], [tgRead, tgMessage("а1б")]);
  assert.deepEqual((await source.poll("old", run)).matches, [tgRef]);
  assert.deepEqual((await source.poll("old", run)).matches, []);
  run.done();
});

test("IMAP binds a conversation using headers, with no message read or implicit history", async () => {
  const source = subscriptionSource(mail, { conversationKey: mailKey });
  const run = transcript(
    [mailMonitor, page([], { baselineOnly: true, nextCursor: "start" })],
    [[...mailMonitor, "--cursor", "start"], page([], { nextCursor: "empty" })],
    [[...mailMonitor, "--cursor", "empty"], page([
      { ...letter, conversationKey: mailKey.replace(".c", ".a") }, { ...letter, subject: "private" },
    ])],
  );
  const cursor = await source.baseline(run);
  const empty = await source.poll(cursor, run);
  assert.deepEqual(empty, { cursor: "empty", matches: [], hasMore: false });
  assert.deepEqual(await source.poll(empty.cursor, run),
    { cursor: "next", matches: [{ ...mailRef, folder: "INBOX" }], hasMore: false });
  run.done();
});

test("IMAP sender, subject and body are conjunctive, regex flags are local to each predicate", async () => {
  const source = subscriptionSource(mail, { sender: "NOTES@examPLE.ORG",
    subject: { pattern: "^счёт №\\d+$" }, text: { pattern: "^До\\s+пятницы\\.$", flags: "mu" } });
  const step = [[...mailMonitor, "--cursor", "start"], page([letter])];
  const run = transcript([mailMonitor, page([], { baselineOnly: true, nextCursor: "start" })],
    step, [mailRead, mailMessage()], step, [mailRead, mailMessage({ from: "notes@exampleXorg" })],
    step, [mailRead, mailMessage({ subject: "счёт №A" })], step, [mailRead, mailMessage({ body: "до пятницы." })]);
  const cursor = await source.baseline(run);
  assert.deepEqual((await source.poll(cursor, run)).matches, [{ ...mailRef, folder: "INBOX" }]);
  for (let i = 0; i < 3; i++) assert.deepEqual((await source.poll(cursor, run)).matches, []);
  run.done();
});

test("mailbox names starting with a dash remain literal arguments in both commands", async () => {
  const folder = "--other folder";
  const source = subscriptionSource(mail, { folder, subject: "№15" });
  const run = transcript(
    [["monitor", "--folder=" + folder, "--conversation-references", "--limit", "20", "--cursor", "old"], page([letter])],
    [["read-reference", "--folder=" + folder, ...mailRead.slice(3)], mailMessage({ folder })],
  );
  assert.deepEqual((await source.poll("old", run)).matches, [{ ...mailRef, folder }]);
  run.done();
});

test("an unusable position or page cannot become a baseline, a match or a skipped page", async () => {
  const source = subscriptionSource(mail, {});
  const invalid = { code: "SUBSCRIPTION_SOURCE_INVALID" };
  await assert.rejects(source.baseline(async () => page([letter], { baselineOnly: true })), invalid);
  for (const cursor of [undefined, null, "", "--other", "a\nb"]) {
    await assert.rejects(source.poll(cursor, async () => assert.fail()), invalid);
  }
  for (const result of [page([], { baselineOnly: true }), page([], { nextCursor: "old", hasMore: true }),
    page([], { nextCursor: "" }), page([{ ...letter, uidValidity: "18" }]),
    page([{ ...letter, conversationKey: undefined }]), page([], { readState: { readReceiptsSent: true } })]) {
    await assert.rejects(source.poll("old", async () => result), invalid);
  }
  const error = new Error("EMAIL_MONITOR_UIDVALIDITY_CHANGED");
  await assert.rejects(source.poll("old", async () => { throw error; }), error);
});

test("stale, incomplete, outgoing or incoherent reads are never positive matches", async () => {
  const source = subscriptionSource(telegram, { chatId: "77", text: "hit" });
  const read = tgMessage("hit");
  for (const bad of [{ ...read, reference: { ...read.reference, revision: "c".repeat(64) } },
    { ...read, reference: { ...read.reference, conversationKey: mailKey } },
    { ...read, coverage: { textComplete: false } }, { ...read, message: { ...read.message, outgoing: true } },
    { ...read, message: { ...read.message, id: 2 } }, { ...read, readState: { marksRead: true } }]) {
    const run = transcript([[...tgMonitor, "--cursor", "old"], tgPage([incoming])], [tgRead, bad]);
    await assert.rejects(source.poll("old", run), { code: "SUBSCRIPTION_SOURCE_INVALID" });
    run.done();
  }
  const changed = new Error("TELEGRAM_REFERENCE_CHANGED");
  await assert.rejects(source.poll("old", transcript([[...tgMonitor, "--cursor", "old"], tgPage([incoming])],
    [tgRead, changed])), changed);
});

test("a failed second IMAP read rejects the entire page, replay starts at the original position", async () => {
  const source = subscriptionSource(mail, { text: "ПЯТНИЦЫ" });
  const second = { ...mailRef, id: "uid:17:12", uid: "12" };
  const step = [[...mailMonitor, "--cursor", "old"], page([letter, { ...second, kind: "new" }])];
  const readSecond = mailRead.with(4, "12");
  const run = transcript(step, [mailRead, mailMessage()], [readSecond, mailMessage()],
    step, [mailRead, mailMessage()], [readSecond, exact(second, { ...mailMessage().message, uid: "12" })]);
  await assert.rejects(source.poll("old", run), { code: "SUBSCRIPTION_SOURCE_INVALID" });
  assert.deepEqual(await source.poll("old", run), { cursor: "next", hasMore: false,
    matches: [mailRef, second].map(ref => ({ ...ref, folder: "INBOX" })) });
  run.done();
});

test("invalid regular expressions fail before provider access without leaking pattern text", async () => {
  for (const text of [{ pattern: "(sensitivePattern" }, { pattern: "sensitivePattern", flags: "ii" }]) {
    const source = subscriptionSource(mail, { subject: { pattern: "valid" }, text });
    await assert.rejects(source.baseline(async () => assert.fail()), error =>
      error.code === "SUBSCRIPTION_REGEX_INVALID" && !String(error.stack).includes("sensitivePattern"));
  }
});

test("pathological matching times out off the scheduler and never consumes the cursor", { timeout: 60_000 }, async () => {
  const source = subscriptionSource(telegram, { chatId: "77", text: { pattern: "^(a+)+$" } });
  const step = [[...tgMonitor, "--cursor", "old"], tgPage([incoming])];
  const run = transcript(step, [tgRead, tgMessage("a".repeat(512) + "!")], step, [tgRead, tgMessage("aa")]);
  let schedulerAdvanced = false;
  const tick = setTimeout(() => { schedulerAdvanced = true; }, 50);
  try {
    await assert.rejects(source.poll("old", run), { code: "SUBSCRIPTION_REGEX_TIMEOUT" });
    assert.equal(schedulerAdvanced, true);
    assert.deepEqual((await source.poll("old", run)).matches, [tgRef]);
    run.done();
  } finally {
    clearTimeout(tick);
  }
});
