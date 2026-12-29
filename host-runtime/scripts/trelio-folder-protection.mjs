import childProcess from "node:child_process";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const execFile = promisify(childProcess.execFile);
const UF_IMMUTABLE = 0x00000002;
export const MAX_INSTRUCTION_FILE_BYTES = 256 * 1024;

// Node's stat has no Darwin st_flags. Pass the open file to the system
// utilities instead of resolving its name a second time. This also keeps
// local folder names out of the command line. No shell, privileged helper
// or system immutable flag is involved. A failed command is not a receipt.
const darwinFlags = (handle, change) => new Promise(resolve => {
  const [tool, args] = change === undefined
    ? ["/usr/bin/stat", ["-f", "%f", "/dev/fd/3"]]
    : ["/usr/bin/chflags", ["-h", change ? "uchg" : "nouchg", "/dev/fd/3"]];
  const child = childProcess.spawn(tool, args, {
    stdio: ["ignore", "pipe", "ignore", handle.fd], env: { LC_ALL: "C" },
  });
  let output = "";
  child.stdout.setEncoding("utf8").on("data", chunk => { output += chunk; });
  child.stdout.on("error", () => resolve(null));
  child.on("error", () => resolve(null));
  child.on("close", code => resolve(code === 0 ? output.trim() : null));
});

const sameSingleFile = (entry, opened) => entry.isFile() && entry.nlink === 1
  && entry.dev === opened.dev && entry.ino === opened.ino;

async function protectionStatus(handle, mode) {
  const writable = (mode & 0o222) !== 0;
  if (process.platform === "darwin") {
    const flags = await darwinFlags(handle);
    if (!flags || !/^\d+$/u.test(flags)) return writable ? "unavailable" : "read_only";
    if ((Number(flags) & UF_IMMUTABLE) !== 0) return "immutable";
  }
  return writable ? "writable" : "read_only";
}

async function changeProtection(filePath, handle, mode, protect) {
  if (process.platform === "darwin") {
    // Unlock only the owner flag. A file that was read-only independently
    // must stay that way. POSIX rename still works in a writable directory.
    await darwinFlags(handle, protect);
    if (!protect || await protectionStatus(handle, mode) === "immutable") return;
    // Volumes without BSD flags can still reject ordinary append/truncate.
  }
  if (process.platform === "win32") {
    // Windows uses the read-only attribute, including for rename-over.
    // /L acts on the link itself if a link races the last regular-file check.
    const systemRoot = process.env.SYSTEMROOT || process.env.SystemRoot || process.env.WINDIR || "C:\\Windows";
    if (!/^[a-z]:[\\/]/iu.test(systemRoot ?? "")) return;
    await execFile(path.win32.join(systemRoot, "System32", "attrib.exe"),
      [protect ? "+R" : "-R", filePath, "/L"],
      { windowsHide: true, env: { SystemRoot: systemRoot, PATH: "" } });
    return;
  }
  // Keep private files private. Restore only owner write permission.
  const permissions = mode & 0o777;
  await handle.chmod(protect ? permissions & ~0o222 : permissions | 0o200);
}

// A stale writer must neither unlock a new binding nor freeze a local edit.
// Read the exact opened inode, allowing one extra byte to detect growth
// without buffering an unbounded file if an editor is writing concurrently.
async function matchesSnapshot(handle, size, expectedSha256) {
  if (size > MAX_INSTRUCTION_FILE_BYTES) return false;
  const data = Buffer.alloc(size + 1);
  let length = 0;
  while (length < data.length) {
    const { bytesRead } = await handle.read(data, length, data.length - length, length);
    if (!bytesRead) break;
    length += bytesRead;
  }
  return length === size
    && createHash("sha256").update(data.subarray(0, size)).digest("hex") === expectedSha256;
}

// Metadata changes affect all names of one inode. Never lock or unlock a
// shared hardlink. Reconcile the open handle with the directory entry both
// before the operation and on read-back, including on Windows without
// O_NOFOLLOW. The caller owns target selection and the content CAS.
async function inspectProtection(filePath, filesystem, protect, expectedSha256) {
  try {
    const original = await filesystem.lstat(filePath);
    if (!original.isFile() || original.nlink !== 1) return "unavailable";
    const handle = await filesystem.open(filePath, constants.O_RDONLY
      | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    try {
      const opened = await handle.stat();
      if (!sameSingleFile(opened, original)) return "unavailable";
      let status = await protectionStatus(handle, opened.mode);
      if (expectedSha256 !== undefined && !await matchesSnapshot(handle, opened.size, expectedSha256)) {
        return "unavailable";
      }
      const protectedState = process.platform === "darwin" ? "immutable" : "read_only";
      if (protect !== undefined && status !== (protect ? protectedState : "writable")) {
        const current = await filesystem.lstat(filePath);
        if (!sameSingleFile(current, opened)) return "unavailable";
        await changeProtection(filePath, handle, current.mode, protect);
        status = await protectionStatus(handle, (await handle.stat()).mode);
      }
      return sameSingleFile(await filesystem.lstat(filePath), opened) ? status : "unavailable";
    } finally {
      await handle.close();
    }
  } catch {
    // A restricted or unsupported filesystem must not be reported protected.
    return "unavailable";
  }
}

export const readInstructionProtection = (filePath, filesystem = fs) =>
  inspectProtection(filePath, filesystem);

export const setInstructionProtection = (filePath, protect, filesystem = fs, expectedSha256) =>
  inspectProtection(filePath, filesystem, protect, expectedSha256);
