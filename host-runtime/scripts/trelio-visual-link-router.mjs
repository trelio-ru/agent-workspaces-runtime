/** One parser in both renderer worlds and the worker. A browser-owned scheme
 * must never acquire a new route past the web, file or script policy by being
 * presented as a desktop app. In particular, never approve javascript: or a
 * Windows drive letter. Leave ordinary web and Blob links completely alone. */
export function externalApplicationUrl(raw) {
  if (typeof raw !== 'string') return;
  let url;
  try { url = new URL(raw); } catch { return; }
  if (url.protocol.length <= 2 || /^(?:https?|wss?|about|blob|data|javascript|file|filesystem|chrome(?:-extension|-untrusted)?|devtools|view-source|edge|chrome-search):$/u.test(url.protocol)) return;
  return url;
}

/** Navigation events cover location.assign/replace, including late callbacks
 * without an anchor. A new browsing context has no such listener yet, so
 * intercept links with a target and scripted popups before creating it.
 * The page can suggest a destination. It never receives an approval token. */
export function guardExternalNavigation(parse, request) {
  let release;
  const intercept = (event, raw) => {
    const url = parse(raw);
    if (!url || !event.cancelable || event.defaultPrevented) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    request(url.href);
  };
  window.navigation.addEventListener('navigate', event => {
    if (release && event.isTrusted && event.destination.url === release) {
      release = undefined;
      return;
    }
    intercept(event, event.destination?.url);
  }, true);
  const link = event => {
    const anchor = event.composedPath().find(node => node instanceof HTMLAnchorElement || node instanceof HTMLAreaElement);
    if (anchor) intercept(event, anchor.href);
  };
  window.addEventListener('click', link, true);
  window.addEventListener('auxclick', link, true);
  window.addEventListener('submit', event => {
    const action = event.submitter?.hasAttribute('formaction') ? event.submitter.formAction : event.target.action;
    // Never serialize form fields into a proposed desktop address.
    intercept(event, action);
  }, true);
  window.addEventListener('fippo-external-navigation', event => {
    event.stopImmediatePropagation();
    const url = parse(event.detail);
    if (url) request(url.href);
  }, true);
  // Only the isolated adapter holds this closure. Chromium performs the
  // handoff from the original document with its ordinary protocol policy.
  // Never run an OS command or replay the originating button/form handler.
  return raw => {
    const url = parse(raw);
    if (!url) return false;
    release = url.href;
    try { window.location.assign(release); }
    finally { release = undefined; }
    return true;
  };
}

export function installExternalApplicationBridge(parse, guard) {
  const release = guard(parse, url => {
    // During explicit human login only, let the owner's own activation reach
    // the browser's ordinary app chooser. A page cannot grant itself that
    // mode. If the owner/extension disappears the request stays cancelled.
    const source = location.href;
    void chrome.runtime.sendMessage({ kind: 'external_application', url }).then(mode => {
      if (mode === 'human' && navigator.userActivation.isActive && source === location.href) release(url);
    }).catch(() => {});
  });
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id || sender.tab || message?.kind !== 'release_external_application') return;
    respond(message.source === location.href && release(message.url));
  });
}

/** These entry points live in the page world. Keep the receiver, arguments,
 * return value and the normal popup policy for all non-app destinations.
 * The isolated listener independently parses every candidate, including
 * forged page events. There is deliberately no "allow" event in this world. */
