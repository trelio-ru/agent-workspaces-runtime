// Только операции чтения и постановка в штатную очередь Desktop. Сервер
// Fippo никогда не выбирает метод JSON-RPC, программу или её аргументы.
// Здесь нет login, resume, turn/start, обработчика согласований или takeover.
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { buildCodexEnvironment, resolveCodexExecutable } from "./trelio-codex-conversation.mjs";

const unavailable = () => new Error("OFFICE_CODEX_UNAVAILABLE");

// Один короткий stdio-клиент на команду. На следующем чтении Codex заново
// применит свою текущую учётную запись, включая смену пользователя Desktop.
// Разрешаем только штатный бинарник из пакета, не ищем codex в PATH проекта.
export async function withOfficeCodex(signal, operation, {
  environment = process.env, resolveExecutable = resolveCodexExecutable, spawnProcess = spawn,
} = {}) {
  const executable = await resolveExecutable({ CODEX_HOME: environment.CODEX_HOME }, { signal });
  if (!executable) throw unavailable();
  signal.throwIfAborted();
  // Переопределения относятся только к этому дочернему процессу. У него
  // нет причин обращаться к системной связке ключей для работы с историей.
  const child = spawnProcess(executable, ["app-server", "--listen", "stdio://",
    "-c", 'cli_auth_credentials_store="file"', "-c", 'mcp_oauth_credentials_store="file"'], {
    cwd: environment.HOME, env: buildCodexEnvironment(environment),
    stdio: ["pipe", "pipe", "ignore"], windowsHide: true, shell: false,
  });
  let pending;
  let sequence = 0;
  let failed = false;
  const lost = () => {
    failed = true;
    pending?.reject(unavailable());
  };
  const closed = new Promise(resolve => child.once("close", () => { lost(); resolve(); }));
  child.on("error", lost);
  child.stdin.on("error", lost);
  child.stdout.on("error", lost);
  signal.addEventListener("abort", lost, { once: true });

  function send(frame) {
    signal.throwIfAborted();
    if (failed || !child.stdin.writable) throw unavailable();
    child.stdin.write(JSON.stringify(frame) + "\n");
  }

  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  lines.on("error", lost);
  lines.on("close", lost);
  lines.on("line", line => {
    if (failed) return;
    try {
      const frame = JSON.parse(line);
      if (frame.method) {
        // Входящий id может совпасть с id запроса чтения. Ни один запрос
        // со стороны Codex не получает разрешение или данные от этого клиента.
        if (frame.id != null) send({ id: frame.id, error: { code: -32601, message: "Unsupported request" } });
      } else if (pending && frame.id === pending.id) {
        // Ошибки нативного процесса содержат пути и пользовательские данные.
        if (frame.error) pending.reject(unavailable());
        else pending.resolve(frame.result);
      }
    } catch { lost(); }
  });

  async function request(method, params) {
    try {
      return await new Promise((resolve, reject) => {
        pending = { id: ++sequence, resolve, reject };
        send({ id: pending.id, method, params });
      });
    } finally { pending = undefined; }
  }

  try {
    const init = await request("initialize", {
      clientInfo: { name: "fippo_office_chat", version: "1" }, capabilities: { experimentalApi: true },
    });
    // Старый протокол молча отбросит неподдерживаемый currentAccountOnly.
    // Не читать список без проверенного фильтра текущей учётной записи.
    const version = /^fippo_office_chat\/(\d+)\.(\d+)\./u.exec(init?.userAgent);
    if (!version || (Number(version[1]) === 0 && Number(version[2]) < 180)) throw unavailable();
    send({ method: "initialized", params: {} });
    return await operation(request);
  } finally {
    signal.removeEventListener("abort", lost);
    child.stdin.end();
    // Результат, подтверждённый queue/add, остаётся действительным при
    // затянувшемся завершении. Нельзя повторять запись при потере процесса.
    const timer = setTimeout(() => child.kill("SIGKILL"), 1_000);
    await closed;
    clearTimeout(timer);
  }
}
