import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Только для тестов чтения старых регистраций. Клиент мог сохранить команды
// hooks версии 3.3.4 до перехода на MCP. Временный профиль воспроизводит
// их ABI, без каталога, навыков, сетевого checkout и установки в клиент.
const legacy = fileURLToPath(new URL("./fixtures/legacy-hooks/", import.meta.url));
export const pluginDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "fippo-legacy-contract-"));
process.on("exit", () => fs.rmSync(pluginDirectory, { recursive: true, force: true, maxRetries: 3 }));
for (const name of [".codex-plugin", ".claude-plugin", "hooks", "scripts"]) {
  fs.mkdirSync(path.join(pluginDirectory, name));
}
const lane = profile => ({
  command: "./scripts/launch-trelio-node",
  args: ["./scripts/trelio-host-runtime-loader.mjs", "mcp", "--codex", profile],
  startup_timeout_sec: 120,
});
const identity = { name: "trelio-agent-workspaces", version: "3.3.4" };
fs.writeFileSync(path.join(pluginDirectory, ".codex-plugin/plugin.json"), JSON.stringify({
  ...identity, hooks: { hooks: {} }, mcpServers: {
    "trelio-runtime": lane("remote"), "trelio-runtime-local": lane("local"),
  },
}));
fs.writeFileSync(path.join(pluginDirectory, ".claude-plugin/plugin.json"), JSON.stringify(identity));
fs.copyFileSync(path.join(legacy, "hooks.json"), path.join(pluginDirectory, "hooks/hooks.json"));
for (const name of ["launch-trelio-node", "launch-trelio-node.cmd", "resolve-node.ps1"]) {
  fs.copyFileSync(path.join(legacy, name), path.join(pluginDirectory, "scripts", name));
}
// Даже вызов старого контракта проверяет текущий загрузчик из этого дерева.
fs.cpSync(fileURLToPath(new URL("../mcp/scripts/", import.meta.url)),
  path.join(pluginDirectory, "scripts"), { recursive: true });
