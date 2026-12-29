import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import vm from 'node:vm';
import { createHash, X509Certificate } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { TEXT_KIND, buildTextObserverScript, readableLinkUrl, readablePageUrl, validateTextResult, projectVisualDocumentReference, normalizeBusinessFieldPolicy, normalizeLinkedItemPolicy, normalizeVisualReferenceRoutes, validBusinessFieldChecks } from '../host-runtime/scripts/trelio-browser-text.mjs';
import { validVisualArguments, validateVisualCommandResult } from '../host-runtime/scripts/trelio-visual-result.mjs';
import { inspectEmbeddedControl, projectEmbeddedControlPoint } from '../host-runtime/scripts/trelio-visual-extension-worker.mjs';
const sample = () => ({ kind: TEXT_KIND, state: 'ready', reason: 'none', sessionId: '12345678-1234-4234-8234-123456789012', frameId: '12345678-1234-4234-8234-123456789013', width: 1440, height: 1000, scroll: { up: false, down: true, left: false, right: false }, title: 'Fixture', text: 'Объявление', controls: [{ role: 'button', label: 'Найти', x: 200, y: 100 }], nextOffset: null, scanLimited: false });

// Synthetic published-document markup, not a copy of any provider page. The
// same native reader must distinguish static read-only blocks from disabled
// form fields and non-editable islands that still belong to an active draft.
const readonlyDocumentFixture = () => `
  <article>
    <h2 contenteditable="false">READONLY_DOCUMENT_HEADING</h2>
    <div contenteditable="false"><p>READONLY_PARAGRAPH_START <b>выделенный текст</b></p></div>
    <table><tr><th contenteditable="false">READONLY_TABLE_HEADER</th><td><div contenteditable="false">READONLY_TABLE_CELL</div></td></tr></table>
    <p contenteditable="FALSE">READONLY_CASE_INSENSITIVE</p>
    <div contenteditable="false">${'Часть длинной опубликованной статьи. '.repeat(450)} READONLY_DOCUMENT_END</div>
  </article>
  <div contenteditable="true">TRUE_EDITOR_SECRET <span contenteditable="false">FALSE_ISLAND_SECRET</span></div>
  <div contenteditable>EMPTY_EDITOR_SECRET</div>
  <div contenteditable="inherit">UNKNOWN_EDITOR_SECRET</div>
  <div contenteditable="plaintext-only"><span contenteditable="false">PLAINTEXT_ISLAND_SECRET</span></div>
  <div contenteditable="false" role="textbox" aria-readonly="true">READONLY_TEXTBOX_SECRET</div>
  <div contenteditable="false" role="TEXTBOX" aria-disabled="true">READONLY_UPPER_TEXTBOX_SECRET</div>
  <div role="textbox"><p contenteditable="false">TEXTBOX_ISLAND_SECRET</p></div>
  <form><div contenteditable="false">READONLY_FORM_SECRET</div></form>
  <label>Безопасная подпись<input><span contenteditable="false">READONLY_LABEL_SECRET</span></label>
  <div hidden contenteditable="false">READONLY_HIDDEN_SECRET</div>
  <div style="opacity:0" contenteditable="false">READONLY_INVISIBLE_SECRET</div>`;
const tabSelector = { name: 'tab', source: 'query', target: 'query', prefix: 't.', format: 'opaque', maxLength: 80 };
const slideSelector = { name: 'slide', source: 'fragment', target: 'fragment', prefix: 'id.', format: 'opaque', maxLength: 120 };

test('exact document evidence has a closed HTTPS shape across the text-result boundary', () => {
  const url = 'https://documents.example/public/item';
  assert.equal(validateTextResult({ ...sample(), verifiedDocumentUrl: url }).verifiedDocumentUrl, url);
  for (const invalid of [true, url + '#', url + '?', url + '?code=private', url.replace('https:', 'http:'), url.replace('documents.', 'user@documents.')]) {
    assert.throws(() => validateTextResult({ ...sample(), verifiedDocumentUrl: invalid }), /VISUAL_RESULT_INVALID/);
  }
});

test('only an explicit signed copy request admits a bounded native discussion ID', () => {
  const request = { frameId: sample().frameId, x: 10, y: 20, discussionLink: true };
  const receipt = { kind: 'trelio.browser-copied-reference/v1', state: 'ready', reason: 'none',
    sessionId: sample().sessionId, url: 'https://docs.google.com/document/d/fixture_document_01/edit', discussionId: 'Root_123-45' };
  assert.equal(validVisualArguments('capture-copy-link', request), true);
  assert.equal(validVisualArguments('capture-copy-link', { ...request, discussionLink: false }), false);
  assert.equal(validVisualArguments('click', request), false);
  assert.equal(validateVisualCommandResult(receipt, 'capture-copy-link', request), receipt);
  assert.throws(() => validateVisualCommandResult(receipt, 'capture-copy-link', {}), /VISUAL_RESULT_INVALID/u);
  for (const patch of [{ discussionId: undefined }, { discussionId: 'bad/path' },
    { url: receipt.url + '?thread=Root_123-45' }, { resourceKey: 'private' }]) {
    assert.throws(() => validateVisualCommandResult({ ...receipt, ...patch }, 'capture-copy-link', request), /VISUAL_RESULT_INVALID/u);
  }
});

test('ordinary page URLs retain parameters and omit credential, CAPTCHA and signed addresses', () => {
  const url = 'https://search.example/results?text=a+b&lr=2&rstr=-2&within=0&p=1#heading';
  assert.equal(readablePageUrl(url), url);
  assert.equal(validateTextResult({ ...sample(), pageUrl: url }).pageUrl, url);
  for (const privateUrl of [
    'https://search.example/showcaptcha?form-fb-hint=private',
    'https://search.example/reset-password/private',
    'https://search.example/%6cogin?tenant=example',
    'https://search.example/public?session_state=private',
    'https://search.example/public?X-Amz-Signature=private',
    'https://search.example/public#access_token=private',
    'https://search.example/public#%AA',
  ]) {
    assert.equal(readablePageUrl(privateUrl), null);
    assert.throws(() => validateTextResult({ ...sample(), pageUrl: privateUrl }), /VISUAL_RESULT_INVALID/u);
  }
  assert.throws(() => validateTextResult({ ...sample(), title: '', scanLimited: true,
    controls: [], credentialContentOmitted: true, pageUrl: url }), /VISUAL_RESULT_INVALID/u);
});

test('roleless structural matches take only bounded class markers and project one empty-label point', () => {
  const controlMatch = { role: 'rendered-item', className: 'card', descendantClass: 'selected-mark' };
  assert.equal(validVisualArguments('read-text', { controlMatch }), true);
  for (const match of [
    { role: 'rendered-item', className: 'card' },
    { role: 'rendered-item', descendantClass: 'selected-mark' },
    { ...controlMatch, className: 'card > button' },
    { ...controlMatch, id: 'alternate' },
    { ...controlMatch, labels: ['Visible title'] },
    { ...controlMatch, requiredSelection: { role: 'option', attribute: 'data-id', value: 'sample-1' } },
  ]) assert.equal(validVisualArguments('read-text', { controlMatch: match }), false);

  const control = { role: 'rendered-item', label: '', x: 200, y: 100 };
  const observed = { ...sample(), title: '', text: '', controls: [control], nextControlsOffset: null };
  assert.equal(validateTextResult(observed), observed);
  for (const changes of [{ title: 'Private title' }, { text: 'Private content' }, { scanLimited: true },
    { controls: [control, control] }, { controls: [{ ...control, label: 'Private label' }] },
    { controls: [{ ...control, className: 'card' }] }, { privateControlMatch: 'renderer-handle' }]) {
    assert.throws(() => validateTextResult({ ...observed, ...changes }), /VISUAL_RESULT_INVALID/u);
  }
});

test('a marked scrollport projects only bounded vertical geometry on an exact document', () => {
  const controlMatch = { role: 'scrollport', className: 'strip', descendantClass: 'thumbs' };
  assert.equal(validVisualArguments('read-text', { controlMatch }), true);
  for (const match of [{ role: 'scrollport', className: 'strip' }, { ...controlMatch, labels: ['title'] },
    { ...controlMatch, className: 'strip iframe' }, { ...controlMatch, id: 'alternate' }]) {
    assert.equal(validVisualArguments('read-text', { controlMatch: match }), false);
  }
  const control = { role: 'scrollport', label: '', x: 200, y: 100,
    viewport: { top: 10, remaining: 1000, height: 100 } };
  const frame = { ...sample(), title: '', text: '', controls: [control], nextControlsOffset: null,
    documentReference: 'https://docs.example/presentation/d/slides_fixture/edit#slide=id.p1' };
  assert.equal(validateTextResult(frame), frame);
  for (const changes of [{ documentReference: undefined }, { pageUrl: frame.documentReference },
    { controls: [{ ...control, viewport: { ...control.viewport, remaining: -1 } }] },
    { controls: [{ ...control, viewport: { ...control.viewport, marker: 'private' } }] },
    { controls: [{ ...control, label: 'private title' }] }, { controls: [control, control] }]) {
    assert.throws(() => validateTextResult({ ...frame, ...changes }), /VISUAL_RESULT_INVALID/u);
  }
});

