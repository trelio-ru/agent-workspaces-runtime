import { lstat } from "node:fs/promises";
import path from "node:path";
import {
  readInstructionProtection,
  setInstructionProtection,
} from "../host-runtime/scripts/trelio-folder-protection.mjs";

// Only for roots owned by a disposable fixture. Some tests deliberately put
// a symlink at the target, or fail before the binding exists. Never follow a
// link or walk an opened Workspace to clear the fixture's root protection.
export async function unlockTestInstructions(root) {
  for (const target of ["AGENTS.md", "AGENTS.override.md"]) {
    const file = path.join(root, target);
    const entry = await lstat(file).catch(error => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (!entry?.isFile() || entry.nlink !== 1) continue;
    const protection = await readInstructionProtection(file);
    if (protection === "immutable" || protection === "read_only") {
      await setInstructionProtection(file, false);
    }
  }
}
