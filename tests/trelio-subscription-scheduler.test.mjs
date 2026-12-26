import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { ensureSubscriptionScheduler as ensure, removeSubscriptionScheduler as remove } from "../host-runtime/scripts/trelio-subscription-scheduler.mjs";

const origin = "https://fixture.invalid";
const loaderPath = "/плагин & ещё/loader.mjs";
const labelFor = value => "to.fippo.subscriptions." + createHash("sha256").update(value).digest("hex");
async function temp(t) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "фоновый тест "));
  t.after(() => fs.rm(home, { force: true, recursive: true }));
  return home;
}

// Simulate only launchd. The actual plist, atomic publication, retirement and
// interprocess claim all operate on a new synthetic home, even on Windows.
async function mac(t) {
  const home = await temp(t);
  const file = path.join(home, "Library", "LaunchAgents", labelFor(origin) + ".plist");
  const calls = [];
  let previous = Promise.resolve();
  const state = { loaded: false, busy: false, calls, file };
  state.deps = {
    platform: "darwin", uid: 501, home, node: "/a b/node",
    // Other platforms must not initialize the real host's DPAPI / native
    // ACL machinery just to exercise a Darwin branch with fake launchctl.
    ...(process.platform !== "darwin" && {
      lock: (_file, job) => (previous = previous.then(job, job)),
    }),
    retire: value => calls.push(["retire", value]),
    run: async (binary, args) => {
      assert.equal(binary, "/bin/launchctl");
      calls.push(args);
      if (args[0] === "bootstrap") {
        assert.deepEqual(args, ["bootstrap", "gui/501", file]);
        assert(!state.loaded);
        state.loaded = true;
      } else {
        assert.equal(args.at(-1), "gui/501/" + labelFor(origin));
        if (!state.loaded) throw Object.assign(new Error("missing"), { code: 113 });
        if (args[0] === "print") return "path = " + file + (state.busy ? "\n\tpid = 413" : "\n\tstate = not running");
        assert.deepEqual(args, ["bootout", "--wait", "gui/501/" + labelFor(origin)]);
        assert(!state.busy);
        state.loaded = false;
      }
    },
  };
  return state;
}

test("macOS has one 60-second LaunchAgent per origin and publishes exact literal arguments", async t => {
  const { deps, calls, file } = await mac(t);
  await Promise.all([ensure({ origin, loaderPath }, deps), ensure({ origin: origin + "/?private", loaderPath }, deps)]);
  const plist = await fs.readFile(file, "utf8");
  assert.match(plist, /<key>StartInterval<\/key><integer>60<\/integer>/u);
  assert.deepEqual([...plist.split("</array>")[0].matchAll(/<string>([^<]*)<\/string>/gu)].map(m => m[1]),
    [labelFor(origin), "/a b/node", "/плагин &amp; ещё/loader.mjs", "bridge", "subscription-drain", "--origin", origin]);
  assert.equal(calls.filter(([verb]) => verb === "bootstrap").length, 1);
  await ensure({ origin, loaderPath: "/обновление/loader.mjs" }, deps);
  assert.deepEqual(calls.filter(([verb]) => verb !== "print").map(([verb]) => verb), ["bootstrap", "bootout", "bootstrap"]);
  await remove({ origin }, deps);
  await remove({ origin }, deps);
  await assert.rejects(fs.stat(file), { code: "ENOENT" });
});

test("removing the last match never stops its own pass and a new subscription cancels retirement", async t => {
  const state = await mac(t);
  const { deps, file } = state;
  await ensure({ origin, loaderPath }, deps);
  state.busy = true;
  await assert.rejects(ensure({ origin, loaderPath: "/new/loader.mjs" }, deps), { code: "SUBSCRIPTION_SCHEDULER_BUSY" });
  await remove({ origin }, deps);
  assert.deepEqual(state.calls.at(-1), ["retire", origin]);
  await assert.rejects(fs.stat(file), { code: "ENOENT" });
  await fs.stat(file + ".retiring");
  await ensure({ origin, loaderPath }, deps);
  await fs.stat(file);
  await assert.rejects(fs.stat(file + ".retiring"), { code: "ENOENT" });
  assert(state.loaded);
  assert.equal(state.calls.filter(([verb]) => verb === "bootstrap").length, 1);
});

test("a foreign plist or uncertain native lookup cannot authorize replacement or deletion", async t => {
  const state = await mac(t);
  await ensure({ origin, loaderPath }, state.deps);
  await fs.writeFile(state.file, "<plist>other</plist>");
  await assert.rejects(remove({ origin }, state.deps), { code: "SUBSCRIPTION_SCHEDULER_CONFLICT" });
  assert.equal(await fs.readFile(state.file, "utf8"), "<plist>other</plist>");
  assert(state.loaded);
  await assert.rejects(ensure({ origin, loaderPath }, {
    platform: "win32", systemRoot: "C:\\Windows", run: async () => { throw Error("private command line"); },
  }), { message: "SUBSCRIPTION_SCHEDULER_UNAVAILABLE" });
});