test('native marked scrollport scrolls once and refuses a covered or replaced viewport',
  { skip: process.env.TRELIO_TEXT_NATIVE_TEST !== '1', timeout: 140_000 }, async t => {
    const { ExtensionVisualBrowser } = await import('../host-runtime/scripts/trelio-visual-extension-browser.mjs');
    const { loadVisualDependencies } = await import('../host-runtime/scripts/trelio-visual-bootstrap.mjs');
    const { createVisualOriginPolicy } = await import('../host-runtime/scripts/trelio-visual-browser.mjs');
    const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'trelio-marked-scrollport-')));
    const keyFile = path.join(directory, 'leaf.key'), certFile = path.join(directory, 'leaf.pem');
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
      '-subj', '/CN=127.0.0.1', '-keyout', keyFile, '-out', certFile], { stdio: 'ignore', windowsHide: true, timeout: 30_000 });
    const [key, cert] = await Promise.all([fs.readFile(keyFile), fs.readFile(certFile)]);
    const testTlsSpki = createHash('sha256').update(new X509Certificate(cert).publicKey.export({ type: 'spki', format: 'der' })).digest('base64');
    const server = https.createServer({ key, cert }, (request, response) => {
      const current = new URL(request.url, 'https://127.0.0.1');
      const variant = current.searchParams.get('case');
      response.setHeader('content-type', 'text/html');
      const position = variant === 'cover' ? 350 : variant === 'replace' ? 650 : 20;
      const enter = variant === 'cover' || variant === 'replace' ? ` onmouseenter="disturb(this,'${variant}')"` : '';
      const contents = `<svg class="thumbs" width="160" height="1500" style="display:block">
        <text x="4" y="18">PRIVATE_TEXT_IN_SCROLLPORT</text></svg>`;
      const strip = `<div class="strip" onclick="record('clicked')" ${enter}
        style="position:absolute;left:${position}px;top:24px;width:180px;height:210px;overflow-y:auto"
        onscroll="record('wheel')">${contents}</div>`;
      response.end(`<!doctype html><title>PRIVATE_TITLE</title>${strip}
        ${variant === 'duplicate' ? strip.replace('left:20px', 'left:330px') : ''}
        <p id="evidence"></p>
        <script>
          function record(value) { document.querySelector('#evidence').append(' ' + value); }
          function disturb(port, variant) {
            if (variant === 'replace') {
              const next = port.cloneNode(true);
              next.removeAttribute('onmouseenter');
              port.replaceWith(next);
            } else {
              const cover = document.createElement('div'), rect = port.getBoundingClientRect();
              Object.assign(cover.style, { position:'fixed', zIndex:10, left:rect.x+'px', top:rect.y+'px',
                width:rect.width+'px', height:rect.height+'px', background:'white' });
              document.body.append(cover);
            }
            record(variant);
          }
        </script>`);
    });
    let browser;
    t.after(async () => {
      await browser?.close().catch(() => browser.abort());
      if (server.listening) {
        server.closeAllConnections();
        await new Promise(resolve => server.close(resolve));
      }
      await fs.rm(directory, { recursive: true, force: true });
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const origin = `https://127.0.0.1:${server.address().port}`;
    const route = origin + '/presentation/d/stable_fixture_id/edit';
    const reference = route + '#slide=id.p1';
    browser = new ExtensionVisualBrowser({ dependencies: await loadVisualDependencies({ install: false }),
      store: { directory, async prepare() {}, async read() {}, async write() {}, close() {} },
      origins: [origin], policy: createVisualOriginPolicy({ origins: [origin], allowLoopback: true }),
      referenceRoutes: [{ origin, prefix: '/presentation/d/', suffix: '/edit', selector: slideSelector }],
      observationMode: 'text', semanticControls: true, presentation: 'hidden', testTlsSpki,
      lease: { deadlineAt: Date.now() + 125_000 } });
    const ready = frame => { assert.equal(frame.state, 'ready', frame.reason); return frame; };
    const observe = () => browser.call('read-text', { controlMatch: { role: 'scrollport', className: 'strip', descendantClass: 'thumbs' } });
    const wheel = (frame, extra = {}) => {
      const [{ x, y }] = frame.controls;
      return browser.call('scroll', { frameId: frame.frameId, x, y, deltaY: 400, ...extra });
    };
    ready(await browser.call('navigate', { url: reference }));
    const first = ready(await observe());
    const [point] = first.controls;
    assert.equal(first.documentReference, reference);
    assert.deepEqual(point.viewport, { top: 0, remaining: 1290, height: 210 });
    assert.doesNotMatch(JSON.stringify(first), /PRIVATE_|thumbs|privateControlMatch|pageUrl/u);
    assert.equal((await browser.call('click', { frameId: first.frameId, x: point.x, y: point.y })).reason, 'stale_frame');
    assert.equal((await wheel(first, { x: point.x + 1 })).reason, 'stale_frame');
    assert.equal((await wheel(first, { deltaX: 2 })).reason, 'stale_frame');
    assert.equal((await wheel(first, { deltaY: -10 })).reason, 'stale_frame');
    const fresh = ready(await observe());
    assert.equal(fresh.controls[0].viewport.top, 0);
    ready(await wheel(fresh));
    assert.equal((await wheel(fresh)).reason, 'stale_frame');
    let after;
    for (let attempt = 0; attempt < 10; attempt++) {
      after = ready(await observe());
      if (after.controls[0].viewport.top > 0) break;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    assert.equal(after.documentReference, reference);
    assert.equal(after.controls[0].viewport.top, 400);
    assert.match(ready(await browser.call('read-text')).text, /wheel/u);
    for (const variant of ['cover', 'replace']) {
      ready(await browser.call('navigate', { url: route + '?case=' + variant + '#slide=id.p1' }));
      const observed = ready(await observe());
      assert.equal(observed.controls.length, 1);
      assert.equal((await wheel(observed)).reason, 'stale_frame');
      const evidence = ready(await browser.call('read-text')).text;
      assert.match(evidence, new RegExp(variant, 'u'));
      assert.doesNotMatch(evidence, /\b(?:wheel|clicked)\b/u);
    }
    ready(await browser.call('navigate', { url: route + '?case=duplicate#slide=id.p1' }));
    assert.deepEqual(ready(await observe()).controls, []);
    ready(await browser.call('navigate', { url: origin + '/unbound' }));
    assert.equal((await observe()).reason, 'invalid_input');
  });

test('linked items accept only bounded rendered titles and safe URLs', () => {
  const url = 'https://search.example/results';
  const policy = { origin: 'https://search.example', paths: ['/results'], root: '#results',
    item: ':scope > li', link: 'h2 > a', exclude: '.ad', nextLink: 'a[rel="next"]' };
  assert.deepEqual(normalizeLinkedItemPolicy(policy, [policy.origin]), policy);
  assert.throws(() => normalizeLinkedItemPolicy({ ...policy, root: 'a'.repeat(385) }, [policy.origin]));
  assert.throws(() => normalizeLinkedItemPolicy(policy, ['https://outside.example']));
  const linkedItems = { state: 'complete', items: [{ title: 'Result', url }], nextUrl: url + '?p=1' };
  const frame = { ...sample(), text: '', controls: [], pageUrl: url, linkedItems };
  assert.deepEqual(validateTextResult(frame), frame);
  for (const changes of [{ state: 'unavailable' }, { items: [{ title: 'Result', url: url + '?token=private' }] },
    { items: [{ title: 'Result', url, hiddenText: 'private' }] }, { nextUrl: 'file:///secret' }]) {
    assert.throws(() => validateTextResult({ ...frame, linkedItems: { ...linkedItems, ...changes } }),
      /VISUAL_RESULT_INVALID/u);
  }
});

test('the text transport rejects the retired site-specific slide reader', () => {
  assert.equal(validVisualArguments('read-text', { readGoogleSlideMap: true, offset: 0 }), false);
  assert.throws(() => validateTextResult({ ...sample(), googleSlideMap: null }), /VISUAL_RESULT_INVALID/u);
});

test('ordered items accept a closed signed route and return only bounded IDs', () => {
  const origin = 'https://library.example';
  const policy = { root: [{ id: 'sections' }], item: { tag: 'section', role: 'tab' }, idPrefix: 'section-' };
  const route = { origin, prefix: '/library/d/', suffix: '/view', selector: tabSelector, orderedItems: policy };
  assert.deepEqual(normalizeVisualReferenceRoutes([route], [origin], 'text'), [route]);
  const dotted = { ...route, orderedItems: { ...policy, idPrefix: 'chapter-container-t.' } };
  assert.deepEqual(normalizeVisualReferenceRoutes([dotted], [origin], 'text'), [dotted]);
  const tree = { ...dotted, orderedItems: { ...dotted.orderedItems,
    selectionPath: [{ className: 'label' }, { role: 'treeitem' }], requireExpanded: { className: 'expand' } } };
  assert.deepEqual(normalizeVisualReferenceRoutes([tree], [origin], 'text'), [tree]);
  assert.throws(() => normalizeVisualReferenceRoutes([{ ...tree, orderedItems: { ...tree.orderedItems, selectedClass: 'selected' } }],
    [origin], 'text'), /VISUAL_REFERENCE_POLICY_INVALID/u);
  for (const change of [{ selector: 'none' }, { selector: 'tab' }, { origin: 'https://foreign.example' }, { orderedItems: undefined },
    { selector: { ...tabSelector, name: 'access_token' } }, { selector: { ...tabSelector, prefix: 'unsafe=' } },
    { discussionParameter: 'resource-key' }, { discussionParameter: 'session' },
    ...[{ root: [{ id: 'sections] *' }] }, { item: { selector: 'section' } }, { item: { role: 'tab, input' } },
      { idPath: [{ attribute: 'value' }] }, { idPath: Array(5).fill({ tag: 'g' }) },
      { indexSeparator: '-' }, { selectedClass: 'selected current' }, { root: [{ id: 'sections.tab' }] },
      { idPrefix: 'chapter-".]' }, { idPrefix: 'x'.repeat(48) + '.' }, { selectionPath: [{ selector: '.target' }] },
      { selectionPath: Array(5).fill({ tag: 'div' }) }, { requireExpanded: { attribute: 'aria-expanded' } }]
      .map(change => ({ orderedItems: { ...policy, ...change } }))]) {
    assert.throws(() => normalizeVisualReferenceRoutes([{ ...route, ...change }], [origin], 'text'), /VISUAL_REFERENCE_POLICY_INVALID/u);
  }
  const numbered = { ...policy, number: { className: 'position' }, orderByNumber: true };
  const selectionMarkerPath = [{ tag: 'rect', className: 'chosen' }];
  const marked = { ...numbered, selectionMarkerPath };
  for (const orderedItems of [numbered, { ...numbered, indexSeparator: '-' }, marked,
    { ...marked, selectedClass: 'selected' }]) {
    assert.deepEqual(normalizeVisualReferenceRoutes([{ ...route, orderedItems }], [origin], 'text')[0].orderedItems, orderedItems);
  }
  for (const invalid of [{ ...numbered, orderByNumber: false }, { ...policy, orderByNumber: true },
    { ...tree.orderedItems, selectionMarkerPath }, { ...policy, selectionMarkerPath: [{ selector: '.chosen' }] }]) {
    assert.throws(() => normalizeVisualReferenceRoutes([{ ...route, orderedItems: invalid }], [origin], 'text'), /VISUAL_REFERENCE_POLICY_INVALID/u);
  }
  const args = { readOrderedItems: true, offset: 120 };
  assert.equal(validVisualArguments('read-text', args), true);
  for (const change of [{ offset: 1.5 }, { offset: 1200 }, { offset: -1 }, { readOrderedItems: false },
    { orderedItemsPolicy: policy }, { controlMatch: { role: 'button', id: 'outside' } }, { includeControls: false }]) {
    assert.equal(validVisualArguments('read-text', { ...args, ...change }), false);
  }
  const orderedItems = { offset: 0, total: 2, ids: ['overview', 'history'], selectedId: 'history', orderSha256: 'a'.repeat(64) };
  const documentReference = origin + '/library/d/document_1234/view?tab=t.history';
  const frame = { ...sample(), title: '', text: '', controls: [], nextControlsOffset: null, documentReference, orderedItems };
  assert.equal(validateTextResult(frame), frame);
  assert.equal(validateTextResult(frame, [route]), frame);
  assert.throws(() => validateTextResult(frame, [{ ...route, selector: { ...tabSelector, name: 'section' } }]), /VISUAL_RESULT_INVALID/u);
  const otherProvider = { ...route, selector: { ...tabSelector, name: 'section', prefix: 'section.' } };
  const otherReference = projectVisualDocumentReference(origin + '/library/d/document_1234/view?section=section.history&tracker=private', [otherProvider]);
  assert.equal(otherReference.selectedId, 'history');
  assert.equal(validateTextResult({ ...frame, documentReference: otherReference.reference }, [otherProvider]).documentReference,
    origin + '/library/d/document_1234/view?section=section.history');
  assert.equal(validateTextResult({ ...frame, orderedItems: null, scanLimited: true }).orderedItems, null);
  for (const change of [{ documentReference: documentReference.replace('.history', '.overview') },
    { documentReference: documentReference + '&unrelated=secret' }, { nextOffset: 2 }, { pageUrl: documentReference },
    { controls: sample().controls }, { text: 'form value' }, { linkedItems: { state: 'complete', items: [] } },
    { orderedItems: { ...orderedItems, ids: ['history', 'history'] } }, { orderedItems: { ...orderedItems, ids: ['overview', 'changes'] } },
    { orderedItems: { ...orderedItems, total: 1201 } },
    { orderedItems: { ...orderedItems, rawElement: 'private' } }]) {
    assert.throws(() => validateTextResult({ ...frame, ...change }), /VISUAL_RESULT_INVALID/u);
  }
});

test('text projection rejects extra data, excessive content and invalid coordinates', () => {
  assert.equal(validateTextResult(sample()).kind, TEXT_KIND);
  for (const change of [{ html: '<div>' }, { text: 'a'.repeat(6001) }, { controls: [{ ...sample().controls[0], x: 1440 }] }, { controls: [{ ...sample().controls[0], value: 'SECRET' }] }, { scanLimited: 'false' }, { nextOffset: -1 }, { sessionId: 'invalid' }]) assert.throws(() => validateTextResult({ ...sample(), ...change }), /VISUAL_RESULT_INVALID/);
});
test('structural matching accepts only explicit role and exact DOM tokens from the signed caller', () => {
  const controlMatch = { role: 'menuitem', descendantClass: 'stable-icon-2' };
  assert.equal(validVisualArguments('read-text', { controlMatch }), true);
  assert.equal(validVisualArguments('read-text', { controlMatch, expectedPageUrl: 'https://example.test/items' }), true);
  for (const match of [{ role: 'menuitem' }, { ...controlMatch, id: 'target"],[value="secret' },
    { ...controlMatch, role: 'textbox' }, { ...controlMatch, selector: ':has(input)' }, { ...controlMatch, className: 'one two' }]) {
    assert.equal(validVisualArguments('read-text', { controlMatch: match }), false);
  }
  assert.equal(validVisualArguments('read-text', { controlMatch, controlQuery: 'Text' }), false);
  assert.equal(validVisualArguments('click', { controlMatch, frameId: sample().frameId, x: 10, y: 10 }), false);
  assert.throws(() => validateTextResult({ ...sample(), privateControlMatch: 'renderer-handle' }), /VISUAL_RESULT_INVALID/u);
});
test('only a signed route can supply list field projections and scoped controls', () => {
  const origin = 'https://files.test';
  const listFields = { rootPath: [{ role: 'complementary', className: 'records' }, { role: 'list' }],
    itemPath: [{ className: 'record-group' }, { role: 'listitem' }], labelField: { className: 'record-title' }, details: { className: 'detail' },
    selectedClass: 'selected' };
  const route = { origin, prefix: '/files/', suffix: '/view', selector: 'none', listFields };
  assert.deepEqual(normalizeVisualReferenceRoutes([route], [origin], 'text'), [route]);
  for (const change of [{ origin: 'https://other.example' }, { listFields: false },
    { listFields: { ...listFields, labelField: { selector: 'form textarea' } } },
    { listFields: { ...listFields, currentLabels: [] } }]) {
    const changed = { ...route, ...change };
    assert.throws(() => normalizeVisualReferenceRoutes([changed], [origin], 'text'), /VISUAL_REFERENCE_POLICY_INVALID/u);
  }
  const args = { controlView: 'list-items', includeControls: true, controlOffset: 5 };
  assert.equal(validVisualArguments('read-text', args), true);
  for (const field of [{ includeControls: false }, { embeddedControlPath: '/pane' },
    { expectedPageUrl: origin + '/public' }]) assert.equal(validVisualArguments('read-text', { ...args, ...field }), false);

  const card = { role: 'listitem', label: 'Previous version', itemText: 'Reviewer',
    itemTop: 16, x: 1200, y: 70, selected: true };
  const result = { ...sample(), title: '', text: '', controls: [card], nextControlsOffset: null,
    documentReference: origin + '/files/synthetic_item_01/view',
    listFields: true, listViewport: { top: 0, remaining: 0, height: 100 } };
  assert.deepEqual(validateTextResult(result), result);
  for (const change of [{ listFields: undefined }, { documentReference: undefined }, { title: 'Unrelated page title' },
    { documentReference: 'http://files.test/files/synthetic_item_01/view' },
    { controls: [{ ...card, current: false }] }, { controls: [{ ...card, itemTop: undefined }] },
    { controls: [{ ...card, value: 'editable draft' }] }, { pageUrl: result.documentReference }]) {
    assert.throws(() => validateTextResult({ ...result, ...change }), /VISUAL_RESULT_INVALID/u);
  }
  const { listFields: hasListFields, ...ordinaryList } = result;
  assert.equal(hasListFields, true);
  assert.throws(() => validateTextResult(ordinaryList), /VISUAL_RESULT_INVALID/u);
  const controlMatch = { role: 'button', labels: ['More actions'], withinSelectedItem: result.frameId };
  assert.equal(validVisualArguments('read-text', { controlMatch }), true);
  assert.equal(validVisualArguments('read-text', { controlMatch: { ...controlMatch, withinSelectedItem: 'unbound' } }), false);
  assert.equal(validVisualArguments('read-text', { controlMatch: { ...controlMatch,
    requiredSelection: { role: 'row', attribute: 'data-id', value: 'sample' } } }), false);
  assert.equal(validVisualArguments('click', { frameId: result.frameId, x: card.x, y: card.y, selectedCardMenu: true }), false);
});

test('direct child buttons require a signed origin, path and literal label list', () => {
  const origin = 'https://editor.test', child = 'https://picker.test';
  const button = { id: 'apply', origin: child, pathPrefix: '/chooser/', labels: ['Apply'] };
  const route = { origin, prefix: '/docs/', suffix: '/edit', selector: 'none', embeddedButtons: [button] };
  const normalize = value => normalizeVisualReferenceRoutes([value], [origin, child], 'text');
  assert.deepEqual(normalize(route), [route]);
  for (const change of [{ origin: 'https://foreign.test' }, { pathPrefix: '/chooser' }, { labels: [''] }, { selector: 'button' }]) {
    assert.throws(() => normalize({ ...route, embeddedButtons: [{ ...button, ...change }] }),
      /VISUAL_REFERENCE_POLICY_INVALID/u);
  }
  assert.throws(() => normalize({ ...route, embeddedButtons: [button, button] }), /VISUAL_REFERENCE_POLICY_INVALID/u);
  const args = { frameId: sample().frameId, buttonId: 'apply' };
  assert.equal(validVisualArguments('click-embedded-button', args), true);
  for (const extra of [{ buttonId: '../apply' }, { x: 10 }, { labels: ['Other'] }]) {
    assert.equal(validVisualArguments('click-embedded-button', { ...args, ...extra }), false);
  }
});

test('a Drive revision download flags only one reviewed file input', () => {
  const args = { frameId: sample().frameId, x: 10, y: 20, preparedAttachment: true };
  assert.equal(validVisualArguments('download-attachment', args), true);
  assert.equal(validVisualArguments('download-attachment', { ...args, preparedAttachment: false }), false);
  assert.equal(validVisualArguments('download-attachment', { ...args, inlineMimeType: 'text/csv' }), false);
  assert.equal(validVisualArguments('download-attachment', { ...args, frameId: '' }), false);
  assert.equal(validVisualArguments('click', args), false);
});
test('semantic controls retain closed state metadata and never accept field values or legacy capability widening', () => {
  const control = { role: 'checkbox', label: 'Calendar', checked: true, x: 20, y: 30 };
  const value = { ...sample(), nextControlsOffset: null, controls: [control,
    { role: 'option', label: 'Work', selected: false, x: 20, y: 60 }] };
  assert.equal(validateTextResult(value), value);
  for (const change of [{ nextControlsOffset: -1 }, { nextControlsOffset: 1201 },
    { controls: [{ ...control, value: 'PRIVATE_VALUE' }] }, { controls: [{ ...control, checked: 'true' }] },
    { controls: [{ ...control, role: 'textbox' }] }]) assert.throws(() => validateTextResult({ ...value, ...change }));
  assert.throws(() => validateTextResult({ ...sample(), controls: [control] }), /VISUAL_RESULT_INVALID/);
});

test('discovery of unlabelled textboxes is an explicit ordinary control read', () => {
  const args = { includeUnlabelledTextboxes: true };
  assert.equal(validVisualArguments('read-text', args), true);
  assert.equal(validVisualArguments('read-text', { ...args, controlOffset: 40 }), true);
  for (const extra of [{ includeUnlabelledTextboxes: false }, { includeControls: false }, { controlView: 'rows' },
    { controlMatch: { role: 'button', id: 'check' } }, { embeddedControlPath: '/frame' }, { readLinkedItems: true }]) {
    assert.equal(validVisualArguments('read-text', { ...args, ...extra }), false);
  }
  assert.equal(validVisualArguments('click', { ...args, frameId: sample().frameId, x: 10, y: 20 }), false);
});

test('native option observations retain exact labels, state and indices within the existing byte envelope', () => {
  const options = [
    { index: 0, label: 'Два одинаковых пункта 🌎', selected: false, disabled: true },
    { index: 2, label: 'Два одинаковых пункта 🌎', selected: true, disabled: false },
  ];
  const select = { role: 'select', label: 'Раздел', x: 10, y: 20, options };
  assert.deepEqual(validateTextResult({ ...sample(), controls: [select] }).controls[0].options, options);
  for (const control of [
    { ...select, role: 'textbox' },
    { ...select, options: [] },
    { ...select, options: [...options].reverse() },
    { ...select, options: [options[0], options[0]] },
    { ...select, options: [{ ...options[0], value: 'PRIVATE' }] },
    { ...select, options: [{ ...options[0], index: -1 }] },
    { ...select, options: [{ ...options[0], selected: 'yes' }] },
    { ...select, options: [{ ...options[0], label: 'x'.repeat(241) }] },
    { ...select, options: Array.from({ length: 600 }, (_, index) => ({ ...options[0], index, label: 'ы'.repeat(120) })) },
  ]) assert.throws(() => validateTextResult({ ...sample(), controls: [control] }), /VISUAL_RESULT_INVALID/u);
});

test('signed rows preserve duplicate labels and accept only rendered row metadata', () => {
  const row = { role: 'row', label: 'Два одинаковых имени', x: 10, y: 20, rowIndex: 1, selected: false };
  const second = { ...row, y: 50, rowIndex: 2, selected: true };
  const result = { ...sample(), nextControlsOffset: null, controls: [row, second] };
  assert.equal(validateTextResult(result), result);
  const rowViewport = { top: 36, remaining: 48, height: 100, rowCount: 6, busy: true };
  assert.deepEqual(validateTextResult({ ...result, rowViewport }).rowViewport, rowViewport);
  for (const change of [{ top: -1 }, { remaining: 0.1 }, { rowCount: -1 }, { height: 0 },
    { height: result.height + 1 }, { busy: false }, { id: 'UNRENDERED_SCROLLPORT_ID' }]) {
    assert.throws(() => validateTextResult({ ...result, rowViewport: { ...rowViewport, ...change } }), /VISUAL_RESULT_INVALID/u);
  }
  for (const control of [{ ...row, rowIndex: 0 }, { ...row, selected: 'true' }, { ...row, role: 'button' },
    { ...row, id: 'UNRENDERED_FILE_ID' }, { ...row, url: 'https://files.test/private' }]) {
    assert.throws(() => validateTextResult({ ...result, controls: [control] }), /VISUAL_RESULT_INVALID/u);
  }
  assert.throws(() => validateTextResult({ ...sample(), controls: [row] }), /VISUAL_RESULT_INVALID/u);
  assert.throws(() => validateTextResult({ ...result, title: '', scanLimited: true, credentialContentOmitted: true }),
    /VISUAL_RESULT_INVALID/u);
});

test('signed row details keep a bounded set of visible column labels and values', () => {
  const cells = [{ column: 3, label: 'Owner', value: 'Shared account' }, { column: 5, label: 'Size', value: '12 KB' }];
  const row = { role: 'row', label: 'File', x: 10, y: 20, rowIndex: 2, cells };
  const result = { ...sample(), text: '', controls: [row], nextControlsOffset: null, rowDetails: true };
  assert.equal(validVisualArguments('read-text', { controlView: 'row-details' }), true);
  assert.equal(validVisualArguments('read-text', { controlView: 'row-details', includeControls: false }), false);
  assert.deepEqual(validateTextResult(result).controls[0].cells, cells);
  for (const control of [{ ...row, role: 'button' }, { ...row, cells: [...cells].reverse() },
    { ...row, cells: [cells[0], cells[0]] }, { ...row, cells: [{ ...cells[0], value: 'x'.repeat(121) }] },
    { ...row, cells: [{ ...cells[0], id: 'UNRENDERED_FILE_ID' }] }]) {
    assert.throws(() => validateTextResult({ ...result, controls: [control] }), /VISUAL_RESULT_INVALID/u);
  }
  const { rowDetails, ...ordinary } = result;
  assert.equal(rowDetails, true);
  assert.throws(() => validateTextResult(ordinary), /VISUAL_RESULT_INVALID/u);
});

test('signed list cards preserve bounded text without accepting ordinary controls or protected content', () => {
  const card = { role: 'listitem', label: 'Discussion status: Open', x: 10, y: 20, itemTop: 14,
    itemText: 'Opening message\nOne visible reply' };
  const frame = { ...sample(), text: '', nextControlsOffset: null,
    listViewport: { top: 0, remaining: 125, height: 300 }, controls: [card] };
  assert.equal(validateTextResult(frame), frame);
  for (const change of [{ controls: [{ ...card, itemText: 'y'.repeat(1601) }] },
    { controls: [{ ...card, itemTextLimited: false }] }, { controls: [{ ...card, role: 'button' }] },
    { controls: [{ ...card, composer: 'hidden-draft' }] }, { credentialContentOmitted: true },
    { listViewport: { ...frame.listViewport, rowCount: 20 } }, { text: 'outside the list' }]) {
    assert.throws(() => validateTextResult({ ...frame, ...change }), /VISUAL_RESULT_INVALID/u);
  }
});

test('embedded text stays read-only and control input requires its own signed route grant', () => {
  const frame = { ...sample(), controls: [], nextControlsOffset: null, embeddedTextPath: '/embedded/details',
    documentReference: 'https://files.test/files/public_item_01/view' };
  assert.equal(validateTextResult(frame), frame);
  for (const change of [{ documentReference: undefined }, { controls: sample().controls },
    { embeddedTextPath: 'https://files.test/embedded/details' }, { credentialContentOmitted: true }]) {
    assert.throws(() => validateTextResult({ ...frame, ...change }), /VISUAL_RESULT_INVALID/u);
  }
  const origin = 'https://files.test';
  const route = { origin, prefix: '/files/', suffix: '/view', selector: 'none', controlPanelPaths: ['/picker'] };
  const normalize = value => normalizeVisualReferenceRoutes([value], [origin], 'text');
  assert.deepEqual(normalize({ ...route, inputPanelPaths: ['/picker'] })[0].inputPanelPaths, ['/picker']);
  assert.throws(() => normalize({ ...route, inputPanelPaths: ['/another-panel'] }), /VISUAL_REFERENCE_POLICY_INVALID/u);
});

test('a provider-specific picker command cannot bypass the signed item recipe', () => {
  const args = { embeddedControlPath: '/picker/minpick/main', includeControls: true };
  for (const action of ['select', 'move']) {
    assert.equal(validVisualArguments('read-text', { ...args,
      driveFolderChoice: { folderId: 'synthetic_folder_1234', action } }), false);
  }
});

test('embedded item actions accept only one signed input-panel recipe and opaque item ID', () => {
  const origin = 'https://files.test', panel = '/dialog/picker';
  const recipe = { path: panel, root: { tag: 'table', role: 'grid' }, item: { tag: 'tr' }, itemKey: 'data-item-key',
    activation: [{ tag: 'td' }, { tag: 'th' }], activationKey: 'name', confirmLabels: ['Apply'] };
  const route = { origin, prefix: '/sources/', suffix: '/view', selector: 'none', controlPanelPaths: [panel], inputPanelPaths: [panel] };
  const normalize = value => normalizeVisualReferenceRoutes([{ ...route, ...value }], [origin], 'text');
  assert.deepEqual(normalize({ embeddedItemActions: [recipe] })[0].embeddedItemActions, [recipe]);
  assert.throws(() => normalize({ embeddedItemActions: [recipe, recipe] }), /VISUAL_REFERENCE_POLICY_INVALID/u);
  assert.throws(() => normalize({ inputPanelPaths: undefined, embeddedItemActions: [recipe] }), /VISUAL_REFERENCE_POLICY_INVALID/u);
  for (const change of [{ path: '/another' }, { root: { className: 'one > two' } }, { itemKey: 'value' }, { activationKey: 'href' }]) {
    assert.throws(() => normalize({ embeddedItemActions: [{ ...recipe, ...change }] }), /VISUAL_REFERENCE_POLICY_INVALID/u);
  }
  const embeddedItemAction = { itemId: 'target-item', action: 'confirm' };
  const args = { embeddedControlPath: panel, includeControls: true, embeddedItemAction };
  assert.equal(validVisualArguments('read-text', args), true);
  for (const change of [{ includeControls: false }, { embeddedItemPolicy: recipe }, { controlQuery: 'Apply' },
    { embeddedItemAction: { ...embeddedItemAction, itemId: 'target/item' } },
    { embeddedItemAction: { ...embeddedItemAction, action: 'open' } }]) {
    assert.equal(validVisualArguments('read-text', { ...args, ...change }), false);
  }
});

test('exact page route accepts a provider parameter and static fragment under private URL policy', () => {
  const read = expectedPageUrl => validVisualArguments('read-text', { expectedPageUrl });
  const base = 'https://example.test/app';
  for (const route of [base, base + '#section/item', base + '?filter_id=blue+sky#section/item'])
    assert.equal(read(route), true, route);
  for (const relative of ['?', '#', '?filter=&second=2', '?filter=one&filter=two', '?auth=raw', '?signature=raw',
    '?filter=%0Aname', '?0filter=1', '#section?token=raw', '#section%2Fitem', '#section=raw'])
    assert.equal(read(base + relative), false, relative);
});

test('a selected control requires an exact page and bounded public markers', () => {
  const expectedPageUrl = 'https://example.test/items';
  const requiredSelection = { role: 'row', attribute: 'data-record-key', value: 'sample-1' };
  const controlMatch = { role: 'button', labels: ['Archiver', 'Archive'], requiredSelection };
  const args = { expectedPageUrl, controlMatch };
  assert.equal(validVisualArguments('read-text', args), true);
  assert.equal(validVisualArguments('read-text', { controlMatch }), false);
  assert.equal(validVisualArguments('read-text', { ...args, controlQuery: 'Archive' }), false);
  assert.equal(validVisualArguments('read-text', { ...args, controlMatch: { role: 'button', id: 'archive', requiredSelection } }), true);
  assert.equal(validVisualArguments('read-text', { ...args, controlMatch: { ...controlMatch, labels: [' '] } }), false);
  for (const change of [{ role: 'textbox' }, { attribute: 'value' }, { value: 'another/item' }, { selector: 'tr' }]) {
    assert.equal(validVisualArguments('read-text', { ...args, controlMatch: {
      ...controlMatch, requiredSelection: { ...requiredSelection, ...change },
    } }), false);
  }
});

test('native exact page controls and field checks refuse stale routes and protected forms', {
  skip: process.env.TRELIO_TEXT_NATIVE_TEST !== '1', timeout: 155_000,
}, async t => {
  const { ExtensionVisualBrowser } = await import('../host-runtime/scripts/trelio-visual-extension-browser.mjs');
  const { loadVisualDependencies } = await import('../host-runtime/scripts/trelio-visual-bootstrap.mjs');
  const { createVisualOriginPolicy } = await import('../host-runtime/scripts/trelio-visual-browser.mjs');
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'exact-page-')));
  const keyFile = path.join(directory, 'leaf.key'), certFile = path.join(directory, 'leaf.pem');
  let browser, server, switchRoute = false;
  const { promise: changed, resolve: reportChanged } = Promise.withResolvers();
  t.after(async () => {
    await browser?.close().catch(() => browser.abort());
    if (server?.listening) {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    }
    await fs.rm(directory, { recursive: true, force: true });
  });
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
    '-subj', '/CN=127.0.0.1', '-keyout', keyFile, '-out', certFile], { stdio: 'ignore', windowsHide: true, timeout: 30_000 });
  const [key, cert] = await Promise.all([fs.readFile(keyFile), fs.readFile(certFile)]);
  const testTlsSpki = createHash('sha256').update(new X509Certificate(cert).publicKey.export({ type: 'spki', format: 'der' })).digest('base64');
  server = https.createServer({ key, cert }, (request, response) => {
    if (request.url === '/switch') { response.end(switchRoute ? 'yes' : 'no'); return; }
    if (request.url === '/changed') { reportChanged(); response.end('ok'); return; }
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (request.url === '/password' || request.url === '/otp') {
      const credential = request.url === '/otp' ? 'autocomplete="one-time-code"' : 'type="password"';
      response.end(`<!doctype html><label>Record title<input value="PRIVATE_RECORD_VALUE"></label>
        <input ${credential} value="PRIVATE_CREDENTIAL_VALUE">`);
      return;
    }
    if (request.url === '/document/d/fixture_comments_01/edit') {
      response.end(`<!doctype html><title>Comments</title>
        <button role="menuitem" id="copy-discussion" onclick="copy(this)">Link to this comment</button>
        <button role="menuitem" id="other-discussion" onclick="copy(this, '/document/d/fixture_comments_02/edit')">Foreign comment link</button>
        <button role="menuitem" id="ambiguous-discussion" onclick="copy(this, location.pathname, '&thread=SECOND')">Ambiguous comment link</button>
        <output></output>
        <script>function copy(button, path = location.pathname, extra = '') {
          document.querySelector('output').textContent = button.id;
          navigator.clipboard.writeText(location.origin + path + '?thread=Root_123-45&resourcekey=PRIVATE_KEY' + extra + '#private');
        }</script>`);
      return;
    }
    if (request.url === '/selection') {
      response.end(`<!doctype html><title>Selections</title>
        <div role="grid">
          <div role="row" id="first" data-record-key="sample-1" aria-selected="true">Same title</div>
          <div role="row" id="second" data-record-key="sample-2" aria-selected="false">Same title</div>
        </div>
        <button onclick="selectRows(false,true)">Other row</button>
        <button onclick="selectRows(true,true)">Both rows</button>
        <button onclick="selectRows(true,false)">First row</button>
        <button aria-label="Archiver" onclick="show('Archived first')">Archive</button>
        <button aria-label="Archiver tout" onclick="show('Wrong action')">Archive all</button>
        <button aria-label="Archiver après survol" onmouseenter="selectRows(false,true);show('Hover changed selection')"
          onclick="show('Unexpected click')">Archive on hover test</button>
        <p id="evidence"></p>
        <script>
          function selectRows(first, second) {
            document.getElementById('first').setAttribute('aria-selected', String(first));
            document.getElementById('second').setAttribute('aria-selected', String(second));
          }
          function show(message) { document.getElementById('evidence').textContent = message; }
        </script>`);
      return;
    }
    response.end(`<!doctype html><title>Results</title><button onclick="this.textContent='Unexpected click'">Resolve result</button>
      <label>Record title<input value="PRIVATE_RECORD_VALUE"></label>
      <button onclick="this.textContent='Record saved'">Save record</button>
      <table role="grid" aria-rowcount="1"><tr aria-rowindex="1"><td>Result one</td></tr></table>
      <script>history.replaceState(null, '', '/results?q=caller%20secret-fixture');
      const handle = setInterval(async () => {
        if (await (await fetch('/switch')).text() !== 'yes') return;
        clearInterval(handle);
        history.replaceState(null, '', '/results?q=different');
        await fetch('/changed');
      }, 100);</script>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `https://127.0.0.1:${server.address().port}`;
  const firstUrl = origin + '/results?q=caller+secret-fixture';
  browser = new ExtensionVisualBrowser({ dependencies: await loadVisualDependencies({ install: false }),
    store: { directory, async prepare() {}, async read() {}, async write() {}, close() {} },
    origins: [origin], policy: createVisualOriginPolicy({ origins: [origin], allowLoopback: true }),
    observationMode: 'text', semanticControls: true, fieldCheckPolicy: { origins: [origin], labels: ['Record title'] },
    referenceRoutes: [
      { origin, prefix: '/document/d/', suffix: '/edit', selector: 'none', discussionParameter: 'thread' },
    ], captureCopyLink: true,
    // Include the native pacing slots for credential forms, exact row
    // actions and all three signed copy attempts.
    testTlsSpki, presentation: 'hidden', lease: { deadlineAt: Date.now() + 140_000 } });
  const opened = await browser.call('navigate', { url: firstUrl });
  assert.equal(opened.state, 'ready', JSON.stringify({ reason: opened.reason, diagnostic: opened.diagnostic }));
  assert.equal((await browser.call('read-text', { expectedPageUrl: firstUrl.replace('q=', 'token=') })).reason, 'invalid_input');
  const rows = await browser.call('read-text', { expectedPageUrl: firstUrl, controlView: 'rows' });
  assert.equal(rows.state, 'ready', rows.reason);
  assert.equal(rows.pageVerified, true);
  assert.equal(rows.controls.find(row => row.rowIndex === 1).label, 'Result one');
  assert.doesNotMatch(JSON.stringify(rows), /secret-fixture/u);
  const checks = [{ id: 'title', label: 'Record title', match: 'equals', values: ['PRIVATE_RECORD_VALUE'] }];
  const readArgs = { expectedPageUrl: firstUrl, checks, controlQuery: 'Save record' };
  assert.equal((await browser.call('read-text', { ...readArgs, expectedPageUrl: 'https://other.example/results' })).reason, 'invalid_input');
  assert.equal((await browser.call('read-text', { ...readArgs, checks: [{ ...checks[0], label: 'Password' }] })).reason, 'invalid_input');
  const reviewed = await browser.call('read-text', readArgs);
  assert.equal(reviewed.state, 'ready', reviewed.reason);
  assert.equal(reviewed.pageVerified, true);
  assert.deepEqual(reviewed.fieldChecks, [{ id: 'title', state: 'matches' }]);
  assert.doesNotMatch(JSON.stringify(reviewed), /PRIVATE_RECORD_VALUE|secret-fixture/u);
  const save = reviewed.controls.find(item => item.label === 'Save record');
  const saved = await browser.call('click', { frameId: reviewed.frameId, x: save.x, y: save.y });
  assert.equal(saved.state, 'ready', saved.reason);
  assert.match(saved.text, /Record saved/u);

  const buttons = await browser.call('read-text', { ...readArgs, controlQuery: 'Resolve result' });
  assert.equal(buttons.pageVerified, true);
  const { x, y } = buttons.controls.find(item => item.label === 'Resolve result');
  switchRoute = true;
  const deadline = AbortSignal.timeout(30_000);
  await Promise.race([changed, new Promise((_, reject) => deadline.addEventListener('abort', () => reject(new Error('Fixture route did not change')), { once: true }))]);
  // No read or browser navigation has replaced the old observation. The
  // native input guard must detect the changed query before the click.
  assert.equal((await browser.call('click', { frameId: buttons.frameId, x, y })).reason, 'stale_frame');
  const after = await browser.call('read-text', { expectedPageUrl: origin + '/results?q=different' });
  assert.equal(after.pageVerified, true);
  assert.doesNotMatch(after.text, /Unexpected click/u);

  for (const pathname of ['/password', '/otp']) {
    const expectedPageUrl = origin + pathname;
    assert.equal((await browser.call('navigate', { url: expectedPageUrl })).state, 'ready');
    const blocked = await browser.call('read-text', { ...readArgs, expectedPageUrl });
    assert.equal(blocked.reason, 'manual_control_active');
    assert.equal(blocked.authenticationDiagnostic, 'credential_form_visible');
    assert.equal(blocked.pageVerified, undefined);
    assert.equal(blocked.fieldChecks, undefined);
    assert.equal(blocked.frameId, undefined);
    assert.doesNotMatch(JSON.stringify(blocked), /PRIVATE_(?:CREDENTIAL|RECORD)_VALUE/u);
  }

  const selectionUrl = origin + '/selection';
  assert.equal((await browser.call('navigate', { url: selectionUrl })).state, 'ready');
  const observeArchive = async (labels = ['archiver', 'Archive']) => {
    const observed = await browser.call('read-text', { expectedPageUrl: selectionUrl, controlMatch: {
      role: 'button', labels, requiredSelection: { role: 'row', attribute: 'data-record-key', value: 'sample-1' },
    } });
    assert.equal(observed.state, 'ready', observed.reason);
    assert.equal(observed.pageVerified, true);
    assert.doesNotMatch(JSON.stringify(observed), /sample-[12]|data-record-key|Same title/u);
    return observed;
  };
  const clickControl = async (observed, label) => {
    const item = observed.controls.find(control => control.label === label);
    assert.ok(item, label);
    return browser.call('click', { frameId: observed.frameId, x: item.x, y: item.y });
  };
  const chooseRow = async label => {
    const current = await browser.call('read-text', { expectedPageUrl: selectionUrl });
    assert.equal((await clickControl(current, label)).state, 'ready');
  };
  const archive = await observeArchive();
  assert.deepEqual(archive.controls.map(control => control.label), ['Archiver']);
  const archived = await clickControl(archive, 'Archiver');
  assert.equal(archived.state, 'ready', archived.reason);
  assert.match(archived.text, /Archived first/u);
  await chooseRow('Other row');
  assert.deepEqual((await observeArchive()).controls, []);
  await chooseRow('Both rows');
  assert.deepEqual((await observeArchive()).controls, []);
  await chooseRow('First row');
  const hover = await observeArchive(['Archiver après survol']);
  assert.equal((await clickControl(hover, 'Archiver après survol')).reason, 'stale_frame');
  const observedHover = await browser.call('read-text', { expectedPageUrl: selectionUrl });
  assert.match(observedHover.text, /Hover changed selection/u);
  assert.doesNotMatch(observedHover.text, /Unexpected click/u);

  const commentFile = origin + '/document/d/fixture_comments_01/edit';
  assert.equal((await browser.call('navigate', { url: commentFile })).state, 'ready');
  const capture = async (id, discussionLink = true) => {
    const observed = await browser.call('read-text', id
      ? { controlMatch: { role: 'menuitem', id } } : { controlQuery: 'Link to this comment' });
    assert.equal(observed.state, 'ready', observed.reason);
    assert.equal(observed.controls.length, 1);
    const [{ x, y }] = observed.controls;
    return browser.call('capture-copy-link', { frameId: observed.frameId, x, y, ...(discussionLink && { discussionLink }) });
  };
  assert.equal((await capture(undefined)).reason, 'stale_frame', 'an unmarked menu item cannot copy a discussion ID');
  const discussion = await capture('copy-discussion');
  assert.equal(discussion.state, 'ready', discussion.reason);
  assert.equal(discussion.discussionId, 'Root_123-45');
  assert.equal(discussion.url, commentFile);
  assert.doesNotMatch(JSON.stringify(discussion), /PRIVATE_KEY|#private|thread=/u);
  assert.equal((await capture('other-discussion')).reason, 'navigation_blocked');
  assert.equal((await capture('ambiguous-discussion')).reason, 'navigation_blocked');
});

test('native signed card and child controls keep other field values private', {
  skip: process.env.TRELIO_TEXT_NATIVE_TEST !== '1', timeout: 90_000,
}, async t => {
  const { ExtensionVisualBrowser } = await import('../host-runtime/scripts/trelio-visual-extension-browser.mjs');
  const { loadVisualDependencies } = await import('../host-runtime/scripts/trelio-visual-bootstrap.mjs');
  const { createVisualOriginPolicy } = await import('../host-runtime/scripts/trelio-visual-browser.mjs');
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'record-cards-')));
  const keyFile = path.join(directory, 'leaf.key'), certFile = path.join(directory, 'leaf.pem');
  let browser, server;
  t.after(async () => {
    await browser?.close().catch(() => browser.abort());
    if (server?.listening) {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    }
    await fs.rm(directory, { recursive: true, force: true });
  });
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
    '-subj', '/CN=127.0.0.1', '-keyout', keyFile, '-out', certFile], { stdio: 'ignore', windowsHide: true, timeout: 30_000 });
  const [key, cert] = await Promise.all([fs.readFile(keyFile), fs.readFile(certFile)]);
  const testTlsSpki = createHash('sha256').update(new X509Certificate(cert).publicKey.export({ type: 'spki', format: 'der' })).digest('base64');
  server = https.createServer({ key, cert }, (request, response) => {
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (request.url === '/chooser/embedded') {
      response.end(`<!doctype html><button onclick="if (event.isTrusted) parent.document.querySelector('#choice').textContent = 'Chooser accepted'">Accept chooser</button>`);
      return;
    }
    response.end(`<!doctype html><title>History</title>
        <style>.card { position: relative; width: 400px; padding: 14px 28px }
          .card button { position: absolute; right: 16px; top: 16px }
          .card textarea { margin-left: 12px }</style>
        <aside role="complementary" class="history"><div role="list">
          <div class="group"><div role="listitem" class="card">
            <div class="caption"><textarea>Latest report</textarea></div>
            <div class="details">Current<br>Reviewer A</div>
            <button aria-label="Options" onclick="document.querySelector('output').textContent = 'Wrong item'">Menu</button>
          </div></div>
          <div class="group"><div role="listitem" class="card selected">
            <div class="caption"><textarea>Reviewed report</textarea></div>
            <div class="details">Reviewer B</div>
            <input value="PRIVATE_OTHER_FIELD">
            <button aria-label="Options" onclick="openOptions(this)">Menu</button>
          </div></div>
        </div></aside><output></output><p id="choice"></p>
        <iframe src="/chooser/embedded" style="display:block;width:500px;height:120px"></iframe>
        <script>function openOptions(button) {
          document.querySelector('output').textContent = 'Selected menu opened';
          const caption = button.closest('[role=listitem]').querySelector('.caption');
          caption.innerHTML = '<form><textarea>PRIVATE_FORM_FIELD</textarea></form>';
        }</script>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `https://127.0.0.1:${server.address().port}`;
  browser = new ExtensionVisualBrowser({ dependencies: await loadVisualDependencies({ install: false }),
    store: { directory, async prepare() {}, async read() {}, async write() {}, close() {} },
    origins: [origin], policy: createVisualOriginPolicy({ origins: [origin], allowLoopback: true }),
    observationMode: 'text', semanticControls: true, referenceRoutes: [{ origin, prefix: '/records/d/', suffix: '/view', selector: 'none',
      embeddedButtons: [{ id: 'accept', origin, pathPrefix: '/chooser/', labels: ['Accept chooser'] }],
      listFields: {
        rootPath: [{ role: 'complementary', className: 'history' }, { role: 'list' }],
        itemPath: [{ className: 'group' }, { role: 'listitem' }],
        labelField: { className: 'caption' }, details: { className: 'details' }, selectedClass: 'selected',
      } }],
    testTlsSpki, presentation: 'hidden', lease: { deadlineAt: Date.now() + 70_000 } });
  const archiveUrl = origin + '/records/d/archive_1234/view';
  assert.equal((await browser.call('navigate', { url: archiveUrl })).state, 'ready');
  const cardArgs = { controlView: 'list-items' };
  const cards = await browser.call('read-text', cardArgs);
  assert.equal(cards.state, 'ready', cards.reason);
  assert.deepEqual(cards.controls.map(({ label, selected, itemText }) => [label, selected, itemText]),
    [['Latest report', false, 'Current\nReviewer A'], ['Reviewed report', true, 'Reviewer B']]);
  assert.doesNotMatch(JSON.stringify(cards), /PRIVATE_|privateListSelection/u);
  const menu = await browser.call('read-text', { controlMatch: { role: 'button', labels: ['Options'], withinSelectedItem: cards.frameId } });
  assert.equal(menu.state, 'ready', menu.reason);
  assert.equal(menu.controls.length, 1);
  const { x, y } = menu.controls[0];
  const menuResult = await browser.call('click', { frameId: menu.frameId, x, y });
  assert.equal(menuResult.state, 'ready', menuResult.reason);
  assert.match(menuResult.text, /Selected menu opened/u);
  const cardsWithForm = await browser.call('read-text', cardArgs);
  assert.equal(cardsWithForm.state, 'ready', cardsWithForm.reason);
  assert.deepEqual(cardsWithForm.controls.map(({ label }) => label), ['Latest report']);
  assert.doesNotMatch(JSON.stringify(cardsWithForm), /PRIVATE_/u);
  const chooserFrame = await browser.call('read-text');
  const accepted = await browser.call('click-embedded-button', { frameId: chooserFrame.frameId, buttonId: 'accept' });
  assert.equal(accepted.state, 'ready', accepted.reason);
  let observed = accepted;
  for (let attempt = 0; attempt < 5 && !observed.text?.includes('Chooser accepted'); attempt++) {
    await new Promise(resolve => setTimeout(resolve, 100));
    observed = await browser.call('read-text');
  }
  assert.match(observed.text, /Chooser accepted/u);
});

test('native public list follows committed redirects and preserves result order below the fold', {
  skip: process.env.TRELIO_TEXT_NATIVE_TEST !== '1', timeout: 100_000,
}, async t => {
  const { ExtensionVisualBrowser } = await import('../host-runtime/scripts/trelio-visual-extension-browser.mjs');
  const { loadVisualDependencies } = await import('../host-runtime/scripts/trelio-visual-bootstrap.mjs');
  const { createVisualOriginPolicy } = await import('../host-runtime/scripts/trelio-visual-browser.mjs');
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'public-list-')));
  const query = '/results?text=fixture&lr=2&rstr=-2&p=1';
  const server = http.createServer((request, response) => {
    if (request.url === '/redirect') { response.writeHead(302, { Location: query }).end(); return; }
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    response.end(`<!doctype html><title>Results</title><ul id="results">
      <li class="ad"><h2><a href="/paid">Advertisement</a></h2></li>
      <li><h2><a href="/one">First</a></h2><a href="/extra">Extra result link</a></li>
      <li style="margin-top:130vh"><h2><a href="/two">Second</a></h2></li>
      <li hidden><h2><a href="/hidden">Hidden</a></h2></li>
      <li><h2><a href="/three">Third</a></h2></li>
      </ul><a rel="next" href="/results?text=fixture&amp;lr=2&amp;p=2">Next</a>`);
  });
  let browser;
  t.after(async () => {
    await browser?.close().catch(() => browser.abort());
    if (server.listening) {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    }
    await fs.rm(directory, { recursive: true, force: true });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  browser = new ExtensionVisualBrowser({ dependencies: await loadVisualDependencies({ install: false }),
    store: { directory, async prepare() {}, async read() {}, async write() {}, close() {} },
    origins: [origin], policy: createVisualOriginPolicy({ origins: [origin], allowLoopback: true }), externalNavigation: true,
    observationMode: 'text', semanticControls: true, presentation: 'hidden', lease: { deadlineAt: Date.now() + 85_000 },
    linkedItemPolicy: { origin, paths: ['/results'], root: '#results', item: ':scope > li',
      link: 'h2 > a', exclude: '.ad', nextLink: 'a[rel="next"]' } });
  const opened = await browser.call('navigate', { url: origin + '/redirect' });
  assert.equal(opened.state, 'ready', opened.reason);
  assert.equal(opened.pageUrl, origin + query);
  const result = await browser.call('read-text', { readLinkedItems: true });
  assert.equal(result.state, 'ready', result.reason);
  assert.equal(result.pageUrl, origin + query);
  assert.deepEqual(result.linkedItems, { state: 'complete', items: [
    { title: 'First', url: origin + '/one' }, { title: 'Second', url: origin + '/two' },
    { title: 'Third', url: origin + '/three' },
  ], nextUrl: origin + '/results?text=fixture&lr=2&p=2' });
  const protectedPage = await browser.call('navigate', { url: origin + '/showcaptcha?form-fb-hint=private' });
  assert.equal(protectedPage.state, 'ready', protectedPage.reason);
  assert.equal(protectedPage.pageUrl, undefined);
  const outsideList = await browser.call('read-text', { readLinkedItems: true });
  assert.deepEqual(outsideList.linkedItems, { state: 'unavailable', items: [] });
});

