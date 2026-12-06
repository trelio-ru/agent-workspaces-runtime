import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";

const spawn = childProcess.spawn;

childProcess.spawn = function (command, args, options) {
  const child = spawn.call(this, command, args, options);
  if (command === process.execPath
    && args?.[0] === process.argv[1]
    && args[1] === "automatic-cleanup-worker") {
    // The test owns the bridge and its maintenance process. Keep this one
    // handle referenced so execFile waits for both before the fixture can
    // remove the home directory where the worker writes its lock and state.
    child.unref = () => child;
  }
  return child;
};

syncBuiltinESMExports();
