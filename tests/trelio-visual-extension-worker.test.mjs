import { committedBrowserFrameUrl, createBrowserRequestPacing, createBrowserTabBudget } from '../host-runtime/scripts/trelio-browser-policy.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { inspectEmbeddedControl, projectEmbeddedControlPoint, visualExtensionWorker, visualDocumentResponsePolicy, visualDownloadSuffix, visualSvgOffscreenDocument } from '../host-runtime/scripts/trelio-visual-extension-worker.mjs';
import { externalApplicationUrl, visualAttachmentRouter, visualCopyLinkRouter } from '../host-runtime/scripts/trelio-visual-link-router.mjs';
import { visualCookieStateSource } from '../host-runtime/scripts/trelio-visual-cookie-state.mjs';
import { createHash, randomUUID, webcrypto } from 'node:crypto';
import { authenticateVisualBrowser, normalizeVisualAuthentication, visualAuthenticationFingerprint } from '../host-runtime/scripts/trelio-visual-session.mjs';
import { buildReadablePageUrlScript, projectVisualDocumentReference } from '../host-runtime/scripts/trelio-browser-text.mjs';

const tabSelector = { name: 'tab', source: 'query', target: 'query', prefix: 't.', format: 'opaque', maxLength: 80 };
const gidSelector = { name: 'gid', source: 'query-or-exact-fragment', target: 'fragment', prefix: '', format: 'decimal', maxLength: 14 };
const slideSelector = { name: 'slide', source: 'fragment', target: 'fragment', prefix: 'id.', format: 'opaque', maxLength: 120 };

// Materialize the same worker dependencies as the installed extension.
const startWorker = (config, context, pageAddress = 'undefined') => {
  context.AbortController ??= AbortController;
  context.chrome.contentSettings ??= { notifications: { async set() {}, async get() { return { setting: 'block' }; } } };
  // Keep the worker's actual policy in the VM with a controlled pacing clock.
  // Each test preserves its own timers for native replies, leases and cleanup.
  let time = 0;
  context.testPacing ??= { now: () => time, random: () => 0, async sleep(ms) { time += ms; } };
  return vm.runInNewContext(`(${visualExtensionWorker.toString()})(${JSON.stringify(config)}, ${visualCookieStateSource(config)}, () => (${createBrowserRequestPacing.toString()})(testPacing), ${createBrowserTabBudget.toString()}, ${visualDocumentResponsePolicy.toString()}, ${committedBrowserFrameUrl.toString()}, ${visualAttachmentRouter.toString()}, ${visualDownloadSuffix.toString()}, ${config.captureCopyLink ? visualCopyLinkRouter.toString() : 'undefined'}, ${pageAddress}, { inspect: ${inspectEmbeddedControl.toString()}, project: ${projectEmbeddedControlPoint.toString()} }, ${projectVisualDocumentReference.toString()}, ${externalApplicationUrl.toString()});`, context);
};
// Use the test process clock, not the extension's simulated lease or a
// fixed number of event-loop turns. Poll only the original reply buffer.
async function waitForWorkerReply(sent, id) {
  const deadline = performance.now() + 30_000;
  do {
    await new Promise(resolve => setTimeout(resolve, 1));
    const reply = sent.find(value => value.kind === 'result' && value.id === id);
    if (reply) return reply.result;
  } while (performance.now() < deadline);
  throw Error('synthetic_command_timeout');
}

/** Execute the actual materialised worker with a native input whose reply is
 * withheld until its dialog is answered. A listener-only mock would miss the
 * deadlock: the ORIGINAL mouseReleased promise must remain outstanding across
 * one or several independent model turns, without a second input dispatch. */
async function dialogWorker({ image = false, policyFailure, manual = false, profileAuthentication = false, immediateAck = false, bootstrapUrl, fixtureOnly = false, screenshot, layout, credentialCheck, armLink, resolveNavigationLink, textObservation, authenticationMessage, mouseWheel, policyRead, focusEmulation, resolvePausedResponse, windowState = 'normal', requestWindowFocus, requestWindowAttention, deferAuthentication = false, cookieApi, browserSecrets = false, secretHit = true, referenceRoutes = [], uploadChooser, fileUploadPickerPaths = [], clock = Date, leaseMs = 60_000, protectedFormProbe, plainInput = false, onPacingWait, standaloneBrowser = false, domAccess = false, renderedMime = 'text/html', manualSearchProbe, splitFrameFragment = false, pageAddress, embeddedButtonProbe, pngCodec, svgWire, copiedLink, origins = ['https://example.test'] } = {}) {
  const events = { addListener() {} }, sent = [], answers = [], policy = [], raster = [];
  const pngHeader = Buffer.alloc(36); pngHeader.writeUInt32BE(800, 16); pngHeader.writeUInt32BE(600, 20);
  const navigation=[], transport=[], nativeCommands=[], windowUpdates=[], tabUpdates=[], networkRules=[];
  const handoffs = [];
  let loseHandoffAck = false;
  const openTabs = new Set([1]);
  let windowCreated, windowRemoved, windowFocused, tabCreated, beforeRequest, beforeRedirect, headersReceived, detached, runtimeMessage, connections = 0, selectedTab = 1;
  let socket, nativeEvent, currentUrl = bootstrapUrl || 'about:blank', loaderId = 'original', clicks = 0, keys = 0, keyUps = 0, reads = 0, release, rejectInput, nextType = 'confirm', answerFails = false, nextDialog = false;
  let navigateDocument, copyNonce;
  const open = (type = nextType, message = 'Send the reviewed message?', extra = {}) => nativeEvent({ tabId: 1 }, 'Page.javascriptDialogOpening',
    { type, message, url: currentUrl, ...extra });
  let monotonicTime = 0;
  const dispatchTimes = [];
  const context = { URL, URLSearchParams, Date: clock, TextEncoder, Uint8Array, DataView, performance, atob, btoa, crypto: { randomUUID, subtle: webcrypto.subtle },
    Blob, createImageBitmap: pngCodec?.decode,
    testPacing: { now: () => monotonicTime, random: () => 0, async sleep(ms) { await onPacingWait?.(ms); monotonicTime += ms; } },
    // Keep real event-loop yields. Advance the monotonic timer by the actual
    // requested duration so the production pacing loop runs without wall time.
    setTimeout(fn, ms) { return setTimeout(() => { monotonicTime += ms; fn(); }, 0); }, clearTimeout,
    OffscreenCanvas: pngCodec?.Canvas ?? class {
      getContext() { return { fillRect() {}, fillText(value) { raster.push(value); } }; }
      async convertToBlob() { return { async arrayBuffer() { return Uint8Array.of(1, 2, 3).buffer; } }; }
    },
    chrome: {
      ...(embeddedButtonProbe ? { scripting: { executeScript: embeddedButtonProbe } } : {}),
      ...(copiedLink ? { scripting: { async executeScript({ args }) {
        const [, , , until, , clickUntil] = args;
        // Проверяем оба срока в реальном сообщении worker для страницы.
        assert.equal(until - clock.now(), 30_000);
        assert.equal(clickUntil - clock.now(), 3_500);
        return [{ result: true }];
      } } } : {}),
      ...(pngCodec || svgWire ? { downloads: { onDeterminingFilename: events, onCreated: events },
        webNavigation: { onCreatedNavigationTarget: events, onCommitted: events } } : {}),
      ...(svgWire ? { offscreen: { createDocument: svgWire.open, closeDocument: svgWire.close } } : {}),
      runtime: { id: 'fixture', onMessage: { addListener(fn) { runtimeMessage = fn; } },
        ...(svgWire ? { getURL: name => 'chrome-extension://fixture/' + name,
          sendMessage: message => svgWire.send(JSON.parse(JSON.stringify(message)), runtimeMessage) } : {}) },
      contentSettings: { notifications: {
        async set(value) { policy.push(JSON.parse(JSON.stringify(value))); if (policyFailure === 'write') throw Error('PRIVATE_NOTIFICATION_ERROR'); },
        async get() { return { setting: policyFailure === 'read' ? 'ask' : 'block' }; },
      } },
      debugger: { async detach(source) { detached(source); }, onDetach: { addListener(fn) { detached = fn; } }, onEvent: { addListener(fn) { nativeEvent = fn; } }, async attach() {},
        async sendCommand(source, method, args) {
          nativeCommands.push({ method, args: JSON.parse(JSON.stringify(args)),
            ...(source.sessionId ? { sessionId: source.sessionId } : {}) });
          if (method === 'Emulation.setFocusEmulationEnabled') await focusEmulation?.();
          if (['Fetch.continueRequest', 'Fetch.failRequest'].includes(method)) await resolvePausedResponse?.(method);
          if (method === 'Page.getFrameTree') {
            reads++;
            const address = new URL(currentUrl);
            const urlFragment = splitFrameFragment ? address.hash : '';
            if (urlFragment) address.hash = '';
            return { frameTree: { frame: { id: 'main', loaderId, mimeType: renderedMime, url: address.href, ...(urlFragment ? { urlFragment } : {}) },
              ...(uploadChooser?.url ? { childFrames: [{ frame: { id: 'picker', parentId: 'main', loaderId: 'picker-loader', url: uploadChooser.url } }] } : {}) } };
          }
          if (method === 'Page.getLayoutMetrics') {
            await layout?.();
            return { cssLayoutViewport: { clientWidth: 800, clientHeight: 600, pageX: 0, pageY: 0 }, cssContentSize: { x: 0, y: 0, width: 800, height: 600 } };
          }
          // Protocol-only native stub. Full PNG/MCP validation is independently
          // exercised by the real Chromium fixture, not this header stand-in.
          if (method === 'Page.captureScreenshot') {
            await screenshot?.();
            return { data: pngHeader.toString('base64') };
          }
          if (method === 'Input.dispatchMouseEvent' && args.type === 'mouseWheel') await mouseWheel?.();
          if (method === 'Input.dispatchMouseEvent' && args.type === 'mousePressed') dispatchTimes.push(['click', monotonicTime]);
          if (browserSecrets && method === 'Runtime.evaluate') {
            if (args.expression.startsWith('globalThis.__trelioSecretBrowserApply(')) return { result: { value: {
              outcome: 'succeeded', passwordFilled: protectedFormProbe?.('password-filled') === true,
            } } };
            if (args.expression.startsWith('globalThis.__trelioSecretBrowserCheckFollowingClick')) return { result: { value: secretHit } };
          }
          if (method === 'Input.dispatchMouseEvent' && args.type === 'mouseReleased') {
            clicks++;
            if (copyNonce) {
              runtimeMessage({ kind: 'route_copied_link', nonce: copyNonce, ...copiedLink() },
                { id: 'fixture', tab: { id: 1 }, frameId: 0, origin: new URL(currentUrl).origin });
              return {};
            }
            if (plainInput) return {};
            if (uploadChooser) {
              nativeEvent({ tabId: 1, ...(uploadChooser.outOfProcess ? { sessionId: 'foreign' } : {}) }, 'Page.fileChooserOpened',
                { frameId: 'picker', backendNodeId: 3, mode: 'selectSingle' });
              return {};
            }
            if (browserSecrets) {
              loaderId = 'new-document';
              nativeEvent({ tabId: 1 }, 'Page.frameNavigated', { frame: { id: 'main', loaderId, url: currentUrl } });
              return {};
            }
            if (immediateAck) { queueMicrotask(() => open()); return {}; }
            return new Promise((resolve, reject) => { release = resolve; rejectInput = reject; queueMicrotask(() => open()); });
          }
          if (method === 'Input.dispatchKeyEvent' && args.type === 'keyDown') {
            keys++;
            dispatchTimes.push(['Enter', monotonicTime]);
            if (plainInput) return {};
            return new Promise(resolve => { release = resolve; queueMicrotask(() => open()); });
          }
          if (method === 'Input.dispatchKeyEvent' && args.type === 'keyUp') keyUps++;
          if (method === 'Page.handleJavaScriptDialog') {
            answers.push(JSON.parse(JSON.stringify(args)));
            if (answerFails) throw Error('PRIVATE_UNKNOWN_NATIVE_ANSWER');
            nativeEvent({ tabId: 1 }, 'Page.javascriptDialogClosed', {});
            if (nextDialog) { nextDialog = false; queueMicrotask(() => open('alert', 'Message sent')); }
            else release?.({});
          }
          return {};
        } },
      webRequest: { onBeforeRequest: { addListener(fn) { beforeRequest = fn; } },
        onBeforeRedirect: { addListener(fn) { beforeRedirect = fn; } },
        onHeadersReceived: { addListener(fn) { headersReceived = fn; } } },
      cookies: cookieApi ?? { onChanged: events, async getAll() { return []; } },
      declarativeNetRequest: { async getSessionRules() { await policyRead?.(); return []; }, async updateSessionRules(value) { networkRules.push(JSON.parse(JSON.stringify(value))); } },
      windows: { onCreated: {addListener(fn){windowCreated=fn;}}, onRemoved: {addListener(fn){windowRemoved=fn;}},
        onFocusChanged: { addListener(fn) { windowFocused = fn; }, removeListener(fn) {
          assert.equal(windowFocused, fn);
          windowFocused = undefined;
        } },
        async getAll() { return [{ id: 1 }]; }, async remove(id){windowRemoved(id);},
        async get(id) { return { id, state: windowState, focused: false }; },
        async update(id, input) {
          windowUpdates.push({ id, input: JSON.parse(JSON.stringify(input)) });
          if (input.state) windowState = input.state;
          if (input.focused) {
            const result = await requestWindowFocus?.();
            if (result === 'async') setImmediate(() => windowFocused?.(id));
            return { ...await this.get(id), focused: result === true };
          }
          if (input.drawAttention) await requestWindowAttention?.();
          return this.get(id);
        } },
      tabs: { onCreated: { addListener(fn) { tabCreated = fn; } }, onRemoved: events,
        async query() { return [...openTabs].map(id => ({ id, windowId: 1, url: currentUrl, status: 'complete', active: id === selectedTab })); },
        async get(id) { return { id, url: currentUrl, status: 'complete' }; },
        async update(_id, input) {
          assert.equal(policy.length, 1, 'notification policy precedes provider navigation');
          tabUpdates.push(JSON.parse(JSON.stringify(input)));
          if (input.url) {
            navigation.push(input.url);
            if (input.url.startsWith('https:')) dispatchTimes.push(['navigate', monotonicTime]);
          }
          currentUrl = input.url || currentUrl;
          if (input.url) await navigateDocument?.(input.url);
          return { id: 1, url: currentUrl, status: 'complete' };
        },
        async sendMessage(_id, message, target) {
          if (message.kind === 'release_external_application') {
            handoffs.push(JSON.parse(JSON.stringify({ tabId: _id, message, target })));
            if (loseHandoffAck) throw Error('private ACK lost');
            return true;
          }
          if (message.kind === 'manual-completion-probe') return manualSearchProbe?.(message, target);
          if (message.kind === 'authentication-guard') return { blocked: (await credentialCheck?.()) === true };
          if (message.kind.startsWith('protected-password-') || message.kind === 'remember-password-submit'
            || message.kind === 'check-code-field') return protectedFormProbe?.(message.kind, message);
          if (message.kind === 'arm_link_click') await armLink?.();
          if (message.kind === 'arm_link_copy') { copyNonce = message.nonce; return { ready: true }; }
          if (message.kind === 'cancel_link_copy') { copyNonce = undefined; return {}; }
          if (message.kind === 'resolve_navigation_link') return resolveNavigationLink?.(message);
          if (authenticationMessage && message.kind.startsWith('authentication-')) return authenticationMessage(message, target);
          const observation = ['read_rendered_text', 'read_rendered_http_error'].includes(message.kind)
            && await textObservation?.(message);
          if (observation === true) return { error: 'credential_form_visible' };
          return { title: 'Site', text: 'Original site result', controls: [], nextOffset: null, scanLimited: false, ...observation };
        },
      },
    }, WebSocket: class { static OPEN = 1;
      constructor() { socket = this; this.readyState = 1; connections++; }
      send(value) { const message=JSON.parse(value);sent.push(message);transport.push(message.kind); }
      close(){this.readyState=3;transport.push('transport_closed');this.onclose?.();}
    },
  };
  startWorker({ origins, domains: [], matches: origins.map(origin => origin + '/*'),
    initialUrl: manualSearchProbe ? 'https://example.test/search?q=exact+query' : 'https://example.test/',
    ...(manualSearchProbe ? { manualCompletion: true, manualSearchParameter: 'q' } : {}),
    endpoint: 'ws://127.0.0.1/', token: 'synthetic', manual, profileAuthentication, externalNavigation: profileAuthentication, fixtureOnly,
    observationMode: image ? 'image' : 'text', standaloneBrowser, domAccess, redactCredentialForms: !image && (!browserSecrets || standaloneBrowser),
    attachmentDownloads: Boolean(pngCodec || svgWire),
    semanticControls: !image,
    browserSecrets, referenceRoutes, captureCopyLink: Boolean(copiedLink), fileUploads: !!uploadChooser, fileUploadPickerPaths,
    ...(authenticationMessage && !standaloneBrowser ? { authentication: true } : {}),
    ...(bootstrapUrl?{bootstrapUrl}:{}), deadlineAt: clock.now() + leaseMs }, context, pageAddress);
  const tick = () => new Promise(resolve => setImmediate(resolve));
  await tick(); socket.onopen(); let sequence = 0;
  const dispatch = async (operation, args = {}) => {
    const id = String(++sequence); socket.onmessage({ data: JSON.stringify({ id, operation, args }) });
    return waitForWorkerReply(sent, id);
  };
  if (!policyFailure && !deferAuthentication) await dispatch('restore-session-auth', { cookies: [], replace: false });
  const pauseDocument = async (frameId, contentType, tabId = 1) => {
    nativeEvent({ tabId }, 'Fetch.requestPaused', { frameId, requestId: frameId, resourceType: 'Document',
      responseStatusCode: 200, responseHeaders: [{ name: 'Content-Type', value: contentType }] });
    await tick();
  };
  return { dispatch, dispatchTimes, open, sent, answers, policy, raster, navigation, transport, nativeCommands, windowUpdates, tabUpdates, networkRules, runtimeMessage,
    handoffs, loseHandoffAck() { loseHandoffAck = true; },
    frameEvent: (method, params, tabId = 1, sessionId) =>
      nativeEvent(sessionId ? { tabId, sessionId } : { tabId }, method, params),
    restoreDocument(id) {
      loaderId = id;
      nativeEvent({ tabId: 1 }, 'Page.frameNavigated', { type: 'BackForwardCacheRestore', frame: { id: 'main', loaderId, url: currentUrl } });
    },
    replaceCommittedUrl(url) { currentUrl = url; },
    set navigateDocument(value) { navigateDocument = value; },
    selectTab(tabId) {
      if (!openTabs.has(tabId)) {
        openTabs.add(tabId);
        tabCreated({ id: tabId });
      }
      selectedTab = tabId;
    },
    reportRedirect(redirectUrl) { beforeRedirect({ tabId: 1, url: currentUrl, redirectUrl }); },
    reportDocumentRequest(url, requestId) { beforeRequest({ tabId: 1, url, requestId }); },
    reportHttpError(statusCode, requestId) { headersReceived({ tabId: 1, url: currentUrl, statusCode, requestId }); },
    pauseDocument,
    rejectDocument: (frameId, tabId = 1) => pauseDocument(frameId, 'text/html-invalid', tabId),
    allowDocument: (frameId, tabId = 1) => pauseDocument(frameId, 'text/html', tabId),
    detach: () => detached({ tabId: 1 }),
    addWindow:id=>windowCreated({id,type:'normal'}), removeWindow:id=>windowRemoved(id),
    disconnect:()=>socket.close(), connections:()=>connections, openTransport:()=>socket.onopen(),
    counts: () => ({ clicks, keys, keyUps, reads }),
    set type(value) { nextType = value; }, set failAnswer(value) { answerFails = value; }, set chain(value) { nextDialog = value; },
    humanClose() { nativeEvent({ tabId: 1 }, 'Page.javascriptDialogClosed', {}); release?.({}); },
    failInput() { rejectInput?.(Error('PRIVATE_INPUT_FAILURE')); },
  };
}

test('signed protected capture returns text without exposing a later dialog', async () => {
  const worker = await dialogWorker({ credentialCheck: () => true,
    textObservation: () => ({ title: '', scanLimited: true, credentialContentOmitted: true }) });
  const observation = await worker.dispatch('screenshot');
  assert.equal(observation.state, 'ready');
  assert.equal(observation.text, 'Original site result');
  assert.equal(observation.credentialContentOmitted, true);
  assert.equal(worker.nativeCommands.some(command => command.method === 'Page.captureScreenshot'), false);
  worker.open('alert', 'PRIVATE_PROTECTED_DIALOG');
  assert.deepEqual(await worker.dispatch('read-text'), { state: 'manual_input_required', reason: 'site_dialog_document_unverified' });
  assert.doesNotMatch(JSON.stringify(worker.sent), /PRIVATE_PROTECTED_DIALOG/u);
});

test('ordinary protected capture refuses a document replacement during its credential guard', async () => {
  let worker;
  worker = await dialogWorker({ standaloneBrowser: true, credentialCheck: () => {
    worker.restoreDocument('replacement');
    return true;
  } });
  const observation = await worker.dispatch('screenshot');
  assert.deepEqual(observation, { state: 'error', reason: 'stale_frame' });
  assert.equal(worker.nativeCommands.some(command => command.method === 'Page.captureScreenshot'), false);
});

test('a private PNG derivative fits the original raster without touching its browser document', async () => {
  function pngHeader(width, height) {
    // Test the admission boundary independently of native PNG decompression.
    const bytes = Buffer.alloc(33);
    Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').copy(bytes);
    bytes.writeUInt32BE(width, 16);
    bytes.writeUInt32BE(height, 20);
    return bytes;
  }
  const rasters = [];
  let decoded = 0, closed = 0;
  const pngCodec = {
    async decode(blob, options) {
      assert.equal(blob.type, 'image/png');
      assert.equal(options.imageOrientation, 'none');
      decoded++;
      const source = Buffer.from(await blob.arrayBuffer());
      return { width: source.readUInt32BE(16), height: source.readUInt32BE(20), close() { closed++; } };
    },
    Canvas: class {
      constructor(width, height) { this.width = width; this.height = height; }
      getContext(type) {
        assert.equal(type, '2d');
        return { drawImage(bitmap, x, y, width, height) {
          assert.ok(this.imageSmoothingEnabled);
          assert.equal(this.imageSmoothingQuality, 'high');
          assert.equal(x, 0);
          assert.equal(y, 0);
          rasters.push([bitmap.width, bitmap.height, width, height]);
        } };
      }
      async convertToBlob({ type }) {
        assert.equal(type, 'image/png');
        return new Blob([pngHeader(this.width, this.height)], { type });
      }
    },
  };
  const worker = await dialogWorker({ pngCodec });
  const initialBrowserState = [worker.nativeCommands.length, worker.tabUpdates.length, worker.networkRules.length];
  const fit = (width, height, maxEdge) => ({ dataBase64: pngHeader(width, height).toString('base64'), maxEdge });
  for (const [sourceWidth, sourceHeight, maxEdge, width, height] of [
    [960, 540, 200, 200, 113], [540, 960, 200, 113, 200], [1, 4096, 1, 1, 1], [32, 16, 800, 32, 16],
  ]) {
    assert.deepEqual(await worker.dispatch('fit-png-image', fit(sourceWidth, sourceHeight, maxEdge)), {
      state: 'ready', file: { dataBase64: pngHeader(width, height).toString('base64'), mimeType: 'image/png' }, width, height,
    });
    assert.deepEqual(rasters.at(-1), [sourceWidth, sourceHeight, width, height]);
  }
  for (const [args, reason] of [
    [{ ...fit(960, 540, 200), url: 'https://other.example.test/' }, 'attachment_unsupported'],
    [{ dataBase64: Buffer.alloc(33).toString('base64'), maxEdge: 800 }, 'attachment_unsupported'],
    [{ ...fit(960, 540, 200), dataBase64: fit(960, 540, 200).dataBase64 + '\n' }, 'attachment_unsupported'],
    [fit(960, 540, 0), 'attachment_unsupported'],
    [fit(960, 540, 2049), 'attachment_unsupported'],
    [fit(0, 960, 200), 'attachment_unsupported'],
    [fit(4097, 1, 200), 'attachment_too_large'],
    [fit(4096, 4096, 200), 'attachment_too_large'],
  ]) {
    assert.deepEqual(await worker.dispatch('fit-png-image', args), { state: 'error', reason });
  }
  assert.equal(decoded, 4);
  assert.equal(closed, 4);
  assert.deepEqual([worker.nativeCommands.length, worker.tabUpdates.length, worker.networkRules.length], initialBrowserState);

  const standalone = await dialogWorker({ pngCodec, standaloneBrowser: true });
  assert.deepEqual(await standalone.dispatch('fit-png-image', fit(960, 540, 200)), { state: 'error', reason: 'attachment_unsupported' });
  assert.equal(decoded, 4);
});

test('a private SVG render accepts one same-extension result and closes only its own offscreen page', async () => {
  const lifecycle = [];
  const verified = { state: 'ready', width: 1600, height: 900, file: { mimeType: 'image/png', dataBase64: 'cG5n' } };
  const source = { dataBase64: 'PHN2Zy8+', maxEdge: 1600 };
  const expectedSender = { id: 'fixture', url: 'chrome-extension://fixture/svg-rasterizer.html' };
  let outcome = verified, openFails = false;
  const svgWire = {
    async open(options) {
      lifecycle.push('open');
      assert.equal(options.url, 'svg-rasterizer.html');
      assert.deepEqual(Array.from(options.reasons), ['BLOBS']);
      if (openFails) throw Error('unowned existing document');
    },
    async close() { lifecycle.push('close'); },
    async send(message, receive) {
      lifecycle.push('send');
      assert.equal(message.kind, 'trelio-svg-rasterizer-request');
      assert.equal(message.dataBase64, source.dataBase64);
      assert.equal(message.maxEdge, source.maxEdge);
      const { requestId } = message;
      const result = { kind: 'trelio-svg-rasterizer-result', requestId, result: outcome };
      const acknowledge = value => lifecycle.push(value ? 'result' : 'error');
      receive(result, { ...expectedSender, url: 'https://example.test/svg-rasterizer.html' }, acknowledge);
      receive(result, { ...expectedSender, id: 'wrong-extension' }, acknowledge);
      receive(result, { ...expectedSender, tab: { id: 1 } }, acknowledge);
      receive({ ...result, requestId: randomUUID() }, expectedSender, acknowledge);
      receive(result, expectedSender, acknowledge);
      receive(result, expectedSender, acknowledge);
      return true;
    },
  };
  const worker = await dialogWorker({ svgWire });
  const browserCommands = worker.nativeCommands.length;
  assert.deepEqual(await worker.dispatch('fit-svg-image', source), verified);
  assert.deepEqual(lifecycle.splice(0), ['open', 'send', 'result', 'close']);
  outcome = { state: 'error', reason: 'attachment_too_large' };
  assert.deepEqual(await worker.dispatch('fit-svg-image', source), outcome);
  assert.deepEqual(lifecycle.splice(0), ['open', 'send', 'result', 'close']);
  openFails = true;
  assert.deepEqual(await worker.dispatch('fit-svg-image', source), { state: 'error', reason: 'attachment_unsupported' });
  assert.deepEqual(lifecycle.splice(0), ['open']);
  assert.equal(worker.nativeCommands.length, browserCommands);
  assert.deepEqual(await worker.dispatch('fit-svg-image', { ...source, url: 'https://example.test' }),
    { state: 'error', reason: 'attachment_unsupported' });
  assert.deepEqual(lifecycle, []);
});