// The seventeen navigations can need sixteen intervals of shared browser pacing.
const orderedItemsPacingBudgetMs = 16 * 15_000;
test('native ordered items read HTML and SVG lists through the same signed shape', {
  skip: process.env.TRELIO_TEXT_NATIVE_TEST !== '1', timeout: 60_000 + orderedItemsPacingBudgetMs,
}, async t => {
  const { ExtensionVisualBrowser } = await import('../host-runtime/scripts/trelio-visual-extension-browser.mjs');
  const { loadVisualDependencies } = await import('../host-runtime/scripts/trelio-visual-bootstrap.mjs');
  const { createVisualOriginPolicy } = await import('../host-runtime/scripts/trelio-visual-browser.mjs');
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ordered-items-')));
  const htmlPath = '/document/d/document_1234/edit';
  const htmlIdPrefix = 'chapter-container-t.';
  const svgPath = '/gallery/d/collection_1234/view';
  const plainSvgPath = '/portfolio/d/collection_1234/view';
  const markedSvgPath = '/marked/d/collection_1234/view';
  const htmlIds = Array.from({ length: 121 }, (_, index) => `chapter-${index + 1}`);
  const svgIds = ['tamarind', 'rambutan'];
  let browser, server;
  t.after(async () => {
    await browser?.close().catch(() => browser.abort());
    if (server?.listening) {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    }
    // Chromium can release its last Windows file handles after the fixture has closed.
    // Retry disposal of the temporary profile only. The browser test is never rerun here.
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  const keyFile = path.join(directory, 'leaf.key'), certFile = path.join(directory, 'leaf.pem');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
    '-subj', '/CN=127.0.0.1', '-keyout', keyFile, '-out', certFile], { stdio: 'ignore', windowsHide: true, timeout: 30_000 });
  const [key, cert] = await Promise.all([fs.readFile(keyFile), fs.readFile(certFile)]);
  const testTlsSpki = createHash('sha256').update(new X509Certificate(cert).publicKey.export({ type: 'spki', format: 'der' })).digest('base64');
  server = https.createServer({ key, cert }, (request, response) => {
    const url = new URL(request.url, 'https://127.0.0.1');
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    if (url.pathname === htmlPath) {
      const withCredential = url.searchParams.get('fixture') === 'credential';
      const scenario = url.searchParams.get('fixture');
      const collapsed = scenario === 'collapsed';
      const chapter = (id, index, children = '') => {
        const suffix = index !== 1 ? id : scenario === 'duplicate' ? htmlIds[0] : scenario === 'dotted-suffix' ? id + '.invalid' : id;
        const toggle = !children ? '' : `<button class="chapterItemArrowContainer"
          ${scenario === 'unknown-expansion' && index === 0 ? '' : `aria-expanded="${!(collapsed && index === 0)}"`}>PRIVATE_TOGGLE</button>`;
        return `<div class="chapter-container" id="${htmlIdPrefix}${suffix}"><div class="chapter-item">${toggle}
          <div class="chapter-item-label-and-buttons-container" role="treeitem" aria-selected="${index === 120}">PRIVATE_SECTION_TEXT</div>
          </div>${children}</div>`;
      };
      const nested = `<div ${collapsed ? 'hidden' : ''}>${chapter(htmlIds[1], 1)}</div>`;
      // Each excluded candidate also claims selection. Accepting any one of
      // these genuinely hidden descendants would invalidate the whole order.
      const hidden = ['hidden', 'inert', 'aria-hidden="true"', 'style="display:none"',
        'style="opacity:0"', 'style="visibility:hidden"'].map((attribute, index) =>
        `<div ${attribute}>${chapter('hidden-' + index, 120)}</div>`).join('');
      return response.end(`<!doctype html><title>PRIVATE_HTML_TITLE</title>
        <div style="visibility:hidden"><div class="topLevelChapterContainerChaptered" role="tree" style="visibility:visible">
        ${chapter(htmlIds[0], 0, nested)}${hidden}
        ${htmlIds.slice(2, -2).map((id, index) => chapter(id, index + 2)).join('')}
        ${chapter(htmlIds[119], 119, chapter(htmlIds[120], 120))}</div></div>
        ${withCredential ? '<label>Access code <input autocomplete="one-time-code" value="PRIVATE_CODE"></label>' : ''}`);
    }
    const fixture = url.searchParams.get('fixture');
    const indexedIds = url.pathname === svgPath;
    const usesSelectionMarker = url.pathname === markedSvgPath;
    const marker = '<rect class="chosen" x="30" y="2" width="90" height="50"/>';
    // Mount the second tile first. Only the gallery also encodes a position
    // in the ID. Both layouts display the same independent visible numbers.
    return response.end(`<!doctype html><title>PRIVATE_SVG_TITLE</title><main id="previews">
      <svg class="rail" width="260" height="155">
        ${[1, 0].map(index => `<g class="preview" transform="translate(0 ${index * 70})"
          ${fixture === 'missing-first' && index === 0 ? 'style="display:none"' : ''}>
          <text y="15" class="position ${(!usesSelectionMarker && index === 1 || fixture === 'conflicting-selection' && index === 0) ? 'current' : ''}">${fixture === 'duplicate-ordinal' ? 1 : index + 1}</text>
          ${usesSelectionMarker && index === 1 ? fixture === 'hidden-marker' ? marker.replace('<rect', '<rect style="display:none"')
            : fixture === 'ambiguous-marker' ? marker + marker : marker : ''}
          <g><svg x="24" y="1" width="180" height="65">
            <g><g id="view-${indexedIds ? (fixture === 'wrong-index' ? 1 - index : index) + '-' : ''}${svgIds[index]}"><rect width="100" height="50"/>
              <g id="view-${index}-object-unrelated"><text y="22">PRIVATE_SVG_OBJECT</text></g>
            </g></g>
          </svg></g></g>`).join('')}
      </svg></main>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `https://127.0.0.1:${server.address().port}`;
  const numberedItems = {
    root: [{ id: 'previews' }, { tag: 'svg', className: 'rail' }], item: { tag: 'g', className: 'preview' },
    idPrefix: 'view-', idPath: [{ tag: 'g' }, { tag: 'svg' }, { tag: 'g' }, { tag: 'g' }],
    number: { tag: 'text', className: 'position' }, selectedClass: 'current', orderByNumber: true,
  };
  const resources = [
    { origin, prefix: '/document/d/', suffix: '/edit', selector: tabSelector,
      orderedItems: { root: [{ tag: 'div', className: 'topLevelChapterContainerChaptered', role: 'tree' }],
        item: { tag: 'div', className: 'chapter-container' }, idPrefix: htmlIdPrefix,
        selectionPath: [{ tag: 'div', className: 'chapter-item' }, { role: 'treeitem', className: 'chapter-item-label-and-buttons-container' }],
        requireExpanded: { className: 'chapterItemArrowContainer' } } },
    { origin, prefix: '/gallery/d/', suffix: '/view', selector: slideSelector,
      orderedItems: { ...numberedItems, indexSeparator: '-' } },
    { origin, prefix: '/portfolio/d/', suffix: '/view', selector: slideSelector, orderedItems: numberedItems },
    { origin, prefix: '/marked/d/', suffix: '/view', selector: slideSelector,
      orderedItems: { ...numberedItems, selectionMarkerPath: [{ tag: 'rect', className: 'chosen' }] } },
  ];
  browser = new ExtensionVisualBrowser({ dependencies: await loadVisualDependencies({ install: false }),
    store: { directory, async prepare() {}, async read() {}, async write() {}, close() {} },
    origins: [origin], policy: createVisualOriginPolicy({ origins: [origin], allowLoopback: true }), externalNavigation: true,
    observationMode: 'text', semanticControls: true, testTlsSpki, presentation: 'hidden',
    lease: { deadlineAt: Date.now() + 45_000 + orderedItemsPacingBudgetMs }, referenceRoutes: resources });
  const navigate = async relative => {
    const result = await browser.call('navigate', { url: origin + relative });
    assert.equal(result.state, 'ready', result.reason);
    return result;
  };
  const read = offset => browser.call('read-text', { readOrderedItems: true, offset });
  const digest = ids => createHash('sha256').update(JSON.stringify(ids)).digest('hex');
  const htmlAddress = htmlPath + '?tab=t.chapter-121';
  const ordinary = await navigate(htmlAddress + '&tracking=PRIVATE_TRAIL');
  assert.doesNotMatch(ordinary.text, /PRIVATE_SECTION_TEXT|PRIVATE_TOGGLE/u);
  const first = await read(0);
  assert.equal(first.state, 'ready', first.reason);
  assert.deepEqual(first.orderedItems, { offset: 0, total: 121, ids: htmlIds.slice(0, 120),
    selectedId: 'chapter-121', orderSha256: digest(htmlIds) });
  assert.equal(first.nextOffset, 120);
  const last = await read(first.nextOffset);
  assert.deepEqual(last.orderedItems, { ...first.orderedItems, offset: 120, ids: htmlIds.slice(120) });
  assert.equal(last.nextOffset, null);
  assert.equal(last.documentReference, origin + htmlAddress);
  assert.deepEqual(last.controls, []);
  assert.doesNotMatch(JSON.stringify(last), /PRIVATE_|topLevelChapterContainer|chapter-container/u);
  for (const { frameId } of [ordinary, first, last]) {
    assert.equal((await browser.call('click', { frameId, x: 25, y: 25 })).reason, 'stale_frame');
  }
  await navigate(htmlAddress + '&fixture=duplicate');
  const duplicate = await read(0);
  assert.equal(duplicate.orderedItems, null);
  assert.equal(duplicate.scanLimited, true);
  for (const fixture of ['dotted-suffix', 'collapsed', 'unknown-expansion']) {
    await navigate(htmlAddress + '&fixture=' + fixture);
    const incomplete = await read(0);
    assert.equal(incomplete.orderedItems, null, fixture);
    assert.equal(incomplete.scanLimited, true);
  }
  await navigate(htmlPath + '?tab=t.chapter-1');
  const wrongTab = await read(0);
  assert.equal(wrongTab.reason, 'stale_frame');
  assert.equal(wrongTab.orderedItems, undefined);

  const svgAddress = svgPath + '#slide=id.rambutan';
  await navigate(svgAddress);
  const svg = await read(0);
  assert.equal(svg.state, 'ready', svg.reason);
  assert.equal(svg.documentReference, origin + svgAddress);
  assert.deepEqual(svg.orderedItems, { offset: 0, total: 2, ids: svgIds, selectedId: 'rambutan', orderSha256: digest(svgIds) });
  assert.doesNotMatch(JSON.stringify(svg), /PRIVATE_|view-1-|object-unrelated/u);
  for (const fixture of ['duplicate-ordinal', 'wrong-index']) {
    await navigate(svgPath + '?fixture=' + fixture + '#slide=id.rambutan');
    const invalid = await read(0);
    assert.equal(invalid.orderedItems, null, fixture);
    assert.equal(invalid.scanLimited, true);
  }
  await navigate(svgPath + '#slide=id.tamarind');
  assert.equal((await read(0)).reason, 'stale_frame');

  const plainSvgAddress = plainSvgPath + '#slide=id.rambutan';
  await navigate(plainSvgAddress);
  const plainSvg = await read(0);
  assert.equal(plainSvg.state, 'ready', plainSvg.reason);
  assert.equal(plainSvg.documentReference, origin + plainSvgAddress);
  assert.deepEqual(plainSvg.orderedItems, svg.orderedItems);
  await navigate(plainSvgPath + '?fixture=missing-first#slide=id.rambutan');
  const incompleteSvg = await read(0);
  assert.equal(incompleteSvg.orderedItems, null);
  assert.equal(incompleteSvg.scanLimited, true);

  const markedSvgAddress = markedSvgPath + '#slide=id.rambutan';
  await navigate(markedSvgAddress);
  const markedSvg = await read(0);
  assert.equal(markedSvg.documentReference, origin + markedSvgAddress);
  assert.deepEqual(markedSvg.orderedItems, svg.orderedItems);
  for (const fixture of ['hidden-marker', 'ambiguous-marker', 'conflicting-selection']) {
    await navigate(markedSvgPath + '?fixture=' + fixture + '#slide=id.rambutan');
    const invalid = await read(0);
    assert.equal(invalid.orderedItems, null, fixture);
    assert.equal(invalid.scanLimited, true);
  }

  await navigate(htmlAddress + '&fixture=credential');
  const credential = await read(0);
  assert.equal(credential.reason, 'manual_control_active');
  assert.equal(credential.authenticationDiagnostic, 'credential_form_visible');
  assert.equal(credential.orderedItems, undefined);
  assert.doesNotMatch(JSON.stringify(credential), /PRIVATE_CODE/u);
});

test('native embedded details keep signed read and input on the exact panel and live control', {
  skip: process.env.TRELIO_TEXT_NATIVE_TEST !== '1', timeout: 140_000,
}, async t => {
  const { ExtensionVisualBrowser } = await import('../host-runtime/scripts/trelio-visual-extension-browser.mjs');
  const { loadVisualDependencies } = await import('../host-runtime/scripts/trelio-visual-bootstrap.mjs');
  const { createVisualOriginPolicy } = await import('../host-runtime/scripts/trelio-visual-browser.mjs');
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'embedded-details-')));
  const keyFile = path.join(directory, 'leaf.key'), certFile = path.join(directory, 'leaf.pem');
  let browser, server;
  t.after(async () => {
    await browser?.close().catch(() => browser.abort());
    if (server?.listening) {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    }
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  // Trust only the synthetic HTTPS leaf in this fixture Chromium.
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
    '-subj', '/CN=127.0.0.1', '-keyout', keyFile, '-out', certFile], { stdio: 'ignore', windowsHide: true, timeout: 30_000 });
  const [key, cert] = await Promise.all([fs.readFile(keyFile), fs.readFile(certFile)]);
  const testTlsSpki = createHash('sha256').update(new X509Certificate(cert).publicKey.export({ type: 'spki', format: 'der' })).digest('base64');
  const embeddedTextPath = '/embedded/details';
  server = https.createServer({ key, cert }, (request, response) => {
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    const url = new URL(request.url, 'https://fixture.invalid');
    if (url.pathname === embeddedTextPath) {
      response.end('<!doctype html><h2>File details</h2><p>7 bytes</p>'
        + '<p hidden>UNRENDERED_PANEL</p><p contenteditable>UNSENT_DRAFT</p>'
        + '<textarea>PRIVATE_FIELD_VALUE</textarea>'
        + (url.searchParams.has('controls') ? `<input role="combobox" placeholder="Find workbook" value="Authorised target">
          <button>Select workbook</button><button id="replace">Moving action</button><p id="status">Waiting</p>
          <script>
            const field = document.querySelector('input');
            const status = document.querySelector('#status');
            field.addEventListener('keydown', event => {
              if (event.key === 'Enter' && event.isTrusted && field.value === 'Chosen URL') status.textContent = 'Picker searched';
            });
            document.querySelector('button').addEventListener('click', event => {
              if (event.isTrusted) status.textContent = 'Picker selected';
            });
            const replaced = document.querySelector('#replace');
            replaced.addEventListener('mouseenter', () => {
              const next = replaced.cloneNode(true);
              next.addEventListener('click', () => { status.textContent = 'Unexpected moving click'; });
              replaced.replaceWith(next);
            }, { once: true });
          </script>` : '')
        + (url.searchParams.has('credential') ? '<input type="password" value="PRIVATE_PASSWORD">' : ''));
      return;
    }
    const panelQuery = url.searchParams.has('credential') ? '?credential=1' : url.searchParams.has('controls') ? '?controls=1' : '';
    response.end('<!doctype html><title>Fixture viewer</title><p>Outside the panel</p>'
      + '<button onclick="this.textContent=\'UNEXPECTED_CLICK\'">Viewer control</button>'
      + '<iframe hidden src="/embedded/details"></iframe>'
      + '<iframe style="display:block;width:500px;height:340px" src="/embedded/details'
      + panelQuery + '"></iframe>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `https://127.0.0.1:${server.address().port}`;
  const exact = origin + '/files/fixture_file_01/view';
  const args = { embeddedTextPath, includeControls: false };
  browser = new ExtensionVisualBrowser({ dependencies: await loadVisualDependencies({ install: false }),
    store: { directory, async prepare() {}, async read() {}, async write() {}, close() {} },
    origins: [origin], policy: createVisualOriginPolicy({ origins: [origin], allowLoopback: true }),
    referenceRoutes: [{ origin, prefix: '/files/', suffix: '/view', selector: 'none', readPanelPaths: [embeddedTextPath],
      controlPanelPaths: [embeddedTextPath] },
    { origin, prefix: '/choosers/', suffix: '/view', selector: 'none', controlPanelPaths: [embeddedTextPath],
      inputPanelPaths: [embeddedTextPath] }],
    fieldCheckPolicy: { origins: [origin], labels: ['Find workbook'] },
    observationMode: 'text', semanticControls: true, testTlsSpki, presentation: 'hidden', lease: { deadlineAt: Date.now() + 125_000 } });
  const open = await browser.call('navigate', { url: exact });
  assert.equal(open.state, 'ready', open.reason);
  assert.match(open.text, /Outside the panel/u);
  assert.doesNotMatch(open.text, /File details/u);
  const panel = await browser.call('read-text', args);
  assert.equal(panel.state, 'ready', panel.reason);
  assert.equal(panel.documentReference, exact);
  assert.equal(panel.embeddedTextPath, embeddedTextPath);
  assert.equal(panel.text, 'File details\n7 bytes');
  assert.deepEqual(panel.controls, []);
  const { x, y } = open.controls.find(control => control.label === 'Viewer control');
  assert.equal((await browser.call('click', { frameId: panel.frameId, x, y })).reason, 'stale_frame');
  assert.equal((await browser.call('read-text', { ...args, embeddedTextPath: '/other/details' })).reason, 'invalid_input');
  await browser.call('navigate', { url: exact + '?controls=1' });
  const controlArgs = { embeddedControlPath: embeddedTextPath, includeControls: true, controlQuery: 'workbook',
    checks: [{ id: 'target', label: 'Find workbook', match: 'equals', values: ['Authorised target'] }] };
  const picker = await browser.call('read-text', controlArgs);
  assert.equal(picker.state, 'ready', picker.reason);
  assert.equal(picker.documentReference, exact);
  assert.equal(picker.embeddedControlPath, embeddedTextPath);
  assert.deepEqual(picker.controls.map(({ role, label }) => ({ role, label })), [
    { role: 'combobox', label: 'Find workbook' }, { role: 'button', label: 'Select workbook' },
  ]);
  assert.ok(picker.controls.every(control => control.y > y), 'panel points use the visible parent viewport');
  assert.deepEqual(picker.fieldChecks, [{ id: 'target', state: 'matches' }]);
  assert.doesNotMatch(JSON.stringify(picker), /Authorised target|PRIVATE_FIELD_VALUE/u);
  const select = picker.controls[1];
  assert.equal((await browser.call('click', { frameId: picker.frameId, x: select.x, y: select.y })).reason, 'stale_frame');
  await browser.call('navigate', { url: origin + '/other/fixture_file_01/view' });
  assert.equal((await browser.call('read-text', args)).reason, 'invalid_input');
  assert.equal((await browser.call('read-text', controlArgs)).reason, 'invalid_input');
  await browser.call('navigate', { url: exact + '?credential=1' });
  const protectedPanel = await browser.call('read-text', args);
  assert.equal(protectedPanel.state, 'error');
  assert.doesNotMatch(JSON.stringify(protectedPanel), /PRIVATE_PASSWORD|File details/u);
  assert.equal((await browser.call('read-text', controlArgs)).state, 'error');
  const interactive = origin + '/choosers/fixture_file_01/view';
  const ready = frame => { assert.equal(frame.state, 'ready', frame.reason); return frame; };
  const read = async (controlQuery, checks) => ready(await browser.call('read-text', {
    embeddedControlPath: embeddedTextPath, includeControls: true, controlQuery, ...(checks ? { checks } : {}),
  }));
  const click = (frame, label, expectedButtonLabel) => {
    const { x, y } = frame.controls.find(control => control.label === label);
    return browser.call('click', { frameId: frame.frameId, x, y, ...(expectedButtonLabel ? { expectedButtonLabel } : {}) });
  };
  ready(await browser.call('navigate', { url: interactive + '?controls=1' }));
  const initial = await read('Find workbook');
  assert.equal(initial.documentReference, interactive);
  assert.doesNotMatch(JSON.stringify(initial), /privatePanel/u);
  assert.equal((await browser.call('type-text', { frameId: initial.frameId, text: 'Chosen URL' })).reason, 'stale_frame');
  ready(await click(initial, 'Find workbook'));
  assert.equal((await click(initial, 'Find workbook')).reason, 'stale_frame');
  const field = await read('Find workbook');
  ready(await browser.call('key', { frameId: field.frameId, key: process.platform === 'darwin' ? 'Meta+A' : 'Control+A' }));
  const typing = await read('Find workbook');
  ready(await browser.call('type-text', { frameId: typing.frameId, text: 'Chosen URL' }));
  const wrong = await read('Find workbook', controlArgs.checks);
  assert.deepEqual(wrong.fieldChecks, [{ id: 'target', state: 'different' }]);
  assert.equal((await browser.call('key', { frameId: wrong.frameId, key: 'Enter' })).reason, 'stale_frame');
  const confirmed = await read('Find workbook', [{ ...controlArgs.checks[0], values: ['Chosen URL'] }]);
  assert.deepEqual(confirmed.fieldChecks, [{ id: 'target', state: 'matches' }]);
  ready(await browser.call('key', { frameId: confirmed.frameId, key: 'Enter' }));
  const moved = await read('Moving action');
  assert.match(moved.text, /Picker searched/u);
  assert.equal((await click(moved, 'Moving action')).reason, 'panel_input_not_dispatched');
  const submit = await read('Select workbook');
  ready(await click(submit, 'Select workbook', 'Select workbook'));
  const result = await read('Select workbook');
  assert.match(result.text, /Picker selected/u);
  assert.doesNotMatch(result.text, /Unexpected moving click|Chosen URL/u);
});

test('native embedded keyed actions work on a grid and a card list and fail closed after hover', {
  skip: process.env.TRELIO_TEXT_NATIVE_TEST !== '1', timeout: 185_000,
}, async t => {
  const { ExtensionVisualBrowser } = await import('../host-runtime/scripts/trelio-visual-extension-browser.mjs');
  const { loadVisualDependencies } = await import('../host-runtime/scripts/trelio-visual-bootstrap.mjs');
  const { createVisualOriginPolicy } = await import('../host-runtime/scripts/trelio-visual-browser.mjs');
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'embedded-keyed-actions-')));
  const itemKey = 'data-record-token';
  const views = [
    { prefix: '/files/', panel: '/chooser/grid', root: { tag: 'table', role: 'grid' }, item: { tag: 'tr' },
      activation: { tag: 'td' }, activationKey: 'name', label: 'Move selection' },
    { prefix: '/events/', panel: '/chooser/cards', root: { tag: 'section', className: 'items' }, item: { tag: 'article' },
      activation: { tag: 'button', className: 'pick' }, activationKey: 'data-item-token', label: 'Apply selection' },
  ];
  const targetId = 'intended-item-123', decoyId = 'other-item-432', targetDocument = 'fixture_file_01/view';
  const server = http.createServer((request, response) => {
    const { pathname, searchParams, search } = new URL(request.url, 'http://fixture.invalid');
    response.setHeader('content-type', 'text/html; charset=utf-8');
    const view = views.find(({ panel }) => panel === pathname);
    if (!view) {
      const shape = views.find(({ prefix }) => pathname.startsWith(prefix)) ?? views[0];
      return response.end(`<p>Parent viewer</p><iframe style="display:block;width:500px;height:340px" src="${shape.panel}${search}"></iframe>`);
    }
    const row = (id, selected) => `<${view.item.tag} ${itemKey}="${id}" aria-selected="${selected}">
      <${view.activation.tag} class="pick" ${view.activationKey}="${id}">Same rendered name</${view.activation.tag}></${view.item.tag}>`;
    const items = row(decoyId, true) + row(targetId, false) + (searchParams.has('duplicate') ? row(targetId, false) : '');
    return response.end(`<!doctype html><p id="status">Confirmed 0</p>
      <${view.root.tag} class="items" ${view.root.role ? 'role="grid"' : ''}>${items}</${view.root.tag}>
      <button id="confirm">${view.label}</button><script>
      const rows = [...document.querySelectorAll('[${itemKey}]')], choose = row => rows.forEach(item => item.setAttribute('aria-selected', String(item === row)));
      for (const row of rows) row.querySelector('.pick').addEventListener('click', event => { if (event.isTrusted) choose(row); });
      let presses = 0;
      function observePress(button) { button.addEventListener('click', event => {
        if (event.isTrusted) document.querySelector('#status').textContent = 'Confirmed ' + ++presses;
      }); }
      let button = document.querySelector('#confirm');
      observePress(button);
      button.addEventListener('mouseenter', () => {
        if (${JSON.stringify(view.item.tag)} === 'tr') choose(rows[0]);
        else { const replacement = button.cloneNode(true); observePress(replacement); button.replaceWith(replacement); }
      }, { once: true });
      </script>`);
  });
  let browser;
  t.after(async () => {
    await browser?.close().catch(() => browser.abort());
    if (server.listening) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
    await fs.rm(directory, { recursive: true, force: true });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  browser = new ExtensionVisualBrowser({ dependencies: await loadVisualDependencies({ install: false }),
    store: { directory, async prepare() {}, async read() {}, async write() {}, close() {} },
    origins: [origin], policy: createVisualOriginPolicy({ origins: [origin], allowLoopback: true }),
    referenceRoutes: views.map(({ prefix, panel, root, item, activation, activationKey, label }) => ({ origin, prefix, suffix: '/view',
      selector: 'none', controlPanelPaths: [panel], inputPanelPaths: [panel], embeddedItemActions: [{ path: panel,
        root, item, itemKey, activation: [activation], activationKey, confirmLabels: [label] }] })),
    // Ten native navigations/click attempts share the real pacing, up to 15s
    // between attempts, including the guarded hover. Leave 25s for startup
    // and readback after the nine maximum pacing intervals.
    observationMode: 'text', semanticControls: true, presentation: 'hidden', lease: { deadlineAt: Date.now() + 160_000 } });
  const ready = frame => { assert.equal(frame.state, 'ready', frame.reason); return frame; };
  for (const { prefix, panel, label, item } of views) {
    const url = origin + prefix + targetDocument;
    const panelArgs = { embeddedControlPath: panel, includeControls: true };
    const action = (action, itemId = targetId) => browser.call('read-text', { ...panelArgs, embeddedItemAction: { itemId, action } });
    const click = ({ frameId, controls: [{ x, y }] }) => browser.call('click', { frameId, x, y });
    if (item.tag === 'tr') {
      ready(await browser.call('navigate', { url: url + '?duplicate=1' }));
      assert.deepEqual(ready(await action('activate')).controls, []);
    }
    ready(await browser.call('navigate', { url }));
    assert.deepEqual(ready(await action('activate', 'wrong-id')).controls, []);
    assert.deepEqual(ready(await action('confirm')).controls, []);
    const activate = ready(await action('activate'));
    assert.equal(activate.documentReference, url);
    assert.equal(activate.controls[0].label, '');
    assert.doesNotMatch(JSON.stringify(activate), /intended-item|other-item|Same rendered name|data-record-token|privatePanel/u);
    ready(await click(activate));
    assert.deepEqual(ready(await action('confirm', decoyId)).controls, []);
    const beforeHover = ready(await action('confirm'));
    assert.equal(beforeHover.controls[0].label, label);
    assert.equal((await click(beforeHover)).reason, 'panel_input_not_dispatched');
    assert.equal((await click(beforeHover)).reason, 'stale_frame');
    assert.match(ready(await browser.call('read-text', panelArgs)).text, /Confirmed 0/u);
    if (item.tag === 'tr') {
      assert.deepEqual(ready(await action('confirm')).controls, []);
      ready(await click(ready(await action('activate'))));
    }
    ready(await click(ready(await action('confirm'))));
    assert.match(ready(await browser.call('read-text', panelArgs)).text, /Confirmed 1/u);
  }
});

test('business comparisons are closed signed policy and return enums only', () => {
  const expectedPageUrl = 'https://example.test/items';
  const checks = [{ id: 'date', label: 'Start date', match: 'equals', values: ['2030-05-12'] }];
  assert.equal(validVisualArguments('read-text', { expectedPageUrl, checks }), true);
  assert.equal(validVisualArguments('read-text', { expectedPageUrl, checks, controlView: 'rows' }), false);
  assert.equal(validVisualArguments('read-text', { expectedPageUrl, checks, embeddedControlPath: '/pane' }), false);
  const policy = normalizeBusinessFieldPolicy({ origins: ['https://example.test'], labels: ['Start date'] }, ['https://example.test']);
  const [check] = checks;
  assert.ok(validBusinessFieldChecks([check], policy));
  for (const invalid of [[{ ...check, label: 'Password' }], [{ ...check, selector: 'input' }],
    [{ ...check, match: 'regex' }], [check, check], []]) assert.equal(validBusinessFieldChecks(invalid, policy), false);
  assert.equal(validBusinessFieldChecks([check], null), false);
  assert.throws(() => normalizeBusinessFieldPolicy({ origins: ['https://foreign.test'], labels: ['Start date'] }, ['https://example.test']));
  const value = { ...sample(), nextControlsOffset: null, fieldChecks: [{ id: 'date', state: 'matches' }] };
  assert.equal(validateTextResult(value), value);
  const page = { ...value, pageVerified: true };
  assert.equal(validateTextResult(page), page);
  assert.throws(() => validateTextResult({ ...page, credentialContentOmitted: true }), /VISUAL_RESULT_INVALID/u);
  for (const fieldChecks of [[{ id: 'date', state: 'matches', value: 'PRIVATE' }], [{ id: 'date', state: 'unknown' }]])
    assert.throws(() => validateTextResult({ ...value, fieldChecks }));
});

test('native semantic controls page past long toolbars, follow layout changes and keep editable values private', {
  skip: process.env.TRELIO_TEXT_TEST !== '1', timeout: 120_000,
}, async t => {
  const { ExtensionVisualBrowser } = await import('../host-runtime/scripts/trelio-visual-extension-browser.mjs');
  const { loadVisualDependencies } = await import('../host-runtime/scripts/trelio-visual-bootstrap.mjs');
  const { createVisualOriginPolicy } = await import('../host-runtime/scripts/trelio-visual-browser.mjs');
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'semantic-controls-')));
  const server = http.createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (req.url === '/marked') {
      res.end(`<!doctype html><p>Unrelated rendered text</p>
        <button id="main-action" onclick="this.textContent='MAIN_CLICKED'">Ouvrir</button>
        <button class="alternate" role="menuitem" onclick="this.textContent='ICON_CLICKED'"><span class="icon-open">開く</span></button>
        <button class="common-action">Duplicate one</button><button class="common-action">Duplicate two</button>
        <button id="hidden-match" hidden>Invisible</button><button id="disabled-match" disabled>Disabled</button>
        <button id="hover-target" onmouseenter="this.replaceWith(this.cloneNode(true))"
          onclick="document.body.textContent='UNSAFE_CLICK'">Moves on hover</button>`);
      return;
    }
    if (req.url === '/password') { res.end('<label>Start date<input value="2030-05-12"></label><input type="password" value="PRIVATE_PASSWORD">'); return; }
    if (req.url === '/cards') {
      res.end('<!doctype html><div role="list" style="height:530px;width:500px;overflow-y:auto">'
        + Array.from({ length: 7 }, (_, index) => `<div role="listitem" aria-label="Discussion status: Open (${index + 1})" style="height:90px"><p style="margin:0">Body ${index + 1}</p>
        <div contenteditable="true">UNSENT_DRAFT</div><div hidden>UNRENDERED_CARD</div></div>`).join('')
        + '<div role="listitem" aria-label="Unrelated item">EXTERNAL_TO_QUERY</div></div>');
      return;
    }
    if (req.url === '/scroll-rows') {
      res.end('<!doctype html><div style="height:60px;width:550px;overflow-y:auto">'
        + '<div role="grid" aria-rowcount="8">' + Array.from({ length: 8 }, (_, index) =>
          `<div role="row" aria-rowindex="${index + 1}" style="height:30px"><div role="gridcell">File ${index + 1}</div></div>`).join('')
        + '</div></div>');
      return;
    }
    if (req.url === '/rows') {
      res.end(`<!doctype html><table role="grid" style="width:600px">
        <tr><th></th><th>Название</th><th>Owner</th><th>Size</th></tr>
        <tr aria-rowindex="1" aria-selected="false"><td></td><td>Одинаково</td><td>First owner</td><td>1 KB</td></tr>
        <tr aria-rowindex="2" aria-selected="true"><td></td><td>Одинаково <input value="UNRENDERED_DRAFT" hidden></td>
          <td>Second owner <span hidden>UNRENDERED_OWNER</span></td><td>15 B</td></tr>
        <tr hidden aria-rowindex="3"><td>UNRENDERED_ROW</td></tr>
      </table>
      <button onclick="navigator.clipboard.writeText('https://files.test/files/public_item_01/view?tracking=PRIVATE_SOURCE')">Copy link</button>`);
      return;
    }
    res.end('<!doctype html><body>' + Array.from({ length: 70 }, (_, i) => `<button>Action ${i}</button>`).join('')
      + '<p><button id="target" onclick="this.textContent=\'TARGET_CLICKED\'">Late target</button>'
      + '<button onclick="document.getElementById(\'target\').style.marginLeft=\'200px\'">Reflow</button></p>'
      + '<label>Selected calendar<input type="checkbox" checked value="PRIVATE_CHECK_VALUE"></label>'
      + '<label>Clipped calendar<input style="position:absolute;width:1px;height:1px;opacity:0" type="checkbox" checked value="PRIVATE_CLIPPED_VALUE"><textarea hidden>PRIVATE_LABEL_DRAFT</textarea></label>'
      + '<p><input type="checkbox" checked aria-labelledby="painted-label" style="opacity:0;width:20px;height:20px"><span id="painted-label">Painted calendar</span></p>'
      + '<input type="checkbox" checked aria-label="Native overlay" style="opacity:0;width:20px;height:20px">'
      + '<label id="calendar-label">Calendar choice</label><div role="combobox" aria-labelledby="calendar-label">Current calendar</div>'
      + '<div role="option" aria-selected="false">Work</div><button>Duplicate</button><button>Duplicate</button>'
      + '<label>Start date<input value="2030-05-12"></label><label>Start time<input value="12:00"></label>'
      + '<label>Duplicate field<input value="one"></label><label>Duplicate field<input value="two"></label>'
      + '<div hidden><label>Hidden field<input value="PRIVATE_HIDDEN"></label></div>'
      + '<div role="combobox" contenteditable="true" aria-label="Editable choice">PRIVATE_DRAFT_VALUE</div></body>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const dependencies = await loadVisualDependencies({ install: false });
  const browser = new ExtensionVisualBrowser({ dependencies, store: { directory, async prepare() {}, async read() {}, async write() {}, close() {} },
    origins: [origin, 'https://files.test'], policy: createVisualOriginPolicy({ origins: [origin, 'https://files.test'], allowLoopback: true }),
    observationMode: 'text', semanticControls: true, fieldCheckPolicy: { origins: [origin], labels: ['Start date', 'Start time', 'Duplicate field', 'Hidden field'] },
    referenceRoutes: [{ origin: 'https://files.test', prefix: '/files/', suffix: '/view', selector: 'none' }], captureCopyLink: true,
    presentation: 'hidden', lease: { deadlineAt: Date.now() + 115_000 } });
  t.after(async () => { await browser.close().catch(() => browser.abort()); server.closeAllConnections();
    await new Promise(resolve => server.close(resolve)); await fs.rm(directory, { recursive: true, force: true }); });
  const ready = value => { assert.equal(value.state, 'ready', value.reason); return value; };
  let frame = ready(await browser.call('navigate', { url: origin }));
  assert.equal(frame.rowViewport, undefined);
  assert.equal(frame.controls.length, 40); assert.equal(frame.nextControlsOffset, 40);
  const later = ready(await browser.call('read-text', { controlOffset: 40 }));
  assert.ok(later.controls.some(c => c.label === 'Late target'));
  frame = ready(await browser.call('read-text', { controlQuery: 'Selected calendar' }));
  assert.equal(frame.controls.length, 1); assert.equal(frame.controls[0].role, 'checkbox'); assert.equal(frame.controls[0].checked, true);
  frame = ready(await browser.call('read-text', { controlQuery: 'Clipped calendar' }));
  assert.equal(frame.controls.length, 1); assert.equal(frame.controls[0].checked, true);
  frame = ready(await browser.call('click', { frameId: frame.frameId, x: frame.controls[0].x, y: frame.controls[0].y }));
  frame = ready(await browser.call('read-text', { controlQuery: 'Clipped calendar' }));
  assert.equal(frame.controls[0].checked, false, 'the visible native label toggles its clipped associated checkbox');
  frame = ready(await browser.call('read-text', { controlQuery: 'Native overlay' }));
  assert.equal(frame.controls.length, 1); assert.equal(frame.controls[0].checked, true);
  frame = ready(await browser.call('read-text', { controlQuery: 'Painted calendar' }));
  assert.equal(frame.controls.length, 1); assert.equal(frame.controls[0].checked, true);
  frame = ready(await browser.call('read-text', { controlQuery: 'Calendar choice' }));
  assert.equal(frame.controls[0].role, 'combobox');
  frame = ready(await browser.call('read-text', { controlQuery: 'Work' }));
  assert.equal(frame.controls[0].role, 'option'); assert.equal(frame.controls[0].selected, false);
  frame = ready(await browser.call('read-text', { controlQuery: 'Duplicate' }));
  assert.equal(frame.controls.filter(control => control.role === 'button').length, 2, 'duplicate labels must remain visibly ambiguous');
  const before = ready(await browser.call('read-text', { controlQuery: 'Late target' })).controls[0];
  frame = ready(await browser.call('read-text', { controlQuery: 'Reflow' }));
  ready(await browser.call('click', { frameId: frame.frameId, x: frame.controls[0].x, y: frame.controls[0].y }));
  frame = ready(await browser.call('read-text', { controlQuery: 'Late target' }));
  assert.notEqual(frame.controls[0].x, before.x, 'the recipe receives current geometry rather than a saved coordinate');
  frame = ready(await browser.call('click', { frameId: frame.frameId, x: before.x, y: before.y, expectedButtonLabel: 'Late target' }));
  assert.match(frame.text, /TARGET_CLICKED/);
  const check = (id, label, values) => ({ id, label, match: 'equals', values });
  frame = ready(await browser.call('read-text', { checks: [check('date', 'Start date', ['2030-05-12']),
    check('time', 'Start time', ['13:00']), check('duplicate', 'Duplicate field', ['one']), check('hidden', 'Hidden field', ['PRIVATE_HIDDEN'])] }));
  assert.deepEqual(frame.fieldChecks, [{ id: 'date', state: 'matches' }, { id: 'time', state: 'different' },
    { id: 'duplicate', state: 'ambiguous' }, { id: 'hidden', state: 'missing' }]);
  assert.doesNotMatch(JSON.stringify(frame), /2030-05-12|12:00|13:00|PRIVATE_HIDDEN/);
  assert.equal((await browser.call('read-text', { checks: [check('foreign', 'Password', ['x'])] })).reason, 'invalid_input');
  const opening = ready(await browser.call('navigate', { url: origin + '/password' }));
  assert.equal(opening.credentialContentOmitted, true);
  assert.match(opening.text, /Start date/u);
  assert.ok(opening.controls.some(control => control.label === 'Start date'));
  const blocked = await browser.call('read-text', { checks: [check('date', 'Start date', ['2030-05-12'])] });
  assert.equal(blocked.reason, 'manual_control_active', 'field comparisons retain their legacy refusal');
  assert.equal(blocked.authenticationDiagnostic, 'credential_form_visible');
  assert.equal((await browser.call('read-text', { controlMatch: { role: 'button', id: 'main-action' } })).reason,
    'manual_control_active', 'structural matching must refuse credential forms');
  frame = ready(await browser.call('read-text', { controlView: 'rows' }));
  assert.deepEqual(frame.controls, []);
  assert.equal(frame.rowViewport, undefined);
  ready(await browser.call('navigate', { url: origin + '/rows' }));
  frame = ready(await browser.call('read-text', { controlView: 'rows' }));
  assert.deepEqual(frame.controls.map(({ label, role, rowIndex, selected }) => ({ label, role, rowIndex, selected })), [
    { label: 'Одинаково', role: 'row', rowIndex: 1, selected: false },
    { label: 'Одинаково', role: 'row', rowIndex: 2, selected: true },
  ]);
  assert.doesNotMatch(JSON.stringify(frame), /UNRENDERED_DRAFT|UNRENDERED_ROW/u);
  frame = ready(await browser.call('read-text', { controlView: 'row-details' }));
  assert.equal(frame.rowDetails, true);
  assert.deepEqual(frame.controls.map(row => row.cells), [
    [{ column: 3, label: 'Owner', value: 'First owner' }, { column: 4, label: 'Size', value: '1 KB' }],
    [{ column: 3, label: 'Owner', value: 'Second owner' }, { column: 4, label: 'Size', value: '15 B' }],
  ]);
  assert.doesNotMatch(JSON.stringify(frame), /UNRENDERED_/u);
  for (let attempt = 0; attempt < 2; attempt++) {
    frame = ready(await browser.call('read-text', { controlQuery: 'Copy link' }));
    const [{ x, y }] = frame.controls;
    const result = ready(await browser.call('capture-copy-link', { frameId: frame.frameId, x, y }));
    assert.equal(result.kind, 'trelio.browser-copied-reference/v1');
    assert.equal(result.url, 'https://files.test/files/public_item_01/view');
    assert.equal((await browser.call('capture-copy-link', { frameId: frame.frameId, x, y })).reason, 'stale_frame');
  }
  ready(await browser.call('navigate', { url: origin + '/scroll-rows' }));
  frame = ready(await browser.call('read-text', { controlView: 'rows' }));
  assert.deepEqual(frame.rowViewport, { top: 0, remaining: 180, height: 60, rowCount: 8 });
  assert.equal(frame.scroll.down, false, 'the page stays fixed when its nested grid scrolls');
  const filtered = ready(await browser.call('read-text', { controlView: 'rows', controlQuery: 'Absence' }));
  assert.deepEqual(filtered.controls, []);
  assert.deepEqual(filtered.rowViewport, frame.rowViewport, 'geometry describes the source rather than its filtered result');
  frame = ready(await browser.call('read-text', { controlView: 'rows' }));
  const [{ x, y }] = frame.controls;
  ready(await browser.call('scroll', { frameId: frame.frameId, x, y, deltaY: 180 }));
  frame = ready(await browser.call('read-text', { controlView: 'rows' }));
  assert.deepEqual(frame.rowViewport, { top: 180, remaining: 0, height: 60, rowCount: 8 });
  assert.deepEqual(frame.controls.map(row => row.rowIndex), [7, 8]);
  ready(await browser.call('navigate', { url: origin + '/cards' }));
  const listArgs = { controlView: 'list-items', controlQuery: 'Discussion status:' };
  frame = ready(await browser.call('read-text', listArgs));
  assert.deepEqual(frame.controls.map(card => card.itemText), ['Body 1', 'Body 2', 'Body 3', 'Body 4', 'Body 5']);
  assert.equal(frame.nextControlsOffset, 5);
  frame = ready(await browser.call('read-text', { ...listArgs, controlOffset: frame.nextControlsOffset }));
  assert.deepEqual(frame.controls.map(card => card.itemText), ['Body 6']);
  assert.equal(frame.listViewport.top, 0);
  assert.equal(frame.text, '');
  assert.doesNotMatch(JSON.stringify(frame), /UNSENT_DRAFT|UNRENDERED_CARD|EXTERNAL_TO_QUERY/u);
  assert.equal(blocked.fieldChecks, undefined);
  assert.doesNotMatch(JSON.stringify(blocked), /2030-05-12|PRIVATE_PASSWORD/);
  assert.doesNotMatch(JSON.stringify(frame), /PRIVATE_CHECK_VALUE|PRIVATE_DRAFT_VALUE|PRIVATE_CLIPPED_VALUE|PRIVATE_LABEL_DRAFT/);

  ready(await browser.call('navigate', { url: origin + '/marked' }));
  const observeMarker = async controlMatch => ready(await browser.call('read-text', { controlMatch }));
  const markedClick = (observation, index = 0) => {
    const { x, y } = observation.controls[index];
    return browser.call('click', { frameId: observation.frameId, x, y });
  };
  for (const id of ['hidden-match', 'disabled-match']) {
    assert.deepEqual((await observeMarker({ role: 'button', id })).controls, []);
  }
  const duplicate = await observeMarker({ role: 'button', className: 'common-action' });
  assert.equal(duplicate.controls.length, 2);
  assert.equal((await markedClick(duplicate)).reason, 'stale_frame');

  const main = await observeMarker({ role: 'button', id: 'main-action' });
  assert.deepEqual(main.controls.map(item => item.label), ['Ouvrir']);
  assert.equal(main.text, '');
  assert.doesNotMatch(JSON.stringify(main), /main-action|privateControlMatch|Unrelated rendered text/u);
  assert.equal((await browser.call('key', { frameId: main.frameId, key: 'Enter' })).reason, 'stale_frame');
  assert.match(ready(await markedClick(main)).text, /MAIN_CLICKED/u);
  assert.equal((await markedClick(main)).reason, 'stale_frame');

  const icon = await observeMarker({ role: 'menuitem', className: 'alternate', descendantClass: 'icon-open' });
  assert.deepEqual(icon.controls.map(item => item.label), ['開く']);
  assert.match(ready(await markedClick(icon)).text, /ICON_CLICKED/u);

  const hover = await observeMarker({ role: 'button', id: 'hover-target' });
  assert.equal((await markedClick(hover)).reason, 'stale_frame');
  assert.doesNotMatch(ready(await browser.call('read-text')).text, /UNSAFE_CLICK/u);
});
test('visible link handoff is generic, canonical and excludes credential/callback references', () => {
  for (const url of ['https://documents.example/contract.docx?download=1', 'https://social.example/post/123#section',
    'http://127.0.0.1:1234/document']) assert.equal(readableLinkUrl(url), url);
  for (const url of [null, '', 'javascript:alert(1)', 'data:text/plain,content', 'file:///private/source',
    'https://user:password@example.test/doc', 'https://example.test/doc?code=SECRET',
    'https://example.test/doc?access_token=SECRET', 'https://example.test/doc?%63ode=SECRET',
    'https://example.test/doc#id_token=SECRET', 'https://example.test/doc#/callback?state=SECRET',
    'https://example.test/doc?returnUrl=https%3A%2F%2Fexample.test%2Fcallback%3Fcode%3DSECRET',
    'https://example.test/doc?SAMLResponse=SECRET', 'https://example.test/' + 'x'.repeat(2048)]) {
    assert.equal(readableLinkUrl(url), null);
  }
  const link = { role: 'link', label: 'Original', x: 10, y: 20, url: 'https://documents.example/contract.docx' };
  assert.equal(validateTextResult({ ...sample(), controls: [link] }).controls[0].url, link.url);
  for (const change of [{ role: 'button' }, { url: null }, { url: 'https://example.test/doc?code=SECRET' },
    { url: 'https://documents.example:443/contract.docx' }, { href: 'https://other.example/' }]) {
    assert.throws(() => validateTextResult({ ...sample(), controls: [{ ...link, ...change }] }), /VISUAL_RESULT_INVALID/);
  }
  assert.equal(validateTextResult({ ...sample(), linkTargetsLimited: true }).linkTargetsLimited, true);
  assert.throws(() => validateTextResult({ ...sample(), linkTargetsLimited: false }), /VISUAL_RESULT_INVALID/);
  assert.throws(() => validateTextResult({ ...sample(), controls: Array.from({ length: 10 }, (_, i) => ({ ...link,
    url: 'https://documents.example/' + i + 'x'.repeat(1000) })) }), /VISUAL_RESULT_INVALID/);
});
test('only normal standalone observations expose paged DOM structure, never hidden form data', () => {
  const nodes = Array.from({ length: 41 }, (_, i) => ({
    localName: i ? 'button' : 'body', getAttribute: () => null, closest: () => null,
    matches(selector) { return selector === '*' || selector === this.localName; },
    getClientRects: () => [{}], getBoundingClientRect: () => ({ left: 0, right: 30, top: 0, bottom: 20 }),
    contains(node) { return this === node; },
  }));
  for (const node of nodes.slice(1)) node.parentElement = nodes[0];
  let handler, visits = 0;
  const context = vm.createContext({
    NodeFilter: { SHOW_ELEMENT: 1, SHOW_TEXT: 4 }, innerWidth: 1440, innerHeight: 1000,
    chrome: { runtime: { id: 'fixture', onMessage: { addListener(value) { handler = value; } } } },
    getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1' }),
    document: { body: nodes[0], querySelectorAll: () => [], elementFromPoint: () => nodes[1],
      createTreeWalker(root, filter) {
        visits++;
        const iterable = filter === 1 ? nodes.slice(1) : [{ textContent: 'Visible', parentElement: root }];
        let i = 0;
        return { currentNode: root, nextNode: () => iterable[i++] };
      } },
  });
  const read = (args = {}) => {
    let result;
    handler({ kind: 'read_rendered_text', domSelector: '*', ...args }, { id: 'fixture' },
      value => { result = structuredClone(value); });
    return result;
  };
  for (const [standalone, normal] of [[true, false], [false, true], [true, true]]) {
    vm.runInContext(buildTextObserverScript(true, true, null, true, standalone, null, false, normal), context);
    if (!standalone || !normal) assert.equal(read().error, 'invalid_input');
  }
  assert.equal(read({ privateDocument: true }).error, 'credential_form_visible');
  assert.equal(read({ privateValues: ['synthetic'] }).error, 'credential_form_visible');
  assert.equal(visits, 0);
  const first = read();
  assert.equal(first.nextOffset, 40);
  assert.equal(first.dom.length, 40);
  assert.deepEqual(first.dom[0], { index: 0, parent: null, tag: 'body', text: 'Visible' });
  assert.deepEqual(first.dom[1], { index: 1, parent: 0, tag: 'button', text: 'Visible', x: 15, y: 10 });
  const last = read({ offset: first.nextOffset });
  assert.deepEqual(last.dom, [{ index: 40, parent: 0, tag: 'button', text: 'Visible' }]);
  assert.equal(last.nextOffset, null);
  assert.equal(read({ domSelector: 'button' }).dom.length, 40);
  const result = { ...sample(), ...first };
  assert.equal(validateVisualCommandResult(result, 'read-dom', {}), result);
  assert.throws(() => validateTextResult(result), /VISUAL_RESULT_INVALID/);
  for (const change of [{ value: 'private' }, { tag: 'input' }, { parent: 40 }, { x: 1440, y: 1 }, { x: 0 }]) {
    const malformed = { ...sample(), ...last, dom: [{ ...last.dom[0], ...change }] };
    assert.throws(() => validateVisualCommandResult(malformed, 'read-dom', {}), /VISUAL_RESULT_INVALID/);
  }
});