export function guardExternalPopups(parse, attachmentDownloads = false) {
  const propose = raw => {
    const url = parse(String(raw));
    if (!url) return false;
    window.dispatchEvent(new CustomEvent('fippo-external-navigation', { detail: url.href }));
    return true;
  };
  const open = window.open;
  function ordinaryOpen(...args) {
    if (propose(args[0])) return null;
    return Reflect.apply(open, this, args);
  }
  window.open = function guardedOpen(...args) {
    // A viewer may bind this document-start function long before its first
    // file click. Consult only the *current* one-click handler. Never retain
    // a destination or let a cached function keep its download capability.
    // This is a page-world hint, subject to the same worker checks as open().
    const current = attachmentDownloads && window.open;
    if (typeof current === 'function' && current !== guardedOpen) {
      const capture = Object.getOwnPropertyDescriptor(current, Symbol.for('fippo.attachment.open'))?.value;
      if (typeof capture === 'function' && capture(args[0])) return null;
    }
    return Reflect.apply(ordinaryOpen, this, args);
  };
  // An expired temporary wrapper must not re-enter the *next* file route
  // through guardedOpen. Keep the external-application check on that path.
  if (attachmentDownloads) Object.defineProperty(window.open, Symbol.for('fippo.attachment.fallback'), { value: ordinaryOpen });
  // Direct submit() bypasses the DOM submit event. Do not copy any fields
  // into a mail client even if the form has a separate target window.
  const submit = HTMLFormElement.prototype.submit;
  HTMLFormElement.prototype.submit = function (...args) {
    if (!propose(this.action)) return Reflect.apply(submit, this, args);
  };
  // Hidden launch frames have no previous document on which to cancel the
  // initial navigation. Catch both common ways of assigning their source.
  const proto = HTMLIFrameElement.prototype;
  const src = Object.getOwnPropertyDescriptor(proto, 'src');
  Object.defineProperty(proto, 'src', { ...src, set(value) {
    if (!propose(value)) Reflect.apply(src.set, this, [value]);
  } });
  const setAttribute = proto.setAttribute;
  Object.defineProperty(proto, 'setAttribute', { writable: true, configurable: true, value(...args) {
    if (String(args[0]).toLowerCase() === 'src' && propose(args[1])) return;
    return Reflect.apply(setAttribute, this, args);
  } });
}

/** Fixed isolated-world adapter, never a model-selected script or DOM reader.
 * A single armed, trusted coordinate click may route an anchor's destination
 * locally. No element text, attributes, tree or source is returned to the host
 * API/model. Routing before the browser's default action prevents Chromium's
 * new-tab activation instead of stealing focus and restoring it afterwards. */