test('the isolated SVG receiver checks XML and external dependencies before static image decode', async () => {
  const namespaceURI = 'http://www.w3.org/2000/svg';
  const root = { localName: 'svg', namespaceURI, attributes: [] };
  const element = (localName, fields) => ({ localName,
    attributes: Object.entries(fields).map(([name, value]) => ({ name, localName: name.split(':').at(-1), value })) });
  const localSvg = '<svg xmlns="http://www.w3.org/2000/svg"/>';
  const embeds = [
    element('image', { href: 'data:image/png;base64,ZW1iZWRkZWQ=' }),
    element('use', { 'xlink:href': '#object' }),
    element('a', { href: 'https://example.test/ordinary-link' }),
    element('rect', { style: 'fill:url("#local-pattern")' }),
  ];
  async function render(svg, { child, namespace = namespaceURI, xmlError = false, tainted = false } = {}) {
    let receive, decodes = 0, revoked = 0, parsed = 0, replies = 0;
    const sent = new Promise(resolve => {
      const context = {
        Uint8Array, TextDecoder, Blob, atob, btoa,
        chrome: { runtime: { id: 'fixture', getURL: name => 'chrome-extension://fixture/' + name,
          onMessage: { addListener(listener) { receive = listener; } },
          async sendMessage(message) { resolve(JSON.parse(JSON.stringify(message))); } } },
        DOMParser: class { parseFromString(_value, contentType) {
          assert.equal(contentType, 'image/svg+xml');
          parsed++;
          return { documentElement: { ...root, namespaceURI: namespace }, doctype: null,
            getElementsByTagNameNS: () => xmlError ? [1] : [],
            getElementsByTagName: () => child ? [root, child] : [root, ...embeds] };
        } },
        URL: { createObjectURL(blob) { assert.equal(blob.type, 'image/svg+xml'); return 'blob:closed'; },
          revokeObjectURL(url) { assert.equal(url, 'blob:closed'); revoked++; } },
        Image: class {
          naturalWidth = 160;
          naturalHeight = 90;
          async decode() { assert.equal(this.src, 'blob:closed'); decodes++; }
        },
        OffscreenCanvas: class {
          constructor(width, height) { assert.equal(width, 1600); assert.equal(height, 900); }
          getContext() { return { drawImage() {} }; }
          async convertToBlob() {
            if (tainted) throw Error('arbitrary native security failure');
            return new Blob(['png'], { type: 'image/png' });
          }
        },
      };
      vm.runInNewContext(`(${visualSvgOffscreenDocument.toString()})();`, context);
      const message = { kind: 'trelio-svg-rasterizer-request', requestId: randomUUID(), deadlineAt: Date.now() + 1000,
        maxEdge: 1600, dataBase64: Buffer.from(svg).toString('base64') };
      const sender = { id: 'fixture', url: 'chrome-extension://fixture/worker.js' };
      const respond = () => { replies++; };
      receive(message, { ...sender, url: 'https://example.test/worker.js' }, respond);
      receive(message, sender, respond);
      receive(message, sender, respond);
    });
    const message = await sent;
    assert.equal(message.kind, 'trelio-svg-rasterizer-result');
    assert.equal(replies, 1);
    return { result: message.result, decodes, revoked, parsed };
  }
  assert.deepEqual(await render(localSvg), {
    result: { state: 'ready', width: 1600, height: 900, file: { mimeType: 'image/png', dataBase64: 'cG5n' } },
    decodes: 1, revoked: 1, parsed: 1,
  });
  const refusal = { state: 'error', reason: 'attachment_unsupported' };
  for (const options of [
    { child: element('image', { href: 'https://example.test/pixel.png' }) },
    { child: element('use', { 'xlink:href': 'other.svg#shape' }) },
    { child: element('rect', { fill: 'url(https://example.test/pattern.svg#shape)' }) },
    { child: { ...element('style', {}), textContent: '@\\69mport "other.css"' } },
    { child: { ...element('style', {}), textContent: '.x { stroke:u\\72 l("other.svg") }' } },
    { namespace: null }, { xmlError: true },
  ]) {
    assert.deepEqual(await render(localSvg, options), { result: refusal, decodes: 0, revoked: 0, parsed: 1 });
  }
  assert.deepEqual(await render('<!DOCTYPE svg SYSTEM "https://example.test/dtd">' + localSvg),
    { result: refusal, decodes: 0, revoked: 0, parsed: 0 });
  assert.deepEqual(await render(localSvg, { tainted: true }),
    { result: refusal, decodes: 1, revoked: 1, parsed: 1 });
});

test('one managed worker spaces mixed navigation, clicks, Enter and submit with the same dispatch clock', async () => {
  const worker = await dialogWorker({ plainInput: true, resolveNavigationLink: () => ({ url: 'https://example.test/source' }) });
  const ready = value => { assert.equal(value.state, 'ready'); return value; };
  const point = view => ({ frameId: view.frameId, x: 25, y: 25 });
  let view = ready(await worker.dispatch('read-text'));
  view = ready(await worker.dispatch('click', point(view)));
  view = ready(await worker.dispatch('key', { frameId: view.frameId, key: 'Enter' }));
  view = ready(await worker.dispatch('submit', { action: 'click', ...point(view) }));
  view = ready(await worker.dispatch('request-ready', { frameId: view.frameId }));
  view = ready(await worker.dispatch('submit', { action: 'key', frameId: view.frameId, key: 'Enter' }));
  view = ready(await worker.dispatch('follow-link', point(view)));
  ready(await worker.dispatch('navigate', { url: 'https://example.test/next' }));
  assert.deepEqual(worker.dispatchTimes.map(([action]) => action), ['navigate', 'click', 'Enter', 'click', 'Enter', 'navigate', 'navigate']);
  for (const [index, [, time]] of worker.dispatchTimes.entries()) {
    if (index) assert.equal(time - worker.dispatchTimes[index - 1][1], index === 4 ? 2600 : 2000);
  }
});

test('a frame that expires during the pacing wait cannot dispatch native input', async () => {
  let wallTime = 100_000;
  const clock = class extends Date { static now() { return wallTime; } };
  const worker = await dialogWorker({ plainInput: true, leaseMs: 120_000, clock,
    onPacingWait: ms => { wallTime += ms; } });
  const view = await worker.dispatch('read-text');
  assert.equal(view.state, 'ready');
  wallTime += 59_000;
  const point = { frameId: view.frameId, x: 25, y: 25 };
  assert.equal((await worker.dispatch('click', point)).reason, 'stale_frame');
  assert.equal(worker.counts().clicks, 0);
  const renewed = await worker.dispatch('read-text');
  assert.equal((await worker.dispatch('click', { ...point, frameId: renewed.frameId })).state, 'ready');
  assert.equal(worker.counts().clicks, 1);
});

test('a signed editor route projects only the top document ID and its valid selected tab', async () => {
  const worker = await dialogWorker({ referenceRoutes: [
    { origin: 'https://example.test', prefix: '/docs/d/', suffix: '/edit', selector: tabSelector },
    { origin: 'https://example.test', prefix: '/sheets/d/', suffix: '/edit', selector: gidSelector },
  ] });
  for (const [input, expected] of [
    ['/docs/d/document_1234/edit?state=PRIVATE&tab=t.2#PRIVATE', '/docs/d/document_1234/edit?tab=t.2'],
    ['/sheets/d/document_1234/edit?gid=3&private=PRIVATE#gid=3', '/sheets/d/document_1234/edit#gid=3'],
    ['/docs/d/document_1234/edit?tab=t.1&tab=t.2', undefined],
    ['/sheets/d/document_1234/edit?gid=2#gid=3', undefined],
    ['/docs/d/document_1234/export?private=PRIVATE', undefined],
  ]) {
    assert.equal((await worker.dispatch('navigate', { url: 'https://example.test' + input })).state, 'ready');
    const result = await worker.dispatch('read-text');
    assert.equal(result.state, 'ready');
    assert.equal(result.documentReference, expected && 'https://example.test' + expected);
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE/u);
  }
});

test('a signed presentation route projects the committed slide fragment without leaking other URL data', async () => {
  const worker = await dialogWorker({ splitFrameFragment: true, referenceRoutes: [
    { origin: 'https://example.test', prefix: '/presentation/d/', suffix: '/edit', selector: slideSelector },
  ] });
  const deck = 'https://example.test/presentation/d/presentation_1234/edit';
  for (const [location, expected] of [
    ['?private=PRIVATE#slide=id.sample_42&other=PRIVATE', deck + '#slide=id.sample_42'],
    ['?slide=id.ignored#private=PRIVATE', deck],
    ['#slide=id.one&slide=id.two', undefined],
    ['#slide=id.unsafe%2Fvalue', undefined],
  ]) {
    assert.equal((await worker.dispatch('navigate', { url: deck + location })).state, 'ready');
    const view = await worker.dispatch('read-text');
    assert.equal(view.state, 'ready');
    assert.equal(view.documentReference, expected);
    assert.doesNotMatch(JSON.stringify(view), /PRIVATE/u);
  }
});

test('ordered items read the bound route and expire any input permission across same-document changes', async () => {
  const origin = 'https://example.test';
  const signedUrl = origin + '/records/d/document_1234/edit';
  const policy = { root: [{ id: 'sections' }], item: { role: 'tab' }, idPrefix: 'record-' };
  const readArgs = { readOrderedItems: true, offset: 0 };
  const reads = [];
  let action = 'normal', worker;
  const page = { offset: 0, total: 2, ids: ['overview', 'history'], selectedId: 'history', orderSha256: 'a'.repeat(64) };
  worker = await dialogWorker({ plainInput: true, leaseMs: 120_000, referenceRoutes: [
    { origin, prefix: '/records/d/', suffix: '/edit', selector: tabSelector, orderedItems: policy },
    { origin, prefix: '/other/d/', suffix: '/edit', selector: tabSelector },
  ], textObservation(message) {
    if (!message.readOrderedItems) {
      if (action === 'replace') worker.replaceCommittedUrl(signedUrl + '?tab=t.overview');
      return undefined;
    }
    reads.push(JSON.parse(JSON.stringify(message)));
    if (action === 'credential') return true;
    if (action === 'replace') worker.replaceCommittedUrl(signedUrl + '?tab=t.overview');
    const orderedItems = action === 'mismatch' ? { ...page, selectedId: 'overview' } : page;
    return { title: '', text: '', controls: [], nextControlsOffset: null, orderedItems };
  } });
  const navigate = url => worker.dispatch('navigate', { url });
  const read = () => worker.dispatch('read-text', readArgs);
  const input = frameId => worker.dispatch('click', { frameId, x: 25, y: 25 });
  const ordinary = await navigate(signedUrl + '?tab=t.history&tracking=PRIVATE_TRAIL');
  assert.equal(ordinary.state, 'ready');
  const view = await read();
  assert.equal(view.state, 'ready', view.reason);
  assert.deepEqual(view.orderedItems, page);
  assert.deepEqual(reads[0].orderedItemsPolicy, policy);
  assert.equal(view.documentReference, signedUrl + '?tab=t.history');
  assert.doesNotMatch(JSON.stringify(view), /PRIVATE_TRAIL|orderedItemsPolicy|sections/u);
  assert.equal((await input(view.frameId)).reason, 'stale_frame');
  assert.equal((await input(ordinary.frameId)).reason, 'stale_frame');
  assert.equal((await worker.dispatch('key', { frameId: view.frameId, key: 'Enter' })).reason, 'stale_frame');
  assert.equal(worker.counts().clicks, 0);

  action = 'replace';
  const staleText = await worker.dispatch('read-text');
  assert.equal(staleText.reason, 'stale_frame');
  assert.equal(staleText.documentReference, undefined);
  worker.replaceCommittedUrl(signedUrl + '?tab=t.history');
  for (const [mode, reason] of [['credential', 'manual_control_active'], ['mismatch', 'stale_frame'], ['replace', 'stale_frame']]) {
    action = mode;
    const result = await read();
    assert.equal(result.reason, reason);
    assert.equal(result.orderedItems, undefined);
  }
  const previous = reads.length;
  worker.replaceCommittedUrl(signedUrl + '?tab=t.overview&tab=t.history');
  assert.equal((await read()).reason, 'invalid_input');
  worker.replaceCommittedUrl(signedUrl);
  assert.equal((await read()).reason, 'stale_frame');
  worker.replaceCommittedUrl(signedUrl.replace('/records/', '/other/') + '?tab=t.history');
  assert.equal((await read()).reason, 'invalid_input');
  assert.equal(reads.length, previous);

  const standalone = await dialogWorker({ standaloneBrowser: true,
    referenceRoutes: [{ origin, prefix: '/records/d/', suffix: '/edit', selector: tabSelector, orderedItems: policy }] });
  assert.equal((await standalone.dispatch('navigate', { url: signedUrl + '?tab=t.history' })).state, 'ready');
  assert.equal((await standalone.dispatch('read-text', readArgs)).reason, 'invalid_input');
});

test('exact page controls bind rows and input to the committed path', async () => {
  const origin = 'https://example.test';
  const opened = origin + '/account/active/catalogue';
  const row = { role: 'row', label: 'Synthetic catalogue row', rowIndex: 1, x: 220, y: 120 };
  let replaceWhileReading = false, worker;
  worker = await dialogWorker({ origins: [origin, 'https://second.example.test'], plainInput: true, textObservation() {
    if (replaceWhileReading) worker.replaceCommittedUrl(origin + '/home');
    return { controls: [row] };
  } });
  assert.equal((await worker.dispatch('navigate', { url: opened })).state, 'ready');
  const unrelated = await worker.dispatch('read-text', { expectedPageUrl: origin + '/catalogue', includeControls: true });
  assert.equal(unrelated.reason, 'stale_frame');
  assert.equal(unrelated.controls, undefined);
  const read = () => worker.dispatch('read-text', { expectedPageUrl: opened, includeControls: true });
  const page = await read();
  assert.equal(page.pageVerified, true);
  assert.equal(page.controls[0].label, row.label);
  assert.equal(page.pageUrl, undefined);
  assert.equal(page.documentReference, undefined);

  worker.replaceCommittedUrl(origin + '/account/another/catalogue');
  const staleClick = await worker.dispatch('click', { frameId: page.frameId, x: row.x, y: row.y });
  assert.equal(staleClick.reason, 'stale_frame');
  assert.equal(worker.counts().clicks, 0);
  for (const other of [origin + '/account/another/catalogue', origin + '/other',
    opened + '?q=other', 'https://second.example.test/account/active/catalogue']) {
    worker.replaceCommittedUrl(other);
    const refused = await read();
    assert.equal(refused.reason, 'stale_frame');
    assert.equal(refused.controls, undefined);
  }
  worker.replaceCommittedUrl(opened);
  replaceWhileReading = true;
  assert.equal((await read()).reason, 'stale_frame');
  assert.equal(worker.counts().clicks, 0);
});

test('exact page reads bind a provider parameter and fragment without disclosing the address', async () => {
  const origin = 'https://example.test';
  const expected = origin + '/app?label=two+words#section/home';
  let changedDuringRead, observations = 0, worker;
  worker = await dialogWorker({ splitFrameFragment: true, pageAddress: buildReadablePageUrlScript(), textObservation() {
    observations++;
    if (changedDuringRead) worker.replaceCommittedUrl(origin + '/app?label=two+words#section/other');
    return { text: 'Approved view' };
  } });
  const ordinaryPage = expected.split('#')[0];
  assert.equal((await worker.dispatch('navigate', { url: ordinaryPage })).state, 'ready');
  assert.equal((await worker.dispatch('read-text', {})).pageUrl, ordinaryPage);
  worker.replaceCommittedUrl(ordinaryPage.replace('label=', 'signature='));
  assert.equal((await worker.dispatch('read-text', {})).pageUrl, undefined);
  assert.equal((await worker.dispatch('navigate', { url: expected })).state, 'ready');
  worker.replaceCommittedUrl(expected.replace('+', '%20'));
  const read = () => worker.dispatch('read-text', { expectedPageUrl: expected, includeControls: false });
  const page = await read();
  assert.equal(page.pageVerified, true);
  assert.equal(page.text, 'Approved view');
  assert.equal(page.pageUrl, undefined);
  const readsAfterVerifiedPage = observations;
  for (const other of [expected.replace('label=', 'filter='), expected.replace('two', 'one'),
    expected.replace('#', '&extra=other#'), expected.replace('/home', '/other'), expected.split('#')[0]]) {
    worker.replaceCommittedUrl(other);
    const refused = await read();
    assert.equal(refused.reason, 'stale_frame');
    assert.equal(refused.text, undefined);
    assert.equal(refused.pageUrl, undefined);
  }
  assert.equal(observations, readsAfterVerifiedPage, 'reject a changed route before reading its text');
  worker.replaceCommittedUrl(expected);
  changedDuringRead = true;
  const stale = await read();
  assert.equal(stale.reason, 'stale_frame');
  assert.equal(stale.text, undefined);
  assert.equal(observations, readsAfterVerifiedPage + 1);
});

test('ordinary control matching binds a click to the previously observed selected list item', async () => {
  const source = 'https://example.test/document/d/document_1234/edit';
  const recipe = { rootPath: [{ className: 'sidebar' }, { role: 'list' }], itemPath: [{ className: 'group' }, { role: 'listitem' }],
    labelField: { className: 'caption' }, details: { className: 'details' }, selectedClass: 'active' };
  const card = { role: 'listitem', label: 'Previous version', itemText: 'Reviewer',
    itemTop: 16, x: 620, y: 70, selected: true };
  let key = 'original-handles', x = 756;
  const worker = await dialogWorker({ plainInput: true, referenceRoutes: [
    { origin: 'https://example.test', prefix: '/document/d/', suffix: '/edit', selector: tabSelector, listFields: recipe },
  ], textObservation(request) {
    if (!request.controlView && !request.controlMatch) return {};
    assert.deepEqual(JSON.parse(JSON.stringify(request.listFieldPolicy)), recipe);
    if (request.controlMatch) {
      assert.equal(request.listSelection.offset, 5);
      if (request.listSelection.key !== key) return { error: 'embedded_panel_unavailable' };
      return { title: '', text: '', controls: [{ role: 'button', label: 'Options', x, y: 68 }],
        privateControlMatch: 'same-button', nextControlsOffset: null };
    }
    return { title: '', text: '', listFields: true, controls: [card],
      listViewport: { top: 0, remaining: 0, height: 100 }, nextControlsOffset: null, privateListSelection: key };
  } });
  const read = () => worker.dispatch('read-text', { controlView: 'list-items', controlOffset: 5 });
  const match = frame => worker.dispatch('read-text', { controlMatch: { role: 'button', labels: ['Options'], withinSelectedItem: frame.frameId } });
  const click = frame => worker.dispatch('click', { frameId: frame.frameId, x: frame.controls[0].x, y: frame.controls[0].y });
  const normal = await worker.dispatch('navigate', { url: source });
  assert.equal(normal.state, 'ready');
  assert.equal((await match(normal)).reason, 'stale_frame');
  const first = await read();
  assert.equal(first.listFields, true);
  assert.ok(!JSON.stringify(first).includes('original-handles'));
  const marked = await match(first);
  assert.equal(marked.state, 'ready', marked.reason);
  key = 'replacement-handles';
  assert.equal((await click(marked)).reason, 'stale_frame');
  assert.equal(worker.counts().clicks, 0);
  const second = await read();
  const reviewed = await match(second);
  assert.equal(reviewed.state, 'ready', reviewed.reason);
  x = 747;
  assert.equal((await click(reviewed)).state, 'ready');
  assert.equal(worker.counts().clicks, 1);
  const presses = worker.nativeCommands.filter(entry => entry.method === 'Input.dispatchMouseEvent' && entry.args.type === 'mousePressed');
  assert.deepEqual(presses.map(({args}) => [args.x, args.y]), [[747, 68]]);
});

test('a signed child button keeps the reviewed point in the same frame and element', async () => {
  const source = 'https://example.test/document/d/document_1234/edit';
  const route = { origin: 'https://picker.test', pathPrefix: '/chooser/' };
  const button = { ...route, id: 'apply', labels: ['Apply change'] };
  let replacement = 'document';
  const worker = await dialogWorker({ plainInput: true, origins: ['https://example.test', route.origin], referenceRoutes: [
    { origin: 'https://example.test', prefix: '/document/d/', suffix: '/edit', selector: tabSelector, embeddedButtons: [button] },
  ], embeddedButtonProbe({ target, args }) {
    assert.deepEqual({ ...args[0] }, route);
    if (target.allFrames) {
      assert.deepEqual([...args[1]], button.labels);
      const afterHover = args[2] !== null;
      if (afterHover) assert.deepEqual({ ...args[2] }, { x: 23, y: 42 });
      return [{ frameId: 0, result: null }, { frameId: 7, documentId: afterHover && replacement === 'document' ? 'new-document' : 'stable',
        result: { control: afterHover && replacement === 'occluded' ? null : {
          x: 23, y: 42, handle: afterHover && replacement === 'element' ? 'new-element' : 'same-element',
          action: afterHover && replacement === 'nested-action' ? 'new-action' : 'same-action',
        } } }];
    }
    assert.deepEqual([...target.frameIds], [0]);
    assert.deepEqual({ ...args[1] }, { x: 23, y: 42 });
    return [{ result: { x: 111, y: 242, embedding: 'same-frame' } }];
  } });
  const original = await worker.dispatch('navigate', { url: source });
  assert.equal(original.state, 'ready');
  const clickButton = frameId => worker.dispatch('click-embedded-button', { frameId, buttonId: 'apply' });
  assert.equal((await worker.dispatch('click-embedded-button', { frameId: original.frameId, buttonId: 'foreign' })).reason, 'invalid_input');
  assert.equal((await clickButton(original.frameId)).reason, 'panel_input_not_dispatched');
  assert.equal(worker.counts().clicks, 0);
  for (const kind of ['element', 'nested-action', 'occluded']) {
    replacement = kind;
    const fresh = await worker.dispatch('read-text');
    assert.equal((await clickButton(fresh.frameId)).reason, 'panel_input_not_dispatched', kind);
    assert.equal(worker.counts().clicks, 0, kind);
  }
  replacement = null;
  const beforeAddressChange = await worker.dispatch('read-text');
  worker.replaceCommittedUrl(source.replace('document_1234', 'different_document_5678'));
  assert.equal((await clickButton(beforeAddressChange.frameId)).reason, 'panel_input_not_dispatched');
  assert.equal(worker.counts().clicks, 0);
  worker.replaceCommittedUrl(source);
  const fresh = await worker.dispatch('read-text');
  assert.equal((await clickButton(fresh.frameId)).state, 'ready');
  const presses = worker.nativeCommands.filter(entry => entry.method === 'Input.dispatchMouseEvent' && entry.args.type === 'mousePressed');
  assert.deepEqual(presses.map(({args}) => [args.x, args.y]), [[111, 242]]);
});

test('calendar link navigation reaches a visible same-origin conversation without sending page input', async () => {
  const home = 'https://example.test/mail/#chat/home';
  const conversation = 'https://example.test/mail/#chat/space/conversation';
  let destination = conversation, changeDocument = false;
  const worker = await dialogWorker({ image: true, resolveNavigationLink(message) {
    assert.deepEqual({ x: message.x, y: message.y }, { x: 25, y: 30 });
    if (changeDocument) worker.restoreDocument('replacement');
    return destination ? { url: destination } : null;
  } });
  let observed = await worker.dispatch('navigate', { url: home });
  const before = [...worker.navigation];
  const openLink = () => worker.dispatch('follow-link', { frameId: observed.frameId, x: 25, y: 30 });
  assert.equal((await openLink()).state, 'ready');
  assert.deepEqual(worker.navigation, [...before, conversation]);
  // Neither a missing link nor a foreign target may invoke native input.
  for (const [link, reason] of [[null, 'navigation_blocked'], ['https://other.test/conversation', 'navigation_origin_mismatch'],
    ['javascript:void(0)', 'navigation_origin_mismatch']]) {
    destination = link;
    observed = await worker.dispatch('screenshot');
    assert.equal((await openLink()).reason, reason);
  }
  destination = conversation;
  observed = await worker.dispatch('screenshot');
  changeDocument = true;
  assert.equal((await openLink()).reason, 'stale_frame');
  assert.deepEqual(worker.navigation, [...before, conversation]);
  assert.ok(worker.nativeCommands.every(({ method }) => !method.startsWith('Input.')));
});

test('a refused redirect takes priority over an old allowed tab URL before capture', async () => {
  const worker = await dialogWorker({ image: true });
  worker.reportRedirect('https://outside.test/');
  // Chromium still advertises the previous URL. The policy refusal must be
  // returned before the worker asks that document for pixels.
  assert.deepEqual(await worker.dispatch('screenshot'), { state: 'error', reason: 'navigation_origin_mismatch' });
  assert.ok(worker.nativeCommands.every(({ method }) => method !== 'Page.captureScreenshot'));

  const recovery = 'https://example.test/allowed';
  worker.reportDocumentRequest(recovery);
  assert.equal((await worker.dispatch('navigate', { url: recovery })).state, 'ready');
});

test('Fetch stops a forbidden main-document redirect before Chromium can request its destination', async () => {
  for (const [status, location] of [[302, 'https://outside.test/PRIVATE'], [307, 'http://example.test/PRIVATE']]) {
    const worker = await dialogWorker({ image: true });
    // The first response can precede the first committed page. No browser
    // onBeforeRedirect event is expected when Fetch ends that response here.
    worker.frameEvent('Fetch.requestPaused', {
      frameId: 'main', requestId: 'redirect', resourceType: 'Document',
      request: { method: 'GET', url: 'https://example.test/' },
      responseStatusCode: status, responseHeaders: [{ name: 'Location', value: location }],
    });
    const blocked = await worker.dispatch('screenshot');
    assert.deepEqual(worker.nativeCommands.filter(command => command.args.requestId === 'redirect'), [
      { method: 'Fetch.fulfillRequest', args: { requestId: 'redirect', responseCode: 204,
        responseHeaders: [{ name: 'Cache-Control', value: 'no-store' }], body: '' } },
    ]);
    assert.deepEqual(blocked, { state: 'error', reason: 'navigation_origin_mismatch' });
    assert.ok(worker.nativeCommands.every(({ method }) => method !== 'Page.captureScreenshot'));
    assert.doesNotMatch(JSON.stringify(worker.sent), /PRIVATE/u);

    // The same worker must recover on the next permitted navigation.
    worker.navigateDocument = url => worker.reportDocumentRequest(url);
    assert.equal((await worker.dispatch('navigate', { url: 'https://example.test/home' })).state, 'ready');
  }
});