test('DOM filters accept structural CSS only and reject value, history or code queries', () => {
  for (const selector of ['*', 'div#main', 'article .byline > a.author', '#editor>button.save.primary']) {
    assert.equal(validVisualArguments('read-dom', { selector, offset: 40 }), true);
  }
  for (const selector of [' ', 'a:visited', 'input[value]', 'button,script', 'a >', 'main + a', 'a '.repeat(9), 'p'.repeat(257)]) {
    assert.equal(validVisualArguments('read-dom', { selector }), false);
  }
  assert.equal(validVisualArguments('read-dom', { offset: 20_000 }), false);
});

test('the actual fixed observer does not read href without signed external-navigation opt-in', () => {
  let handler, result, hrefReads = 0;
  const anchor = { tagName: 'A', parentElement: null,
    get href() { hrefReads++; return 'https://documents.example/original.docx'; },
    getAttribute(name) { return name === 'aria-label' ? 'Original' : null; },
    closest() { return null; }, getClientRects() { return [{}]; },
    getBoundingClientRect() { return { left: 10, top: 10, right: 110, bottom: 30, width: 100, height: 20 }; },
    contains(value) { return value === this; } };
  const context = vm.createContext({ URL, URLSearchParams, TextEncoder, innerWidth: 1440, innerHeight: 900,
    NodeFilter: { SHOW_TEXT: 4 }, getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1' }),
    chrome: { runtime: { id: 'synthetic-extension', onMessage: { addListener(value) { handler = value; } } } },
    document: { title: 'Synthetic source', body: {}, createTreeWalker: () => ({ nextNode: () => null }),
      querySelectorAll: selector => selector.includes('input[type="password"]') ? [] : [anchor], elementFromPoint: () => anchor } });
  for (const includeTargets of [false, true]) {
    vm.runInContext(buildTextObserverScript(includeTargets), context);
    handler({ kind: 'read_rendered_text' }, { id: 'synthetic-extension' }, value => { result = value; });
    assert.equal(result.controls[0].url, includeTargets ? anchor.href : undefined);
    if (!includeTargets) assert.equal(hrefReads, 0, 'legacy observation must not even inspect the link destination');
  }
});
test('the isolated text observer keeps unlabelled coordinates and button labels in one observation', () => {
  let handler;
  const control = (tagName, x, fields = {}) => ({ tagName, parentElement: null,
    closest: () => null, getAttribute: name => name === 'aria-label' ? fields.label ?? null : null,
    getClientRects: () => [{}], contains: () => false,
    getBoundingClientRect: () => ({ left: x, right: x + 20, top: 20, bottom: 40, width: 20, height: 20 }),
    get value() { throw new Error('ordinary discovery must not even inspect field values'); }, ...fields });
  const query = control('INPUT', 120, { type: 'search' });
  const background = control('INPUT', 180, { type: 'text' });
  const readonly = control('INPUT', 220, { type: 'text', readOnly: true });
  const find = control('BUTTON', 260, { label: 'Search current panel' });
  const password = control('INPUT', 300, { type: 'password', value: 'PROTECTED_VALUE' });
  const page = { title: 'Search', body: {}, activeElement: find, createTreeWalker: () => ({ nextNode: () => null }),
    querySelectorAll: selector => selector.includes('input[type="password"]') ? [] : [query, background, readonly, find],
    elementFromPoint: x => ({ 130: query, 190: find, 230: readonly, 270: find })[x] };
  const context = vm.createContext({ TextEncoder, innerWidth: 1440, innerHeight: 900,
    NodeFilter: { SHOW_TEXT: 4 }, getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1' }),
    chrome: { runtime: { id: 'synthetic-extension', onMessage: { addListener(value) { handler = value; } } } }, document: page });
  vm.runInContext(buildTextObserverScript(false, true, null, true), context);
  const read = args => { let result;
    handler({ kind: 'read_rendered_text', ...args }, { id: 'synthetic-extension' }, value => { result = value; });
    return JSON.parse(JSON.stringify(result));
  };
  assert.deepEqual(read({}).controls, [{ role: 'button', label: 'Search current panel', x: 270, y: 30 }]);
  const options = { includeUnlabelledTextboxes: true };
  const observed = read(options);
  assert.deepEqual(observed.controls, [
    { role: 'textbox', label: '', x: 130, y: 30 },
    { role: 'button', label: 'Search current panel', x: 270, y: 30 },
  ]);
  page.activeElement = query;
  assert.equal(read(options).controls[0].focused, true);
  page.querySelectorAll = () => [password];
  assert.deepEqual(read(options), { error: 'credential_form_visible' });
  vm.runInContext(buildTextObserverScript(false, true, null, false, true), context);
  assert.deepEqual(read(options), { error: 'invalid_input' });
});

