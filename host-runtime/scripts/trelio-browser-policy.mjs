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

// This closed locator grammar is also serialized into isolated renderers.
// A malformed reserved selector must never be interpreted as CSS. Pixel
// coordinates are relative to the empty document viewport, not the desktop.
export function parseSecretControls(selector) {
  if (typeof selector !== 'string' || !/^(cells|centers):/u.test(selector)) return null;
  const cells = /^cells:([2-9]|[1-4]\d|50)$/u.exec(selector);
  if (cells) return { count: Number(cells[1]) };
  const match = /^centers:([1-9]\d{0,4})x([1-9]\d{0,4}):(\d{1,5},\d{1,5}(?:;\d{1,5},\d{1,5}){0,49})$/u.exec(selector);
  if (!match || selector.length > 512) throw Error('field_selector_invalid');
  const width = Number(match[1]), height = Number(match[2]);
  const points = match[3].split(';').map(pair => pair.split(',').map(Number));
  if (new Set(points.map(pair => pair.join(','))).size !== points.length
    || points.some(([x, y]) => x >= width || y >= height)) throw Error('field_selector_invalid');
  return { count: points.length, width, height, points };
}

// The same resolver runs during discovery and immediately before each
// setter. It never reads values. Site scripts can move focus, replace a
// field or cover it after a digit. A caller must compare the node identities
// with its original set, never start over on the new form.
export function locateSecretControls(plan, root = document) {
  const { count, points, width, height } = plan;
  const visible = element => {
    if (element.closest('[hidden],[inert],[aria-hidden="true"]') || !element.isConnected) return false;
    const rect = element.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2 || rect.right <= 0 || rect.bottom <= 0
      || rect.left >= innerWidth || rect.top >= innerHeight) return false;
    for (let node = element; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.visibility !== 'visible' || Number(style.opacity) === 0) return false;
    }
    return true;
  };
  // Only consider actual text edits. An overlay, label or drawn imitation
  // cannot receive the secret. An explicit center must agree with both
  // current geometry and hit testing. Allow rounding to a CSS pixel.
  const edits = [...root.querySelectorAll('input,textarea')].filter(node =>
    ['text', 'tel', 'number', 'password', 'email', 'url', 'search', 'textarea'].includes(node.type) && visible(node));
  const selected = [];
  if (points && (innerWidth !== width || innerHeight !== height)) return null;
  if (!points && edits.length !== count) return null;
  for (let i = 0; i < count; i++) {
    const node = points ? document.elementFromPoint(...points[i]) : edits[i];
    if (!edits.includes(node) || node.matches(':disabled,[aria-disabled="true"]') || node.readOnly
      || node.autocomplete === 'new-password' || selected.includes(node)
      || i && node.form !== selected[0].form) return null;
    const box = node.getBoundingClientRect(), x = box.left + box.width / 2, y = box.top + box.height / 2;
    if (document.elementFromPoint(x, y) !== node
      || points && (Math.abs(points[i][0] - x) > 1 || Math.abs(points[i][1] - y) > 1)) return null;
    if (count > 1 && !['text', 'tel', 'password', 'number'].includes(node.type)) return null;
    selected.push(node);
  }
  if (!points) {
    // Require a single unambiguous row. Uneven/wrapped/RTL widgets can be
    // selected explicitly in the order in which the site expects digits.
    selected.sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left);
    const first = selected[0].getBoundingClientRect();
    if (selected.some((node, i) => {
      const box = node.getBoundingClientRect();
      return node.type !== selected[0].type || Math.abs(box.width - first.width) > 2
        || Math.abs(box.height - first.height) > 2 || Math.abs(box.top - first.top) > 2
        || i && selected[i - 1].getBoundingClientRect().right > box.left;
    })) return null;
  }
  return selected;
}

// The protected observation has already proved one empty password field.
// The public plan hint and the private grant check share its fixed mapping.
export const PROTECTED_PASSWORD_FIELD = Object.freeze({ fieldKey: 'password', selector: 'input[type="password"]' });

/** Shared by the isolated reader and the writer after a password submission.
 * The server grant selects the destination independently by name or selector.
 * Recompute the actual candidate in both worlds, so a moving layout and an
 * optional autofill hint cannot stand in for the identity of the input.
 * A field does not identify a factor. Only the caller knows which method
 * the user authorized and which method the site is currently requesting. */