test('Fetch continues permitted main-document redirects and leaves embedded redirects to the child guard', async () => {
  const worker = await dialogWorker({ image: true, origins: ['https://example.test', 'https://allowed.test'] });
  worker.frameEvent('Page.frameAttached', { frameId: 'child', parentFrameId: 'main' });
  // A permitted top-level hop can change origin. Child documents have
  // their own response checks even when their origin cannot be opened as top.
  for (const [frameId, status, location] of [
    ['main', 301, 'https://allowed.test/next'], ['main', 303, '../next'], ['child', 308, 'https://outside.test/next'],
  ]) {
    const requestId = String(status);
    worker.frameEvent('Fetch.requestPaused', {
      frameId, requestId, resourceType: 'Document', request: { method: 'GET', url: 'https://example.test/start/' },
      responseStatusCode: status, responseHeaders: [{ name: 'Location', value: location }],
    });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(worker.nativeCommands.filter(command => command.args.requestId === requestId),
      [{ method: 'Fetch.continueRequest', args: { requestId } }]);
  }
  assert.equal((await worker.dispatch('screenshot')).state, 'ready');
});

test('exact read binds the canonical main document before and after extraction without a second navigation', async () => {
  const url = 'https://example.test/public/synthetic123';
  const other = 'https://example.test/public/other123';
  const reads = [];
  let changedDuringRead = false;
  const worker = await dialogWorker({ textObservation(message) {
    reads.push(message);
    if (changedDuringRead) worker.replaceCommittedUrl(other);
  } });
  const first = await worker.dispatch('navigate', { url, expectedDocumentUrl: url });
  assert.equal(first.verifiedDocumentUrl, url);
  assert.equal(first.text, 'Original site result');
  const second = await worker.dispatch('read-text', { expectedDocumentUrl: url, offset: 100 });
  assert.equal(second.verifiedDocumentUrl, url);
  assert.equal(reads.at(-1).offset, 100);
  assert.equal(reads.at(-1).includeControls, false);
  assert.equal(reads.at(-1).expectedDocumentUrl, undefined, 'only the browser compares the committed URL');
  const n = reads.length;
  assert.deepEqual(await worker.dispatch('read-text', { expectedDocumentUrl: other }), { state: 'error', reason: 'stale_frame' });
  assert.equal(reads.length, n, 'a same-origin redirect must not extract another document');
  changedDuringRead = true;
  assert.deepEqual(await worker.dispatch('read-text', { expectedDocumentUrl: url }), { state: 'error', reason: 'stale_frame' });
  assert.equal(worker.navigation.filter(address => address === url).length, 1);
  assert.equal(worker.counts().clicks + worker.counts().keys, 0);
  assert.equal((await worker.dispatch('read-text')).verifiedDocumentUrl, undefined, 'ordinary observation remains compatible');
});

test('discussion copy rejects an echoed credential after leaving the protected document', async () => {
  const origin = 'https://example.test';
  const url = origin + '/document/d/fixture_comments_01/edit';
  const privateValue = 'fixture_private_value';
  let discussionId = 'Thread_123';
  const point = { x: 25, y: 30 };
  const now = Date.now();
  const worker = await dialogWorker({ browserSecrets: true, clock: class extends Date { static now() { return now; } },
    referenceRoutes: [{ origin, prefix: '/document/d/', suffix: '/edit', selector: 'none', discussionParameter: 'thread' }],
    textObservation: message => message.controlMatch ? { controls: [{ role: 'menuitem', label: 'Link to this comment', ...point }],
      privateControlMatch: 'current-menu-item', nextControlsOffset: null } : undefined,
    copiedLink: () => ({ url, discussionId }) });
  const before = await worker.dispatch('read-text');
  const handle = randomUUID();
  assert.equal((await worker.dispatch('secret-browser-bind', { handle, targetUrl: origin + '/', expiry: Date.now() + 8000 })).state, 'bound');
  assert.equal((await worker.dispatch('secret-browser-native', { handle, method: 'Runtime.evaluate', params: {
    contextId: 9, returnByValue: true, expression: 'globalThis.__trelioSecretBrowserApply(' + JSON.stringify({ login: privateValue }) + ')',
  } })).state, 'accepted');
  assert.equal((await worker.dispatch('secret-browser-release', { handle, allowFollowingClick: true })).state, 'released');
  assert.equal((await worker.dispatch('click', { frameId: before.frameId, ...point })).state, 'ready');
  assert.equal((await worker.dispatch('navigate', { url })).state, 'ready');
  const capture = async () => {
    const observed = await worker.dispatch('read-text', { controlMatch: { role: 'menuitem', id: 'copy-discussion' } });
    assert.equal(observed.documentReference, url);
    return worker.dispatch('capture-copy-link', { frameId: observed.frameId, ...point, discussionLink: true });
  };
  assert.deepEqual(await capture(), { state: 'ready', url, discussionId });
  discussionId = 'echo_' + privateValue;
  assert.deepEqual(await capture(), { state: 'error', reason: 'navigation_blocked' });
  assert.doesNotMatch(JSON.stringify(worker.sent), new RegExp(privateValue, 'u'));
});

test('only a signed same-origin child picker on the exact top editor can receive a staged file', async () => {
  const editor = 'https://example.test/sheets/d/synthetic_document/edit';
  for (const [top, url, fileUploadPickerPaths, outOfProcess, admitted] of [
    [editor, 'https://example.test/picker?private=1', ['/picker'], false, true],
    [editor, 'https://example.test/picker', [], false, false],
    [editor, 'https://example.test/picker', ['/picker'], true, false],
    [editor, 'https://example.test/picker/login', ['/picker'], false, false],
    [editor, 'https://other.test/picker', ['/picker'], false, false],
    ['https://example.test/', 'https://example.test/picker', ['/picker'], false, false],
  ]) {
    const worker = await dialogWorker({ fileUploadPickerPaths, uploadChooser: { url, outOfProcess }, referenceRoutes: [
      { origin: 'https://example.test', prefix: '/sheets/d/', suffix: '/edit', selector: gidSelector },
    ] });
    assert.equal((await worker.dispatch('navigate', { url: top })).state, 'ready');
    const frame = await worker.dispatch('read-text');
    const args = { frameId: frame.frameId, x: 30, y: 20, files: ['/fixture/staged.csv'] };
    const result = await worker.dispatch('upload-files', args);
    assert.equal(result.state, admitted ? 'ready' : 'error');
    assert.equal(worker.nativeCommands.filter(command => command.method === 'DOM.setFileInputFiles').length, admitted ? 1 : 0);
    assert.equal((await worker.dispatch('upload-files', args)).reason, 'stale_frame');
    assert.doesNotMatch(JSON.stringify(result), /staged\.csv|private=1/u);
  }
});

test('named click uses only a unique observed caption and the latest position in that document', async () => {
  const button = x => ({ role: 'button', label: 'Вход', x, y: 30 });
  let controls = [button(20)];
  const worker = await dialogWorker({ standaloneBrowser: true, plainInput: true,
    textObservation: () => ({ controls, nextControlsOffset: null }) });
  const click = (view, name = 'Вход') => worker.dispatch('click', { frameId: view.frameId, name });
  const first = await worker.dispatch('read-text');
  assert.equal((await click(first, 'Unobserved')).reason, 'stale_frame');
  controls = [button(20), button(100)];
  assert.equal((await click(first)).reason, 'stale_frame');
  const ambiguous = await worker.dispatch('read-text');
  controls = [button(20)];
  assert.equal((await click(ambiguous)).reason, 'stale_frame');
  assert.equal(worker.counts().clicks, 0);
  const current = await worker.dispatch('read-text');
  controls = [button(100)];
  assert.equal((await click(current)).state, 'ready');
  assert.equal((await click(current)).reason, 'stale_frame');
  assert.equal(worker.counts().clicks, 1);
  const presses = worker.nativeCommands.filter(c => c.method === 'Input.dispatchMouseEvent' && c.args.type === 'mousePressed');
  assert.deepEqual(presses.map(c => c.args.x), [100]);
});

for (const mode of ['confirmed', 'next-password-form', 'changed-button', 'same-document-navigation', 'release-only']) {
  test('managed field-only fill masks the page and admits one original submit click only when proven: ' + mode, async () => {
    let worker;
    const protectedNextForm = () => mode === 'next-password-form' && worker?.counts().clicks === 1;
    worker = await dialogWorker({ browserSecrets: true, secretHit: mode !== 'changed-button',
      credentialCheck: protectedNextForm, textObservation: protectedNextForm });
    const original = await worker.dispatch('read-text');
    const handle = randomUUID(), targetUrl = 'https://example.test/';
    assert.equal((await worker.dispatch('secret-browser-bind', { handle, targetUrl, expiry: Date.now() + 9000 })).state, 'bound');
    const apply = { handle, method: 'Runtime.evaluate',
      params: { contextId: 9, returnByValue: true, expression: 'globalThis.__trelioSecretBrowserApply({"login":"fixture-value"})' } };
    assert.equal((await worker.dispatch('secret-browser-native', apply)).state, 'accepted');
    assert.equal((await worker.dispatch('secret-browser-native', apply)).reason, 'invalid_input');
    assert.equal((await worker.dispatch('secret-browser-release', { handle, allowFollowingClick: mode !== 'release-only' })).state, 'released');
    assert.equal((await worker.dispatch('read-text')).reason, 'manual_control_active');
    assert.equal((await worker.dispatch('screenshot')).reason, 'manual_control_active');
    worker.open('alert', 'fixture-value');
    assert.equal((await worker.dispatch('read-text')).state, 'manual_input_required');
    worker.humanClose();
    if (mode === 'same-document-navigation') worker.frameEvent('Page.navigatedWithinDocument', { frameId: 'main' });
    // This fixture has no automatic submit point. A rejected Enter cannot
    // go to the focused element or consume the one explicit button choice.
    if (mode === 'confirmed') {
      assert.equal((await worker.dispatch('key', { frameId: original.frameId, key: 'Enter' })).reason, 'invalid_input');
      assert.equal(worker.counts().keys, 0);
      assert.equal(worker.counts().clicks, 0);
    }
    const input = { frameId: original.frameId, x: 20, y: 20 };
    const click = await worker.dispatch('click', input);
    assert.equal(click.state, mode === 'confirmed' ? 'ready' : mode === 'next-password-form' ? 'manual_input_required' : 'error');
    if (mode === 'next-password-form') {
      assert.deepEqual(click, { state: 'manual_input_required', reason: 'protected_submit_dispatched' });
      assert.equal((await worker.dispatch('read-text')).reason, 'manual_control_active');
      assert.equal((await worker.dispatch('screenshot')).reason, 'manual_control_active');
    }
    if (mode === 'confirmed') {
      assert.equal(click.text, 'Original site result');
      worker.restoreDocument('restored-document');
      assert.equal((await worker.dispatch('read-text')).reason, 'manual_control_active', 'back/forward restore cannot expose a credential');
    }
    assert.equal((await worker.dispatch('click', input)).reason, 'stale_frame');
    assert.equal(worker.counts().clicks, ['confirmed', 'next-password-form'].includes(mode) ? 1 : 0);
    assert.equal(worker.sent.some(item => JSON.stringify(item).includes('fixture-value')), false);
  });
}

for (const scenario of ['password_form_visible', 'verification_code_visible', 'changed_document', 'unrecognized_value']) {
  test('a masked password submission reports only a stable known form shape: ' + scenario, async () => {
    let worker;
    const protectedPage = () => worker?.counts().clicks > 0;
    worker = await dialogWorker({
      browserSecrets: true, credentialCheck: protectedPage, textObservation: protectedPage,
      protectedFormProbe(kind) {
        if (kind === 'protected-password-form' && worker.counts().clicks === 1) return { x: 25, y: 30 };
        if (kind === 'protected-password-outcome' && worker.counts().clicks === 2) {
          if (scenario === 'changed_document') {
            worker.frameEvent('Page.navigatedWithinDocument', { frameId: 'main' });
            return 'verification_code_visible';
          }
          return scenario;
        }
        return null;
      },
    });
    const targetUrl = 'https://example.test/';
    const fill = async (target, key) => {
      const handle = randomUUID();
      assert.equal((await worker.dispatch('secret-browser-bind', { handle, expiry: Date.now() + 8000, ...target })).state, 'bound');
      assert.equal((await worker.dispatch('secret-browser-native', {
        handle, method: 'Runtime.evaluate', params: {
          contextId: 9, returnByValue: true, expression: 'globalThis.__trelioSecretBrowserApply(' + JSON.stringify({ [key]: 'fixture-value' }) + ')',
        },
      })).state, 'accepted');
      assert.equal((await worker.dispatch('secret-browser-release', { handle, allowFollowingClick: true })).state, 'released');
    };
    const initial = await worker.dispatch('read-text');
    await fill({ targetUrl }, 'username');
    const password = await worker.dispatch('click', { frameId: initial.frameId, x: 20, y: 25 });
    assert.equal(password.reason, 'protected_password_ready');
    await fill({ frameId: password.frameId, targetOrigin: new URL(targetUrl).origin,
      targetUrlSha256: createHash('sha256').update(targetUrl).digest('hex') }, 'password');
    const input = { frameId: password.frameId, ...password.submitPoint };
    assert.deepEqual(await worker.dispatch('click', input), {
      state: 'manual_input_required', reason: 'protected_submit_dispatched',
    });

    const expected = { state: 'error', reason: 'manual_control_active' };
    if (['password_form_visible', 'verification_code_visible'].includes(scenario)) expected.authenticationDiagnostic = scenario;
    assert.deepEqual(await worker.dispatch('screenshot'), expected);
    assert.equal((await worker.dispatch('read-text')).reason, 'manual_control_active');
    assert.equal((await worker.dispatch('click', input)).reason, 'stale_frame');
    assert.equal(worker.counts().clicks, 2);
    assert.equal(worker.sent.some(item => JSON.stringify(item).includes('fixture-value')), false);
  });
}

test('a later password challenge spends only a fresh reviewed button, even after the password window', async () => {
  let now = Date.now(), button = randomUUID(), field = randomUUID(), label = 'Choose another method';
  const clock = class extends Date { static now() { return now; } };
  const submit = randomUUID(), point = { x: 45, y: 30 };
  const worker = await dialogWorker({
    clock, leaseMs: 180_000, browserSecrets: true, standaloneBrowser: true, plainInput: true,
    protectedFormProbe: (kind, message) => kind === 'remember-password-submit' ? submit
      : kind === 'check-code-field' ? message.id === field : kind === 'password-filled',
    textObservation: message => message.passwordStep === submit ? {
      credentialContentOmitted: true, controls: [{ role: 'button', label, ...point }],
      privateChoices: [{ id: button, label, ...point }],
      privateCode: { id: field, x: 80, y: 30 },
    } : undefined,
  });
  const initial = await worker.dispatch('read-text');
  const handle = randomUUID(), targetUrl = 'https://example.test/';
  await worker.dispatch('secret-browser-bind', { handle, targetUrl, expiry: now + 8000 });
  await worker.dispatch('secret-browser-native', { handle, method: 'Runtime.evaluate', params: {
    contextId: 9, returnByValue: true, expression: 'globalThis.__trelioSecretBrowserApply({"password":"fixture-value"})',
  } });
  await worker.dispatch('secret-browser-release', { handle, allowFollowingClick: true });
  const input = { frameId: initial.frameId, x: 20, y: 25 };
  const old = await worker.dispatch('click', input);
  assert.equal(old.credentialContentOmitted, true);
  now += 63_000;
  assert.equal((await worker.dispatch('click', { frameId: old.frameId, ...point })).reason, 'stale_frame');
  const current = await worker.dispatch('read-text');
  // Same coordinates and label, but a different button after the read.
  button = randomUUID();
  assert.equal((await worker.dispatch('click', { frameId: current.frameId, ...point })).reason, 'stale_frame');
  // The same element can change its meaning or move. A different selected
  // tab and an in-document URL change also invalidate the reviewed action.
  for (const change of [
    () => { label = 'Autre méthode'; },
    () => { point.y += 10; },
    () => worker.replaceCommittedUrl(targetUrl + '#new'),
    () => worker.selectTab(2),
  ]) {
    const view = await worker.dispatch('read-text');
    const click = { frameId: view.frameId, ...point };
    change();
    assert.equal((await worker.dispatch('click', click)).reason, 'stale_frame');
    worker.selectTab(1);
  }
  assert.equal(worker.counts().clicks, 1);
  const next = await worker.dispatch('read-text');
  const choice = { frameId: next.frameId, ...point };
  const result = await worker.dispatch('click', choice);
  assert.equal(result.credentialContentOmitted, true);
  assert.equal((await worker.dispatch('click', choice)).reason, 'stale_frame');
  assert.equal((await worker.dispatch('click', input)).reason, 'stale_frame');
  assert.equal(worker.counts().clicks, 2);
  const observation = { frameId: result.frameId, expectedOrigin: 'https://example.test' };
  assert.equal((await worker.dispatch('secret-browser-observe', observation)).state, 'observed');
  field = randomUUID();
  assert.equal((await worker.dispatch('secret-browser-observe', observation)).reason, 'stale_frame');
  worker.restoreDocument('original');
  const restored = await worker.dispatch('read-text');
  assert.equal((await worker.dispatch('secret-browser-observe', { ...observation, frameId: restored.frameId })).reason, 'stale_frame');
  assert.equal((await worker.dispatch('click', { frameId: restored.frameId, ...point })).state, 'error');
  assert.equal(worker.counts().clicks, 2);
  assert.doesNotMatch(JSON.stringify(worker.sent), /privateCode|privateChoices|passwordStep|fixture-value/u);
});

test('masked navigation checks the observed anchor and destination again after pacing', async () => {
  const submit = randomUUID(), link = { role: 'link', label: 'History', x: 60, y: 75 };
  const choice = { ...link, id: randomUUID(), href: 'https://example.test/private-route', target: '' };
  let duringWait;
  const worker = await dialogWorker({
    browserSecrets: true, standaloneBrowser: true, plainInput: true,
    protectedFormProbe: kind => kind === 'remember-password-submit' ? submit : kind === 'password-filled',
    textObservation: message => message.passwordStep === submit ? {
      credentialContentOmitted: true, controls: [link], privateChoices: [{ ...choice }],
    } : undefined,
    onPacingWait: () => { duringWait?.(); duringWait = undefined; },
  });
  const form = await worker.dispatch('read-text');
  const handle = randomUUID();
  await worker.dispatch('secret-browser-bind', { handle, targetUrl: 'https://example.test/', expiry: Date.now() + 8000 });
  await worker.dispatch('secret-browser-native', { handle, method: 'Runtime.evaluate', params: {
    contextId: 9, returnByValue: true, expression: 'globalThis.__trelioSecretBrowserApply({"password":"fixture-value"})',
  } });
  await worker.dispatch('secret-browser-release', { handle, allowFollowingClick: true });
  const account = await worker.dispatch('click', { frameId: form.frameId, x: 20, y: 25 });
  const point = view => ({ frameId: view.frameId, x: link.x, y: link.y });
  const before = worker.navigation.length;
  // Reusing the same node, caption and point does not preserve a changed
  // destination. The stale frame cannot be spent even if the URL reverts.
  const first = choice.href;
  duringWait = () => { choice.href += '-changed'; };
  assert.equal((await worker.dispatch('follow-link', point(account))).reason, 'stale_frame');
  choice.href = first;
  assert.equal((await worker.dispatch('click', point(account))).reason, 'stale_frame');
  assert.equal(worker.navigation.length, before);
  const next = await worker.dispatch('read-text');
  choice.id = randomUUID();
  assert.equal((await worker.dispatch('click', point(next))).reason, 'stale_frame');
  assert.equal(worker.counts().clicks, 1);
  const fresh = await worker.dispatch('read-text');
  assert.equal((await worker.dispatch('follow-link', point(fresh))).state, 'ready');
  assert.equal((await worker.dispatch('follow-link', point(fresh))).reason, 'stale_frame');
  assert.deepEqual(worker.navigation.slice(before), [choice.href]);
  assert.equal(worker.counts().clicks, 1);
  // A new-window link stays in the original tab. An ordinary click must
  // not create a sibling window with a separate credential mask.
  choice.target = '_blank';
  choice.href += '-other';
  const blank = await worker.dispatch('read-text');
  assert.equal((await worker.dispatch('click', point(blank))).state, 'ready');
  assert.deepEqual(worker.navigation.slice(before), [first, choice.href]);
  assert.equal(worker.counts().clicks, 1);
  assert.doesNotMatch(JSON.stringify(worker.sent), /private-route|fixture-value|privateChoices|passwordStep/u);
});

for (const [elapsedAfterRelease, admitted] of [[10_000, true], [60_001, false]]) {
  test('a managed submit uses the confirmed field-only release clock: ' + elapsedAfterRelease, async () => {
    let now = Date.now();
    const clock = class extends Date { static now() { return now; } };
    const worker = await dialogWorker({ browserSecrets: true, clock, leaseMs: 150_000 });
    const original = await worker.dispatch('read-text');
    const handle = randomUUID();

    // The prepare and fill calls can together spend nearly the entire original
    // observation budget even though the same document is verified throughout.
    now += 30_000;
    assert.equal((await worker.dispatch('secret-browser-bind', {
      handle, targetUrl: 'https://example.test/', expiry: now + 38_000,
    })).state, 'bound');
    now += 25_000;
    assert.equal((await worker.dispatch('secret-browser-native', {
      handle, method: 'Runtime.evaluate', params: {
        contextId: 9, returnByValue: true, expression: 'globalThis.__trelioSecretBrowserApply({"login":"fixture-value"})',
      },
    })).state, 'accepted');
    assert.equal((await worker.dispatch('secret-browser-release', { handle, allowFollowingClick: true })).state, 'released');

    now += elapsedAfterRelease;
    const input = { frameId: original.frameId, x: 20, y: 20 };
    assert.equal((await worker.dispatch('read-text')).reason, 'manual_control_active');
    const result = await worker.dispatch('click', input);
    assert.equal(result.state, admitted ? 'ready' : 'error');
    if (!admitted) assert.equal(result.reason, 'stale_frame');
    assert.equal(worker.counts().clicks, admitted ? 1 : 0);
    assert.equal((await worker.dispatch('click', input)).reason, 'stale_frame');
  });
}

for (const [operation, phase] of [
  ['screenshot', 'layout'],
  ['screenshot', 'screenshot'],
  ['read-text', 'layout'],
  ['read-text', 'textObservation'],
]) {
  test(operation + ' refuses a top-document change during ' + phase, async () => {
    let worker, change;
    worker = await dialogWorker({ [phase]: () => change?.() });
    change = () => worker.frameEvent('Page.navigatedWithinDocument', { frameId: 'main' });
    const result = await worker.dispatch(operation);
    assert.deepEqual(result, { state: 'error', reason: 'stale_frame' });
    assert.equal(result.image, undefined);
    assert.equal(result.text, undefined);
  });
}

test('input refuses an original frame invalidated while its credential guard is pending', async () => {
  let worker, change;
  worker = await dialogWorker({ credentialCheck: () => change?.() });
  const before = await worker.dispatch('read-text');
  assert.equal(before.state, 'ready');
  change = () => worker.frameEvent('Page.navigatedWithinDocument', { frameId: 'main' });
  const result = await worker.dispatch('scroll', { frameId: before.frameId, x: 20, y: 20, deltaY: 100 });
  assert.deepEqual(result, { state: 'error', reason: 'stale_frame' });
  assert.equal(worker.nativeCommands.filter(value => value.method.startsWith('Input.')).length, 0);
});

test('click refuses navigation during link arming before the first input', async () => {
  let worker, change;
  worker = await dialogWorker({ armLink: () => change?.() });
  const before = await worker.dispatch('read-text');
  change = () => worker.frameEvent('Page.navigatedWithinDocument', { frameId: 'main' });
  const result = await worker.dispatch('click', { frameId: before.frameId, x: 20, y: 20 });
  assert.deepEqual(result, { state: 'error', reason: 'stale_frame' });
  assert.equal(worker.nativeCommands.filter(value => value.method.startsWith('Input.')).length, 0);
});

for (const operation of ['screenshot', 'read-text']) {
  test(operation + ' cannot republish an observation revoked by a child document refusal', async () => {
    let worker, refuse;
    const observe = () => refuse?.();
    worker = await dialogWorker({ screenshot: observe, textObservation: observe });
    worker.frameEvent('Page.frameAttached', { frameId: 'child', parentFrameId: 'main' });
    refuse = () => worker.rejectDocument('child');
    assert.deepEqual(await worker.dispatch(operation), { state: 'error', reason: 'stale_frame' });
    refuse = undefined;
    assert.equal((await worker.dispatch(operation)).state, 'ready');
  });
}

for (const scenario of ['child changes anchor', 'other tab navigates', 'current root changes anchor']) {
  test('in-flight observation when ' + scenario, async () => {
    let change;
    const worker = await dialogWorker({ textObservation: () => change?.() });
    worker.selectTab(2);
    assert.equal((await worker.dispatch('read-text')).state, 'ready');
    worker.selectTab(1);
    assert.equal((await worker.dispatch('read-text')).state, 'ready');
    worker.frameEvent('Page.frameAttached', { frameId: 'child', parentFrameId: 'main' });
    change = () => scenario === 'other tab navigates'
      ? worker.frameEvent('Page.frameNavigated', { frame: { id: 'other-main' } }, 2)
      : worker.frameEvent('Page.navigatedWithinDocument', { frameId: scenario === 'child changes anchor' ? 'child' : 'main' });
    const result = await worker.dispatch('read-text');
    // The negative control is a genuine transition of the observed root.
    assert.equal(result.state, scenario === 'current root changes anchor' ? 'error' : 'ready', JSON.stringify(result));
    if (scenario === 'current root changes anchor') assert.equal(result.reason, 'stale_frame');
  });
}

test('a blocked document in another attached tab leaves the active frame usable', async () => {
  const worker = await dialogWorker();
  worker.selectTab(2);
  assert.equal((await worker.dispatch('read-text')).state, 'ready');
  worker.selectTab(1);
  const observed = await worker.dispatch('read-text');
  assert.equal(observed.state, 'ready');
  await worker.rejectDocument('other-main', 2);
  const result = await worker.dispatch('scroll', { frameId: observed.frameId, x: 20, y: 20, deltaY: 100 });
  assert.equal(result.state, 'ready', JSON.stringify(result));
  assert.equal(worker.nativeCommands.filter(value => value.method === 'Input.dispatchMouseEvent'
    && value.args.type === 'mouseWheel').length, 1);
  worker.selectTab(2);
  assert.deepEqual(await worker.dispatch('read-text'), { state: 'error', reason: 'document_blocked',
    documentDiagnostic: { stage: 'response_rejected', frame: 'unresolved', httpStatus: 200 } });
});

test('only normal main documents admit rendered text, including new vendor types, before commit', async () => {
  const normal = { standaloneBrowser: true, domAccess: true };
  const worker = await dialogWorker(normal);
  const decision = async (target, frame, mime) => {
    await target.pauseDocument(frame, mime);
    return target.nativeCommands.at(-1).method;
  };
  for (const mime of ['Application/JSON; charset=UTF-8', 'application/ld+json', 'text/x-new-format',
    'text/markdown', 'text/xml', 'application/rss+xml', 'application/xhtml+xml']) {
    assert.equal(await decision(worker, 'main', mime), 'Fetch.continueRequest', mime);
  }
  // Never query the renderer while Fetch holds its own navigation.
  assert.equal(worker.counts().reads, 1);
  worker.frameEvent('Page.frameAttached', { frameId: 'embedded', parentFrameId: 'main' });
  assert.equal(await decision(worker, 'embedded', 'application/json'), 'Fetch.failRequest');
  assert.equal((await worker.dispatch('read-text')).state, 'ready');
  assert.equal(await decision(worker, 'unknown', 'application/json'), 'Fetch.failRequest');
  for (const mime of ['text/csv', 'text/calendar', 'text/rtf', 'text/vcard', 'text/tab-separated-values',
    'application/custom+xml', 'application/octet-stream', 'application/json-invalid', 'text/plain, text/html']) {
    assert.equal(await decision(worker, 'main', mime), 'Fetch.failRequest', mime);
  }
  // Even a confirmed main frame does not expand the protected profile or
  // a signed skill's document policy. Neither one exposes native bodies.
  for (const standaloneBrowser of [false, true]) {
    const restricted = await dialogWorker({ standaloneBrowser });
    restricted.frameEvent('Page.frameNavigated', { frame: { id: 'main' } });
    assert.equal(await decision(restricted, 'main', 'application/json'), 'Fetch.failRequest');
    assert.equal((await restricted.dispatch('read-text')).reason, 'document_blocked');
  }
});