test('a reviewed password continuation binds the exact challenge even without a name', () => {
  let handler;
  const input = (overrides = {}) => ({ tagName: 'INPUT', type: 'text', value: '', autocomplete: '',
    parentElement: null, closest: () => null, contains: () => false,
    getAttribute: name => name === 'aria-label' ? '認証コード' : null,
    getClientRects: () => [{}], getBoundingClientRect: () =>
      ({ left: 10, top: 10, right: 110, bottom: 30, width: 100, height: 20 }), ...overrides });
  let box = input(), other, covered = false;
  const page = { title: 'Verification', body: {}, createTreeWalker: () => ({ nextNode: () => null }),
    querySelectorAll: selector => [box, other].filter(field => field && (!selector.includes('input[type="password"]')
      || field.type === 'password' || field.autocomplete === 'one-time-code')),
    elementFromPoint: () => covered ? null : box };
  const context = vm.createContext({ TextEncoder, crypto, innerWidth: 1440, innerHeight: 900,
    NodeFilter: { SHOW_TEXT: 4 }, getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1' }),
    chrome: { runtime: { id: 'fixture', onMessage: { addListener(value) { handler = value; } } } }, document: page });
  vm.runInContext(buildTextObserverScript(false, true, null, true, true), context);
  const send = message => {
    let response;
    handler(message, { id: 'fixture' }, value => { response = value; });
    return response;
  };
  const read = { kind: 'read_rendered_text', privateDocument: true };
  assert.equal(send(read).privateCode, undefined);
  const challenge = () => send({ ...read, passwordStep: 'previous-button' });
  const receipt = challenge().privateCode;
  assert.ok(receipt.id);
  const current = () => send({ kind: 'check-code-field', ...receipt });
  assert.equal(current(), true);
  // Cosmetic and compatible keyboard changes preserve the node. A password
  // or replacement with the same label cannot inherit its binding.
  box.type = 'tel';
  assert.equal(current(), true);
  box.type = 'password';
  assert.equal(current(), false);
  box = input();
  assert.equal(current(), false);
  // A center locator can now name an anonymous control. Its private
  // receipt is still tied to the same renderer object.
  box = input({ getAttribute: () => null });
  const anonymous = challenge();
  assert.equal(anonymous.controls[0].label, '');
  assert.ok(anonymous.privateCode.id);
  assert.equal(send({ kind: 'check-code-field', ...anonymous.privateCode }), true);
  box = input({ getAttribute: () => null });
  assert.equal(send({ kind: 'check-code-field', ...anonymous.privateCode }), false);
  for (const change of [{ disabled: true }, { readOnly: true }, { autocomplete: 'username' },
    { type: 'password' }, { value: 'already-filled' }]) {
    box = input(change);
    assert.equal(challenge().privateCode, undefined);
  }
  box = input();
  covered = true;
  assert.equal(challenge().privateCode, undefined);
  covered = false;
  for (other of [input(), input({ type: 'password' }), input({ type: 'tel', value: 'filled' })]) {
    assert.equal(challenge().privateCode, undefined);
  }
  other = input({ hidden: true });
  assert.ok(challenge().privateCode.id);

  // A challenge observed after the password binds all four cells,
  // including anonymous ones, as one receipt with no model-visible IDs.
  const cells = Array.from({ length: 4 }, (_, i) => input({
    isConnected: true, maxLength: 1, matches: () => false, getAttribute: () => null,
    getBoundingClientRect: () => ({ left: i * 50, top: 0, right: i * 50 + 40, bottom: 40, width: 40, height: 40 }),
  }));
  page.querySelectorAll = selector => selector.includes('input[type="password"]') ? [] : cells;
  page.elementFromPoint = x => cells[Math.floor(x / 50)];
  const split = challenge().privateCode;
  assert.equal(split.id.length, 4);
  assert.equal(send({ kind: 'check-code-field', ...split }), true);
  cells[3] = { ...cells[3] };
  assert.equal(send({ kind: 'check-code-field', ...split }), false);
  cells[1].value = '1';
  assert.equal(challenge().privateCode, undefined);
  // A partial echo cannot match the whole secret yet. It must already be
  // hidden when the site interrupted delivery after the second setter.
  cells[0].value = '0';
  page.createTreeWalker = () => {
    const nodes = ['Prefix 01', 'Try another method'].map(textContent => ({
      parentElement: { closest: () => null, getAttribute: () => null, getClientRects: () => [{}] }, textContent,
    }));
    return { nextNode: () => nodes.shift() };
  };
  assert.equal(send({ ...read, privateValues: ['0123'] }).text, 'Try another method');
});

