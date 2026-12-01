/** CDP separates a frame's fragment from its URL. Reconstruct the committed
 * address before comparing it with TargetInfo, chrome.tabs or location.href.
 * An older adapter may already include the fragment. Conflicting native
 * fields must fail closed instead of silently dropping either fragment.
 * Keep this pure function self-contained for the signed extension worker. */
export function committedBrowserFrameUrl(frame) {
  if (typeof frame?.url !== 'string' || !frame.url) return null;
  try {
    const document = new URL(frame.url);
    const fragment = frame.urlFragment;
    if (fragment === undefined || fragment === '') return document.href;
    if (typeof fragment !== 'string' || !fragment.startsWith('#')) return null;
    const fragmentOffset = document.href.indexOf('#');
    if (fragmentOffset !== -1) {
      return document.href.slice(fragmentOffset) === fragment ? document.href : null;
    }
    document.hash = fragment;
    return document.href;
  } catch {
    return null;
  }
}

// The protected observation has already proved one empty password field.
// The public plan hint and the private grant check share its fixed mapping.
export const PROTECTED_PASSWORD_FIELD = Object.freeze({ fieldKey: 'password', selector: 'input[type="password"]' });

/** Runs in both isolated browser worlds. A login form can have a recovery
 * button that is also a native submit. Prefer the one explicit continuation
 * over that generic match. Multiple explicit continuations stay ambiguous. */
export function selectProtectedPasswordContinuation(form) {
  const buttons = document.querySelectorAll('button,input[type="submit"]');
  if (buttons.length > 64) return null;
  const named = [], native = [];
  for (const button of buttons) {
    if (button.disabled || button.form !== form || button.hidden || button.closest('[hidden],[inert]')) continue;
    const style = getComputedStyle(button), rect = button.getBoundingClientRect();
    if (style.display === 'none' || style.visibility !== 'visible' || style.opacity === '0'
      || rect.width <= 0 || rect.height <= 0) continue;
    if (form && button.type === 'submit') native.push(button);
    if (button instanceof HTMLButtonElement && button.type !== 'reset') {
      const label = button.innerText.trim().toLowerCase();
      if (/^(next|continue|sign in|далее|продолжить|войти)$/u.test(label)) named.push({ button, label });
    }
  }
  if (named.length) return named.length === 1 ? named[0] : null;
  return native.length === 1 ? { button: native[0], label: null } : null;
}

/** The same completion-based pacing contract delivered by the Yandex Search
 * and Google AI Search skills. The owning browser worker keeps ONE controller
 * for the logical search session; short CLI calls must not reset its clock.
 *
 * Only the model can decide whether a fresh observation contains the completed
 * result of the new request. Everything else (serialization, random interval,
 * remaining wait and ambiguous-outcome fence) is enforced here, not by a prompt.
 * Injected clocks/timers are test dependencies, never browser/model arguments.
 */
export function createBrowserRequestPacing({
  now = () => performance.now(),
  random = () => Math.random(),
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
} = {}) {
  let state = 'initial', observedAt = null, nextRequestAt = 0;
  return Object.freeze({
    get state() { return state; },
    async submit(sendOnce) {
      if (state !== 'initial' && state !== 'ready') throw new Error('BROWSER_REQUEST_PREVIOUS_RESULT_NOT_REVIEWED');
      const needsPause = state === 'ready';
      // Claim the submission before the first await: a concurrent caller must
      // not race the same ready state or obtain its own independent timer.
      state = 'waiting';
      try {
        if (needsPause) {
          let remainingMs = nextRequestAt - now();
          while (remainingMs > 0) {
            await sleep(Math.ceil(remainingMs));
            // Timers can fire early. A monotonic deadline, not a single sleep,
            // owns the interval. Thinking/reading time already counts toward it.
            remainingMs = nextRequestAt - now();
          }
        }
        observedAt = null;
        state = 'submitting';
        const result = await sendOnce();
        state = 'awaiting-results';
        return result;
      } catch (error) {
        // A thrown UI action may already have reached the service. Never replay
        // it here or return to ready merely because the caller caught an error.
        state = 'unknown';
        throw error;
      }
    },
    async observe(readState) {
      observedAt = null;
      const result = await readState();
      observedAt = now();
      return result;
    },
    resultsReady() {
      if (!['awaiting-results', 'unknown'].includes(state) || observedAt === null) throw new Error('BROWSER_REQUEST_NO_RESULT_TO_REVIEW');
      // Inclusive integer range [2000, 15000], selected once per reviewed new
      // result. Timestamp is the observation time, before semantic model review.
      nextRequestAt = observedAt + 2000 + Math.floor(random() * 13001);
      state = 'ready';
    },
  });
}

/** A process-lifetime budget, not just the current number of open tabs.
 * Closing a tab does not replenish it; reconnecting the private socket must
 * not let a short-lived provider CLI create another batch. The extension
 * counts all its owned profile tabs, including blanks and login popups.
 * Browser-created popups can only be observed AFTER creation: reject/remove
 * them immediately, never select them or mint an input token for them.
 */
export function createBrowserTabBudget() {
  const admitted = new Set(), active = new Set();
  const maximum = 5;
  return Object.freeze({
    get canCreate() { return admitted.size < maximum; },
    admit(id) {
      if (!Number.isInteger(id) || id < 0) return false;
      if (admitted.has(id)) return active.has(id);
      if (admitted.size >= maximum) return false;
      admitted.add(id); active.add(id); return true;
    },
    contains(id) { return active.has(id); },
    removed(id) { active.delete(id); },
    get counts() { return { maximum, opened: admitted.size, open: active.size }; },
  });
}