test('a normal JSON error keeps its HTTPS status and visible text without a second request', async () => {
  const worker = await dialogWorker({ standaloneBrowser: true, domAccess: true, renderedMime: 'application/problem+json',
    pageAddress: buildReadablePageUrlScript(),
    textObservation: message => {
      assert.equal(message.kind, 'read_rendered_http_error');
      return { text: '{"title":"Not found"}' };
    } });
  worker.reportHttpError(404);
  const result = await worker.dispatch('read-text');
  assert.equal(result.reason, 'http_document_failure');
  assert.equal(result.httpStatus, 404);
  assert.equal(result.errorPage.text, '{"title":"Not found"}');
  assert.equal(worker.navigation.length, 1);
});

test('a confirmed main document 403 has the same diagnostic for text and screenshots', async () => {
  const worker = await dialogWorker();
  worker.reportHttpError(403);
  await worker.rejectDocument('main');
  const reads = worker.counts().reads;
  for (const operation of ['read-text', 'screenshot']) {
    const result = await worker.dispatch(operation);
    assert.equal(result.reason, 'http_document_failure', JSON.stringify({ operation, result }));
    assert.equal(result.httpStatus, 403);
  }
  assert.equal(worker.counts().reads, reads, 'diagnostics do not observe the blocked document');
});

for (const image of [false, true]) {
  test(`an allowed HTTP document can be read in ${image ? 'image' : 'text'} mode without repeating navigation`, async () => {
    const url = 'https://example.test/callback?code=private%2Bcode&state=nonce&reference=123';
    const text = 'Registros temporariamente indisponíveis.';
    const status = { state: 'error', reason: 'http_document_failure', origin: 'https://example.test', httpStatus: 503 };
    const pageReads = [];
    let duringRead, protectedForm = false;
    const worker = await dialogWorker({ image, pageAddress: buildReadablePageUrlScript(),
      credentialCheck: () => protectedForm, textObservation(message) {
        assert.equal(message.kind, 'read_rendered_http_error');
        assert.equal(message.expectedUrl, url);
        assert.ok(message.privateValues.includes('private+code') && message.privateValues.includes('private%2Bcode'));
        assert.ok(message.privateValues.includes('nonce') && !message.privateValues.includes('123'));
        pageReads.push(message.offset);
        duringRead?.();
        return message.offset === 0 ? { text, nextOffset: text.length } : { text: 'Até às 22:30.' };
      },
    });
    worker.reportDocumentRequest(url, 'provider');
    worker.replaceCommittedUrl(url);
    worker.reportHttpError(503, 'provider');
    assert.deepEqual(await worker.dispatch('screenshot'), {
      ...status, errorPage: { text, offset: 0, nextOffset: text.length, scanLimited: false },
    });
    const more = image ? 'read-error-text' : 'read-text';
    assert.deepEqual(await worker.dispatch(more, { offset: text.length }), {
      ...status, errorPage: { text: 'Até às 22:30.', offset: text.length, nextOffset: null, scanLimited: false },
    });
    protectedForm = true;
    assert.deepEqual(await worker.dispatch('screenshot'), status);
    protectedForm = false;
    duringRead = () => worker.restoreDocument('replacement');
    assert.deepEqual(await worker.dispatch('screenshot'), status);
    duringRead = undefined;
    assert.deepEqual(await worker.dispatch(more, { offset: text.length }), status);
    assert.deepEqual(pageReads, [0, text.length, 0]);
    assert.equal(worker.nativeCommands.some(command => command.method === 'Page.captureScreenshot'), false);
    assert.deepEqual(worker.navigation, ['https://example.test/']);
  });
}

test('a blocked child Document invalidates the old frame but allows fresh parent observation', async () => {
  const worker = await dialogWorker();
  const before = await worker.dispatch('read-text');
  assert.equal(before.state, 'ready');
  worker.frameEvent('Page.frameAttached', { frameId: 'child', parentFrameId: 'main' });
  const reads = worker.counts().reads;
  await worker.rejectDocument('child');
  assert.equal(worker.counts().reads, reads, 'no frame query can stall the refusal of a paused response');
  assert.deepEqual(worker.nativeCommands.filter(value => value.method.startsWith('Fetch.') && value.method !== 'Fetch.enable'),
    [{ method: 'Fetch.failRequest', args: { requestId: 'child', errorReason: 'BlockedByClient' } }]);
  assert.deepEqual(await worker.dispatch('click', { frameId: before.frameId, x: 20, y: 20 }),
    { state: 'error', reason: 'stale_frame' });
  for (const operation of ['read-text', 'screenshot']) {
    const after = await worker.dispatch(operation);
    assert.equal(after.state, 'ready');
    assert.notEqual(after.frameId, before.frameId);
  }
  assert.equal(worker.counts().clicks, 0);
});

test('the document guard still fences a blocked root or an unknown frame', async () => {
  for (const frameId of ['main', 'unknown', 'detached-child', 'previous-document-child']) {
    const worker = await dialogWorker();
    assert.equal((await worker.dispatch('read-text')).state, 'ready');
    if (frameId === 'detached-child') {
      worker.frameEvent('Page.frameAttached', { frameId, parentFrameId: 'main' });
      worker.frameEvent('Page.frameDetached', { frameId, reason: 'remove' });
    }
    if (frameId === 'previous-document-child') {
      worker.frameEvent('Page.frameAttached', { frameId, parentFrameId: 'main' });
      worker.frameEvent('Page.frameNavigated', { frame: { id: 'main' } });
    }
    await worker.rejectDocument(frameId);
    worker.frameEvent('Page.frameAttached', { frameId: 'current-child', parentFrameId: 'main' });
    await worker.rejectDocument('current-child');
    for (const operation of ['read-text', 'screenshot'])
      assert.deepEqual(await worker.dispatch(operation), { state: 'error', reason: 'document_blocked',
        documentDiagnostic: { stage: 'response_rejected', frame: 'unresolved', httpStatus: 200 } });
    assert.deepEqual(worker.nativeCommands.filter(value => value.method === 'Fetch.failRequest'),
      [frameId, 'current-child'].map(requestId => ({ method: 'Fetch.failRequest', args: { requestId, errorReason: 'BlockedByClient' } })));
  }
});

test('a retired native child response revokes its old frame without fencing the parent', async () => {
  for (const [pause, method] of [['rejectDocument', 'Fetch.failRequest'], ['allowDocument', 'Fetch.continueRequest']]) {
    const worker = await dialogWorker({ resolvePausedResponse() {
      // Exact response from chrome.debugger after Chromium destroys a paused
      // iframe, observed with the native browser and a loopback fixture.
      throw Error('{"code":-32602,"message":"Invalid InterceptionId."}');
    } });
    const before = await worker.dispatch('read-text');
    assert.equal(before.state, 'ready');
    worker.frameEvent('Page.frameAttached', { frameId: 'child', parentFrameId: 'main' });
    await worker[pause]('child');
    assert.deepEqual(await worker.dispatch('click', { frameId: before.frameId, x: 20, y: 20 }),
      { state: 'error', reason: 'stale_frame' });
    const after = await worker.dispatch('read-text');
    assert.equal(after.state, 'ready');
    assert.notEqual(after.frameId, before.frameId);
    assert.equal(worker.counts().clicks, 0);
    assert.deepEqual(worker.nativeCommands.filter(call => ['Fetch.continueRequest', 'Fetch.failRequest'].includes(call.method))
      .map(call => call.method), [method], 'a retired response never authorizes another native command');
  }
});

test('a retired blocked response in an unresolved frame allows a fresh guarded navigation', async () => {
  const worker = await dialogWorker({ resolvePausedResponse(method) {
    if (method === 'Fetch.failRequest') throw Error('{"code":-32602,"message":"Invalid InterceptionId."}');
  } });
  worker.selectTab(2);
  assert.equal((await worker.dispatch('read-text')).state, 'ready');
  worker.selectTab(1);
  const old = await worker.dispatch('read-text');
  assert.equal(old.state, 'ready');

  await worker.rejectDocument('unresolved-frame');
  const refusal = { state: 'error', reason: 'document_blocked', documentDiagnostic: {
    stage: 'response_interception', frame: 'unresolved', resolution: 'block', failure: 'request_retired',
  } };
  assert.deepEqual(await worker.dispatch('read-text'), refusal);
  assert.deepEqual(await worker.dispatch('click', { frameId: old.frameId, x: 20, y: 20 }),
    { state: 'error', reason: 'stale_frame' });
  assert.equal(worker.counts().clicks, 0);
  worker.selectTab(2);
  assert.equal((await worker.dispatch('read-text')).state, 'ready');
  worker.selectTab(1);

  const destination = 'https://example.test/inbox';
  // A started request, an in-page change and an old cached document do not
  // prove that a guarded replacement document has committed.
  worker.reportDocumentRequest(destination);
  worker.frameEvent('Page.navigatedWithinDocument', { frameId: 'main' });
  worker.restoreDocument('older-loader');
  worker.frameEvent('Page.frameNavigated', { type: 'Navigation',
    frame: { id: 'main', url: destination, unreachableUrl: destination } });
  assert.deepEqual(await worker.dispatch('screenshot'), refusal);

  worker.navigateDocument = async url => {
    worker.reportDocumentRequest(url);
    await worker.allowDocument('main');
    worker.frameEvent('Page.frameNavigated', { type: 'Navigation', frame: { id: 'main', url } });
  };
  const recovered = await worker.dispatch('navigate', { url: destination, expectedDocumentUrl: destination });
  assert.equal(recovered.state, 'ready', JSON.stringify(recovered));
  assert.equal(recovered.verifiedDocumentUrl, destination);
  assert.notEqual(recovered.frameId, old.frameId);
  assert.deepEqual(worker.nativeCommands.filter(call => ['Fetch.failRequest', 'Fetch.continueRequest'].includes(call.method))
    .map(call => [call.method, call.args.requestId]), [
    ['Fetch.failRequest', 'unresolved-frame'], ['Fetch.continueRequest', 'main'],
  ]);
});

test('a retired root response, unacknowledged continue and unexpected native errors still fence the session', async () => {
  for (const [frame, nativeError, expectedFrame, failure, resolution = 'block'] of [
    ['main', '{"code":-32602,"message":"Invalid InterceptionId."}', 'main', 'request_retired'],
    ['unknown', '{"code":-32602,"message":"Invalid InterceptionId."}', 'unresolved', 'request_retired', 'continue'],
    ['unknown', '{"code":-32000,"message":"unexpected debugger failure"}', 'unresolved', 'unknown'],
    ['child', '{"code":-32000,"message":"Invalid InterceptionId."}', 'child', 'unknown'],
    ['child', '{"code":-32602,"message":"Invalid InterceptionId.","data":"PRIVATE_NATIVE_VALUE"}', 'child', 'unknown'],
  ]) {
    const worker = await dialogWorker({ resolvePausedResponse() { throw Error(nativeError); } });
    worker.frameEvent('Page.frameNavigated', { frame: { id: 'main' } });
    worker.frameEvent('Page.frameAttached', { frameId: 'child', parentFrameId: 'main' });
    await worker[resolution === 'block' ? 'rejectDocument' : 'allowDocument'](frame);
    const reads = worker.counts().reads;
    const refusal = { state: 'error', reason: 'document_blocked',
      documentDiagnostic: { stage: 'response_interception', frame: expectedFrame, resolution, failure } };
    assert.deepEqual(await worker.dispatch('read-text'), refusal);
    assert.deepEqual(await worker.dispatch('navigate', { url: 'https://example.test/inbox' }), refusal);
    assert.equal(worker.counts().reads, reads);
    assert.equal(worker.nativeCommands.filter(call => ['Fetch.failRequest', 'Fetch.continueRequest'].includes(call.method)).length, 1);
  }
});

test('owned renderer activation precedes provider navigation and is not repeated by observations or input', async () => {
  let activate, calls = 0;
  const pending = new Promise(resolve => { activate = resolve; });
  const worker = await dialogWorker({ image: true, focusEmulation: async () => { calls++; await pending; } });
  assert.equal(calls, 1);
  assert.deepEqual(worker.navigation, [], 'no provider URL before the renderer and document guards are ready');
  assert.equal(worker.sent.some(value => value.kind === 'hello'), false);
  activate(); await new Promise(resolve => setImmediate(resolve));
  const before = await worker.dispatch('screenshot'); assert.equal(before.state, 'ready');
  assert.equal((await worker.dispatch('scroll', { frameId: before.frameId, x: 20, y: 20, deltaY: 100 })).state, 'ready');
  assert.equal((await worker.dispatch('screenshot')).state, 'ready');
  assert.deepEqual(worker.nativeCommands.filter(value => value.method.startsWith('Emulation.')),
    [{ method: 'Emulation.setFocusEmulationEnabled', args: { enabled: true } }]);
  assert.deepEqual(worker.windowUpdates, [], 'renderer focus never focuses/restores a native window');
  assert.ok(worker.tabUpdates.every(value => value.active === undefined), 'no native tab activation');
  assert.equal(worker.nativeCommands.filter(value => value.method === 'Input.dispatchMouseEvent' && value.args.type === 'mouseWheel').length, 1);
});

test('manual phases release renderer emulation and a new owned attachment enables it once', async () => {
  const worker = await dialogWorker({ manual: true });
  const activations = () => worker.nativeCommands.filter(value => value.method === 'Emulation.setFocusEmulationEnabled').length;
  assert.equal(activations(), 0, 'initial human login keeps native focus behaviour');
  assert.equal((await worker.dispatch('ready')).state, 'saved_unverified');
  assert.equal((await worker.dispatch('read-text')).state, 'ready');
  assert.equal(activations(), 1, 'an already attached manual tab acquires the work-phase renderer handle');
  assert.equal((await worker.dispatch('manual')).state, 'manual_input_required');
  assert.deepEqual(await worker.dispatch('read-text'), { state: 'error', reason: 'manual_control_active' });
  assert.equal(activations(), 1);
  await worker.dispatch('ready');
  assert.equal((await worker.dispatch('read-text')).state, 'ready');
  assert.equal(activations(), 2, 'the previous native detach released its handle');
  worker.detach();
  assert.equal((await worker.dispatch('read-text')).state, 'ready');
  assert.equal(activations(), 3, 'unexpected native detach cannot leave a stale activated-tab cache');
});

test('only an observed credential form annotates an agent observation refusal', async () => {
  let blocked = true;
  const worker = await dialogWorker({ browserSecrets: true,
    textObservation: () => blocked, credentialCheck: () => blocked });
  const refusal = {
    state: 'error', reason: 'manual_control_active', authenticationDiagnostic: 'credential_form_visible',
  };
  assert.deepEqual(await worker.dispatch('read-text'), refusal);
  assert.deepEqual(await worker.dispatch('screenshot'), refusal);
  assert.equal(worker.nativeCommands.some(value => value.method === 'Page.captureScreenshot'), false);

  // The form guard does not change window ownership. A recovered document
  // can be read without ending a manual session or starting another browser.
  blocked = false;
  assert.equal((await worker.dispatch('read-text')).state, 'ready');
  await worker.dispatch('manual');
  assert.deepEqual(await worker.dispatch('read-text'), { state: 'error', reason: 'manual_control_active' });
});

test('manual handoff falls back to attention when focus is refused and keeps the manual gate if both calls fail', async () => {
  let refuse = true;
  const worker = await dialogWorker({ manual: true, requestWindowFocus() {
    if (refuse) throw Error('PRIVATE_WINDOW_MANAGER_ERROR');
    return false;
  }, requestWindowAttention() {
    if (refuse) throw Error('PRIVATE_WINDOW_MANAGER_ERROR');
  } });
  const attempt = [
    { id: 1, input: { focused: true } },
    { id: 1, input: { drawAttention: true } },
  ];
  assert.deepEqual(await worker.dispatch('manual'), { state: 'error', reason: 'operation_failed' });
  assert.deepEqual(worker.windowUpdates, attempt);
  assert.deepEqual(await worker.dispatch('read-text'), { state: 'error', reason: 'manual_control_active' });
  assert.doesNotMatch(JSON.stringify(worker.sent), /PRIVATE_WINDOW_MANAGER_ERROR/u);
  refuse = false;
  assert.deepEqual(await worker.dispatch('manual'), {
    state: 'manual_input_required', manualWindowPresentation: 'attention_requested',
  });
  assert.deepEqual(worker.windowUpdates, [...attempt, ...attempt]);
});

for (const standaloneBrowser of [false, true]) test(
  `profile handoff rechecks the same document without replaying login, standalone=${standaloneBrowser}`, async () => {
  const success = { state: 'success', documentId: '00000000-0000-4000-8000-000000000001' };
  let evidence = [{ state: 'unknown' }];
  const worker = await dialogWorker({ manual: true, profileAuthentication: true, standaloneBrowser, authenticationMessage(message, target) {
    assert.equal(message.kind, 'authentication-resume');
    assert.equal(message.standalone === true, standaloneBrowser);
    assert.equal(target.frameId, 0);
    return evidence.shift();
  } });
  await worker.dispatch('manual');
  const resume = () => worker.dispatch('authentication-resume');
  const original = worker.navigation.slice();
  assert.equal((await worker.dispatch('ready')).reason, 'invalid_input');
  assert.equal((await resume()).state, 'unknown');
  for (const changed of [{ state: 'unknown' }, { ...success, documentId: '00000000-0000-4000-8000-000000000002' }]) {
    evidence = [success, changed];
    assert.deepEqual(await resume(), { state: 'unknown' });
    assert.equal((await worker.dispatch('screenshot')).reason, 'manual_control_active');
    assert.deepEqual(worker.networkRules.at(-1).addRules, [], 'human SSO policy restored on refusal');
  }
  evidence = [success, success];
  assert.deepEqual(await resume(), { state: 'document_ready' });
  assert.ok(worker.networkRules.at(-1).addRules.length > 0);
  assert.deepEqual(await resume(), { state: 'document_ready' }, 'lost acknowledgement reads the local receipt');
  assert.equal((await worker.dispatch('screenshot')).state, 'ready');
  assert.ok(worker.nativeCommands.some(c => c.method === 'Fetch.enable'));
  assert.deepEqual(worker.navigation, original);
  assert.deepEqual(worker.answers, [], 'no confirmation of a site dialog');
  await worker.dispatch('manual');
  evidence = [{ state: 'unknown' }];
  assert.equal((await resume()).state, 'unknown', 'a new handoff retires the old receipt');
});

test('a public search resumes only a confirmed document and retains the actual tab and pacing', async () => {
  const documentId = '00000000-0000-4000-8000-000000000001';
  let evidence = [{ state: 'unknown' }];
  const worker = await dialogWorker({ manual: true, manualSearchProbe(message, target) {
    assert.equal(message.query, 'exact query'); assert.equal(target.frameId, 0);
    return evidence.shift();
  } });
  const inspect = () => worker.dispatch('manual-completion-probe');
  assert.deepEqual(await inspect(), { state: 'unknown' });
  assert.equal((await worker.dispatch('read-text')).reason, 'manual_control_active');
  evidence = [{ state: 'captcha', documentId }];
  worker.reportHttpError(429);
  assert.deepEqual(await inspect(), { state: 'captcha' });
  evidence = [{ state: 'success', documentId }];
  assert.deepEqual(await inspect(), { state: 'unknown' }, 'HTTP failure cannot resume search');
  worker.reportDocumentRequest('https://example.test/search?q=exact+query');
  evidence = [{ state: 'success', documentId }, { state: 'unknown' }];
  assert.deepEqual(await inspect(), { state: 'unknown' }, 'result changed while guards were restored');
  assert.equal((await worker.dispatch('read-text')).reason, 'manual_control_active');
  evidence = [{ state: 'success', documentId }, { state: 'success', documentId }];
  const navigations = worker.navigation.slice();
  assert.deepEqual(await inspect(), { state: 'search_ready' });
  assert.deepEqual(await inspect(), { state: 'search_ready' }, 'retry reads the same private receipt');
  assert.deepEqual(worker.navigation, navigations);
  const view = await worker.dispatch('read-text');
  assert.equal(view.state, 'ready');
  assert.equal((await worker.dispatch('request-ready', { frameId: view.frameId })).state, 'ready');
});

test('renderer activation refusal fences later work without input, retry or native error disclosure', async () => {
  let refuse = false, calls = 0;
  const worker = await dialogWorker({ focusEmulation() { calls++; if (refuse) throw Error('PRIVATE_NATIVE_FOCUS_ERROR'); } });
  const before = await worker.dispatch('read-text'); assert.equal(before.state, 'ready');
  refuse = true; worker.detach();
  assert.deepEqual(await worker.dispatch('read-text'), { state: 'error', reason: 'document_blocked', documentDiagnostic: { stage: 'renderer_focus' } });
  assert.deepEqual(await worker.dispatch('scroll', { frameId: before.frameId, x: 20, y: 20, deltaY: 100 }), { state: 'error', reason: 'document_blocked', documentDiagnostic: { stage: 'renderer_focus' } });
  assert.deepEqual(await worker.dispatch('navigate', { url: 'https://example.test/other' }), { state: 'error', reason: 'document_blocked', documentDiagnostic: { stage: 'renderer_focus' } });
  assert.equal(calls, 2, 'the failed activation is not retried by another command');
  assert.equal(worker.nativeCommands.filter(value => value.method.startsWith('Input.')).length, 0);
  assert.deepEqual(worker.navigation, ['https://example.test/']);
  assert.doesNotMatch(JSON.stringify(worker.sent), /PRIVATE_NATIVE_FOCUS_ERROR/u);
});

test('only explicit handoff restores and focuses the minimized login window', async () => {
  const worker = await dialogWorker({ windowState: 'minimized', requestWindowFocus: () => 'async' });
  assert.equal((await worker.dispatch('read-text')).state, 'ready');
  assert.deepEqual(worker.windowUpdates, [], 'work observation never activates the window');
  assert.deepEqual(await worker.dispatch('manual'), {
    state: 'manual_input_required', manualWindowPresentation: 'focused',
  });
  assert.deepEqual(worker.windowUpdates, [{ id: 1, input: { focused: true, state: 'normal' } }]);
  assert.deepEqual(await worker.dispatch('read-text'), { state: 'error', reason: 'manual_control_active' });
});

test('fixture window controls cannot be enabled by ordinary transport arguments', async () => {
  const worker = await dialogWorker();
  for (const operation of ['fixture-minimize-windows', 'fixture-window-state']) {
    const before = await worker.dispatch('read-text');
    assert.deepEqual(await worker.dispatch(operation, { frameId: before.frameId, fixtureOnly: true, x: 20, y: 20 }),
      { state: 'error', reason: 'invalid_input' });
  }
  assert.deepEqual(worker.windowUpdates, []);
  assert.equal(worker.nativeCommands.filter(value => value.method.startsWith('Input.')).length, 0);
});

test('a failed initial renderer activation cannot publish readiness or navigate the provider', async () => {
  let calls = 0;
  const worker = await dialogWorker({ focusEmulation() { calls++; throw Error('PRIVATE_STARTUP_FOCUS_ERROR'); } });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 1);
  assert.deepEqual(worker.navigation, []);
  assert.equal(worker.sent.some(value => value.kind === 'hello'), false);
  assert.equal(worker.sent.filter(value => value.kind === 'bootstrap_failed').length, 1);
  assert.doesNotMatch(JSON.stringify(worker.sent), /PRIVATE_STARTUP_FOCUS_ERROR/u);
});

test('materialized startup emits closed fixture phases and ordinary startup emits none', async () => {
  for (const fixtureOnly of [false, true]) {
    const worker = await dialogWorker({ fixtureOnly, bootstrapUrl: 'chrome-extension://fixture/bootstrap.html' });
    const phases = worker.sent.filter(value => value.kind === 'startup_fixture_stage');
    if (fixtureOnly) {
      const unique = [...new Set(phases.map(value => value.phase))];
      assert.deepEqual(unique, ['policy_read', 'policy_write', 'notifications_write', 'notifications_read',
        'window_inventory', 'tab_inventory', 'tab_cleanup', 'auth', 'window', 'blank_commit',
        'debugger_attach', 'initial_navigation', 'auth_snapshot', 'ready']);
      for (const value of phases) assert.deepEqual(Object.keys(value), ['kind', 'phase']);
    } else assert.deepEqual(phases, []);
    assert.deepEqual(worker.navigation, ['about:blank', 'https://example.test/']);
    assert.equal(worker.sent.filter(value => value.kind === 'hello').length, 1);
    assert.equal(worker.connections(), 1);
  }
});

test('a cold pending policy read reports its phase when the original socket opens without another API attempt', async () => {
  let release, reads = 0;
  const pending = new Promise(resolve => { release = resolve; });
  const worker = await dialogWorker({ fixtureOnly: true, deferAuthentication: true,
    policyRead: async () => { reads++; await pending; } });
  assert.equal(reads, 1);
  assert.equal(worker.sent.filter(value => value.kind === 'startup_fixture_stage').at(-1).phase, 'policy_read');
  assert.deepEqual(worker.navigation, []);
  assert.equal(worker.sent.some(value => value.kind === 'hello'), false);
  release(); await new Promise(resolve => setImmediate(resolve));
  await worker.dispatch('restore-session-auth', { cookies: [], replace: false });
  // The second ordinary policy installation admits the exact debugger-guarded
  // tab. It is independent of the first pending call and is not a retry.
  assert.equal(reads, 2);
  assert.equal(worker.sent.filter(value => value.kind === 'hello').length, 1);
});

test('the exact owned bootstrap page is reused only after policy/auth and commits blank before provider navigation', async () => {
  const worker=await dialogWorker({bootstrapUrl:'chrome-extension://fixture/bootstrap.html'});
  assert.deepEqual(worker.navigation,['about:blank','https://example.test/']);
  assert.ok(worker.sent.some(value=>value.kind==='hello'));
  assert.equal((await worker.dispatch('read-text')).state,'ready');
});