test('isolated observer pages and metadata keep emoji whole using the packaged common policy', () => {
  let handler;
  const source = 'a'.repeat(5999) + '💗👍🏽👨‍👩‍👧‍👦🇷🇺' + 'z'.repeat(6100);
  const parent = { parentElement: null, closest: () => null, getAttribute: () => null,
    getClientRects: () => [{}] };
  const context = vm.createContext({ URL, URLSearchParams, TextEncoder,
    NodeFilter: { SHOW_TEXT: 4 }, getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1' }),
    chrome: { runtime: { id: 'synthetic-extension', onMessage: { addListener(value) { handler = value; } } } },
    document: { title: 't'.repeat(239) + '💗tail', body: {}, querySelectorAll: () => [],
      createTreeWalker() { let read = false; return { nextNode() {
        if (read) return null; read = true; return { textContent: source, parentElement: parent };
      } }; } } });
  // Execute exactly the same self-contained script that is written for Chrome,
  // without supplying lexical imports that the isolated world cannot capture.
  vm.runInContext(buildTextObserverScript(), context);
  const read = offset => { let result;
    handler({ kind: 'read_rendered_text', offset, includeControls: false }, { id: 'synthetic-extension' }, value => { result = value; });
    return result;
  };
  let offset = 0, rebuilt = '';
  for (;;) {
    const result = read(offset);
    assert.ok(result.text.isWellFormed()); assert.ok(result.title.isWellFormed());
    assert.ok(result.text.length <= 6000); assert.ok(result.title.length <= 240);
    rebuilt += result.text;
    if (result.nextOffset === null) break;
    assert.equal(result.nextOffset, offset + result.text.length);
    assert.ok(result.nextOffset > offset); offset = result.nextOffset;
  }
  assert.equal(rebuilt, source);
  assert.equal(read(6000).error, 'invalid_input');
  for (const key of ['title', 'text']) assert.throws(() => validateTextResult({ ...sample(), [key]: '\uD83D' }), /VISUAL_RESULT_INVALID/);
});

