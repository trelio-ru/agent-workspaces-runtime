import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { externalApplicationUrl, guardExternalNavigation, guardExternalPopups, installExternalApplicationBridge, visualLinkRouter, visualAttachmentReceiver, visualAttachmentRouter, visualAudioRouter, visualAudioReceiver, visualCopyLinkRouter } from '../host-runtime/scripts/trelio-visual-link-router.mjs';

test('mailto and custom protocols stop before dispatch and only the extension can release the exact URL', () => {
  const requests = [], dispatched = [], listeners = {};
  const location = { href: 'https://example.test/article', assign: url => navigate(url) };
  const window = { location, navigation: { addEventListener(name, fn) { listeners[name] = fn; } },
    addEventListener(name, fn) { listeners[name] = fn; } };
  let answer;
  const runtime = { id: 'fixture', onMessage: { addListener(fn) { answer = fn; } },
    async sendMessage(request) { requests.push(request.url); } };
  vm.runInNewContext(`(${installExternalApplicationBridge})(${externalApplicationUrl}, ${guardExternalNavigation})`,
    { chrome: { runtime }, window, location, URL });
  // The fake location emits the same synchronous navigation event but never
  // invokes the OS. Use a real mailto URL shape without starting Mail in CI.
  function navigate(url) {
    let cancelled = false;
    listeners.navigate({ isTrusted: true, cancelable: true, destination: { url },
      preventDefault() { cancelled = true; }, stopImmediatePropagation() {} });
    if (!cancelled) dispatched.push(url);
  }
  const mail = 'mailto:test@example.invalid?subject=Document&body=PRIVATE_TEXT';
  const apps = [mail, 'tel:+123', 'tg://resolve?domain=example', 'whatsapp://send', 'zoommtg://join', 'other+app:test'];
  for (const url of apps) navigate(url);
  assert.deepEqual(requests, apps);
  assert.deepEqual(dispatched, []);
  const release = { kind: 'release_external_application', url: mail, source: location.href };
  const extension = { id: 'fixture' };
  answer(release, { ...extension, tab: { id: 1 } }, assert.fail);
  answer(release, { id: 'another' }, assert.fail);
  answer({ ...release, source: 'https://elsewhere.test/' }, extension, result => assert.equal(result, false));
  answer({ ...release, url: 'javascript:alert(1)' }, extension, result => assert.equal(result, false));
  assert.deepEqual(dispatched, []);
  answer(release, extension, result => assert.equal(result, true));
  navigate(mail);
  assert.deepEqual(dispatched, [mail]);
  assert.deepEqual(requests, [...apps, mail]);
  for (const url of ['https://example.test/', 'http://example.test/', 'blob:https://example.test/abc']) navigate(url);
  assert.equal(dispatched.length, 4);
});

