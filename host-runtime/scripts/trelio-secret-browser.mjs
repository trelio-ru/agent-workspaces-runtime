import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { trelioCallSignal, waitWithinTrelioCall } from "./trelio-hook-private-session.mjs";
import { parseSecretControls, locateSecretControls, committedBrowserFrameUrl, selectProtectedPasswordContinuation, selectProtectedVerificationField } from "./trelio-browser-policy.mjs";
import { systemChromiumHeadlessUserAgentSwitch, withBrowserAccountState } from "./trelio-browser-session.mjs";

const DEVTOOLS_ACTIVE_PORT_FILE = "DevToolsActivePort";
const DEFAULT_BROWSER_START_TIMEOUT_MS = 30_000;
const DEFAULT_FILL_TIMEOUT_MS = 60_000;
// A slow renderer may already have applied an input before its CDP reply.
// Wait for the original response. A timeout never permits a second dispatch.
const DEVTOOLS_REQUEST_TIMEOUT_MS = 30_000;
const CONTROLLER_WORLD_NAME = "trelio-secret-browser";
const SAFE_REASON_CODES = new Set([
  "adapter_error",
  "browser_closed",
  "browser_unavailable",
  "field_ambiguous",
  "field_not_found",
  "field_selector_invalid",
  "field_value_unsettable",
  "field_write_failed",
  "submit_press_unavailable",
  "target_origin_changed",
  "target_url_changed",
  "timeout",
]);

const wait = waitWithinTrelioCall;

export const isSecretBrowserFillReason = (reason) => SAFE_REASON_CODES.has(reason);

export class SecretBrowserFillError extends Error {
  constructor(message, reasonCode = "adapter_error", options = undefined) {
    super(message, options);
    this.reasonCode = SAFE_REASON_CODES.has(reasonCode) ? reasonCode : "adapter_error";
  }
}

const hashSecretBrowserTargetUrl = (targetUrl) => (
  crypto.createHash("sha256").update(targetUrl, "utf8").digest("hex")
);

export const normalizeSecretBrowserGrantTarget = (rawTargetUrl) => {
  let targetUrl;
  try {
    targetUrl = new URL(String(rawTargetUrl || ""));
  } catch {
    throw new SecretBrowserFillError("Browser fill target URL некорректен.", "target_origin_changed");
  }
  if (
    targetUrl.protocol !== "https:"
    || targetUrl.username
    || targetUrl.password
    || targetUrl.toString().length > 2048
  ) {
    throw new SecretBrowserFillError(
      "Browser fill target не совпадает с HTTPS origin одноразового grant.",
      "target_origin_changed",
    );
  }
  const normalizedTargetUrl = targetUrl.toString();
  return {targetUrl:normalizedTargetUrl,targetOrigin:targetUrl.origin,targetUrlSha256:hashSecretBrowserTargetUrl(normalizedTargetUrl)};
};

export const normalizeSecretBrowserTarget = (rawTargetUrl, expectedOrigin, expectedUrlSha256) => {
  const target=normalizeSecretBrowserGrantTarget(rawTargetUrl);
  if(target.targetOrigin!==expectedOrigin)throw new SecretBrowserFillError(
    "Browser fill target не совпадает с HTTPS origin одноразового grant.","target_origin_changed");
  if (
    !/^[0-9a-f]{64}$/u.test(String(expectedUrlSha256 || ""))
    || target.targetUrlSha256 !== expectedUrlSha256
  ) {
    throw new SecretBrowserFillError(
      "Browser fill target не совпадает с exact URL одноразового grant.",
      "target_url_changed",
    );
  }
  return target.targetUrl;
};

export const normalizeSecretBrowserFieldSelector = (rawSelector) => {
  const selector = String(rawSelector || "").trim();
  if (!selector || selector.length > 512 || /[\0-\x1f\x7f]/u.test(selector)) {
    throw new SecretBrowserFillError(
      "Browser fill field selector некорректен.",
      "field_selector_invalid",
    );
  }
  return selector;
};

const candidateBrowserPaths = ({ platform, environment }) => {
  if (platform === "darwin") {
    return [
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
      "/Applications/Chromium.app/Contents/MacOS/Chromium",
    ];
  }
  if (platform === "win32") {
    const roots = [
      environment.PROGRAMFILES,
      environment["PROGRAMFILES(X86)"],
      environment.LOCALAPPDATA,
    ].filter((value) => typeof value === "string" && path.win32.isAbsolute(value));
    return roots.flatMap((root) => [
      path.win32.join(root, "Google", "Chrome", "Application", "chrome.exe"),
      path.win32.join(root, "Microsoft", "Edge", "Application", "msedge.exe"),
      path.win32.join(root, "Chromium", "Application", "chrome.exe"),
    ]);
  }
  return [
    "/usr/bin/google-chrome-stable",
    "/usr/bin/google-chrome",
    "/usr/bin/microsoft-edge-stable",
    "/usr/bin/microsoft-edge",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ];
};

export const resolveTrustedSecretBrowserExecutable = async ({
  platform = process.platform,
  environment = process.env,
  filesystem = fs,
} = {}) => {
  for (const candidate of candidateBrowserPaths({ platform, environment })) {
    const canonical = await filesystem.realpath(candidate).catch(() => null);
    if (!canonical || !path.isAbsolute(canonical)) continue;
    const metadata = await filesystem.lstat(canonical).catch(() => null);
    if (!metadata || !metadata.isFile() || metadata.isSymbolicLink()) continue;
    // Системный browser уже является machine trust root всего локального
    // browser-flow. На macOS обычная установка может быть writable для группы
    // admin, а Homebrew/Linux packages тоже не обязаны иметь exact 0755.
    // Запрет group-write поэтому создавал ложный «браузер не найден», не
    // защищая от локального администратора, который и так может заменить app.
    // Оставляем важные дешёвые проверки: exact canonical system path, regular
    // non-symlink executable и запрет записи любому OS-пользователю.
    if (platform !== "win32" && ((metadata.mode & 0o111) === 0 || (metadata.mode & 0o002) !== 0)) continue;
    return canonical;
  }
  throw new SecretBrowserFillError(
    "Не найден поддерживаемый системный Chrome, Edge или Chromium для Fippo Secret Browser.",
    "browser_unavailable",
  );
};

// Chrome 137+ больше не принимает --load-extension в branded builds. Поэтому
// browser-fill использует одноразовый loopback DevTools transport выделенного
// профиля, а не расширение и не постоянное разрешение на все HTTPS-сайты.
export const buildSecretBrowserArguments = ({ profileDirectory, headless = false }) => [
  `--user-data-dir=${profileDirectory}`,
  "--profile-directory=Default",
  "--remote-debugging-address=127.0.0.1",
  "--remote-debugging-port=0",
  "--disable-save-password-bubble",
  "--disable-sync",
  "--disable-features=PasswordManagerOnboarding",
  "--no-default-browser-check",
  "--no-first-run",
  // A value-free embedded preflight may find that the original chat's tab is
  // unmounted from the OS accessibility tree. The separately verified fallback
  // must not summon a Chrome window or take focus from another user workflow.
  ...(headless ? ["--headless=new"] : []),
  "--new-window",
  "about:blank",
];