test('only the top-level internal bootstrap page receives an acknowledgment during manual setup', async () => {
  const bootstrapUrl = 'chrome-extension://fixture/bootstrap.html';
  const worker = await dialogWorker({ bootstrapUrl, manual: true, deferAuthentication: true });
  const message = { kind: 'trelio_visual_bootstrap' };
  const sender = { id: 'fixture', url: bootstrapUrl, frameId: 0, tab: { id: 1 } };
  const replies = [];
  const respond = reply => replies.push(reply);
  worker.runtimeMessage(message, { ...sender, id: 'other' }, respond);
  worker.runtimeMessage(message, { ...sender, frameId: 1 }, respond);
  worker.runtimeMessage(message, { ...sender, url: 'https://example.test/' }, respond);
  worker.runtimeMessage(message, { ...sender, tab: undefined }, respond);
  assert.deepEqual(replies, []);
  worker.runtimeMessage(message, sender, respond);
  assert.deepEqual(replies, [true]);
  assert.deepEqual(worker.navigation, []);
  assert.equal(worker.sent.some(value => value.kind === 'hello'), false);
  await worker.dispatch('restore-session-auth', { cookies: [], replace: false });
  assert.deepEqual(worker.navigation, ['about:blank', 'https://example.test/']);
  assert.equal(worker.sent.filter(value => value.kind === 'hello').length, 1);
});

const nativeReceiverTransitions = [
  'Could not establish connection. Receiving end does not exist.',
  'The message port closed before a response was received.',
  'A listener indicated an asynchronous response by returning true, but the message channel closed before a response was received',
  'The page keeping the extension port is moved into back/forward cache, so the message channel is closed.',
];
for (const [index, expected] of nativeReceiverTransitions.entries()) test(`authentication maps only native receiver transition ${index} from a top-frame probe`, async () => {
  let nativeError = expected, reads = 0, writes = 0;
  const worker = await dialogWorker({ authenticationMessage(message, target) {
    assert.equal(target.frameId, 0);
    if (message.kind === 'authentication-probe') reads++;
    else if (['authentication-fill', 'authentication-follow'].includes(message.kind)) writes++;
    else assert.fail(message.kind);
    throw Error(nativeError);
  } });
  assert.equal((await worker.dispatch('authentication-start')).state, 'connected');
  assert.deepEqual(await worker.dispatch('authentication-probe'), { state: 'error', reason: 'authentication_document_transition' });
  assert.deepEqual(await worker.dispatch('authentication-fill'), { state: 'error', reason: 'operation_failed' });
  assert.deepEqual(await worker.dispatch('authentication-follow'), { state: 'error', reason: 'operation_failed' });
  nativeError = 'PRIVATE_PROVIDER_ERROR';
  assert.deepEqual(await worker.dispatch('authentication-probe'), { state: 'error', reason: 'operation_failed' });
  assert.equal(reads, 2); assert.equal(writes, 2);
  assert.doesNotMatch(JSON.stringify(worker.sent), /PRIVATE_PROVIDER_ERROR|Receiving end|back\/forward cache/);
});

// Compose the materialised extension with the actual attempt controller. A
// worker-only mapping test cannot prove that the closed receiver result waits
// under the original clock, preserves the durable fence and never fills twice.
for (const mode of ['after_ack', 'initial', 'input_unknown', 'persistent', 'foreign_error']) test(`native BFCache receiver handling preserves the authentication attempt: ${mode}`, async () => {
  const origin = 'https://example.test';
  const definition = normalizeVisualAuthentication({ steps: [{ id: 'password', origin,
    challenge: '#login-form', fields: { password: '#password' }, submit: '#submit' }],
    success: [{ origin, selector: '#account' }] }, { origins: [origin] });
  let saved = { schemaVersion: 1, fingerprint: visualAuthenticationFingerprint(definition),
    login: '', password: 'SYNTHETIC_PASSWORD', totp: '', attempt: null };
  const store = { async readCredentials() { return structuredClone(saved); },
    async writeCredentials(value) { saved = structuredClone(value); } };
  let fills = 0, probes = 0, transitions = 0, clock = 60_000;
  const worker = await dialogWorker({ authenticationMessage(message, target) {
    assert.equal(target.frameId, 0);
    if (message.kind === 'authentication-fill') {
      fills++;
      assert.equal(saved.attempt.state, 'pending');
      assert.deepEqual(saved.attempt.steps, ['password']);
      if (mode === 'input_unknown') throw Error(nativeReceiverTransitions[3]);
      return { state: 'submitted' };
    }
    assert.equal(message.kind, 'authentication-probe'); probes++;
    if (!fills && mode !== 'initial') return { state: 'challenge', stepId: 'password', documentId: randomUUID() };
    if (mode === 'foreign_error') throw Error('PRIVATE_LOOKALIKE: ' + nativeReceiverTransitions[3]);
    if (mode !== 'after_ack' || transitions++ < 2) throw Error(nativeReceiverTransitions[3]);
    return { state: 'success' };
  } });
  assert.equal((await worker.dispatch('authentication-start')).state, 'connected');
  const run = () => authenticateVisualBrowser({ definition, store, active() {},
    now: () => clock, wait: async ms => { clock += ms; }, send: worker.dispatch });
  if (mode === 'after_ack') {
    assert.equal((await run()).state, 'saved_unverified');
    assert.equal(fills, 1); assert.equal(probes, 4); assert.equal(clock, 60_600);
    assert.equal(saved.attempt.state, 'complete');
  } else if (mode === 'persistent') {
    assert.equal((await run()).reason, 'authentication_unknown');
    assert.equal(clock, 90_000, 'the original thirty-second attempt deadline is not renewed');
    assert.equal(saved.attempt.state, 'pending'); assert.equal(fills, 1);
    await assert.rejects(run(), { code: 'authentication_unknown' });
    assert.equal(fills, 1, 'restart cannot consume the input twice');
  } else {
    await assert.rejects(run(), { code: 'authentication_unknown' });
    assert.equal(fills, mode === 'initial' ? 0 : 1);
    assert.equal(probes, mode === 'foreign_error' ? 2 : 1);
    assert.equal(saved.attempt?.state ?? null, mode === 'initial' ? null : 'pending');
  }
  assert.doesNotMatch(JSON.stringify(worker.sent), /SYNTHETIC_PASSWORD|PRIVATE_LOOKALIKE|back\/forward cache/);
});

test('a stalled native capture marks the original navigation before it can reply, only in synthetic fixtures', async () => {
  let enter, resume;
  const entered = new Promise(resolve => { enter = resolve; });
  const stalled = new Promise(resolve => { resume = resolve; });
  const worker = await dialogWorker({ image: true, fixtureOnly: true, screenshot: () => { enter(); return stalled; } });
  const request = worker.dispatch('navigate', { url: 'https://example.test/second' });
  try {
    await entered;
    const trace = worker.sent.filter(value => value.kind === 'navigation_fixture_stage');
    assert.deepEqual(trace.map(value => value.phase), ['received', 'dequeued', 'policy_queue', 'navigate_tab',
      'navigate_attach', 'navigate_update', 'navigate_settle', 'observe_tab', 'document_load', 'observe_attach',
      'frame_tree', 'credential_guard', 'layout', 'compositor_capture']);
    assert.equal(new Set(trace.map(value => value.id)).size, 1);
    assert.ok(trace.every(value => Object.keys(value).sort().join() === 'id,kind,phase'));
    assert.equal(worker.sent.some(value => value.kind === 'result' && value.id === trace[0].id), false);
  } finally { resume(); }
  assert.equal((await request).state, 'ready');
  assert.equal(worker.navigation.filter(url => url.endsWith('/second')).length, 1, 'the original update occurs once');
  const ordinary = await dialogWorker({ image: true });
  assert.equal((await ordinary.dispatch('navigate', { url: 'https://example.test/second' })).state, 'ready');
  assert.equal(ordinary.sent.some(value => value.kind === 'navigation_fixture_stage'), false);
});

// A fresh host navigate calls one of these reads after the one startup
// navigation. Exercise the actual materialised worker while its original
// native read is pending; a source-text assertion would miss a dropped
// callback between execute and the screenshot/rendered-text implementation.
for (const operation of ['screenshot', 'read-text']) test(`a fresh ${operation} retains its own stalled observation phase without another navigation`, async () => {
  let enter, resume, calls = 0;
  const entered = new Promise(resolve => { enter = resolve; });
  const stalled = new Promise(resolve => { resume = resolve; });
  const read = () => { calls++; enter(); return stalled; };
  const image = operation === 'screenshot';
  const worker = await dialogWorker({ image, fixtureOnly: true, ...(image ? { screenshot: read } : { textObservation: read }) });
  const request = worker.dispatch(operation);
  try {
    await entered;
    const trace = worker.sent.filter(value => value.kind === 'navigation_fixture_stage');
    assert.deepEqual(trace.map(value => value.phase), ['received', 'dequeued', 'policy_queue', 'observe_tab',
      'document_load', 'observe_attach', 'frame_tree', ...(image ? ['credential_guard'] : []), 'layout',
      image ? 'compositor_capture' : 'text_read']);
    assert.equal(new Set(trace.map(value => value.id)).size, 1);
    assert.ok(trace.every(value => Object.keys(value).sort().join() === 'id,kind,phase'));
    assert.equal(worker.sent.some(value => value.kind === 'result' && value.id === trace[0].id), false);
  } finally { resume(); }
  assert.equal((await request).state, 'ready');
  assert.equal(calls, 1);
  assert.deepEqual(worker.navigation, ['https://example.test/']);
  assert.equal(worker.counts().clicks, 0);
  const ordinary = await dialogWorker({ image });
  assert.equal((await ordinary.dispatch(operation)).state, 'ready');
  assert.equal(ordinary.sent.some(value => value.kind === 'navigation_fixture_stage'), false);
});

for (const stalledPhase of ['input_mouse_wheel', 'compositor_capture']) test(`one scroll retains its original stalled ${stalledPhase} without input replay`, async () => {
  let enter, resume, armed = false, captures = 0, wheels = 0;
  const entered = new Promise(resolve => { enter = resolve; });
  const stalled = new Promise(resolve => { resume = resolve; });
  const worker = await dialogWorker({ image: true, fixtureOnly: true,
    mouseWheel() { wheels++; if (stalledPhase === 'input_mouse_wheel') { enter(); return stalled; } },
    screenshot() { captures++; if (armed && stalledPhase === 'compositor_capture') { enter(); return stalled; } },
  });
  const first = await worker.dispatch('screenshot'); armed = true; worker.sent.length = 0;
  const request = worker.dispatch('scroll', { frameId: first.frameId, x: 30, y: 40, deltaY: 100 });
  try {
    await entered;
    const trace = worker.sent.filter(value => value.kind === 'navigation_fixture_stage');
    assert.equal(trace.at(-1).phase, stalledPhase);
    assert.equal(new Set(trace.map(value => value.id)).size, 1);
    assert.ok(trace.every(value => Object.keys(value).sort().join() === 'id,kind,phase'));
    assert.ok(trace.some(value => value.phase === 'input_mouse_wheel'));
    assert.equal(worker.sent.some(value => value.kind === 'result'), false);
    assert.equal(wheels, 1);
    assert.equal(captures, stalledPhase === 'input_mouse_wheel' ? 1 : 2);
  } finally { resume(); }
  assert.equal((await request).state, 'ready');
  assert.equal(wheels, 1); assert.equal(captures, 2);
  assert.deepEqual(worker.navigation, ['https://example.test/']);
  const ordinary = await dialogWorker({ image: true });
  const frame = await ordinary.dispatch('screenshot');
  assert.equal((await ordinary.dispatch('scroll', { frameId: frame.frameId, x: 30, y: 40, deltaY: 100 })).state, 'ready');
  assert.equal(ordinary.sent.some(value => value.kind === 'navigation_fixture_stage'), false);
});

test('native confirm unblocks the original input through a separate observed answer, never a second click', async () => {
  const worker = await dialogWorker();
  assert.deepEqual(worker.policy, [{ primaryPattern: '<all_urls>', setting: 'block', scope: 'regular' }]);
  const page = await worker.dispatch('read-text');
  const modal = await worker.dispatch('click', { frameId: page.frameId, x: 20, y: 30 });
  assert.match(modal.text, /Send the reviewed message/);
  const reads = worker.counts().reads;
  const fresh = await worker.dispatch('read-text');
  assert.equal(worker.counts().reads, reads, 'observing a modal never waits for its blocked renderer');
  assert.equal(fresh.frameId, modal.frameId, 'an unchanged native message retains its immutable one-use frame');
  assert.equal((await worker.dispatch('key', { frameId: page.frameId, key: 'Enter' })).reason, 'stale_frame');
  assert.equal((await worker.dispatch('navigate', { url: 'https://example.test/other' })).reason, 'stale_frame');
  const result = await worker.dispatch('key', { frameId: fresh.frameId, key: 'Enter' });
  assert.equal(result.text, 'Original site result');
  assert.deepEqual(worker.answers, [{ accept: true }]); assert.equal(worker.counts().clicks, 1);
  assert.equal((await worker.dispatch('key', { frameId: fresh.frameId, key: 'Enter' })).reason, 'stale_frame');
});

test('a dialog opened by Enter resumes its original key-up without a second key-down', async () => {
  const worker = await dialogWorker();
  const page = await worker.dispatch('read-text');
  const modal = await worker.dispatch('key', { frameId: page.frameId, key: 'Enter' });
  assert.match(modal.title, /confirm/);
  const result = await worker.dispatch('key', { frameId: modal.frameId, key: 'Enter' });
  assert.equal(result.text, 'Original site result');
  assert.equal(worker.counts().keys, 1); assert.equal(worker.counts().keyUps, 1);
  assert.equal(worker.counts().clicks, 0); assert.deepEqual(worker.answers, [{ accept: true }]);
});

test('an early native input acknowledgement cannot replace the delivered modal token with an unseen frame', async () => {
  const worker = await dialogWorker({ immediateAck: true });
  const page = await worker.dispatch('read-text');
  const modal = await worker.dispatch('click', { frameId: page.frameId, x: 20, y: 30 });
  await new Promise(resolve => setTimeout(resolve, 15));
  const result = await worker.dispatch('key', { frameId: modal.frameId, key: 'Enter' });
  assert.equal(result.text, 'Original site result'); assert.deepEqual(worker.answers, [{ accept: true }]);
  assert.equal(worker.counts().clicks, 1);
});

test('a confirm cancellation and a following alert retain their distinct one-use observations', async () => {
  const worker = await dialogWorker(); worker.chain = true;
  const page = await worker.dispatch('read-text');
  const confirm = await worker.dispatch('click', { frameId: page.frameId, x: 20, y: 30 });
  const alert = await worker.dispatch('key', { frameId: confirm.frameId, key: 'Escape' });
  assert.match(alert.title, /alert/); assert.notEqual(alert.frameId, confirm.frameId);
  const button = alert.controls[0];
  const result = await worker.dispatch('click', { frameId: alert.frameId, x: button.x, y: button.y });
  assert.equal(result.text, 'Original site result'); assert.equal(worker.counts().clicks, 1);
  assert.deepEqual(worker.answers, [{ accept: false }, { accept: true }]);
});

test('external app approval is one use, bound to the exact document and reveals no address', async () => {
  const worker = await dialogWorker({ plainInput: true });
  const source = 'https://example.test/PRIVATE_SOURCE';
  const url = 'mailto:PRIVATE_RECIPIENT@example.test?subject=PRIVATE_SUBJECT&body=PRIVATE_TEXT';
  const sender = { id: 'fixture', tab: { id: 1 }, frameId: 0, url: source, origin: 'https://example.test', documentId: 'original' };
  const request = (destination = url, who = sender) =>
    worker.runtimeMessage({ kind: 'external_application', url: destination }, who);
  const choose = (card, index = 1) => {
    const { x, y } = card.controls[index];
    return worker.dispatch('click', { frameId: card.frameId, x, y });
  };
  await worker.dispatch('read-text');
  for (const raw of ['https://example.test/', 'javascript:alert(1)', 'file:///local', 'blob:https://example.test/1',
    'chrome://settings/', 'data:text/plain,abc', 'C:/local.exe']) request(raw);
  request(url, { ...sender, id: 'foreign' });
  request(url, { ...sender, origin: 'https://foreign.test' });
  assert.equal((await worker.dispatch('read-text')).text, 'Original site result');
  request();
  const card = await worker.dispatch('read-text');
  assert.match(card.text, /https:\/\/example.test[\s\S]+mailto:[\s\S]+Compose email/u);
  assert.deepEqual(card.controls.map(item => item.label), ['Cancel (Escape)', 'Open once']);
  request('tg://PRIVATE_REPLACEMENT');
  assert.equal((await worker.dispatch('read-text')).frameId, card.frameId);
  assert.equal((await worker.dispatch('key', { frameId: card.frameId, key: 'Enter' })).reason, 'invalid_input');
  assert.equal(worker.handoffs.length, 0);
  assert.equal((await choose(card)).text, 'Original site result');
  assert.deepEqual(worker.handoffs, [{ tabId: 1, target: { documentId: 'original' },
    message: { kind: 'release_external_application', url, source } }]);
  assert.equal((await choose(card)).reason, 'stale_frame');
  request('custom+scheme:PRIVATE_ACTION');
  const cancelled = await worker.dispatch('read-text');
  assert.match(cancelled.text, /custom\+scheme:/u);
  await choose(cancelled, 0);
  assert.equal((await choose(cancelled)).reason, 'stale_frame');
  request();
  const old = await worker.dispatch('read-text');
  worker.restoreDocument('replacement');
  assert.equal((await choose(old)).reason, 'stale_frame');
  await worker.dispatch('read-text');
  request();
  const changed = await worker.dispatch('read-text');
  worker.selectTab(2);
  assert.equal((await choose(changed)).reason, 'stale_frame');
  assert.equal(worker.handoffs.length, 1);
  worker.selectTab(1);
  await worker.dispatch('read-text');
  request();
  const uncertain = await worker.dispatch('read-text');
  worker.loseHandoffAck();
  assert.equal((await choose(uncertain)).state, 'error');
  assert.equal((await choose(uncertain)).reason, 'stale_frame');
  assert.equal(worker.handoffs.length, 2);
  assert.equal(worker.counts().clicks, 0);
  assert.doesNotMatch(JSON.stringify(worker.sent), /PRIVATE_|original"|documentId/u);
});

test('image skills and standalone follow-link show the same private choice and Escape keeps the page', async () => {
  const worker = await dialogWorker({ image: true, standaloneBrowser: true,
    resolveNavigationLink: () => ({ url: 'tg://resolve?domain=PRIVATE_CHAT' }) });
  const original = await worker.dispatch('screenshot');
  const card = await worker.dispatch('follow-link', { frameId: original.frameId, x: 25, y: 30 });
  assert.ok(card.image);
  assert.equal(card.text, undefined);
  assert.ok(worker.raster.includes('Protocol — tg:'));
  assert.ok(worker.raster.includes('Open once'));
  assert.doesNotMatch(JSON.stringify([worker.raster, worker.sent]), /PRIVATE_CHAT/);
  const page = await worker.dispatch('key', { frameId: card.frameId, key: 'Escape' });
  assert.ok(page.image);
  assert.equal(worker.handoffs.length, 0);
  assert.equal(worker.counts().keys, 0);
});

test('external requests preserve manual login and expire with the original input frame', async () => {
  const sender = { id: 'fixture', tab: { id: 1 }, frameId: 0, url: 'https://example.test/',
    origin: 'https://example.test', documentId: 'original' };
  const message = { kind: 'external_application', url: 'tel:PRIVATE_PHONE' };
  const manual = await dialogWorker({ manual: true });
  let answer;
  manual.runtimeMessage(message, sender, value => { answer = value; });
  assert.equal(answer, 'human');
  assert.doesNotMatch(JSON.stringify(manual.sent), /PRIVATE_PHONE/);

  let now = Date.now();
  const worker = await dialogWorker({ clock: { now: () => now }, leaseMs: 120_000 });
  await worker.dispatch('read-text');
  worker.runtimeMessage(message, sender, assert.fail);
  const card = await worker.dispatch('read-text');
  const { x, y } = card.controls[1];
  now += 60_001;
  assert.equal((await worker.dispatch('click', { frameId: card.frameId, x, y })).reason, 'stale_frame');
  assert.equal(worker.handoffs.length, 0);
  const fresh = await worker.dispatch('read-text');
  assert.notEqual(fresh.frameId, card.frameId);
  await worker.dispatch('key', { frameId: fresh.frameId, key: 'Escape' });
  assert.equal(worker.handoffs.length, 0);
});

test('unknown answer outcome remains consumed; unsupported dialogs and manual phases stay private', async () => {
  const worker = await dialogWorker();
  const page = await worker.dispatch('read-text');
  const modal = await worker.dispatch('click', { frameId: page.frameId, x: 20, y: 30 });
  worker.failAnswer = true;
  assert.equal((await worker.dispatch('key', { frameId: modal.frameId, key: 'Enter' })).reason, 'site_dialog_answer_unverified');
  assert.equal((await worker.dispatch('key', { frameId: modal.frameId, key: 'Enter' })).reason, 'stale_frame');
  assert.deepEqual(await worker.dispatch('read-text'), { state: 'manual_input_required', reason: 'site_dialog_answer_unverified' });
  assert.equal(worker.answers.length, 1); worker.humanClose();
  worker.open('unknown', 'PRIVATE_UNKNOWN', { defaultPrompt: 'PRIVATE_DEFAULT' });
  assert.deepEqual(await worker.dispatch('read-text'), { state: 'manual_input_required', reason: 'site_dialog_unsupported' });
  worker.humanClose();
  worker.restoreDocument('unverified');
  worker.open('confirm', 'PRIVATE_UNVERIFIED');
  assert.deepEqual(await worker.dispatch('read-text'), { state: 'manual_input_required', reason: 'site_dialog_document_unverified' });
  assert.equal(worker.answers.length, 1);
  worker.humanClose();
  assert.equal((await worker.dispatch('read-text')).state, 'ready');
  assert.doesNotMatch(JSON.stringify(worker.sent), /PRIVATE_/);
  const manual = await dialogWorker({ manual: true }); manual.open('confirm', 'PRIVATE_LOGIN');
  assert.deepEqual(await manual.dispatch('read-text'), { state: 'manual_input_required', reason: 'manual_control_active' });
  assert.doesNotMatch(JSON.stringify(manual.sent), /PRIVATE_LOGIN/);
});

test('a verified dialog with unreadable text can be dismissed without approving or entering text', async () => {
  const worker = await dialogWorker();
  await worker.dispatch('read-text');
  for (const [type, message, label] of [
    ['confirm', 'PRIVATE_LONG '.repeat(400), 'Cancel (Escape)'],
    ['prompt', 'PRIVATE_UNPAIRED\uD800', 'Cancel (Escape)'],
    ['alert', 'PRIVATE_CONTROL\x00', 'Dismiss (Escape)'],
  ]) {
    worker.open(type, message, { defaultPrompt: 'PRIVATE_DEFAULT' });
    const dialog = await worker.dispatch('read-text');
    assert.equal(dialog.state, 'ready');
    assert.match(dialog.text, /could not be shown in full/);
    const [button] = dialog.controls;
    assert.deepEqual(dialog.controls.map(control => control.label), [label]);
    assert.equal((await worker.dispatch('key', { frameId: dialog.frameId, key: 'Enter' })).reason, 'invalid_input');
    assert.equal((await worker.dispatch('type-text', { frameId: dialog.frameId, text: 'answer' })).reason, 'invalid_input');
    assert.equal((await worker.dispatch('click', { frameId: dialog.frameId, x: button.x, y: button.y })).text, 'Original site result');
  }
  assert.deepEqual(worker.answers, [{ accept: false }, { accept: false }, { accept: false }]);
  assert.doesNotMatch(JSON.stringify(worker.sent), /PRIVATE_/u);
});

test('a multiline site message is whole in text and paged in raster without input to the website', async () => {
  const rows = Array.from({ length: 51 }, (_, index) => `Site line ${index + 1}.`);
  const text = await dialogWorker();
  await text.dispatch('read-text');
  text.open('confirm', rows.join('\n'));
  const observed = await text.dispatch('read-text');
  assert.ok(observed.text.endsWith(rows.join('\n')));
  assert.deepEqual(observed.controls.map(control => control.label), ['Cancel (Escape)', 'OK (Enter)']);
  const worker = await dialogWorker({ image: true });
  await worker.dispatch('screenshot');
  worker.open('prompt', rows.join('\n'));
  const first = await worker.dispatch('screenshot');
  assert.ok(worker.raster.some(line => line.endsWith('page 1 of 2')));
  assert.deepEqual(worker.raster.filter(line => line.startsWith('Site line ')), rows.slice(0, 40));
  assert.equal((await worker.dispatch('type-text', { frameId: first.frameId, text: 'answer' })).reason, 'invalid_input');
  assert.equal((await worker.dispatch('key', { frameId: first.frameId, key: 'Enter' })).reason, 'invalid_input');
  const second = await worker.dispatch('click', { frameId: first.frameId, x: 410, y: first.height - 56 });
  assert.equal(second.state, 'ready');
  assert.notEqual(second.frameId, first.frameId);
  assert.ok(worker.raster.some(line => line.endsWith('page 2 of 2')));
  assert.deepEqual(worker.raster.filter(line => line.startsWith('Site line ')), rows);
  assert.equal((await worker.dispatch('key', { frameId: first.frameId, key: 'Escape' })).reason, 'stale_frame');
  const staged = await worker.dispatch('type-text', { frameId: second.frameId, text: 'answer' });
  const previous = await worker.dispatch('key', { frameId: staged.frameId, key: 'PageUp' });
  const reobserved = await worker.dispatch('key', { frameId: previous.frameId, key: 'PageDown' });
  assert.equal((await worker.dispatch('key', { frameId: reobserved.frameId, key: 'Enter' })).reason, 'invalid_input',
    'paging back cleared the already staged response');
  assert.equal(worker.answers.length, 0);
  assert.equal(worker.nativeCommands.some(value => value.method.startsWith('Input.')), false);
  const restaged = await worker.dispatch('type-text', { frameId: reobserved.frameId, text: 'answer' });
  assert.equal((await worker.dispatch('key', { frameId: restaged.frameId, key: 'Enter' })).state, 'ready');
  assert.deepEqual(worker.answers, [{ accept: true, promptText: 'answer' }]);
});

test('prompt stages ordinary text with a new frame and never submits the website default', async () => {
  const worker = await dialogWorker();
  await worker.dispatch('read-text');
  worker.open('prompt', 'Name this draft', { defaultPrompt: 'PRIVATE_DEFAULT' });
  const prompt = await worker.dispatch('read-text');
  assert.match(prompt.text, /Name this draft/);
  assert.deepEqual(prompt.controls.map(control => control.label), ['Cancel (Escape)']);
  assert.equal((await worker.dispatch('key', { frameId: prompt.frameId, key: 'Enter' })).reason, 'invalid_input');
  const staged = await worker.dispatch('type-text', { frameId: prompt.frameId, text: 'SYNTHETIC_ANSWER' });
  assert.notEqual(staged.frameId, prompt.frameId);
  assert.match(staged.text, /Text is ready/);
  assert.equal(worker.answers.length, 0, 'typing does not submit');
  assert.equal((await worker.dispatch('key', { frameId: prompt.frameId, key: 'Enter' })).reason, 'stale_frame');
  assert.equal((await worker.dispatch('key', { frameId: staged.frameId, key: 'Enter' })).state, 'ready');
  assert.deepEqual(worker.answers, [{ accept: true, promptText: 'SYNTHETIC_ANSWER' }]);
  assert.doesNotMatch(JSON.stringify(worker.sent), /PRIVATE_DEFAULT|SYNTHETIC_ANSWER/);
});

test('beforeunload can stay on the original page but cannot accept by pressing Enter', async () => {
  const worker = await dialogWorker();
  const page = await worker.dispatch('read-text');
  worker.type = 'beforeunload';
  const dialog = await worker.dispatch('click', { frameId: page.frameId, x: 20, y: 30 });
  assert.deepEqual(dialog.controls.map(control => control.label), ['Stay on page (Escape)']);
  assert.equal((await worker.dispatch('key', { frameId: dialog.frameId, key: 'Enter' })).reason, 'invalid_input');
  const result = await worker.dispatch('key', { frameId: dialog.frameId, key: 'Escape' });
  assert.equal(result.text, 'Original site result');
  assert.equal(worker.counts().clicks, 1);
  assert.deepEqual(worker.answers, [{ accept: false }]);
});

test('image-mode dialog observation rasterises native text without a new page or text-valued model payload', async () => {
  const worker = await dialogWorker({ image: true });
  const page = await worker.dispatch('screenshot');
  const modal = await worker.dispatch('click', { frameId: page.frameId, x: 20, y: 30 });
  assert.equal(modal.image.mimeType, 'image/png'); assert.equal(modal.text, undefined);
  assert.ok(worker.raster.includes('Send the reviewed message?'));
  assert.doesNotMatch(JSON.stringify(worker.sent), /Send the reviewed message|Website text|dialogId/);
  const result = await worker.dispatch('key', { frameId: modal.frameId, key: 'Enter' });
  assert.ok(result.image); assert.equal(worker.counts().clicks, 1);
  assert.deepEqual(worker.answers, [{ accept: true }]);
});

test('human closure invalidates the dialog frame and read-back never repeats its original action', async () => {
  const worker = await dialogWorker();
  const page = await worker.dispatch('read-text');
  const modal = await worker.dispatch('click', { frameId: page.frameId, x: 20, y: 30 });
  worker.humanClose();
  const result = await worker.dispatch('read-text');
  assert.equal(result.text, 'Original site result');
  assert.equal((await worker.dispatch('key', { frameId: modal.frameId, key: 'Enter' })).reason, 'stale_frame');
  assert.equal(worker.counts().clicks, 1); assert.equal(worker.answers.length, 0);
});

test('notification policy refusal stops startup before provider navigation with only a closed stage', async () => {
  for (const policyFailure of ['write', 'read']) {
    const worker = await dialogWorker({ policyFailure });
    const failure = worker.sent.find(value => value.kind === 'bootstrap_failed');
    assert.equal(failure.stage, policyFailure === 'write' ? 'policy_write' : 'policy_read');
    assert.doesNotMatch(JSON.stringify(worker.sent), /PRIVATE_NOTIFICATION_ERROR/);
  }
});

test('lost file-selection acknowledgement consumes the original frame and never replays native input', async () => {
  const events = { addListener() {} }, sent = [];
  let socket, nativeEvent, selections = 0, chooserFrame = 'main', currentUrl = 'about:blank';
  const context = { URL, Date, TextEncoder, performance, setTimeout, clearTimeout, crypto: { randomUUID }, chrome: {
    runtime: { id: 'fixture', onMessage: events },
    debugger: { onDetach: events, onEvent: { addListener(fn) { nativeEvent = fn; } }, async attach() {},
      async sendCommand(_source, method, args) {
        if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'main', loaderId: 'original', mimeType: 'text/html', url: currentUrl } } };
        if (method === 'Page.getLayoutMetrics') return { cssLayoutViewport: { clientWidth: 800, clientHeight: 600, pageX: 0, pageY: 0 }, cssContentSize: { x: 0, y: 0, width: 800, height: 600 } };
        if (method === 'Input.dispatchMouseEvent' && args.type === 'mouseReleased') {
          queueMicrotask(() => nativeEvent({ tabId: 1 }, 'Page.fileChooserOpened', { frameId: chooserFrame, backendNodeId: 7, mode: 'selectMultiple' }));
        }
        if (method === 'DOM.setFileInputFiles') { selections++; throw Error('PRIVATE_NATIVE_LOST_REPLY'); }
        return {};
      } },
    webRequest: { onBeforeRequest: events, onBeforeRedirect: events, onHeadersReceived: events },
    cookies: { onChanged: events, async getAll() { return []; } },
    declarativeNetRequest: { async getSessionRules() { return []; }, async updateSessionRules() {} },
    windows: { onCreated: events, onRemoved: events, async getAll() { return [{ id: 1 }]; } },
    tabs: { onCreated: events, onRemoved: events,
      async query() { return [{ id: 1, url: currentUrl, status: 'complete' }]; },
      async get() { return { id: 1, url: currentUrl, status: 'complete' }; },
      async update(_id, input) { currentUrl = input.url || currentUrl; return { id: 1, url: currentUrl, status: 'complete' }; },
      async sendMessage(_id, message) { return message.kind === 'authentication-guard' ? { blocked: false } : { text: 'synthetic', controls: [], nextOffset: null, scanLimited: false }; } },
  }, WebSocket: class { static OPEN = 1; constructor() { socket = this; this.readyState = 1; } send(value) { sent.push(JSON.parse(value)); } } };
  const config = { origins: ['https://example.test'], domains: [], matches: ['https://example.test/*'],
    initialUrl: 'https://example.test/', endpoint: 'ws://127.0.0.1/', token: 'synthetic', observationMode: 'text', fileUploads: true, deadlineAt: Date.now() + 60_000 };
  startWorker(config, context);
  const tick = () => new Promise(resolve => setImmediate(resolve));
  await tick(); socket.onopen();
  let sequence = 0;
  const dispatch = async (operation, args = {}) => {
    const id = String(++sequence); socket.onmessage({ data: JSON.stringify({ id, operation, args }) });
    return waitForWorkerReply(sent, id);
  };
  await dispatch('restore-session-auth', { cookies: [], replace: false });
  const frame = await dispatch('read-text');
  assert.equal(frame.state, 'ready');
  const args = { frameId: frame.frameId, x: 10, y: 20, files: ['/synthetic/private/frozen.bin'] };
  assert.equal((await dispatch('upload-files', args)).reason, 'operation_failed');
  assert.equal(selections, 1);
  assert.equal((await dispatch('upload-files', args)).reason, 'stale_frame');
  nativeEvent({ tabId: 1 }, 'Page.fileChooserOpened', { frameId: 'main', backendNodeId: 7, mode: 'selectMultiple' });
  await tick(); assert.equal(selections, 1, 'unsolicited/late chooser cannot select files');
  chooserFrame = 'foreign-frame';
  const fresh = await dispatch('read-text');
  assert.equal((await dispatch('upload-files', { ...args, frameId: fresh.frameId })).reason, 'upload_control_required');
  assert.equal(selections, 1, 'foreign frame never receives a selection');
  assert.equal(JSON.stringify(sent).includes('PRIVATE_NATIVE_LOST_REPLY'), false);
});