test("Windows Task Scheduler uses a constant script, current SID, headless launch and no force or stop", async () => {
  const calls = [];
  const deps = {
    platform: "win32", node: "C:\\Program Files\\node.exe", systemRoot: "C:\\Windows",
    run: async (binary, args, input) => {
      assert.equal(binary, "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe");
      assert.deepEqual(args.slice(0, -1), ["-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand"]);
      calls.push({ code: Buffer.from(args.at(-1), "base64").toString("utf16le"), ...JSON.parse(input) });
      return "ok";
    },
  };
  const loaderPath = "C:\\Мои программы & x\\loader.mjs";
  await ensure({ origin, loaderPath }, deps);
  await ensure({ origin: "https://fixture.invalid:8443", loaderPath }, deps);
  await remove({ origin }, deps);
  const [one, two, last] = calls;
  assert.equal(one.code, two.code);
  assert.equal(one.code, last.code);
  assert.equal(one.label, labelFor(origin));
  assert.notEqual(one.label, two.label);
  assert.equal(one.label, last.label);
  assert.equal(last.operation, "remove");
  assert.equal(last.arguments, undefined);
  assert.equal(one.launcher, "C:\\Windows\\System32\\conhost.exe");
  assert.equal(one.arguments, `--headless "${deps.node}" "${loaderPath}" "bridge" "subscription-drain" "--origin" "${origin}"`);
  assert.match(one.code, /GetCurrent\(\)\.User\.Value/u);
  for (const setting of ["LogonType = 3", "RunLevel = 0", "MultipleInstances = 2", "Interval = 'PT1M'", "ExecutionTimeLimit = 'PT0S'"]) {
    assert.ok(one.code.includes(setting));
  }
  assert.doesNotMatch(one.code, /\.Stop\(|-Force|Invoke-Expression|loader\.mjs|fixture\.invalid/iu);
});

test("a credential is never passed through scheduler arguments and unsupported platforms do not fake success", async () => {
  await assert.rejects(ensure({ origin: "https://secret@fixture.invalid", loaderPath }, {
    platform: "win32", run: () => assert.fail("no scheduler for this origin"),
  }), { code: "SUBSCRIPTION_SCHEDULER_UNAVAILABLE" });
  await assert.rejects(ensure({ origin, loaderPath }, { platform: "linux" }), { code: "SUBSCRIPTION_SCHEDULER_UNSUPPORTED" });
});

// Manual platform smoke only. A unique test name cannot collide with the real
// service. This loader records its own public argv, removes itself from inside
// the tick, then proves it was allowed to finish. No bridge, network or chat.
test("native disposable subscription timer fires and retires itself", {
  skip: process.env.TRELIO_SUBSCRIPTION_SCHEDULER_SMOKE !== "1", timeout: 150_000,
}, async t => {
  const home = await temp(t);
  const origin = "http://" + randomUUID() + ".localhost";
  const loaderPath = path.join(home, "тестовый loader.mjs");
  const receipt = path.join(home, "receipt.json");
  const moduleUrl = new URL("../host-runtime/scripts/trelio-subscription-scheduler.mjs", import.meta.url).href;
  await fs.writeFile(loaderPath, `
    import fs from "node:fs/promises";
    import { removeSubscriptionScheduler } from ${JSON.stringify(moduleUrl)};
    const args = process.argv.slice(2);
    const file = ${JSON.stringify(receipt)};
    if (args.at(-1) !== ${JSON.stringify(origin)}) throw Error("wrong origin");
    await removeSubscriptionScheduler({ origin: args.at(-1) });
    await new Promise(resolve => setTimeout(resolve, 1000));
    await fs.writeFile(file, JSON.stringify(args), { flag: "wx" });
  `);
  try {
    await ensure({ origin, loaderPath });
    await ensure({ origin, loaderPath });
    const deadline = Date.now() + 105_000;
    while (Date.now() < deadline && !await fs.stat(receipt).catch(() => null)) await delay(500);
    assert.deepEqual(JSON.parse(await fs.readFile(receipt, "utf8")), ["bridge", "subscription-drain", "--origin", origin]);
    if (process.platform === "darwin") {
      const file = path.join(os.homedir(), "Library", "LaunchAgents", labelFor(origin) + ".plist");
      for (let i = 0; i < 20 && await fs.stat(file + ".retiring").catch(() => null); i++) await delay(500);
      for (const candidate of [file, file + ".retiring"]) await assert.rejects(fs.stat(candidate), { code: "ENOENT" });
    }
  } finally {
    await remove({ origin });
  }
});