// Профиль намеренно постоянный: provider cookies/session позволяют повторно
// использовать уже подтверждённый вход, не извлекая Agent Secret снова.
// Подготовка меняет только password-manager preferences и никогда не очищает
// Cookies, Local Storage либо другие данные авторизованной сессии.
const prepareSecretBrowserProfile = async ({ profileDirectory, ensurePrivateDirectory }) => {
  await ensurePrivateDirectory(profileDirectory);
  const defaultProfileDirectory = path.join(profileDirectory, "Default");
  await ensurePrivateDirectory(defaultProfileDirectory);

  const preferencesPath = path.join(defaultProfileDirectory, "Preferences");
  const existingMetadata = await fs.lstat(preferencesPath).catch((error) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (existingMetadata?.isSymbolicLink() || (existingMetadata && !existingMetadata.isFile())) {
    throw new SecretBrowserFillError(
      "Preferences выделенного browser-профиля имеют небезопасный тип.",
      "browser_unavailable",
    );
  }

  let preferences = {};
  if (existingMetadata) {
    try {
      preferences = JSON.parse(await fs.readFile(preferencesPath, "utf8"));
    } catch {
      throw new SecretBrowserFillError(
        "Preferences выделенного browser-профиля повреждены.",
        "browser_unavailable",
      );
    }
  }
  if (!preferences || typeof preferences !== "object" || Array.isArray(preferences)) {
    throw new SecretBrowserFillError(
      "Preferences выделенного browser-профиля имеют некорректный формат.",
      "browser_unavailable",
    );
  }

  const profileSettingsAreSafe = preferences.profile
    && typeof preferences.profile === "object"
    && !Array.isArray(preferences.profile);
  if (
    existingMetadata
    && preferences.credentials_enable_service === false
    && profileSettingsAreSafe
    && preferences.profile.password_manager_enabled === false
  ) {
    return;
  }

  preferences.credentials_enable_service = false;
  preferences.profile = profileSettingsAreSafe ? preferences.profile : {};
  preferences.profile.password_manager_enabled = false;

  const temporaryPath = `${preferencesPath}.trelio-${crypto.randomUUID()}.tmp`;
  let renamed = false;
  try {
    await fs.writeFile(temporaryPath, JSON.stringify(preferences), {
      encoding: "utf8",
      flag: "wx",
      mode: 0o600,
    });
    if (process.platform !== "win32") await fs.chmod(temporaryPath, 0o600);
    await fs.rename(temporaryPath, preferencesPath);
    renamed = true;
  } finally {
    if (!renamed) await fs.unlink(temporaryPath).catch(() => undefined);
  }
};

const launchSecretBrowser = async ({ executable, args, headless = false, spawnProcess = spawn }) => {
  trelioCallSignal()?.throwIfAborted();
  await new Promise((resolve, reject) => {
    const child = spawnProcess(executable, args, {
      detached: true,
      shell: false,
      stdio: "ignore",
      windowsHide: headless,
    });
    child.once("error", reject);
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
};

const parseDevToolsEndpoint = (contents) => {
  const [rawPort, rawWebSocketPath] = String(contents).trim().split(/\r?\n/u);
  const port = Number(rawPort);
  if (
    !Number.isInteger(port)
    || port < 1
    || port > 65_535
    || !/^\/devtools\/browser\/[A-Za-z0-9-]{8,128}$/u.test(rawWebSocketPath || "")
  ) {
    return null;
  }
  return `ws://127.0.0.1:${port}${rawWebSocketPath}`;
};

class DevToolsClient {
  constructor(socket) {
    this.socket = socket;
    this.nextRequestId = 1;
    this.pending = new Map();

    socket.addEventListener("message", (event) => {
      let message;
      try {
        message = JSON.parse(String(event.data));
      } catch {
        return;
      }
      if (!Number.isInteger(message.id)) return;
      const request = this.pending.get(message.id);
      if (!request) return;
      this.pending.delete(message.id);
      clearTimeout(request.timeoutHandle);
      if (message.error) {
        request.reject(new SecretBrowserFillError("Локальный DevTools request отклонён браузером."));
      } else {
        request.resolve(message.result || {});
      }
    });

    const rejectPending = () => {
      for (const request of this.pending.values()) {
        clearTimeout(request.timeoutHandle);
        request.reject(new SecretBrowserFillError("Fippo Secret Browser был закрыт.", "browser_closed"));
      }
      this.pending.clear();
    };
    socket.addEventListener("close", rejectPending);
    socket.addEventListener("error", rejectPending);
  }

  static async connect(webSocketUrl, timeoutMs = DEVTOOLS_REQUEST_TIMEOUT_MS) {
    if (typeof WebSocket !== "function") {
      throw new SecretBrowserFillError("Node.js runtime не поддерживает локальный WebSocket.", "browser_unavailable");
    }
    return await new Promise((resolve, reject) => {
      const socket = new WebSocket(webSocketUrl);
      const timeoutHandle = setTimeout(() => {
        socket.close();
        reject(new SecretBrowserFillError("Fippo Secret Browser не открыл DevTools transport.", "browser_unavailable"));
      }, timeoutMs);
      socket.addEventListener("open", () => {
        clearTimeout(timeoutHandle);
        resolve(new DevToolsClient(socket));
      }, { once: true });
      socket.addEventListener("error", () => {
        clearTimeout(timeoutHandle);
        reject(new SecretBrowserFillError("Fippo Secret Browser не открыл DevTools transport.", "browser_unavailable"));
      }, { once: true });
    });
  }

  request(method, params = {}, sessionId = undefined) {
    // A timed-out preflight can still have a promise settling in the
    // background. It must never send another activation or browser request.
    trelioCallSignal()?.throwIfAborted();
    return new Promise((resolve, reject) => {
      const id = this.nextRequestId;
      this.nextRequestId += 1;
      const timeoutHandle = setTimeout(() => {
        this.pending.delete(id);
        reject(new SecretBrowserFillError("Локальный DevTools request превысил timeout."));
      }, DEVTOOLS_REQUEST_TIMEOUT_MS);
      this.pending.set(id, { resolve, reject, timeoutHandle });
      this.socket.send(JSON.stringify({
        id,
        method,
        params,
        ...(sessionId ? { sessionId } : {}),
      }));
    });
  }

  close() {
    this.socket.close();
  }
}

const readProfileDevToolsEndpoint = async (profileDirectory) => {
  const activePortPath = path.join(profileDirectory, DEVTOOLS_ACTIVE_PORT_FILE);
  const metadata = await fs.lstat(activePortPath).catch((error) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (!metadata) return null;
  if (!metadata.isFile() || metadata.isSymbolicLink()) {
    throw new SecretBrowserFillError("DevToolsActivePort имеет небезопасный тип.", "browser_unavailable");
  }
  const contents = await fs.readFile(activePortPath, "utf8").catch((error) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  return contents === null ? null : parseDevToolsEndpoint(contents);
};

const tryConnectProfileDevTools = async (profileDirectory) => {
  const endpoint = await readProfileDevToolsEndpoint(profileDirectory);
  if (!endpoint) return null;
  return await DevToolsClient.connect(endpoint, 500).catch(() => null);
};

const acquireSecretBrowser = async ({
  profileDirectory,
  args,
  headless = false,
  resolveBrowserExecutable,
  launchBrowser,
  browserStartTimeoutMs,
}) => {
  const existingClient = await tryConnectProfileDevTools(profileDirectory);
  if (existingClient) return existingClient;

  const signal = trelioCallSignal();
  let acquiredClient;
  try {
    return await withBrowserAccountState(profileDirectory, async () => {
      // Grant workers are separate processes. Hold the profile's startup
      // lock until the endpoint accepts connections, as spawn alone says
      // nothing about whether Chrome has published DevToolsActivePort.
      acquiredClient = await tryConnectProfileDevTools(profileDirectory);
      if (acquiredClient) return acquiredClient;

      // Chrome publishes its own endpoint on startup. A failed handshake
      // does not prove that the file is stale: deleting it can break future
      // attachment to a still-running browser.
      const executable = await resolveBrowserExecutable();
      signal?.throwIfAborted();
      const userAgentSwitch = headless ? await systemChromiumHeadlessUserAgentSwitch(executable, { signal }) : null;
      signal?.throwIfAborted();
      await launchBrowser({ executable, args: userAgentSwitch ? [userAgentSwitch, ...args] : args, headless });

      const deadline = Date.now() + browserStartTimeoutMs;
      while (Date.now() < deadline) {
        signal?.throwIfAborted();
        acquiredClient = await tryConnectProfileDevTools(profileDirectory);
        if (acquiredClient) return acquiredClient;
        await wait(100);
      }
      throw new SecretBrowserFillError(
        "Fippo Secret Browser не открыл локальный DevTools transport.",
        "browser_unavailable",
      );
    }, { waitMs: browserStartTimeoutMs, signal });
  } catch (error) {
    acquiredClient?.close();
    if (error?.code === "BROWSER_SESSION_STATE_BUSY") {
      throw new SecretBrowserFillError(
        "Fippo Secret Browser не завершил запуск выделенного профиля вовремя.",
        "browser_unavailable",
      );
    }
    throw error;
  }
};

// Код исполняется в отдельном isolated world DevTools. Он автоматически
// разрешает exact server-bound selector, но не угадывает поле: допустимо ровно
// одно top-level совпадение. Сайт видит только значение после native setter и
// не получает handle, callback или loopback endpoint Trelio.
const installSecretBrowserController = (
  expectedOrigin,
  rawFieldMappings,
  activationSelector,
  submitSelector,
  expectedUrl,
  allowFollowingClick = false,
  observedPassword = false,
  selectPasswordContinuation,
  selectVerificationField,
  parseControls, locateControls,
) => {
  // A later step can reuse the same URL/document/isolated world (SPA login).
  // Replace the completed controller rather than retaining its old targets.
  const fieldMappings = typeof rawFieldMappings === "string"
    ? [{ fieldKey: "value", selector: rawFieldMappings }]
    : rawFieldMappings;

  const state = {
    status: "waiting",
    reasonCode: null,
    activationPerformed: false,
    targets: null,
    submitTarget: null,
  };

  const isSupportedField = (element, plan) => {
    if (element instanceof HTMLTextAreaElement) return !element.disabled && !element.readOnly;
    if (!(element instanceof HTMLInputElement) || element.disabled || element.readOnly) return false;
    return (plan && element.type === "number") || ["email", "password", "search", "tel", "text", "url"].includes(element.type);
  };

  // Legacy SMTP forms use input[type=submit] rather than button. Both have
  // native browser click semantics; never accept image/file inputs, links or
  // arbitrary elements just because a selector happens to resolve to them.
  const isSupportedSubmit = (element) => (
    element instanceof HTMLButtonElement
    || (element instanceof HTMLInputElement && ["submit", "button"].includes(element.type))
  );

  const isVisible = (element) => {
    if (!element.isConnected) return false;
    const box = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return box.width >= 2
      && box.height >= 2
      && style.display !== "none"
      && style.visibility !== "hidden";
  };

  // A fresh grant must resolve to the code field itself, even if a different
  // visible input also has a valid locator. Repeat the test in the setter's
  // renderer turn, after any delay between private preflight and delivery.
  const isEmptyCode = target => target === selectVerificationField(locateControls) && !target.value;
  const sameNodes = (a, b) => a?.length === b.length && b.every((node, i) => a[i] === node);
  const codeMatches = nodes => {
    const selected = selectVerificationField(locateControls);
    // The receipt names the complete set. Only the granted locator
    // determines order. Subsequent writes pin that order with sameNodes.
    return Array.isArray(selected)
      ? selected.length === nodes.length && nodes.every(node => selected.includes(node))
      : nodes.length === 1 && selected === nodes[0];
  };
  const partValue = (mapping, values) => {
    const value = values[mapping.fieldKey];
    // Validate every logical value before writing even the first field.
    // Keep leading zeroes, never coerce, truncate or pad a PIN.
    if (mapping.plan?.count > 1) {
      if (typeof value !== "string" || value.length !== mapping.plan.count || /[^0-9]/u.test(value))
        throw Error("code_mismatch");
      return value[mapping.part];
    }
    return value;
  };

  const fieldSelectorMatches = (selector) => {
    const matches = document.querySelectorAll(selector);
    if (!observedPassword || selector !== 'input[type="password"]' || matches.length > 64) return matches;
    // The managed browser proved a single visible, empty password field.
    // Reproduce that selection in the isolated writer instead of filling
    // hidden template inputs. General selectors still require one DOM match.
    return [...matches].filter(element => {
      if (!isVisible(element) || element.closest('[hidden],[inert]')) return false;
      const style = getComputedStyle(element);
      return style.visibility === 'visible' && style.opacity !== '0';
    });
  };

  const resolveUnique = (selector, invalidReason = "field_selector_invalid") => {
    let matches;
    try {
      matches = fieldSelectorMatches(selector);
    } catch {
      state.status = "failed";
      state.reasonCode = invalidReason;
      return null;
    }
    if (matches.length === 0) return undefined;
    if (matches.length !== 1) {
      state.status = "failed";
      state.reasonCode = "field_ambiguous";
      return null;
    }
    return matches[0];
  };

  const valuesEquivalent = (element, expectedValue) => {
    if (element.value === expectedValue) return true;
    // Phone widgets commonly retain the same number while inserting only
    // presentation punctuation. Accept that exact digit sequence locally;
    // prefixes, removed digits and arbitrary textual transforms still fail.
    const presentationOnly = /^[\d\s()+.\-]+$/u;
    if (!presentationOnly.test(element.value) || !presentationOnly.test(expectedValue)) return false;
    const actualDigits = element.value.replace(/\D/gu, "");
    const expectedDigits = expectedValue.replace(/\D/gu, "");
    return expectedDigits.length >= 6 && actualDigits === expectedDigits;
  };

  const resolveTarget = () => {
    if (state.status !== "waiting") return;
    if (location.origin !== expectedOrigin || (expectedUrl && location.href !== expectedUrl)) {
      state.status = "failed";
      state.reasonCode = "target_url_changed";
      return;
    }

    if (activationSelector && !state.activationPerformed) {
      const activationTarget = resolveUnique(activationSelector);
      if (activationTarget === undefined || activationTarget === null) return;
      const supportedInputAction = activationTarget instanceof HTMLInputElement
        && ["button", "checkbox", "radio"].includes(activationTarget.type);
      if (!(activationTarget instanceof HTMLElement)
        || (activationTarget instanceof HTMLInputElement && !supportedInputAction)
        || activationTarget instanceof HTMLTextAreaElement
        || activationTarget.hasAttribute("disabled")
        || activationTarget.disabled === true) return;
      let clickTarget = activationTarget;
      if (!isVisible(activationTarget)) {
        // A hidden radio/checkbox can be switched by its visible HTML label.
        // Keep the grant bound to the input's exact selector and permit only
        // one explicit `for=id` association in this same top-level document.
        // Never search by label text or click an unrelated visible element.
        if (!(activationTarget instanceof HTMLInputElement)
          || !["checkbox", "radio"].includes(activationTarget.type)
          || !activationTarget.id) return;
        const labels = [...(activationTarget.labels ?? [])].filter((label) => (
          label instanceof HTMLLabelElement
          && label.htmlFor === activationTarget.id
          && label.control === activationTarget
        ));
        if (labels.length > 1) {
          state.status = "failed";
          state.reasonCode = "field_ambiguous";
          return;
        }
        if (labels.length !== 1 || !isVisible(labels[0])) return;
        clickTarget = labels[0];
      }
      if (typeof clickTarget.click !== "function") return;
      // Mark first so a synchronous SPA render cannot make the controller
      // toggle the same mode twice on the next bounded readiness poll.
      state.activationPerformed = true;
      try {
        clickTarget.click();
      } catch {
        state.status = "failed";
        state.reasonCode = "field_write_failed";
      }
      return;
    }

    const targets = [];
    for (const mapping of fieldMappings) {
      const plan = parseControls(mapping.selector);
      if (plan) {
        const group = locateControls(plan);
        if (!group || mapping.observedCode && !codeMatches(group)
          || group.some(target => target.value || targets.some(prior => prior.target === target))) {
          state.status = "failed";
          state.reasonCode = group ? "field_selector_invalid" : "field_not_found";
          return;
        }
        // Only the original key and locator cross the grant boundary.
        // Pin all the actual nodes privately in the isolated world.
        group.forEach((target, part) => targets.push({ ...mapping, target, plan, group, part, form: target.form }));
        continue;
      }
      const target = mapping.nativeTarget ?? resolveUnique(mapping.selector);
      if (target === undefined || target === null) return;
      if (mapping.observedCode && !isEmptyCode(target)) {
        state.status = "failed";
        state.reasonCode = "field_selector_invalid";
        return;
      }
      if (mapping.nativeTarget && target.ownerDocument !== document
        || !isSupportedField(target, mapping.plan) || !isVisible(target)
        || observedPassword && (target.value !== '' || target.autocomplete === 'new-password')) return;
      if (targets.some((mapping) => mapping.target === target)) {
        state.status = "failed";
        state.reasonCode = "field_ambiguous";
        return;
      }
      targets.push({ ...mapping, target });
    }
    state.targets = targets;
    if (submitSelector) {
      const button = resolveUnique(submitSelector);
      if (button === undefined || button === null) return;
      if (!isSupportedSubmit(button) || button.disabled || !isVisible(button)) return;
      state.submitTarget = button;
    }
    state.status = "ready";
  };

  globalThis.__trelioSecretBrowserController = () => {
    resolveTarget();
    return {
      status: state.status,
      ...(state.activationPerformed ? { activationPerformed: true } : {}),
      ...(state.reasonCode ? { reasonCode: state.reasonCode } : {}),
    };
  };

  const matchBoundField = ({ selector, nativeTarget, plan, group, part, form }) => plan
    ? sameNodes(locateControls(plan), group) && group[part].form === form ? [group[part]] : []
    : nativeTarget
    // A browser-selected accessibility node has no model-authored CSS
    // fallback. Once bound, replacement cannot inherit the checkout.
    ? nativeTarget.ownerDocument === document && nativeTarget.isConnected ? [nativeTarget] : []
    : fieldSelectorMatches(selector);

  globalThis.__trelioSecretBrowserApply = (rawValues) => {
    try {
      if (location.origin !== expectedOrigin || (expectedUrl && location.href !== expectedUrl) || state.status !== "ready") {
        throw new Error("origin_or_state_changed");
      }
      const values = typeof rawValues === "string" ? { value: rawValues } : rawValues;
      if (!values || typeof values !== "object" || !Array.isArray(state.targets)) {
        throw new Error("values_missing");
      }

      // Сначала повторно проверяем все поля. Только после общего preflight
      // начинаем native-setter записи, чтобы отсутствие второго поля не
      // оставило форму частично заполненной.
      for (const mapping of state.targets) {
        const { target } = mapping;
        let matches;
        try {
          matches = matchBoundField(mapping);
        } catch {
          throw new Error("selector_changed");
        }
        if (
          typeof partValue(mapping, values) !== "string"
          || !target?.isConnected
          || matches.length !== 1
          || matches[0] !== target
          || !isSupportedField(target, mapping.plan)
          || !isVisible(target)
          || mapping.plan && target.value
          || mapping.observedCode && !(mapping.plan ? codeMatches(mapping.group) : isEmptyCode(target))
          || observedPassword && (target.value !== '' || target.autocomplete === 'new-password')
        ) {
          throw new Error("field_changed");
        }
      }

      let passwordFilled = false;
      for (let index = 0; index < state.targets.length; index += 1) {
        const mapping = state.targets[index];
        // A synchronous input/change listener may navigate or replace another
        // control after the previous setter. DOM selector plans may reacquire
        // a unique replacement. An accessibility object remains strictly pinned.
        const current = matchBoundField(mapping);
        if (location.origin !== expectedOrigin || (expectedUrl && location.href !== expectedUrl)
          || current.length !== 1 || !isSupportedField(current[0], mapping.plan) || !isVisible(current[0])
          || mapping.plan && current[0].value) {
          throw new Error("target_changed");
        }
        const target = current[0];
        state.targets[index] = { ...mapping, target };
        const prototype = target instanceof HTMLTextAreaElement
          ? HTMLTextAreaElement.prototype
          : HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(prototype, "value")?.set;
        if (typeof setter !== "function") throw new Error("setter_missing");
        const value = partValue(mapping, values);
        // Record the actual target before the site's input handlers can
        // replace it or change its type. Only a successful field-only
        // delivery can return this fact to the private browser worker.
        if (allowFollowingClick && !submitSelector && target.type === 'password') passwordFilled = true;
        setter.call(target, value);
        target.dispatchEvent(new InputEvent("input", {
          bubbles: true,
          composed: true,
          inputType: "insertText",
          data: null,
        }));
        target.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
        // A final digit may synchronously replace the whole form. There
        // is no remaining input/click to authorize. Acknowledge delivery
        // only, and leave sign-in verification to the caller.
        if (mapping.plan?.count > 1 && index === state.targets.length - 1 && !submitSelector
          && mapping.group.every(node => !node.isConnected)) {
          state.targets = null;
          state.status = "succeeded";
          return { outcome: "succeeded" };
        }
        const retained = matchBoundField(mapping);
        if (retained.length !== 1 || !isSupportedField(retained[0], mapping.plan) || !isVisible(retained[0])
          || !valuesEquivalent(retained[0], value)) throw new Error("value_not_retained");
        state.targets[index] = { ...mapping, target: retained[0] };
      }
      // A later field listener may re-render an earlier field. Validate the
      // complete exact mapping once more before the optional submit click.
      for (const mapping of state.targets) {
        const retained = matchBoundField(mapping);
        if (retained.length !== 1 || !isSupportedField(retained[0], mapping.plan) || !isVisible(retained[0])
          || !valuesEquivalent(retained[0], partValue(mapping, values))) throw new Error("value_lost");
      }
      if (submitSelector) {
        const buttons = document.querySelectorAll(submitSelector);
        if (location.origin !== expectedOrigin || (expectedUrl && location.href !== expectedUrl)
          || buttons.length !== 1 || !isSupportedSubmit(buttons[0])
          || buttons[0].disabled || !isVisible(buttons[0])) throw new Error("submit_changed");
        // A framework may have replaced the button together with a field; the
        // exact selector, URL and uniqueness remain the signed authority.
        // Keep the exact button identity. The host sends a browser mouse
        // event after a second value-free hit test; HTMLElement.click() is
        // synthetic and keyboard Enter does not model a physical mouse click.
        state.submitTarget = buttons[0];
      }
      state.targets = null;
      state.status = submitSelector ? "submit_ready" : "succeeded";
      return { outcome: submitSelector ? "submit_ready" : "succeeded", ...(passwordFilled && { passwordFilled }) };
    } catch {
      state.targets = null;
      state.status = "failed";
      state.reasonCode = "field_write_failed";
      return { outcome: "failed", reasonCode: state.reasonCode };
    }
  };

  // Both explicit submit and the one-use Enter action need a point inside
  // the visible portion of the native button. Scrolling is up to the caller
  // because it can cause a framework to replace a previously pinned element.
  const visiblePoint = button => {
    const box = button.getBoundingClientRect();
    const left = Math.max(0, box.left);
    const top = Math.max(0, box.top);
    const right = Math.min(innerWidth, box.right ?? box.left + box.width);
    const bottom = Math.min(innerHeight, box.bottom ?? box.top + box.height);
    if (![left, top, right, bottom].every(Number.isFinite)
      || right - left < 2 || bottom - top < 2) return null;
    return { x: (left + right) / 2, y: (top + bottom) / 2 };
  };

  // An explicit field-only plan may be followed by one activation. Pin
  // actual button objects before the first setter. Only the private worker
  // sees the point and the hit verdict. No label or field value is returned.
  if (allowFollowingClick && !submitSelector) {
    const originalResolve = globalThis.__trelioSecretBrowserController;
    let passwordContinuation, originalForm, enterButton;
    // Membership is all the final hit test needs. Weak references keep no
    // detached button trees alive and do not require a cutoff based on the
    // number of controls in this document.
    const followingButtons = new WeakSet();
    globalThis.__trelioSecretBrowserController = () => {
      const result = originalResolve();
      if (result.status !== "ready") return result;
      const form = state.targets[0]?.target.form;
      if (!state.targets.every(({ target }) => target.form === form)) return result;
      originalForm = form;
      if (observedPassword) {
        // Pin the chosen button, not every submit. A second same-form
        // button could otherwise move under the original click after fill.
        passwordContinuation = selectPasswordContinuation(form);
        if (passwordContinuation) followingButtons.add(passwordContinuation.button);
        return result;
      }
      // Password and account forms also enable their submit on the last
      // input event. Pin it now and check enablement only at dispatch.
      for (const button of document.querySelectorAll('button,input[type="submit"],input[type="button"]')) {
        if (button.form === form && isSupportedSubmit(button) && isVisible(button)) followingButtons.add(button);
      }
      return result;
    };
    // A raw Enter goes to whatever the page focused during input, possibly
    // another form. Instead use the original form's single available submit.
    // Its identity must survive the setter and the final hit test. Multiple
    // choices remain available to the caller by explicit click.
    const implicitSubmit = () => {
      if (!originalForm) return null;
      let candidate;
      for (const button of originalForm.elements) {
        if (button.type !== 'submit' || !isSupportedSubmit(button) || button.matches(':disabled') || !isVisible(button)) continue;
        if (candidate || !followingButtons.has(button)) return null;
        candidate = button;
      }
      return candidate;
    };
    globalThis.__trelioSecretBrowserFollowingSubmitPoint = () => {
      enterButton = implicitSubmit();
      return enterButton ? visiblePoint(enterButton) : null;
    };
    globalThis.__trelioSecretBrowserCheckFollowingClick = (x, y, enter = false) => {
      if (state.status !== "succeeded" || location.origin !== expectedOrigin || location.href !== expectedUrl)
        return false;
      if (observedPassword) {
        // The setter has dropped its field references. Only the original
        // form and chosen button are needed for this value-free recheck.
        const current = selectPasswordContinuation(originalForm);
        if (!current || current.button !== passwordContinuation?.button
          || current.label !== passwordContinuation.label) return false;
      }
      const hit = document.elementFromPoint(x, y);
      if (!hit) return false;
      // A label or SVG icon inside a button hits the child. Resolve the
      // native ancestor, then verify the same object as before the fill.
      const button = isSupportedSubmit(hit) ? hit : hit.closest('button');
      return followingButtons.has(button) && button.form === originalForm
        && (!enter || button === enterButton && button === implicitSubmit())
        && isVisible(button) && !button.matches(':disabled')
        && (!button.form || new URL(button.getAttribute("formaction") || button.form.action, location.href).origin === expectedOrigin
          && (!button.formTarget && !button.form.target || (button.formTarget || button.form.target) === "_self"));
    };
  }

  globalThis.__trelioSecretBrowserSubmitPoint = () => {
    if (!submitSelector || state.status !== "submit_ready"
      || location.origin !== expectedOrigin || (expectedUrl && location.href !== expectedUrl)) return null;
    let matches;
    try {
      matches = document.querySelectorAll(submitSelector);
    } catch {
      return null;
    }
    const button = matches.length === 1 ? matches[0] : null;
    if (button !== state.submitTarget || !isSupportedSubmit(button)
      || button.disabled || !isVisible(button)) return null;
    let point = visiblePoint(button);
    if (!point) {
      // A fully clipped button needs a page-local scroll. It does not move the
      // OS pointer or focus; recheck all signed bindings because scroll handlers
      // can rerender the form before the browser receives its mouse event.
      button.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
      const afterScroll = document.querySelectorAll(submitSelector);
      if (location.origin !== expectedOrigin || (expectedUrl && location.href !== expectedUrl)
        || afterScroll.length !== 1 || afterScroll[0] !== button
        || button.disabled || !isVisible(button)) return null;
      point = visiblePoint(button);
    }
    // Fail closed if an overlay covers the visible point. Dispatching at stale
    // coordinates could otherwise click a different control.
    if (!point) return null;
    const { x, y } = point;
    const hit = document.elementFromPoint(x, y);
    return hit && button.contains(hit) ? { x, y } : null;
  };
};

export const createSecretBrowserControllerExpression = (
  targetOrigin,
  fieldMappings,
  submitSelector,
  targetUrl,
  activationSelector,
  allowFollowingClick = false,
  observedPassword = false,
) => (
  `(${installSecretBrowserController.toString()})(${JSON.stringify(targetOrigin)},${JSON.stringify(fieldMappings)},${JSON.stringify(activationSelector)},${JSON.stringify(submitSelector)},${JSON.stringify(targetUrl)},${allowFollowingClick},${observedPassword},${selectProtectedPasswordContinuation.toString()},${selectProtectedVerificationField.toString()},${parseSecretControls.toString()},${locateSecretControls.toString()})`
);

const targetOriginFromUrl = (rawUrl) => {
  try {
    return new URL(rawUrl).origin;
  } catch {
    return null;
  }
};

const readExactTargetInfo = async ({
  client,
  targetId,
  targetOrigin,
  targetUrlSha256,
  allowInitialBlank = false,
}) => {
  const { targetInfo } = await client.request("Target.getTargetInfo", { targetId });
  const currentUrl = String(targetInfo?.url || "");
  if (allowInitialBlank && currentUrl === "about:blank") return null;
  if (targetOriginFromUrl(currentUrl) !== targetOrigin) {
    throw new SecretBrowserFillError(
      "Вкладка Fippo Secret Browser ушла с закреплённого HTTPS origin.",
      "target_origin_changed",
    );
  }
  let normalizedCurrentUrl;
  try {
    normalizedCurrentUrl = new URL(currentUrl).toString();
  } catch {
    throw new SecretBrowserFillError(
      "Вкладка Fippo Secret Browser открыла некорректный URL.",
      "target_url_changed",
    );
  }
  if (hashSecretBrowserTargetUrl(normalizedCurrentUrl) !== targetUrlSha256) {
    throw new SecretBrowserFillError(
      "Вкладка Fippo Secret Browser ушла с exact URL одноразового grant.",
      "target_url_changed",
    );
  }
  return targetInfo;
};

const readBoundDocumentState = async ({ client, sessionId, step, previousStep }) => {
  const { frameTree } = await client.request("Page.getFrameTree", {}, sessionId);
  const frame = frameTree?.frame;
  if (typeof frame?.url !== "string") {
    throw new SecretBrowserFillError("Не удалось определить URL browser document.");
  }
  // Chrome publishes the requested TargetInfo.url before the navigation commits:
  // the top-level frame can still be about:blank. Wait for that exact document
  // instead of installing the controller in the old frame and reporting a
  // misleading target_url_changed. No secret is available at this boundary.
  if (!frame.url || frame.url === "about:blank") return "pending";
  const frameUrl = committedBrowserFrameUrl(frame);
  const frameOrigin = targetOriginFromUrl(frameUrl);
  if (!frameOrigin) {
    throw new SecretBrowserFillError("Browser document открыл некорректный URL.", "target_url_changed");
  }
  const frameUrlSha256 = hashSecretBrowserTargetUrl(frameUrl);
  if (frameOrigin === step.targetOrigin && frameUrlSha256 === step.targetUrlSha256) return "ready";
  // During a multi-step navigation the previous bound document may outlive
  // TargetInfo's switch to the next URL. Keep waiting in the same tab only for
  // that exact previous page; an unrelated page remains a terminal mismatch.
  if (previousStep && frameOrigin === previousStep.targetOrigin
    && frameUrlSha256 === previousStep.targetUrlSha256) return "pending";
  if (frameOrigin !== step.targetOrigin && frameOrigin !== previousStep?.targetOrigin) {
    throw new SecretBrowserFillError("Browser document ушёл с закреплённого HTTPS origin.", "target_origin_changed");
  }
  throw new SecretBrowserFillError("Browser document ушёл с exact URL одноразового grant.", "target_url_changed");
};

const exactAccessibilityNodes = async (client, sessionId, fieldMappings, frameId) => {
  const named = fieldMappings.filter(field => field.accessibleName !== undefined);
  if (named.length === 0) return [];
  const { root } = await client.request("DOM.getDocument", { depth: 0, pierce: false }, sessionId);
  if (!Number.isSafeInteger(root?.backendNodeId) || root.backendNodeId <= 0) {
    throw new SecretBrowserFillError("Не удалось подтвердить документ browser form.");
  }
  const selected = [];
  for (const field of named) {
    // The browser computes the name and returns its own DOM identities. Do not
    // substitute placeholders, fuzzy names, CSS or any AX value for this proof.
    const { nodes } = await client.request("Accessibility.queryAXTree", {
      backendNodeId: root.backendNodeId,
      accessibleName: field.accessibleName,
    }, sessionId);
    if (!Array.isArray(nodes) || nodes.length > 64)
      throw new SecretBrowserFillError("Не удалось проверить уникальность поля.", "field_ambiguous");
    const matches = nodes.filter(node => node?.ignored === false && node.name?.value === field.accessibleName
      && ["textbox", "searchbox", "combobox"].includes(node.role?.value)
      && (node.frameId === undefined || node.frameId === frameId)
      && Number.isSafeInteger(node.backendDOMNodeId) && node.backendDOMNodeId > 0);
    if (matches.length !== 1) throw new SecretBrowserFillError("Не найдено одно точное поле.",
      matches.length ? "field_ambiguous" : "field_not_found");
    selected.push(matches[0].backendDOMNodeId);
  }
  return selected;
};

const createControllerWorld = async ({
  client,
  sessionId,
  targetOrigin,
  fieldMappings,
  activationSelector,
  submitSelector,
  targetUrl,
  allowAccessibilityObjects = false,
  observedPassword = false,
}) => {
  const { frameTree } = await client.request("Page.getFrameTree", {}, sessionId);
  const frameId = frameTree?.frame?.id;
  if (typeof frameId !== "string") {
    throw new SecretBrowserFillError("Не удалось определить top-level browser frame.");
  }
  const { executionContextId } = await client.request("Page.createIsolatedWorld", {
    frameId,
    worldName: CONTROLLER_WORLD_NAME,
    grantUniveralAccess: false,
  }, sessionId);
  if (!Number.isInteger(executionContextId)) {
    throw new SecretBrowserFillError("Не удалось создать изолированный browser context.");
  }
  const namedNodes = allowAccessibilityObjects ? await exactAccessibilityNodes(client, sessionId, fieldMappings, frameId) : [];
  if (namedNodes.length) {
    const argumentsList = [{ value: fieldMappings }, { value: targetOrigin }, { value: activationSelector ?? null },
      { value: submitSelector ?? null }, { value: targetUrl }, { value: allowAccessibilityObjects }];
    for (const backendNodeId of namedNodes) {
      const { object } = await client.request("DOM.resolveNode", { backendNodeId, executionContextId }, sessionId);
      if (object?.subtype !== "node" || typeof object.objectId !== "string")
        throw new SecretBrowserFillError("Точное поле исчезло.", "field_not_found");
      argumentsList.push({ objectId: object.objectId });
    }
    // The script is fixed, signed runtime code. The renderer receives only
    // field mappings and pinned object references in the isolated top world.
    const response = await client.request("Runtime.callFunctionOn", {
      executionContextId,
      functionDeclaration: `function (fields, origin, activation, submit, url, followClick, ...nodes) {
        let index = 0;
        const mappings = fields.map(field => field.accessibleName === undefined
          ? field : {fieldKey: field.fieldKey, nativeTarget: nodes[index++], observedCode: field.observedCode});
        (${installSecretBrowserController.toString()})(origin, mappings, activation, submit, url, followClick, false, null, ${selectProtectedVerificationField.toString()},${parseSecretControls.toString()},${locateSecretControls.toString()});
      }`,
      arguments: argumentsList,
      returnByValue: true,
    }, sessionId);
    if (response.exceptionDetails) throw new SecretBrowserFillError("Проверка browser form прервана.");
    return { executionContextId, namedNodes, frameId };
  }
  await client.request("Runtime.evaluate", {
    contextId: executionContextId,
    expression: createSecretBrowserControllerExpression(
      targetOrigin,
      fieldMappings,
      submitSelector,
      targetUrl,
      activationSelector,
      allowAccessibilityObjects,
      observedPassword,
    ),
    returnByValue: true,
  }, sessionId);
  return { executionContextId, namedNodes, frameId };
};

const evaluateController = async ({ client, sessionId, executionContextId, expression }) => {
  const response = await client.request("Runtime.evaluate", {
    contextId: executionContextId,
    expression,
    returnByValue: true,
    awaitPromise: true,
  }, sessionId);
  if (response.exceptionDetails) {
    throw new SecretBrowserFillError("Изолированный browser controller завершился ошибкой.");
  }
  return response.result?.value;
};

// A successful DOM setter and button click do not prove that a remote login
// succeeded. Observe only whether the exact granted controls are still visible
// after the page has had time to process the submit. This deliberately returns
// no field value, cookie, response body or unrestricted page text.
export const observeSecretBrowserPostSubmit = async ({
  client, sessionId, targetId, targetUrl, targetOrigin, step,
  waitAfterSubmit = wait, waitAfterSubmitMs = 2_000,
}) => {
  if (!step.submitSelector) return { state: "not_submitted" };
  await waitAfterSubmit(waitAfterSubmitMs);
  try {
    const { targetInfo } = await client.request("Target.getTargetInfo", { targetId });
    const currentUrl = new URL(String(targetInfo?.url || ""));
    if (currentUrl.origin !== targetOrigin) return { state: "other_origin" };
    if (currentUrl.toString() !== targetUrl) return { state: "navigation_observed" };
    const { frameTree } = await client.request("Page.getFrameTree", {}, sessionId);
    const frame = frameTree?.frame;
    const committedUrl = committedBrowserFrameUrl(frame);
    if (!committedUrl || typeof frame?.id !== "string") {
      return { state: "unknown" };
    }
    const frameUrl = new URL(committedUrl);
    if (frameUrl.origin !== targetOrigin) return { state: "other_origin" };
    if (frameUrl.toString() !== targetUrl) return { state: "navigation_observed" };
    // The site can change main-world JavaScript. Inspect only DOM presence in
    // a fresh isolated world, without trusting page-defined wrappers or ever
    // reading the values that the one-use grant delivered.
    const { executionContextId } = await client.request("Page.createIsolatedWorld", {
      frameId: frame.id,
      worldName: CONTROLLER_WORLD_NAME,
      grantUniveralAccess: false,
    }, sessionId);
    if (!Number.isInteger(executionContextId)) return { state: "unknown" };

    const selectors = [...step.fields.map(({ selector }) => selector), step.submitSelector];
    const expression = `(() => {
      if (location.href !== ${JSON.stringify(targetUrl)}) return null;
      const selectors = ${JSON.stringify(selectors)};
      const visible = (element) => element instanceof HTMLElement
        && element.isConnected
        && element.getClientRects().length > 0
        && getComputedStyle(element).visibility !== "hidden"
        && getComputedStyle(element).display !== "none";
      return selectors.every((selector) => {
        const matches = document.querySelectorAll(selector);
        return matches.length === 1 && visible(matches[0]);
      });
    })()`;
    const response = await client.request("Runtime.evaluate", {
      contextId: executionContextId,
      expression,
      returnByValue: true,
      awaitPromise: false,
    }, sessionId);
    if (response.exceptionDetails || typeof response.result?.value !== "boolean") {
      return { state: "unknown" };
    }
    return { state: response.result.value ? "bound_controls_visible" : "bound_controls_missing" };
  } catch {
    // The submit may navigate or close the target while this read-only probe
    // runs. Do not turn that ambiguous post-submit observation into another
    // credential delivery or a false claim of successful authorization.
    return { state: "unknown" };
  }
};

export const prepareSecretBrowserControllerViaDevTools = async ({
  client,
  targetUrl,
  targetOrigin,
  targetUrlSha256,
  fieldSelector,
  browserSteps,
  headless = false,
  fillTimeoutMs = DEFAULT_FILL_TIMEOUT_MS,
  observePostSubmit = observeSecretBrowserPostSubmit,
}) => {
  const steps = Array.isArray(browserSteps) && browserSteps.length > 0
    ? browserSteps
    : [{
      targetOrigin,
      targetUrlSha256,
      fields: [{ fieldKey: "value", selector: fieldSelector }],
    }];
  const { targetId } = await client.request("Target.createTarget", {
    url: targetUrl,
    newWindow: !headless,
  });
  if (typeof targetId !== "string") {
    throw new SecretBrowserFillError("Не удалось открыть вкладку Fippo Secret Browser.", "browser_unavailable");
  }
  // A headless target navigates without activation. Keep the attended Chrome
  // behavior for explicit sessions, but never ask the OS to raise a fallback.
  if (!headless) await client.request("Target.activateTarget", { targetId });

  const deadline = Date.now() + fillTimeoutMs;
  while (Date.now() < deadline) {
    const targetInfo = await readExactTargetInfo({
      client,
      targetId,
      targetOrigin: steps[0].targetOrigin,
      targetUrlSha256: steps[0].targetUrlSha256,
      allowInitialBlank: true,
    });
    if (targetInfo) break;
    await wait(100);
  }
  if (Date.now() >= deadline) {
    throw new SecretBrowserFillError("Fippo Secret Browser не открыл exact target URL вовремя.", "timeout");
  }

  const { sessionId } = await client.request("Target.attachToTarget", { targetId, flatten: true });
  if (typeof sessionId !== "string") {
    throw new SecretBrowserFillError("Не удалось подключить изолированный browser controller.");
  }
  await client.request("Page.enable", {}, sessionId);
  await client.request("Runtime.enable", {}, sessionId);
  return prepareBoundSecretBrowserController({
    client, targetId, sessionId, targetUrl, steps, fillTimeoutMs, observePostSubmit,
  });
};

/**
 * Bind an existing worker-selected tab without opening, activating or attaching
 * another browser. The private adapter owns the tab, target and deadline.
 */
export const prepareSecretBrowserControllerForExistingTab = ({
  client, targetId, sessionId, targetUrl, steps, fillTimeoutMs, observedPassword = false,
}) => prepareBoundSecretBrowserController({
  client, targetId, sessionId, targetUrl, steps, fillTimeoutMs, observedPassword,
  observePostSubmit: observeSecretBrowserPostSubmit, existingTab: true,
});

const prepareBoundSecretBrowserController = async ({
  client, targetId, sessionId, targetUrl, steps, fillTimeoutMs, observePostSubmit, existingTab = false, observedPassword = false,
}) => {
  const prepareStep = async (stepIndex, deadline) => {
    const step = steps[stepIndex];
    let controller = null;
    let stepReached = false;
    let currentTargetInfo = null;
    let activationCompleted = false;

    while (Date.now() < deadline) {
      try {
        currentTargetInfo = await readExactTargetInfo({
          client,
          targetId,
          targetOrigin: step.targetOrigin,
          targetUrlSha256: step.targetUrlSha256,
        });
      } catch (error) {
        // Между шагами вкладка может ещё оставаться на успешно заполненном
        // предыдущем exact URL. Ждём штатную навигацию в той же вкладке, но
        // любой третий origin/URL завершаем fail-closed.
        const previousStep = stepIndex > 0 ? steps[stepIndex - 1] : null;
        if (!previousStep) throw error;
        await readExactTargetInfo({
          client,
          targetId,
          targetOrigin: previousStep.targetOrigin,
          targetUrlSha256: previousStep.targetUrlSha256,
        });
        await wait(150);
        continue;
      }

      const documentState = await readBoundDocumentState({
        client,
        sessionId,
        step,
        previousStep: stepIndex > 0 ? steps[stepIndex - 1] : null,
      });
      if (documentState === "pending") {
        await wait(150);
        continue;
      }
      stepReached = true;

      if (!controller) {
        controller = await createControllerWorld({
          client,
          sessionId,
          targetOrigin: step.targetOrigin,
          fieldMappings: step.fields,
          activationSelector: activationCompleted ? undefined : step.activationSelector,
          submitSelector: step.submitSelector,
          allowAccessibilityObjects: existingTab,
          observedPassword,
          // TargetInfo may preserve a different textual URL spelling than
          // location.href. Its normalized form was already checked against
          // the grant hash above, so compare the controller to that form.
          targetUrl: new URL(currentTargetInfo.url).toString(),
        });
      }
      let state;
      try {
        state = await evaluateController({
          client,
          sessionId,
          executionContextId: controller.executionContextId,
          expression: "globalThis.__trelioSecretBrowserController?.()",
        });
      } catch (error) {
        if (existingTab) throw error; // A bound document never receives a replacement controller after a failed probe.
        controller = null;
        await wait(100);
        continue;
      }

      if (state?.activationPerformed) activationCompleted = true;

      if (state?.status === "ready") {
        return { ...controller, step };
      }
      if (state?.status === "failed") {
        const reasonCode = SAFE_REASON_CODES.has(state.reasonCode)
          ? state.reasonCode
          : "field_write_failed";
        throw new SecretBrowserFillError(
          `Fippo Secret Browser отклонил value-free preflight (${reasonCode}).`,
          reasonCode,
        );
      }
      await wait(150);
    }
    if (!stepReached || Date.now() >= deadline) {
      throw new SecretBrowserFillError(
        `Exact browser step ${stepIndex + 1} не появился автоматически вовремя.`,
        stepReached ? "field_not_found" : "timeout",
      );
    }
    throw new SecretBrowserFillError("Browser preflight завершился без готового поля.", "adapter_error");
  };

  // Chrome fallback must resolve its own tab before one-use consume. This is
  // the critical boundary that prevents an ordinary user Chrome tab prepared
  // by the agent from being mistaken for the isolated Trelio profile.
  const firstPrepared = await prepareStep(0, Date.now() + fillTimeoutMs);
  let used = false;
  return {
    // The target identity is routing metadata, never a DevTools credential.
    // Expose it to the bridge so a post-login agent can keep working in this
    // exact isolated profile instead of opening an unrelated CUA/Chrome tab.
    targetId,
    fill: async ({ secretValue, secretValues }) => {
      if (used) throw new SecretBrowserFillError("Повторная передача секрета запрещена.");
      used = true;
      const values = secretValues ?? { value: secretValue };
      const expectedKeys = steps.flatMap((step) => step.fields.map(({ fieldKey }) => fieldKey));
      if (!values || typeof values !== "object"
        || expectedKeys.length !== new Set(expectedKeys).size
        || Object.keys(values).length !== expectedKeys.length
        || expectedKeys.some((fieldKey) => typeof values[fieldKey] !== "string")) {
        throw new SecretBrowserFillError("Browser fill получил некорректный набор полей.");
      }

      const deadline = Date.now() + fillTimeoutMs;
      for (let stepIndex = 0; stepIndex < steps.length; stepIndex += 1) {
        const prepared = stepIndex === 0
          ? firstPrepared
          : await prepareStep(stepIndex, deadline);
        if (prepared.namedNodes.length) {
          const current = await exactAccessibilityNodes(client, sessionId, prepared.step.fields, prepared.frameId);
          if (current.some((node, index) => node !== prepared.namedNodes[index]))
            return { outcome: "failed", reasonCode: "field_write_failed" };
        }
        const stepValues = Object.fromEntries(
          prepared.step.fields.map(({ fieldKey }) => [fieldKey, values[fieldKey]]),
        );
        const expression = `globalThis.__trelioSecretBrowserApply(${JSON.stringify(stepValues)})`;
        const result = await evaluateController({
          client,
          sessionId,
          executionContextId: prepared.executionContextId,
          expression,
        }).catch(() => null);
        const submitSelector = prepared.step.submitSelector;
        if (result?.outcome !== (submitSelector ? "submit_ready" : "succeeded")) {
          return {
            outcome: "failed",
            reasonCode: SAFE_REASON_CODES.has(result?.reasonCode)
              ? result.reasonCode
              : "field_write_failed",
          };
        }
        if (submitSelector) {
          // The isolated world retains only the exact button identity, not a
          // copy of either secret. A final read-only hit test precedes one
          // browser-generated mouse click inside the hidden Chrome target.
          // No OS pointer moves and no other application gains focus.
          const point = await evaluateController({
            client,
            sessionId,
            executionContextId: prepared.executionContextId,
            expression: "globalThis.__trelioSecretBrowserSubmitPoint?.()",
          }).catch(() => null);
          if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
            return { outcome: "failed", reasonCode: "field_write_failed" };
          }
          try {
            await client.request("Input.dispatchMouseEvent", {
              type: "mousePressed", x: point.x, y: point.y, button: "left", buttons: 1, clickCount: 1,
            }, sessionId);
            await client.request("Input.dispatchMouseEvent", {
              type: "mouseReleased", x: point.x, y: point.y, button: "left", buttons: 0, clickCount: 1,
            }, sessionId);
          } catch {
            // The first event may already have submitted the form. The grant
            // is consumed, so never retry or dispatch a second click.
            return { outcome: "failed", reasonCode: "adapter_error" };
          }
        }
      }
      if (!steps.at(-1).submitSelector) return { outcome: "succeeded" };
      return {
        outcome: "succeeded",
        postSubmit: await observePostSubmit({
          client, sessionId, targetId, targetUrl,
          targetOrigin: steps.at(-1).targetOrigin,
          step: steps.at(-1),
        }),
      };
    },
  };
};

export const controlSecretBrowserViaDevTools = async (options) => {
  try {
    const controller = await prepareSecretBrowserControllerViaDevTools(options);
    return controller.fill({
      secretValue: options.secretValue,
      secretValues: options.secretValues,
    });
  } catch (error) {
    // This lower-level controller reports safe page failures as data. The
    // split prepare/fill path still throws before consume, which is what the
    // local bridge relies on.
    if (error instanceof SecretBrowserFillError && SAFE_REASON_CODES.has(error.reasonCode)) {
      return { outcome: "failed", reasonCode: error.reasonCode };
    }
    throw error;
  }
};

export const prepareSecretBrowserFill = async ({
  targetUrl,
  targetOrigin,
  targetUrlSha256,
  fieldSelector,
  browserSteps,
  profileDirectory,
  headless = false,
  ensurePrivateDirectory,
  resolveBrowserExecutable = resolveTrustedSecretBrowserExecutable,
  launchBrowser = launchSecretBrowser,
  acquireBrowser = acquireSecretBrowser,
  prepareController = prepareSecretBrowserControllerViaDevTools,
  browserStartTimeoutMs = DEFAULT_BROWSER_START_TIMEOUT_MS,
  fillTimeoutMs = DEFAULT_FILL_TIMEOUT_MS,
  onPreflightPhase,
}) => {
  const normalizedTargetUrl = normalizeSecretBrowserTarget(
    targetUrl,
    targetOrigin,
    targetUrlSha256,
  );
  const normalizedSteps = Array.isArray(browserSteps) && browserSteps.length > 0
    ? browserSteps.map((step) => ({
      targetOrigin: String(step.targetOrigin || ""),
      targetUrlSha256: String(step.targetUrlSha256 || ""),
      fields: step.fields.map((mapping) => ({
        fieldKey: String(mapping.fieldKey || ""),
        selector: normalizeSecretBrowserFieldSelector(mapping.selector),
      })),
      ...(step.activationSelector
        ? { activationSelector: normalizeSecretBrowserFieldSelector(step.activationSelector) }
        : {}),
      ...(step.submitSelector ? { submitSelector: normalizeSecretBrowserFieldSelector(step.submitSelector) } : {}),
    }))
    : undefined;
  const normalizedFieldSelector = normalizedSteps
    ? undefined
    : normalizeSecretBrowserFieldSelector(fieldSelector);
  await prepareSecretBrowserProfile({ profileDirectory, ensurePrivateDirectory });
  const args = buildSecretBrowserArguments({ profileDirectory, headless });

  let client;
  const signal = trelioCallSignal();
  const abortPreflight = () => client?.close?.();
  try {
    signal?.throwIfAborted();
    client = await acquireBrowser({
      profileDirectory,
      args,
      headless,
      resolveBrowserExecutable,
      launchBrowser,
      browserStartTimeoutMs,
    });
    trelioCallSignal()?.throwIfAborted();
    // Close only our controller connection on cancellation. The persistent
    // browser and its profile may also belong to another active invocation.
    signal?.addEventListener("abort", abortPreflight, { once: true });
    onPreflightPhase?.("chrome_document");
    const controller = await prepareController({
      client,
      targetUrl: normalizedTargetUrl,
      targetOrigin,
      targetUrlSha256,
      fieldSelector: normalizedFieldSelector,
      browserSteps: normalizedSteps,
      headless,
      fillTimeoutMs,
    });
    trelioCallSignal()?.throwIfAborted();
    let closed = false;
    return {
      targetId: controller.targetId,
      fill: (values) => controller.fill(values),
      close: () => {
        if (closed) return;
        closed = true;
        client?.close?.();
      },
    };
  } catch (error) {
    client?.close?.();
    if (signal?.aborted) throw signal.reason;
    if (error instanceof SecretBrowserFillError) throw error;
    throw new SecretBrowserFillError(
      "Fippo Secret Browser завершился локальной ошибкой.",
      "adapter_error",
      { cause: error },
    );
  } finally {
    signal?.removeEventListener("abort", abortPreflight);
  }
};

export const runSecretBrowserFill = async (options) => {
  const session = await prepareSecretBrowserFill(options);
  try {
    return await session.fill({
      secretValue: options.secretValue,
      secretValues: options.secretValues,
    });
  } finally {
    session.close();
  }
};
