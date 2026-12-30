/**
 * Built-in browser transport. Only value-free preflight can select a fallback.
 * After consume the selected native process receives values through its private
 * stdin pipe exactly once. Neither native diagnostics nor arbitrary exceptions
 * are copied into tool output. This is not a vault against other same-user code.
 */
import { parseSecretControls } from "./trelio-browser-policy.mjs";
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { rememberDiagnosticDetail } from "./trelio-diagnostic-observation.mjs";
import { trelioCallSignal, waitWithinTrelioCall, withTrelioCallBudget } from "./trelio-hook-private-session.mjs";
import {
  normalizeSecretBrowserTarget,
  normalizeSecretBrowserFieldSelector,
  prepareSecretBrowserFill,
  SecretBrowserFillError,
} from "./trelio-secret-browser.mjs";

const SOURCE_DIRECTORY = fileURLToPath(new URL("./native-secret-browser/", import.meta.url));
const MAX_PROTOCOL_BYTES = 8 * 1024 * 1024;
const MACOS_COMMAND_LINE_TOOLS_DIRECTORY = "/Library/Developer/CommandLineTools";
const NATIVE_UNAVAILABLE = new Set([
  "platform_unsupported", "client_unsupported", "helper_unavailable",
  "access_required", "application_unavailable", "accessibility_unavailable",
  "backend_unavailable",
]);
const NATIVE_PREFLIGHT_CHROME_RETRY = new Set(["target_url_changed", "field_not_found"]);
const NATIVE_PREFLIGHT_ATTEMPTS = 3;
// A cold native build and a browser launch can exceed the generic MCP
// minute. The exact browser operation has its own bound, with part reserved
// for child startup, cleanup and delivery. Both transports share ONE
// value-free preparation clock and cannot restart it during fallback.
export const BROWSER_FILL_CALL_BUDGET_MS = 120_000;
const BROWSER_PREFLIGHT_TIMEOUT_MS = BROWSER_FILL_CALL_BUDGET_MS - 30_000;
const PREFLIGHT_TIMEOUT_STEPS = new Map([
  ["run_context", "подготовить контекст Agent Run"],
  ["grant_context", "прочитать контекст одноразового разрешения"],
  ["native_helper", "подготовить нативный браузерный помощник"],
  ["native_document", "проверить исходную вкладку и поля входа"],
  ["chrome_profile", "подключить выделенный профиль Chrome"],
  ["chrome_document", "открыть страницу и проверить поля в выделенном Chrome"],
]);

export const secretBrowserPreflightTimeoutMessage = (phase) => {
  const step = PREFLIGHT_TIMEOUT_STEPS.get(phase);
  return step ? `Fippo не успел ${step}. Секрет в этой попытке не запрашивался.` : null;
};

export const withSecretBrowserPreflight = async (prepare, timeoutMs = BROWSER_PREFLIGHT_TIMEOUT_MS) => {
  let phase = "run_context";
  return withTrelioCallBudget(async () => {
    const result = await prepare((nextPhase) => {
      trelioCallSignal()?.throwIfAborted();
      phase = nextPhase;
    });
    // A non-cooperative preparation may return a handle after cancellation.
    // Dispose that handle without allowing the caller to reach consume.
    const signal = trelioCallSignal();
    if (signal?.aborted) {
      await result.browserSession.close();
      throw signal.reason;
    }
    return result;
  }, {
    timeoutMs,
    timeoutError: () => rememberDiagnosticDetail(Object.assign(
      new SecretBrowserFillError(secretBrowserPreflightTimeoutMessage(phase), "timeout"),
      { preflight: true, phase },
    ), { kind: "browser", stage: "preflight", reason: "timeout" }),
  });
};
const nativeApplicationKind = (reply) => {
  if (reply?.application === undefined) return undefined;
  if (reply.status !== "ready" || !["client", "chrome"].includes(reply.application)) {
    throw new SecretBrowserFillError("Некорректный тип native browser.");
  }
  return reply.application;
};

// The responsible macOS app is independent of the destination window. Only
// translate the helper's closed vocabulary, never its process name or path.
const ACCESS_OWNERS = new Map([
  ["codex", "Codex"], ["chatgpt", "ChatGPT"], ["claude", "Claude"], ["terminal", "Терминал (Terminal)"],
]);
const accessRequiredHint = (owner) => {
  const application = ACCESS_OWNERS.get(owner);
  const guidance = application
    ? `Включите доступ для «${application}». Если приложения нет в списке, добавьте его кнопкой «+».`
    : "Определить приложение не удалось. Сверьте его имя с запросом macOS на доступ. Если запроса нет, не выдавайте доступ наугад.";
  return "Для защищённого заполнения полей не хватает разрешения macOS. Откройте «Системные настройки» → «Конфиденциальность и безопасность» → «Универсальный доступ». "
    + guidance + " После изменения повторите диагностику Fippo из того же приложения.";
};

