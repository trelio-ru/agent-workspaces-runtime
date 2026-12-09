/** Fixed isolated-world adapter, never a model-selected script or DOM reader.
 * A single armed, trusted coordinate click may route an anchor's destination
 * locally. No element text, attributes, tree or source is returned to the host
 * API/model. Routing before the browser's default action prevents Chromium's
 * new-tab activation instead of stealing focus and restoring it afterwards. */
export function visualLinkRouter() {
  let armed, cancelAttachment, cancelCopy;
  chrome.runtime.onMessage.addListener((message, _sender, reply) => {
    if (message?.kind === 'cancel_attachment_click') { cancelAttachment?.(); return; }
    if (message?.kind === 'arm_attachment_click') {
      cancelAttachment?.();
      const nonce = message.nonce;
      if (typeof nonce !== 'string' || nonce.length !== 36) return;
      const listener = event => {
        if (event.source !== window || event.data?.nonce !== nonce || event.data.kind !== 'trelio_attachment_open') return;
        const url = event.data.url;
        release();
        void chrome.runtime.sendMessage({ kind: 'route_attachment_open', nonce, url });
      };
      const release = () => {
        clearTimeout(timer);
        window.removeEventListener('message', listener);
        window.postMessage({ kind: 'trelio_attachment_cancel', nonce }, '*');
        cancelAttachment = undefined;
      };
      const timer = setTimeout(release, Math.max(0, message.until - Date.now()));
      cancelAttachment = release;
      window.addEventListener('message', listener);
      reply({ ready: true });
      return;
    }
    if (message?.kind === 'cancel_link_copy') { cancelCopy?.(); return; }
    if (message?.kind === 'arm_link_copy') {
      cancelCopy?.();
      const nonce = message.nonce;
      if (typeof nonce !== 'string' || nonce.length !== 36) return;
      const listener = event => {
        if (event.source !== window || event.data?.nonce !== nonce || event.data.kind !== 'trelio_link_copied') return;
        const { url, discussionId } = event.data;
        release();
        void chrome.runtime.sendMessage({ kind: 'route_copied_link', nonce, url, ...(discussionId !== undefined && { discussionId }) });
      };
      const release = () => {
        clearTimeout(timer);
        window.removeEventListener('message', listener);
        window.postMessage({ kind: 'trelio_link_copy_cancel', nonce }, location.origin);
        cancelCopy = undefined;
      };
      const timer = setTimeout(release, Math.max(0, message.until - Date.now()));
      cancelCopy = release;
      window.addEventListener('message', listener);
      reply({ ready: true });
      return;
    }
    if (message?.kind === 'resolve_attachment_link') {
      const anchor = document.elementFromPoint(message.x, message.y)?.closest('a[href]');
      const suggestedName = anchor?.download;
      reply(anchor ? { url: anchor.href, ...(suggestedName ? { suggestedName } : {}) } : null);
      return;
    }
    if (message?.kind === 'resolve_navigation_link') {
      // The screenshot uses top-document coordinates. Hit-test each embedded
      // viewport at the corresponding point, including its border and scale.
      // The browser's contentDocument boundary prevents inspecting a foreign
      // or sandboxed frame. Frame identities and document text stay private.
      let { x, y } = message;
      let hit = document.elementFromPoint(x, y);
      while (hit?.localName === 'iframe') {
        const embedded = hit.contentDocument;
        if (!embedded) { reply({ reason: 'navigation_frame_unavailable' }); return; }
        const rect = hit.getBoundingClientRect();
        x = (x - rect.left) * hit.offsetWidth / rect.width - hit.clientLeft;
        y = (y - rect.top) * hit.offsetHeight / rect.height - hit.clientTop;
        hit = embedded.elementFromPoint(x, y);
      }
      // Only an actual link under the point yields a destination. A scripted
      // button never gets a synthesized click, and a download stays on its
      // separate admitted path. The destination goes only to the same worker.
      const anchor = hit?.closest('a[href]');
      if (!anchor) { reply({ reason: 'navigation_link_missing' }); return; }
      reply(anchor.hasAttribute('download') ? { reason: 'navigation_download_link' } : { url: anchor.href });
      return;
    }
    if (message?.kind !== 'arm_link_click') return;
    armed = { x: message.x, y: message.y, until: Date.now() + 2000 };
  });
  document.addEventListener('click', event => {
    const pending = armed;
    if (!pending || !event.isTrusted || Date.now() > pending.until || Math.abs(event.clientX - pending.x) > 2 || Math.abs(event.clientY - pending.y) > 2) return;
    armed = undefined;
    // Only an anchor on this exact click path is inspected. The closed bridge
    // receives its navigation URL, never an arbitrary DOM query or page text.
    const anchor = event.composedPath().slice(0, 64).find(node => node?.nodeType === 1 && node.tagName === 'A');
    if (!anchor || anchor.target !== '_blank') return;
    event.preventDefault(); event.stopImmediatePropagation();
    void chrome.runtime.sendMessage({ kind: 'route_link_click', url: anchor.href, download: anchor.hasAttribute('download') });
  }, true);
}