test('one trusted Copy Link click returns only the URL path and restores normal clipboard handling', async () => {
  const listeners = new Map(), messages = [], writes = [];
  const window = {
    addEventListener(kind, listener) { listeners.set(kind, listener); },
    removeEventListener(kind, listener) { if (listeners.get(kind) === listener) listeners.delete(kind); },
    postMessage(message) { messages.push(message); },
  };
  const native = async value => { writes.push(value); };
  const clipboard = Object.create({ writeText: native });
  const nonce = '00000000-0000-4000-8000-000000000001';
  const target = {}, document = { elementFromPoint: () => ({ closest: () => target }) };
  const arm = (discussionParameter = null) => vm.runInNewContext(`(${visualCopyLinkRouter.toString()})(nonce, 10, 20, Date.now() + 1000, discussionParameter)`,
    { navigator: { clipboard }, window, document, nonce, discussionParameter, location: { origin: 'https://files.test' }, URL, Date, setTimeout, clearTimeout });
  const click = patch => listeners.get('click')({ isTrusted: true, clientX: 10, clientY: 20, composedPath: () => [target], ...patch });
  assert.equal(arm(), true);
  click({ isTrusted: false });
  await clipboard.writeText('ordinary before click');
  click({ clientY: 30 });
  await clipboard.writeText('ordinary outside target');
  assert.equal(messages.length, 0);
  const armedWrite = clipboard.writeText;
  click({});
  await clipboard.writeText('https://files.test/path?tracking=private&disco=legacy_hidden#private');
  assert.equal(messages.length, 1);
  assert.equal(messages[0].kind, 'trelio_link_copied');
  assert.equal(messages[0].nonce, nonce);
  assert.equal(messages[0].url, 'https://files.test/path');
  assert.equal(messages[0].discussionId, undefined);
  assert.equal(clipboard.writeText, native);
  await armedWrite('cached copy after consumption');
  assert.deepEqual(writes, ['ordinary before click', 'ordinary outside target', 'cached copy after consumption']);
  assert.equal(arm(), true);
  listeners.get('message')({ source: window, data: { kind: 'trelio_link_copy_cancel', nonce } });
  assert.equal(clipboard.writeText, native);
  assert.equal(listeners.size, 0);

  assert.equal(arm('thread'), true);
  click({ composedPath: () => [{}] });
  await clipboard.writeText('ordinary copy by a replacement node');
  assert.equal(messages.length, 1, 'a replacement at the same point does not produce a receipt');
  listeners.get('message')({ source: window, data: { kind: 'trelio_link_copy_cancel', nonce } });
  for (const [query, expected] of [
    ['tracking=private&thread=Thread_1-2', 'Thread_1-2'],
    ['thread=Thread_1-2&thread=Thread_1-2', undefined],
    ['thread=not%20an%20id', undefined],
    ['tracking=private', undefined],
  ]) {
    assert.equal(arm('thread'), true);
    click({});
    await clipboard.writeText('https://files.test/path?' + query + '#private');
    assert.equal(messages.at(-1).url, 'https://files.test/path');
    assert.equal(messages.at(-1).discussionId, expected);
    assert.equal(clipboard.writeText, native);
  }
});

for (const fixtureOnly of [false, true]) test(`audio arm diagnostics cannot replace a page method or authorize input (fixture=${fixtureOnly})`, () => {
  let listener;
  const messages = [];
  class Media {
    get src() { return ''; } get currentSrc() { return ''; }
    get muted() { return false; } set muted(_value) {}
    play() {} pause() {}
  }
  const window = { addEventListener(_kind, fn) { listener = fn; }, postMessage(value) { messages.push(value); } };
  vm.runInNewContext(`(${visualAudioRouter.toString()})(${fixtureOnly});`, {
    window, document: { addEventListener() {} }, HTMLMediaElement: Media, HTMLAudioElement: class extends Media {}, Date, setTimeout, clearTimeout,
  });
  const replacement = () => { throw Error('PRIVATE_PAGE_METHOD'); };
  Media.prototype.play = replacement;
  listener({ source: window, data: { kind: 'trelio_audio_arm', nonce: '00000000-0000-4000-8000-000000000001', x: 10, y: 20 } });
  assert.equal(Media.prototype.play, replacement, 'a refusal leaves the page method unchanged and uncalled');
  assert.deepEqual(messages.map(value => value.stage), fixtureOnly ? ['main_received', 'main_play_changed'] : []);
  for (const item of messages) assert.equal(Object.keys(item).sort().join(','), 'kind,nonce,stage');
  assert.doesNotMatch(JSON.stringify(messages), /PRIVATE_PAGE_METHOD|ready|url/u);
});