const NATIVE_TRAVERSAL_STAGES = new Set(["document_discovery", "frame_discovery", "field_resolution", "activation_resolution"]);
const NATIVE_TRAVERSAL_LIMITS = new Set(["node_count", "deadline"]);
// The same public reason covers several native targets. Only a fixed label,
// never helper prose, a selector or an AX/UIA attribute, enters the error.
const AMBIGUOUS_TARGETS = new Map([
  ["tab", "вкладку"], ["frame", "вложенный фрейм"], ["field", "поле"], ["button", "кнопку"],
]);
const nativeTraversalDiagnostic = (reply) => {
  if (reply?.diagnostic === undefined) return null;
  const diagnostic = reply.diagnostic;
  if (reply.status === "failed" && reply.reasonCode === "field_ambiguous"
    && diagnostic && Object.keys(diagnostic).join(",") === "stage" && AMBIGUOUS_TARGETS.has(diagnostic.stage)) {
    return diagnostic;
  }
  if (reply.status !== "failed" || reply.reasonCode !== "timeout" || !diagnostic || Array.isArray(diagnostic)
    || typeof diagnostic !== "object" || Object.keys(diagnostic).sort().join(",") !== "limit,stage"
    || !NATIVE_TRAVERSAL_STAGES.has(diagnostic.stage) || !NATIVE_TRAVERSAL_LIMITS.has(diagnostic.limit)) {
    throw new SecretBrowserFillError("Некорректная закрытая диагностика native обхода.");
  }
  return diagnostic;
};

const nativeDocumentRecoveryHint = (canRetrySameTab) => {
  if (!canRetrySameTab) {
    return "Не повторяйте действие с activation автоматически. Сначала проверьте исходную вкладку без чтения значений полей.";
  }
  // An extension tab handle can see a page while the native helper cannot.
  // Require a new observation of the original native window before another
  // preflight. This guidance cannot admit a new tab or authorize replay after fill.
  return "Проверьте уже открытую исходную вкладку через нативное управление окном браузера. "
    + "Для Chrome на macOS чтение вкладки через расширение само по себе не подтверждает, что страницу видно через Accessibility. "
    + "Для выбора фоновой вкладки Chrome на Mac нужен доступ к Chrome в разделе «Конфиденциальность и безопасность» → «Автоматизация». "
    + "Если нативное управление через клиент недоступно, попросите показать ту же вкладку в окне браузера. "
    + "Повторите проверку один раз, только если страница теперь видна в исходном окне и её точный адрес совпадает. "
    + "Сохраните исходную вкладку и профиль, не считывайте значения полей.";
};

export class EmbeddedBrowserUnavailable extends SecretBrowserFillError {
  constructor(nativeReason, { canRetrySameTab = false, accessOwner } = {}) {
    const reason = NATIVE_UNAVAILABLE.has(nativeReason) ? nativeReason : "helper_unavailable";
    // These value-free explanations distinguish missing Run provenance from
    // an unsupported browser. Never copy native diagnostics, URLs or DOM data.
    const hint = reason === "client_unsupported"
      ? " В Agent Run нет поддерживаемого hook-verified клиента Codex/Claude Code; проверьте runtime identity Run."
      : reason === "accessibility_unavailable"
        ? " Native helper не видит пригодное дерево исходной вкладки; это не отказ системного разрешения Accessibility. "
          + "Секрет ещё не запрошен, grant не израсходован этой попыткой. "
          + nativeDocumentRecoveryHint(canRetrySameTab)
        : "";
    const message = reason === "access_required"
      ? accessRequiredHint(accessOwner) + " Секрет не запрошен (access_required)."
      : "Встроенный browser transport недоступен: " + reason + "." + hint;
    super(message, "browser_unavailable");
    this.nativeReason = reason;
  }
}

export const normalizeSecretBrowserMode = (value = "auto") => {
  if (!["auto", "embedded", "chrome"].includes(value)) {
    throw new SecretBrowserFillError("Browser mode должен быть auto, embedded или chrome.");
  }
  return value;
};

// The background profile is intentionally separate from every ordinary CUA
// browser. Return only a validated target identity and the fixed local profile
// path after a successful fill: neither contains a credential or CDP endpoint.
// A missing/invalid identity must never suggest attaching to a guessed tab.
export const describeBackgroundSecretBrowserContinuation = (session) => {
  if (!session?.background || !path.isAbsolute(session.profileDirectory || "")
    || !/^[0-9a-f]{32}$/iu.test(session.targetId || "")) return null;
  return `Для продолжения в той же фоновой сессии: profileDirectory=${JSON.stringify(session.profileDirectory)}, targetId=${session.targetId}. Если нет выбранного Agent Skill для сайта и локальный browser route разрешён, подключитесь к DevToolsActivePort только этого профиля и этому exact targetId; проверьте состояние входа там. Обычная вкладка Codex/Chrome использует другой профиль. Не считывайте значения полей входа, cookies или storage и не повторяйте grant по виду другой вкладки.`;
};