/** Fixed MAIN-world popup router, installed only for signed attachment opt-in.
 * It reads no DOM, page source/state or response. During one armed trusted
 * coordinate click it routes window.open's destination to the isolated worker
 * instead of creating/activating a popup. All other calls keep native behavior.
 * Page messages remain untrusted candidates: the worker checks frame, nonce,
 * origin, MIME, size and bytes. No message can authorize sending or execution.
 */
export function visualAttachmentRouter(nonce, x, y, until) {
  // The trusted extension injects this fixed function only for the current
  // file click. Page startup listeners may disappear when an application
  // replaces its document, even though its tab and URL are still current.
  const descriptor = Object.getOwnPropertyDescriptor(window, 'open');
  if (Date.now() >= until || typeof descriptor?.value !== 'function'
    || !(descriptor.writable || descriptor.configurable)) return false;

  const original = descriptor.value;
  let active = true, trusted = false, timer;
  function routeOpen(...args) {
    // A wrapper cached by the page retains its own original. It cannot
    // capture a later operation or reuse its own arm after disarm.
    if (!active || !trusted || Date.now() >= until) {
      disarm();
      return Reflect.apply(original, window, args);
    }
    disarm();
    const url = typeof args[0] === 'string' && args[0].length <= 4096 ? args[0] : '';
    window.postMessage({ kind: 'trelio_attachment_open', nonce, url }, '*');
    return null;
  }
  function disarm() {
    if (!active) return;
    active = false;
    clearTimeout(timer);
    document.removeEventListener('click', observeClick, true);
    window.removeEventListener('message', cancel);
    // Keep an independent replacement made by the application during the
    // operation. Otherwise restore all flags, including writable=false.
    if (Object.getOwnPropertyDescriptor(window, 'open')?.value === routeOpen) {
      Object.defineProperty(window, 'open', descriptor);
    }
  }
  function observeClick(event) {
    if (event.isTrusted && Date.now() < until && Math.abs(event.clientX - x) <= 2 && Math.abs(event.clientY - y) <= 2) trusted = true;
  }
  function cancel(event) {
    if (event.source === window && event.data?.kind === 'trelio_attachment_cancel' && event.data.nonce === nonce) disarm();
  }
  Object.defineProperty(window, 'open', { ...descriptor, value: routeOpen });
  document.addEventListener('click', observeClick, true);
  window.addEventListener('message', cancel);
  timer = setTimeout(disarm, Math.max(0, until - Date.now()));
  return true;
}

/** Capture the value passed by the site's genuine Copy Link button. The
 * original browser clipboard is never read and the intercepted URL is not
 * written to it. Only a fixed function runs in the page for one click. */