export function selectProtectedVerificationField(locateControls) {
  const visible = field => {
    for (let node = field; node; node = node.parentElement) {
      if (node.hidden || node.inert || node.getAttribute('aria-hidden') === 'true') return false;
      const style = getComputedStyle(node);
      if (style.display === 'none' || style.visibility !== 'visible' || Number(style.opacity) === 0) return false;
    }
    return field.getClientRects().length > 0;
  };
  // An explicit code takes priority over unrelated inputs. A password or
  // split code cannot fall through to an arbitrary ordinary text field.
  const marked = [...document.querySelectorAll('input[type="password"],input[autocomplete~="one-time-code" i]')].filter(visible);
  // A segmented challenge is one observation. Do not let a single
  // autocomplete hint on its first digit turn it into a one-field target.
  if (locateControls && !marked.some(node => node.type === 'password')) {
    const digits = [...document.querySelectorAll('input')].filter(node =>
      ['text', 'tel', 'number'].includes(node.type) && (node.maxLength === 1 || marked.includes(node)) && visible(node));
    if (digits.length > 1) {
      if (digits.length > 50) return null;
      // Bind each eligible cell in DOM order, independently of presentation.
      // A side input may make cells:N ambiguous. The grant can still name
      // these exact edits by their centers, including in reverse order.
      const points = digits.map(node => {
        const box = node.getBoundingClientRect();
        return [Math.round(box.left + box.width / 2), Math.round(box.top + box.height / 2)];
      });
      const group = locateControls({ count: digits.length, width: innerWidth, height: innerHeight, points });
      return group?.every((node, i) => node === digits[i]) ? group : null;
    }
  }
  let field;
  if (marked.length) {
    if (marked.length !== 1) return null;
    field = marked[0];
  } else {
    for (const input of document.querySelectorAll('input')) {
      if (!['text', 'tel'].includes(input.type) || input.disabled || input.readOnly
        || !['', 'off', 'on'].includes(input.autocomplete) || !visible(input)) continue;
      if (field) return null;
      field = input;
    }
  }
  if (!field || !['text', 'tel'].includes(field.type) || field.disabled || field.readOnly) return null;
  // Use the live viewport, not a point recorded before the site's transition
  // or validation message. An overlay must not receive the protected input.
  const r = field.getBoundingClientRect();
  const x = (Math.max(0, r.left) + Math.min(innerWidth, r.right)) / 2;
  const y = (Math.max(0, r.top) + Math.min(innerHeight, r.bottom)) / 2;
  return document.elementFromPoint(x, y) === field ? field : null;
}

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

/** Completion-based pacing for signed browser adapters. The owning worker keeps ONE controller
 * for the logical search session; short CLI calls must not reset its clock.
 *
 * Explicit searches also retain their result-review contract. Ordinary browser
 * actions share a dispatch deadline without needing to identify a site's search
 * controls or teach every caller to use submit.
 * Injected clocks/timers are test dependencies, never browser/model arguments.
 */
export function createBrowserRequestPacing({
  now = () => performance.now(),
  random = () => Math.random(),
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
} = {}) {
  let state = 'initial', observedAt = null, nextRequestAt = 0, nextDispatchAt = 0;
  // Inclusive integer range [2000, 15000]. A monotonic deadline handles early
  // timers and lets time already spent reading or thinking count toward the wait.
  const interval = () => 2000 + Math.floor(random() * 13001);
  async function waitUntil(deadline) {
    let remainingMs = deadline - now();
    while (remainingMs > 0) {
      await sleep(Math.ceil(remainingMs));
      remainingMs = deadline - now();
    }
  }
  return Object.freeze({
    get state() { return state; },
    waitForDispatch() { return waitUntil(nextDispatchAt); },
    recordDispatch() { nextDispatchAt = now() + interval(); },
    resumeResults() {
      // The visible browser already loaded the reviewed search. Restore
      // result review without simulating a submit or reusing an old frame.
      observedAt = null;
      state = 'awaiting-results';
      nextDispatchAt = now() + interval();
    },
    async submit(sendOnce) {
      if (state !== 'initial' && state !== 'ready') throw new Error('BROWSER_REQUEST_PREVIOUS_RESULT_NOT_REVIEWED');
      const needsPause = state === 'ready';
      // Claim the submission before the first await: a concurrent caller must
      // not race the same ready state or obtain its own independent timer.
      state = 'waiting';
      try {
        if (needsPause) await waitUntil(nextRequestAt);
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
      // Timestamp is the fresh observation time, before semantic model review.
      nextRequestAt = observedAt + interval();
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
