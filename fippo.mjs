// Публичная точка входа для всех клиентов. В checkout есть исходники
// рантайма, но исполнять разрешено только проверенный подписанный пакет.
// Режим имён не меняет хранилище авторизации существующих подключений.
import { runLoaderCli } from "./mcp/scripts/trelio-host-runtime-loader.mjs";

process.env.FIPPO_MCP_NAMES = "1";
await runLoaderCli();