test('the normal reader joins split JSON without inserting breaks or exposing a reflected private value', () => {
  let handler;
  const parent = { localName: 'pre', parentElement: null, closest: () => null, getAttribute: () => null, getClientRects: () => [{}] };
  const chunks = ['{\n\t"key":"left  frag', 'ment"\n}'];
  const context = vm.createContext({ URL, URLSearchParams, TextEncoder,
    NodeFilter: { SHOW_TEXT: 4 }, getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1' }),
    chrome: { runtime: { id: 'fixture', onMessage: { addListener(value) { handler = value; } } } },
    document: { title: '', contentType: 'application/json', body: {}, querySelectorAll: () => [],
      createTreeWalker() {
        const nodes = chunks.map(textContent => ({ textContent, parentElement: parent }));
        return { nextNode: () => nodes.shift() };
      } } });
  vm.runInContext(buildTextObserverScript(true, true, null, true, true, null, false, true), context);
  const read = privateValues => {
    let result;
    handler({ kind: 'read_rendered_text', privateValues, includeControls: false },
      { id: 'fixture' }, value => { result = value; });
    return result.text;
  };
  assert.equal(read([]), chunks.join(''));
  assert.equal(read(['fragment']), '');
});

test('the isolated HTTP error reader pages every visible line and refuses protected documents', () => {
  let handler, hasPassword = false;
  const parent = { parentElement: null, closest: () => null, getAttribute: () => null,
    getClientRects: () => [{}] };
  const heading = 'La cause est affichée par le site. Retour prévu à 22 h 30.';
  const tail = '最後の行も表示されます。';
  const text = 'а'.repeat(5998 - heading.length) + '🕙' + ' details'.repeat(1300);
  const nodes = [
    { textContent: heading, parentElement: parent },
    { textContent: text, parentElement: parent },
    { textContent: 'HIDDEN_VALUE', parentElement: { ...parent, hidden: true } },
    { textContent: 'FORM_VALUE', parentElement: { ...parent, closest: () => ({}) } },
    { textContent: 'CALLBACK_SECRET', parentElement: parent },
    { textContent: tail, parentElement: parent },
  ];
  const context = vm.createContext({ URL, URLSearchParams, TextEncoder,
    location: { href: 'https://example.test/error#detail' },
    NodeFilter: { SHOW_TEXT: 4 }, getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1' }),
    chrome: { runtime: { id: 'synthetic-extension', onMessage: { addListener(value) { handler = value; } } } },
    document: { readyState: 'complete', body: {}, querySelectorAll: () => hasPassword ? [parent] : [],
      createTreeWalker() { let index = 0; return { nextNode: () => nodes[index++] ?? null }; } } });
  vm.runInContext(buildTextObserverScript(false, false, null, false, false, null, true), context);
  const read = (offset, fields = {}, sender = 'synthetic-extension') => {
    let result;
    handler({ kind: 'read_rendered_http_error', expectedUrl: 'https://example.test/error',
      offset, privateValues: ['CALLBACK_SECRET'], ...fields }, { id: sender },
    value => { result = JSON.parse(JSON.stringify(value)); });
    return result;
  };
  let offset = 0, rebuilt = '', pages = 0;
  for (;;) {
    const result = read(offset);
    assert.deepEqual(Object.keys(result), ['text', 'nextOffset', 'scanLimited']);
    assert.ok(result.text.length <= 6000 && result.text.isWellFormed());
    assert.equal(result.scanLimited, false);
    rebuilt += result.text;
    assert.ok(++pages < 10);
    if (result.nextOffset === null) break;
    assert.equal(result.nextOffset, offset + result.text.length);
    offset = result.nextOffset;
  }
  assert.ok(pages > 1);
  assert.equal(rebuilt, [heading, text, tail].join('\n'));
  assert.equal(read(0, { kind: 'read_rendered_text' }), undefined);
  assert.equal(read(0, {}, 'other-extension'), undefined);
  assert.deepEqual(read(0, { expectedUrl: 'https://example.test/other' }), { error: 'invalid_input' });
  assert.deepEqual(read(0, { privateDocument: true }), { error: 'credential_form_visible' });
  hasPassword = true;
  assert.deepEqual(read(0), { error: 'credential_form_visible' });
});
test('text crosses the actual typed MCP action handler without generic stdout truncation', async () => {
  const { handleToolCall } = await import('../host-runtime/scripts/trelio-remote-mcp.mjs');
  const { handleTrelioWorkspaceActionOperation } = await import('../host-runtime/scripts/trelio-local-context.mjs');
  const value = { ...sample(), nextControlsOffset: null, fieldChecks: [{ id: 'date', state: 'matches' }], text: 'Описание услуги '.repeat(350), controls: [
    { role: 'link', label: 'Original', x: 20, y: 30, url: 'https://documents.example/original.docx?download=1' }] };
  const result = await handleToolCall('https://example.test', 'continue_trelio_workspace_action', { schemaVersion: 1, operation: 'skill_run', parameters: { companyId: value.sessionId, skillId: 'synthetic-visual-fixture', releaseId: value.frameId, arguments: ['read-text'] } }, {
    workspaceActionOperation: (origin, args) => handleTrelioWorkspaceActionOperation(origin, args, { runBridge: async () => ({ stdout: JSON.stringify(value), stderr: '' }) }),
  });
  assert.equal(result.content.length, 1);
  assert.equal(JSON.parse(result.content[0].text).text, value.text);
  assert.deepEqual(JSON.parse(result.content[0].text).controls, value.controls);
  assert.deepEqual(JSON.parse(result.content[0].text).fieldChecks, value.fieldChecks);
  assert.doesNotMatch(result.content[0].text, /stdout|stderr|html/);
});

test('both closed variants cross MCP; default image mode rejects text commands before IO', async () => {
  const { parseVisualSkillOutput, visualMcpResult } = await import('../host-runtime/scripts/trelio-visual-result.mjs');
  assert.equal(parseVisualSkillOutput(JSON.stringify(sample())).kind, TEXT_KIND);
  assert.equal(visualMcpResult(sample()).content.length, 1);
  const redacted = { ...sample(), title: '', controls: [], scanLimited: true, credentialContentOmitted: true };
  const receipt = JSON.parse(visualMcpResult(parseVisualSkillOutput(JSON.stringify(redacted))).content[0].text);
  assert.equal(receipt.credentialContentOmitted, true);
  assert.equal(receipt.text, redacted.text);
  assert.match(receipt.instruction, /includes the form and its controls/u);
  assert.deepEqual(validateTextResult({ ...redacted, controls: sample().controls }).controls, sample().controls);
  const link = { role: 'link', label: 'Site', x: 20, y: 30, url: 'https://example.test/' };
  for (const change of [{ controls: [link] }, { title: 'Private title' }, { credentialContentOmitted: false }])
    assert.throws(() => validateTextResult({ ...redacted, ...change }), /VISUAL_RESULT_INVALID/);
  const escaped = { ...sample(), text: '\\'.repeat(6000), controls: Array.from({ length: 40 }, () => ({ role: 'button', label: '\\'.repeat(120), x: 20, y: 30 })) };
  assert.throws(() => visualMcpResult(escaped), /VISUAL_RESULT_INVALID/, 'the twice-serialized MCP envelope must also fit');
  assert.throws(() => parseVisualSkillOutput(JSON.stringify({ ...sample(), html: '<secret>' })), /VISUAL_RESULT_INVALID/);
  const { ExtensionVisualBrowser, visualExtensionManifest } = await import('../host-runtime/scripts/trelio-visual-extension-browser.mjs');
  const browser = new ExtensionVisualBrowser({ policy: {}, store: { close() {} }, lease: { deadlineAt: Date.now() + 1000 } });
  try { for (const op of ['read-text', 'submit', 'request-ready']) assert.equal((await browser.call(op)).reason, 'invalid_input'); }
  finally { await browser.close(); }
  assert.deepEqual(visualExtensionManifest(['https://example.test/*'], 1234).content_scripts[0].js, ['link-router.js', 'authentication.js', 'error-text-observer.js']);
  assert.deepEqual(visualExtensionManifest(['https://example.test/*'], 1234, 'text').content_scripts[0].js, ['link-router.js', 'authentication.js', 'text-observer.js']);
});

