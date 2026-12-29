import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  MAX_INSTRUCTION_FILE_BYTES,
  readInstructionProtection,
  setInstructionProtection,
} from "../host-runtime/scripts/trelio-folder-protection.mjs";

const darwin = process.platform === "darwin";

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "fippo-instruction-flags-"));
  const file = path.join(root, "AGENTS.md");
  t.after(async () => {
    // Cleanup is independent of the implementation under test, even after
    // a failed assertion about the ability to remove the generated flag.
    for (const name of await fs.readdir(root)) {
      const entry = path.join(root, name);
      if (!(await fs.lstat(entry)).isFile()) continue;
      if (darwin) childProcess.execFileSync("/usr/bin/chflags", ["-h", "nouchg", entry]);
      if (process.platform === "win32") await fs.chmod(entry, 0o600);
    }
    await fs.rm(root, { recursive: true, force: true });
  });
  await fs.writeFile(file, "original", { mode: 0o600 });
  return { root, file, other: path.join(root, "other") };
}

test("a protected binding stays readable, rejects edits and permits an owner refresh", async t => {
  const { file, other } = await fixture(t);
  const expected = darwin ? "immutable" : "read_only";
  assert.equal(await readInstructionProtection(file), "writable");
  assert.equal(await setInstructionProtection(file, true), expected);
  assert.equal(await readInstructionProtection(file), expected);
  assert.equal(await setInstructionProtection(file, true), expected);
  await fs.writeFile(other, "new");
  // A privileged Linux CI process can write through any ordinary mode.
  if (darwin || process.getuid?.() !== 0) {
    await assert.rejects(fs.appendFile(file, "!"));
    await assert.rejects(fs.writeFile(file, "replacement"));
  }
  if (darwin) {
    await assert.rejects(fs.rename(other, file));
    await assert.rejects(fs.unlink(file));
  } else {
    assert.equal((await fs.stat(file)).mode & 0o222, 0);
  }
  assert.equal(await fs.readFile(file, "utf8"), "original");
  assert.equal(await setInstructionProtection(file, false), "writable");
  if (process.platform !== "win32") assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
  await fs.rename(other, file);
  assert.equal(await fs.readFile(file, "utf8"), "new");
});

test("instruction flags never affect a hardlink, symlink, directory or replaced file", async t => {
  const { root, file, other } = await fixture(t);
  const refuse = async target => {
    assert.equal(await readInstructionProtection(target), "unavailable");
    assert.equal(await setInstructionProtection(target, true), "unavailable");
    assert.equal(await setInstructionProtection(target, false), "unavailable");
  };
  await refuse(root);
  await refuse(other);
  await fs.link(file, other);
  await refuse(file);
  await fs.unlink(other);
  if (process.platform !== "win32") {
    await fs.symlink(file, other);
    await refuse(other);
    await fs.unlink(other);
  }
  assert.equal(await readInstructionProtection(file), "writable");
  const racing = {
    ...fs,
    open: async (...args) => {
      await fs.rename(file, other);
      await fs.writeFile(file, "intervening edit");
      return fs.open(...args);
    },
  };
  assert.equal(await setInstructionProtection(file, true, racing), "unavailable");
  assert.equal(await readInstructionProtection(file), "writable");
  assert.equal(await readInstructionProtection(other), "writable");
});

test("Darwin unlock preserves an independent read-only mode", { skip: !darwin }, async t => {
  const { file } = await fixture(t);
  await fs.chmod(file, 0o400);
  assert.equal(await setInstructionProtection(file, true), "immutable");
  assert.equal(await setInstructionProtection(file, false), "read_only");
  assert.equal((await fs.stat(file)).mode & 0o777, 0o400);
});

test("Darwin reports the weaker mode on a volume refusing uchg", { skip: !darwin }, async t => {
  const { file } = await fixture(t);
  const spawn = childProcess.spawn;
  const mock = t.mock.method(childProcess, "spawn", (command, args, options) => {
    if (command === "/usr/bin/chflags") return spawn("/usr/bin/false", [], options);
    return spawn(command, args, options);
  });
  try {
    assert.equal(await setInstructionProtection(file, true), "read_only");
    assert.equal(await readInstructionProtection(file), "read_only");
    assert.equal((await fs.stat(file)).mode & 0o777, 0o400);
  } finally { mock.mock.restore(); }
});

test("only the reviewed bytes can be locked or unlocked, up to the instruction file limit", async t => {
  const { file } = await fixture(t);
  const expected = darwin ? "immutable" : "read_only";
  const hash = data => createHash("sha256").update(data).digest("hex");
  const protect = (enabled, expectedBytes) => setInstructionProtection(file, enabled, fs, hash(expectedBytes));
  const bytes = Buffer.alloc(MAX_INSTRUCTION_FILE_BYTES, 0x61);
  await fs.writeFile(file, bytes);
  assert.equal(await protect(true, "original"), "unavailable");
  assert.equal(await readInstructionProtection(file), "writable");
  assert.equal(await protect(true, bytes), expected);
  assert.equal(await protect(false, "original"), "unavailable");
  assert.equal(await readInstructionProtection(file), expected);
  assert.equal(await protect(false, bytes), "writable");
  const larger = Buffer.concat([bytes, Buffer.from("!")]);
  await fs.writeFile(file, larger);
  assert.equal(await protect(true, larger), "unavailable");
  assert.equal(await readInstructionProtection(file), "writable");
});