test('one file-menu click routes a native GET or the exact signed PDF form submission', () => exerciseFileMenu(false));
test('standalone popup keeps a split download in the stopped tab and verifies the final HTTP response',
  () => exerciseFileMenu(true));

async function exerciseFileMenu(standaloneBrowser) {
  const events = { addListener() {} }, sent = [], routed = [], stages = [];
  let onResponse, popupAddress, receipt;
  let onMessage, fileNonce, delegateNonce, verifiedPress = 0;
  let onTarget, onCommit, onRedirect, onMainRequest, onTab, popupCase, parentContinued = 0;
  const removedPopups = [];
  const canceledItems = [];
  let onDownload, nativeItem, nativeSearches = 0;
  let socket, nativeEvent, receiveResult, currentUrl = 'about:blank', mode = 'main', paused = false, clicks = 0, reads = 0;
  let rules = [], continuations = 0;
  let clockShift = 0, slowRead = null, slowChunk = 0, waitForRead, releaseRead, streamClosed;
  const WorkerDate = class extends Date { static now() { return Date.now() + clockShift; } };
  const cdn = 'https://files.download.test/export?sig=PRIVATE_REDIRECT_ID';
  const direct = 'https://files.direct.test/fixture.svg?sig=PRIVATE_FILE_ID';
  const driveWarmup = 'https://drive.usercontent.google.com/auth_warmup?sig=PRIVATE_SETUP_ID';
  const driveFolder = 'https://drive.google.com/drive/folders/synthetic_folder';
  const workbook = 'https://docs.google.com/spreadsheets/d/synthetic_book_123';
  const sheetPdf = workbook + '/pdf?nonce=PRIVATE_PRINT_NONCE';
  const printCdn = 'https://synthetic-sheets.googleusercontent.com/pdf/synthetic/synthetic_book_123/file?q=PRIVATE_PDF_TOKEN';
  const foreignCdn = cdn.replace('download.test', 'download.test.other');
  // The intercepted Location string and Chromium's actual destination
  // may differ for non-UTF8 response bytes. Simulate both event orders
  // without a Page event, so only a fully linked pair of requests works.
  const encoded = { tabId: 1, frameId: 0, requestId: 'web-id', initiator: 'chrome-extension://fixture',
    method: 'GET', url: 'https://example.test/original', redirectUrl: 'https://example.test/file?name=%C3%BF' };
  const redirectLocations = {
    'cdn-foreign': foreignCdn,
    'cdn-file-scope': direct,
    'cdn-invalid-destination': direct.replace('https://', 'https://PRIVATE_USER@'),
    'cdn-invalid-location': 'https://[PRIVATE_MARKER',
    'cdn-too-long': direct + 'x'.repeat(1536),
  };
  let exactFileRequests = 0, drivePreparations = 0, claimedWarmups = 0, printSubmissions = 0;
  const context = { URL, Date: WorkerDate, TextEncoder, Uint8Array, performance, atob, btoa, setTimeout, clearTimeout,
    crypto: { randomUUID, subtle: webcrypto.subtle }, chrome: {
      runtime: { id: 'fixture', getURL: name => 'chrome-extension://fixture/' + name,
        onMessage: { addListener(fn) { onMessage = fn; } } },
      webNavigation: { onCreatedNavigationTarget: { addListener(fn) { onTarget = fn; } },
        onCommitted: { addListener(fn) { onCommit = fn; } },
        async getAllFrames({ tabId }) {
          assert.equal(tabId, 1);
          if (mode !== 'viewer') return [];
          // Same URL in a different branch or even beneath the viewer.
          // An existing document still has to prove the handoff.
          const url = 'https://example.test/viewer';
          return [
            { frameId: 8, documentId: 'grandchild', parentFrameId: 7, parentDocumentId: 'child', url },
            { frameId: 7, documentId: 'child', parentFrameId: 3, parentDocumentId: 'viewer', url },
            { frameId: 2, documentId: 'sibling', parentFrameId: 0, parentDocumentId: 'host', url },
            { frameId: 3, documentId: 'viewer', parentFrameId: 0, parentDocumentId: 'host', url },
            { frameId: 4, documentId: 'peer', parentFrameId: 0, parentDocumentId: 'host', url },
            { frameId: 0, documentId: 'host', url },
          ];
        } },
      downloads: { onCreated: { addListener(fn) { onDownload = fn; } }, onDeterminingFilename: events,
        async search() { nativeSearches++; return [nativeItem]; },
        async cancel(id) { canceledItems.push(id); } },
      scripting: { async executeScript({ target, world, func, args }) {
        assert.equal(target.tabId, 1);
        if (mode === 'viewer') {
          if (world === 'ISOLATED') {
            assert.equal(target.allFrames, true);
            assert.deepEqual([...args[0]], [1]);
            return [{ frameId: 2, documentId: 'sibling', result: null },
              { frameId: 3, documentId: 'viewer', result: 'https://example.test' }];
          }
          if (target.frameIds) {
            assert.deepEqual([...target.frameIds], [0]);
            assert.deepEqual([...args[4]], [1]);
            return [{ result: true, documentId: 'host' }];
          }
          assert.deepEqual([...target.documentIds], ['viewer']);
          assert.deepEqual(args.slice(1, 3).join(','), '5,10');
          return [{ result: true }];
        }
        assert.equal(target.frameIds.join(','), '0');
        assert.equal(world, 'MAIN');
        assert.equal(func.name, 'visualAttachmentRouter');
        assert.equal(args.length, 4);
        return [{ result: mode !== 'locked-popup' }];
      } },
      debugger: { onDetach: events, onEvent: { addListener(fn) { nativeEvent = fn; } }, async attach() {},
        async sendCommand(_source, method, args) {
          if (method === 'Page.getFrameTree') {
            assert.ok(!paused, 'a provisional child or main frame can wait on the paused GET');
            if (_source.tabId === 3) return { frameTree: { frame: { id: 'popup', loaderId: 'blank', url: popupAddress } } };
            return { frameTree: { frame: { id: 'main', loaderId: 'original', mimeType: 'text/html', url: currentUrl } } };
          }
          if (method === 'Page.getLayoutMetrics') return { cssLayoutViewport: { clientWidth: 800, clientHeight: 600, pageX: 0, pageY: 0 },
            cssContentSize: { x: 0, y: 0, width: 800, height: 600 } };
          if (method === 'Fetch.enable') stages.push(args.patterns.map(p => p.requestStage).join(','));
          if (mode === 'viewer' && method === 'DOM.getNodeForLocation') return { frameId: 'native-viewer' };
          if (mode === 'viewer' && method === 'Input.dispatchMouseEvent' && args.type === 'mouseReleased') {
            if (popupCase === 'root') {
              const request = { method: 'GET', url: 'https://example.test/original' };
              const navigateRoot = (requestId, initiator) => {
                onMainRequest({ tabId: 1, requestId, initiator, ...request });
                nativeEvent({ tabId: 1 }, 'Fetch.requestPaused', { requestId, frameId: 'main', resourceType: 'Document', request });
              };
              // The destination and tab alone cannot distinguish a timer
              // in the host from a navigation by the clicked viewer.
              navigateRoot('parent-timer', 'https://host.test');
              navigateRoot('viewer-click', 'https://example.test');
              return;
            }
            if (popupCase) {
              const stop = rules.find(rule => rule.action.type === 'redirect');
              assert.deepEqual(JSON.parse(JSON.stringify(stop.condition)), {
                regexFilter: '^https?://', resourceTypes: ['main_frame'], requestMethods: ['get'],
                initiatorDomains: ['example.test'], excludedTabIds: [1],
              });
              const url = 'https://example.test/original', redirectUrl = stop.action.redirect.url;
              const target = { sourceTabId: 1, sourceFrameId: 3, tabId: 3, url: url + '#display' };
              const redirect = { tabId: 3, url, method: 'GET', redirectUrl };
              const gesture = (address, userGesture, tabId = 1) =>
                nativeEvent({ tabId }, 'Page.windowOpen', { url: address, userGesture });
              if (popupCase === 'child') {
                onCommit({ tabId: 1, frameId: 6, parentDocumentId: 'viewer', documentId: 'new-child' });
                target.sourceFrameId = 6;
                gesture(url, true);
              }
              if (popupCase === 'parent') target.sourceFrameId = 0;
              if (popupCase === 'loaded-child') {
                target.sourceFrameId = 8;
                redirect.initiator = 'https://example.test';
                gesture(url, true);
              }
              if (popupCase === 'relay' || popupCase === 'sync') {
                target.sourceFrameId = 4;
                redirect.initiator = 'https://example.test';
                gesture(url, true);
              }
              // Neither another frame, an existing tab, a previous stop nor
              // a POST may supply a file, even with the exact requested URL.
              if (popupCase !== 'relay') onCommit({ tabId: 1, frameId: 2, parentDocumentId: 'sibling', documentId: 'unrelated' });
              onTab({ id: 2 });
              onTarget({ ...target, sourceFrameId: 2, tabId: 2 });
              onRedirect({ ...redirect, tabId: 2,
                initiator: popupCase === 'sync' ? 'https://other.example.test' : redirect.initiator });
              // A competing sibling may share the browser activation.
              // Let its checks finish before offering the actual target.
              await new Promise(resolve => setImmediate(resolve));
              assert.deepEqual(removedPopups, []);
              onTarget({ ...target, tabId: 1 });
              if (popupCase !== 'tab-last') onTab({ id: 3 });
              if (popupCase === 'redirect-first') onRedirect(redirect);
              onTarget(target);
              if (popupCase !== 'redirect-first') {
                onRedirect({ ...redirect, method: 'POST' });
                onRedirect({ ...redirect, redirectUrl: redirectUrl + '-stale' });
                onRedirect({ ...redirect, url: url + '-different' });
                assert.deepEqual(removedPopups, []);
                onRedirect(redirect);
              }
              if (popupCase === 'tab-last') {
                assert.deepEqual(removedPopups, []);
                onTab({ id: 3 });
              }
              if (popupCase === 'parent') {
                // A different URL, a script without activation, or a
                // gesture in another tab cannot supply the missing proof.
                gesture(url + '-different', true);
                gesture(url, false);
                gesture(url, true, 12);
                await new Promise(resolve => setImmediate(resolve));
                assert.deepEqual(removedPopups, []);
                gesture(target.url, true);
              }
              onRedirect(redirect);
              return;
            }
            // Even knowledge of this operation's nonce does not authorize a
            // sibling or a new document in the previously selected frame.
            const route = (frameId, documentId, url) => onMessage({ kind: 'route_attachment_open', nonce: fileNonce, url },
              { id: 'fixture', tab: { id: 1 }, frameId, documentId });
            route(2, 'sibling', 'https://foreign.test/incorrect');
            route(3, 'replacement', 'https://foreign.test/incorrect');
            // Even the exact hosting document cannot replace the viewer's
            // receipt without proof of a trusted press inside that viewer.
            onMessage({ kind: 'route_attachment_open', nonce: delegateNonce, url: 'https://foreign.test/incorrect' },
              { id: 'fixture', tab: { id: 1 }, frameId: 0, documentId: 'host' });
            setImmediate(() => route(3, 'viewer', 'https://example.test/original'));
            return;
          }
          if (method === 'Input.dispatchMouseEvent' && args.type === 'mouseReleased') {
            clicks++; paused = true;
            if (mode === 'iframe' || mode === 'drive-version' || mode.startsWith('print-')) {
              // 1C creates the hidden iframe during the save action, after the
              // original tree was read and before the browser pauses its GET.
              nativeEvent({ tabId: 1 }, 'Page.frameAttached', { frameId: 'child', parentFrameId: 'main' });
            }
            if (mode === 'navigate') nativeEvent({ tabId: 1 }, 'Page.navigatedWithinDocument', { frameId: 'main' });
            queueMicrotask(() => nativeEvent({ tabId: 1 }, 'Fetch.requestPaused', mode.startsWith('drive-')
              ? { requestId: 'drive-prep', frameId: mode === 'drive-version' ? 'child' : 'main', resourceType: 'Document',
                request: { method: 'GET', url: driveWarmup } }
              : mode.startsWith('print-') ? {
                requestId: 'native-print', frameId: mode === 'print-top' ? 'main' : 'child', resourceType: 'Document',
                request: { method: 'POST', url: mode === 'print-other' ? sheetPdf.replace('synthetic_book_123', 'synthetic_book_456') : sheetPdf },
              } : { requestId: 'original-click', frameId: mode === 'iframe' ? 'child' : 'main', resourceType: 'Document',
                request: { method: mode === 'post' ? 'POST' : 'GET', url: mode === 'foreign' ? 'https://foreign.test/original' : 'https://example.test/original' } }));
          }
          if (method === 'Fetch.continueRequest' && args.requestId === 'parent-timer') parentContinued++;
          if (method === 'Fetch.continueRequest' && args.requestId === 'native-print') {
            assert.deepEqual(JSON.parse(JSON.stringify(args)), { requestId: 'native-print' });
            const printRule = rules.find(rule => rule.condition.requestMethods?.includes('post'));
            if (printRule) {
              assert.deepEqual(JSON.parse(JSON.stringify(printRule.condition)), {
                regexFilter: '^' + printCdn.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&') + '$', isUrlFilterCaseSensitive: true,
                tabIds: [1], resourceTypes: ['sub_frame'], requestMethods: ['post'],
                responseHeaders: [{ header: 'content-type', values: ['application/pdf', 'application/pdf;*'] }],
              });
              queueMicrotask(() => nativeEvent({ tabId: 1 }, 'Fetch.requestPaused', {
                requestId: 'native-print-result', redirectedRequestId: 'native-print', frameId: 'child', resourceType: 'Document',
                request: { method: 'POST', url: printCdn },
              }));
              return {};
            }
            printSubmissions++;
            queueMicrotask(() => nativeEvent({ tabId: 1 }, 'Fetch.requestPaused', {
              requestId: 'native-print', frameId: mode === 'print-wrong-frame' ? 'main' : 'child', resourceType: 'Document',
              request: { method: 'POST', url: sheetPdf },
              responseStatusCode: mode === 'print-redirect' ? 302 : mode.startsWith('print-cdn') ? 307 : 200,
              responseHeaders: mode.startsWith('print-cdn') ? [{ name: 'Location', value: mode === 'print-cdn-other'
                ? printCdn.replace('synthetic_book_123', 'synthetic_book_456') : printCdn }]
                : [{ name: 'Content-Type', value: mode === 'print-html' ? 'text/html' : 'application/pdf' }],
            }));
          }
          if (method === 'Fetch.continueRequest' && args.requestId === 'native-print-result') {
            queueMicrotask(() => nativeEvent({ tabId: 1 }, 'Fetch.requestPaused', {
              requestId: args.requestId, frameId: 'child', resourceType: 'Document', request: { method: 'POST', url: printCdn },
              ...(mode === 'print-cdn-reset' ? { responseErrorReason: 'ConnectionReset' }
                : { responseStatusCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'application/pdf' }] }),
            }));
          }
          if (method === 'Fetch.continueRequest' && args.requestId === 'drive-prep') {
            drivePreparations++;
            queueMicrotask(() => nativeEvent({ tabId: 1 }, 'Fetch.requestPaused', {
              requestId: 'drive-version-bytes', frameId: 'main', resourceType: 'Document',
              request: { method: 'GET', url: 'https://example.test/original' },
            }));
          }
          if (method === 'Fetch.fulfillRequest' || method === 'Fetch.failRequest') {
            paused = false;
            if (method === 'Fetch.fulfillRequest') {
              if (args.requestId === 'drive-prep') claimedWarmups++;
              if (mode.startsWith('direct')) currentUrl = 'https://example.test/original';
              assert.equal(args.responseCode, 204);
              assert.deepEqual(JSON.parse(JSON.stringify(args.responseHeaders)), [{ name: 'Cache-Control', value: 'no-store' }]);
            }
          }
          if (method === 'Fetch.takeResponseBodyAsStream') { reads++; return { stream: 'synthetic' }; }
          if (method === 'IO.close') streamClosed?.();
          if (method === 'IO.read') {
            if (slowRead === 'cancel') {
              waitForRead();
              return new Promise(resolve => { releaseRead = resolve; });
            }
            if (slowRead) {
              clockShift += slowRead === 'active' ? 20_000 : 31_000;
              const data = ['AQ==', 'Ag==', 'Aw=='][slowChunk++];
              return { data, base64Encoded: true, eof: slowChunk === 3 };
            }
            return { data: 'AQID', base64Encoded: true, eof: true };
          }
          if (method === 'Fetch.continueRequest' && args.requestId === 'encoded-redirect') {
            if (mode !== 'encoded-early') onRedirect({ ...encoded,
              ...(mode === 'encoded-redirect-id' ? { requestId: 'other' } : {}),
              ...(mode === 'encoded-redirect-source' ? { url: encoded.url + '-other' } : {}),
              ...(mode === 'encoded-redirect-target' ? { redirectUrl: encoded.redirectUrl + '-other' } : {}),
            });
            onMainRequest({ ...encoded, url: encoded.redirectUrl,
              ...(mode === 'encoded-replaced' ? { requestId: 'other' } : {}) });
            queueMicrotask(() => nativeEvent({ tabId: 1 }, 'Fetch.requestPaused', {
              requestId: 'encoded-next', frameId: 'main', resourceType: 'Document',
              ...(!mode.startsWith('encoded-network') ? {
                redirectedRequestId: mode === 'encoded-fetch-id' ? 'other' : args.requestId } : {}),
              networkId: mode === 'encoded-network-other' ? 'other' : 'same-load',
              request: { url: encoded.redirectUrl, method: 'GET' }, responseStatusCode: 200,
              responseHeaders: [{ name: 'Content-Type', value: 'application/octet-stream' }],
            }));
          }
          if (method === 'Fetch.continueRequest' && args.requestId === 'network-redirect') {
            const exemptions = rules.filter(rule => rule.condition.tabIds);
            assert.equal(exemptions.length, 1);
            const condition = exemptions[0].condition;
            assert.deepEqual(JSON.parse(JSON.stringify(condition.tabIds)), [1]);
            assert.deepEqual(JSON.parse(JSON.stringify(condition.requestMethods)), ['get']);
            assert.equal(condition.isUrlFilterCaseSensitive, true);
            const target = mode === 'cdn-file-scope' ? direct : cdn;
            assert.match(target, new RegExp(condition.regexFilter));
            assert.doesNotMatch(target + '&unreviewed=1', new RegExp(condition.regexFilter));
            continuations++;
            queueMicrotask(() => nativeEvent({ tabId: 1 }, 'Fetch.requestPaused', {
              requestId: 'redirect-body', frameId: 'main', resourceType: 'Document', request: { url: target, method: 'GET' },
              responseStatusCode: 200, responseHeaders: [{ name: 'Content-Type', value: mode === 'cdn-html' ? 'text/html' : 'text/csv' }],
            }));
          }
          return {};
        } },
      webRequest: { onBeforeRequest: { addListener(fn) { onMainRequest = fn; } },
        onBeforeRedirect: { addListener(fn) { onRedirect = fn; } },
        onHeadersReceived: { addListener(fn, _filter, extra) { if (!extra) onResponse = fn; } } },
      cookies: { onChanged: events, async getAll() { return []; } },
      declarativeNetRequest: {
        async getSessionRules() { return rules; },
        async updateSessionRules(update) { rules = update.addRules; },
        async isRegexSupported() { return { isSupported: mode !== 'cdn-unsupported-regex' }; },
      },
      windows: { onCreated: events, onRemoved: events, async getAll() { return [{ id: 1 }]; } },
      tabs: { onCreated: { addListener(fn) { onTab = fn; } }, onRemoved: events,
        async remove(id) {
          // Simulate a slow native close. Destination authority must
          // already be revoked even though the tab is still alive.
          assert.equal(rules.some(rule => rule.action.type === 'redirect'), false);
          assert.equal(stages.at(-1), 'Response');
          clockShift += 6000;
          removedPopups.push(id);
        },
        async query() { return [{ id: 1, url: currentUrl, status: 'complete' }]; },
        async get() { return { id: 1, url: currentUrl, status: 'complete' }; },
        async update(_id, input) {
          if (standaloneBrowser && mode === 'viewer') {
            assert.equal(_id, 3, 'the source document must never navigate');
            popupAddress = input.url;
            if (popupAddress !== 'about:blank') {
              assert.equal(popupAddress, 'https://example.test/original');
              const root = { tabId: 3 };
              const request = { ...root, frameId: 0, method: 'GET', initiator: 'chrome-extension://fixture' };
              const url = popupAddress + '?key=PRIVATE';
              nativeEvent(root, 'Page.frameStartedNavigating', { frameId: 'popup', loaderId: 'selected', url: popupAddress });
              onMainRequest({ ...request, requestId: 'initial', url: popupAddress });
              onMainRequest({ ...request, requestId: 'final', url });
              onResponse({ ...request, requestId: receipt === 'old' ? 'initial' : 'final',
                tabId: receipt === 'tab' ? 1 : 3, url: receipt === 'address' ? popupAddress : url,
                statusCode: receipt === 'status' ? 302 : 200 });
              queueMicrotask(() => nativeEvent(root, 'Fetch.requestPaused', {
                requestId: 'file', frameId: 'popup', resourceType: 'Document',
                request: { url, method: 'GET' }, responseStatusCode: 200,
                responseHeaders: [{ name: 'Content-Type', value: 'application/octet-stream' }],
              }));
            }
            return { id: _id, url: popupAddress, status: 'complete' };
          }
          currentUrl = input.url || currentUrl;
          if (currentUrl === direct) {
            exactFileRequests++;
            const active = rules.filter(rule => rule.condition.tabIds);
            assert.equal(active.length, 1);
            const condition = JSON.parse(JSON.stringify(active[0].condition));
            assert.deepEqual(condition.tabIds, [1]);
            assert.deepEqual(condition.requestMethods, ['get']);
            assert.deepEqual(condition.resourceTypes, ['main_frame']);
            assert.match(direct, new RegExp(condition.regexFilter));
            assert.doesNotMatch(direct + 'unreviewed', new RegExp(condition.regexFilter));
            queueMicrotask(() => nativeEvent({ tabId: 1 }, 'Fetch.requestPaused', {
              requestId: 'guarded-direct', frameId: 'main', resourceType: 'Document', responseStatusCode: 200,
              request: { url: mode === 'direct-wrong-response' ? direct + '&unexpected=1' : direct, method: 'GET' },
              responseHeaders: [{ name: 'Content-Type', value: 'image/svg+xml' },
                ...(mode === 'direct-inline' ? [] : [{ name: 'Content-Disposition', value: 'attachment; filename=PRIVATE_NAME' }])],
            }));
          }
          if (currentUrl === 'https://example.test/original') {
            routed.push(currentUrl);
            if (mode === 'managed') {
              nativeEvent({ tabId: 1 }, 'Page.frameStartedNavigating', { frameId: 'main', url: currentUrl });
              nativeItem = { id: 4, url: currentUrl, finalUrl: currentUrl, startTime: new Date(WorkerDate.now()).toISOString(),
                state: 'complete', exists: true, fileSize: 3, bytesReceived: 3, totalBytes: 3, mime: 'image/png' };
              // Only the original root can associate the download item.
              // Neither an unrelated final address nor a different source
              // sharing this URL may enter the native receiver.
              onDownload({ ...nativeItem, id: 1, url: currentUrl + '-other' });
              onDownload({ ...nativeItem, id: 2, finalUrl: currentUrl + '-other' });
              const begin = (tabId, frameId, url) => nativeEvent({ tabId }, 'Page.downloadWillBegin', { frameId, url });
              begin(2, 'main', currentUrl);
              begin(1, 'child', currentUrl);
              begin(1, 'main', currentUrl + '-other');
              assert.equal(nativeSearches, 0);
              begin(1, 'main', currentUrl);
              onDownload(nativeItem);
              begin(1, 'main', currentUrl);
              return { id: 1, url: currentUrl, status: 'complete' };
            }
            if (mode.startsWith('encoded')) {
              onMainRequest(encoded);
              if (mode === 'encoded-early') onRedirect(encoded);
              if (mode.startsWith('encoded-loader')) {
                for (const loaderId of ['first', mode === 'encoded-loader-changed' ? 'new' : 'first'])
                  nativeEvent({ tabId: 1 }, 'Page.frameStartedNavigating', { frameId: 'main', url: currentUrl, loaderId });
              }
              queueMicrotask(() => nativeEvent({ tabId: 1 }, 'Fetch.requestPaused', {
                requestId: 'encoded-redirect', networkId: 'same-load', frameId: 'main', resourceType: 'Document',
                request: { url: currentUrl, method: 'GET' }, responseStatusCode: 302,
                responseHeaders: [{ name: 'Location', value: '/file?name=%FF' }],
              }));
              return { id: 1, url: currentUrl, status: 'complete' };
            }
            if (mode.startsWith('local-redirect')) {
              // A service worker may redirect before HTTP or start a second
              // network job under the selected document's original loader.
              const split = mode.startsWith('local-redirect-split');
              const url = mode === 'local-redirect-origin' ? 'https://outside.test/PRIVATE'
                : 'https://example.test/file?key=PRIVATE';
              const start = loaderId => nativeEvent({ tabId: 1 }, 'Page.frameStartedNavigating', {
                frameId: mode === 'local-redirect-child' ? 'child' : 'main',
                url: mode === 'local-redirect-source' ? currentUrl + '?other' : currentUrl,
                ...(loaderId ? { loaderId } : {}),
              });
              start(split ? 'native-loader' : undefined);
              if (mode === 'local-redirect-replaced') start();
              const request = { tabId: 1, frameId: 0, requestId: 'native-document', url, method: 'GET',
                initiator: mode === 'local-redirect-page' ? 'https://example.test' : 'chrome-extension://fixture' };
              if (mode === 'local-redirect-id') onMainRequest({ ...request, requestId: 'other' });
              if (split) {
                onMainRequest({ ...request, url: currentUrl, requestId: 'native-source' });
                if (mode === 'local-redirect-split-loader') start('other-loader');
                if (mode === 'local-redirect-split-page') request.initiator = 'https://example.test';
              }
              if (mode === 'local-redirect-chain') {
                onMainRequest({ ...request, url: currentUrl });
                onRedirect({ ...request, url: currentUrl, redirectUrl: 'https://example.test/intermediate' });
              }
              if (mode !== 'local-redirect-no-http') onMainRequest(request);
              // Only a live Request observer can associate the second GET
              // with the interception ID that Chrome returns at Response.
              if (split && mode !== 'local-redirect-split-no-request' && stages.at(-1).split(',').includes('Request')) {
                nativeEvent({ tabId: 1 }, 'Fetch.requestPaused', {
                  requestId: 'native-response', frameId: 'main', resourceType: 'Document', request: { url, method: 'GET' },
                });
              }
              queueMicrotask(() => nativeEvent({ tabId: 1 }, 'Fetch.requestPaused', {
                requestId: mode === 'local-redirect-split-fetch-id' ? 'other-response' : 'native-response',
                frameId: 'main', resourceType: 'Document', responseStatusCode: 200,
                request: { url: mode === 'local-redirect-target' ? url + '-different' : url,
                  method: mode === 'local-redirect-method' ? 'POST' : 'GET' },
                responseHeaders: [{ name: 'Content-Type', value: 'application/octet-stream' }],
              }));
              return { id: 1, url: currentUrl, status: 'complete' };
            }
            const redirect = mode.startsWith('cdn');
            queueMicrotask(() => nativeEvent({ tabId: 1 }, 'Fetch.requestPaused', {
              requestId: redirect ? 'network-redirect' : 'guarded-original', frameId: 'main', resourceType: 'Document',
              request: { url: currentUrl, method: 'GET' }, responseStatusCode: redirect ? 307 : 200,
              responseHeaders: redirect ? [{ name: 'Location', value: redirectLocations[mode] ?? cdn }]
                : [{ name: 'Content-Type', value: 'application/octet-stream' }],
            }));
          }
          if (currentUrl === driveWarmup) queueMicrotask(() => nativeEvent({ tabId: 1 }, 'Fetch.requestPaused', {
            requestId: 'drive-viewer', frameId: 'main', resourceType: 'Document', responseStatusCode: 200,
            request: { url: driveWarmup, method: 'GET' }, responseHeaders: [{ name: 'Content-Type', value: 'text/html' }],
          }));
          return { id: 1, url: currentUrl, status: 'complete' };
        },
        async sendMessage(_id, message, target) {
          if (message.kind === 'authentication-guard') return { blocked: false };
          if (mode === 'viewer' && message.kind === 'resolve_attachment_link') {
            return target.frameId === 0 ? { child: { index: 1, x: 5, y: 10 } } : null;
          }
          if (mode === 'viewer' && message.kind === 'arm_attachment_click') {
            if (target.documentId === 'host') {
              delegateNonce = message.nonce;
              assert.notEqual(delegateNonce, fileNonce);
              return { ready: true };
            }
            assert.equal(target.documentId, 'viewer');
            fileNonce = message.nonce;
          }
          if (message.kind === 'watch_attachment_relay') {
            assert.deepEqual(Object.keys(message).sort(), ['kind', 'origin', 'path', 'until']);
            assert.equal(message.origin, 'https://example.test');
            assert.deepEqual([...message.path], [1]);
            return { ready: true };
          }
          if (message.kind === 'verify_attachment_relay') {
            return { relayed: target.documentId === 'peer' && popupCase === 'relay'
              || target.documentId === 'grandchild' && popupCase === 'loaded-child' };
          }
          if (message.kind === 'verify_attachment_press') {
            assert.equal(target.documentId, 'viewer');
            assert.equal(message.nonce, fileNonce);
            verifiedPress++;
            return { pressed: !!popupCase && popupCase !== 'unconfirmed',
              consumed: ['sync', 'relay', 'loaded-child'].includes(popupCase), consumedInInput: popupCase === 'sync' };
          }
          if (message.kind === 'resolve_attachment_link') return mode.startsWith('direct')
            ? { url: mode === 'direct-foreign' ? direct.replace('direct.test', 'direct.test.other')
              : mode === 'direct-blob' ? 'blob:' + direct : direct }
            : null;
          if (message.kind === 'arm_attachment_click') return { ready: true };
          return { text: 'synthetic', controls: [], nextOffset: null, scanLimited: false };
        } },
    }, WebSocket: class {
      static OPEN = 1;
      constructor() { socket = this; this.readyState = 1; }
      send(value) {
        const message = JSON.parse(value);
        sent.push(message);
        receiveResult?.(message);
      }
    } };
  startWorker({ origins: ['https://example.test', 'https://drive.google.com', 'https://drive.usercontent.google.com', 'https://docs.google.com'],
    standaloneBrowser, externalNavigation: standaloneBrowser,
    domains: [], matches: ['https://example.test/*', 'https://drive.google.com/*', 'https://drive.usercontent.google.com/*', 'https://docs.google.com/*'],
    initialUrl: 'https://example.test/', endpoint: 'ws://127.0.0.1/', token: 'synthetic', observationMode: 'text',
    attachmentDownloads: true, attachmentRedirectDomains: ['download.test', 'googleusercontent.com'],
    referenceRoutes: [
      { origin: 'https://docs.google.com', prefix: '/spreadsheets/d/', suffix: '/edit', selector: gidSelector,
        pdfForm: { pathSuffix: '/pdf', redirectPathPrefix: '/pdf/', redirectDomain: 'googleusercontent.com' } },
    ],
    attachmentFilePolicy: { origins: ['https://files.direct.test'],
      preparation: { sourceOrigin: 'https://drive.google.com', origin: 'https://drive.usercontent.google.com', path: '/auth_warmup' },
    }, deadlineAt: Date.now() + 120_000 }, context);
  const tick = () => new Promise(resolve => setImmediate(resolve));
  await tick(); socket.onopen(); let sequence = 0;
  const waitForWorkerMessage = async (label, matches, startCommand) => {
    const existing = sent.find(matches);
    if (existing) return existing;
    let timer;
    try {
      // The digest runs outside the event loop. An arbitrary number of
      // immediate turns can finish before the worker's exact result arrives.
      return await new Promise((resolve, reject) => {
        receiveResult = message => { if (matches(message)) resolve(message); };
        timer = setTimeout(() => reject(Error('synthetic_command_timeout: ' + label)), 30_000);
        startCommand?.();
      });
    } finally {
      clearTimeout(timer);
      receiveResult = undefined;
    }
  };
  const dispatch = async (operation, args = {}) => {
    const id = String(++sequence);
    const message = await waitForWorkerMessage(operation, value => value.kind === 'result' && value.id === id,
      () => socket.onmessage({ data: JSON.stringify({ id, operation, args }) }));
    return message.result;
  };
  await dispatch('restore-session-auth', { cookies: [], replace: false });
  // Restoring cookies acknowledges its command before the worker publishes
  // its independent readiness signal for ordinary browser commands.
  await waitForWorkerMessage('bootstrap', message => message.kind === 'hello');
  if (standaloneBrowser) {
    mode = 'viewer';
    popupCase = 'sync';
    currentUrl = 'https://example.test/';
    for (receipt of ['old', 'tab', 'address', 'status', 'current']) {
      const observation = await dispatch('read-text');
      const result = await dispatch('download-attachment', { frameId: observation.frameId, x: 10, y: 20 });
      if (receipt === 'current') assert.equal(result.file?.dataBase64, 'AQID', result.reason);
      else {
        assert.equal(result.reason, 'navigation_blocked', receipt + ' ' + result.reason);
        assert.equal(result.attachmentDiagnostic.code, 'request_unconfirmed');
        assert.equal(reads, 0);
      }
      assert.deepEqual(removedPopups.splice(0), [3]);
      assert.equal(currentUrl, 'https://example.test/');
    }
    assert.equal(reads, 1);
    assert.doesNotMatch(JSON.stringify(sent), /PRIVATE/);
    return;
  }
  for (const [next, reason] of [['main', null], ['iframe', null], ['post', 'attachment_link_required'],
    ['foreign', 'attachment_link_required'], ['navigate', 'stale_frame'], ['cdn', null],
    ['cdn-file-scope', null], ['cdn-html', 'attachment_unsupported'], ['cdn-foreign', 'navigation_blocked']]) {
    mode = next;
    const frame = await dispatch('read-text'), args = { frameId: frame.frameId, x: 10, y: 20 };
    assert.equal(frame.state, 'ready', JSON.stringify({ mode, reason: frame.reason }));
    const result = await dispatch('download-attachment', args);
    if (reason) {
      assert.equal(result.reason, reason);
      assert.equal(result.file, undefined);
      if (mode === 'cdn-foreign') assert.deepEqual(JSON.parse(JSON.stringify(result.attachmentDiagnostic)), {
        stage: 'redirect', code: 'origin_not_allowed',
        originSha256: createHash('sha256').update(new URL(foreignCdn).origin).digest('hex'),
      });
    }
    else { assert.equal(result.state, 'ready', JSON.stringify({ mode, reason: result.reason, clicks, reads, routedCount: routed.length, stages })); assert.equal(result.file.dataBase64, 'AQID'); }
    assert.equal(stages.at(-1), 'Response', 'request-stage routing is revoked after every result/refusal');
    assert.equal(rules.some(rule => rule.condition.tabIds), false, 'transient destination authority is revoked after the request');
    assert.equal((await dispatch('download-attachment', args)).reason, 'stale_frame', 'the original click token cannot replay');
  }
  mode = 'locked-popup';
  const lockedFrame = await dispatch('read-text');
  assert.equal((await dispatch('download-attachment', { frameId: lockedFrame.frameId, x: 10, y: 20 })).reason,
    'attachment_link_required', 'a genuinely frozen popup router refuses before the native click');
  assert.equal(clicks, 9); assert.equal(reads, 4); assert.equal(routed.length, 6, 'POST/foreign/stale clicks never reach the receiver');
  assert.equal(continuations, 3);
  assert.equal((await dispatch('navigate', { url: cdn })).reason, 'navigation_blocked');
  for (const [next, reason, stage] of [
    ['direct-file', 'none', undefined],
    ['direct-inline', 'attachment_unsupported', undefined],
    ['direct-foreign', 'navigation_blocked', 'initial_url'],
    ['direct-blob', 'navigation_blocked', 'initial_url'],
    ['direct-wrong-response', 'navigation_blocked', 'response_url'],
  ]) {
    mode = next;
    const frame = await dispatch('read-text');
    const result = await dispatch('download-attachment', { frameId: frame.frameId, x: 10, y: 20 });
    if (reason === 'none') {
      assert.deepEqual(JSON.parse(JSON.stringify(result.file)), { mimeType: 'image/svg+xml', dataBase64: 'AQID', explicitFile: true });
    } else {
      assert.equal(result.reason, reason);
      assert.equal(result.file, undefined);
    }
    assert.equal(result.attachmentDiagnostic?.stage, stage);
    assert.equal(rules.some(rule => rule.condition.tabIds), false);
  }
  assert.equal(exactFileRequests, 3, 'a lookalike host was never requested');
  assert.equal(reads, 5, 'no inline or mismatched response body was read');
  assert.equal((await dispatch('navigate', { url: direct })).reason, 'navigation_blocked');
  for (const [next, code] of [
    ['cdn-invalid-location', 'invalid_location'], ['cdn-invalid-destination', 'invalid_destination'],
    ['cdn-too-long', 'url_too_long'], ['cdn-unsupported-regex', 'regex_unsupported'],
  ]) {
    mode = next;
    const frame = await dispatch('read-text');
    const result = await dispatch('download-attachment', { frameId: frame.frameId, x: 10, y: 20 });
    assert.equal(result.reason, 'navigation_blocked');
    assert.deepEqual(JSON.parse(JSON.stringify(result.attachmentDiagnostic)), { stage: 'redirect', code });
    assert.equal(rules.some(rule => rule.condition.tabIds), false);
  }
  assert.equal(continuations, 3, 'a refused redirect must never reach the destination');
  assert.equal(reads, 5, 'diagnostics must not read a refused response body');
  mode = 'direct-file';
  for (const variant of ['active', 'stalled']) {
    clockShift = 0; slowChunk = 0; slowRead = variant;
    const frame = await dispatch('read-text');
    const result = await dispatch('download-attachment', { frameId: frame.frameId, x: 10, y: 20 });
    if (variant === 'active') {
      assert.equal(clockShift, 60_000, 'the fixture has streamed across the old total timeout');
      assert.equal(result.file?.dataBase64, 'AQID');
    } else {
      assert.equal(result.reason, 'operation_failed');
      assert.equal(result.file, undefined);
    }
    assert.equal(rules.some(rule => rule.condition.tabIds), false);
  }
  clockShift = 0; slowRead = 'cancel';
  const frame = await dispatch('read-text');
  const reading = new Promise(resolve => { waitForRead = resolve; });
  let didClose = false;
  const closed = new Promise(resolve => { streamClosed = () => { didClose = true; resolve(); }; });
  const id = String(++sequence);
  socket.onmessage({ data: JSON.stringify({ id, operation: 'read-inline-attachment', args: { frameId: frame.frameId, x: 10, y: 20 } }) });
  await reading;
  socket.onmessage({ data: JSON.stringify({ id: 'foreign', kind: 'cancel-download' }) });
  await tick();
  assert.equal(didClose, false);
  socket.onmessage({ data: JSON.stringify({ id, kind: 'cancel-download' }) });
  await closed;
  releaseRead({ data: 'AQID', base64Encoded: true, eof: true });
  assert.equal((await dispatch('read-text')).state, 'ready');
  assert.equal(sent.some(message => message.id === id), false, 'a cancelled transfer cannot return a file later');
  assert.equal(rules.some(rule => rule.condition.tabIds), false);

  slowRead = null;
  mode = 'drive-version';
  currentUrl = driveFolder;
  const driveFrame = await dispatch('read-text');
  const driveClickCount = clicks;
  const drive = await dispatch('download-attachment', { frameId: driveFrame.frameId, x: 10, y: 20, preparedAttachment: true });
  assert.equal(drive.file?.dataBase64, 'AQID');
  assert.equal(drivePreparations, 1, 'the direct child authentication GET stays in its own frame');
  assert.equal(claimedWarmups, 0);
  assert.equal(clicks, driveClickCount + 1);
  assert.equal(stages.at(-1), 'Response');

  // An ordinary download and a top-frame GET retain their original
  // viewer handling even when the response comes from the same origin.
  for (const [next, optedIn] of [['drive-version', false], ['drive-top-frame', true]]) {
    mode = next;
    currentUrl = driveFolder;
    const observed = await dispatch('read-text');
    const result = await dispatch('download-attachment', { frameId: observed.frameId, x: 10, y: 20,
      ...(optedIn ? { preparedAttachment: true } : {}) });
    assert.equal(result.state, 'ready');
    assert.equal(result.file, undefined);
  }
  assert.equal(drivePreparations, 1);
  assert.equal(claimedWarmups, 2);
  currentUrl = 'https://example.test/';
  const foreign = await dispatch('read-text');
  const beforeForeign = clicks;
  assert.equal((await dispatch('download-attachment', { frameId: foreign.frameId, x: 10, y: 20, preparedAttachment: true })).reason, 'invalid_input');
  assert.equal(clicks, beforeForeign);
  const foreignPrint = await dispatch('read-text');
  assert.equal((await dispatch('download-attachment', { frameId: foreignPrint.frameId, x: 10, y: 20, pdfFormDownload: true })).reason, 'invalid_input');
  const printCases = [
    ['print-ok', true, undefined, 1, 1],
    ['print-ok', false, 'attachment_link_required', 0, 0],
    ['print-other', true, 'attachment_link_required', 0, 0],
    ['print-top', true, 'attachment_link_required', 0, 0],
    ['print-wrong-frame', true, 'attachment_unsupported', 1, 0],
    ['print-html', true, 'attachment_unsupported', 1, 0],
    ['print-redirect', true, 'attachment_unsupported', 1, 0],
    ['print-cdn-other', true, 'attachment_unsupported', 1, 0],
    ['print-cdn-reset', true, 'operation_failed', 1, 0],
    ['print-cdn', true, undefined, 1, 1],
  ];
  for (const temporary of [false, true]) for (const [next, optIn, reason, submissions, streams] of printCases) {
    if (temporary && !optIn) continue;
    mode = next;
    currentUrl = workbook + '/edit#gid=21';
    const observed = await dispatch('read-text');
    const before = [clicks, printSubmissions, reads];
    const result = await dispatch(temporary ? 'read-temporary-attachment' : 'download-attachment', {
      frameId: observed.frameId, x: 10, y: 20, ...(optIn ? { pdfFormDownload: true } : {}),
      ...(temporary ? { temporaryMimeType: 'application/pdf' } : {}),
    });
    assert.deepEqual([clicks - before[0], printSubmissions - before[1], reads - before[2]], [1, submissions, streams]);
    assert.equal(result.reason, reason);
    assert.equal(result.file?.mimeType, streams ? 'application/pdf' : undefined);
    assert.equal(result.file?.dataBase64, streams ? 'AQID' : undefined);
    assert.equal(currentUrl, workbook + '/edit#gid=21');
    assert.equal(stages.at(-1), 'Response');
    assert.ok(!rules.some(rule => rule.condition.requestMethods?.includes('post')), 'the PDF CDN rule is removed before the next browser action');
  }
  currentUrl = 'https://example.test/';
  mode = 'viewer';
  const viewer = await dispatch('read-text');
  const selected = await dispatch('download-attachment', { frameId: viewer.frameId, x: 10, y: 20 });
  assert.equal(selected.file?.dataBase64, 'AQID', selected.reason);
  assert.equal(verifiedPress, 1);
  for (popupCase of ['root', 'tab-last', 'target-first', 'redirect-first', 'unconfirmed', 'parent', 'child',
    'loaded-child', 'relay', 'sync']) {
    currentUrl = 'https://example.test/';
    const before = routed.length;
    const fresh = await dispatch('read-text');
    assert.equal(fresh.state, 'ready', fresh.reason);
    const result = await dispatch('download-attachment', { frameId: fresh.frameId, x: 10, y: 20 });
    if (popupCase === 'unconfirmed') assert.equal(result.reason, 'stale_frame');
    else assert.equal(result.file?.dataBase64, 'AQID', result.reason);
    assert.equal(routed.length - before, popupCase === 'unconfirmed' ? 0 : 1);
    assert.deepEqual(removedPopups.splice(0), popupCase === 'root' ? [] : [3]);
    assert.equal(rules.some(rule => rule.action.type === 'redirect'), false);
  }
  assert.equal(parentContinued, 1);
  mode = 'managed';
  const managedFrame = await dispatch('read-text');
  const managed = await dispatch('download-attachment', { frameId: managedFrame.frameId, x: 10, y: 20 });
  assert.equal(managed.file?.nativeDownloadId, 4, managed.reason);
  assert.equal(nativeSearches, 1);
  onDownload({ ...nativeItem, id: 5 });
  assert.deepEqual(canceledItems, [1, 2, 5]);
  for (mode of ['local-redirect', 'local-redirect-chain', 'local-redirect-child', 'local-redirect-source',
    'local-redirect-origin', 'local-redirect-id', 'local-redirect-replaced', 'local-redirect-method',
    'local-redirect-page', 'local-redirect-no-http', 'local-redirect-target',
    'local-redirect-split', 'local-redirect-split-loader', 'local-redirect-split-page',
    'local-redirect-split-fetch-id', 'local-redirect-split-no-request',
    'encoded', 'encoded-early', 'encoded-network', 'encoded-loader', 'encoded-loader-changed',
    'encoded-fetch-id', 'encoded-network-other', 'encoded-redirect-id', 'encoded-redirect-source',
    'encoded-redirect-target', 'encoded-replaced']) {
    const before = reads;
    const fresh = await dispatch('read-text');
    const result = await dispatch('download-attachment', { frameId: fresh.frameId, x: 10, y: 20 });
    if (['local-redirect', 'local-redirect-chain', 'local-redirect-split',
      'encoded', 'encoded-early', 'encoded-network', 'encoded-loader'].includes(mode)) {
      assert.equal(result.file?.dataBase64, 'AQID', mode);
      assert.equal(reads, before + 1);
    } else {
      assert.equal(result.reason, 'navigation_blocked', mode);
      assert.equal(result.attachmentDiagnostic.stage, 'response_url');
      assert.equal(reads, before, 'no body read for ' + mode);
    }
  }
  assert.doesNotMatch(JSON.stringify(sent), /foreign\.test|original-click|PRIVATE/);
}