export function visualCopyLinkRouter(nonce, x, y, until, discussionParameter = null) {
  const clipboard = navigator.clipboard;
  const original = clipboard?.writeText;
  if (!clipboard || typeof original !== 'function' || Date.now() >= until) return false;
  // Keep the native control in this realm. A trusted event at the same
  // point can otherwise hit a replacement menu item during mouse input.
  const target = discussionParameter && document.elementFromPoint(x, y)?.closest('button,[role="button"],[role="menuitem"]');
  if (discussionParameter && !target) return false;
  const descriptor = Object.getOwnPropertyDescriptor(clipboard, 'writeText');
  if (descriptor && !descriptor.configurable && !descriptor.writable) return false;
  let armed = false, active = true, timer;
  function capture(value) {
    if (!active || !armed || Date.now() >= until) return Reflect.apply(original, this, [value]);
    disarm();
    let url = '', discussionId;
    if (typeof value === 'string' && value.length <= 2048) try {
      const parsed = new URL(value);
      if (parsed.protocol === 'https:' && !parsed.username && !parsed.password) {
        // The signed discussion recipe projects the one native root ID.
        // Sharing keys, tracking parameters and anchors stay in this document.
        if (discussionParameter) {
          const ids = parsed.searchParams.getAll(discussionParameter);
          if (ids.length === 1 && /^[A-Za-z0-9_-]{1,180}$/u.test(ids[0])) discussionId = ids[0];
        }
        parsed.search = ''; parsed.hash = '';
        url = parsed.href;
      }
    } catch { /* No ordinary link was provided by the click. */ }
    window.postMessage({ kind: 'trelio_link_copied', nonce, url, ...(discussionId !== undefined && { discussionId }) }, location.origin);
    return Promise.resolve();
  }
  function observe(event) {
    if (event.isTrusted && Date.now() < until && Math.abs(event.clientX - x) <= 2 && Math.abs(event.clientY - y) <= 2
      && (!discussionParameter || event.composedPath().includes(target))) armed = true;
  }
  function cancel(event) {
    if (event.source === window && event.data?.kind === 'trelio_link_copy_cancel' && event.data.nonce === nonce) disarm();
  }
  function disarm() {
    if (!active) return;
    active = false;
    clearTimeout(timer);
    window.removeEventListener('click', observe, true);
    window.removeEventListener('message', cancel);
    if (Object.getOwnPropertyDescriptor(clipboard, 'writeText')?.value !== capture) return;
    if (descriptor) Object.defineProperty(clipboard, 'writeText', descriptor);
    else delete clipboard.writeText;
  }
  Object.defineProperty(clipboard, 'writeText', {
    configurable: descriptor?.configurable ?? true, enumerable: descriptor?.enumerable ?? false,
    writable: descriptor?.writable ?? true, value: capture,
  });
  window.addEventListener('click', observe, true);
  window.addEventListener('message', cancel);
  timer = setTimeout(disarm, Math.max(0, until - Date.now()));
  return true;
}

/** Signed audio-only isolated adapter. HTTPS sources go to the SAME guarded
 * browser download stream. Only a same-document blob is read here: it has no
 * HTTP fallback and cannot read a page/API response or an arbitrary model URL.
 * Source URLs and binary remain in the private extension channel, never MCP.
 */