// AXDOMIdentifier / UIA AutomationId are DOM ids. Do not approximate CSS via
// labels, focus or keystrokes: a broad selector could silently select another
// field. Unsupported syntax is a capability miss before any checkout.
export const nativeIdFromSecretSelector = (selector) => {
  const value = normalizeSecretBrowserFieldSelector(selector);
  const hash = /^#([A-Za-z_][A-Za-z0-9_-]*)$/u.exec(value);
  const attribute = /^\[id=(["'])([A-Za-z_][A-Za-z0-9_.:-]*)\1\]$/u.exec(value);
  if (!hash && !attribute) {
    throw new SecretBrowserFillError(
      'Native activation, fields and submit require exact #id or [id="..."] selectors.',
      "field_selector_invalid",
    );
  }
  return hash?.[1] ?? attribute[2];
};

// These are the only id-less DOM selectors admitted by the backend. A name
// cannot be inferred from AX/UIA labels or field order: use the existing DOM
// transport before checkout instead. Password inputs have an exact native
// secure-edit role, whose uniqueness and object identity the helper verifies.
export const isNamedSecretBrowserSelector = (selector) => (
  /^(?:(?:input|textarea|button))?\[name=(["'])[A-Za-z_][A-Za-z0-9_.:-]{0,127}\1\]$/u.test(normalizeSecretBrowserFieldSelector(selector))
);
export const nativeFieldFromSecretSelector = (selector) => {
  const controls = parseSecretControls(selector);
  if (controls) return { controls };
  return /^input\[type=(?:"password"|'password'|password)\]$/u.test(normalizeSecretBrowserFieldSelector(selector))
    ? { passwordInput: true }
    : { id: nativeIdFromSecretSelector(selector) };
};

export const browserFillBinding = (context) => {
  if (!context || context.deliveryMode !== "browser" || context.executable !== "trelio-workspace"
    || !Array.isArray(context.fieldKeys) || context.fieldKeys.length < 1
    || context.fieldKeys.some((key) => !/^[a-z][a-z0-9_]{0,63}$/u.test(key))
    || new Set(context.fieldKeys).size !== context.fieldKeys.length
    || context.holder !== undefined
    || !/^[0-9a-f]{64}$/u.test(context.targetUrlSha256 || "")) {
    throw new SecretBrowserFillError("Некорректный browser-fill context.");
  }
  const steps = context.browserSteps;
  const seen = new Set();
  if (!Array.isArray(steps) || steps.length < 1 || steps.length > 10) {
    throw new SecretBrowserFillError("Некорректный browser-fill context.");
  }
  const normalized = steps.map((step) => {
    const url = new URL(step.targetOrigin);
    if (url.protocol !== "https:" || url.origin !== step.targetOrigin
      || !/^[0-9a-f]{64}$/u.test(step.targetUrlSha256 || "")
      || !Array.isArray(step.fields) || !step.fields.length) {
      throw new SecretBrowserFillError("Некорректный browser step.");
    }
    // This witness is meaningful only for one top-level managed document.
    // Preserve it across preflight/consume equality and keep marked plans
    // out of native tab selection and separate Chrome profiles.
    const { observedFrameSha256, privateTarget } = step;
    if (privateTarget !== undefined && (privateTarget !== true || context.holder !== undefined
      || steps.length !== 1 || observedFrameSha256 !== undefined || step.frames !== undefined
      || step.activationSelector !== undefined || step.submitSelector !== undefined)) {
      throw new SecretBrowserFillError("Invalid private browser address.");
    }
    if (observedFrameSha256 !== undefined && (typeof observedFrameSha256 !== 'string'
      || !/^[0-9a-f]{64}$/u.test(observedFrameSha256) || steps.length !== 1 || step.frames || step.activationSelector)) {
      throw new SecretBrowserFillError("Invalid managed browser observation.");
    }
    const fields = step.fields.map(({ fieldKey, selector, accessibleName }) => {
      if (!context.fieldKeys.includes(fieldKey) || seen.has(fieldKey)) {
        throw new SecretBrowserFillError("Browser step не совпадает с полями grant.");
      }
      seen.add(fieldKey);
      if ((selector === undefined) === (accessibleName === undefined)) throw new SecretBrowserFillError("Browser field requires exactly one locator.");
      if (accessibleName !== undefined) {
        if (typeof accessibleName !== "string" || !accessibleName || accessibleName.length > 120
          || accessibleName !== accessibleName.trim().normalize("NFC") || /[\0-\x1f\x7f]/u.test(accessibleName))
          throw new SecretBrowserFillError("Invalid native accessible name.", "field_selector_invalid");
        return { fieldKey, accessibleName };
      }
      const locator = normalizeSecretBrowserFieldSelector(selector);
      try {
        if (parseSecretControls(locator) && (steps.length !== 1 || step.activationSelector || step.submitSelector))
          throw Error("unexpected_transition");
      } catch {
        throw new SecretBrowserFillError("Invalid observed control plan.", "field_selector_invalid");
      }
      return { fieldKey, selector: locator };
    });
    if (new Set(fields.map((field) => field.selector !== undefined ? "selector:" + field.selector : "name:" + field.accessibleName)).size !== fields.length) {
      throw new SecretBrowserFillError("Несколько secret fields назначены одному browser field.", "field_ambiguous");
    }
    if (step.frames !== undefined && (!Array.isArray(step.frames) || !step.frames.length || step.frames.length > 4))
      throw new SecretBrowserFillError("Invalid bound frame path.");
    const frames = step.frames?.map(frame => {
      const origin = new URL(frame.targetOrigin);
      if (origin.protocol !== "https:" || origin.origin !== frame.targetOrigin || origin.origin !== step.targetOrigin || !/^[0-9a-f]{64}$/u.test(frame.targetUrlSha256 || ""))
        throw new SecretBrowserFillError("Invalid bound frame target.", "target_origin_changed");
      return { targetOrigin: frame.targetOrigin, targetUrlSha256: frame.targetUrlSha256 };
    });
    return {
      targetOrigin: step.targetOrigin,
      targetUrlSha256: step.targetUrlSha256,
      ...(privateTarget === true ? { privateTarget } : {}),
      ...(observedFrameSha256 === undefined ? {} : { observedFrameSha256 }),
      ...(frames ? { frames } : {}),
      fields,
      ...(step.activationSelector
        ? { activationSelector: normalizeSecretBrowserFieldSelector(step.activationSelector) }
        : {}),
      ...(step.submitSelector ? { submitSelector: normalizeSecretBrowserFieldSelector(step.submitSelector) } : {}),
    };
  });
  if (seen.size !== context.fieldKeys.length || normalized[0].targetOrigin !== context.targetOrigin
    || normalized[0].targetUrlSha256 !== context.targetUrlSha256) {
    throw new SecretBrowserFillError("Browser context не совпадает с grant.");
  }
  return {
    grantId: context.grantId, runId: context.runId, secretVersion: context.secretVersion,
    deliveryMode: context.deliveryMode, executable: context.executable,
    fieldKeys: context.fieldKeys, clientFamily: context.clientFamily ?? null,
    ...({}),
    targetOrigin: context.targetOrigin, targetUrlSha256: context.targetUrlSha256,
    browserSteps: normalized,
  };
};

export const assertBrowserFillBindingUnchanged = (expected, actual) => {
  if (JSON.stringify(browserFillBinding(expected)) !== JSON.stringify(browserFillBinding(actual))) {
    throw new SecretBrowserFillError("Browser grant изменился после preflight. Не повторяйте выдачу.");
  }
};

const safeNativeEnvironment = (platform) => {
  if (platform === "win32") {
    const systemRoot = process.env.SystemRoot || "C:\\Windows";
    if (!/^[a-z]:\\Windows$/iu.test(systemRoot)) throw new EmbeddedBrowserUnavailable("helper_unavailable");
    return { SystemRoot: systemRoot, WINDIR: systemRoot, PATH: path.win32.join(systemRoot, "System32") };
  }
  return { PATH: "/usr/bin:/bin:/usr/sbin:/sbin", LANG: "en_US.UTF-8" };
};

const runCompiler = (executable, args, options) => new Promise((resolve, reject) => {
  // Compiler output can contain source snippets/paths; runtime diagnostics are
  // intentionally fixed. The build itself never receives any credential.
  const signal = trelioCallSignal();
  signal?.throwIfAborted();
  const child = spawn(executable, args, { ...options, signal, shell: false, stdio: "ignore", windowsHide: true });
  let failed = false;
  const timer = setTimeout(() => { failed = true; child.kill(); }, 60_000);
  child.once("error", () => { failed = true; });
  // Wait for the compiler to close before removing its private build tree.
  // Abort can emit an error while the process is still releasing its files.
  child.once("close", (code) => {
    clearTimeout(timer);
    !failed && code === 0 ? resolve() : reject(new EmbeddedBrowserUnavailable("helper_unavailable"));
  });
});

const compileMacOsNativeSecretBrowser = async ({ sourceFile, temporary, env, cwd }) => {
  // Cold Swift optimization can exhaust most of an interactive login budget.
  // This helper spends most of its time in OS Accessibility calls. Preserve
  // the exact source and system compiler while avoiding the optimizer here.
  const args = ["-Onone", sourceFile, "-o", temporary];
  try {
    await runCompiler("/usr/bin/swiftc", args, { env, cwd });
    return;
  } catch {
    // `/usr/bin/swiftc` follows the active Xcode selected by xcode-select and
    // refuses to run while a newly installed full Xcode waits for its licence.
    // An independently installed Command Line Tools toolchain is still a valid
    // system compiler. Use only its fixed Apple-owned paths and explicit SDK;
    // never fall back to PATH, Homebrew or a downloaded executable.
    const compiler = path.join(MACOS_COMMAND_LINE_TOOLS_DIRECTORY, "usr/bin/swiftc");
    const sdk = path.join(MACOS_COMMAND_LINE_TOOLS_DIRECTORY, "SDKs/MacOSX.sdk");
    await runCompiler(compiler, args, {
      env: { ...env, SDKROOT: sdk },
      cwd,
    });
  }
};

const regularPrivateFile = async (file, platform) => {
  const stat = await fs.lstat(file);
  if (!stat.isFile() || stat.isSymbolicLink() || (platform !== "win32" && (stat.mode & 0o077))) {
    throw new SecretBrowserFillError("Нативный browser helper имеет небезопасные права.");
  }
};

// A source-addressed build avoids binaries inside plugin/workspace directories.
// Build products inherit the existing bridge owner-only ACL. No downloads, PATH
// compilers, elevated process or automatic Accessibility permission changes.
export const buildNativeSecretBrowserHelper = async ({
  directory, ensurePrivateDirectory, platform = process.platform,
}) => {
  if (!["darwin", "win32"].includes(platform)) throw new EmbeddedBrowserUnavailable("platform_unsupported");
  const sourceName = platform === "darwin" ? "SecretBrowser.swift" : "SecretBrowser.cs";
  const sourceBytes = await fs.readFile(path.join(SOURCE_DIRECTORY, sourceName));
  const buildAbi = platform === "darwin" ? "-v3-Onone" : "-v2";
  const digest = createHash("sha256").update(sourceBytes).update(platform + process.arch + buildAbi).digest("hex");
  await ensurePrivateDirectory(directory);
  const buildDirectory = path.join(directory, digest);
  await ensurePrivateDirectory(buildDirectory);
  const executable = path.join(buildDirectory, platform === "darwin" ? "TrelioSecretBrowser" : "TrelioSecretBrowser.exe");
  const manifest = path.join(buildDirectory, "build.json");
  try {
    await regularPrivateFile(executable, platform);
    await regularPrivateFile(manifest, platform);
    const expected = JSON.parse(await fs.readFile(manifest, "utf8"));
    const actual = createHash("sha256").update(await fs.readFile(executable)).digest("hex");
    if (expected.source !== digest || expected.binary !== actual) throw new SecretBrowserFillError("Нативный browser helper изменён.");
    return executable;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }

  // Independent sessions may build the same source. A contender can fall back
  // before checkout; it must never execute another process's partial output.
  const lock = path.join(buildDirectory, "build.lock");
  try { await fs.mkdir(lock, { mode: 0o700 }); }
  catch { throw new EmbeddedBrowserUnavailable("helper_unavailable"); }
  // csc derives AssemblyName from the output basename. Keep it stable while
  // building atomically in a private temporary directory; renaming a UUID.exe
  // would leave a different internal assembly identity in the final helper.
  const temporaryDirectory = path.join(buildDirectory, "build-" + randomUUID());
  const temporary = path.join(temporaryDirectory, path.basename(executable));
  try {
    await ensurePrivateDirectory(temporaryDirectory);
    const env = safeNativeEnvironment(platform);
    const sourceFile = path.join(SOURCE_DIRECTORY, sourceName);
    if (platform === "darwin") {
      await compileMacOsNativeSecretBrowser({
        sourceFile,
        temporary,
        env,
        cwd: buildDirectory,
      });
    } else {
      const framework = path.win32.join(env.SystemRoot, "Microsoft.NET", "Framework64", "v4.0.30319");
      const compiler = path.win32.join(framework, "csc.exe");
      await runCompiler(compiler, [
        "/nologo", "/optimize+", "/target:exe", "/out:" + temporary,
        "/reference:" + path.win32.join(framework, "WPF", "UIAutomationClient.dll"),
        "/reference:" + path.win32.join(framework, "WPF", "UIAutomationTypes.dll"),
        "/reference:" + path.win32.join(framework, "WPF", "WindowsBase.dll"),
        "/reference:System.Web.Extensions.dll", sourceFile,
      ], { env, cwd: buildDirectory });
    }
    await fs.chmod(temporary, 0o700);
    await fs.rename(temporary, executable);
    const binary = createHash("sha256").update(await fs.readFile(executable)).digest("hex");
    await fs.writeFile(manifest, JSON.stringify({ source: digest, binary }) + "\n", { mode: 0o600, flag: "wx" });
    return executable;
  } finally {
    await fs.rm(temporaryDirectory, { recursive: true, force: true });
    await fs.rm(lock, { recursive: true, force: true });
  }
};

export const openNativeSecretBrowserChannel = ({ executable, platform = process.platform, timeoutMs = 60_000 }) => {
  const signal = trelioCallSignal();
  signal?.throwIfAborted();
  const child = spawn(executable, [], {
    env: safeNativeEnvironment(platform), signal, shell: false, windowsHide: true, stdio: ["pipe", "pipe", "ignore"],
  });
  const exited = new Promise((resolve) => child.once("close", resolve));
  let pending = null;
  let buffer = "";
  let closed = false;
  const fail = () => {
    const reject = pending?.reject;
    clearTimeout(pending?.timer);
    pending = null;
    closed = true;
    child.kill();
    reject?.(new SecretBrowserFillError("Нативный browser transport прерван.", "adapter_error"));
  };
  child.on("error", fail);
  child.on("exit", fail);
  child.stdin.on("error", fail);
  child.stdout.on("data", (chunk) => {
    buffer += chunk.toString("utf8");
    if (buffer.length > 4096) return fail();
    const end = buffer.indexOf("\n");
    if (end < 0) return;
    const line = buffer.slice(0, end);
    buffer = buffer.slice(end + 1);
    if (!pending || buffer.length) return fail();
    let reply;
    try { reply = JSON.parse(line); } catch { return fail(); }
    // The permission owner is only meaningful for the dedicated probe or
    // an explicit AX refusal. Never accept it as the chosen browser.
    // No arbitrary child detail is reflected into a tool error or audit event.
    if (!reply || Object.keys(reply).some((key) => !["status", "reasonCode", "diagnostic", "application", "accessOwner", "tabSelectionAttempted"].includes(key))) return fail();
    if (reply.tabSelectionAttempted !== undefined && (reply.tabSelectionAttempted !== true
      || !["failed", "unavailable"].includes(reply.status) || pending.command !== "prepare" || platform !== "darwin")) return fail();
    if (reply.accessOwner !== undefined && (!ACCESS_OWNERS.has(reply.accessOwner)
      || !(reply.status === "granted" || (reply.status === "unavailable" && reply.reasonCode === "access_required")))) return fail();
    try { nativeTraversalDiagnostic(reply); nativeApplicationKind(reply); } catch { return fail(); }
    const { resolve, timer } = pending;
    pending = null;
    clearTimeout(timer);
    resolve(reply);
  });
  return {
    request: (payload) => new Promise((resolve, reject) => {
      trelioCallSignal()?.throwIfAborted();
      if (closed || pending) return reject(new SecretBrowserFillError("Нативный browser transport закрыт."));
      const message = JSON.stringify(payload) + "\n";
      if (Buffer.byteLength(message) > MAX_PROTOCOL_BYTES) return reject(new SecretBrowserFillError("Browser request превышает лимит."));
      pending = { resolve, reject, command: payload.command, timer: setTimeout(fail, timeoutMs) };
      child.stdin.write(message);
    }),
    close: () => { fail(); return exited; },
  };
};

// Run the exact same helper as the fill. A probe in another executable or
// outside the launching app can have different macOS privacy permissions.
// It receives no browser target, Run, grant or fields. Build failures and
// interrupted replies cannot establish that the user denied permission.
export const diagnoseSecretBrowserAccessibility = async ({
  directory, ensurePrivateDirectory, signal,
  buildHelper = buildNativeSecretBrowserHelper, openChannel = openNativeSecretBrowserChannel,
}) => {
  const unchecked = { status: "not_checked", reasonCode: "helper_unavailable" };
  try {
    return await withTrelioCallBudget(async () => {
      const executable = await buildHelper({ directory, ensurePrivateDirectory, platform: "darwin" });
      const channel = openChannel({ executable, platform: "darwin" });
      try {
        const reply = await channel.request({ command: "check_accessibility" });
        const application = ACCESS_OWNERS.get(reply.accessOwner) ?? null;
        if (reply.status === "granted") return { status: "granted", application };
        if (reply.status === "unavailable" && reply.reasonCode === "access_required") {
          return { status: "access_required", application, nextStep: accessRequiredHint(reply.accessOwner) };
        }
        return unchecked;
      } finally {
        await channel.close();
      }
    }, { signal, timeoutMs: BROWSER_PREFLIGHT_TIMEOUT_MS });
  } catch {
    trelioCallSignal(signal)?.throwIfAborted();
    return unchecked;
  }
};

const prepareSecretBrowserSessionInternal = async ({
  context, targetUrl, mode = "auto", directory, ensurePrivateDirectory,
  profileDirectory, platform = process.platform, buildHelper = buildNativeSecretBrowserHelper,
  openChannel = openNativeSecretBrowserChannel,
  prepareChrome = prepareSecretBrowserFill,
  prepareManaged,
  onPreflightPhase,
}) => {
  mode = normalizeSecretBrowserMode(mode);
  const privateTarget = context?.browserSteps?.[0]?.privateTarget === true;
  if (privateTarget && (prepareManaged || mode !== "embedded" || targetUrl !== undefined)) {
    throw new SecretBrowserFillError("A private address requires its original native tab and no raw URL.", "target_url_changed");
  }
  if (prepareManaged && mode === "auto") {
    // A known owned browser must pass its own exact-document preflight. Its
    // refusal propagates. Only absence of a managed worker uses the legacy
    // native selection for an independently opened browser.
    const managed = await prepareManaged({ context, targetUrl });
    if (managed) return managed;
  }
  if (context?.browserSteps?.some(step => step.observedFrameSha256 !== undefined)) {
    throw new SecretBrowserFillError("The original managed browser observation is required.", "browser_unavailable");
  }
  let channel = null;
  // New grants never change surface. In particular, missing native metadata is
  // not permission to put a frame-bound credential in a fresh Chrome profile.
  const boundPlan = context?.browserSteps?.some(step => step.frames?.length || step.fields?.some(field => field.accessibleName !== undefined || parseSecretControls(field.selector)));
  const chrome = async (fallbackReason) => {
    if (boundPlan) throw new SecretBrowserFillError("Bound frames and accessible names require the original native tab.", "browser_unavailable");
    // Current servers provide a complete value-free binding. Resolve the
    // dedicated profile and its exact fields before the one-use grant is
    // consumed; an ordinary Chrome tab prepared by the agent is unrelated.
    if (!context) throw new EmbeddedBrowserUnavailable("backend_unavailable");
    const binding = browserFillBinding(context);
    normalizeSecretBrowserTarget(targetUrl, binding.targetOrigin, binding.targetUrlSha256);
    // Never reuse a possibly headed profile for the fallback selected after
    // an invisible embedded tab. Its own persistent profile retains cookies
    // across grants, while a new headless process cannot raise another app.
    const headless = fallbackReason !== null;
    const selectedProfileDirectory = headless
      ? path.join(path.dirname(profileDirectory), `${path.basename(profileDirectory)}-background`)
      : profileDirectory;
    onPreflightPhase?.("chrome_profile");
    const prepared = await prepareChrome({
      targetUrl,
      targetOrigin: binding.targetOrigin,
      targetUrlSha256: binding.targetUrlSha256,
      browserSteps: binding.browserSteps,
      profileDirectory: selectedProfileDirectory,
      headless,
      ensurePrivateDirectory,
      onPreflightPhase,
    });
    return {
      surface: "chrome", fallbackReason, background: headless,
      profileDirectory: selectedProfileDirectory,
      targetId: prepared.targetId,
      fill: ({ secretValues }) => prepared.fill({ secretValues }),
      close: () => prepared.close(),
    };
  };
  if (mode === "chrome") return chrome(null);
  try {
    if (!context) throw new EmbeddedBrowserUnavailable("backend_unavailable");
    const binding = browserFillBinding(context);
    if (!privateTarget) normalizeSecretBrowserTarget(targetUrl, binding.targetOrigin, binding.targetUrlSha256);
    // The native helper already verifies origin and full-URL SHA-256 from
    // the observed document. Requiring the original address in argv would
    // disclose the provider's opaque login continuation without adding proof.
    if (!["darwin", "win32"].includes(platform)) throw new EmbeddedBrowserUnavailable("platform_unsupported");
    if (!["codex", "claude-code"].includes(binding.clientFamily)) throw new EmbeddedBrowserUnavailable("client_unsupported");
    if (binding.browserSteps.some((step) => (
      [...step.fields.map(({ selector }) => selector), step.activationSelector, step.submitSelector]
        .filter(Boolean).some(isNamedSecretBrowserSelector)
    ))) {
      if (mode === "embedded") {
        throw new SecretBrowserFillError(
          'Name selectors require the runtime DOM browser and an exact submitSelector. For the existing tab use a unique input[type="password"] with public fields prepared separately.',
          "field_selector_invalid",
        );
      }
      return chrome("field_selector_invalid");
    }
    const steps = binding.browserSteps.map((step, index) => {
      if (index < binding.browserSteps.length - 1 && !step.submitSelector) {
        throw new SecretBrowserFillError(
          "Every non-final browser fill step requires an exact submitSelector.",
          "field_selector_invalid",
        );
      }
      const fields = step.fields.map(({ fieldKey, selector, accessibleName }) => ({ fieldKey,
        ...(accessibleName !== undefined ? { accessibleName } : nativeFieldFromSecretSelector(selector)) }));
      if (new Set(fields.map(({ id, passwordInput, accessibleName, controls }) => controls ? JSON.stringify(controls) : accessibleName !== undefined ? "name:" + accessibleName : passwordInput ? "password-input" : "id:" + id)).size !== fields.length) {
        throw new SecretBrowserFillError("Browser selectors разрешаются в одно поле.", "field_ambiguous");
      }
      return {
        targetOrigin: step.targetOrigin, targetUrlSha256: step.targetUrlSha256,
        ...(step.frames ? { frames: step.frames } : {}),
        fields,
        ...(step.activationSelector
          ? { activationId: nativeIdFromSecretSelector(step.activationSelector) }
          : {}),
        ...(step.submitSelector ? { submitId: nativeIdFromSecretSelector(step.submitSelector) } : {}),
      };
    });
    onPreflightPhase?.("native_helper");
    const executable = await buildHelper({ directory, ensurePrivateDirectory, platform });
    onPreflightPhase?.("native_document");
    const canRetrySameTab = !steps.some((step) => step.activationId);
    let ready;
    for (let attempt = 0; attempt < NATIVE_PREFLIGHT_ATTEMPTS; attempt++) {
      // A nested document and its controls can each take 45 seconds to
      // appear on AX/UIA. Do not cut their single preparation short at the
      // generic pipe limit. The original preflight clock still includes the
      // build and earlier attempts. The native lifetime and the outer call
      // continue to bound the one allowed fill on this same channel.
      channel = openChannel({ executable, platform, timeoutMs: BROWSER_PREFLIGHT_TIMEOUT_MS });
      ready = await channel.request({ command: "prepare", clientFamily: binding.clientFamily, steps });
      // A tab selection can have succeeded even if the subsequent tree
      // or control check failed. Do not repeat it or change browser profile.
      if (ready.tabSelectionAttempted) break;
      const discoveryPending = (ready.status === "unavailable" && ready.reasonCode === "accessibility_unavailable")
        || (ready.status === "failed" && ready.reasonCode === "target_document_unavailable");
      const transientField = ready.status === "failed"
        && ["field_write_failed", "field_value_unsettable"].includes(ready.reasonCode);
      if ((!discoveryPending && !transientField)
        || attempt === NATIVE_PREFLIGHT_ATTEMPTS - 1
        || !canRetrySameTab) break;
      // The exact document can be absent while Chromium attaches the tab,
      // even when other windows already expose documents. An unobserved
      // document has no pinned identity to invalidate. A changed pinned URL,
      // ambiguous result, lost reply or activation plan stays terminal here.
      // Close the previous helper before repeating the value-free preparation.
      // The one-use grant is consumed only after this function returns ready.
      await channel.close();
      channel = null;
      await waitWithinTrelioCall((discoveryPending ? 500 : 200) * (attempt + 1));
    }
    const traversalDiagnostic = nativeTraversalDiagnostic(ready);
    if (ready.reasonCode === "tab_selection_failed" || (ready.tabSelectionAttempted && ready.status === "unavailable")) {
      throw new SecretBrowserFillError(
        "Не удалось подтвердить выбранную вкладку Chrome и её адрес. Секрет не запрошен. Проверьте исходную вкладку без чтения полей. Не повторяйте ввод автоматически.",
        "target_url_changed",
      );
    }
    if (ready.status === "unavailable" && NATIVE_UNAVAILABLE.has(ready.reasonCode)) {
      throw new EmbeddedBrowserUnavailable(ready.reasonCode, { canRetrySameTab, accessOwner: ready.accessOwner });
    }
    if (ready.status !== "ready") {
      // Preserve the public/audit reason and the existing auto-mode fallback.
      // The macOS helper can now distinguish an unobserved document from a
      // document that was pinned and then changed during the same operation.
      const missingDocument = ready.status === "failed" && ready.reasonCode === "target_document_unavailable";
      const reasonCode = missingDocument ? "target_url_changed" : ready.reasonCode;
      // AX/UIA can omit an existing web document or a hidden mode control.
      // These two value-free misses may select a new isolated Chrome surface:
      // Chrome still has to verify its own exact URL and all fields before
      // the one-use grant is consumed. Ambiguity/write errors stay terminal.
      if (!ready.tabSelectionAttempted && !boundPlan && mode === "auto" && ready.status === "failed"
        && NATIVE_PREFLIGHT_CHROME_RETRY.has(reasonCode)) {
        await channel.close();
        channel = null;
        return chrome(reasonCode);
      }
      // This native-only diagnostic is deliberately terminal before checkout.
      // Do not fold it into the generic field_not_found fallback decision above:
      // a new profile cannot safely resolve an unbound iframe/shadow-root form.
      // Keep the existing backend outcome ABI; the specific explanation belongs
      // to this preparation error, never to a post-consume retry or audit text.
      if (ready.status === "failed" && ready.reasonCode === "nested_document_unbound") {
        throw new SecretBrowserFillError(
          "В основном документе не найдены заданные поля или элемент входа. "
            + "Есть iframe без привязки, но helper не проверял, находится ли в нём форма. "
            + "Проверьте пустую форму: для поля без id используйте точный accessibleName, "
            + "а frames с точными HTTPS URL того же origin задавайте только для подтверждённой вложенной формы. "
            + "Подстановка остаётся в исходной вкладке. "
            + "Секрет не запрошен этой попыткой для подстановки. Эта ошибка не означает, что сохранённый пароль неверный. "
            + "Не считывайте заполненные поля и не обходите штатные подтверждения сайта.",
          "field_not_found",
        );
      }
      // Some embedded Chromium buttons are visible and clickable through the
      // browser tool but expose no AXPress action to the native helper. This
      // failure happens before secret delivery, so the caller may request a
      // new, final field-only grant and click the already identified button
      // in the same tab. Never reinterpret it as a writable-field failure or
      // silently move the credential to a different Chrome profile.
      let message = "Проверка встроенной вкладки отклонена.";
      if (ready.reasonCode === "submit_press_unavailable") {
        message = "Кнопка submit не поддерживает AXPress. Для финального шага подготовьте новый field-only grant без submitSelector и после успешной подстановки нажмите ранее определённую кнопку в той же embedded-вкладке без чтения заполненных полей.";
      } else if (missingDocument) {
        message = "Не найден native документ с точным адресом исходной вкладки. Секрет не запрошен. "
          + nativeDocumentRecoveryHint(canRetrySameTab);
      } else if (reasonCode === "field_ambiguous" && traversalDiagnostic) {
        message = `Не удалось однозначно определить ${AMBIGUOUS_TARGETS.get(traversalDiagnostic.stage)}. Секрет не запрошен.`;
      } else if (traversalDiagnostic) {
        message = `Native обход остановлен: stage=${traversalDiagnostic.stage}; limit=${traversalDiagnostic.limit}. Секрет не запрошен этой попыткой для подстановки. Увеличение лимитов и повтор выдачи значения не разрешены этим отказом.`;
      } else if (ready.status === "failed" && ready.reasonCode === "field_not_found") {
        message = "В исходном документе не найдено доступное поле или кнопка по заданному селектору. "
          + "Если поле доступно по имени в дереве Accessibility, проверьте пустую форму и подготовьте новый план с точным accessibleName этого поля. Секрет не запрошен.";
      }
      if (steps.some(step => step.fields.some(field => field.controls))
        && (reasonCode === "field_selector_invalid" || traversalDiagnostic?.stage === "field")) {
        message += " Проверьте пустую форму. Для точного выбора подготовьте новый план centers:WIDTHxHEIGHT:x,y;x,y с центрами полей в CSS-пикселях. Секрет не запрошен.";
      }
      throw new SecretBrowserFillError(message, reasonCode);
    }
    // An additive helper field identifies only a closed application class,
    // never a process id, bundle path, URL or arbitrary native text. Older
    // signed helpers may omit it; do not invent an application for them.
    const application = nativeApplicationKind(ready);
    let used = false;
    return {
      surface: "embedded", fallbackReason: null,
      ...(application ? { application } : {}),
      fill: async ({ secretValues }) => {
        if (used) throw new SecretBrowserFillError("Повторная передача секрета запрещена.");
        used = true;
        // No catch-to-Chrome exists below this boundary. Even a broken pipe may
        // mean the first setter ran; recovery needs a fresh auth-state check.
        const result = await channel.request({ command: "fill", values: secretValues });
        return result.status === "succeeded"
          ? { outcome: "succeeded" }
          : { outcome: "failed", reasonCode: new SecretBrowserFillError("", result.reasonCode).reasonCode };
      },
      close: () => channel.close(),
    };
  } catch (error) {
    await channel?.close();
    if (!boundPlan && mode === "auto" && error instanceof EmbeddedBrowserUnavailable) return chrome(error.nativeReason);
    throw error;
  }
};

// This boundary ends BEFORE the caller can invoke consume. Its closed receipt
// describes only this attempt: the grant may have expired or been used elsewhere,
// so a preflight refusal never grants permission to replay delivery. Errors from
// fill/consume do not pass this wrapper and cannot claim secretRequested=false.
export const prepareSecretBrowserSession = async (options) => {
  try {
    return await prepareSecretBrowserSessionInternal(options);
  } catch (error) {
    const safe = error instanceof SecretBrowserFillError ? error
      : new SecretBrowserFillError("Предварительная проверка browser transport завершилась ошибкой.");
    safe.preflight = true;
    throw safe;
  }
};
