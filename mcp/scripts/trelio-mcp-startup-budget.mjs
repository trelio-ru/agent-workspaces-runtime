/**
 * Бюджет stable shell нужен ДО запуска подписанного runtime. Он не является
 * admission/доверенным временем: launcher может только сократить срок, но не
 * продлить его относительно начала Node. Ни payload, ни пути сюда не попадают.
 */
export const MCP_UPDATE_TIMEOUT_MS = 50_000;
export const MCP_LOCAL_STARTUP_TIMEOUT_MS = 60_000;
const cacheWindowMs = MCP_LOCAL_STARTUP_TIMEOUT_MS - MCP_UPDATE_TIMEOUT_MS;

const startupTimeout = (stage, timeoutMs) => {
  const diagnostic = {
    code: "TRELIO_MCP_STARTUP_TIMEOUT",
    operation: "mcp_startup",
    stage,
    timeoutKind: "total",
    timeoutMs,
  };
  return Object.assign(new Error(JSON.stringify(diagnostic)), { diagnostic });
};

export const createMcpStartupBudget = ({
  environment = process.env,
  now = Date.now,
  uptimeMs = process.uptime() * 1000,
} = {}) => {
  // process.uptime включает bootstrap Node и static imports loader-а. Новый
  // Date.now() внутри runHostRuntimeLoader раньше выдавал им бесплатное время.
  const observedNow = now();
  let startedAt = observedNow - Math.max(0, uptimeMs);
  const stamp = String(environment.TRELIO_MCP_LAUNCH_TIME || "");
  if (/^unix:\d{10}$/u.test(stamp)) {
    const seconds = Number(stamp.slice(5));
    if (Number.isSafeInteger(seconds) && seconds > 0) startedAt = Math.min(startedAt, seconds * 1000);
  } else {
    // %TIME% — cmd builtin: для отметки ДО выбора Node не запускаем ещё один
    // PowerShell. Даты/имена месяцев локализованы, поэтому передаём только
    // часы. Переход через полночь восстанавливаем как ближайшее прошлое время.
    const match = /^win-time:\s*(\d{1,2}):(\d{2}):(\d{2})[.,](\d{2})$/u.exec(stamp);
    if (match) {
      const [, hours, minutes, seconds, centiseconds] = match.map(Number);
      if (hours < 24 && minutes < 60 && seconds < 60) {
        const local = new Date(observedNow);
        local.setHours(hours, minutes, seconds, centiseconds * 10);
        if (local.getTime() > observedNow) local.setDate(local.getDate() - 1);
        startedAt = Math.min(startedAt, local.getTime());
      }
    }
  }

  const deadline = startedAt + MCP_LOCAL_STARTUP_TIMEOUT_MS;
  let lastCheck = startedAt;
  let expired;
  let cacheDeadline;
  return {
    startedAt,
    deadline,
    updateDeadline: startedAt + MCP_UPDATE_TIMEOUT_MS,
    check(stage) {
      // Обновление может перехватить ошибку и перейти к локальному fallback.
      // Сохраняем момент первого пропуска, иначе повторная проверка в том же
      // тике скроет паузу или сдвинет срок восстановления.
      if (expired) throw expired;
      const current = now();
      if (current < deadline) {
        lastCheck = current;
        return;
      }
      expired = startupTimeout(stage, MCP_LOCAL_STARTUP_TIMEOUT_MS);
      // На разных ОС часы процесса по-разному учитывают сон. Нам достаточно
      // наблюдаемого факта: между проверками пропало время как минимум целого
      // локального резерва и обычный запуск уже просрочен. Тот же случай
      // возможен до первого check, пока Node загружал модули.
      if (current - lastCheck >= cacheWindowMs) cacheDeadline = current + cacheWindowMs;
      throw expired;
    },
    cacheRecovery(error) {
      if (cacheDeadline === undefined || error !== expired) return;
      // Только повторное чтение с диска. У этого бюджета нет updateDeadline
      // и следующего восстановления. Просроченный выбор исполнять нельзя.
      return {
        check(stage) {
          if (now() >= cacheDeadline) throw startupTimeout(stage, cacheWindowMs);
        },
      };
    },
    trace(stage) {
      if (environment.TRELIO_MCP_STARTUP_TRACE !== "1") return;
      // Opt-in stderr не загрязняет MCP stdout и не раскрывает даже argv/env.
      process.stderr.write(`${JSON.stringify({
        type: "trelio_mcp_startup", stage, pid: process.pid,
        elapsedMs: Math.max(0, Math.round(now() - startedAt)),
      })}\n`);
    },
  };
};