test('document response guard distinguishes redirects from final resources without revealing headers', () => {
  const header = (name, value) => ({ name, value });
  for (const status of [301, 302, 303, 307, 308]) assert.equal(visualDocumentResponsePolicy(status, [header('Location', '/detail')]), 'redirect');
  assert.equal(visualDocumentResponsePolicy(200, [header('Content-Type', 'text/html; charset=utf-8')]), 'html');
  for (const headers of [[], [header('Location', '/detail')], [header('content-type', 'application/json')], [header('content-type', 'application/octet-stream'), header('location', '/detail')], [header('content-type', 'text/html'), header('content-disposition', 'attachment; filename=synthetic')], [header('content-type', 'text/html'), header('Content-Type', 'application/json')]]) {
    assert.equal(visualDocumentResponsePolicy(200, headers), 'block');
  }
  assert.equal(visualDocumentResponsePolicy(301, [header('location', '/detail'), header('content-disposition', 'attachment')]), 'block');
  assert.equal(visualDocumentResponsePolicy(undefined, []), 'block');
  assert.equal(visualDocumentResponsePolicy(200, [header('content-type', 'text/html'), header('irrelevant', 'x'.repeat(65536))]), 'block');
});

for (const fixtureOnly of [false, true]) test(`audio source delivery rechecks navigation and credentials without body reads or diagnostic authority (fixture=${fixtureOnly})`, async () => {
  const events = { addListener() {} }, sent = [];
  let socket, nativeEvent, messageEvent, currentUrl = 'about:blank', clicks = 0, armed, mode = 'navigate', blocked = false;
  const context = { URL, Date, TextEncoder, performance, setTimeout, clearTimeout, crypto: { randomUUID }, chrome: {
    runtime: { id: 'fixture', onMessage: { addListener(fn) { messageEvent = fn; } } },
    debugger: { onDetach: events, onEvent: { addListener(fn) { nativeEvent = fn; } }, async attach() {},
      async sendCommand(_source, method, args) {
        if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'main', loaderId: 'original', mimeType: 'text/html', url: currentUrl } } };
        if (method === 'Page.getLayoutMetrics') return { cssLayoutViewport: { clientWidth: 800, clientHeight: 600, pageX: 0, pageY: 0 }, cssContentSize: { x: 0, y: 0, width: 800, height: 600 } };
        if (method === 'Input.dispatchMouseEvent' && args.type === 'mouseReleased') {
          clicks++;
          if (mode === 'navigate') nativeEvent({ tabId: 1 }, 'Page.navigatedWithinDocument', { frameId: 'main' });
          if (mode === 'credential') blocked = true;
          messageEvent({ kind: 'route_audio_source', nonce: armed.nonce,
            ...(['response206', 'mimewebm'].includes(mode) ? { url: 'https://example.test/audio' } : { file: { mimeType: 'audio/wav', dataBase64: 'AQID' } }) }, { id: 'fixture', tab: { id: 1 }, frameId: 0 });
        }
        assert.notEqual(method, 'Fetch.takeResponseBodyAsStream', 'no test case grants a network body');
        return {};
      } },
    webRequest: { onBeforeRequest: events, onBeforeRedirect: events, onHeadersReceived: events }, cookies: { onChanged: events, async getAll() { return []; } },
    declarativeNetRequest: { async getSessionRules() { return []; }, async updateSessionRules() {} },
    windows: { onCreated: events, onRemoved: events, async getAll() { return [{ id: 1 }]; } },
    tabs: { onCreated: events, onRemoved: events,
      async query() { return [{ id: 1, url: currentUrl, status: 'complete' }]; },
      async get() { return { id: 1, url: currentUrl, status: 'complete' }; },
      async update(_id, input) {
        currentUrl = input.url || currentUrl;
        if (currentUrl === 'https://example.test/audio') queueMicrotask(() => nativeEvent({ tabId: 1 }, 'Fetch.requestPaused', {
          requestId: 'fixture', frameId: 'main', resourceType: 'Document', request: { url: currentUrl },
          responseStatusCode: mode === 'response206' ? 206 : 200,
          responseHeaders: [{ name: 'content-type', value: mode === 'mimewebm' ? 'audio/webm' : 'audio/mpeg' }, { name: 'x-private', value: 'PRIVATE_HEADER_BODY' }],
        }));
        return { id: 1, url: currentUrl, status: 'complete' };
      },
      async sendMessage(_id, message) {
        if (message.kind === 'authentication-guard') return { blocked };
        if (message.kind === 'resolve_audio_link') return null;
        if (message.kind === 'arm_audio_click') {
          armed = message;
          const sender = { id: 'fixture', tab: { id: 1 }, frameId: 0 };
          const report = (stage, patch = {}) => messageEvent({ kind: 'audio_fixture_stage', nonce: armed.nonce, stage,
            privateValue: 'PRIVATE_AUDIO_DIAGNOSTIC', ...patch }, sender);
          report('PRIVATE_AUDIO_DIAGNOSTIC'); report('main_armed', { nonce: 'foreign' });
          for (let i = 0; i < 12; i++) report('main_armed');
          return { ready: true };
        }
        return { text: 'synthetic', controls: [], nextOffset: null, scanLimited: false };
      } },
  }, WebSocket: class { static OPEN = 1; constructor() { socket = this; this.readyState = 1; } send(value) { sent.push(JSON.parse(value)); } } };
  startWorker({ fixtureOnly, origins: ['https://example.test'], domains: [], matches: ['https://example.test/*'], initialUrl: 'https://example.test/', endpoint: 'ws://127.0.0.1/', token: 'synthetic', observationMode: 'text', audioDownloads: true, deadlineAt: Date.now() + 60_000 }, context);
  const tick = () => new Promise(resolve => setImmediate(resolve));
  await tick(); socket.onopen(); let sequence = 0;
  const dispatch = async (operation, args = {}) => {
    const id = String(++sequence); socket.onmessage({ data: JSON.stringify({ id, operation, args }) });
    return waitForWorkerReply(sent, id);
  };
  await dispatch('restore-session-auth', { cookies: [], replace: false });
  for (const [next, reason] of [['navigate', 'stale_frame'], ['credential', 'manual_control_active'], ['response206', 'attachment_unsupported'], ['mimewebm', 'attachment_unsupported'], ['valid', undefined]]) {
    mode = next; blocked = false;
    const frame = await dispatch('read-text'), args = { frameId: frame.frameId, x: 10, y: 20 };
    const result = await dispatch('download-audio', args);
    if (reason) { assert.equal(result.reason, reason); assert.equal(result.file, undefined); }
    else { assert.equal(result.state, 'ready'); assert.equal(result.file.mimeType, 'audio/wav'); }
    if (next === 'response206') assert.deepEqual(JSON.parse(JSON.stringify(result.audioDiagnostic)), { stage: 'audio_response', code: 'unsupported_status', httpStatus: 206 });
    if (next === 'mimewebm') assert.deepEqual(JSON.parse(JSON.stringify(result.audioDiagnostic)), { stage: 'audio_response', code: 'unsupported_mime', format: 'webm' });
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE_HEADER_BODY|https:|dataBase64.*PRIVATE/u);
    blocked = false;
    assert.equal((await dispatch('download-audio', args)).reason, 'stale_frame');
  }
  assert.equal(clicks, 5, 'each independent source dispatch gets exactly one original click');
  const diagnostics = sent.filter(value => value.kind === 'audio_fixture_stage');
  assert.equal(diagnostics.length, fixtureOnly ? 5 * 8 : 0, 'only a synthetic operation admits a bounded phase tail');
  for (const item of diagnostics) assert.deepEqual(item, { kind: 'audio_fixture_stage', stage: 'main_armed' });
  assert.doesNotMatch(JSON.stringify(sent), /PRIVATE_AUDIO_DIAGNOSTIC|"nonce"/u);
});

