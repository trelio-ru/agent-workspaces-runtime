import { readFile } from "node:fs/promises";

// Один набор файлов для установки с диска и перехода внутри подписанного
// пакета. В сборке это отдельный модуль данных, который esbuild встраивает
// в установщик. Запущенный пакет никогда не обращается к checkout разработчика.
export const MCP_BOOTSTRAP_FILES = [
  "trelio-host-runtime-loader.mjs",
  "trelio-host-runtime-shell.mjs",
  "trelio-host-runtime-download.mjs",
  "trelio-mcp-startup-budget.mjs",
];

export const readMcpBootstrap = () => Promise.all(MCP_BOOTSTRAP_FILES.map(async name => {
  const relative = "scripts/" + name;
  const source = await readFile(new URL("../../mcp/" + relative, import.meta.url), "utf8");
  // Git for Windows может развернуть LF в CRLF. Пакет и его отпечаток должны
  // совпадать с каноническими байтами Git на любой машине сборки.
  return [relative, Buffer.from(source.replaceAll("\r\n", "\n"))];
}));