for (const standaloneBrowser of [true, false]) test(`${standaloneBrowser ? 'ordinary' : 'signed skill'} Chromium reads the same document while a credential form stays visible`, {
  skip: process.env.TRELIO_TEXT_NATIVE_TEST !== '1', timeout: 100_000,
}, async () => {
  const { ExtensionVisualBrowser } = await import('../host-runtime/scripts/trelio-visual-extension-browser.mjs');
  const { loadVisualDependencies } = await import('../host-runtime/scripts/trelio-visual-bootstrap.mjs');
  const { createVisualOriginPolicy } = await import('../host-runtime/scripts/trelio-visual-browser.mjs');
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'trelio-protected-text-')));
  const pageRequests = [];
  let completed = false;
  const server = http.createServer((request, response) => {
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (request.url === '/status') { response.end(completed ? 'Work is ready' : 'Work is processing'); return; }
    if (request.url === '/favicon.ico') { response.writeHead(404).end(); return; }
    pageRequests.push(request.url);
    const secret = request.url === '/empty' ? '' : 'FIXTURE_CREDENTIAL';
    const fieldType = request.url === '/otp' ? 'autocomplete="one-time-code"' : 'type="password"';
    const label = `<label>FIXTURE_FORM_LABEL<input ${fieldType} value="${secret}"></label>`;
    const form = request.url === '/bare' ? label
      : `<form id="login">${label}<button>FIXTURE_FORM_BUTTON</button>
        <button type="button" onclick="this.textContent='Clicked safely'">Form details</button></form>
        <label>FIXTURE_ASSOCIATED_LABEL <input form="login" type="email"></label>`;
    response.end(`<!doctype html><title>FIXTURE_FORM_TITLE</title><h1 id="result">Work is processing</h1>
      ${form}<p>${secret}</p><p><span>${secret.slice(0, 8)}</span><span>${secret.slice(8)}</span></p>
      <button>Outside button</button>
      <script>
        if (location.pathname === '/filled') setInterval(async () => {
          const response = await fetch('/status');
          document.getElementById('result').textContent = await response.text();
        }, 100);
      </script>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const store = { directory, async read() { return null; }, async prepare() {}, async write() {}, close() {} };
  let browser, window;
  try {
    const dependencies = await loadVisualDependencies();
    browser = new ExtensionVisualBrowser({ dependencies, store, origins: [origin],
      policy: createVisualOriginPolicy({ origins: [origin], allowLoopback: true }), standaloneBrowser,
      observationMode: 'text', testHeadless: true, testWindowController: value => { window = value; },
      lease: { deadlineAt: Date.now() + 85_000 } });
    for (const route of ['/empty', '/otp', '/bare', '/filled']) {
      const navigation = await browser.call('navigate', { url: origin + route });
      for (const observation of [navigation, await browser.call('read-text'), await browser.call('screenshot')]) {
        assert.equal(observation.state, 'ready', observation.reason);
        assert.equal(observation.sessionId, navigation.sessionId);
        assert.match(observation.text, /Work is processing\nFIXTURE_FORM_LABEL/u);
        assert.match(observation.text, /Outside button/u);
        assert.doesNotMatch(JSON.stringify(observation), /FIXTURE_CREDENTIAL|FIXTURE_\b|\bCREDENTIAL\b/u);
        assert.equal(observation.title, '');
        assert.equal(observation.image, undefined);
        assert.equal(observation.credentialContentOmitted, true);
        assert.ok(observation.controls.some(control => control.role === 'textbox' && control.label === 'FIXTURE_FORM_LABEL'));
        if (route !== '/bare') assert.ok(observation.controls.some(control => control.label === 'FIXTURE_FORM_BUTTON'));
        assert.equal(observation.scanLimited, true);
      }
    }
    const before = await browser.call('read-text');
    const { x, y } = before.controls.find(control => control.label === 'Form details');
    const clicked = await browser.call('click', { frameId: before.frameId, x, y });
    assert.equal(clicked.state, 'ready', clicked.reason);
    assert.match(clicked.text, /Clicked safely/u);
    completed = true;
    const until = Date.now() + 30_000;
    let updated;
    do {
      updated = await browser.call('read-text');
      if (updated.text.includes('Work is ready')) break;
      await new Promise(resolve => setTimeout(resolve, 100));
    } while (Date.now() < until);
    assert.match(updated.text, /Work is ready/u);
    assert.match(updated.text, /Clicked safely/u);
    assert.equal(updated.sessionId, before.sessionId);
    assert.deepEqual(pageRequests, ['/empty', '/otp', '/bare', '/filled'], 'the work completed in the original document without a reload');
  } finally {
    try { await browser?.close(); }
    finally {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
      assert.equal(window?.running() ?? false, false, 'close leaves no owned Chromium process');
      await fs.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  }
});

// The fixture issues up to 13 paced navigations, clicks and submits. Include
// their maximum interval in the same fixed test lease as the browser work.
const textReaderPacingBudgetMs = 13 * 15_000;
test('native fixed text reader: read-only documents, paging, secrets, stale frame and manual gate', { skip: process.env.TRELIO_TEXT_NATIVE_TEST !== '1', timeout: 120_000 + textReaderPacingBudgetMs }, async t => {
  const directory = new URL('../host-runtime/scripts/', import.meta.url);
  const fixture = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'trelio-text-fixture-')));
  let received, window, externalRequests = 0;
  const externalServer = http.createServer((req, res) => {
    externalRequests++;
    if (req.url === '/redirect') { res.writeHead(302, { Location: '/contract' }); res.end(); return; }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end('<!doctype html><title>External contract</title><h1>EXTERNAL_CONTRACT_TEXT</h1><p>Linked document body</p>');
  });
  await new Promise(resolve => externalServer.listen(0, '127.0.0.1', resolve));
  const externalOrigin = `http://127.0.0.1:${externalServer.address().port}`;
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/submitted') received = url.searchParams.get('q');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (url.pathname === '/links') {
      res.end('<!doctype html><title>Link budget</title>' + Array.from({ length: 25 }, (_, i) =>
        `<a href="${externalOrigin}/long/${i}/${'x'.repeat(600)}">Long link ${i}</a> `).join(''));
      return;
    }
    res.end(`<!doctype html><title>Синтетическое объявление</title><body style="font:20px sans-serif"><h1>Объявление для проверки</h1><form action="/submitted"><input name="q" placeholder="Поиск" value="INPUT_SECRET"><button>Найти</button></form><a target="_blank" href="/detail">Подробности</a><a target="_blank" href="${externalOrigin}/redirect">Внешний договор</a><a href="${externalOrigin}/callback?code=URL_TOKEN_SECRET">Callback</a><a href="${externalOrigin}/#/callback?access_token=FRAGMENT_TOKEN_SECRET">Fragment callback</a><a hidden href="${externalOrigin}/HIDDEN_URL_SECRET">Hidden URL</a><div hidden>HIDDEN_SECRET</div><script>const secret='SCRIPT_SECRET';</script><label>Комментарий<textarea>TEXTAREA_SECRET</textarea></label><div contenteditable="plaintext-only" role="textbox" aria-label="Текст сообщения">DRAFT_SECRET</div><input type="password" hidden value="HIDDEN_PASSWORD_SECRET">${url.pathname === '/password' ? '<input type="password" value="PASSWORD_SECRET">' : ''}${url.pathname === '/otp' ? '<input autocomplete="ONE-TIME-CODE" value="OTP_SECRET">' : ''}${url.pathname === '/readonly' ? readonlyDocumentFixture() : ''}<p>Редкая фраза: проверка фильтра</p>${url.pathname === '/long' ? '<div>' + 'Длинное описание '.repeat(800) + '</div>' : ''}${Array.from({ length: 200 }, (_, i) => `<p>Строка ${i} – ${'Описание услуги '.repeat(5)}</p>`).join('')}</body>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const { ExtensionVisualBrowser } = await import(new URL('trelio-visual-extension-browser.mjs', directory));
  const { loadVisualDependencies } = await import(new URL('trelio-visual-bootstrap.mjs', directory));
  const { createVisualOriginPolicy } = await import(new URL('trelio-visual-browser.mjs', directory));
  const dependencies = await loadVisualDependencies();
  const browser = new ExtensionVisualBrowser({ dependencies, observationMode: 'text', externalNavigation: true, testWindowController: value => { window = value; }, store: { directory: fixture, async read() { return null; }, async prepare() {}, async write() {}, close() {} }, policy: createVisualOriginPolicy({ origins: [origin], externalNavigation: true, allowLoopback: true }), origins: [origin], lease: { deadlineAt: Date.now() + 100_000 + textReaderPacingBudgetMs }, testHeadless: process.env.TRELIO_TEXT_HEADED !== '1' });
  // Report process cleanup separately. A failure must still close both
  // fixture listeners and leave the browser operation's error visible.
  t.after(() => assert.equal(window?.running() ?? false, false, 'close leaves no owned browser process or tabs'));
  const nativeCall = browser.call.bind(browser);
  const focus = () => process.platform === 'darwin' && process.env.TRELIO_TEXT_HEADED === '1' ? execFileSync('/usr/bin/lsappinfo', ['front'], { encoding: 'utf8' }).trim() : null;
  browser.call = async (operation, args) => {
    const before = focus(), value = await nativeCall(operation, args);
    if (before && ['click', 'key', 'type-text', 'scroll', 'read-text', 'screenshot', 'submit', 'request-ready'].includes(operation)) assert.equal(focus(), before, `${operation} must preserve OS foreground`);
    return value;
  };
  const ready = value => { assert.equal(value.state, 'ready', value.reason); return value; };
  const control = (frame, label) => { const c = frame.controls.find(c => c.label === label); assert.ok(c, `missing ${label}`); return { frameId: frame.frameId, x: c.x, y: c.y }; };
  try {
    ready(await browser.call('navigate', { url: origin }));
    const tabs = await window.tabs();
    assert.equal(tabs.maximum, 5); assert.equal(tabs.opened, 5);
    assert.equal(tabs.open, 5); assert.equal(tabs.actualOpen, 5, 'real Chromium popup overflow has been removed');
    if (focus()) await new Promise(resolve => setTimeout(resolve, 1200));
    let frame = ready(await browser.call('read-text'));
    assert.equal(frame.controls.find(c => c.label === 'Внешний договор')?.url, `${externalOrigin}/redirect`);
    assert.equal(externalRequests, 0, 'reading a source URL must not fetch or resolve its destination');
    const firstPageText = frame.text;
    assert.equal(frame.text.length, 6000); assert.ok(frame.nextOffset);
    assert.doesNotMatch(JSON.stringify(frame), /INPUT_SECRET|HIDDEN_SECRET|SCRIPT_SECRET|TEXTAREA_SECRET|DRAFT_SECRET|URL_TOKEN_SECRET|FRAGMENT_TOKEN_SECRET|HIDDEN_URL_SECRET/);
    const stale = frame.frameId;
    frame = ready(await browser.call('click', control(frame, 'Поиск')));
    frame = ready(await browser.call('key', { frameId: frame.frameId, key: process.platform === 'darwin' ? 'Meta+A' : 'Control+A' }));
    frame = ready(await browser.call('type-text', { frameId: frame.frameId, text: 'Русский ввод 123' }));
    frame = ready(await browser.call('submit', { action: 'key', frameId: frame.frameId, key: 'Enter' }));
    assert.equal(received, 'Русский ввод 123');
    assert.equal((await browser.call('submit', { action: 'navigate', url: `${origin}/detail` })).reason, 'request_not_reviewed');
    assert.equal((await browser.call('request-ready', { frameId: stale })).reason, 'stale_frame');
    frame = ready(await browser.call('request-ready', { frameId: frame.frameId }));
    frame = ready(await browser.call('submit', { action: 'navigate', url: `${origin}/detail` }));
    assert.equal((await browser.call('click', { frameId: stale, x: 10, y: 10 })).reason, 'stale_frame');
    frame = ready(await browser.call('read-text', { query: 'Редкая фраза' }));
    assert.match(frame.text, /Редкая фраза: проверка фильтра/);
    const filtered = ready(await browser.call('read-text', { query: 'Редкая фраза', includeControls: false }));
    assert.deepEqual(filtered.controls, []);
    assert.equal((await browser.call('read-text', { query: 'x'.repeat(121) })).reason, 'invalid_input');
    frame = ready(await browser.call('read-text', { offset: 6000 }));
    assert.equal(frame.text.length, 6000); assert.notEqual(frame.text, firstPageText);
    assert.equal(frame.nextOffset, 12000);
    frame = ready(await browser.call('click', control(frame, 'Подробности')));
    assert.equal(frame.kind, TEXT_KIND);
    ready(await browser.call('screenshot'));
    frame = ready(await browser.call('navigate', { url: `${origin}/long` }));
    frame = ready(await browser.call('read-text', { offset: 6000, includeControls: false }));
    assert.match(frame.text, /Длинное описание/);
    assert.equal(frame.scanLimited, false, 'a long single text node remains pageable instead of losing its suffix');
    frame = ready(await browser.call('navigate', { url: `${origin}/links` }));
    frame = ready(await browser.call('read-text'));
    assert.equal(frame.linkTargetsLimited, true);
    assert.ok(frame.controls.some(c => c.url) && frame.controls.some(c => !c.url));
    for (const c of frame.controls.filter(c => c.url)) assert.ok(c.url.endsWith('x'.repeat(600)), 'targets are omitted whole, never shortened');
    assert.equal(externalRequests, 0, 'budget handling does not inspect external responses');
    // Read the whole rendered document in ordinary 6000-character pages. No
    // screenshot, page script, scrolling or model-supplied selector is used.
    frame = ready(await browser.call('navigate', { url: `${origin}/readonly` }));
    let documentText = '', pages = 0, offset = 0;
    do {
      frame = ready(await browser.call('read-text', { offset, includeControls: false }));
      assert.equal(frame.scanLimited, false);
      assert.doesNotMatch(JSON.stringify(frame), /[A-Z_]+_SECRET/);
      documentText += frame.text;
      assert.ok(++pages < 20, 'bounded pagination must make forward progress');
      if (frame.nextOffset !== null) assert.ok(frame.nextOffset > offset);
      offset = frame.nextOffset;
    } while (offset !== null);
    assert.ok(pages > 2, 'the read-only article must span several real text pages');
    for (const marker of ['READONLY_DOCUMENT_HEADING', 'READONLY_PARAGRAPH_START', 'выделенный текст', 'READONLY_TABLE_HEADER', 'READONLY_TABLE_CELL', 'READONLY_CASE_INSENSITIVE', 'READONLY_DOCUMENT_END']) assert.ok(documentText.includes(marker), `missing ${marker}`);
    assert.equal((documentText.match(/READONLY_DOCUMENT_END/gu) || []).length, 1);
    assert.ok(documentText.indexOf('READONLY_TABLE_HEADER') < documentText.indexOf('READONLY_TABLE_CELL'));
    frame = ready(await browser.call('navigate', { url: origin }));
    frame = ready(await browser.call('click', control(frame, 'Внешний договор')));
    frame = ready(await browser.call('read-text'));
    assert.match(frame.text, /EXTERNAL_CONTRACT_TEXT/);
    ready(await browser.call('navigate', { url: origin }));
    for (const route of ['/password', '/otp']) {
      const opening = ready(await browser.call('navigate', { url: origin + route }));
      const text = ready(await browser.call('read-text'));
      for (const page of [opening, text]) {
        assert.equal(page.credentialContentOmitted, true);
        assert.match(page.text, /Редкая фраза/u);
        assert.doesNotMatch(JSON.stringify(page), /(?:PASSWORD|OTP)_SECRET/u);
      }
    }
    assert.equal((await browser.call('setup', { url: origin })).state, 'manual_input_required');
    const manual = await browser.call('read-text');
    assert.equal(manual.reason, 'manual_control_active');
    assert.equal(manual.authenticationDiagnostic, undefined);
  } finally {
    try { await browser.close().catch(() => browser.abort()); }
    finally {
      server.closeAllConnections(); externalServer.closeAllConnections();
      await Promise.all([new Promise(resolve => server.close(resolve)), new Promise(resolve => externalServer.close(resolve))]);
      await fs.rm(fixture, { recursive: true, force: true });
    }
  }
});

test('native roleless HTML and SVG matches retain one exact hit-tested node through hover', {
  skip: process.env.TRELIO_TEXT_NATIVE_TEST !== '1', timeout: 155_000,
}, async t => {
  const { ExtensionVisualBrowser } = await import('../host-runtime/scripts/trelio-visual-extension-browser.mjs');
  const { loadVisualDependencies } = await import('../host-runtime/scripts/trelio-visual-bootstrap.mjs');
  const { createVisualOriginPolicy } = await import('../host-runtime/scripts/trelio-visual-browser.mjs');
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'rendered-marker-')));
  const server = http.createServer((request, response) => {
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    response.end(`<!doctype html><title>PRIVATE_PAGE_TITLE</title>
      <style>
        article { display: inline-block; vertical-align: top; width: 130px; height: 85px; margin-right: 10px; background: lightblue; }
        article > button { width: 100%; height: 60px; }
        g { fill: lightgreen; }
        text { fill: black; }
      </style>
      <article class="card-mark" data-private="PRIVATE_ATTRIBUTE" onclick="record('html')"><span class="active-flag">PRIVATE_ITEM_TEXT</span></article>
      <article class="collision-card"><span class="active-flag">Same marker A</span></article>
      <article class="collision-card"><span class="active-flag">Same marker B</span></article>
      <article class="action-card"><span class="active-flag">Independent action</span><button onclick="record('wrong')">Open</button></article>
      <svg width="740" height="155">
        <g class="map-mark" tabindex="0" onclick="record('svg')"><rect x="247" y="18" width="130" height="90"/>
          <text x="254" y="39" class="active-flag">PRIVATE_SVG_TEXT</text></g>
        <g class="replace-mark" onclick="record('wrong')" onmouseenter="replaceItem(this)"><rect x="405" y="18" width="130" height="90"/>
          <text x="411" y="39" class="active-flag">Replace</text></g>
        <g class="cover-mark" onclick="record('wrong')" onmouseenter="coverItem(this)"><rect x="563" y="18" width="130" height="90"/>
          <text x="569" y="39" class="active-flag">Cover</text></g>
      </svg>
      <p id="evidence"></p>
      ${request.url === '/password' ? '<label>Passphrase<input type="password" value="PRIVATE_PASSWORD"></label>' : ''}
      <script>
        const evidence = document.getElementById('evidence');
        function record(label) { evidence.append(' ' + label); }
        function replaceItem(element) {
          const clone = element.cloneNode(true);
          clone.removeAttribute('onmouseenter');
          element.replaceWith(clone);
          record('replaced');
        }
        function coverItem(element) {
          const box = element.getBoundingClientRect();
          const cover = document.createElement('div');
          cover.style.cssText = 'position:fixed;z-index:10;background:white';
          Object.assign(cover.style, { left: box.x+'px', top: box.y+'px', width: box.width+'px', height: box.height+'px' });
          cover.onclick = () => record('wrong');
          document.body.append(cover);
          record('covered');
        }
      </script>`);
  });
  let browser;
  t.after(async () => {
    await browser?.close().catch(() => browser.abort());
    if (server.listening) {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    }
    await fs.rm(directory, { recursive: true, force: true });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  browser = new ExtensionVisualBrowser({ dependencies: await loadVisualDependencies({ install: false }),
    store: { directory, async prepare() {}, async read() {}, async write() {}, close() {} },
    origins: [origin], policy: createVisualOriginPolicy({ origins: [origin], allowLoopback: true }),
    observationMode: 'text', semanticControls: true, presentation: 'hidden', lease: { deadlineAt: Date.now() + 135_000 } });
  const ready = frame => { assert.equal(frame.state, 'ready', frame.reason); return frame; };
  const observe = className => browser.call('read-text', { controlMatch: {
    role: 'rendered-item', className, descendantClass: 'active-flag',
  } });
  const click = frame => {
    const [{ x, y }] = frame.controls;
    return browser.call('click', { frameId: frame.frameId, x, y });
  };
  ready(await browser.call('navigate', { url: origin }));
  for (const [className, evidence] of [['card-mark', 'html'], ['map-mark', 'svg']]) {
    const observed = ready(await observe(className));
    assert.deepEqual(observed.controls, [{ role: 'rendered-item', label: '', x: observed.controls[0]?.x, y: observed.controls[0]?.y }]);
    assert.equal(observed.title, '');
    assert.equal(observed.text, '');
    assert.doesNotMatch(JSON.stringify(observed), /PRIVATE_|active-flag|card-mark|map-mark|privateControlMatch/u);
    assert.match(ready(await click(observed)).text, new RegExp(evidence, 'u'));
    assert.equal((await click(observed)).reason, 'stale_frame');
  }
  for (const className of ['collision-card', 'action-card']) {
    const observed = ready(await observe(className));
    assert.deepEqual(observed.controls, []);
    assert.equal(observed.scanLimited, false);
    assert.equal((await browser.call('click', { frameId: observed.frameId, x: 20, y: 20 })).reason, 'stale_frame');
  }
  for (const [className, hoverEvidence] of [['replace-mark', 'replaced'], ['cover-mark', 'covered']]) {
    const observed = ready(await observe(className));
    assert.equal(observed.controls.length, 1);
    assert.equal((await click(observed)).reason, 'stale_frame');
    const after = ready(await browser.call('read-text'));
    assert.match(after.text, new RegExp(hoverEvidence, 'u'));
    assert.doesNotMatch(after.text, /\bwrong\b/u);
  }
  ready(await browser.call('navigate', { url: origin + '/password' }));
  const blocked = await observe('card-mark');
  assert.equal(blocked.reason, 'manual_control_active');
  assert.equal(blocked.frameId, undefined);
  assert.doesNotMatch(JSON.stringify(blocked), /PRIVATE_PASSWORD/u);
});

test('native embedded click keeps its reviewed hit through centre shift and refuses displaced or replaced targets', {
  skip: process.env.TRELIO_TEXT_NATIVE_TEST !== '1', timeout: 40_000,
}, async t => {
  const { loadVisualDependencies, ensureVisualChromium } = await import('../host-runtime/scripts/trelio-visual-bootstrap.mjs');
  const panel = http.createServer((request, response) => {
    response.setHeader('content-type', 'text/html; charset=utf-8');
    response.end(`<!doctype html><meta charset="utf-8"><style>
      button { position:absolute; width:160px; height:85px; left:20px; top:25px; }
      #other { left:400px; }
      </style><button id="destination">Destination</button><button id="other">Other</button>
      <p id="witness"></p><script>
      const original = document.querySelector('#destination');
      const witness = document.querySelector('#witness');
      original.addEventListener('mouseenter', () => {
        switch (location.pathname) {
          case '/picker/inside':
            original.style.left = '55px';
            break;
          case '/picker/outside':
            original.style.left = '240px';
            break;
          case '/picker/replacement': {
            const replacement = original.cloneNode(true);
            replacement.addEventListener('click', () => witness.append(' WRONG'));
            original.replaceWith(replacement);
            break;
          }
          case '/picker/path-change':
            history.replaceState(null, '', '/picker/new-route');
            break;
        }
        witness.append(' HOVERED');
      }, { once: true });
      original.addEventListener('click', event => { if (event.isTrusted) witness.append(' CLICKED'); });
      </script>`);
  });
  const start = server => new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const stop = async server => {
    if (!server?.listening) return;
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  };
  let outer, browser;
  t.after(async () => {
    try { await browser?.close(); }
    finally { await Promise.all([stop(outer), stop(panel)]); }
  });

  await start(panel);
  const route = { origin: `http://127.0.0.1:${panel.address().port}`, pathPrefix: '/picker/' };
  outer = http.createServer((request, response) => {
    response.setHeader('content-type', 'text/html; charset=utf-8');
    const pathname = new URL(request.url, 'http://127.0.0.1').pathname;
    response.end(`<!doctype html><iframe style="margin:30px;width:650px;height:370px;border:3px solid"
      src="${route.origin}/picker${pathname}"></iframe>`);
  });
  await start(outer);
  const outerUrl = `http://127.0.0.1:${outer.address().port}`;
  const dependencies = await loadVisualDependencies({ install: false });
  // This fixture uses Chromium's own isolated worlds and mouse. The worker
  // suite separately checks the actual extension's signed route and dispatch.
  browser = await dependencies.chromium.launch({ executablePath: await ensureVisualChromium(dependencies), headless: true });
  const page = await browser.newPage();
  const cdp = await page.context().newCDPSession(page);
  const evaluate = async (contextId, func, ...args) => {
    const source = `(${func.toString()})(${args.map(item => JSON.stringify(item)).join(',')})`;
    const result = await cdp.send('Runtime.evaluate', { contextId, expression: source, returnByValue: true });
    assert.equal(result.exceptionDetails, undefined, result.exceptionDetails?.exception?.description);
    return result.result.value;
  };
  for (const mode of ['inside', 'outside', 'replacement', 'path-change']) {
    await page.mouse.move(1, 1);
    await page.goto(outerUrl + '/' + mode);
    const { frameTree } = await cdp.send('Page.getFrameTree');
    const world = async frameId => (await cdp.send('Page.createIsolatedWorld', { frameId, worldName: 'trelio embedded QA' })).executionContextId;
    const mainWorld = await world(frameTree.frame.id);
    const childWorld = await world(frameTree.childFrames[0].frame.id);
    const read = point => evaluate(childWorld, inspectEmbeddedControl, route, ['Destination'], point ?? null);
    const project = point => evaluate(mainWorld, projectEmbeddedControlPoint, route, point);
    const { control: reviewed } = await read();
    assert.ok(reviewed, mode);
    const point = { x: reviewed.x, y: reviewed.y };
    const screen = await project(point);
    await page.mouse.move(screen.x, screen.y);
    const witness = page.frameLocator('iframe').locator('#witness');
    assert.match(await witness.textContent(), /HOVERED/u, mode);
    const { control: live } = await read(point);
    if (mode === 'inside') {
      assert.notEqual((await read()).control.x, reviewed.x);
      assert.deepEqual(live, reviewed);
      assert.deepEqual(await project(point), screen);
      await page.mouse.down();
      await page.mouse.up();
      assert.match(await witness.textContent(), /CLICKED/u, mode);
    } else {
      if (mode === 'outside') assert.equal(live, null);
      else assert.notEqual(live.handle, reviewed.handle);
      assert.doesNotMatch(await witness.textContent(), /CLICKED|WRONG/u, mode);
    }
  }
});