export function visualAudioReceiver(fixtureOnly = false) {
  let pending, blob;
  // Synthetic native CI may observe fixed phases from this original arm only.
  // This is neither source/DOM evidence nor permission to click/retry. Ordinary
  // signed providers never enable this diagnostic channel.
  const report = (nonce, stage) => {
    if (fixtureOnly === true) void chrome.runtime.sendMessage({ kind: 'audio_fixture_stage', nonce, stage });
  };
  // Only this fixed family table crosses the private channel on a refusal.
  // Never return the actual header value or a source URL as diagnostics.
  const mimeFamilies = { 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/wave': 'wav',
    'audio/mpeg': 'mpeg', 'audio/mp3': 'mpeg', 'audio/ogg': 'ogg', 'audio/opus': 'ogg', 'application/ogg': 'ogg',
    'audio/mp4': 'mp4', 'audio/x-m4a': 'mp4', 'audio/aac': 'aac', 'audio/aacp': 'aac', 'audio/flac': 'flac',
    'audio/x-flac': 'flac', 'audio/webm': 'webm', 'video/webm': 'webm', 'audio/amr': 'amr', 'audio/3gpp': '3gpp' };
  const mimeFamily = mime => Object.hasOwn(mimeFamilies, mime) ? mimeFamilies[mime] : 'other';
  const refuse = (code, format) => Object.assign(Error('attachment_unsupported'), {
    audioDiagnostic: { stage: 'audio_blob', code, ...(format ? { format } : {}) },
  });
  // A reused player may still expose the PREVIOUS loaded currentSrc while
  // src already targets another message. Never return that earlier voice as
  // the selected original; defer to the one-play route or refuse ambiguity.
  const source = audio => audio && (!audio.currentSrc || !audio.src || audio.currentSrc === audio.src) && (audio.currentSrc || audio.src);
  const stop = () => {
    if (!pending) return;
    const previous = pending; pending = undefined;
    clearTimeout(previous.timer);
    window.removeEventListener('message', previous.listener);
    window.postMessage({ kind: 'trelio_audio_cancel', nonce: previous.nonce }, '*');
  };
  async function resolve(url, until, signal, advance) {
    if (typeof url !== 'string' || !url || url.length > 4096 || Date.now() >= until) throw Error('attachment_link_required');
    const parsed = new URL(url);
    if (parsed.protocol !== 'blob:') return { url }; // Worker rechecks signed origins.
    if (parsed.origin !== location.origin || !['https:', 'http:'].includes(location.protocol)) throw Error('attachment_unsupported');
    const response = await fetch(parsed.href, { signal });
    signal.throwIfAborted();
    const mimeType = (response.headers.get('content-type') || '').split(';', 1)[0].trim().toLowerCase();
    if (!response.ok) throw refuse('invalid_body');
    if (!/^(?:audio\/(?:wav|x-wav|wave|mpeg|mp3|ogg|opus|mp4|x-m4a|aac|aacp|flac|x-flac)|application\/(?:ogg|octet-stream))$/u.test(mimeType)) throw refuse('unsupported_mime', mimeFamily(mimeType));
    // A verified, same-document blob gets its own byte-idle clock. The
    // worker supplies the original lease once and the reader cannot extend it.
    advance();
    const reader = response.body?.getReader();
    if (!reader) throw refuse('invalid_body');
    const chunks = []; let total = 0;
    try {
      for (;;) {
        signal.throwIfAborted();
        const item = await reader.read();
        if (item.done) break;
        if ((total += item.value.length) > 20 * 1024 * 1024) throw Error('attachment_too_large');
        chunks.push(item.value);
        if (item.value.length) advance();
      }
      if (!total || signal.aborted || Date.now() >= until) throw refuse('invalid_body');
      const bytes = new Uint8Array(total); let offset = 0;
      for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; chunk.fill(0); }
      let dataBase64 = '';
      try { for (let i = 0; i < total; i += 49152) dataBase64 += btoa(String.fromCharCode(...bytes.subarray(i, i + 49152))); }
      finally { bytes.fill(0); }
      return { file: { mimeType, dataBase64 } };
    } finally { for (const chunk of chunks) chunk.fill(0); await reader.cancel().catch(() => {}); reader.releaseLock(); }
  }
  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (sender.id !== chrome.runtime.id) return;
    if (message?.kind === 'resolve_audio_link') {
      const audio = document.elementFromPoint(message.x, message.y)?.closest('audio');
      reply(source(audio) ? { url: source(audio) } : null); return;
    }
    if (message?.kind === 'cancel_audio_click') { stop(); return; }
    if (message?.kind === 'cancel_audio_blob') {
      if (blob && blob.nonce === message.nonce) blob.abort.abort();
      return;
    }
    if (message?.kind === 'read_audio_blob') {
      if (blob || !Number.isSafeInteger(message.until) || message.until <= Date.now()) {
        reply({ reason: 'attachment_unsupported' }); return;
      }
      const current = { nonce: message.nonce, abort: new AbortController() };
      blob = current;
      let timer, idleUntil;
      const arm = () => {
        clearTimeout(timer);
        idleUntil = Math.min(message.until, Date.now() + 30_000);
        timer = setTimeout(() => current.abort.abort(), Math.max(1, idleUntil - Date.now()));
      };
      const advance = () => {
        if (Date.now() >= idleUntil) current.abort.abort();
        current.abort.signal.throwIfAborted();
        arm();
      };
      const complete = result => {
        clearTimeout(timer);
        blob = undefined;
        reply(result);
      };
      arm();
      resolve(message.url, message.until, current.abort.signal, advance)
        .then(complete, error => complete({ reason: 'attachment_unsupported',
          ...(error.audioDiagnostic ? { audioDiagnostic: error.audioDiagnostic } : {}) }));
      return true;
    }
    if (message?.kind !== 'arm_audio_click' || typeof message.nonce !== 'string' || message.nonce.length !== 36 || !Number.isSafeInteger(message.until) || message.until <= Date.now()) return;
    stop();
    const current = { nonce: message.nonce, claimed: false };
    current.listener = event => {
      if (pending !== current || event.source !== window || event.data?.nonce !== current.nonce) return;
      if (fixtureOnly === true && event.data.kind === 'trelio_audio_fixture_stage'
        && ['main_received', 'main_play_changed', 'main_armed'].includes(event.data.stage)) {
        report(current.nonce, event.data.stage); return;
      }
      if (event.data.kind === 'trelio_audio_armed') { reply({ ready: true }); return; }
      if (event.data.kind !== 'trelio_audio_source' || current.claimed) return;
      current.claimed = true;
      // Return only the selected source to the worker. Its exact tab/frame
      // checks precede the separate download, including local blob reads.
      const url = event.data.url;
      void chrome.runtime.sendMessage({ kind: 'route_audio_source', nonce: current.nonce,
        ...(typeof url === 'string' && url.length > 0 && url.length <= 4096 ? { url } : { reason: 'attachment_link_required' }) });
      stop();
    };
    pending = current;
    window.addEventListener('message', current.listener);
    // A player must identify its source within five seconds. This clock
    // belongs to the reviewed click only, and cannot limit the later transfer.
    current.timer = setTimeout(() => {
      if (pending === current) { report(current.nonce, 'source_wait_expired'); void chrome.runtime.sendMessage({ kind: 'route_audio_source', nonce: current.nonce, reason: 'attachment_link_required' }); stop(); }
    }, Math.max(1, Math.min(5000, message.until - Date.now())));
    report(current.nonce, 'arm_sent');
    window.postMessage({ kind: 'trelio_audio_arm', nonce: current.nonce, x: message.x, y: message.y }, '*');
    return true;
  });
}