for (const externalNavigation of [false, true]) test(`extension applies signed navigation policy before bootstrap (external=${externalNavigation})`, async () => {
  const initialUrl = externalNavigation ? 'https://documents.other.test/contract' : 'https://www.example.test/';
  let rules, socket, detach; const sent = [], events = { addListener() {} };
  const guardCommands = [];
  const context = {
    URL, Date, TextEncoder, setTimeout, clearTimeout,
    chrome: {
      runtime: { id: 'fixture', onMessage: events }, debugger: { onDetach: { addListener(fn) { detach = fn; } }, onEvent: events, async attach() {}, async sendCommand(_source, method) { guardCommands.push(method); return {}; } },
      webRequest: { onBeforeRequest: events, onBeforeRedirect: events, onHeadersReceived: events },
      windows: { onCreated: events, onRemoved: events, async getAll() { assert.ok(rules, 'navigation policy precedes window discovery'); return [{ id: 1 }]; } },
      tabs: { onCreated: events, onRemoved: events, async query() { assert.ok(rules); return [{ id: 1, url: 'chrome://newtab/' }]; }, async update(_id, value) {
        if (value.url === 'about:blank') assert.equal(guardCommands.includes('Fetch.enable'), false, 'privileged new-tab commits inert blank before attachment');
        else {
          assert.equal(value.url, initialUrl);
          assert.ok(guardCommands.includes('Fetch.enable'), 'provider URL follows the installed response guard');
          assert.ok(guardCommands.includes('Target.setAutoAttach'), 'embedded target protection precedes the provider URL');
        }
        return { id: 1, url: value.url, status: 'complete' };
      } },
      cookies: { onChanged: events, async getAll() { return []; }, async set() { throw Error('unexpected_cookie_restore'); } },
      declarativeNetRequest: { async getSessionRules() { return []; }, async updateSessionRules(value) { rules = value.addRules; } },
    },
    WebSocket: class {
      static OPEN = 1;
      constructor() { socket = this; this.readyState = 1; }
      send(value) { sent.push(JSON.parse(value)); }
    },
  };
  const config = { externalNavigation, origins: ['https://www.example.test'], domains: ['example.test'], matches: ['https://*.example.test/*'], initialUrl, endpoint: 'ws://127.0.0.1/fixture', token: 'synthetic', deadlineAt: Date.now() + 60_000 };
  startWorker(config, context);
  await new Promise(resolve => setImmediate(resolve));
  socket.onopen();
  assert.equal(sent.at(-1).kind, 'auth_required');
  socket.onmessage({ data: JSON.stringify({ id: 'bootstrap', operation: 'restore-session-auth', args: { cookies: [], replace: false } }) });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(sent.at(-1).kind, 'hello');
  assert.ok(guardCommands.includes('Fetch.enable'), 'response interception precedes the first provider URL');
  assert.deepEqual([...rules.find(rule => rule.id === 3).condition.excludedTabIds], [1]);
  assert.deepEqual([...rules.find(rule => rule.id === 4).condition.excludedTabIds], [1]);
  assert.equal(rules.find(rule => rule.id === 5).condition.excludedTabIds, undefined, 'subframe attachment fallback stays active in every tab');
  detach({ tabId: 1 });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(rules.find(rule => rule.id === 3).condition.excludedTabIds, undefined, 'native detach revokes the exact MIME exception');
  assert.equal(rules.find(rule => rule.id === 4).condition.excludedTabIds, undefined, 'native detach also restores the fallback for frames');
  const allows = url => rules.some(rule => rule.action.type === 'allow' && new RegExp(rule.condition.regexFilter).test(url));
  assert.equal(allows('https://www.example.test/detail'), true);
  assert.equal(allows('https://user:secret@documents.other.test/contract'), false, 'web navigation never admits URL credentials');
  for (const url of ['https://wwwXexampleXtest/detail', 'https://example.test.evil.com/detail', 'https://evilexample.test/detail', 'https://example.test:444/detail']) assert.equal(allows(url), externalNavigation, url);
  socket.onmessage({ data: JSON.stringify({ id: 'one', operation: 'navigate', args: { url: externalNavigation ? 'file:///private/data' : 'https://example.test.evil.com/' } }) });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(sent.at(-1).result.reason, 'navigation_blocked');
});

test('owned embedded targets install the same response policy before resuming the renderer', async () => {
  const worker = await dialogWorker();
  const child = 'fixture-child-session';
  const emit = (method, params, sessionId) => worker.frameEvent(method, params, 1, sessionId);
  const yieldToWorker = () => new Promise(resolve => setImmediate(resolve));
  // The worker session can only resume its own startup pause. It must
  // never enter the document map or receive a command to read a response.
  for (const waitingForDebugger of [false, true]) {
    const sessionId = 'dedicated-' + waitingForDebugger;
    emit('Target.attachedToTarget', { sessionId, targetInfo: { type: 'worker' }, waitingForDebugger });
    emit('Fetch.requestPaused', { requestId: 'unrelated' }, sessionId);
    await yieldToWorker();
    assert.deepEqual(worker.nativeCommands.filter(command => command.sessionId === sessionId).map(command => command.method),
      waitingForDebugger ? ['Runtime.runIfWaitingForDebugger'] : []);
  }
  emit('Target.attachedToTarget', { sessionId: child, targetInfo: { type: 'iframe' }, waitingForDebugger: true });
  await yieldToWorker();
  assert.deepEqual(worker.nativeCommands.filter(command => command.sessionId === child).map(command => command.method),
    ['Fetch.enable', 'Target.setAutoAttach', 'Runtime.runIfWaitingForDebugger']);

  const headers = [{ name: 'Content-Type', value: 'application/binary' }, { name: 'Location', value: '/next' }];
  for (const [status, responseCommand] of [[302, 'Fetch.continueRequest'], [200, 'Fetch.failRequest']]) {
    emit('Fetch.requestPaused', { requestId: String(status), frameId: 'native-embedded-frame',
      resourceType: 'Document', responseStatusCode: status, responseHeaders: headers }, child);
    await yieldToWorker();
    assert.equal(worker.nativeCommands.at(-1).method, responseCommand);
    assert.equal(worker.nativeCommands.at(-1).sessionId, child, 'a child request resolves in its own session');
  }
  const count = worker.nativeCommands.length;
  emit('Target.detachedFromTarget', { sessionId: child });
  emit('Fetch.requestPaused', { requestId: 'late', resourceType: 'Document', responseStatusCode: 302, responseHeaders: headers }, child);
  await yieldToWorker();
  assert.equal(worker.nativeCommands.length, count, 'a detached embedded target gets no reply');
});

test('bootstrap reports only a closed policy failure before accepting input', async () => {
  const sent = [], events = { addListener() {} }; let socket;
  const context = { URL, Date, TextEncoder, setTimeout, clearTimeout, chrome: {
    runtime: { id: 'fixture', onMessage: events }, debugger: { onDetach: events, onEvent: events, async attach() {}, async sendCommand() { return {}; } },
    webRequest: { onBeforeRequest: events, onBeforeRedirect: events, onHeadersReceived: events }, windows: { onCreated: events, onRemoved: events },
    tabs: { onCreated: events, onRemoved: events }, cookies: { onChanged: events },
    declarativeNetRequest: { async getSessionRules() { throw Error('PRIVATE native detail'); } },
  }, WebSocket: class { static OPEN = 1; constructor() { socket = this; this.readyState = 1; } send(value) { sent.push(JSON.parse(value)); } } };
  startWorker({ endpoint: 'ws://127.0.0.1/', token: 'synthetic', matches: [], origins: [], domains: [], deadlineAt: Date.now() + 60_000 }, context);
  await new Promise(resolve => setImmediate(resolve)); socket.onopen();
  assert.deepEqual(sent.at(-1), { kind: 'bootstrap_failed', stage: 'policy_read' });
  socket.onmessage({ data: JSON.stringify({ id: 'ignored', operation: 'screenshot' }) });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(sent.length, 2, 'failed bootstrap sends only its repeated closed readiness, never input output');
  assert.equal(JSON.stringify(sent).includes('PRIVATE'), false);
});

test('persistent cookie events distinguish a renewal from an anonymous visit without disclosing cookie data', async () => {
  const cookie = { name: 'PRIVATE_NAME', value: 'PRIVATE_VALUE', domain: 'example.test',
    path: '/', session: false, storeId: '0' };
  const overwrite = { cookie, removed: true, cause: 'overwrite' };
  const inserted = { cookie, removed: false, cause: 'explicit' };
  const cleared = { cookie, removed: true, cause: 'expired_overwrite' };
  const guest = { ...inserted, cookie: { ...cookie, name: 'PRIVATE_GUEST' } };
  for (const [events, expected] of [
    [[overwrite, inserted], 'renewed'], [[cleared], 'removed'],
    [[cleared, guest], 'changed'], [[overwrite, guest], 'changed'], [[overwrite], 'changed'],
    [[{ ...cleared, cause: 'expired' }], 'changed'],
    [[{ ...cleared, cookie: { ...cookie, domain: 'unrelated.test' } }], undefined],
  ]) {
    let changed;
    const worker = await dialogWorker({ cookieApi: {
      onChanged: { addListener(listener) { changed = listener; } }, async getAll() { return []; },
    } });
    for (const event of events) changed(event);
    await worker.dispatch('snapshot-session-auth');
    const receipt = worker.sent.filter(message => message.kind === 'session_auth').at(-1);
    assert.equal(receipt.nativeCookiesChanged, expected);
    assert.doesNotMatch(JSON.stringify(worker.sent), /PRIVATE_(NAME|VALUE|GUEST)/);
  }
});

test('only an exact native persistent identity supersedes an older session cookie on restore', async () => {
  const saved = { name: 'login', value: 'SYNTHETIC_OLD', domain: 'example.test', path: '/',
    hostOnly: true, httpOnly: true, secure: true, sameSite: 'strict' };
  const partitionKey = { topLevelSite: 'https://example.test', hasCrossSiteAncestor: true };
  const restored = [];
  const worker = await dialogWorker({ deferAuthentication: true, cookieApi: {
    onChanged: { addListener() {} },
    async getAll(filter) {
      assert.equal(filter.storeId, '0');
      if (filter.session) return [];
      const persistent = { ...saved, session: false, storeId: '0', value: 'SYNTHETIC_NATIVE' };
      return filter.partitionKey ? [{ ...persistent, partitionKey }] : [persistent];
    },
    async set(cookie) {
      restored.push([cookie.path, cookie.partitionKey?.hasCrossSiteAncestor]);
      return cookie;
    },
  } });
  const result = await worker.dispatch('restore-session-auth', { replace: true, cookies: [
    saved, { ...saved, path: '/other' }, { ...saved, partitionKey },
    { ...saved, partitionKey: { ...partitionKey, hasCrossSiteAncestor: false } },
  ] });
  assert.equal(result.state, 'saved_unverified');
  assert.deepEqual(restored, [['/other', undefined], ['/', false]]);
  assert.equal(JSON.stringify(worker.sent).includes('SYNTHETIC_NATIVE'), false);
});

for (const order of ['window-first', 'tab-first', 'overlap']) test(`private auth keeps changes during pending inventory and freezes before cleanup: ${order}`, async () => {
  const events = { addListener() {} }, sent = [];
  const cookie = { name: 'fixture_session', value: 'SYNTHETIC_PRIVATE_AUTH', domain: 'example.test', path: '/', hostOnly: true, httpOnly: true, secure: true, sameSite: 'strict', session: true, storeId: '0' };
  let socket, cookieChanged, tabRemoved, windowRemoved, windowCreated, live = [cookie], windows = [{ id: 1 }];
  let reading;
  const context = { URL, Date, TextEncoder, setTimeout, clearTimeout, chrome: {
    runtime: { id: 'fixture', onMessage: events }, debugger: { onDetach: events, onEvent: events, async attach() {}, async detach() {}, async sendCommand() { return {}; } },
    webRequest: { onBeforeRequest: events, onBeforeRedirect: events, onHeadersReceived: events },
    declarativeNetRequest: { async getSessionRules() { return []; }, async updateSessionRules() {} },
    windows: { onCreated: { addListener(fn) { windowCreated = fn; } }, onRemoved: { addListener(fn) { windowRemoved = fn; } },
      async remove(id) { windows = []; windowRemoved(id); },
      async getAll() { assert.ok(windows.length, 'no async window API after final profile close'); return windows; } },
    tabs: { onCreated: events, onRemoved: { addListener(fn) { tabRemoved = fn; } }, async query() { return [{ id: 1, url: 'about:blank' }]; }, async update() { return { id: 1, status: 'complete' }; } },
    cookies: { onChanged: { addListener(fn) { cookieChanged = fn; } }, async getAll() {
      // Capture the inventory at request time, but let Chrome deliver changes
      // and window events before the two Cookie API promises resolve.
      const captured = live;
      if (reading) { reading.started = true; await reading.promise; }
      return captured;
    }, async set() { throw Error('unexpected_restore'); } },
  }, WebSocket: class { static OPEN = 1; constructor() { socket = this; this.readyState = 1; } send(value) { sent.push(JSON.parse(value)); } close() { this.readyState = 3; this.onclose?.(); } } };
  startWorker({ origins: ['https://example.test'], domains: [], matches: ['https://example.test/*'], initialUrl: 'https://example.test/', manual: true, endpoint: 'ws://127.0.0.1/', token: 'synthetic', deadlineAt: Date.now() + 60_000 }, context);
  const tick = () => new Promise(resolve => setImmediate(resolve));
  await tick(); socket.onopen();
  let sequence = 0;
  const dispatch = async (operation, args = {}) => {
    const id = String(++sequence); socket.onmessage({ data: JSON.stringify({ id, operation, args }) });
    return waitForWorkerReply(sent, id);
  };
  await dispatch('restore-session-auth', { cookies: [], replace: false }); await tick();
  assert.equal(sent.some(message => message.kind === 'hello'), true);
  live = []; cookieChanged({ removed: true, cause: 'explicit', cookie });
  assert.deepEqual((await dispatch('snapshot-session-auth')).cookies, [], 'logout in an open window removes the private saved token');
  live = [cookie]; cookieChanged({ removed: false, cause: 'explicit', cookie });
  assert.equal((await dispatch('snapshot-session-auth')).cookies.length, 1);
  const screenshot = await dispatch('screenshot');
  assert.equal(screenshot.reason, 'manual_control_active');
  assert.equal(JSON.stringify(screenshot).includes('SYNTHETIC_PRIVATE_AUTH'), false);
  windowCreated({ id: 2, type: 'popup' });
  reading = Promise.withResolvers();
  const pending = dispatch('snapshot-session-auth');
  await tick(); assert.equal(reading.started, true);
  live = []; cookieChanged({ removed: true, cause: 'explicit', cookie });
  tabRemoved(1, { isWindowClosing: true, windowId: 1 });
  windows = [{ id: 2 }]; windowRemoved(1);
  reading.resolve();
  assert.deepEqual((await pending).cookies, [], 'closing one window must not undo logout in a surviving popup');

  reading = Promise.withResolvers();
  socket.onmessage({ data: JSON.stringify({ id: 'last', operation: 'snapshot-session-auth', args: {} }) });
  await tick(); assert.equal(reading.started, true);
  if (order === 'overlap') {
    // Shutdown bypasses the command queue. Completion of the old snapshot
    // must not disable change tracking for the newer close-windows read.
    const previous = reading;
    reading = Promise.withResolvers();
    socket.onmessage({ data: JSON.stringify({ id: 'close', operation: 'close-windows', args: {} }) });
    await tick(); assert.equal(reading.started, true);
    previous.resolve(); await tick();
  }
  live = [cookie]; cookieChanged({ removed: false, cause: 'explicit', cookie });
  if (order !== 'overlap') {
    const closeTab = () => tabRemoved(2, { isWindowClosing: true, windowId: 2 });
    const closeWindow = () => { windows = []; windowRemoved(2); };
    const [first, last] = order === 'window-first' ? [closeWindow, closeTab] : [closeTab, closeWindow];
    first();
    live = []; cookieChanged({ removed: true, cause: 'explicit', cookie });
    last();
  }
  reading.resolve(); await tick();
  // The final private payload must be delivered before the transport closes;
  // a stopped browser cannot accept a new snapshot command as evidence.
  const finalAuth = sent.filter(message => message.kind === 'session_auth').at(-1);
  assert.equal(finalAuth.cookies.length, 1, 'browser profile-end cleanup cannot erase a completed manual login');
  assert.equal(sent.at(-1).kind, 'windows_closed');
  assert.equal(socket.readyState, 3);
});

test('lease expiry during private cookie restore cannot open a late provider window', async () => {
  const events = { addListener() {} }, sent = [];
  let socket, finishSet, now = 1000, navigations = 0;
  // Delay the actual Cookie API acknowledgement, rather than a public call.
  // An expired host lease must still block the continuation after that await.
  const context = { URL, Date: class extends Date { static now() { return now; } }, TextEncoder, setTimeout, clearTimeout, chrome: {
    runtime: { id: 'fixture', onMessage: events }, debugger: { onDetach: events, onEvent: events, async attach() {}, async sendCommand() { return {}; } },
    webRequest: { onBeforeRequest: events, onBeforeRedirect: events, onHeadersReceived: events },
    declarativeNetRequest: { async getSessionRules() { return []; }, async updateSessionRules() {} },
    windows: { onCreated: events, onRemoved: events, async getAll() { return []; }, async create() { navigations++; } },
    tabs: { onCreated: events, onRemoved: events, async query() { return []; }, async create() { navigations++; } },
    cookies: { onChanged: events, async getAll() { return []; }, set() { return new Promise(resolve => { finishSet = resolve; }); } },
  }, WebSocket: class { static OPEN = 1; constructor() { socket = this; this.readyState = 1; } send(value) { sent.push(JSON.parse(value)); } } };
  startWorker({ origins: ['https://example.test'], domains: [], matches: ['https://example.test/*'], initialUrl: 'https://example.test/', endpoint: 'ws://127.0.0.1/', token: 'synthetic', deadlineAt: 2000 }, context);
  const tick = () => new Promise(resolve => setImmediate(resolve));
  await tick(); socket.onopen();
  const cookie = { name: 'fixture', value: 'SYNTHETIC_PRIVATE', domain: 'example.test', path: '/', hostOnly: true, httpOnly: true, secure: true, sameSite: 'strict' };
  socket.onmessage({ data: JSON.stringify({ id: 'restore', operation: 'restore-session-auth', args: { cookies: [cookie], replace: false } }) });
  await tick(); assert.equal(typeof finishSet, 'function');
  now = 2001; finishSet({}); await tick(); await tick();
  assert.equal(navigations, 0);
  assert.equal(sent.some(message => message.kind === 'hello'), false);
  assert.equal(sent.some(message => message.kind === 'bootstrap_failed' && message.stage === 'auth'), true);
  assert.equal(JSON.stringify(sent).includes('SYNTHETIC_PRIVATE'), false);
});


for(const manual of [true,false])test(`last native window drains auth and stops transport without reconnect: manual=${manual}`,async()=>{
  const worker=await dialogWorker({manual});
  worker.addWindow(2);worker.removeWindow(2);
  assert.equal(worker.transport.includes('transport_closed'),false,'another native window still exists');
  const before=worker.transport.length;
  worker.removeWindow(1);
  assert.deepEqual(worker.transport.slice(before),['session_auth','windows_closed','transport_closed']);
  await new Promise(resolve=>setTimeout(resolve,20));
  assert.equal(worker.connections(),1,'intentional shutdown never revives the extension transport');
  assert.deepEqual(worker.counts(),{clicks:0,keys:0,keyUps:0,reads:0},'shutdown never repeats provider input');
});

test('ordinary transport reconnect stays available, but its queued timer cannot revive a stopped browser',async()=>{
  const ordinary=await dialogWorker();ordinary.disconnect();
  await new Promise(resolve=>setTimeout(resolve,20));
  assert.equal(ordinary.connections(),2,'normal network reconnection is unchanged');
  // A reconnect must also publish an empty jar. Otherwise the host could
  // carry a signed-out session's previous login into the next process.
  const before = ordinary.sent.length;
  ordinary.openTransport();
  assert.deepEqual(ordinary.sent.slice(before), [
    { kind: 'session_auth', cookies: [] }, { kind: 'hello', version: 1 },
  ]);
  ordinary.removeWindow(1);
  const stopped=await dialogWorker();stopped.disconnect();stopped.removeWindow(1);
  await new Promise(resolve=>setTimeout(resolve,20));
  assert.equal(stopped.connections(),1,'already scheduled reconnect is fenced at dispatch');
});

// No website-specific hostname list: the manual profile login can traverse
// unfamiliar SSO and non-HTML responses without a renderer/MIME gate.
test('manual profile authentication leaves website traffic to Chromium and restores work guards afterwards', async () => {
  const worker = await dialogWorker({ manual: true, profileAuthentication: true });
  assert.equal(worker.networkRules.at(-1).addRules.length, 0);
  assert.equal(worker.nativeCommands.some(value => value.method === 'Fetch.enable'), false);
  assert.equal((await worker.dispatch('screenshot')).reason, 'manual_control_active');
  assert.equal((await worker.dispatch('ready')).state, 'saved_unverified');
  assert.ok(worker.networkRules.at(-1).addRules.some(rule => rule.action.type === 'block'));
});