test('audio routing binds one trusted coordinate click, preserves native methods/mute state and rejects multiple players', async () => {
  let message, click, now = 0; const messages = [];
  const clock = class extends Date { static now() { return now; } };
  class Media {
    constructor(url) { this.url = url; this.mute = false; this.plays = 0; this.pauses = 0; }
    get src() { return this.url; } get currentSrc() { return this.url; }
    get muted() { return this.mute; } set muted(value) { this.mute = value; }
    play() { this.plays++; return Promise.resolve(); } pause() { this.pauses++; }
  }
  class Audio extends Media {}
  const original = Media.prototype.play;
  const window = { addEventListener(_kind, fn) { message = fn; }, postMessage(value) { messages.push(value); } };
  vm.runInNewContext(`(${visualAudioRouter.toString()})();`, { window, document: { addEventListener(_kind, fn) { click = fn; } }, HTMLMediaElement: Media, HTMLAudioElement: Audio, Date: clock, setTimeout, clearTimeout });
  const nonce = '00000000-0000-4000-8000-000000000001';
  const arm = () => message({ source: window, data: { kind: 'trelio_audio_arm', nonce, x: 10, y: 20 } });
  const event = patch => ({ isTrusted: true, clientX: 10, clientY: 20, ...patch });
  const ordinary = new Audio('https://example.test/ordinary');
  await ordinary.play(); assert.equal(ordinary.mute, false); assert.equal(messages.length, 0);
  arm(); const cached = Media.prototype.play;
  click(event({ isTrusted: false })); await ordinary.play();
  click(event({ clientX: 30 })); await ordinary.play();
  assert.equal(messages.filter(value => value.kind === 'trelio_audio_source').length, 0);
  const chosen = new Audio('blob:https://example.test/synthetic');
  chosen.muted = true; click(event()); await chosen.play(); await new Promise(setImmediate);
  assert.equal(messages.at(-1).url, chosen.url); assert.equal(chosen.pauses, 1); assert.equal(chosen.muted, true);
  assert.equal(Media.prototype.play, original);
  await Reflect.apply(cached, ordinary, []); assert.equal(ordinary.muted, false, 'a cached wrapper cannot consume another arm');
  arm(); click(event());
  const first = new Audio('https://example.test/one'), second = new Audio('https://example.test/two');
  await Promise.all([first.play(), second.play()]); await new Promise(setImmediate);
  assert.equal(messages.at(-1).url, '', 'an ambiguous click never chooses the first player silently');
  assert.equal(Media.prototype.play, original); assert.equal(first.muted, false);
  // Успешный play приходит позднее окна выбора. Подмена адреса за это
  // время не должна превратить другое сообщение в выбранный оригинал.
  for (const changed of [false, true]) {
    arm(); click(event());
    const player = new Audio(chosen.url);
    const ready = player.play();
    now += 20_000;
    if (changed) player.url = ordinary.url;
    await ready; await new Promise(setImmediate);
    assert.equal(messages.at(-1).url, changed ? '' : chosen.url);
    assert.equal(player.pauses, 1);
    assert.equal(player.muted, false);
    assert.equal(Media.prototype.play, original);
  }
  arm(); message({ source: window, data: { kind: 'trelio_audio_cancel', nonce } });
  assert.equal(Media.prototype.play, original);
});