/** One reviewed player click may expose its native HTMLAudioElement source,
 * including a detached new Audio(blobURL). No selectors, site variables,
 * scripts, network interception, microphone or system/tab recording exist.
 * The temporary play wrapper is restored on every exit. Ordinary playback is
 * untouched; this explicit download briefly mutes/pauses ONLY the selected
 * player, then restores its prior mute value without replaying the click.
 */
export function visualAudioRouter(fixtureOnly = false) {
  const prototype = HTMLMediaElement.prototype;
  const nativePlay = Object.getOwnPropertyDescriptor(prototype, 'play');
  const nativePause = prototype.pause;
  const muted = Object.getOwnPropertyDescriptor(prototype, 'muted');
  const src = Object.getOwnPropertyDescriptor(prototype, 'src').get;
  const currentSrc = Object.getOwnPropertyDescriptor(prototype, 'currentSrc').get;
  let pending;
  const clean = current => {
    if (pending !== current) return;
    pending = undefined; clearTimeout(current.timer);
    if (prototype.play === current.wrapper) Object.defineProperty(prototype, 'play', nativePlay);
    if (current.audio) {
      Reflect.apply(nativePause, current.audio, []);
      Reflect.apply(muted.set, current.audio, [current.wasMuted]);
    }
  };
  window.addEventListener('message', event => {
    const data = event.data;
    if (event.source !== window || typeof data?.nonce !== 'string' || data.nonce.length !== 36) return;
    if (data.kind === 'trelio_audio_cancel') { if (pending?.nonce === data.nonce) clean(pending); return; }
    if (data.kind !== 'trelio_audio_arm' || !Number.isFinite(data.x) || !Number.isFinite(data.y)) return;
    const report = stage => {
      if (fixtureOnly === true) window.postMessage({ kind: 'trelio_audio_fixture_stage', nonce: data.nonce, stage }, '*');
    };
    report('main_received');
    if (pending) clean(pending);
    // Never overwrite a site's replacement or a nonconfigurable property.
    // A cached old wrapper keeps its own native method and cannot consume a
    // later operation. The page is an untrusted source, never authority.
    if (prototype.play !== nativePlay.value || nativePlay.configurable !== true) { report('main_play_changed'); return; }
    const current = { nonce: data.nonce, x: data.x, y: data.y, until: Date.now() + 5000, trusted: false };
    current.wrapper = function(...args) {
      if (pending !== current || !current.trusted || Date.now() >= current.until || !(this instanceof HTMLAudioElement)) return Reflect.apply(nativePlay.value, this, args);
      if (current.audio) {
        if (current.audio !== this) { clean(current); window.postMessage({ kind: 'trelio_audio_source', nonce: current.nonce, url: '' }, '*'); }
        return Reflect.apply(nativePlay.value, this, args);
      }
      current.audio = this; current.wasMuted = Reflect.apply(muted.get, this, []);
      Reflect.apply(muted.set, this, [true]);
      let result;
      try { result = Reflect.apply(nativePlay.value, this, args); }
      catch (error) { clean(current); throw error; }
      Promise.resolve(result).then(() => {
        if (pending !== current || Date.now() >= current.until) return;
        const url = Reflect.apply(currentSrc, this, []) || Reflect.apply(src, this, []);
        clean(current);
        window.postMessage({ kind: 'trelio_audio_source', nonce: current.nonce, url }, '*');
      }, () => { clean(current); });
      return result;
    };
    pending = current;
    Object.defineProperty(prototype, 'play', { ...nativePlay, value: current.wrapper });
    current.timer = setTimeout(() => clean(current), 5000);
    report('main_armed');
    window.postMessage({ kind: 'trelio_audio_armed', nonce: current.nonce }, '*');
  });
  document.addEventListener('click', event => {
    if (pending && event.isTrusted && Date.now() < pending.until && Math.abs(event.clientX - pending.x) <= 2 && Math.abs(event.clientY - pending.y) <= 2) pending.trusted = true;
  }, true);
}