export function visualLinkRouter() {
  let armed, cancelCopy;
  chrome.runtime.onMessage.addListener((message, _sender, reply) => {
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

/** Only this small isolated receiver follows an attachment into an embedded
 * document. Keep the text, authentication and navigation adapters at the top.
 * A WindowProxy can be compared across origins, but cannot be sent through
 * extension messages. Its index identifies the selected child for the worker;
 * the worker then pins Chrome's documentId, never an index or a URL alone. */
export function visualAttachmentReceiver() {
  let cancelAttachment, pressed, pressedAt, activated, consumedInInput, cancelRelay, relay;
  chrome.runtime.onMessage.addListener((message, _sender, reply) => {
    if (message?.kind === 'watch_attachment_relay') {
      // A same-origin viewer can ask a separate, already loaded window to
      // open its export. Observe only the identity of that message's source.
      // No page data, coordinates, file nonce or MAIN hook reach this peer.
      cancelRelay?.();
      if (window.origin !== message.origin) { reply({ ready: false }); return; }
      let viewer = window.top;
      for (const index of message.path) viewer = viewer?.frames[index];
      if (!viewer || viewer === window) return;
      const observe = event => {
        if (event.isTrusted && event.source === viewer && event.origin === window.origin) {
          // Normalize the two documents' monotonic clocks. A message sent
          // during hover cannot be used to claim the following press.
          relay = { until: message.until, at: performance.timeOrigin + performance.now() };
        }
      };
      const timer = setTimeout(() => cancelRelay?.(), Math.max(0, message.until - Date.now()));
      cancelRelay = () => {
        clearTimeout(timer);
        window.removeEventListener('message', observe, true);
        relay = cancelRelay = undefined;
      };
      window.addEventListener('message', observe, true);
      reply({ ready: true });
      return;
    }
    if (message?.kind === 'verify_attachment_relay') {
      reply({ relayed: !!relay && relay.until === message.until && relay.at >= message.pressedAt });
      return;
    }
    if (message?.kind === 'verify_attachment_press') {
      // Only the isolated receiver of the original, still live viewer can
      // confirm input. A message on the embedding page is not such proof.
      const match = !!pressed && pressed === message.nonce;
      reply({ pressed: match, pressedAt: match && pressedAt, consumed: match && activated && !navigator.userActivation.isActive,
        consumedInInput: match && consumedInInput });
      return;
    }
    if (message?.kind === 'resolve_attachment_link') {
      const hit = document.elementFromPoint(message.x, message.y);
      if (hit?.localName === 'iframe') {
        const child = hit.contentWindow;
        const index = Array.prototype.indexOf.call(window.frames, child);
        const rect = hit.getBoundingClientRect();
        // Mouse coordinates are relative to the viewport of the document
        // receiving the event. Remove the rendered scale before its border.
        const x = (message.x - rect.left) * hit.offsetWidth / rect.width - hit.clientLeft;
        const y = (message.y - rect.top) * hit.offsetHeight / rect.height - hit.clientTop;
        reply({ child: { index, x, y } });
        return;
      }
      const anchor = hit?.closest('a[href]');
      const suggestedName = anchor?.download;
      reply(anchor ? { url: anchor.href, ...(suggestedName ? { suggestedName } : {}) } : null);
      return;
    }
    if (message?.kind === 'cancel_attachment_click') { cancelAttachment?.(); cancelRelay?.(); return; }
    if (message?.kind === 'arm_attachment_click') {
      cancelAttachment?.();
      const nonce = message.nonce;
      if (typeof nonce !== 'string' || nonce.length !== 36) return;
      const onPress = event => {
        if (event.isTrusted && event.button === 0 && Math.abs(event.clientX - message.x) <= 2
          && Math.abs(event.clientY - message.y) <= 2) {
          pressed = nonce;
          pressedAt = performance.timeOrigin + performance.now();
          activated = navigator.userActivation.isActive;
          void chrome.runtime.sendMessage({ kind: 'attachment_pressed', nonce });
        }
      };
      // A direct call to another window's open() has no message event.
      // Check the transition *within* delivery of one trusted input event.
      // Sampling at pointerdown and again after an unrelated timer would
      // also count a sibling independently spending the shared activation.
      const events = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'];
      let observers;
      const beginInput = event => {
        if (!event.isTrusted || pressed !== nonce || event.button !== 0 || !navigator.userActivation.isActive) return;
        // The button or a delegated handler can stop propagation before
        // the event reaches window. Observe the same event after handlers
        // on each node. Revoke any skipped listeners on new input or exit.
        observers?.abort();
        observers = new AbortController();
        const endInput = current => {
          if (current === event && !navigator.userActivation.isActive) consumedInInput = true;
        };
        for (const node of event.composedPath()) {
          node.addEventListener(event.type, endInput, { signal: observers.signal });
        }
      };
      const listener = event => {
        if (event.source !== window || event.data?.nonce !== nonce || event.data.kind !== 'trelio_attachment_open') return;
        const url = event.data.url;
        // A page may only suggest a URL. Native download receipts are
        // assigned by Chromium, never by a structured page message.
        if (typeof url !== 'string' || url.length > 4096) return;
        release();
        void chrome.runtime.sendMessage({ kind: 'route_attachment_open', nonce, url });
      };
      const release = () => {
        clearTimeout(timer);
        pressed = pressedAt = activated = consumedInInput = undefined;
        observers?.abort();
        for (const name of events) window.removeEventListener(name, beginInput, true);
        window.removeEventListener('pointerdown', onPress, true);
        window.removeEventListener('message', listener);
        window.postMessage({ kind: 'trelio_attachment_cancel', nonce }, '*');
        cancelAttachment = undefined;
      };
      const timer = setTimeout(release, Math.max(0, message.until - Date.now()));
      cancelAttachment = release;
      if (message.x !== undefined) {
        window.addEventListener('pointerdown', onPress, true);
        for (const name of events) window.addEventListener(name, beginInput, true);
      }
      window.addEventListener('message', listener);
      reply({ ready: true });
      return;
    }
  });
}

/** Fixed MAIN-world popup router, installed only for signed attachment opt-in.
 * It uses only the document base for URL resolution. During one armed trusted
 * coordinate click it routes window.open's destination to the isolated worker
 * instead of creating/activating a popup. All other calls keep native behavior.
 * Page messages remain untrusted candidates: the worker checks frame, nonce,
 * origin, MIME, size and bytes. No message can authorize sending or execution.
 */
export function visualAttachmentRouter(nonce, x, y, until, viewerPath) {
  // The trusted extension injects this fixed function only for the current
  // file click. Page startup listeners may disappear when an application
  // replaces its document, even though its tab and URL are still current.
  const descriptor = Object.getOwnPropertyDescriptor(window, 'open');
  if (Date.now() >= until || typeof descriptor?.value !== 'function'
    || !(descriptor.writable || descriptor.configurable)) return false;

  const original = Object.getOwnPropertyDescriptor(descriptor.value, Symbol.for('fippo.attachment.fallback'))?.value ?? descriptor.value;
  let active = true, trusted = false, timer, delegation;
  // An embedded viewer can delegate the export to its host via postMessage.
  // Compare WindowProxy identities, never inspect the application's message
  // payload. The host may route only *during* dispatch of that exact message,
  // not in a later timer or in another viewer's event. The worker separately
  // confirms the press in the selected document's isolated world.
  let viewer;
  if (viewerPath) {
    viewer = window;
    for (const index of viewerPath) viewer = viewer?.frames[index];
    if (!viewer) return false;
  }
  function observeDelegation(event) {
    if (event.isTrusted && event.source === viewer) delegation = event;
  }
  const armed = () => {
    if (!active || Date.now() >= until) return false;
    if (!viewer) return trusted;
    // At a Window target Chromium can run a previously registered listener
    // first, even before our capture listener. The current native event also
    // covers that ordering. For a nested click use its still-dispatching
    // outer message. Never use an expired event or inspect message data.
    const event = window.event?.type === 'message' ? window.event : delegation;
    return event?.isTrusted && event.source === viewer && event.eventPhase !== 0;
  };
  // Cross-site viewers may run in a separate renderer. Their own document
  // navigation does not pass through the top target's Fetch request guard.
  // Route the *cancelled* GET from the selected click to the same receiver as
  // window.open before it starts a request. Never turn a form POST, a history
  // change, a native download or an external protocol into a new GET.
  const embeddedNavigation = (viewer || window.top !== window) ? window.navigation : null;
  function navigate(event) {
    if (!armed() || !event.isTrusted || !event.cancelable || event.defaultPrevented
      || event.destination.sameDocument || event.formData || event.downloadRequest !== null
      || !['push', 'replace'].includes(event.navigationType) || !/^https?:\/\//u.test(event.destination.url)) return;
    event.preventDefault();
    if (event.defaultPrevented) deliver(event.destination.url);
  }
  function capturePopup(raw) {
    if (!armed()) return false;
    deliver(raw);
    return true;
  }
  function routeOpen(...args) {
    // A wrapper cached by the page retains its own original. It cannot
    // capture a later operation or reuse its own arm after disarm.
    if (capturePopup(args[0])) return null;
    if (!viewer) disarm();
    return Reflect.apply(original, window, args);
  }
  Object.defineProperty(routeOpen, Symbol.for('fippo.attachment.open'), { value: capturePopup });

  // A scripted link with a new browsing context never reaches the source
  // tab's Fetch handler. Stop its default action *before* Chromium opens the
  // tab. An observed network failure is too late to retry a one-use URL.
  function popupHref(link) {
    if (!link || link.ownerDocument !== document || !link.hasAttribute('href')) return;
    const target = link.getAttribute('target') ?? document.querySelector('base[target]')?.target;
    if (!target || target.toLowerCase() === '_self' || !/^https?:\/\//u.test(link.href)) return;
    // A same-origin download attribute belongs to the native receiver.
    // Chromium ignores it on a cross-origin link and follows target instead.
    if (link.hasAttribute('download') && link.origin === window.origin) return;
    return link.href;
  }
  function captureLink(event) {
    if (!armed() || event.type !== 'click' || event.defaultPrevented || !event.cancelable || event.button !== 0) return;
    const href = popupHref(event.composedPath().find(node => node instanceof HTMLAnchorElement));
    if (!href) return;
    event.preventDefault();
    if (!event.defaultPrevented) return;
    event.stopImmediatePropagation();
    deliver(href);
  }
  // Detached anchors dispatch only to themselves. Add the same listener for
  // the synchronous activation, leaving inherited methods on HTMLElement and
  // EventTarget untouched. Restore any pre-existing descriptor on all exits.
  const restore = [];
  const prototype = window.HTMLAnchorElement?.prototype;
  if (prototype) for (const name of ['click', 'dispatchEvent']) {
    const own = Object.getOwnPropertyDescriptor(prototype, name);
    const method = prototype[name];
    if (typeof method !== 'function' || (own ? !own.configurable : !Object.isExtensible(prototype))) continue;
    function activate(...args) {
      if (!armed() || !(this instanceof HTMLAnchorElement)) return Reflect.apply(method, this, args);
      // new MouseEvent('click') is non-cancelable by default. Once it is
      // dispatched even a capture listener cannot prevent a second request.
      // The DOM return value for a non-cancelable event is always true.
      const event = args[0];
      if (name === 'dispatchEvent' && event instanceof MouseEvent && event.type === 'click'
        && !event.cancelable && event.button === 0) {
        const href = popupHref(this);
        if (href) { deliver(href); return true; }
      }
      if (this.isConnected) return Reflect.apply(method, this, args);
      this.addEventListener('click', captureLink, true);
      try { return Reflect.apply(method, this, args); }
      finally { this.removeEventListener('click', captureLink, true); }
    }
    Object.defineProperty(prototype, name, { value: activate, configurable: true, writable: true });
    restore.push(() => {
      if (Object.getOwnPropertyDescriptor(prototype, name)?.value !== activate) return;
      if (own) Object.defineProperty(prototype, name, own);
      else delete prototype[name];
    });
  }
  function deliver(raw) {
    disarm();
    // Resolve in the initiating document, including its <base>. Resolving
    // relative to the enclosing tab would send a child link to the wrong host.
    let url = '';
    try {
      if (raw) {
        const href = new URL(raw, document.baseURI).href;
        if (href.length <= 4096) url = href;
      }
    } catch { /* No valid destination for the selected click. */ }
    window.postMessage({ kind: 'trelio_attachment_open', nonce, url }, '*');
  }
  function disarm() {
    if (!active) return;
    active = false;
    clearTimeout(timer);
    for (const reset of restore) reset();
    if (viewer) window.removeEventListener('message', observeDelegation, true);
    window.removeEventListener('pointerdown', observeClick, true);
    window.removeEventListener('click', observeClick, true);
    window.removeEventListener('message', cancel);
    embeddedNavigation?.removeEventListener('navigate', navigate, true);
    // Keep an independent replacement made by the application during the
    // operation. Otherwise restore all flags, including writable=false.
    if (Object.getOwnPropertyDescriptor(window, 'open')?.value === routeOpen) {
      Object.defineProperty(window, 'open', descriptor);
    }
  }
  function observeClick(event) {
    // Some applications open the file during the press, before mouseup.
    // Hover alone must never arm scripted links.
    if (event.isTrusted && (event.button ?? 0) === 0 && Date.now() < until
      && Math.abs(event.clientX - x) <= 2 && Math.abs(event.clientY - y) <= 2) trusted = true;
    captureLink(event);
  }
  function cancel(event) {
    if (event.source === window && event.data?.kind === 'trelio_attachment_cancel' && event.data.nonce === nonce) disarm();
  }
  Object.defineProperty(window, 'open', { ...descriptor, value: routeOpen });
  // A viewer may delegate downloads to a capture listener registered on
  // document during startup. Observe its trusted click before that listener
  // synchronously calls window.open, even though we are installed later.
  if (viewer) window.addEventListener('message', observeDelegation, true);
  else window.addEventListener('pointerdown', observeClick, true);
  window.addEventListener('click', observeClick, true);
  window.addEventListener('message', cancel);
  embeddedNavigation?.addEventListener('navigate', navigate, true);
  timer = setTimeout(disarm, Math.max(0, until - Date.now()));
  return true;
}

/** Capture the value passed by the site's genuine Copy Link button. The
 * original browser clipboard is never read and the intercepted URL is not
 * written to it. Only a fixed function runs in the page for one click. */
export function visualCopyLinkRouter(nonce, x, y, until, discussionParameter = null, clickUntil = until) {
  const clipboard = navigator.clipboard;
  const original = clipboard?.writeText;
  if (!clipboard || typeof original !== 'function' || Date.now() >= clickUntil) return false;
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
    if (event.isTrusted && Date.now() < clickUntil && Math.abs(event.clientX - x) <= 2 && Math.abs(event.clientY - y) <= 2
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
    // Основной обработчик выбирает источник за пять секунд. Ответ play()
    // выбранного плеера может прийти позже, но только в срок команды.
    current.timer = setTimeout(() => {
      if (pending === current) { report(current.nonce, 'source_wait_expired'); void chrome.runtime.sendMessage({ kind: 'route_audio_source', nonce: current.nonce, reason: 'attachment_link_required' }); stop(); }
    }, Math.max(1, message.until - Date.now()));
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
    const current = { nonce: data.nonce, x: data.x, y: data.y, until: Date.now() + 5_000, trusted: false };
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
      // После выбора конкретного плеера и его адреса ждём только готовность
      // этого play(). Позднее нажатие или замена источника не получают продления.
      const selected = Reflect.apply(src, this, []) || Reflect.apply(currentSrc, this, []);
      const readyUntil = selected ? Date.now() + 30_000 : current.until;
      if (selected) {
        clearTimeout(current.timer);
        current.timer = setTimeout(() => clean(current), 30_000);
      }
      Promise.resolve(result).then(() => {
        if (pending !== current || Date.now() >= readyUntil) return;
        const url = Reflect.apply(currentSrc, this, []) || Reflect.apply(src, this, []);
        clean(current);
        window.postMessage({ kind: 'trelio_audio_source', nonce: current.nonce,
          url: Date.now() >= current.until && url !== selected ? '' : url }, '*');
      }, () => { clean(current); });
      return result;
    };
    pending = current;
    Object.defineProperty(prototype, 'play', { ...nativePlay, value: current.wrapper });
    current.timer = setTimeout(() => clean(current), 5_000);
    report('main_armed');
    window.postMessage({ kind: 'trelio_audio_armed', nonce: current.nonce }, '*');
  });
  document.addEventListener('click', event => {
    if (pending && event.isTrusted && Date.now() < pending.until && Math.abs(event.clientX - pending.x) <= 2 && Math.abs(event.clientY - pending.y) <= 2) pending.trusted = true;
  }, true);
}