test('isolated audio reads only same-origin blobs and never fetches an HTTPS or foreign source', async () => {
  let listener, requests = 0, audio, mime = 'audio/ogg';
  vm.runInNewContext(`(${visualAudioReceiver.toString()})();`, {
    chrome: { runtime: { id: 'fixture', onMessage: { addListener(fn) { listener = fn; } } } },
    window: {}, document: { elementFromPoint() { return { closest(selector) { assert.equal(selector, 'audio'); return audio; } }; } }, location: { origin: 'https://example.test', protocol: 'https:' }, URL, Date, AbortController, setTimeout, clearTimeout,
    async fetch(url) { requests++; assert.equal(url, 'blob:https://example.test/synthetic'); return new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': mime } }); },
    Uint8Array, Response, btoa,
  });
  const native = () => new Promise(resolve => listener({ kind: 'resolve_audio_link', x: 10, y: 20 }, { id: 'fixture' }, resolve));
  audio = { src: 'https://example.test/new', currentSrc: 'https://example.test/previous' };
  assert.equal(await native(), null, 'a reused player cannot return the previous voice original');
  audio.currentSrc = audio.src; assert.equal((await native()).url, audio.src);
  assert.equal(requests, 0);
  const read = url => new Promise(resolve => listener({ kind: 'read_audio_blob', url, until: Date.now() + 1000 }, { id: 'fixture' }, resolve));
  assert.equal((await read('https://example.test/audio')).url, 'https://example.test/audio');
  assert.equal(requests, 0, 'network audio belongs to the guarded browser stream, never isolated fetch');
  assert.equal((await read('blob:https://foreign.test/synthetic')).reason, 'attachment_unsupported');
  assert.equal(requests, 0);
  const result = await read('blob:https://example.test/synthetic');
  assert.equal(result.file.dataBase64, 'AQID'); assert.equal(requests, 1);
  assert.equal(Object.keys(result.file).sort().join(), 'dataBase64,mimeType');
  mime = 'audio/webm';
  const refused = await read('blob:https://example.test/synthetic');
  assert.equal(refused.reason, 'attachment_unsupported'); assert.equal(refused.file, undefined);
  assert.deepEqual(JSON.parse(JSON.stringify(refused.audioDiagnostic)), { stage: 'audio_blob', code: 'unsupported_mime', format: 'webm' });
  mime = 'application/PRIVATE_HEADER';
  const unknown = await read('blob:https://example.test/synthetic');
  assert.equal(unknown.audioDiagnostic.format, 'other'); assert.doesNotMatch(JSON.stringify(unknown), /PRIVATE_HEADER|blob:|dataBase64/u);
});

test('the isolated blob receiver measures byte-idle time and aborts only the requested read', async () => {
  let listener, shift = 0, step = 0, variant = 'active', bodyStarted, activeSignal;
  const clock = class extends Date { static now() { return Date.now() + shift; } };
  vm.runInNewContext(`(${visualAudioReceiver.toString()})();`, {
    chrome: { runtime: { id: 'fixture', onMessage: { addListener(fn) { listener = fn; } } } },
    window: {}, location: { origin: 'https://example.test', protocol: 'https:' }, URL, Date: clock,
    AbortController, setTimeout, clearTimeout, Uint8Array, btoa,
    async fetch(_url, { signal }) {
      return { ok: true, headers: new Headers({ 'content-type': 'audio/ogg' }), body: { getReader() { return {
        async read() {
          if (variant === 'cancel') {
            activeSignal = signal; bodyStarted.resolve();
            await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
            throw signal.reason;
          }
          if (step === 3) return { done: true };
          shift += variant === 'active' ? 20_000 : 31_000;
          return { value: new Uint8Array([++step]) };
        },
        async cancel() {},
        releaseLock() {},
      }; } } };
    },
  });
  const nonce = 'synthetic', sender = { id: 'fixture' };
  const read = () => new Promise(resolve => listener({ kind: 'read_audio_blob', url: 'blob:https://example.test/synthetic',
    nonce, until: clock.now() + 120_000 }, sender, resolve));
  assert.equal((await read()).file.dataBase64, 'AQID');
  assert.equal(shift, 60_000);
  await new Promise(setImmediate);
  variant = 'stalled'; step = 0;
  assert.equal((await read()).reason, 'attachment_unsupported');
  await new Promise(setImmediate);
  variant = 'cancel'; bodyStarted = Promise.withResolvers();
  const pending = read();
  await bodyStarted.promise;
  listener({ kind: 'cancel_audio_blob', nonce: 'another' }, sender);
  assert.equal(activeSignal.aborted, false);
  listener({ kind: 'cancel_audio_blob', nonce }, sender);
  assert.equal((await pending).reason, 'attachment_unsupported');
});

test('link routing is one-shot, trusted and bound to the armed coordinates', () => {
  let listener, arm; const messages = [];
  vm.runInNewContext(`(${visualLinkRouter.toString()})();`, {
    chrome: { runtime: { onMessage: { addListener(value) { arm = value; } }, sendMessage(value) { messages.push(value); } } },
    document: { addEventListener(type, value, capture) { assert.equal(type, 'click'); assert.equal(capture, true); listener = value; } }, Date,
  });
  const anchor = { nodeType: 1, tagName: 'A', target: '_blank', href: 'https://example.test/detail', hasAttribute: () => false };
  let cancelled = 0;
  const event = patch => ({ isTrusted: true, clientX: 40, clientY: 70, composedPath: () => [anchor], preventDefault() { cancelled++; }, stopImmediatePropagation() {}, ...patch });
  listener(event()); assert.equal(cancelled, 0, 'ordinary unarmed browsing is unaffected');
  arm({ kind: 'arm_link_click', x: 40, y: 70 });
  listener(event({ isTrusted: false })); listener(event({ clientX: 200 }));
  assert.equal(messages.length, 0, 'page-created clicks and another coordinate cannot route');
  listener(event()); assert.equal(cancelled, 1); assert.equal(messages.length, 1);
  assert.deepEqual(Object.keys(messages[0]).sort(), ['download', 'kind', 'url']);
  assert.equal(messages[0].url, anchor.href);
  listener(event()); assert.equal(messages.length, 1, 'an armed click is consumed once');
});

test('attachment preflight returns only the exact coordinate anchor and dispatches no click', () => {
  let listener; const replies = [];
  vm.runInNewContext(`(${visualAttachmentReceiver.toString()})();`, {
    chrome: { runtime: { onMessage: { addListener(fn) { listener = fn; } } } },
    document: { addEventListener() {}, elementFromPoint(x, y) { assert.equal(x, 12); assert.equal(y, 34); return { closest(selector) { assert.equal(selector, 'a[href]'); return { href: 'https://example.test/incoming' }; } }; } }, Date,
  });
  listener({kind:'resolve_attachment_link',x:12,y:34}, {}, value => replies.push(value));
  assert.equal(replies[0].url, 'https://example.test/incoming'); assert.deepEqual(Object.keys(replies[0]), ['url']);
});

test('attachment receiver registers synchronously and forwards only the active nonce once', () => {
  let receive, onMessage, expire;
  const replies = [], routed = [];
  const window = {
    addEventListener(_type, listener) { onMessage = listener; },
    removeEventListener() { onMessage = undefined; },
    postMessage() {},
  };
  vm.runInNewContext(`(${visualAttachmentReceiver.toString()})();`, {
    window, document: { addEventListener() {} }, Date,
    chrome: { runtime: { onMessage: { addListener(listener) { receive = listener; } },
      sendMessage(value) { routed.push(value); } } },
    setTimeout(callback) { expire = callback; return 1; }, clearTimeout() { expire = undefined; },
  });
  const nonce = '00000000-0000-4000-8000-000000000001';
  const arm = () => receive({ kind: 'arm_attachment_click', nonce, until: Date.now() + 5000 }, {}, value => replies.push(value.ready));
  const open = (match, url = 'https://example.test/file') =>
    onMessage({ source: window, data: { kind: 'trelio_attachment_open', nonce: match, url } });
  arm();
  assert.deepEqual(replies, [true], 'registration does not depend on a page-start listener');
  open('another nonce');
  open(nonce, { nativeUrl: 'https://example.test/forged' });
  open(nonce, 'https://example.test/' + 'a'.repeat(4096));
  assert.equal(routed.length, 0);
  open(nonce);
  assert.equal(routed.length, 1);
  assert.equal(onMessage, undefined);
  assert.equal(expire, undefined);

  arm();
  expire();
  assert.equal(onMessage, undefined);
  arm();
  receive({ kind: 'cancel_attachment_click' });
  assert.equal(onMessage, undefined);
});

test('a relay receipt belongs only to the live selected window and to messages after its press', () => {
  const viewer = {}, neighbour = {};
  let receive, observe, now = 10;
  const origin = 'https://viewer.test', until = Date.now() + 5000;
  const window = { origin, top: { frames: [neighbour, viewer] },
    addEventListener(name, listener) { assert.equal(name, 'message'); observe = listener; },
    removeEventListener() { observe = undefined; } };
  vm.runInNewContext(`(${visualAttachmentReceiver.toString()})();`, {
    window, Date, performance: { timeOrigin: 1000, now: () => now },
    chrome: { runtime: { onMessage: { addListener(listener) { receive = listener; } } } },
    setTimeout, clearTimeout,
  });
  const request = message => {
    let reply;
    receive(message, {}, result => { reply = result; });
    return reply;
  };
  const arm = { kind: 'watch_attachment_relay', origin, path: [1], until };
  const check = { kind: 'verify_attachment_relay', pressedAt: 1020, until };
  const event = { isTrusted: true, source: viewer, origin, get data() { assert.fail('private application data'); } };
  assert.equal(request({ ...arm, origin: 'https://other.test' }).ready, false);
  assert.equal(request(arm).ready, true);
  observe(event);
  now = 30;
  assert.equal(request(check).relayed, false, 'a message delivered during hover is too early');
  observe({ isTrusted: true, origin, source: neighbour });
  observe({ isTrusted: true, origin: 'https://other.test', source: viewer });
  observe({ isTrusted: false, origin, source: viewer });
  assert.equal(request(check).relayed, false);
  observe(event);
  assert.equal(request(check).relayed, true);
  assert.equal(request({ ...check, until: until + 1 }).relayed, false);
  request({ kind: 'cancel_attachment_click' });
  assert.equal(observe, undefined);
  assert.equal(request(check).relayed, false);
});

test('popup router changes window.open only during one explicit trusted file click and restores it', () => {
  const messages = [], timers = []; let message, click, calls = 0, now = 1000;
  const nativeOpen = () => { calls++; return 'native'; };
  const window = { open: nativeOpen,
    addEventListener(type, fn) { if (type === 'click') click = fn; else message = fn; },
    removeEventListener(type) { if (type === 'click') click = undefined; else message = undefined; },
    postMessage(value) { messages.push(value); } };
  const document = {};
  const start = vm.runInNewContext(`(${visualAttachmentRouter.toString()})`, { window, document, URL,
    Date: class extends Date { static now() { return now; } }, setTimeout(fn) { timers.push(fn); }, clearTimeout() {} });
  assert.equal(window.open, nativeOpen, 'ordinary page startup is untouched');
  const nonce = '00000000-0000-4000-8000-000000000001';
  const arm = () => start(nonce, 10, 20, now + 5000);
  arm(); click({isTrusted:false,clientX:10,clientY:20}); assert.equal(window.open('https://example.test/untrusted'), 'native');
  arm(); const cached = window.open; click({isTrusted:true,clientX:10,clientY:20}); assert.equal(window.open('https://example.test/incoming'), null);
  assert.equal(calls, 1); assert.equal(window.open, nativeOpen);
  assert.equal(messages.at(-1).kind, 'trelio_attachment_open'); assert.equal(messages.at(-1).url, 'https://example.test/incoming');
  assert.equal(cached('https://example.test/later'), 'native'); assert.equal(calls,2, 'cached temporary wrapper keeps the exact native function after disarm');
  arm(); message({source:window,data:{kind:'trelio_attachment_cancel',nonce}}); assert.equal(window.open,nativeOpen);
  arm(); now += 5001; timers.at(-1)(); assert.equal(window.open,nativeOpen, 'expiry restores the same original');

  const readOnly = { value: nativeOpen, writable: false, configurable: true, enumerable: true };
  Object.defineProperty(window, 'open', readOnly);
  assert.equal(arm(), true, 'a configurable property does not have to support assignment');
  assert.notEqual(window.open, nativeOpen);
  click({ isTrusted: true, clientX: 10, clientY: 20 });
  assert.equal(window.open('https://example.test/configurable'), null);
  assert.deepEqual(Object.getOwnPropertyDescriptor(window, 'open'), readOnly);

  document.baseURI = 'https://viewer.example.test/images/';
  arm(); click({ isTrusted: true, clientX: 10, clientY: 20 });
  window.open('photo.png');
  assert.equal(messages.at(-1).url, 'https://viewer.example.test/images/photo.png');
  arm(); click({ isTrusted: true, clientX: 10, clientY: 20 });
  window.open('x'.repeat(4096));
  assert.equal(messages.at(-1).url, '', 'the resolved URL stays bounded before crossing worlds');

  Object.defineProperty(window, 'open', { configurable: false });
  assert.equal(arm(), false, 'a genuinely frozen function is never overwritten');
  assert.equal(window.open, nativeOpen);
});

test('a cached startup opener can serve the current press, an expired file wrapper cannot consume the next one', () => {
  const calls = [], messages = [], listeners = new Map();
  class Form { submit() {} }
  class Iframe { set src(value) {} setAttribute() {} }
  class Element { click() {} dispatchEvent() {} }
  class Anchor extends Element {}
  const window = {
    HTMLAnchorElement: Anchor, open(value) { calls.push(value); },
    addEventListener(type, fn) { listeners.set(type, fn); },
    removeEventListener(type) { listeners.delete(type); },
    postMessage({ nonce, url }) { messages.push([nonce, url]); },
  };
  window.top = window;
  const context = vm.createContext({ window, HTMLFormElement: Form, HTMLIFrameElement: Iframe, HTMLAnchorElement: Anchor,
    document: { baseURI: 'https://viewer.example/' }, URL, Date, setTimeout, clearTimeout });
  vm.runInContext(`(${guardExternalPopups.toString()})(${externalApplicationUrl.toString()}, true)`, context);
  const cached = window.open.bind(window);
  const arm = vm.runInContext(`(${visualAttachmentRouter.toString()})`, context);
  const press = () => listeners.get('pointerdown')({ type: 'pointerdown', button: 0, isTrusted: true, clientX: 4, clientY: 7 });
  arm('first', 4, 7, Date.now() + 5000);
  const stale = window.open;
  press();
  cached('one');
  arm('second', 4, 7, Date.now() + 5000);
  press();
  stale('stale');
  cached('two');
  window.open = null;
  cached('ordinary');
  assert.deepEqual(calls, ['stale', 'ordinary']);
  assert.deepEqual(messages, [['first', 'https://viewer.example/one'], ['second', 'https://viewer.example/two']]);
  assert.equal(Object.hasOwn(Anchor.prototype, 'click'), false);
  assert.equal(Object.hasOwn(Anchor.prototype, 'dispatchEvent'), false);
  assert.equal(listeners.size, 0);
});

test('a parent popup needs a currently dispatching message from the selected viewer', () => {
  const calls = [], messages = [], selected = {}, sibling = {};
  const window = {
    frames: [sibling, selected], open(value) { calls.push(value); },
    addEventListener() {}, removeEventListener() {}, postMessage({ url }) { messages.push(url); },
  };
  const arm = vm.runInNewContext(`(${visualAttachmentRouter.toString()})`, {
    window, document: { baseURI: 'https://chat.example/' }, URL, Date, setTimeout, clearTimeout,
  });
  arm('parent', null, null, Date.now() + 5000, [1]);
  const event = { type: 'message', isTrusted: true, eventPhase: 2, source: selected };
  for (const props of [{ source: sibling }, { isTrusted: false }, { eventPhase: 0 }]) {
    window.event = { ...event, ...props };
    window.open('other');
  }
  window.event = event;
  window.open('original');
  assert.deepEqual(calls, ['other', 'other', 'other']);
  assert.deepEqual(messages, ['https://chat.example/original']);
});

test('only a cancellable embedded document GET from the selected click can replace a popup', () => {
  const listeners = new Map(), messages = [];
  const events = {
    addEventListener(name, fn) { listeners.set(name, fn); },
    removeEventListener(name, fn) { if (listeners.get(name) === fn) listeners.delete(name); },
  };
  const window = { ...events, top: {}, navigation: events, open() {}, postMessage: value => messages.push(value) };
  const arm = vm.runInNewContext(`(${visualAttachmentRouter.toString()})`, {
    window, document: { baseURI: 'https://viewer.example/' }, URL, Date, setTimeout, clearTimeout,
  });
  const destination = { url: 'https://viewer.example/original', sameDocument: false };
  function navigate(properties) {
    const event = { destination, isTrusted: true, cancelable: true, defaultPrevented: false,
      navigationType: 'push', downloadRequest: null, formData: null, preventDefault() { this.defaultPrevented = true; },
      ...properties };
    listeners.get('navigate')(event);
    return event.defaultPrevented;
  }
  assert.equal(arm('selected', 20, 40, Date.now() + 5000), true);
  assert.equal(navigate(), false, 'a page timer before the trusted input never claims the URL');
  listeners.get('click')({ isTrusted: true, clientX: 20, clientY: 40 });
  for (const other of [{ formData: {} }, { cancelable: false }, { isTrusted: false }, { navigationType: 'reload' },
    { destination: { ...destination, sameDocument: true } }, { downloadRequest: 'file.png' },
    { destination: { url: 'custom:external' } }]) assert.equal(navigate(other), false);
  assert.equal(messages.length, 0);
  assert.equal(navigate(), true);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].url, destination.url);
  assert.equal(listeners.size, 0, 'release all click, popup and navigation listeners together');
});
