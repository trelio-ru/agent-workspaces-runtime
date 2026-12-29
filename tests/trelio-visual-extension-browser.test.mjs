import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { gunzipSync } from 'node:zlib';
import { createHash, randomUUID, X509Certificate } from 'node:crypto';
import { ExtensionVisualBrowser, visualLifecycleFailureEvidence, visualExtensionBootstrapPage, createVisualStartupFixtureTrace } from '../host-runtime/scripts/trelio-visual-extension-browser.mjs';
import { loadVisualDependencies } from '../host-runtime/scripts/trelio-visual-bootstrap.mjs';
import { createVisualOriginPolicy } from '../host-runtime/scripts/trelio-visual-browser.mjs';
import { createVisualControlServer, prepareStandaloneVisualSecret } from '../host-runtime/scripts/trelio-visual-session.mjs';
import { handleLocalMcpMessage } from '../host-runtime/scripts/trelio-remote-mcp.mjs';
import { standaloneProfileCatalogue, visualNamedProfileStorageScope, visualStandaloneStorageScope } from '../host-runtime/scripts/trelio-visual-store.mjs';
import { writePrivateJsonFile } from '../host-runtime/scripts/trelio-workspace.mjs';
import { visualMcpResult } from '../host-runtime/scripts/trelio-visual-result.mjs';
import { ownFixtureHttpServer } from './fixtures/visual-owned-http.mjs';
import { syntheticDocx, syntheticEpub } from './fixtures/visual-original-zips.mjs';
import { syntheticPng } from './fixtures/visual-test-png.mjs';
import vm from 'node:vm';

test('external applications wait for an agent choice in real Chromium without replaying the page', {
  skip: process.env.TRELIO_VISUAL_EXTENSION_TEST !== '1', timeout: 175_000,
}, async t => {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'visual-app-request-')));
  const server = http.createServer((request, response) => {
    response.setHeader('content-type', 'text/html; charset=utf-8');
    if (request.url === '/web') return response.end(`<!doctype html><p>WEB_DESTINATION</p>
      <button onclick="this.textContent += '!'; window.open('fippofixture://test/PRIVATE_POPUP')">Launch</button>`);
    if (request.url === '/redirect') {
      response.writeHead(302, { Location: 'fippofixture://app/PRIVATE_REDIRECT' });
      return response.end();
    }
    response.end(`<!doctype html><title>Launcher</title>
      <a target="_blank" href="fippofixture://app/PRIVATE_TARGET">Anchor</a>
      <button onclick="setTimeout(()=>location.href='fippofixture:PRIVATE_LOCATION',20)">Location</button>
      <button onclick="window.open('fippofixture://test/PRIVATE_POPUP')">Popup</button>
      <button onclick="const f=document.createElement('iframe');f.src='fippofixture:PRIVATE_FRAME';document.body.append(f)">Frame</button>
      <form id="compose" target="_blank" action="fippofixture:PRIVATE_FORM"><input type="hidden" name="body" value="PRIVATE_BODY"></form>
      <button onclick="document.getElementById('compose').submit()">Form</button>
      <a href="/redirect">Redirect</a>
      <a href="/web">Web</a>
      <p>Click count <span id="count">0</span></p>
      <script>document.addEventListener('click',()=>count.textContent=Number(count.textContent)+1)</script>`);
  });
  const listener = ownFixtureHttpServer(server, t.signal);
  let browser;
  try {
    await listener.listen();
    const origin = `http://127.0.0.1:${server.address().port}`;
    const dependencies = await loadVisualDependencies({ install: false });
    browser = new ExtensionVisualBrowser({ dependencies, store: { directory, async read() {},
      async prepare() {}, async write() {}, close() {} }, origins: [origin],
      policy: createVisualOriginPolicy({ origins: [origin], allowLoopback: true }), presentation: 'hidden',
      observationMode: 'text', semanticControls: true, lease: { deadlineAt: Date.now() + 150_000 } });
    t.signal.addEventListener('abort', () => browser?.abort(), { once: true });
    const click = async (frame, label) => {
      assert.equal(frame.state, 'ready', frame.reason);
      const control = frame.controls.find(control => control.label === label);
      assert.ok(control, label);
      return browser.call('click', { frameId: frame.frameId, x: control.x, y: control.y });
    };
    let view = await browser.call('navigate', { url: origin });
    let clicks = 0;
    // Exercise every cancellation and the next trusted browser click before
    // releasing a protocol to the desktop. On Linux even an unregistered
    // scheme can leave a native chooser above the page. A successful handoff
    // says nothing about whether the user has dismissed that chooser.
    for (const label of ['Anchor', 'Location', 'Popup', 'Frame', 'Form', 'Redirect']) {
      const card = await click(view, label);
      assert.equal(card.state, 'ready', card.reason);
      assert.match(card.text, /Protocol — fippofixture:/u, label);
      assert.ok(card.text.includes(origin));
      assert.doesNotMatch(JSON.stringify(card), /PRIVATE_/u);
      view = await click(card, 'Cancel (Escape)');
      if (label !== 'Anchor') clicks++;
      assert.match(view.text, new RegExp('Click count\\s+' + clicks), label);
      assert.equal((await click(card, 'Open once')).reason, 'stale_frame');
      view = await browser.call('read-text');
    }
    const web = await click(view, 'Web');
    assert.match(web.text, /WEB_DESTINATION/u);
    // Still release a real scripted popup in Chromium, on a fresh document.
    // The launcher marks each invocation so a replay is visible even if the
    // OS has no handler. Do not send a click through a possible native prompt.
    const launch = await click(web, 'Launch');
    assert.match(launch.text, /Protocol — fippofixture:/u);
    assert.ok(launch.text.includes(origin));
    assert.doesNotMatch(JSON.stringify(launch), /PRIVATE_/u);
    const returned = await click(launch, 'Open once');
    assert.equal(returned.controls.find(item => item.role === 'button')?.label, 'Launch!');
    assert.equal((await click(launch, 'Open once')).reason, 'stale_frame');
    const after = await browser.call('read-text');
    assert.equal(after.controls.find(item => item.role === 'button')?.label, 'Launch!');
  } finally {
    await browser?.close().catch(() => browser.abort());
    await listener.stop();
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test('signed hidden Chromium delivers a 680-row HTML table in one trusted paste', {
  skip: process.env.TRELIO_VISUAL_EXTENSION_TEST !== '1', timeout: 100_000,
}, async t => {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'visual-table-paste-')));
  const server = http.createServer((_request, response) => {
    response.setHeader('content-type', 'text/html; charset=utf-8');
    response.end(`<!doctype html><label>Grid <textarea></textarea></label><p id="receipt">Waiting</p>
      <script>
        const field = document.querySelector('textarea');
        let pastes = 0;
        field.addEventListener('paste', event => {
          event.preventDefault();
          const doc = new DOMParser().parseFromString(event.clipboardData.getData('text/html'), 'text/html');
          const cells = [...doc.querySelectorAll('td')].map(cell => cell.textContent);
          document.querySelector('#receipt').textContent =
            [++pastes, event.isTrusted, cells.length, cells.at(0), cells.at(-1)].join(' | ');
        });
      </script>`);
  });
  const listener = ownFixtureHttpServer(server, t.signal);
  let browser;
  try {
    await listener.listen();
    const origin = `http://127.0.0.1:${server.address().port}`;
    const dependencies = await loadVisualDependencies({ install: false });
    browser = new ExtensionVisualBrowser({ dependencies, store: { directory, async read() {},
      async prepare() {}, async write() {}, close() {} }, origins: [origin],
    policy: createVisualOriginPolicy({ origins: [origin], allowLoopback: true }), presentation: 'hidden',
    observationMode: 'text', semanticControls: true, tablePaste: true, lease: { deadlineAt: Date.now() + 85_000 } });
    t.signal.addEventListener('abort', () => browser.abort(), { once: true });
    const ready = frame => { assert.equal(frame.state, 'ready', frame.reason); return frame; };
    ready(await browser.call('navigate', { url: origin }));
    const frame = ready(await browser.call('read-text', { includeControls: true }));
    const grid = frame.controls.find(control => control.label === 'Grid');
    const focused = ready(await browser.call('click', { frameId: frame.frameId, x: grid.x, y: grid.y }));
    const html = '<table>' + Array.from({ length: 680 }, (_, row) =>
      '<tr>' + Array.from({ length: 11 }, (_, col) => `<td>r${row + 1}c${col + 1}</td>`).join('') + '</tr>').join('') + '</table>';
    const after = ready(await browser.call('paste-table', { frameId: focused.frameId, html }));
    assert.match(after.text, /1 \| true \| 7480 \| r1c1 \| r680c11/u);
  } finally {
    await browser?.close().catch(() => browser.abort());
    await listener.stop();
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('signed hidden Chromium opens a sheet menu through a fresh Alt+Shift+S frame and locates its unnamed focused field', {
  skip: process.env.TRELIO_VISUAL_EXTENSION_TEST !== '1', timeout: 100_000,
}, async t => {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'visual-sheet-menu-')));
  const server = http.createServer((_request, response) => {
    response.setHeader('content-type', 'text/html; charset=utf-8');
    response.end(`<!doctype html><p id="menu">Closed</p><span contenteditable="plaintext-only">private fixture name</span><input value="unfocused fixture value"><script>
      let opens = 0;
      document.addEventListener('keydown', event => {
        if (event.code !== 'KeyS') return;
        event.preventDefault();
        document.querySelector('#menu').textContent =
          [++opens, event.isTrusted, event.key, event.altKey, event.shiftKey, event.ctrlKey, event.metaKey].join(' / ');
        document.querySelector('[contenteditable]').focus();
      });
    </script>`);
  });
  const listener = ownFixtureHttpServer(server, t.signal);
  let browser;
  try {
    await listener.listen();
    const origin = `http://127.0.0.1:${server.address().port}`;
    const dependencies = await loadVisualDependencies({ install: false });
    browser = new ExtensionVisualBrowser({ dependencies, store: { directory, async read() {},
      async prepare() {}, async write() {}, close() {} }, origins: [origin],
    policy: createVisualOriginPolicy({ origins: [origin], allowLoopback: true }), presentation: 'hidden',
    observationMode: 'text', semanticControls: true, lease: { deadlineAt: Date.now() + 85_000 } });
    t.signal.addEventListener('abort', () => browser.abort(), { once: true });
    const frame = await browser.call('navigate', { url: origin });
    assert.equal(frame.state, 'ready', frame.reason);
    const action = { frameId: frame.frameId, key: 'Alt+Shift+S' };
    const after = await browser.call('key', action);
    assert.equal(after.state, 'ready', after.reason);
    assert.match(after.text, /1 \/ true \/ S \/ true \/ true \/ false \/ false/u);
    assert.equal((await browser.call('key', action)).reason, 'stale_frame');
    const observed = await browser.call('read-text', { includeControls: true });
    assert.equal(observed.state, 'ready', observed.reason);
    const namedOnlyByFocus = observed.controls.filter(control => control.label === '');
    assert.equal(namedOnlyByFocus.length, 1);
    assert.equal(namedOnlyByFocus[0].role, 'textbox');
    assert.equal(namedOnlyByFocus[0].focused, true);
    assert.doesNotMatch(JSON.stringify(observed), /(?:private fixture name|unfocused fixture value)/u);
  } finally {
    await browser?.close().catch(() => browser.abort());
    await listener.stop();
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('signed hidden Chromium can discover and use the unlabelled search field in an open document panel', {
  skip: process.env.TRELIO_VISUAL_EXTENSION_TEST !== '1', timeout: 100_000,
}, async t => {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'visual-unlabelled-search-')));
  const server = http.createServer((request, response) => {
    response.setHeader('content-type', 'text/html; charset=utf-8');
    if (request.url === '/login-form') {
      response.end('<input type="text"><input type="password" value="PASSWORD_FIXTURE">');
      return;
    }
    response.end(`<!doctype html><input type="search" value="OUTSIDE_VALUE"><button>Search</button>
      <main>Document top</main><dialog><form><input id="field" type="search" value="UNNAMED_INITIAL_VALUE">
      <button autofocus>Search this document</button>
      <input disabled value="DISABLED_VALUE"><input readonly value="READONLY_VALUE"><input hidden value="HIDDEN_VALUE">
      </form></dialog><script>
        const dialog = document.querySelector('dialog'), field = document.querySelector('#field');
        dialog.showModal();
        document.querySelector('form').addEventListener('submit', event => {
          event.preventDefault();
          if (event.isTrusted && field.value === 'IV-B') {
            dialog.close();
            document.querySelector('main').textContent = 'Requested section IV-B begins here.';
          }
        });
      </script>`);
  });
  const listener = ownFixtureHttpServer(server, t.signal);
  let browser;
  try {
    await listener.listen();
    const origin = `http://127.0.0.1:${server.address().port}`;
    const dependencies = await loadVisualDependencies({ install: false });
    browser = new ExtensionVisualBrowser({ dependencies, store: { directory, async read() {},
      async prepare() {}, async write() {}, close() {} }, origins: [origin],
    policy: createVisualOriginPolicy({ origins: [origin], allowLoopback: true }), presentation: 'hidden',
    observationMode: 'text', semanticControls: true, lease: { deadlineAt: Date.now() + 85_000 } });
    t.signal.addEventListener('abort', () => browser.abort(), { once: true });
    const ready = value => { assert.equal(value.state, 'ready', value.reason); return value; };
    const opening = ready(await browser.call('navigate', { url: origin }));
    assert.ok(opening.controls.some(control => control.label === 'Search this document'));
    assert.ok(!opening.controls.some(control => control.role === 'textbox' && !control.label));
    const findEditable = async () => {
      const observed = ready(await browser.call('read-text', { includeUnlabelledTextboxes: true }));
      const fields = observed.controls.filter(control => control.role === 'textbox' && !control.label);
      assert.equal(fields.length, 1, 'only the editable field in the active panel is actionable');
      assert.doesNotMatch(JSON.stringify(observed), /(?:UNNAMED_INITIAL|OUTSIDE|DISABLED|READONLY|HIDDEN)_VALUE/u);
      return { observed, field: fields[0] };
    };
    const { observed, field } = await findEditable();
    assert.equal(field.focused, undefined);
    ready(await browser.call('click', { frameId: observed.frameId, x: field.x, y: field.y }));
    const focused = await findEditable();
    assert.equal(focused.field.focused, true);
    let frame = ready(await browser.call('key', { frameId: focused.observed.frameId,
      key: process.platform === 'darwin' ? 'Meta+A' : 'Control+A' }));
    frame = ready(await browser.call('type-text', { frameId: frame.frameId, text: 'IV-B' }));
    frame = ready(await browser.call('submit', { action: 'key', key: 'Enter', frameId: frame.frameId }));
    assert.match(frame.text, /Requested section IV-B begins here\./u);
    ready(await browser.call('request-ready', { frameId: frame.frameId }));

    await browser.call('navigate', { url: `${origin}/login-form` });
    const blocked = await browser.call('read-text', { includeUnlabelledTextboxes: true });
    assert.equal(blocked.reason, 'manual_control_active');
    assert.equal(blocked.authenticationDiagnostic, 'credential_form_visible');
    assert.doesNotMatch(JSON.stringify(blocked), /PASSWORD_FIXTURE/u);
  } finally {
    await browser?.close().catch(() => browser.abort());
    await listener.stop();
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('standalone headless Chromium selects a native discount option and saves the intended amount once', {
  skip: process.env.TRELIO_VISUAL_EXTENSION_TEST !== '1', timeout: 140_000,
}, async t => {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'visual-native-select-')));
  const saves = [];
  const server = http.createServer((request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    if (url.pathname === '/save') {
      saves.push(Object.fromEntries(url.searchParams));
      response.setHeader('Content-Type', 'text/html; charset=utf-8');
      response.end('<!doctype html><p>Discount saved</p>'); return;
    }
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    // Keep the native dropdown, change-driven amount label and independent
    // submit from the real form. The save endpoint accepts only synthetic data.
    response.end(`<!doctype html><form action="/save">
      <label>Тип скидки <select name="kind">
        <option value="internal-percent">Процент</option>
        <option value="internal-fixed">Сумма в рублях</option>
        <optgroup label="Недоступно" disabled><option value="internal-archived">Архив</option></optgroup>
        <option hidden value="internal-hidden">Скрытый вариант</option>
      </select></label>
      <label><span id="currency">Скидка, %</span> <input type="number" name="amount" value="10"></label>
      <button>Сохранить</button>
      </form><p id="events">Ввод: 0. Изменение: 0.</p>
      <script>
        const form = document.forms[0], select = form.elements.kind;
        let inputs = 0, changes = 0;
        const renderEvents = () => document.querySelector('#events').textContent = 'Ввод: ' + inputs + '. Изменение: ' + changes + '.';
        select.addEventListener('input', () => { inputs++; renderEvents(); });
        select.addEventListener('change', () => {
          changes++; renderEvents();
          document.querySelector('#currency').textContent = select.value === 'internal-fixed' ? 'Скидка, ₽' : 'Скидка, %';
          form.elements.amount.value = '500';
        });
      </script>`);
  });
  const listener = ownFixtureHttpServer(server, t.signal);
  let browser;
  const ready = value => {
    assert.equal(value.state, 'ready', JSON.stringify({ state: value.state, reason: value.reason }));
    return value;
  };
  const selectControl = frame => frame.controls.find(control => control.label === 'Тип скидки');
  const action = (frame, control, optionIndex, optionLabel) => ({
    frameId: frame.frameId, x: control.x, y: control.y, optionIndex, optionLabel,
  });
  try {
    await listener.listen();
    const origin = `http://127.0.0.1:${server.address().port}`;
    const dependencies = await loadVisualDependencies({ install: false });
    const store = { directory, async read() {}, async prepare() {}, async write() {}, close() {} };
    browser = new ExtensionVisualBrowser({ dependencies, store, origins: [origin], standaloneBrowser: true,
      policy: createVisualOriginPolicy({ origins: [origin], allowLoopback: true }),
      presentation: 'hidden', observationMode: 'text', semanticControls: true, lease: { deadlineAt: Date.now() + 125_000 } });
    t.signal.addEventListener('abort', () => browser.abort(), { once: true });
    ready(await browser.call('navigate', { url: origin }));
    let frame = ready(await browser.call('read-text'));
    const dropdown = selectControl(frame);
    assert.deepEqual(dropdown.options, [
      { index: 0, label: 'Процент', selected: true, disabled: false },
      { index: 1, label: 'Сумма в рублях', selected: false, disabled: false },
      { index: 2, label: 'Архив', selected: false, disabled: true },
    ]);
    assert.doesNotMatch(JSON.stringify(frame.controls), /internal-/u);
    assert.equal((await browser.call('select-option', action(frame, dropdown, 2, 'Архив'))).reason, 'select_option_unavailable');
    frame = ready(await browser.call('read-text'));
    assert.equal((await browser.call('select-option', action(frame, selectControl(frame), 1, 'Другой вариант'))).reason, 'select_option_unavailable');
    frame = ready(await browser.call('read-text'));
    const selection = action(frame, selectControl(frame), 1, 'Сумма в рублях');
    frame = ready(await browser.call('select-option', selection));
    assert.equal(selectControl(frame).options[1].selected, true);
    assert.match(frame.text, /Ввод: 1\. Изменение: 1\./u);
    assert.deepEqual(saves, [], 'changing a native selector must not submit the form');
    assert.equal((await browser.call('select-option', selection)).reason, 'stale_frame');
    const amount = frame.controls.find(control => control.label === 'Скидка, ₽');
    frame = ready(await browser.call('click', { frameId: frame.frameId, x: amount.x, y: amount.y }));
    frame = ready(await browser.call('key', { frameId: frame.frameId, key: process.platform === 'darwin' ? 'Meta+A' : 'Control+A' }));
    frame = ready(await browser.call('type-text', { frameId: frame.frameId, text: '10000' }));
    frame = ready(await browser.call('read-text'));
    frame = ready(await browser.call('select-option', action(frame, selectControl(frame), 1, 'Сумма в рублях')));
    assert.match(frame.text, /Ввод: 1\. Изменение: 1\./u, 'selecting the current option must not reset the typed amount');
    const save = frame.controls.find(control => control.label === 'Сохранить');
    frame = ready(await browser.call('click', { frameId: frame.frameId, x: save.x, y: save.y }));
    assert.match((await browser.call('read-text')).text, /Discount saved/u);
    assert.deepEqual(saves, [{ kind: 'internal-fixed', amount: '10000' }]);
  } finally {
    try { await browser?.close(); }
    finally { await listener.stop(); await fs.rm(directory, { recursive: true, force: true }); }
  }
});

test('normal standalone Chromium reads rendered text documents from the first navigation', {
  skip: process.env.TRELIO_VISUAL_EXTENSION_TEST !== '1', timeout: 150_000,
}, async t => {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'visual-text-documents-')));
  const manifest = JSON.stringify({ version: '1.2.3', title: 'two  spaces', note: 'данные🦛'.repeat(1200) }, null, 2);
  const documents = new Map([
    ['/current', ['application/json; charset=utf-8', manifest]],
    ['/robots.txt', ['text/plain', 'User-agent: *\n\nDisallow: /internal']],
    ['/feed.xml', ['application/xml', '<feed><item>Visible entry</item></feed>']],
    ['/version.json', ['application/vnd.test+json', '{"detail":"available  now"}']],
    ['/file', ['application/json', '{"attachment":"unavailable"}']],
  ]);
  const requests = [];
  const listenerServer = http.createServer((request, response) => {
    const entry = documents.get(request.url);
    if (!entry) return response.writeHead(404).end();
    requests.push(request.url);
    response.setHeader('Content-Type', entry[0]);
    if (request.url === '/file') response.setHeader('Content-Disposition', 'attachment; filename=export.json');
    response.end(entry[1]);
  });
  const listener = ownFixtureHttpServer(listenerServer, t.signal);
  let browser;
  try {
    await listener.listen();
    const origin = `http://127.0.0.1:${listenerServer.address().port}`;
    const dependencies = await loadVisualDependencies({
      root: fileURLToPath(new URL('../host-runtime/scripts/visual-browser-dependencies/', import.meta.url)), install: false,
    });
    const store = { directory, async read() {}, async prepare() {}, async write() {}, close() {} };
    browser = new ExtensionVisualBrowser({ dependencies, store, origins: [origin], standaloneBrowser: true,
      policy: createVisualOriginPolicy({ origins: [origin], allowLoopback: true }), standaloneMode: 'normal',
      presentation: 'hidden', observationMode: 'text', semanticControls: true, lease: { deadlineAt: Date.now() + 135_000 } });
    t.signal.addEventListener('abort', () => browser.abort(), { once: true });
    const navigate = suffix => browser.call('navigate', { url: origin + suffix });
    const ready = value => {
      assert.equal(value.state, 'ready', JSON.stringify({ reason: value.reason, diagnostic: value.documentDiagnostic }));
      return value;
    };
    // No landing HTML page precedes the manifest. The same renderer supplies
    // the navigation screenshot, DOM view and every page of the JSON text.
    assert.ok(ready(await navigate('/current')).image);
    assert.ok(ready(await browser.call('read-dom', { selector: 'pre' })).dom.length);
    const first = ready(await browser.call('read-text'));
    assert.ok(first.nextOffset > 0);
    const last = ready(await browser.call('read-text', { offset: first.nextOffset }));
    assert.equal(last.nextOffset, null);
    assert.equal(first.text + last.text, manifest);
    ready(await navigate('/robots.txt'));
    assert.equal(ready(await browser.call('read-text')).text, documents.get('/robots.txt')[1]);
    ready(await navigate('/feed.xml'));
    assert.match(ready(await browser.call('read-text')).text, /Visible entry/u);
    ready(await navigate('/version.json'));
    assert.equal(ready(await browser.call('read-text')).text, documents.get('/version.json')[1]);
    const file = await navigate('/file');
    assert.equal(file.reason, 'document_blocked');
    assert.equal(file.text, undefined);
    assert.equal(file.image, undefined);
    assert.deepEqual(requests, [...documents.keys()]);
  } finally {
    try { await browser?.close(); }
    finally {
      await listener.stop();
      await fs.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  }
});

test('a blocked redirect leaves the browser open for a permitted read', {
  skip: process.env.TRELIO_VISUAL_EXTENSION_TEST !== '1', timeout: 180_000,
}, async t => {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'visual-blocked-redirect-')));
  let browser, entry, outside;
  let outsideRequests = 0;
  try {
    const outsideServer = http.createServer((_request, response) => {
      outsideRequests++;
      response.end('Outside the browser policy');
    });
    outside = ownFixtureHttpServer(outsideServer, t.signal);
    await outside.listen();
    const externalUrl = `http://127.0.0.1:${outsideServer.address().port}/`;
    const server = http.createServer((request, response) => {
      if (request.url === '/redirect') {
        response.writeHead(302, { Location: externalUrl });
        response.end();
        return;
      }
      response.setHeader('Content-Type', 'text/html');
      response.end('<!doctype html><p>Allowed recovery page</p>');
    });
    entry = ownFixtureHttpServer(server, t.signal);
    await entry.listen();
    const origin = `http://127.0.0.1:${server.address().port}`;
    const dependencies = await loadVisualDependencies({
      root: fileURLToPath(new URL('../host-runtime/scripts/visual-browser-dependencies/', import.meta.url)), install: false,
    });
    const store = { directory, async read() {}, async prepare() {}, async write() {}, close() {} };
    // The test covers navigation policy and the next committed document. Text
    // uses the same tab selection without depending on the host's compositor.
    browser = new ExtensionVisualBrowser({ dependencies, store, origins: [origin], presentation: 'hidden', observationMode: 'text',
      policy: createVisualOriginPolicy({ origins: [origin], allowLoopback: true }), lease: { deadlineAt: Date.now() + 100_000 } });
    t.signal.addEventListener('abort', () => browser.abort(), { once: true });

    // Chromium blocks the new destination before it can commit a document.
    // The failed observation must identify that policy refusal, while the
    // existing worker still accepts the next permitted read.
    const blocked = await browser.call('navigate', { url: origin + '/redirect' });
    assert.equal(blocked.state, 'error', 'the original redirect is refused');
    assert.equal(blocked.reason, 'navigation_origin_mismatch');
    const recovered = await browser.call('navigate', { url: origin + '/home' });
    assert.equal(recovered.state, 'ready', 'the permitted page loads in the original browser');
    assert.equal(recovered.sessionId, blocked.sessionId);
    assert.equal(outsideRequests, 0);
  } finally {
    try { await browser?.close(); }
    finally {
      await Promise.all([entry?.stop(), outside?.stop()]);
      await fs.rm(directory, { recursive: true, force: true });
    }
  }
});

for (const afterPassword of ['signed-in', 'verification-code', 'factor-choice', 'unmarked-code', 'split-code', 'split-centers', 'device-approval', 'account-links']) test(
  'native managed Secret binds redirected HTTPS login and password forms to separate one-use clicks: ' + afterPassword,
  { skip: process.env.TRELIO_VISUAL_EXTENSION_TEST !== '1', timeout: 180_000 }, async t => {
    const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'visual-native-secret-')));
    const keyFile = path.join(directory, 'fixture.key'), certFile = path.join(directory, 'fixture.pem');
    let browser, listener, redirectListener, controlListener;
    t.signal.addEventListener('abort', () => browser?.abort(), { once: true });
    const value = 'fixture-value-' + randomUUID(), passwordValue = 'fixture-password-' + randomUUID(), received = [];
    const device = afterPassword === 'device-approval';
    const unmarked = afterPassword === 'unmarked-code';
    const withNeighbor = afterPassword === 'split-centers';
    const split = withNeighbor || afterPassword === 'split-code';
    const factorChoice = afterPassword === 'factor-choice' || unmarked || split;
    const accountLinks = afterPassword === 'account-links';
    const sameDocument = factorChoice || device || accountLinks;
    let reportRequests = 0;
    const codeLabel = unmarked ? 'Введите код' : 'رمز التحقق';
    const approval = Promise.withResolvers(), arrived = Promise.withResolvers();
    // Both account selection paths reach the same form. Keep a hidden copy
    // and a different action in the fixture to exercise native targeting.
    const passwordForm = `<!doctype html><title>Fixture</title><p>${value}</p>
      <form method="post" action="/signed-in">
      <div hidden><input type="password" name="hidden-copy" value="untouched"></div>
      <input type="password" name="password" aria-label="Password">
      <button type="${sameDocument ? 'button' : 'submit'}" formaction="/wrong-continuation"
        style="position:absolute;left:30px;top:175px;width:170px;height:50px">Forgot password</button>
      <button type="submit" name="intent" value="continue"
        style="position:absolute;left:30px;top:100px;width:170px;height:50px">${sameDocument ? 'Continuar' : 'Continue'}</button></form>`;
    try {
      // A fresh loopback leaf per fixture, never a shared certificate,
      // trust-store mutation, public TLS exception or real credential.
      execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
        '-subj', '/CN=127.0.0.1', '-keyout', keyFile, '-out', certFile], { stdio: 'ignore', windowsHide: true, timeout: 30_000 });
      const [key, cert] = await Promise.all([fs.readFile(keyFile), fs.readFile(certFile)]);
      const spki = new X509Certificate(cert).publicKey.export({ type: 'spki', format: 'der' });
      const server = https.createServer({ key, cert }, (request, response) => {
        response.setHeader('Content-Type', 'text/html; charset=utf-8');
        if (request.url === '/approval') return approval.promise.then(() => response.end());
        if (request.url === '/account') return response.end(
          '<!doctype html><main>Verified on device</main><script>fetch("/arrived")</script>');
        if (request.url === '/arrived') { arrived.resolve(); return response.end(); }
        if (request.url === '/report') {
          reportRequests++;
          return response.end('<!doctype html><main>Report received</main>');
        }
        if (['/one-password', '/one-password?delayed'].includes(request.url)) {
          // No id, name or aria-label on either button. Only the painted
          // captions distinguish them. An input handler can enable the real
          // submit, repaint a secret and move focus to an unrelated action.
          response.end(`<!doctype html><form method="post" action="/combined">
            <input id="account" name="account"><input type="password" name="password">
            <input type="button" value="Помощь"><input type="submit" value="Вход">
            <input type="button" value="Mirror">
          </form><script>
            const submit = document.querySelector('input[type=submit]');
            submit.disabled = location.search === '?delayed';
            if (!submit.disabled) document.querySelector('form').onsubmit = async event => {
              // Combined login through the standalone MCP. Keep the same
              // URL, remove the form and leave just one link on screen.
              event.preventDefault();
              const form = event.currentTarget;
              const result = await fetch(form.action, { method: 'POST', body: new URLSearchParams(new FormData(form)) });
              document.body.innerHTML = await result.text() + '<a href="#summary">Summary</a>';
              document.querySelector('a').onclick = event => {
                event.preventDefault();
                document.body.textContent = 'Account summary';
              };
            };
            document.querySelector('input[type=password]').oninput = event => {
              submit.disabled = false;
              document.querySelector('input[value=Mirror]').value = event.target.value;
              document.querySelector('input[type=button]').focus();
            };
          </script>`);
          return;
        }
        if (request.url === '/combined' && request.method === 'POST') {
          let body = '';
          request.on('data', chunk => { body += chunk; });
          request.on('end', () => {
            const fields = new URLSearchParams(body);
            received.push(fields.get('account') === value && fields.get('password') === passwordValue);
            response.end('<!doctype html><p>Combined form received</p>');
          });
          return;
        }
        if (request.url === '/known-account' && request.method === 'GET') {
          // Model a same-document form update on protected input. Its own
          // mirrored value and title must stay private while the button moves.
          response.end(passwordForm.replace(`<p>${value}</p>`, '<p id="echo"></p>') + `<script>
            document.querySelector('[name=password]').addEventListener('input', event => {
              document.querySelector('#echo').textContent = event.currentTarget.value;
              document.title = event.currentTarget.value;
              document.querySelector('[name=intent]').style.top = '120px';
            });
          </script>`);
          return;
        }
        if (request.url === '/check' && request.method === 'POST') {
          let body = '';
          request.on('data', part => { body += part; });
          request.on('end', () => {
            received.push(new URLSearchParams(body).get('account') === value);
            response.end(passwordForm);
          });
          return;
        }
        if (request.url === '/verify' && request.method === 'POST') {
          let body = '';
          request.on('data', part => { body += part; });
          request.on('end', () => {
            received.push(new URLSearchParams(body).get('code') === '654321');
            response.end('<!doctype html><title>Fixture complete</title>');
          });
          return;
        }
        if (request.url === '/signed-in' && request.method === 'POST') {
          let body = '';
          request.on('data', part => { body += part; });
          request.on('end', () => {
            const fields = new URLSearchParams(body);
            received.push(fields.get('password') === passwordValue && fields.get('hidden-copy') === 'untouched'
              && fields.get('intent') === 'continue');
            response.end(afterPassword === 'signed-in'
              ? '<!doctype html><title>Fixture</title><p>VERIFIED AUTHENTICATED DOCUMENT</p>'
              : `<!doctype html><title>Private fixture</title><p>${passwordValue}</p>
                <div hidden><input type="password" value="hidden-private-value"></div>
                <input type="text" autocomplete="one-time-code" value="123456">`);
          });
          return;
        }
        if (request.url === '/wrong-continuation' && request.method === 'POST') {
          received.push(false);
          response.end('<!doctype html><title>Unexpected continuation</title>');
          return;
        }
        response.end(`<!doctype html><title>Fixture</title>
          <form action="/check" method="post">
            <label>Account <input name="account" type="text" required></label>
            <button style="position:absolute;left:30px;top:100px;width:170px;height:50px">Continue</button>
          </form><script>
            // Keep the credential-bearing document present through a delayed
            // SPA transition. The first guarded observation cannot reveal it.
            document.querySelector('form').addEventListener('submit', async event => {
              event.preventDefault();
              const form = event.currentTarget;
              const response = await fetch(form.action, { method: 'POST', body: new URLSearchParams(new FormData(form)) });
              const next = new DOMParser().parseFromString(await response.text(), 'text/html');
              setTimeout(() => {
                document.body.replaceChildren(...next.body.childNodes);
                if (!${sameDocument}) return;
                // Both credentials are submitted in one document. The next
                // screen changes the URL via history and echoes the password.
                // Its controls need independent observations even though
                // Chromium retains the loader that received both values.
                document.querySelector('form').onsubmit = async event => {
                  event.preventDefault();
                  const form = event.currentTarget;
                  const data = new FormData(form, event.submitter);
                  await fetch(form.action, { method: 'POST', body: new URLSearchParams(data) });
                  if (${accountLinks}) {
                    // Keep the actual login document and a copy of the password.
                    // A tab needs its JS handler, the final link must instead
                    // follow the destination without firing that handler.
                    const previous = form.querySelector('[type=submit]');
                    previous.type = 'button';
                    // Drop the login layout so this deliberately reused node
                    // stays visible without covering the new report selector.
                    previous.removeAttribute('style');
                    previous.textContent = 'Reused button';
                    document.body.innerHTML = '<p></p><button type="button">OK</button>' +
                      '<a href="#details"><span>Details</span></a>' +
                      '<a href="/report" download>Download</a>' +
                      '<a href="javascript:void(0)">Script</a>' +
                      '<form method="post" action="/wrong-continuation"><button>Submit again</button></form>' +
                      '<main></main>';
                    document.body.append(previous);
                    previous.onclick = () => fetch('/wrong-continuation', { method: 'POST' });
                    document.querySelector('p').textContent = data.get('password');
                    document.querySelector('button').onclick = event => event.target.remove();
                    document.querySelector('a').onclick = event => {
                      event.preventDefault();
                      history.pushState(null, '', '#details');
                      const main = document.querySelector('main');
                      main.innerHTML = '<select aria-label="Period"><option>May</option>' +
                        '<option value="private-june">June</option><option></option></select>' +
                        '<input type="button" value="Show"><output></output>';
                      const select = main.querySelector('select');
                      select.options[2].text = data.get('password');
                      let changes = 0;
                      select.onchange = () => changes++;
                      main.querySelector('input').onclick = () => {
                        if (changes !== 1 || select.value !== 'private-june') return;
                        main.querySelector('output').innerHTML = '<a href="/report">Open report</a>';
                        main.querySelector('a').onclick = event => event.preventDefault();
                      };
                    };
                    return;
                  }
                  history.pushState(null, '', '#challenge');
                  if (${device}) {
                    document.body.innerHTML = '<p>Check your phone</p><button type="button">Andere Option</button>';
                    await fetch('/approval');
                    location.replace('/account');
                    return;
                  }
                  document.body.innerHTML = '<p></p><input autocomplete="one-time-code" aria-label="SMS">' +
                    '<button type="button">Другой способ</button>' +
                    '<a href="/report">Pending link</a>' +
                    '<form method="post" action="/wrong-continuation"><button><span role="button">Submit again</span></button></form>';
                  document.querySelector('p').textContent = data.get('password');
                  document.querySelector('button').onclick = () => {
                    document.body.innerHTML = '<div role="button">認証アプリ</div>';
                    document.querySelector('div').onclick = () => {
                      // The alternate challenge has no autocomplete hint. A
                      // hidden template and an old password must not override
                      // the visible textbox. The marked case also has a
                      // visible unrelated input and must keep its priority.
                      history.pushState(null, '', '#verify');
                      document.body.innerHTML = '<input id="unrelated" ${unmarked ? 'hidden' : ''}>' +
                        '<input type="password" hidden>' +
                        '<input id="covered" autocomplete="one-time-code" style="opacity:0">' +
                        '<form dir="rtl" method="post" action="/verify">' +
                        '<input name="code" ${unmarked ? 'type="tel" autocomplete="off"' : 'autocomplete="one-time-code"'} aria-label="${codeLabel}">' +
                        '<button disabled>تأكيد</button></form>';
                      if (${split}) {
                        document.querySelector('#unrelated').hidden = ${!withNeighbor};
                        const form = document.querySelector('form');
                        form.dir = 'ltr';
                        form.querySelector('input').outerHTML = '<input maxlength="1" style="width:35px;margin:3px">'.repeat(6)
                          + '<input type="hidden" name="code">';
                        form.oninput = () => {
                          const value = [...form.querySelectorAll('[maxlength]')].map(el => el.value).join('');
                          form.elements.code.value = value;
                          form.querySelector('button').disabled = value.length !== 6;
                        };
                        return;
                      }
                      if (${unmarked}) fetch('/approval').then(() => {
                        // Translation and layout shift preserve this input.
                        // An old label or click point is no longer reliable.
                        const field = document.querySelector('[name=code]');
                        field.setAttribute('aria-label', 'Codice di verifica');
                        field.removeAttribute('autocomplete');
                        field.style.marginTop = '80px';
                        fetch('/arrived');
                      });
                      document.querySelector('form').oninput = event => {
                        document.querySelector('button').disabled = event.target.value.length !== 6;
                      };
                      if (${unmarked}) document.querySelector('form').onsubmit = async event => {
                        // The code has its own grant. Finishing verification
                        // can still leave the original login document alive.
                        event.preventDefault();
                        const data = new FormData(event.currentTarget);
                        await fetch('/verify', { method: 'POST', body: new URLSearchParams(data) });
                        document.body.innerHTML = '<p></p><a href="/report">Account</a>';
                        document.querySelector('p').textContent = data.get('code');
                      };
                    };
                  };
                };
              }, 1500);
            });
          </script>`);
      });
      listener = ownFixtureHttpServer(server, t.signal); await listener.listen();
      const origin = `https://127.0.0.1:${server.address().port}`;
      // A sign-in route may use a fragment. Chromium reports it separately
      // from Frame.url, while the selected tab carries the complete URL.
      const targetUrl = origin + '/login?flow=fixture-only#identifier';
      // A distinct HTTPS port is a distinct origin. The form's origin has
      // to be selected independently of the managed profile's launch site.
      const redirect = https.createServer({ key, cert }, (_request, response) => {
        response.writeHead(302, { Location: targetUrl });
        response.end();
      });
      redirectListener = ownFixtureHttpServer(redirect, t.signal); await redirectListener.listen();
      const siteOrigin = `https://127.0.0.1:${redirect.address().port}`;
      const entryUrl = siteOrigin + '/entry';
      const dependencies = await loadVisualDependencies({
        root: fileURLToPath(new URL('../host-runtime/scripts/visual-browser-dependencies/', import.meta.url)), install: false });
      const store = { directory, async read() {}, async prepare() {}, async write() {}, close() {} };
      const browserOptions = { dependencies, store, origins: [siteOrigin],
        presentation: 'hidden', externalNavigation: true,
        policy: createVisualOriginPolicy({ origins: [siteOrigin], externalNavigation: true, allowLoopback: true }),
        testTlsSpki: createHash('sha256').update(spki).digest('base64') };
      browser = new ExtensionVisualBrowser({ ...browserOptions, observationMode: 'text',
        ...(sameDocument && { standaloneBrowser: true, standaloneMode: device || accountLinks ? 'normal' : 'protected', semanticControls: true }),
        // The extra choices and verification each include the full native
        // dispatch interval, up to 15 seconds per action on this one lease.
        lease: { deadlineAt: Date.now() + (sameDocument ? 150_000 : 100_000) } });
      browser.enableBrowserSecrets();
      const token = createHash('sha256').update(randomUUID()).digest('hex');
      const control = createVisualControlServer({ token, dispatch: (...args) => browser.call(...args),
        secretDispatch: message => browser.secretBrowserCall(message) });
      controlListener = ownFixtureHttpServer(control, t.signal); await controlListener.listen();
      const request = (body, headers = {}) => fetch(`http://127.0.0.1:${control.address().port}/secret-browser`, {
        method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...headers },
        body: JSON.stringify(body),
      });
      let view = await browser.call('navigate', { url: entryUrl });
      assert.equal(view.state, 'ready', view.reason);
      assert.equal(await browser.call('secret-browser-bind', { targetUrl }).then(result => result.reason), 'invalid_input');
      const planFor = url => {
        const targetOrigin = new URL(url).origin;
        const targetUrlSha256 = createHash('sha256').update(url).digest('hex');
        return { operation: 'prepare', targetUrl: url, context: { deliveryMode: 'browser', executable: 'trelio-workspace',
          fieldKeys: ['login'], targetOrigin, targetUrlSha256, browserSteps: [{ targetOrigin, targetUrlSha256,
            fields: [{ fieldKey: 'login', accessibleName: 'Account' }] }] } };
      };
      // The initial URL is a valid grant target, but it is no longer the
      // actual document. No Secret may be requested for this stale plan.
      assert.deepEqual(await request(planFor(entryUrl)).then(response => response.json()),
        { state: 'refused', reasonCode: 'target_url_changed' });
      assert.deepEqual(received, []);
      const plan = planFor(targetUrl);
      const locator = { operation: 'observe', sessionId: view.sessionId, frameId: view.frameId, expectedOrigin: origin };
      assert.equal((await request(locator, { origin })).status, 403);
      assert.equal((await browser.call('secret-browser-observe', locator)).reason, 'invalid_input');
      assert.deepEqual(await request({ ...locator, expectedOrigin: null }).then(response => response.json()),
        { state: 'located', targetOrigin: origin });
      const observed = await request(locator).then(response => response.json());
      assert.match(observed.observedFrameSha256, /^[a-f0-9]{64}$/u);
      assert.notEqual(observed.targetUrlSha256, planFor(origin + '/login?flow=fixture-only').context.targetUrlSha256,
        'the committed fragment is part of the protected grant');
      assert.deepEqual(observed, {
        state: 'observed', targetOrigin: origin, targetUrlSha256: plan.context.targetUrlSha256,
        observedFrameSha256: observed.observedFrameSha256,
      });
      assert.deepEqual(await request({ ...locator, expectedOrigin: siteOrigin }).then(response => response.json()),
        { state: 'refused', reasonCode: 'target_origin_changed' });
      assert.deepEqual(await request({ ...locator, sessionId: randomUUID() }).then(response => response.json()),
        { state: 'refused', reasonCode: 'browser_unavailable' });
      assert.deepEqual(await request({ ...locator, frameId: randomUUID() }).then(response => response.json()),
        { state: 'refused', reasonCode: 'target_url_changed' });
      assert.equal((await request(plan, { origin })).status, 403, 'an ordinary web origin cannot open the private lane');
      assert.equal((await request(plan, { authorization: 'Bearer wrong' })).status, 403, 'only the original worker owner has the capability');
      const observation = { sessionId: view.sessionId, frameId: view.frameId };
      const wrong = { operation: 'prepare', observation, context: planFor(origin + '/wrong-path').context };
      assert.deepEqual(await request(wrong).then(response => response.json()),
        { state: 'refused', reasonCode: 'target_url_changed' });
      assert.deepEqual(await request(planFor(targetUrl.replace('#identifier', '#password'))).then(response => response.json()),
        { state: 'refused', reasonCode: 'target_url_changed' });
      // The trusted path can prepare against the observed digest without
      // putting the redirected URL into the calling plan or loopback result.
      const { state: _state, ...observedTarget } = observed;
      const context = { ...plan.context,
        browserSteps: [{ ...plan.context.browserSteps[0], ...observedTarget }] };
      // A full navigate to the same URL preserves the digest but replaces
      // the document. The old observation must be unusable even here.
      view = await browser.call('navigate', { url: entryUrl });
      assert.equal(view.state, 'ready', view.reason);
      assert.notEqual(view.frameId, observation.frameId);
      assert.deepEqual(await request({ operation: 'prepare', context, observation }).then(response => response.json()),
        { state: 'refused', reasonCode: 'target_url_changed' });
      const currentObservation = { sessionId: view.sessionId, frameId: view.frameId };
      assert.deepEqual(await request({ operation: 'prepare', context, observation: currentObservation }).then(response => response.json()),
        { state: 'refused', reasonCode: 'target_url_changed' });
      assert.deepEqual(await request({ ...plan, context }).then(response => response.json()),
        { state: 'refused', reasonCode: 'target_url_changed' });
      const current = await request({ ...locator, frameId: view.frameId }).then(response => response.json());
      assert.equal(current.targetUrlSha256, observed.targetUrlSha256);
      assert.notEqual(current.observedFrameSha256, observed.observedFrameSha256);
      assert.deepEqual(received, []);
      const freshContext = { ...context, browserSteps: [{ ...context.browserSteps[0], observedFrameSha256: current.observedFrameSha256 }] };
      const prepared = await request({ operation: 'prepare', context: freshContext, observation: currentObservation }).then(response => response.json());
      assert.equal(prepared.state, 'ready', prepared.reasonCode);
      const { handle } = prepared;
      const fill = { operation: 'fill', handle, secretValues: { login: value } };
      assert.deepEqual(await request(fill).then(response => response.json()), { outcome: 'succeeded' });
      assert.equal((await request(fill).then(response => response.json())).outcome, 'failed');
      await request({ operation: 'release', handle }).then(response => response.json());
      const filledAccount = await browser.call('read-text');
      assert.equal(filledAccount.state, 'ready', filledAccount.reason);
      assert.equal(filledAccount.credentialContentOmitted, true);
      const refreshedAccount = await browser.call('screenshot');
      assert.equal(refreshedAccount.state, 'ready', refreshedAccount.reason);
      assert.equal(refreshedAccount.credentialContentOmitted, true);
      assert.equal(refreshedAccount.image, undefined);
      assert.doesNotMatch(JSON.stringify(visualMcpResult(refreshedAccount)), /fixture-value-/u);
      assert.deepEqual(received, []);
      const [{ x, y }] = refreshedAccount.controls.filter(control => control.role === 'button' && control.label === 'Continue');
      const input = { frameId: refreshedAccount.frameId, x, y };
      const clicked = await browser.call('click', input);
      assert.deepEqual(clicked, { kind: 'trelio.visual-browser/v1', state: 'manual_input_required',
        reason: 'protected_password_ready', sessionId: view.sessionId, frameId: clicked.frameId, submitPoint: clicked.submitPoint });
      assert.notEqual(clicked.frameId, view.frameId);
      assert.doesNotMatch(JSON.stringify(clicked), new RegExp(value, 'u'));
      // The next form is observable while the prior value is still masked.
      const nextForm = await browser.call('read-text');
      assert.equal(nextForm.state, 'ready', nextForm.reason);
      assert.equal(nextForm.credentialContentOmitted, true);
      assert.doesNotMatch(JSON.stringify(visualMcpResult(nextForm)), /fixture-value-/u);
      assert.deepEqual(await request(locator).then(response => response.json()),
        { state: 'refused', reasonCode: 'target_url_changed' });
      assert.equal((await browser.call('click', input)).reason, 'stale_frame');
      assert.deepEqual(received, [true]);
      const emptyPassword = await browser.call('screenshot');
      assert.equal(emptyPassword.reason, 'protected_password_ready');
      const displayed = visualMcpResult(emptyPassword);
      assert.equal(displayed.content.length, 1, 'a protected password observation exposes no image');
      const receipt = JSON.parse(displayed.content[0].text);
      const passwordObservation = { sessionId: emptyPassword.sessionId, frameId: emptyPassword.frameId };
      const passwordBinding = await request({ operation: 'observe', ...passwordObservation, expectedOrigin: origin }).then(response => response.json());
      assert.equal(passwordBinding.state, 'observed');
      const passwordStep = {
        targetOrigin: origin, targetUrlSha256: passwordBinding.targetUrlSha256, observedFrameSha256: passwordBinding.observedFrameSha256,
        fields: receipt.passwordFields,
      };
      const passwordContext = { ...context, fieldKeys: ['password'], targetUrlSha256: passwordBinding.targetUrlSha256, browserSteps: [passwordStep] };
      const passwordPlan = { operation: 'prepare', context: passwordContext, observation: passwordObservation };
      // A credential-only observation never authorizes general input or a
      // different form. Native note and actual secrets still use the same lane.
      const passwordClick = { frameId: passwordObservation.frameId, ...emptyPassword.submitPoint };
      assert.equal((await browser.call('click', passwordClick)).reason, 'stale_frame');
      const wrongSelector = await request({ ...passwordPlan, context: { ...passwordContext,
        browserSteps: [{ ...passwordStep, fields: [{ fieldKey: 'password', selector: '#other' }] }],
      } }).then(response => response.json());
      assert.equal(wrongSelector.reasonCode, 'field_selector_invalid');
      const passwordPrepared = await request(passwordPlan).then(response => response.json());
      assert.equal(passwordPrepared.state, 'ready', passwordPrepared.reasonCode);
      const passwordHandle = passwordPrepared.handle;
      assert.deepEqual(await request({ operation: 'fill', handle: passwordHandle, secretValues: { password: passwordValue } }).then(response => response.json()), { outcome: 'succeeded' });
      await request({ operation: 'release', handle: passwordHandle }).then(response => response.json());
      const filledPassword = await browser.call('screenshot');
      assert.equal(filledPassword.state, 'ready', filledPassword.reason);
      assert.equal(filledPassword.credentialContentOmitted, true);
      assert.doesNotMatch(JSON.stringify(visualMcpResult(filledPassword)), /fixture-value-|fixture-password-/u);
      const signedIn = await browser.call('click', passwordClick);
      if (afterPassword === 'signed-in') {
        assert.equal(signedIn.state, 'ready', signedIn.reason);
        assert.match(signedIn.text, /VERIFIED AUTHENTICATED DOCUMENT/u);
      } else {
        for (const observed of [signedIn, await browser.call('screenshot'), await browser.call('read-text')]) {
          assert.equal(observed.state, 'ready', observed.reason);
          assert.equal(observed.credentialContentOmitted, true);
          const outcome = visualMcpResult(observed);
          assert.equal(outcome.content.length, 1);
          assert.doesNotMatch(outcome.content[0].text, /fixture-password|hidden-private-value|123456/u);
        }
      }
      assert.equal((await browser.call('click', passwordClick)).reason, 'stale_frame');
      assert.deepEqual(received, [true, true]);
      if (accountLinks) {
        const point = (view, label) => {
          assert.equal(view.state, 'ready', view.reason);
          assert.equal(view.credentialContentOmitted, true);
          assert.doesNotMatch(JSON.stringify(visualMcpResult(view)), /fixture-password|fixture-value|private-june|privateChoices|#details|\/report/u);
          const item = view.controls.find(entry => entry.label === label);
          assert.ok(item, label);
          return { frameId: view.frameId, x: item.x, y: item.y };
        };
        const read = () => browser.call('read-text');
        const dismiss = await browser.call('click', point(await read(), 'OK'));
        for (const label of ['Download', 'Script', 'Submit again', 'Reused button']) {
          assert.equal((await browser.call('click', point(dismiss, label))).state, 'error');
        }
        const open = point(dismiss, 'Details');
        const details = await browser.call('click', open);
        assert.equal((await browser.call('click', open)).reason, 'stale_frame');
        const dropdown = point(details, 'Period');
        const options = details.controls.find(item => item.role === 'select').options;
        assert.deepEqual(options.map(item => item.label), ['May', 'June']);
        assert.equal((await browser.call('select-option', { ...dropdown, optionIndex: 1, optionLabel: 'May' })).reason,
          'select_option_unavailable');
        const selection = { ...dropdown, optionIndex: options[1].index, optionLabel: options[1].label };
        const selected = await browser.call('select-option', selection);
        assert.equal((await browser.call('select-option', selection)).reason, 'stale_frame');
        const result = await browser.call('click', point(selected, 'Show'));
        const link = point(result, 'Open report');
        assert.equal(reportRequests, 0);
        assert.equal((await browser.call('follow-link', link)).state, 'ready');
        assert.match((await read()).text, /Report received/u);
        assert.equal((await browser.call('follow-link', link)).reason, 'stale_frame');
        assert.equal(reportRequests, 1);
        assert.deepEqual(received, [true, true]);
      }
      if (device) {
        // A phone approval is external. Keep the pending browser document
        // alive until the provider advances it, then read the result in
        // that very session. A click from the old challenge is now stale.
        const prompt = await browser.call('read-text');
        const alternative = prompt.controls.find(control => control.label === 'Andere Option');
        assert.ok(alternative);
        approval.resolve();
        await arrived.promise;
        const old = { frameId: prompt.frameId, x: alternative.x, y: alternative.y };
        assert.equal((await browser.call('click', old)).reason, 'stale_frame');
        const account = await browser.call('read-text');
        assert.equal(account.sessionId, prompt.sessionId);
        assert.match(account.text, /Verified on device/u);
        assert.deepEqual(received, [true, true]);
      }
      if (factorChoice) {
        const clickOn = (view, label) => {
          const point = view.controls.find(control => control.label === label);
          assert.ok(point, label);
          return { frameId: view.frameId, x: point.x, y: point.y };
        };
        const challenge = await browser.call('read-text');
        const guide = JSON.parse(visualMcpResult(challenge, { standaloneOperation: 'read-text' }).content[0].text);
        assert.match(guide.instruction, /secret-target.*visible sign-in choices.*device approval.*read-text.*offer manual sign-in/u);
        assert.ok(challenge.controls.some(control => control.label === 'SMS'));
        assert.doesNotMatch(JSON.stringify(challenge), /privateChoices|passwordStep|fixture-password|fixture-value/u);
        assert.equal((await browser.call('click', clickOn(challenge, 'Submit again'))).reason, 'credential_form_visible');
        assert.equal((await browser.call('follow-link', clickOn(challenge, 'Pending link'))).reason, 'credential_form_visible');
        assert.equal(reportRequests, 0);
        assert.equal((await browser.call('key', { frameId: challenge.frameId, key: 'Enter' })).state, 'error');
        const choose = clickOn(challenge, 'Другой способ');
        const choices = await browser.call('click', choose);
        assert.equal(choices.state, 'ready', choices.reason);
        assert.equal(choices.credentialContentOmitted, true);
        assert.equal((await browser.call('click', choose)).reason, 'stale_frame');
        assert.deepEqual(await request({ ...locator, frameId: choices.frameId }).then(r => r.json()),
          { state: 'refused', reasonCode: 'field_not_found' });
        const firstCode = await browser.call('click', clickOn(choices, '認証アプリ'));
        assert.equal(firstCode.state, 'ready', firstCode.reason);
        // A new read replaces the choice result even on the same SPA URL.
        // Use the new identity for both observation and protected delivery.
        const code = await browser.call('read-text');
        assert.notEqual(code.frameId, firstCode.frameId);
        assert.equal((await request({ ...locator, frameId: firstCode.frameId }).then(r => r.json())).reasonCode, 'target_url_changed');
        assert.equal(code.state, 'ready', code.reason);
        assert.equal(code.credentialContentOmitted, true);
        if (split) assert.equal(code.controls.filter(control => control.role === 'textbox').length, withNeighbor ? 7 : 6);
        else assert.ok(code.controls.some(control => control.label === codeLabel));
        assert.doesNotMatch(JSON.stringify(code), /privateCode|passwordStep|fixture-password|fixture-value/u);
        // This is a new grant against the new frame. A different target
        // must fail before any code is supplied, even in the same document.
        const codeObservation = { sessionId: code.sessionId, frameId: code.frameId };
        const target = await request({ ...locator, ...codeObservation }).then(r => r.json());
        assert.equal(target.state, 'observed', target.reasonCode);
        const prepareCode = field => request({ operation: 'prepare', observation: codeObservation,
          context: { ...context, fieldKeys: ['totp'], targetUrlSha256: target.targetUrlSha256,
            browserSteps: [{ targetOrigin: origin, targetUrlSha256: target.targetUrlSha256,
              observedFrameSha256: target.observedFrameSha256, fields: [{ fieldKey: 'totp', ...field }] }] },
        }).then(r => r.json());
        assert.equal((await prepareCode({ selector: '#unrelated' })).reasonCode, 'field_selector_invalid');
        assert.equal((await prepareCode({ selector: '#covered' })).reasonCode, 'field_selector_invalid');
        if (unmarked) {
          const named = await prepareCode({ accessibleName: codeLabel });
          assert.equal(named.state, 'ready', named.reasonCode);
          await request({ operation: 'release', handle: named.handle });
          approval.resolve();
          await arrived.promise;
          // Either existing locator can bind the original node; a name
          // need not also match the earlier renderer label or coordinates.
          const bySelector = await prepareCode({ selector: 'input[name="code"]' });
          assert.equal(bySelector.state, 'ready', bySelector.reasonCode);
          await request({ operation: 'release', handle: bySelector.handle });
        }
        let splitLocator = 'cells:6';
        if (withNeighbor) {
          assert.equal((await prepareCode({ selector: splitLocator })).state, 'refused');
          const edits = code.controls.filter(item => item.role === 'textbox');
          const row = edits.filter(item => item.y === edits.at(-1).y).sort((a, b) => a.x - b.x);
          assert.equal(row.length, 6);
          splitLocator = 'centers:' + code.width + 'x' + code.height + ':' + row.map(e => [e.x,e.y].join(',')).join(';');
        }
        const preparedCode = await prepareCode(split ? { selector: splitLocator }
          : { accessibleName: unmarked ? 'Codice di verifica' : codeLabel });
        assert.equal(preparedCode.state, 'ready', preparedCode.reasonCode);
        const codeHandle = preparedCode.handle;
        assert.deepEqual(await request({ operation: 'fill', handle: codeHandle,
          secretValues: { totp: '654321' } }).then(r => r.json()), { outcome: 'succeeded' });
        await request({ operation: 'release', handle: codeHandle }).then(r => r.json());
        const filledCode = await browser.call('read-text');
        assert.equal(filledCode.credentialContentOmitted, true);
        assert.doesNotMatch(JSON.stringify(filledCode), /654321|privateCode|fixture-password|fixture-value/u);
        assert.equal((await request({ ...locator, frameId: filledCode.frameId }).then(r => r.json())).state, 'refused');
        assert.deepEqual(received, [true, true]);
        const verify = clickOn(filledCode, 'تأكيد');
        assert.equal((await browser.call('click', verify)).state, 'ready');
        assert.equal((await browser.call('click', verify)).reason, 'stale_frame');
        assert.deepEqual(received, [true, true, true]);
        if (unmarked) {
          const account = await browser.call('read-text');
          assert.equal(account.credentialContentOmitted, true);
          assert.doesNotMatch(JSON.stringify(visualMcpResult(account)), /654321|fixture-password|\/report/u);
          const open = clickOn(account, 'Account');
          assert.equal((await browser.call('click', open)).state, 'ready');
          assert.match((await browser.call('read-text')).text, /Report received/u);
          assert.equal(reportRequests, 1);
          assert.deepEqual(received, [true, true, true]);
        }
      }
      if (afterPassword === 'signed-in') {
        // Exercise the standalone browser's image observation on a directly
        // opened password form, including its read after the protected fill.
        await browser.close();
        browser = new ExtensionVisualBrowser({ ...browserOptions, observationMode: 'image',
          lease: { deadlineAt: Date.now() + 35_000 } });
        browser.enableBrowserSecrets();
        const knownAccount = origin + '/known-account';
        const direct = await browser.call('navigate', { url: knownAccount });
        assert.equal(direct.state, 'ready', direct.reason);
        assert.equal(direct.credentialContentOmitted, true);
        assert.ok(direct.controls.some(control => control.role === 'textbox' && control.label === 'Password'));
        assert.doesNotMatch(JSON.stringify(visualMcpResult(direct)), /untouched|fixture-password/u);
        const observation = { sessionId: direct.sessionId, frameId: direct.frameId };
        const binding = await request({ operation: 'observe', ...observation, expectedOrigin: origin }).then(response => response.json());
        assert.equal(binding.state, 'observed');
        const directContext = { ...passwordContext, targetUrlSha256: binding.targetUrlSha256,
          browserSteps: [{ ...passwordStep, targetUrlSha256: binding.targetUrlSha256, observedFrameSha256: binding.observedFrameSha256,
            fields: [{ fieldKey: 'password', accessibleName: 'Password' }] }] };
        const plan = { operation: 'prepare', context: directContext, observation };
        const initialSubmit = direct.controls.find(control => control.role === 'button' && control.label === 'Continue');
        assert.deepEqual(received, [true, true], 'opening the known account dispatches no credential or submit');
        const prepared = await request(plan).then(response => response.json());
        assert.equal(prepared.state, 'ready', prepared.reasonCode);
        const { handle } = prepared;
        assert.deepEqual(await request({ operation: 'fill', handle, secretValues: { password: passwordValue } }).then(response => response.json()), { outcome: 'succeeded' });
        await request({ operation: 'release', handle }).then(response => response.json());
        const filledDirect = await browser.call('screenshot');
        assert.equal(filledDirect.state, 'ready', filledDirect.reason);
        assert.equal(filledDirect.credentialContentOmitted, true);
        assert.equal(filledDirect.image, undefined);
        assert.ok(filledDirect.controls.some(control => control.label === 'Password'));
        assert.doesNotMatch(JSON.stringify(visualMcpResult(filledDirect)), /fixture-value-|fixture-password-/u);
        assert.deepEqual(received, [true, true], 'observing the filled form dispatches no input');
        const liveSubmit = filledDirect.controls.find(control => control.role === 'button' && control.label === 'Continue');
        assert.notEqual(liveSubmit.y, initialSubmit.y, 'read-back uses the current button position');
        const click = { frameId: filledDirect.frameId, x: liveSubmit.x, y: liveSubmit.y };
        const verified = await browser.call('click', click);
        assert.equal(verified.state, 'ready', verified.reason);
        assert.equal(verified.image.mimeType, 'image/png');
        assert.equal((await browser.call('click', click)).reason, 'stale_frame');
        assert.deepEqual(received, [true, true, true], 'direct password flow adds exactly one submit');

        // Exercise both first-party profiles through the public browser read
        // and the private bridge path. All values belong to this TLS fixture.
        for (const mode of ['normal', 'protected']) {
          await browser.close();
          browser = new ExtensionVisualBrowser({ ...browserOptions, observationMode: 'text', standaloneBrowser: true,
            standaloneMode: mode, semanticControls: true, lease: { deadlineAt: Date.now() + 45_000 } });
          browser.enableBrowserSecrets();
          const owner = { kind: mode === 'normal' ? 'stdio' : 'codex', id: randomUUID() };
          // Unlike secret-target, an ordinary MCP click resolves the named
          // profile in the catalogue before dispatch to the active browser.
          const profileId = mode === 'normal'
            ? (await standaloneProfileCatalogue({ directory, origin, mode, name: 'Fixture' })).id : undefined;
          const ownerScope = visualStandaloneStorageScope({ origin, ...owner });
          const scope = profileId ? visualNamedProfileStorageScope({ origin, profileId }) : ownerScope;
          const bindingHash = createHash('sha256').update(JSON.stringify(profileId
            ? ['standalone-named-browser/v1', scope, ownerScope] : ['standalone-browser/v1', scope])).digest('hex');
          const active = path.join(directory, 'visual-browser', scope, 'active');
          await fs.mkdir(active, { recursive: true, mode: 0o700 });
          await writePrivateJsonFile(path.join(active, 'owner.json'), { schemaVersion: 1, token, pid: process.pid, scope,
            bindingHash, standaloneBrowser: true, deadlineAt: Date.now() + 45_000, port: control.address().port });
          const delayed = mode === 'protected';
          const page = await browser.call('navigate', { url: origin + '/one-password' + (delayed ? '?delayed' : '') });
          assert.equal(page.credentialContentOmitted, true, page.reason);
          const loginButton = control => control.role === 'button' && control.label === 'Вход';
          assert.equal(page.controls.some(loginButton), !delayed);
          assert.ok(page.controls.some(control => control.role === 'button' && control.label === 'Помощь'));
          const args = { sessionId: page.sessionId, frameId: page.frameId, url: origin };
          // Use the public MCP envelope and the actual client identity source.
          // The worker must still check the current HTTPS document after a
          // local syntax error. Neither check grants access to a credential.
          const callBrowser = async (operation, args) => {
            const codex = owner.kind === 'codex';
            const { result } = await handleLocalMcpMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call',
              params: { name: 'use_trelio_browser', ...(codex && { _meta: { threadId: owner.id } }),
                arguments: { operation, profileId, args } },
            }, { origin, browserProfileDirectory: directory, browserConnectionId: codex ? randomUUID() : owner.id,
              runBrowser: ({ operation, args }) => browser.call(operation, args),
              codexMcpRuntime: codex, clientInfo: { name: codex ? 'codex-mcp-client' : 'claude-code' } });
            return JSON.parse(result.content[0].text);
          };
          const lookup = args => callBrowser('secret-target', args);
          const malformed = await lookup({ ...args, url: origin + '/one-password' });
          assert.equal(malformed.reason, 'invalid_input');
          assert.match(malformed.instruction, /HTTPS origin only/u);
          assert.doesNotMatch(malformed.instruction, /one-password/u);
          assert.equal((await lookup({ ...args, url: siteOrigin })).reason, 'target_origin_changed');
          const result = await lookup(args);
          assert.equal(result.state, 'ready', result.reason);
          assert.match(result.instruction, /authenticator code.*accessibleName.*without submitSelector.*automatic submission/u);
          assert.doesNotMatch(JSON.stringify(result), /known-account|fixture-password/u);
          const { targetOrigin, targetUrlSha256, ...observation } = result.fippoTarget;
          const step = { targetOrigin, targetUrlSha256, observedFrameSha256: observation.observedFrameSha256,
            fields: [{ fieldKey: 'login', selector: '#account' }, { fieldKey: 'password', selector: 'input[type="password"]' }] };
          const context = { ...passwordContext, fieldKeys: ['login', 'password'], targetOrigin, targetUrlSha256, browserSteps: [step] };
          const settings = { origin, owner, observation, context, directory };
          await assert.rejects(prepareStandaloneVisualSecret({ ...settings, owner: { ...owner, id: randomUUID() } }),
            { reasonCode: 'browser_unavailable' });
          assert.equal((await request(planFor(knownAccount)).then(r => r.json())).state, 'refused');
          const session = await prepareStandaloneVisualSecret(settings);
          assert.deepEqual(await session.fill({ secretValues: { login: value, password: passwordValue } }), { outcome: 'succeeded' });
          await assert.rejects(session.fill({ secretValues: { password: passwordValue } }));
          await session.close();
          const masked = await browser.call('screenshot');
          assert.equal(masked.credentialContentOmitted, true);
          assert.equal(masked.image, undefined);
          assert.doesNotMatch(JSON.stringify(masked), /fixture-password|fixture-value/u);
          assert.ok(masked.controls.some(loginButton));
          if (mode === 'normal') assert.doesNotMatch(JSON.stringify(await browser.call('read-dom', {})), /fixture-password/u);
          const before = received.length;
          const action = delayed ? ['key', { frameId: page.frameId, key: 'Enter' }]
            : ['click', { frameId: page.frameId, name: 'Вход' }];
          const submitted = await browser.call(...action);
          assert.equal(submitted.state, 'ready', submitted.reason);
          assert.match((await browser.call('read-text')).text, /Combined form received/u);
          assert.equal((await browser.call(...action)).reason, 'stale_frame');
          if (!delayed) {
            const view = await callBrowser('read-text', { controlQuery: 'Summary' });
            assert.equal(view.credentialContentOmitted, true, view.reason);
            const [summary] = view.controls;
            assert.equal(summary.role, 'link');
            const point = { frameId: view.frameId, x: summary.x, y: summary.y };
            const result = await callBrowser('click', point);
            assert.equal(result.state, 'ready', result.reason);
            assert.match(result.text, /Account summary/u);
            assert.equal(result.credentialContentOmitted, true);
            assert.equal((await callBrowser('click', point)).reason, 'stale_frame');
          }
          assert.deepEqual(received.slice(before), [true]);
        }
      }
    } finally {
      approval.resolve();
      await controlListener?.stop(); await redirectListener?.stop(); await listener?.stop(); await browser?.close().catch(() => browser.abort());
      await fs.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  });

test('startup fixture trace retains a bounded closed history without lending identity or mutable state', () => {
  let time = 100;
  const trace = createVisualStartupFixtureTrace(() => time);
  trace.mark('browser_spawn'); time = 125.4;
  trace.mark('transport_connected'); trace.mark('PRIVATE_SOCKET_ERROR');
  assert.deepEqual(trace.snapshot(), [{ phase: 'browser_spawn', elapsedMs: 0 },
    { phase: 'transport_connected', elapsedMs: 25 }]);
  const exposed = trace.snapshot(); exposed[0].phase = 'PRIVATE'; exposed.push({ token: 'PRIVATE' });
  assert.equal(trace.snapshot().length, 2);
  assert.equal(trace.snapshot()[0].phase, 'browser_spawn');
  // An unbounded reconnect stream cannot grow memory or persisted evidence.
  // The trace observes the original launch and never runs a callback or timer.
  for (let i = 0; i < 100; i++) { time++; trace.mark('transport_closed'); }
  assert.equal(trace.snapshot().length, 32);
  time = 1_000_000; trace.mark('hello');
  assert.deepEqual(trace.snapshot().at(-1), { phase: 'hello', elapsedMs: 600_000 });
  time = NaN; trace.mark('ready');
  assert.equal(trace.snapshot().at(-1).phase, 'hello');
  assert.doesNotMatch(JSON.stringify(trace.snapshot()), /PRIVATE|token|error/u);
});

test('the same bootstrap page wakes its worker until acknowledgment with a bounded value-free message', async () => {
  const page = visualExtensionBootstrapPage();
  assert.match(page.url, /^chrome-extension:\/\/[a-p]{32}\/bootstrap\.html$/u);
  assert.equal(page.html, '<!doctype html><meta charset="utf-8"><script src="bootstrap.js" defer></script>');
  assert.doesNotMatch(page.html + page.script, /https?:|WebSocket|fetch|token|password|setInterval/u);
  for (const scenario of [
    { acknowledgeOn: 1, attempts: 1, delays: [] },
    { acknowledgeOn: 2, attempts: 2, delays: [150] },
    { acknowledgeOn: undefined, attempts: 5, delays: [150, 500, 1500, 4000] },
  ]) {
    const messages = [], delays = [];
    // Await the original async body and run the scheduled deadline steps
    // deterministically rather than relying on native timer latency.
    await vm.runInNewContext(page.script.replace(/^void /u, ''), {
      chrome: { runtime: { sendMessage: async message => {
        messages.push(JSON.parse(JSON.stringify(message)));
        if (messages.length === scenario.acknowledgeOn) return true;
        throw Error('synthetic unavailable receiver');
      } } },
      setTimeout: (callback, delay) => { delays.push(delay); queueMicrotask(callback); },
    });
    assert.deepEqual(messages, Array.from({ length: scenario.attempts }, () => ({ kind: 'trelio_visual_bootstrap' })));
    assert.deepEqual(delays, scenario.delays);
  }
});

test('lifecycle failure callbacks contain closed original errno/syscall only, never native errors or profile data', () => {
  const error = Object.assign(new Error('PRIVATE_ERROR_PROSE'), { code: 'EBUSY', syscall: 'rmdir',
    path: 'PRIVATE_PROFILE_PATH', cookie: 'PRIVATE_AUTH_VALUE', diagnostic: { causeCode: 'SECRET' } });
  assert.deepEqual(visualLifecycleFailureEvidence(error), { causeCode: 'EBUSY', ioOperation: 'rmdir' });
  assert.deepEqual(visualLifecycleFailureEvidence({ code: 'VISUAL_STORAGE_CONFLICT', syscall: 'UNKNOWN_PRIVATE_OP' }),
    { causeCode: 'UNKNOWN', storageCode: 'VISUAL_STORAGE_CONFLICT' });
  assert.deepEqual(visualLifecycleFailureEvidence({ code: 'operation_failed', syscall: 'PRIVATE_OP', message: 'PRIVATE' }),
    { causeCode: 'UNKNOWN', reason: 'operation_failed' });
  assert.doesNotMatch(JSON.stringify(visualLifecycleFailureEvidence(error)), /PRIVATE|SECRET|path|cookie|message|stack/u);
});

// Seven paced transitions per mode. Dialog answers remain part of the original
// action. Budget the production sampler's full range without changing the
// individual input, native-dialog, read-back or cleanup deadlines.
const dialogPacingBudgetMs = 7 * 15_000;
test('native site dialogs recover without replay in text/image modes and restored profiles deny notifications', { skip: process.env.TRELIO_VISUAL_EXTENSION_TEST !== '1', timeout: 180_000 + 2 * dialogPacingBudgetMs }, async t => {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'visual-native-dialog-')));
  const effects = [], promptAnswers = [], oversizedAnswers = [], pagedAnswers = [];
  let snapshot, browser, clickStarts = 0, unwantedNavigation = 0;
  t.signal.addEventListener('abort', () => browser?.abort(), { once: true });
  const server = http.createServer((request, response) => {
    const url = new URL(request.url, 'http://fixture.test');
    if (url.pathname === '/click-start') { clickStarts++; response.end(); return; }
    if (url.pathname === '/effect') { effects.push({ answer: url.searchParams.get('answer'), count: url.searchParams.get('count'), permission: url.searchParams.get('permission') }); response.end(); return; }
    if (url.pathname === '/prompt-effect') { promptAnswers.push(url.searchParams.get('answer')); response.end(); return; }
    if (url.pathname === '/oversized-effect') { oversizedAnswers.push(url.searchParams.get('answer')); response.end(); return; }
    if (url.pathname === '/paged-effect') { pagedAnswers.push(url.searchParams.get('answer')); response.end(); return; }
    if (url.pathname === '/discard-draft') unwantedNavigation++;
    const left = url.searchParams.get('layout') === 'offset' ? 220 : 20;
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    response.end(`<!doctype html><title>Native dialog fixture</title><body>
      <p>Notification state: <span id="permission"></span></p>
      <button style="position:absolute;left:${left}px;top:100px;width:300px;height:60px" onclick="
        window.clicks=(window.clicks||0)+1;
        navigator.sendBeacon('/click-start');
        const accepted=confirm('Synthetic confirm?');
        alert('Synthetic follow-up alert');
        fetch('/effect?answer='+accepted+'&amp;count='+window.clicks+'&amp;permission='+Notification.permission);
        document.getElementById('result').textContent='ORIGINAL_ACTION_FINISHED';">Open confirm</button>
      <p id="result" style="position:absolute;top:200px"></p>
      <button style="position:absolute;left:${left}px;top:300px;width:300px;height:60px" onclick="
        const answer=prompt('Draft name?','PRIVATE_DEFAULT');
        fetch('/prompt-effect?answer='+encodeURIComponent(answer));">Name draft</button>
      <button style="position:absolute;left:${left}px;top:380px;width:300px;height:55px" onclick="
        const answer=confirm('PRIVATE_OVERSIZED '.repeat(400));
        fetch('/oversized-effect?answer='+answer);">Show long confirmation</button>
      <button style="position:absolute;left:${left+320}px;top:380px;width:300px;height:55px" onclick="
        const answer=confirm(Array.from({length:50},(_,i)=>'Site line '+(i+1)+'.').join(String.fromCharCode(10)));
        fetch('/paged-effect?answer='+answer);">Show multiline confirmation</button>
      <button style="position:absolute;left:${left}px;top:455px;width:300px;height:60px" onclick="
        window.onbeforeunload=event=>{event.preventDefault();return 'unsaved';};
        document.getElementById('draft').textContent='UNSAVED_DRAFT_STILL_HERE';">Edit draft</button>
      <p id="draft" style="position:absolute;top:540px"></p>
      <!-- Reserve the row between the confirm result and the name prompt.
           The save control stays inside short viewports without covering
           either of the long confirmation controls. -->
      <button style="position:absolute;left:${left}px;top:232px;width:300px;height:55px" onclick="
        window.onbeforeunload=null;
        document.getElementById('draft').textContent='DRAFT_SAVED';">Save draft</button>
      <script>document.getElementById('permission').textContent=Notification.permission;</script>`);
  });
  const listener = ownFixtureHttpServer(server, t.signal); t.after(() => listener.stop()); await listener.listen();
  const origin = `http://127.0.0.1:${server.address().port}`;
  const dependencies = await loadVisualDependencies({ root: fileURLToPath(new URL('../host-runtime/scripts/visual-browser-dependencies/', import.meta.url)), install: false });
  const store = { directory, async read() { return snapshot; }, async prepare() {}, async write(value) { snapshot = structuredClone(value); }, close() {} };
  const ready = value => { assert.equal(value.state, 'ready', JSON.stringify({ state: value.state, reason: value.reason })); return value; };
  const click = (view, observationMode, label, imagePoint) => {
    if (observationMode === 'image') return browser.call('click', { frameId: view.frameId, ...imagePoint });
    // The text fixture consumes the actual viewport hit target from the
    // renderer. Hard-coded offsets can point to another layer or miss the
    // control on a different hosted display. The one native click and every
    // dialog/effect assertion are unchanged. No click retry is allowed.
    const targets = view.controls.filter(control => control.role === 'button' && control.label === label);
    assert.equal(targets.length, 1, 'fixture button must be a unique observed hit target');
    const [{ x, y }] = targets;
    assert.ok(Number.isInteger(x) && x >= 0 && x < view.width
      && Number.isInteger(y) && y >= 0 && y < view.height, 'observed target is inside the exact viewport');
    return browser.call('click', { frameId: view.frameId, x, y });
  };
  try {
    for (const observationMode of ['text', 'image']) {
      browser = new ExtensionVisualBrowser({ dependencies, store, observationMode,
        policy: createVisualOriginPolicy({ origins: [origin], allowLoopback: true }), origins: [origin],
        lease: { deadlineAt: Date.now() + 75_000 + dialogPacingBudgetMs }, testHeadless: process.env.TRELIO_VISUAL_EXTENSION_HEADED !== '1' });
      const url = observationMode === 'text' ? origin + '/?layout=offset' : origin;
      let view = ready(await browser.call('navigate', { url }));
      if (observationMode === 'text') assert.match(view.text, /Notification state:\s+denied/);
      view = ready(await click(view, observationMode, 'Open confirm', { x: 100, y: 125 }));
      if (observationMode === 'text') assert.match(view.text, /Synthetic confirm/, JSON.stringify({ phase: 'confirm', clickStarts, effects: effects.length }));
      else { assert.ok(view.image); assert.equal(view.text, undefined); }
      const spent = view.frameId;
      view = ready(await browser.call('key', { frameId: view.frameId, key: 'Escape' }));
      if (observationMode === 'text') assert.match(view.text, /Synthetic follow-up alert/);
      else assert.ok(view.image);
      assert.notEqual(view.frameId, spent);
      view = ready(await browser.call('key', { frameId: view.frameId, key: 'Enter' }));
      if (observationMode === 'text') assert.match(view.text, /ORIGINAL_ACTION_FINISHED/);
      else assert.ok(view.image);
      assert.equal((await browser.call('key', { frameId: spent, key: 'Enter' })).state, 'error');
      const expected = observationMode === 'text' ? 1 : 2;
      for (let attempt = 0; effects.length < expected && attempt < 600; attempt++) await new Promise(resolve => setTimeout(resolve, 50));
      assert.equal(effects.length, expected);
      assert.deepEqual(effects.at(-1), { answer: 'false', count: '1', permission: 'denied' });
      const prompt = ready(await click(view, observationMode, 'Name draft', { x: 100, y: 325 }));
      if (observationMode === 'text') assert.match(prompt.text, /Draft name\?/u);
      assert.doesNotMatch(JSON.stringify(prompt), /PRIVATE_DEFAULT/u);
      assert.equal((await browser.call('key', { frameId: prompt.frameId, key: 'Enter' })).reason, 'invalid_input');
      const staged = ready(await browser.call('type-text', { frameId: prompt.frameId, text: 'SYNTHETIC_DRAFT_NAME' }));
      assert.doesNotMatch(JSON.stringify(staged), /SYNTHETIC_DRAFT_NAME/u);
      view = ready(await browser.call('key', { frameId: staged.frameId, key: 'Enter' }));
      for (let attempt = 0; promptAnswers.length < expected && attempt < 600; attempt++) await new Promise(resolve => setTimeout(resolve, 50));
      assert.equal(promptAnswers.length, expected);
      assert.equal(promptAnswers.at(-1), 'SYNTHETIC_DRAFT_NAME');
      const oversized = ready(await click(view, observationMode, 'Show long confirmation', { x: 100, y: 405 }));
      if (observationMode === 'text') assert.deepEqual(oversized.controls.map(control => control.label), ['Cancel (Escape)']);
      assert.doesNotMatch(JSON.stringify(oversized), /PRIVATE_OVERSIZED/u);
      assert.equal((await browser.call('key', { frameId: oversized.frameId, key: 'Enter' })).reason, 'invalid_input');
      view = ready(await browser.call('key', { frameId: oversized.frameId, key: 'Escape' }));
      for (let attempt = 0; oversizedAnswers.length < expected && attempt < 600; attempt++) await new Promise(resolve => setTimeout(resolve, 50));
      assert.equal(oversizedAnswers.length, expected);
      assert.equal(oversizedAnswers.at(-1), 'false');
      let paged = ready(await click(view, observationMode, 'Show multiline confirmation', { x: 450, y: 405 }));
      if (observationMode === 'text') assert.match(paged.text, /Site line 1\.[\s\S]+Site line 50\./u);
      else {
        assert.ok(paged.image);
        assert.equal((await browser.call('key', { frameId: paged.frameId, key: 'Enter' })).reason, 'invalid_input');
        const firstPageId = paged.frameId;
        paged = ready(await browser.call('key', { frameId: firstPageId, key: 'PageDown' }));
        assert.ok(paged.image);
        assert.notEqual(paged.frameId, firstPageId);
      }
      view = ready(await browser.call('key', { frameId: paged.frameId, key: 'Enter' }));
      for (let attempt = 0; pagedAnswers.length < expected && attempt < 600; attempt++) await new Promise(resolve => setTimeout(resolve, 50));
      assert.equal(pagedAnswers.length, expected);
      assert.equal(pagedAnswers.at(-1), 'true');
      view = ready(await click(view, observationMode, 'Edit draft', { x: 100, y: 480 }));
      const beforeunload = ready(await browser.call('navigate', { url: origin + '/discard-draft' }));
      if (observationMode === 'text') assert.equal(beforeunload.controls[0].label, 'Stay on page (Escape)');
      assert.equal((await browser.call('key', { frameId: beforeunload.frameId, key: 'Enter' })).reason, 'invalid_input');
      view = ready(await browser.call('key', { frameId: beforeunload.frameId, key: 'Escape' }));
      if (observationMode === 'text') assert.match(view.text, /UNSAVED_DRAFT_STILL_HERE/u);
      assert.equal(unwantedNavigation, 0);
      // The handler survives cancellation. Saving disarms it through the
      // fixture's own control before graceful browser/profile shutdown.
      view = ready(await click(view, observationMode, 'Save draft', { x: 100, y: 257 }));
      if (observationMode === 'text') assert.match(view.text, /DRAFT_SAVED/u);
      await browser.close(); browser = undefined;
      assert.ok(snapshot, 'the second mode exercises an actually restored profile');
    }
  } finally {
    await listener.stop(); await browser?.close().catch(() => browser.abort());
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test('a linked HTML office viewer exposes safe menus and downloads the complete DOCX from one native iframe/same-tab GET', { skip: process.env.TRELIO_VISUAL_EXTENSION_TEST !== '1', timeout: 180_000 }, async t => {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'visual-docx-viewer-')));
  const docx = syntheticDocx(), hits = [], evidence = [], observations = [];
  let mode = 'not_started', phase = 'not_started';
  const server = http.createServer((request, response) => {
    const url = new URL(request.url, 'http://fixture.test');
    if (url.pathname === '/original') {
      hits.push(request.method);
      response.writeHead(200, { 'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'Content-Disposition': 'attachment; filename=untrusted-original.docx', 'Content-Length': docx.length });
      response.end(docx); return;
    }
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (url.pathname === '/preview') {
      const action = url.searchParams.get('mode') === 'iframe'
        ? "const f=document.createElement('iframe');f.hidden=true;document.body.append(f);f.src='/original'"
        : "location.href='/original'";
      response.end(`<!doctype html><title>Synthetic original.docx - Google Docs</title><body style="font:24px sans-serif">
        <h1>SYNTHETIC_VIEWER_REMAINS</h1>
        ${Array.from({ length: 45 }, (_, i) => `<button style="position:absolute;left:${500 + i % 10 * 70}px;top:${350 + Math.floor(i / 10) * 40}px">Tool ${i}</button>`).join('')}
        <div role="menuitem" style="position:absolute;left:20px;top:100px" onclick="document.getElementById('download').hidden=false">File</div>
        <div role="menuitem" aria-disabled="true" style="position:absolute;left:300px;top:100px">DISABLED_MENU</div>
        <div id="download" role="menuitem" hidden style="position:absolute;left:20px;top:150px" onclick="document.getElementById('word').hidden=false">Download</div>
        <div id="word" role="menuitem" hidden style="position:absolute;left:20px;top:200px" onclick="if(confirm('Download the selected original?')){${action}}">Microsoft Word (.docx)</div>`); return;
    }
    response.end(`<!doctype html><title>Synthetic article</title><body style="font:24px sans-serif">
      <a href="/preview?mode=${url.searchParams.get('mode') || 'iframe'}" style="position:absolute;left:20px;top:80px">Original DOCX</a>`);
  });
  const listener = ownFixtureHttpServer(server, t.signal);
  t.after(() => listener.stop());
  await listener.listen();
  const origin = `http://127.0.0.1:${server.address().port}`;
  const dependencies = await loadVisualDependencies({ root: fileURLToPath(new URL('../host-runtime/scripts/visual-browser-dependencies/', import.meta.url)), install: false });
  const browser = new ExtensionVisualBrowser({ dependencies, observationMode: 'text', attachmentDownloads: true, presentation: 'hidden',
    testDiagnostics: value => evidence.push(value),
    store: { directory, async read() {}, async prepare() {}, async write() {}, close() {} },
    policy: createVisualOriginPolicy({ origins: [origin], allowLoopback: true }), origins: [origin],
    lease: { deadlineAt: Date.now() + 165_000 } });
  const focus = () => process.platform === 'darwin' && process.env.TRELIO_VISUAL_EXTENSION_HEADED === '1'
    ? execFileSync('/usr/bin/lsappinfo', ['front'], { encoding: 'utf8' }).trim() : null;
  const control = (view, label) => { const matches = view.controls.filter(c => c.label === label); assert.equal(matches.length, 1, label);
    return { frameId: view.frameId, x: matches[0].x, y: matches[0].y }; };
  // A missing menu previously left only the browser's lifecycle evidence ([]
  // when startup itself succeeded). Retain the ORIGINAL action's already
  // validated response so a failed File click can be distinguished from an
  // error response, stale frame or incomplete rendered-controls observation.
  // Only fixed fixture phases, closed public state/reason, counts and boolean
  // comparisons leave the fixture: never text, labels, URLs, frame IDs, private
  // paths or file receipts. This adds no browser call, wait, input retry or
  // readiness inference, and the strict unique-control assertion stays intact.
  const call = async (nextPhase, operation, args) => {
    phase = nextPhase;
    const view = await browser.call(operation, args);
    const count = label => view.controls?.filter(c => c.label === label).length ?? null;
    observations.push({ phase, mode, state: view.state, reason: view.reason,
      textObservation: view.kind === 'trelio.browser-text/v1',
      controlCount: view.controls?.length ?? null,
      fileMenuCount: count('File'), downloadMenuCount: count('Download'), wordMenuCount: count('Microsoft Word (.docx)'),
      disabledMenuCount: count('DISABLED_MENU'), viewerTitle: /\.docx/u.test(view.title || ''),
      frameChanged: args?.frameId ? typeof view.frameId === 'string' && view.frameId !== args.frameId : null,
      requestCount: hits.length });
    return view;
  };
  try {
    for (mode of ['iframe', 'main', 'inline-dialog']) {
      let view = await call('article', 'navigate', { url: origin + '/?mode=' + mode });
      assert.equal(view.state, 'ready', view.reason);
      const before = focus();
      view = await call('viewer', 'download-attachment', control(view, 'Original DOCX'));
      assert.equal(view.kind, 'trelio.browser-text/v1', 'an HTML viewer is not a file receipt');
      assert.match(view.title, /\.docx/); assert.equal(view.controls.some(c => c.label === 'DISABLED_MENU'), false);
      view = await call('file_menu', 'click', control(view, 'File'));
      view = await call('download_menu', 'click', control(view, 'Download'));
      const selected = control(view, 'Microsoft Word (.docx)');
      const privateRead = mode === 'inline-dialog';
      const confirmation = await call('original', 'download-attachment',
        privateRead ? { ...selected, inlineMimeType: 'text/csv' } : selected);
      assert.match(confirmation.text, /Download the selected original/);
      const file = await call('confirm_original', 'key', { frameId: confirmation.frameId, key: 'Enter' });
      assert.equal(file.state, 'ready', JSON.stringify({ mode, reason: file.reason, requestCount: hits.length }));
      if (privateRead) {
        // The dialog answer is a different invocation. Even if it unblocks
        // the original GET, it may not deliver the bytes or create a file.
        assert.equal(file.kind, 'trelio.browser-text/v1');
        assert.equal((await fs.readdir(path.join(directory, 'attachments'))).length, 2);
        continue;
      }
      assert.equal(file.kind, 'trelio.browser-file/v1'); assert.equal(path.extname(file.filePath), '.docx');
      assert.deepEqual(await fs.readFile(file.filePath), docx); assert.equal(file.sha256, createHash('sha256').update(docx).digest('hex'));
      assert.doesNotMatch(JSON.stringify(file), /untrusted-original|Content-Disposition|\/original|dataBase64/);
      view = await call('retained_viewer', 'read-text'); assert.match(view.text, /SYNTHETIC_VIEWER_REMAINS/);
      if (before) assert.equal(focus(), before, 'viewer download never opens Save As or changes foreground');
    }
    assert.deepEqual(hits, ['GET', 'GET', 'GET'], 'each UI download performs one actual GET; paused originals are not replayed');
    phase = 'close'; await browser.close();
  } catch (error) { t.diagnostic(JSON.stringify({ phase, mode, observations, requestCount: hits.length, native: evidence })); throw error; } finally {
    await listener.stop();
    await browser.close().catch(() => browser.abort());
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test('voice players deliver the complete HTTP/blob original through the audio-only path without replacing the chat or replay', { skip: process.env.TRELIO_VISUAL_EXTENSION_TEST !== '1', timeout: 180_000 }, async t => {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'visual-voice-browser-')));
  // Real playable PCM, not an external recording, network fixture or company
  // data. The player may be detached and construct its blob only AFTER click.
  const bytes = Buffer.alloc(16044); bytes.write('RIFF'); bytes.writeUInt32LE(bytes.length - 8, 4); bytes.write('WAVEfmt ', 8); bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22); bytes.writeUInt32LE(8000, 24); bytes.writeUInt32LE(16000, 28); bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34); bytes.write('data', 36); bytes.writeUInt32LE(bytes.length - 44, 40);
  // Public synthetic 250-ms mono silence, generated with FFmpeg's anullsrc
  // + AAC at 8 kHz/24 kbit and bitexact flags; no real recording or site data.
  // Unlike a box-only parser fixture, this exercises an actually playable
  // AAC-in-M4A source through native play, HTTP and lazy same-document blob.
  const m4a = Buffer.from('AAAAHGZ0eXBNNEEgAAACAE00QSBpc29taXNvMgAAAtZtb292AAAAbG12aGQAAAAAAAAAAAAAAAAAAB9AAAAH0AABAAABAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAAACJXRyYWsAAABcdGtoZAAAAAMAAAAAAAAAAAAAAAEAAAAAAAAH0AAAAAAAAAAAAAAAAQEAAAAAAQAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAACRlZHRzAAAAHGVsc3QAAAAAAAAAAQAAB9AAAAQAAAEAAAAAAZ1tZGlhAAAAIG1kaGQAAAAAAAAAAAAAAAAAAB9AAAAL0FXEAAAAAAAtaGRscgAAAAAAAAAAc291bgAAAAAAAAAAAAAAAFNvdW5kSGFuZGxlcgAAAAFIbWluZgAAABBzbWhkAAAAAAAAAAAAAAAkZGluZgAAABxkcmVmAAAAAAAAAAEAAAAMdXJsIAAAAAEAAAEMc3RibAAAAGpzdHNkAAAAAAAAAAEAAABabXA0YQAAAAAAAAABAAAAAAAAAAAAAQAQAAAAAB9AAAAAAAA2ZXNkcwAAAAADgICAJQABAASAgIAXQBUAAAAAAF3AAAAA/QWAgIAFFYhW5QAGgICAAQIAAAAgc3R0cwAAAAAAAAACAAAAAgAABAAAAAABAAAD0AAAABxzdHNjAAAAAAAAAAEAAAABAAAAAwAAAAEAAAAUc3RzegAAAAAAAAAEAAAAAwAAABRzdGNvAAAAAAAAAAEAAAMCAAAAGnNncGQBAAAAcm9sbAAAAAIAAAAB//8AAAAcc2JncAAAAAByb2xsAAAAAQAAAAMAAAABAAAAPXVkdGEAAAA1bWV0YQAAAAAAAAAhaGRscgAAAAAAAAAAbWRpcmFwcGwAAAAAAAAAAAAAAAAIaWxzdAAAAAhmcmVlAAAAFG1kYXQBGCAHARggBwEYIAc=', 'base64');
  let clicks = 0, foreignRequests = 0, snapshot;
  const server = http.createServer((request, response) => {
    if (request.url === '/clicked') { clicks++; response.end(); return; }
    if (request.url === '/voice') { response.setHeader('Content-Type', 'audio/wav'); response.end(bytes); return; }
    if (request.url === '/codec-labelled') { response.setHeader('Content-Type', 'audio/aac'); response.end(m4a); return; }
    if (request.url === '/foreign') { foreignRequests++; response.writeHead(302, { Location: 'http://127.0.0.1:1/not-allowed' }); response.end(); return; }
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    response.end(`<!doctype html><body style="font:24px sans-serif">
      <h1>Synthetic private chat</h1>
      <button onclick="fetch('/clicked');new Audio('/voice').play()">HTTP voice</button>
      <button onclick="fetch('/clicked');fetch('/voice').then(r=>r.blob()).then(b=>new Audio(window.URL.createObjectURL(b)).play()).catch(()=>{})">Blob voice</button>
      <button onclick="fetch('/clicked');new Audio('/codec-labelled').play().catch(()=>{})">M4A HTTP voice</button>
      <button onclick="fetch('/clicked');fetch('/codec-labelled').then(r=>r.blob()).then(b=>new Audio(window.URL.createObjectURL(b)).play()).catch(()=>{})">M4A blob voice</button>
      <button onclick="fetch('/clicked');new Audio('/foreign').play().catch(()=>{})">Unavailable voice</button>
      <audio controls src="/voice" style="position:absolute;left:20px;top:240px;width:300px;height:60px"></audio>`);
  });
  const ownedHttp = ownFixtureHttpServer(server, t.signal);
  t.after(() => ownedHttp.stop());
  await ownedHttp.listen();
  const origin = `http://127.0.0.1:${server.address().port}`;
  const dependencies = await loadVisualDependencies({ root: fileURLToPath(new URL('../host-runtime/scripts/visual-browser-dependencies/', import.meta.url)), install: false });
  const store = { directory, async read() { return snapshot; }, async prepare() {}, async write(value) { snapshot = structuredClone(value); }, close() {} };
  const diagnostics = [];
  const browser = new ExtensionVisualBrowser({ dependencies, store, policy: createVisualOriginPolicy({ origins: [origin], allowLoopback: true }), origins: [origin], audioDownloads: true, observationMode: 'text', lease: { deadlineAt: Date.now() + 150_000 }, testHeadless: process.env.TRELIO_VISUAL_EXTENSION_HEADED !== '1', testDiagnostics: value => diagnostics.push(value) });
  const abortOwned = () => browser.abort(); t.signal.addEventListener('abort', abortOwned, { once: true });
  const ready = value => { assert.equal(value.state, 'ready', JSON.stringify({ state: value.state, reason: value.reason, diagnostics })); return value; };
  const target = (frame, label) => {
    const controls = frame.controls.filter(value => value.role === 'button' && value.label === label);
    assert.equal(controls.length, 1); return { frameId: frame.frameId, x: controls[0].x, y: controls[0].y };
  };
  const focus = () => process.platform === 'darwin' && process.env.TRELIO_VISUAL_EXTENSION_HEADED === '1' ? execFileSync('/usr/bin/lsappinfo', ['front'], { encoding: 'utf8' }).trim() : null;
  let primaryFailure;
  try {
    ready(await browser.call('navigate', { url: origin }));
    if (focus()) await new Promise(resolve => setTimeout(resolve, 1200));
    let frame = ready(await browser.call('read-text'));
    for (const [label, original, mimeType] of [['HTTP voice', bytes, 'audio/wav'], ['Blob voice', bytes, 'audio/wav'],
      ['M4A HTTP voice', m4a, 'audio/mp4'], ['M4A blob voice', m4a, 'audio/mp4']]) {
      const selected = target(frame, label), before = focus();
      const outcome = await browser.call('download-audio', selected);
      if (outcome.state !== 'ready') {
        const observed = await browser.call('read-text');
        assert.fail(JSON.stringify({ label, state: outcome.state, reason: outcome.reason, clicks, foreignRequests, chatRetained: observed.text?.includes('Synthetic private chat') === true, diagnostics }));
      }
      const receipt = ready(outcome);
      assert.equal(receipt.kind, 'trelio.browser-file/v1'); assert.equal(receipt.mimeType, mimeType);
      assert.equal(receipt.sizeBytes, original.length); assert.equal(receipt.sha256, createHash('sha256').update(original).digest('hex'));
      assert.deepEqual(await fs.readFile(receipt.filePath), original);
      assert.equal(path.extname(receipt.filePath), mimeType === 'audio/mp4' ? '.m4a' : '.wav');
      assert.equal(Object.keys(receipt).sort().join(), 'expiresAt,filePath,kind,mimeType,reason,sessionId,sha256,sizeBytes,state');
      if (before) assert.equal(focus(), before);
      assert.equal((await browser.call('download-audio', selected)).reason, 'stale_frame');
      frame = ready(await browser.call('read-text')); assert.ok(frame.text.includes('Synthetic private chat'));
    }
    assert.equal(clicks, 4, 'each lazy voice player is clicked exactly once');
    // Native <audio> can expose its source without clicking at all. Use its
    // known fixture box; text frames use the same CSS coordinate space.
    const receipt = ready(await browser.call('download-audio', { frameId: frame.frameId, x: 100, y: 270 }));
    assert.deepEqual(await fs.readFile(receipt.filePath), bytes); assert.equal(clicks, 4);
    frame = ready(await browser.call('read-text'));
    const unavailable = await browser.call('download-audio', target(frame, 'Unavailable voice'));
    assert.equal(unavailable.state, 'error'); assert.equal(unavailable.reason, 'attachment_link_required');
    assert.equal(clicks, 5); assert.ok(foreignRequests <= 1, 'source failure never replays the player');
    frame = ready(await browser.call('read-text')); assert.ok(frame.text.includes('Synthetic private chat'));
    assert.equal((await browser.call('download-audio', { ...target(frame, 'HTTP voice'), url: origin })).reason, 'invalid_input');
  } catch (error) { primaryFailure = error; throw error; }
  finally {
    t.signal.removeEventListener('abort', abortOwned);
    if (primaryFailure || t.signal.aborted) browser.abort();
    await ownedHttp.stop();
    if (!primaryFailure && !t.signal.aborted) {
      await browser.close();
      await fs.rm(directory, { recursive: true, force: true });
    }
  }
});

test('outgoing chooser uploads original image, document, archive and arbitrary files without a native dialog or replay', { skip: process.env.TRELIO_VISUAL_EXTENSION_TEST !== '1', timeout: 180_000 }, async () => {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'visual-upload-browser-')));
  const originals = path.join(directory, 'originals'); await fs.mkdir(originals, { mode: 0o700 });
  const received = [], clicks = [];
  const rendered = Promise.withResolvers(), receivedSecond = Promise.withResolvers();
  let snapshot;
  const server = http.createServer(async (request, response) => {
    if (request.url === '/selected') {
      const chunks = []; for await (const chunk of request) chunks.push(chunk);
      received.push(JSON.parse(Buffer.concat(chunks).toString()));
      if (received.length === 2) receivedSecond.resolve();
      response.end('ok'); return;
    }
    if (request.url === '/clicked') { clicks.push(true); response.end(); return; }
    if (request.url === '/rendered') { rendered.resolve(); response.end(); return; }
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    response.end(`<!doctype html><body style="margin:0;font:24px sans-serif">
      <button style="position:absolute;left:30px;top:40px;width:220px;height:60px" onclick="fetch('/clicked');document.getElementById('files').click()">Attach files</button>
      <button style="position:absolute;left:300px;top:40px;width:220px;height:60px" onclick="document.getElementById('single').click()">Single file</button>
      <input id="files" type="file" multiple hidden><input id="single" type="file" hidden>
      <p id="result" style="position:absolute;top:150px">No files selected</p>
      <script>
      for(const input of document.querySelectorAll('input')) input.onchange=async()=>{
        const selected=[];
        for(const file of input.files){
          const bytes=new Uint8Array(await file.arrayBuffer());
          selected.push({name:file.name,bytes:Array.from(bytes)});
        }
        await fetch('/selected',{method:'POST',body:JSON.stringify(selected)});
        document.getElementById('result').textContent=selected.map(file=>file.name).join(', ');
        await fetch('/rendered',{method:'POST'});
      };
      </script>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const dependencies = await loadVisualDependencies({ root: fileURLToPath(new URL('../host-runtime/scripts/visual-browser-dependencies/', import.meta.url)), install: false });
  const store = { directory, async read() { return snapshot; }, async prepare() {}, async write(value) { snapshot = structuredClone(value); }, close() {} };
  const diagnostics = [];
  const browser = new ExtensionVisualBrowser({ dependencies, store, policy: createVisualOriginPolicy({ origins: [origin], allowLoopback: true }),
    origins: [origin], fileUploads: true, observationMode: 'text', lease: { deadlineAt: Date.now() + 150_000 },
    testHeadless: process.env.TRELIO_VISUAL_EXTENSION_HEADED !== '1', testDiagnostics: value => diagnostics.push(value) });
  const selected = [
    ['photo.png', Buffer.from('synthetic image bytes')],
    ['договор.docx', Buffer.from('synthetic document bytes')],
    ['archive.zip', Buffer.from('synthetic archive bytes')],
    ['unknown.bin', Buffer.from([0, 1, 2, 255])],
  ], files = [];
  for (const [name, bytes] of selected) { const file = path.join(originals, name); await fs.writeFile(file, bytes); files.push(file); }
  const ready = value => { assert.equal(value.state, 'ready', JSON.stringify({ state: value.state, reason: value.reason, diagnostics, clickCount: clicks.length, receivedCount: received.length })); return value; };
  // The fixture uses the SAME rendered-control observation available to a
  // text-mode agent. Fixed pixels assume a particular native viewport; use
  // this fresh frame's unique, hit-tested button centre instead. A missing
  // control fails before input, never by trying the upload a second time.
  const control = (frame, label) => {
    const matches = frame.controls.filter(value => value.role === 'button' && value.label === label);
    assert.equal(matches.length, 1, 'the fresh frame contains one synthetic upload control');
    return { frameId: frame.frameId, x: matches[0].x, y: matches[0].y };
  };
  const focus = () => process.platform === 'darwin' && process.env.TRELIO_VISUAL_EXTENSION_HEADED === '1'
    ? execFileSync('/usr/bin/lsappinfo', ['front'], { encoding: 'utf8' }).trim() : null;
  try {
    let frame = ready(await browser.call('navigate', { url: origin }));
    if (focus()) await new Promise(resolve => setTimeout(resolve, 1200));
    frame = ready(await browser.call('read-text'));
    const before = focus(), attach = control(frame, 'Attach files');
    frame = ready(await browser.call('upload-files', { ...attach, files }));
    if (before) assert.equal(focus(), before, 'native file selection never activates a dialog or another app');
    assert.equal(received.length, 1);
    assert.deepEqual(received[0], selected.map(([name, bytes]) => ({ name, bytes: [...bytes] })));
    assert.equal(clicks.length, 1);
    assert.equal((await browser.call('upload-files', { ...attach, files })).reason, 'stale_frame');
    assert.equal(received.length, 1, 'consumed input cannot repeat an upload');
    // A file chooser dispatch does not await the site's asynchronous change
    // handler or its upload response. The previous assertion raced that
    // response on ARM64: bytes had arrived, but the page had not rendered its
    // acknowledgement yet. Observe this synthetic site's explicit completion
    // once, then take a NEW read-only frame. Never repeat the chooser action,
    // relax the bytes/click/stale-token assertions or extend the browser lease.
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Synthetic upload acknowledgement did not render.')), 30_000);
      rendered.promise.then(() => { clearTimeout(timer); resolve(); });
    });
    frame = ready(await browser.call('read-text'));
    assert.ok(frame.text.includes('договор.docx'));
    assert.equal((await browser.call('upload-files', { ...control(frame, 'Attach files'), files: [originals] })).reason, 'upload_file_invalid');
    assert.equal(clicks.length, 1, 'invalid sources fail before the website is clicked');
    frame = ready(await browser.call('read-text'));
    assert.equal((await browser.call('upload-files', { ...control(frame, 'Single file'), files })).reason, 'upload_control_required');
    assert.equal(received.length, 1, 'multi-file selection never silently narrows to the first file');
    frame = ready(await browser.call('read-text'));
    const receipt = ready(await browser.call('upload-files-with-receipt', { ...control(frame, 'Single file'), files: [files[1]] }));
    assert.equal(receipt.kind, 'trelio.browser-upload-receipt/v1');
    assert.deepEqual(receipt.files, [{ sizeBytes: selected[1][1].length, sha256: createHash('sha256').update(selected[1][1]).digest('hex') }]);
    assert.doesNotMatch(JSON.stringify(receipt), /originals|договор\.docx|filePath/u);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Synthetic site did not receive the second file.')), 30_000);
      receivedSecond.promise.then(() => { clearTimeout(timer); resolve(); });
    });
    assert.deepEqual(received[1], [{ name: selected[1][0], bytes: [...selected[1][1]] }]);
    await browser.close();
    assert.deepEqual((await fs.readdir(directory)).sort(), ['originals'], 'owned staged copies disappear on normal close');
    for (const [index, [, bytes]] of selected.entries()) assert.deepEqual(await fs.readFile(files[index]), bytes);
  } finally {
    await browser.close().catch(() => browser.abort());
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

// Inspect only this file's synthetic fixture snapshot, never a real account.
// Closed counts distinguish persistence from browser startup loss; cookie
// values, ciphertext, paths and profile contents never enter the log.
async function fixtureCookieEvidence(snapshot, directory, name) {
  const files = JSON.parse(gunzipSync(Buffer.from(snapshot.profile, 'base64')));
  const cookie = files.find(file => file.path === 'Default/Network/Cookies') || files.find(file => file.path === 'Default/Cookies');
  const local = JSON.parse(Buffer.from(files.find(file => file.path === 'Local State')?.data || 'e30=', 'base64').toString());
  const prefs = JSON.parse(Buffer.from(files.find(file => file.path === 'Default/Preferences')?.data || 'e30=', 'base64').toString());
  const secure = JSON.parse(Buffer.from(files.find(file => file.path === 'Default/Secure Preferences')?.data || 'e30=', 'base64').toString());
  const result = { cookieFile: Boolean(cookie), networkStore: cookie?.path === 'Default/Network/Cookies', encryptedKey: Boolean(local.os_crypt?.encrypted_key), appBoundKey: Boolean(local.os_crypt?.app_bound_encrypted_key), startupPref: Number.isInteger(prefs.session?.restore_on_startup) ? prefs.session.restore_on_startup : null, secureStartupPref: Number.isInteger(secure.session?.restore_on_startup) ? secure.session.restore_on_startup : null };
  if (!cookie) return result;
  const file = path.join(directory, 'synthetic-cookie-evidence.sqlite');
  await fs.writeFile(file, Buffer.from(cookie.data, 'base64'), { mode: 0o600 });
  for (const suffix of ['-wal', '-shm']) {
    const extra = files.find(candidate => candidate.path === cookie.path + suffix);
    if (extra) await fs.writeFile(file + suffix, Buffer.from(extra.data, 'base64'), { mode: 0o600 });
  }
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    result.count = db.prepare('SELECT count(*) AS count FROM cookies WHERE name = ?').get(name).count;
    result.persistentCount = db.prepare('SELECT count(*) AS count FROM cookies WHERE name = ?').get('fixture_persistent').count;
  }
  finally { db.close(); for (const suffix of ['', '-wal', '-shm']) await fs.rm(file + suffix, { force: true }); }
  return result;
}

test('an owned minimized Chromium completes one wheel after screenshot without restoring its window', {
  skip: process.env.TRELIO_VISUAL_EXTENSION_TEST !== '1' || process.env.TRELIO_VISUAL_EXTENSION_HEADED !== '1', timeout: 180_000,
}, async t => {
  // Screenshot has its own temporary Chromium capturer handle. It can succeed
  // for a hidden renderer whose subsequent wheel waits forever for a visual
  // state commit. Force that state instead of relying on hosted-window timing.
  // The fixture manipulates only its own fresh window and synthetic loopback
  // page; it never activates another application or replays an input.
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'visual-minimized-wheel-')));
  let browser, controller, wheels = 0, snapshot, failure;
  const diagnostics = [];
  const server = http.createServer((request, response) => {
    if (request.url === '/wheel') { wheels++; response.end(); return; }
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    response.end('<!doctype html><body style="margin:0;height:3000px;background:linear-gradient(#55cc99,#112233)"><h1>Synthetic wheel</h1><script>addEventListener("wheel",()=>navigator.sendBeacon("/wheel"),{passive:true});</script>');
  });
  const listener = ownFixtureHttpServer(server, t.signal); t.after(() => listener.stop()); await listener.listen();
  const origin = `http://127.0.0.1:${server.address().port}`;
  const dependencies = await loadVisualDependencies({ root: fileURLToPath(new URL('../host-runtime/scripts/visual-browser-dependencies/', import.meta.url)), install: false });
  const store = { directory, async read() { return snapshot; }, async prepare() {}, async write(value) { snapshot = structuredClone(value); }, close() {} };
  browser = new ExtensionVisualBrowser({ dependencies, store, policy: createVisualOriginPolicy({ origins: [origin], allowLoopback: true }),
    origins: [origin], lease: { deadlineAt: Date.now() + 150_000 },
    testWindowController(value) { controller = value; }, testDiagnostics: value => diagnostics.push(value) });
  t.signal.addEventListener('abort', () => browser.abort(), { once: true });
  const ready = value => { assert.equal(value.state, 'ready', JSON.stringify({ state: value.state, reason: value.reason, diagnostics })); return value; };
  try {
    ready(await browser.call('navigate', { url: origin }));
    let minimized = await controller.minimize();
    // X11 sends the request to its window manager asynchronously. Read only
    // native window metadata until that one request is observed; never repeat
    // minimize, take a screenshot early or substitute a guessed hidden state.
    // This fixed fixture wait stays inside the original test/lease deadline.
    const minimizeUntil = Date.now() + 30_000;
    while (minimized.state === 'fixture' && minimized.count === 1 && !minimized.minimized && Date.now() < minimizeUntil) {
      await new Promise(resolve => setTimeout(resolve, 50));
      minimized = await controller.windowState();
    }
    assert.deepEqual(minimized, { state: 'fixture', count: 1, minimized: true, focused: false });
    const before = ready(await browser.call('screenshot'));
    assert.equal(before.scroll.up, false);
    const after = ready(await browser.call('scroll', { frameId: before.frameId, x: 300, y: 300, deltaY: 600 }));
    assert.equal(after.scroll.up, true, 'the original wheel moved the actual document');
    assert.equal(wheels, 1, 'one native wheel, never a retry after an unknown acknowledgement');
    assert.equal((await browser.call('scroll', { frameId: before.frameId, x: 300, y: 300, deltaY: 600 })).reason, 'stale_frame');
    assert.equal(wheels, 1);
    assert.deepEqual(await controller.windowState(), { state: 'fixture', count: 1, minimized: true, focused: false }, 'input/capture never restore the native window');
  } catch (error) { failure = error; }
  finally {
    // Always close the owned listener, even if Chromium cannot finish shutdown.
    // Keep the first failed native assertion and its closed transport evidence.
    await listener.stop();
    try { await browser.close(); } catch (error) { failure ||= error; browser.abort(); }
    if (!failure) await fs.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
  if (failure) { failure.message += '; minimized wheel evidence: ' + JSON.stringify({ wheels, diagnostics }); throw failure; }
});

// Execute the same real native browser assertions through both the unchanged
// headed/fixture path and the signed production hidden presentation. A fixture
// override alone cannot establish that a provider's ordinary path works.
for (const presentation of ['windowed', 'hidden']) test(presentation === 'windowed'
  ? 'ordinary Chromium extension clicks, types, scrolls and restores auth without a page-code reader'
  : 'signed hidden Chromium clicks, types, scrolls and restores auth through the production presentation', { skip: process.env.TRELIO_VISUAL_EXTENSION_TEST !== '1', timeout: 180_000 }, async () => {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'trelio-extension-fixture-')));
  const received = [], webdriverAtInput = [], userAgentAtInput = [];
  let ssoRestored = false, cookieRestored = false, persistentRestored = false, storageRestored = false, detailSeen = false, snapshot, viewport;
  let firstRequestUserAgent;
  const server = http.createServer((request, response) => {
    const u = new URL(request.url, 'http://127.0.0.1');
    if (u.pathname === '/typed') {
      received.push(u.searchParams.get('value'));
      webdriverAtInput.push(u.searchParams.get('webdriver'));
      userAgentAtInput.push(u.searchParams.get('userAgent'));
      response.end(); return;
    }
    if (u.pathname === '/viewport') { viewport = { width: Number(u.searchParams.get('width')), height: Number(u.searchParams.get('height')) }; response.end(); return; }
    if (u.pathname === '/storage') { if (u.searchParams.get('value') === 'SYNTHETIC_STORAGE') storageRestored = true; response.end(); return; }
    if (u.pathname === '/detail') detailSeen = true;
    if (request.headers.cookie?.includes('fixture_session=SYNTHETIC_COOKIE')) cookieRestored = true;
    if (request.headers.cookie?.includes('fixture_persistent=SYNTHETIC_PERSISTENT')) persistentRestored = true;
    if (request.headers.host.startsWith('localhost:') && request.headers.cookie?.includes('fixture_sso=SYNTHETIC_SSO')) ssoRestored = true;
    if (u.pathname === '/sso-login') response.setHeader('Set-Cookie', 'fixture_sso=SYNTHETIC_SSO; HttpOnly; SameSite=Strict; Path=/');
    if (u.pathname === '/login') {
      firstRequestUserAgent ??= request.headers['user-agent'];
      response.setHeader('Set-Cookie', ['fixture_session=SYNTHETIC_COOKIE; HttpOnly; SameSite=Strict; Path=/', 'fixture_persistent=SYNTHETIC_PERSISTENT; HttpOnly; SameSite=Strict; Path=/; Max-Age=3600']);
    }
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    const entryStyle = 'position:absolute;left:5vw;top:60px;width:22vw;height:50px;font-size:24px';
    const entry = u.pathname === '/clipboard-destination'
      // Test a chat-style controlled editor. Its submit reads only the text
      // received by the input listener, not a directly altered DOM value.
      ? `<div id="entry" contenteditable="true" style="${entryStyle};background:white" oninput="this.dataset.edit=this.innerText"></div>`
      : `<input id="entry" style="${entryStyle}">`;
    response.end(`<!doctype html><body style="margin:0;background:#d6efde;font:24px sans-serif;${u.pathname === '/detail' ? '' : 'height:2400px'}">${entry}<button style="position:absolute;left:35vw;top:60px;width:20vw;height:55px" onclick="const field=document.getElementById('entry');fetch('/typed?value='+encodeURIComponent(field.value??field.dataset.edit)+'&webdriver='+navigator.webdriver+'&userAgent='+encodeURIComponent(navigator.userAgent))">Submit</button><a href="/detail" target="_blank" style="position:absolute;left:70vw;top:60px">Detail</a><h1 style="position:absolute;top:180px">${u.pathname === '/detail' ? 'Detail fixture' : 'Input fixture'}</h1><script>${u.pathname === '/login' ? 'localStorage.setItem("fixture","SYNTHETIC_STORAGE");' : ''}fetch('/storage?value='+localStorage.getItem('fixture'));fetch('/viewport?width='+innerWidth+'&height='+innerHeight)</script>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const dependencies = await loadVisualDependencies({ root: fileURLToPath(new URL('../host-runtime/scripts/visual-browser-dependencies/', import.meta.url)), install: false });
  const store = { directory, async read() { return snapshot; }, async prepare() {}, async write(value) { snapshot = structuredClone(value); }, close() {} };
  const diagnostics = [];
  const create = () => new ExtensionVisualBrowser({ dependencies, store, policy: createVisualOriginPolicy({ origins: [origin], externalNavigation: true, allowLoopback: true }), origins: [origin], externalNavigation: true, profileAuthentication: true, presentation, lease: { deadlineAt: Date.now() + 150_000 }, testHeadless: presentation === 'windowed' && process.env.TRELIO_VISUAL_EXTENSION_HEADED !== '1', testDiagnostics: value => diagnostics.push(value) });
  let browser = create();
  const originalCall = ExtensionVisualBrowser.prototype.call;
  // Also sample the OS foreground during routine commands. The separate native
  // launch fixture tracks activation events from before the first window.
  const focus = () => process.platform === 'darwin' && process.env.TRELIO_VISUAL_EXTENSION_HEADED === '1' ? execFileSync('/usr/bin/lsappinfo', ['front'], { encoding: 'utf8' }).trim() : null;
  let focusChecks = 0;
  ExtensionVisualBrowser.prototype.call = async function(operation, args) {
    const before = focus(); const value = await originalCall.call(this, operation, args);
    if (before && ['click', 'key', 'type-text', 'scroll', 'screenshot'].includes(operation)) {
      assert.equal(focus(), before, `${operation} must preserve the foreground application`); focusChecks++;
    }
    return value;
  };
  const ready = value => { assert.equal(value.state, 'ready', JSON.stringify({ state: value.state, reason: value.reason, diagnostics })); return value; };
  try {
    const startupFocus = focus();
    let f = ready(await browser.call('navigate', { url: `${origin}/login` }));
    assert.ok(firstRequestUserAgent?.includes(` Chrome/${dependencies.chromiumVersion.split('.')[0]}.0.0.0 `),
      'the first document request sends Chrome and the pinned major version');
    if (presentation === 'hidden' && startupFocus) assert.equal(focus(), startupFocus, 'hidden startup must preserve the foreground application');
    assert.equal(cookieRestored, true, 'the first document accepted its synthetic cookie before shutdown');
    const original = f.frameId;
    // Convert the fixture's known CSS positions to screenshot pixels, even
    // when the native display uses a non-default size or scale factor.
    assert.ok(viewport?.width > 0 && viewport?.height > 125, 'the fixture reported a real viewport');
    const click = (frame, horizontal, cssY) => browser.call('click', { frameId: frame.frameId,
      x: Math.round(frame.width * horizontal), y: Math.round(frame.height * cssY / viewport.height) });
    f = ready(await click(f, 0.15, 85));
    f = ready(await browser.call('type-text', { frameId: f.frameId, text: 'Проверка ввода 123' }));
    f = ready(await click(f, 0.45, 85));
    assert.deepEqual(received, ['Проверка ввода 123']);
    assert.equal((await browser.call('click', { frameId: original, x: 500, y: 85 })).reason, 'stale_frame');
    assert.equal(received.length, 1);
    f = ready(await browser.call('screenshot'));
    f = ready(await browser.call('scroll', { frameId: f.frameId, x: Math.floor(f.width * 0.8), y: Math.floor(f.height * 0.5), deltaY: 600 }));
    assert.equal(f.scroll.up, true);
    f = ready(await browser.call('scroll', { frameId: f.frameId, x: Math.floor(f.width * 0.8), y: Math.floor(f.height * 0.5), deltaY: -900 }));
    f = ready(await click(f, 0.15, 85));
    f = ready(await browser.call('key', { frameId: f.frameId, key: process.platform === 'darwin' ? 'Meta+A' : 'Control+A' }));
    f = ready(await browser.call('type-text', { frameId: f.frameId, text: 'Второй ввод' }));
    f = ready(await click(f, 0.45, 85));
    assert.deepEqual(received, ['Проверка ввода 123', 'Второй ввод']);
    assert.deepEqual(userAgentAtInput, [firstRequestUserAgent, firstRequestUserAgent]);
    if (presentation === 'windowed' && process.env.TRELIO_VISUAL_EXTENSION_HEADED === '1') assert.deepEqual(webdriverAtInput, ['false', 'false']);
    f = ready(await click(f, 0.7 + 18 / viewport.width, 75));
    assert.equal(detailSeen, true); assert.equal(f.scroll.down, false);
    // Both visible and hidden providers use the same keyboard route. Use
    // different documents/origins in the same worker, with no system clipboard
    // access and no copied value in either command's public receipt.
    const clipboardFixture = 'Синтетический текст 🟢';
    f = ready(await click(f, 0.15, 85));
    f = ready(await browser.call('type-text', { frameId: f.frameId, text: clipboardFixture }));
    f = ready(await browser.call('key', { frameId: f.frameId, key: 'Control+A' }));
    const copied = ready(await browser.call('key', { frameId: f.frameId, key: 'Ctrl+c' }));
    assert.equal(copied.reason, 'clipboard_copied');
    assert.deepEqual(Object.keys(copied).sort(), ['kind', 'reason', 'sessionId', 'state']);
    f = ready(await browser.call('navigate', { url: `http://localhost:${server.address().port}/clipboard-destination` }));
    f = ready(await click(f, 0.15, 85));
    const inserted = ready(await browser.call('key', { frameId: f.frameId, key: 'Cmd+v' }));
    assert.equal(inserted.reason, 'clipboard_inserted');
    assert.deepEqual(Object.keys(inserted).sort(), ['kind', 'reason', 'sessionId', 'state']);
    assert.equal(received.length, 2, 'insertion never clicks Submit');
    f = ready(await browser.call('screenshot'));
    assert.equal((await browser.call('key', { frameId: f.frameId, key: 'Meta+V' })).reason, 'clipboard_empty');
    f = ready(await browser.call('screenshot'));
    f = ready(await click(f, 0.45, 85));
    assert.equal(received.at(-1), clipboardFixture);
    assert.equal(received.length, 3);
    ready(await browser.call('navigate', { url: `http://localhost:${server.address().port}/sso-login` }));
    await browser.close();
    assert.equal(snapshot.schemaVersion, 2);
    assert.ok(snapshot.sessionCookies.some(cookie => cookie.domain === 'localhost'), 'an undeclared SSO domain remains in the private overlay');
    console.log(JSON.stringify({ fixture: 'visual-cookie-snapshot', sessionAuthCount: snapshot.sessionCookies.length, ...await fixtureCookieEvidence(snapshot, directory, 'fixture_session') }));
    ssoRestored = false; cookieRestored = false; persistentRestored = false; storageRestored = false;
    browser = create();
    ready(await browser.call('navigate', { url: origin }));
    assert.equal(cookieRestored, true, 'session cookie survives stopped-profile restore');
    assert.equal(persistentRestored, true, 'persistent cookie survives native Cookie database restore');
    assert.equal(storageRestored, true, 'local storage survives stopped-profile restore');
    ready(await browser.call('navigate', { url: `http://localhost:${server.address().port}/sso-home` }));
    assert.equal(ssoRestored, true, 'cross-domain session cookie survives actual Chromium stop and restore');
    if (focus()) assert.ok(focusChecks >= 10, 'native foreground checks covered the input sequence');
  } finally {
    ExtensionVisualBrowser.prototype.call = originalCall;
    await browser.close().catch(() => browser.abort());
    // Keep the primary startup evidence visible even when Windows is still
    // releasing owned profile handles during fixture cleanup. Never print
    // native stderr or snapshot bytes as a substitute for these closed fields.
    console.log(JSON.stringify({ fixture: 'visual-input', diagnostics }));
    server.closeAllConnections(); // Fixture keep-alive cannot conceal a failed owned browser shutdown.
    await new Promise(resolve => server.close(resolve));
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

for (const mode of ['normal', 'protected']) test(`standalone ready keeps the live HTTPS document and downloads its export once: ${mode}`, {
  skip: process.env.TRELIO_VISUAL_EXTENSION_TEST !== '1', timeout: 150_000,
}, async t => {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'visual-live-login-')));
  const keyFile = path.join(directory, 'fixture.key'), certFile = path.join(directory, 'fixture.pem');
  let browser, listener, pages = 0, downloads = 0, saves = 0, snapshot;
  const csv = Buffer.from('item,count\nexample,42\n');
  const completeLogin = Promise.withResolvers(), rendered = Promise.withResolvers();
  t.signal.addEventListener('abort', () => browser?.abort(), { once: true });
  try {
    // The test site models a human completing a form in the same document.
    // There is no durable login. Even reloading this URL loses the export.
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
      '-subj', '/CN=127.0.0.1', '-keyout', keyFile, '-out', certFile], { stdio: 'ignore', windowsHide: true });
    const [key, cert] = await Promise.all([fs.readFile(keyFile), fs.readFile(certFile)]);
    const spki = new X509Certificate(cert).publicKey.export({ type: 'spki', format: 'der' });
    const server = https.createServer({ key, cert }, async (request, response) => {
      if (request.url === '/background') {
        response.setHeader('Set-Cookie', 'fixture_flow=started; Secure; HttpOnly; Path=/');
        return response.writeHead(200, { 'Content-Type': 'text/html' })
          .end('<!doctype html><input type="password"><p>Device verification</p>');
      }
      if (request.url === '/finish') { await completeLogin.promise; return response.end(); }
      if (request.url === '/rendered') { rendered.resolve(); return response.end(); }
      if (request.url === '/export') {
        downloads++;
        return response.writeHead(200, { 'Content-Type': 'text/csv',
          'Content-Disposition': 'attachment; filename="report.csv"' }).end(csv);
      }
      if (request.url !== '/login') return response.writeHead(404).end();
      if (!request.headers.cookie?.includes('fixture_flow=started')) return response.writeHead(403).end();
      response.setHeader('Content-Type', 'text/html');
      if (++pages > 1) return response.end('Signed out');
      response.end(`<!doctype html><main><input type="password"></main><script>
        fetch('/finish').then(() => {
          document.querySelector('main').innerHTML = '<a href="/export">Download CSV</a>';
          fetch('/rendered');
        });
      </script>`);
    });
    listener = ownFixtureHttpServer(server, t.signal); await listener.listen();
    const origin = `https://127.0.0.1:${server.address().port}`;
    const dependencies = await loadVisualDependencies({
      root: fileURLToPath(new URL('../host-runtime/scripts/visual-browser-dependencies/', import.meta.url)), install: false });
    const store = { directory, async read() { return snapshot; }, async prepare() {},
      async write(value) { snapshot = value; saves++; }, close() {} };
    browser = new ExtensionVisualBrowser({ dependencies, store, origins: [origin], standaloneBrowser: true,
      standaloneMode: mode, presentation: 'hidden', externalNavigation: true, profileAuthentication: true,
      observationMode: 'text', semanticControls: true, attachmentDownloads: true, attachmentFilePolicy: { origins: [] },
      policy: createVisualOriginPolicy({ origins: [origin], externalNavigation: true, allowLoopback: true }),
      testTlsSpki: createHash('sha256').update(spki).digest('base64'), lease: { deadlineAt: Date.now() + 120_000 } });
    // An authorized handoff from the hidden browser opens the login URL
    // with its saved profile. Once manual input starts, show-login must
    // only present that window. Reloading it would lose the site challenge.
    browser.enableBrowserSecrets();
    const background = await browser.call('navigate', { url: origin + '/background' });
    assert.equal(background.credentialContentOmitted, true, background.reason);
    const manual = await browser.call('setup', { url: origin + '/login' });
    assert.equal(manual.state, 'manual_input_required', manual.reason);
    assert.equal(manual.sessionId, background.sessionId);
    assert.equal(saves, 1);
    assert.equal((await browser.call('show-login')).state, 'manual_input_required');
    assert.equal((await browser.call('ready')).reason, 'manual_control_active', 'password still visible');
    for (const op of ['read-text', 'screenshot']) assert.equal((await browser.call(op)).reason, 'manual_control_active');
    if (mode === 'normal') assert.equal((await browser.call('read-dom')).reason, 'manual_control_active');
    completeLogin.resolve();
    await rendered.promise;
    for (let i = 0; i < 2; i++) {
      const resumed = await browser.call('ready');
      assert.equal(resumed.state, 'ready', resumed.reason);
      assert.equal(resumed.sessionId, manual.sessionId);
      assert.equal(saves, 1);
    }
    const page = await browser.call('read-text');
    assert.equal(page.state, 'ready', page.reason);
    assert.equal(page.sessionId, manual.sessionId);
    const link = page.controls.find(control => control.label === 'Download CSV');
    const file = await browser.call('download-attachment', { frameId: page.frameId, x: link.x, y: link.y });
    assert.equal(file.state, 'ready', file.reason);
    assert.deepEqual(await fs.readFile(file.filePath), csv);
    assert.equal((await browser.call('read-dom')).state, mode === 'normal' ? 'ready' : 'error');
    assert.equal(pages, 1);
    assert.equal(downloads, 1);
    await browser.close();
    assert.equal(saves, 2);
  } finally {
    completeLogin.resolve();
    await browser?.close().catch(() => browser.abort());
    await listener?.stop();
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('signed hidden presentation preserves auth and original lease through visible setup and hidden resume', { skip: process.env.TRELIO_VISUAL_EXTENSION_TEST !== '1', timeout: 180_000 }, async t => {
  const dependencies = await loadVisualDependencies({ root: fileURLToPath(new URL('../host-runtime/scripts/visual-browser-dependencies/', import.meta.url)), install: false });
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'trelio-hidden-setup-')));
  let snapshot, writes = 0, restored = false, persistentRestored = false;
  const server = http.createServer((request, response) => {
    if (request.url === '/login') response.setHeader('Set-Cookie', ['fixture_hidden=SYNTHETIC_SESSION; HttpOnly; SameSite=Strict; Path=/',
      'fixture_persistent=SYNTHETIC_PERSISTENT; Max-Age=86400; HttpOnly; SameSite=Strict; Path=/']);
    if (request.url === '/after' && request.headers.cookie?.includes('fixture_persistent=SYNTHETIC_PERSISTENT')) persistentRestored = true;
    if (request.url === '/after' && request.headers.cookie?.includes('fixture_hidden=SYNTHETIC_SESSION')) restored = true;
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    response.end('<!doctype html><body><h1>Visible setup fixture</h1><button>Ordinary control</button></body>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const lease = { deadlineAt: Date.now() + 150_000 }, deadline = lease.deadlineAt;
  const store = { directory, async prepare() {}, async read() { return snapshot; },
    async write(value) { snapshot = structuredClone(value); writes++; }, close() {} };
  // Use the new signed presentation, not testHeadless. The explicit setup must
  // launch a genuine headed browser on every native OS before returning to
  // hidden work; normal input and observations stay closed during human input.
  const browser = new ExtensionVisualBrowser({ dependencies, store, presentation: 'hidden', origins: [origin],
    externalNavigation: true, profileAuthentication: true,
    policy: createVisualOriginPolicy({ origins: [origin], externalNavigation: true, allowLoopback: true }), lease });
  const sessionId = browser.sessionId;
  try {
    const first = await browser.call('navigate', { url: origin });
    assert.equal(first.state, 'ready');
    assert.equal((await browser.call('setup', { url: `http://localhost:${server.address().port}/login` })).state, 'manual_input_required');
    assert.equal(writes, 1, 'the stopped hidden profile was persisted before visible setup');
    assert.equal((await browser.call('screenshot')).reason, 'manual_control_active');
    assert.equal((await browser.call('ready')).state, 'saved_unverified');
    assert.equal(writes, 2, 'human completion persisted before observations can resume');
    const savedPreferences = JSON.parse(Buffer.from(JSON.parse(gunzipSync(Buffer.from(snapshot.profile, 'base64')))
      .find(file => file.path === 'Default/Preferences').data, 'base64'));
    assert.equal(savedPreferences.signin.allowed, false, 'native Chromium retained browser sign-in isolation');
    assert.equal(savedPreferences.signin.allowed_on_next_startup, false, 'the next-startup preference cannot re-enable sign-in');
    const resumed = await browser.call('navigate', { url: `http://localhost:${server.address().port}/after` });
    assert.equal(resumed.state, 'ready');
    assert.equal(restored, true, 'the hidden resumed document receives the exact synthetic auth');
    assert.equal(persistentRestored, true, 'persistent auth also survives the visible-to-hidden restart');
    assert.equal(browser.sessionId, sessionId);
    assert.equal(lease.deadlineAt, deadline, 'human setup never renews the original lease');
    assert.notEqual(resumed.frameId, first.frameId);
    assert.equal((await browser.call('click', { frameId: first.frameId, x: 10, y: 10 })).reason, 'stale_frame');
  } finally {
    await browser.close().catch(() => browser.abort());
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('closing a retired extension connection cannot fail the restored browser’s first capture', {
  skip: process.env.TRELIO_VISUAL_EXTENSION_TEST !== '1', timeout: 90_000,
}, async t => {
  const dependencies = await loadVisualDependencies({
    root: fileURLToPath(new URL('../host-runtime/scripts/visual-browser-dependencies/', import.meta.url)), install: false,
  });
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'trelio-visual-retired-socket-')));
  const server = http.createServer((_req, response) => {
    response.setHeader('Content-Type', 'text/html');
    response.end('<!doctype html><title>Connection recovery fixture</title><body>Fixture</body>');
  });
  const listener = ownFixtureHttpServer(server, t.signal);
  let browser, window, snapshot, writes = 0, generation = 0, previousClose, delivered = false;
  const captures = [];
  class OrderedSocketServer extends dependencies.WebSocketServer {
    handleUpgrade(request, socket, head, callback) {
      super.handleUpgrade(request, socket, head, ws => {
        const current = ++generation, on = ws.on;
        ws.on = function (event, receive) {
          if (current === 1 && event === 'close') {
            // The genuine close still runs WebSocketServer's own cleanup.
            // Only the host's observation is delayed across the new launch.
            return on.call(this, event, (...args) => { previousClose = () => receive.apply(this, args); });
          }
          if (current === 2 && event === 'message') {
            return on.call(this, event, data => {
              receive.call(this, data);
              const stage = JSON.parse(data.toString());
              if (stage.kind !== 'navigation_fixture_stage' || stage.phase !== 'compositor_capture' || !previousClose) return;
              const close = previousClose;
              previousClose = undefined;
              delivered = true;
              close();
            });
          }
          return on.call(this, event, receive);
        };
        callback(ws);
      });
    }
  }
  try {
    await listener.listen();
    const origin = `http://127.0.0.1:${server.address().port}`;
    browser = new ExtensionVisualBrowser({
      dependencies: { ...dependencies, WebSocketServer: OrderedSocketServer },
      store: { directory, async read() { return snapshot; }, async prepare() {}, async write(value) {
        snapshot = structuredClone(value); writes++;
      }, close() {} },
      policy: createVisualOriginPolicy({ origins: [origin], allowLoopback: true }), origins: [origin],
      lease: { deadlineAt: Date.now() + 65_000 }, testHeadless: true,
      testWindowController: value => { window = value; },
      testDiagnostics: value => { if (value.stage === 'navigation_transport') captures.push(value.outcome); },
    });
    assert.equal((await browser.call('setup', { url: `${origin}/login` })).state, 'manual_input_required');
    await window.close().catch(() => {});
    for (let i = 0; i < 300 && (await browser.call('status')).state !== 'saved_unverified'; i++)
      await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal((await browser.call('status')).state, 'saved_unverified');
    assert.equal(writes, 1);
    const restored = await browser.call('navigate', { url: `${origin}/restored` });
    assert.equal(delivered, true, 'the previous close reached the host during the real new capture');
    assert.equal(restored.state, 'ready');
    assert.deepEqual(captures, ['sent', 'reply_received'], 'no retry or second capture');
    assert.equal(writes, 1);
  } finally {
    await browser?.close().catch(() => browser.abort());
    await listener.stop();
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

for (const nativeQuit of [false, true]) test(`closing across a live extension disconnect saves offline rotation and logout without replay: nativeQuit=${nativeQuit}`, {
  skip: process.env.TRELIO_VISUAL_EXTENSION_TEST !== '1' || (nativeQuit && process.platform !== 'darwin'), timeout: 90_000,
}, async t => {
  const dependencies = await loadVisualDependencies({ install: false });
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'visual-auth-reconnect-')));
  const previous = randomUUID(), rotated = randomUUID();
  let browser, controller, socket, snapshot, change, dropOnRead = false, writes = 0, restores = 0;
  const visits = [], updates = [], restored = [];
  const server = http.createServer(async (request, response) => {
    // Keep an ordinary site's response outstanding until the private socket
    // has actually closed. A second request proves the browser applied the
    // Set-Cookie before the host may proceed. No cookie data leaves the site.
    const cookie = request.headers.cookie;
    const set = value => response.setHeader('Set-Cookie',
      'session=' + value + '; Path=/; HttpOnly; SameSite=Strict' + (value ? '' : '; Max-Age=0'));
    response.setHeader('Content-Type', 'text/html');
    if (request.url === '/rotate' || request.url === '/logout') {
      visits.push(request.url);
      if (request.url === '/rotate') set(previous);
      else restored.push(cookie === 'session=' + rotated);
      response.end('<!doctype html><title>Login</title><p>Ready</p><script>fetch("/update").then(()=>fetch("/seen"))</script>');
      return;
    }
    if (request.url === '/update') {
      const current = change;
      await current.release.promise;
      updates.push(current.route);
      set(current.route === '/rotate' ? rotated : '');
    }
    if (request.url === '/seen') change.seen.resolve(change.route === '/rotate'
      ? cookie === 'session=' + rotated : cookie === undefined);
    if (request.url === '/verify') {
      visits.push(request.url);
      restored.push(cookie === undefined);
    }
    response.end('<!doctype html><title>Local site</title><p>Ready</p>');
  });
  const listener = ownFixtureHttpServer(server, t.signal);
  class DisconnectServer extends dependencies.WebSocketServer {
    handleUpgrade(request, transport, head, callback) {
      super.handleUpgrade(request, transport, head, ws => {
        socket = ws;
        const send = ws.send;
        ws.send = function (data, ...args) {
          const { operation } = JSON.parse(data);
          if (operation === 'restore-session-auth') restores++;
          if (dropOnRead && operation === 'snapshot-session-auth') {
            dropOnRead = false;
            ws.terminate();
            return;
          }
          return send.call(this, data, ...args);
        };
        callback(ws);
      });
    }
  }
  const store = { directory, async read() { return snapshot; }, async prepare() {},
    async write(value) { snapshot = value; writes++; }, close() {} };
  t.signal.addEventListener('abort', () => { change?.release.resolve(); browser?.abort(); }, { once: true });
  try {
    await listener.listen();
    const origin = 'http://127.0.0.1:' + server.address().port;
    for (const route of ['/rotate', '/logout', '/verify']) {
      change = { route, release: Promise.withResolvers(), seen: Promise.withResolvers() };
      browser = new ExtensionVisualBrowser({ dependencies: { ...dependencies, WebSocketServer: DisconnectServer },
        policy: createVisualOriginPolicy({ origins: [origin], allowLoopback: true }), origins: [origin], store,
        testWindowController: value => { controller = value; },
        presentation: 'hidden', observationMode: 'text', lease: { deadlineAt: Date.now() + 60_000 } });
      assert.equal((await browser.call('navigate', { url: origin + route })).state, 'ready');
      if (route === '/logout') assert.equal(restored[0], true, 'restart lost the updated login');
      if (route === '/verify') assert.equal(restored[1], true, 'restart undid the explicit logout');
      if (route !== '/verify') {
        socket.once('close', change.release.resolve);
        if (route === '/rotate' || nativeQuit) socket.terminate();
        else dropOnRead = true;
        if (nativeQuit) {
          // Quit as soon as the site has observed the new state. The host
          // cannot keep Chromium alive to wait for a reconnect in this case.
          assert.equal(await change.seen.promise, true);
          requestMacFixtureQuit(controller);
        }
      }
      if (!nativeQuit && route === '/rotate') assert.equal(await change.seen.promise, true);
      const result = await browser.close();
      assert.equal(result.state, 'closed');
      if (!nativeQuit && route === '/logout') assert.equal(await change.seen.promise, true);
      browser = undefined;
    }
    assert.deepEqual(visits, ['/rotate', '/logout', '/verify']);
    assert.deepEqual(updates, ['/rotate', '/logout']);
    assert.equal(writes, 3);
    assert.equal(restores, 3, 'only a fresh process may restore from disk');
  } finally {
    change?.release.resolve();
    browser?.abort();
    await listener.stop();
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

// Ask only the native process launched by this fixture to quit. Acceptance
// does not prove exit; both tests verify the resulting stopped profile.
function requestMacFixtureQuit(controller) {
  const script = 'ObjC.import("AppKit");function run(a){const app=$.NSRunningApplication.runningApplicationWithProcessIdentifier(Number(a[0]));return app.isNil()?"absent":(app.terminate?"accepted":"refused")}';
  const result = execFileSync('/usr/bin/osascript', ['-l', 'JavaScript', '-e', script, String(controller.processId())],
    { encoding: 'utf8', timeout: 60_000 });
  assert.equal(result.trim(), 'accepted');
}

test('macOS quit while the final auth read loses its socket waits for native exit before committing the login', {
  skip: process.platform !== 'darwin' || process.env.TRELIO_VISUAL_EXTENSION_TEST !== '1', timeout: 120_000,
}, async t => {
  const dependencies = await loadVisualDependencies({ install: false });
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'visual-auth-quit-')));
  const login = randomUUID(), rotation = randomUUID();
  let browser, controller, snapshot, interrupt, writes = 0, drops = 0;
  const received = [];
  const server = http.createServer((request, response) => {
    // Exercise both the native persistent database and the streamed session
    // jar. Only the synthetic site compares the HttpOnly values, irrespective
    // of which cookie Chromium restores first.
    const matchesLogin = value => {
      const cookies = request.headers.cookie?.split('; ') ?? [];
      return cookies.includes('fixture=' + value) && cookies.includes('session=' + value);
    };
    if (['/login', '/rotate', '/logout', '/crash'].includes(request.url)) {
      const value = request.url === '/login' ? login : rotation;
      const cookie = value + '; Path=/; HttpOnly; SameSite=Strict';
      const logout = request.url === '/logout';
      response.setHeader('Set-Cookie', [
        'fixture=' + cookie + (logout ? '; Max-Age=0' : '; Max-Age=1200'),
        'session=' + cookie + (logout ? '; Max-Age=0' : ''),
      ]);
    }
    if (request.url === '/rotate') received.push(matchesLogin(login));
    if (request.url === '/logout') received.push(matchesLogin(rotation));
    if (request.url === '/crash' || request.url === '/verify') {
      received.push(request.headers.cookie === undefined);
    }
    response.setHeader('Content-Type', 'text/html');
    response.end('<!doctype html><title>Session fixture</title><p>Ready</p>');
  });
  const listener = ownFixtureHttpServer(server, t.signal);
  class ClosingSocketServer extends dependencies.WebSocketServer {
    handleUpgrade(request, socket, head, callback) {
      super.handleUpgrade(request, socket, head, ws => {
        const send = ws.send;
        ws.send = function (data, ...args) {
          if (!interrupt || JSON.parse(data).operation !== 'snapshot-session-auth') return send.call(this, data, ...args);
          // Force the observed order on a real browser: the pending read
          // rejects before Node observes exit. Do not rely on a sleep or on
          // Chromium delivering a final window event during OS shutdown.
          const stop = interrupt;
          interrupt = undefined;
          drops++;
          ws.once('close', stop);
          ws.terminate();
        };
        callback(ws);
      });
    }
  }
  const store = { directory, async read() { return snapshot; }, async prepare() {},
    async write(value) { snapshot = value; writes++; }, close() {} };
  t.signal.addEventListener('abort', () => browser?.abort(), { once: true });
  try {
    await listener.listen();
    const origin = 'http://127.0.0.1:' + server.address().port;
    for (const route of ['/login', '/rotate', '/logout', '/crash', '/verify']) {
      browser = new ExtensionVisualBrowser({ dependencies: { ...dependencies, WebSocketServer: ClosingSocketServer },
        policy: createVisualOriginPolicy({ origins: [origin], allowLoopback: true }), origins: [origin], store,
        presentation: 'hidden', observationMode: 'text', lease: { deadlineAt: Date.now() + 90_000 },
        testWindowController: value => { controller = value; } });
      assert.equal((await browser.call('navigate', { url: origin + route })).state, 'ready');
      if (route === '/rotate' || route === '/logout') interrupt = () => requestMacFixtureQuit(controller);
      if (route === '/crash') interrupt = () => controller.crash();
      const close = await browser.close();
      assert.equal(close.reason, route === '/crash' ? 'browser_process_lost' : 'none');
      assert.equal(writes, { '/login': 1, '/rotate': 2, '/logout': 3, '/crash': 3, '/verify': 4 }[route]);
      browser = undefined;
    }
    assert.equal(drops, 3);
    assert.deepEqual(received, [true, true, true, true]);
  } finally {
    browser?.abort();
    await listener.stop();
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('a clean native quit of hidden Chromium preserves a rotated persistent login on the next launch', {
  skip: process.env.TRELIO_VISUAL_EXTENSION_TEST !== '1', timeout: 180_000,
}, async t => {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'visual-clean-quit-')));
  const initial = randomUUID(), rotated = randomUUID();
  let restoredInitial = false, restoredRotation = false, restoredLogout = false, crashPreservedLogout = false;
  let snapshot, browser, controller;
  const server = http.createServer((request, response) => {
    // The local provider alone can observe its HttpOnly cookie. The fixture
    // reports only whether the expected rotation reached the next process.
    const cookie = request.headers.cookie;
    if (['/login', '/rotate', '/crash'].includes(request.url)) {
      if (request.url === '/rotate') restoredInitial = cookie === 'fixture=' + initial;
      if (request.url === '/crash') restoredLogout = cookie === undefined;
      const value = request.url === '/login' ? initial : rotated;
      response.setHeader('Set-Cookie', 'fixture=' + value + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=1200');
    }
    if (request.url === '/logout') {
      restoredRotation = cookie === 'fixture=' + rotated;
      response.setHeader('Set-Cookie', 'fixture=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0');
    }
    if (request.url === '/verify') crashPreservedLogout = cookie === undefined;
    response.setHeader('Content-Type', 'text/html');
    response.end('<!doctype html><title>Fixture</title><p>Local session</p>');
  });
  const listener = ownFixtureHttpServer(server, t.signal);
  t.signal.addEventListener('abort', () => browser?.abort(), { once: true });
  try {
    await listener.listen();
    const origin = 'http://127.0.0.1:' + server.address().port;
    const dependencies = await loadVisualDependencies({ install: false });
    const store = { directory, async read() { return snapshot; }, async prepare() {},
      async write(value) { snapshot = value; }, close() {} };
    for (const route of ['/login', '/rotate', '/logout', '/crash', '/verify']) {
      let nativeExit;
      const lifecycle = [];
      const exited = new Promise(resolve => { nativeExit = resolve; });
      if (route === '/rotate') {
        // A previous runtime could save the last streamed session row beside
        // a newer, persistent replacement flushed by native Quit. Reproduce
        // that exact old archive without relying on a socket timing window.
        snapshot.sessionCookies.push({ name: 'fixture', value: randomUUID(), domain: '127.0.0.1',
          path: '/', hostOnly: true, httpOnly: true, secure: false, sameSite: 'strict' });
      }
      browser = new ExtensionVisualBrowser({ dependencies, store,
        policy: createVisualOriginPolicy({ origins: [origin], allowLoopback: true }), origins: [origin],
        // The expiry must outlive this test. Otherwise its ordinary close could
        // make an ignored final-window notification appear to have succeeded.
        presentation: 'hidden', observationMode: 'text', lease: { deadlineAt: Date.now() + 210_000 },
        testWindowController: value => { controller = value; },
        testDiagnostics: event => {
          if (event.stage === 'browser_exit') nativeExit(event);
          if (['window_event', 'windows_closed', 'browser_exit', 'startup_handshake', 'close_browser', 'close_snapshot'].includes(event.stage)) {
            lifecycle.push(event);
          }
        },
      });
      const frame = await browser.call('navigate', { url: origin + route });
      assert.equal(frame.state, 'ready', JSON.stringify({ route, reason: frame.reason, diagnostic: frame.diagnostic, lifecycle }));
      if (route === '/rotate' || route === '/logout') {
        assert.ok(restoredInitial, 'the second Chromium process received the original login');
        // Simulate the OS quit of the precise owned process on macOS and the
        // user closing the final owned window on other platforms. The socket
        // can disappear before the extension acknowledges window removal.
        // Native exit and the restored provider session are the evidence.
        if (process.platform === 'darwin') {
          requestMacFixtureQuit(controller);
        } else {
          await controller.close().catch(error => { if (error.code !== 'operation_failed') throw error; });
        }
        const stopped = await exited;
        assert.equal(stopped.exitCode, 0);
        assert.equal(stopped.signal, null);
      } else if (route === '/crash') {
        // A killed browser has no confirmed stopped-profile flush. It must
        // leave the preceding deliberate logout intact even after a new Set-Cookie.
        controller.crash();
        const stopped = await exited;
        assert.ok(stopped.signal === 'SIGKILL' || stopped.exitCode !== 0, 'the interrupted native process did not exit cleanly');
      }
      const close = await browser.close();
      assert.equal(close.state, route === '/crash' ? 'error' : 'closed');
      assert.equal(close.reason, route === '/crash' ? 'browser_process_lost' : 'none');
      browser = undefined;
    }
    assert.ok(restoredRotation, 'the third Chromium process received the rotated login');
    assert.ok(restoredLogout, 'the fourth Chromium process received the deliberate logout');
    assert.ok(crashPreservedLogout, 'the interrupted browser did not replace the preceding durable logout');
  } finally {
    await browser?.close().catch(() => browser.abort());
    await listener.stop();
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('manual window close and ready save once before unlocking images; crash preserves the previous snapshot', { skip: process.env.TRELIO_VISUAL_EXTENSION_TEST !== '1', timeout: 180_000 }, async t => {
  const dependencies = await loadVisualDependencies({ root: fileURLToPath(new URL('../host-runtime/scripts/visual-browser-dependencies/', import.meta.url)), install: false });
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'trelio-extension-manual-')));
  let snapshot, writes = 0, window, restored = false, logout = false, logoutObserved = false;
  const server = http.createServer((request, response) => {
    if (request.url === '/login') response.setHeader('Set-Cookie', 'manual_fixture=SYNTHETIC; HttpOnly; SameSite=Strict; Path=/');
    if (request.url === '/keep' && logout) {
      if (!request.headers.cookie?.includes('manual_fixture=SYNTHETIC')) logoutObserved = true;
      response.setHeader('Set-Cookie', 'manual_fixture=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
    }
    if (request.url === '/restore' && request.headers.cookie?.includes('manual_fixture=SYNTHETIC')) restored = true;
    response.setHeader('Content-Type', 'text/html'); response.end('<!doctype html><body style="background:#def;height:1400px">Synthetic manual fixture<script>setInterval(()=>fetch("/keep"),100)</script></body>');
  });
  const ownedServer=ownFixtureHttpServer(server,t.signal);await ownedServer.listen();
  const origin = `http://127.0.0.1:${server.address().port}`;
  const store = { directory, async read() { return snapshot; }, async prepare() {}, async write(value) { snapshot = structuredClone(value); writes++; }, close() {} };
  const diagnostics = [];
  const create = () => new ExtensionVisualBrowser({ dependencies, store, policy: createVisualOriginPolicy({ origins: [origin], allowLoopback: true }), origins: [origin], lease: { deadlineAt: Date.now() + 150_000 }, testHeadless: process.env.TRELIO_VISUAL_EXTENSION_HEADED !== '1', testWindowController: value => { window = value; }, testDiagnostics: value => diagnostics.push(value) });
  let browser = create(),phase='start',completion='none',primaryFailure=null,lastState='none',lastReason='none';
  const abortOwned=()=>browser.abort();t.signal.addEventListener('abort',abortOwned,{once:true});
  const call=async(operation,args)=>{
    phase=operation;const result=await browser.call(operation,args);
    lastState=['ready','error','manual_input_required','saved_unverified'].includes(result?.state)?result.state:'other';
    lastReason=['none','bootstrap_failed','manual_control_active','operation_failed','lease_expired','storage_unavailable','browser_process_lost'].includes(result?.reason)?result.reason:'other';
    return result;
  };
  const diagnose=()=>console.log(JSON.stringify({fixture:'visual-manual-failure',phase,completion,lastState,lastReason,writes,
    failure:primaryFailure?.code==='ERR_ASSERTION'?'assertion':t.signal.aborted?'timeout':'operation',
    // Report the original closed failure BEFORE async cleanup can block its
    // TAP record. Native exception prose/paths and browser state stay private.
    code:['EBUSY','EPERM','EACCES','ENOENT','ENOTEMPTY','operation_failed','storage_unavailable','browser_process_lost'].includes(primaryFailure?.code)?primaryFailure.code:'other',
    syscall:['open','unlink','rmdir','scandir','lstat','rename'].includes(primaryFailure?.syscall)?primaryFailure.syscall:null,
    lifecycle:diagnostics.slice(-18).map(value=>value.stage),failedTarget:diagnostics.findLast(value=>value.target)?.target??null,ownedBrowserRunning:Boolean(window?.running())}));
  t.signal.addEventListener('abort',diagnose,{once:true});
  try {
    for (completion of ['window_close', 'ready', 'logout_window_close']) {
      diagnostics.push({ stage: completion });
      assert.equal((await call('setup', { url: `${origin}/login` })).state, 'manual_input_required', JSON.stringify(diagnostics));
      if (process.env.TRELIO_VISUAL_EXTENSION_HEADED === '1') {
        assert.equal((await window.windowState()).minimized, false, 'initial setup presents the owned window before returning');
      }
      if (process.platform === 'win32' && process.env.TRELIO_VISUAL_EXTENSION_HEADED === '1') {
        let state = await window.minimize();
        const until = Date.now() + 30_000;
        while (!state.minimized && Date.now() < until) {
          await new Promise(resolve => setTimeout(resolve, 50));
          state = await window.windowState();
        }
        assert.equal(state.minimized, true, 'Windows fixture withdrew the owned window');
        const shown = await call('show-login');
        assert.equal(shown.state, 'manual_input_required');
        state = await window.windowState();
        assert.equal(state.count, 1, 'explicit show reuses the same Windows window');
        if (shown.manualWindowPresentation === 'focused') assert.equal(state.minimized, false);
        else assert.equal(shown.manualWindowPresentation, 'attention_requested');
      }
      assert.equal((await call('show-login')).image, undefined);
      assert.equal((await call('screenshot')).reason, 'manual_control_active');
      assert.equal((await call('type-text', { frameId: 'invalid', text: 'blocked' })).reason, 'manual_control_active');
      const before = writes;
      if (completion === 'logout_window_close') {
        logout = true;
        for (let i = 0; i < 300 && !logoutObserved; i++) await new Promise(resolve => setTimeout(resolve, 100));
        assert.equal(logoutObserved, true, 'the fixture browser completed explicit logout before the user closed its window');
      }
      if (completion === 'ready') assert.equal((await call('ready')).state, 'saved_unverified');
      else {phase='user_window_close';await window.close().then(value => diagnostics.push({ stage: 'fixture_close_reply', state: value.state, reason: value.reason })).catch(() => diagnostics.push({ stage: 'fixture_close_disconnected' })); } // UI close can race its socket's graceful shutdown.
      for (let i = 0; i < 300 && (await call('status')).state !== 'saved_unverified'; i++) await new Promise(resolve => setTimeout(resolve, 100));
      assert.equal((await call('status')).state, 'saved_unverified');
      assert.equal(writes, before + 1, 'the final manual snapshot is saved once');
      restored = false;
      assert.equal((await call('navigate', { url: `${origin}/restore` })).state, 'ready');
      assert.equal(restored, completion !== 'logout_window_close', 'window-close retains login but never resurrects an explicit logout');
      phase='cycle_close';await browser.close(); browser = create();
    }
    assert.equal((await call('navigate', { url: `${origin}/restore` })).state, 'ready');
    const before = writes, previous = structuredClone(snapshot);
    phase='crash';window.crash();
    for (let i = 0; i < 300 && (await call('status')).reason !== 'browser_process_lost'; i++) await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal((await call('status')).reason, 'browser_process_lost');
    phase='crash_close';await browser.close(); assert.equal(writes, before); assert.deepEqual(snapshot, previous);
  } catch(error){primaryFailure=error;diagnose();throw error;} finally {
    // Cancel the exact owned producer BEFORE waiting for HTTP close: it may
    // still be issuing the fixture's periodic requests after close() failed.
    // Never wait behind that failed browser queue or replace its assertion.
    let cleanupFailed=false;
    if(primaryFailure||t.signal.aborted)try{browser.abort();}catch{cleanupFailed=true;}
    try{await ownedServer.stop();}catch{cleanupFailed=true;}
    try{
      if(!primaryFailure&&!t.signal.aborted)await browser.close().catch(()=>browser.abort());
      // Preserve a failed native profile instead of entering recursive removal
      // retries on the very sharing violation being diagnosed. The listener
      // and exact producer are already stopped independently above. Successful
      // scenarios still prove complete cleanup; a failure keeps its assertion.
      if(!primaryFailure&&!t.signal.aborted)await fs.rm(directory,{recursive:true,force:true,maxRetries:10,retryDelay:200});
    }catch{cleanupFailed=true;}finally{
      t.signal.removeEventListener('abort',abortOwned);t.signal.removeEventListener('abort',diagnose);
      console.log(JSON.stringify({fixture:'visual-manual',diagnostics}));
    }
    if(cleanupFailed&&!primaryFailure)throw new Error('visual_manual_fixture_cleanup_failed');
  }
});

// Eleven dispatched navigations after startup, including accepted link
// follows and refused documents. Rejected link lookups send no request.
const documentPacingBudgetMs = 11 * 15_000;
test('document guard follows headerless redirects, blocks final files and isolates rejected subframes', { skip: process.env.TRELIO_VISUAL_EXTENSION_TEST !== '1', timeout: 120_000 + documentPacingBudgetMs }, async () => {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'trelio-extension-redirect-')));
  let childRequests = 0;
  const linkRequests = [];
  const children = new Set();
  const server = http.createServer((request, response) => {
    if (request.url === '/embedded-link-fixture') {
      response.setHeader('Content-Type', 'text/html');
      const otherOrigin = `http://localhost:${server.address().port}`;
      response.end(`<!doctype html><body>
        <iframe style="position:absolute;left:40px;top:50px;border:4px solid" src="/link-fixture"></iframe>
        <iframe style="position:absolute;left:440px;top:50px;border:4px solid" src="${otherOrigin}/link-fixture"></iframe>
        </body>`);
      return;
    }
    if (['/link-fixture', '/chat-detail', '/unexpected-click', '/unexpected-download'].includes(request.url)) {
      linkRequests.push(request.url);
      response.setHeader('Content-Type', 'text/html');
      response.end(request.url === '/link-fixture'
        ? `<!doctype html><body>
          <a style="position:absolute;left:20px;top:20px" href="/chat-detail"
             onclick="fetch('/unexpected-click');return false">Open conversation</a>
          <a style="position:absolute;left:20px;top:70px" href="/unexpected-download" download>Download file</a>
          <button style="position:absolute;left:20px;top:110px"
            onclick="fetch('/unexpected-click')">Script control</button>
          </body>`
        : '<!doctype html><body>Verified conversation</body>');
      return;
    }
    if (request.url === '/short' || request.url === '/chain') {
      response.writeHead(request.url === '/short' ? 301 : 302, { Location: request.url === '/short' ? '/detail' : '/short' }); response.end(); return;
    }
    if (request.url === '/json') { response.setHeader('Content-Type', 'application/json'); response.end('{"synthetic":"must not be observed"}'); return; }
    if (request.url === '/binary-location') { response.writeHead(200, { 'Content-Type': 'application/octet-stream', Location: '/detail' }); response.end('SYNTHETIC_NOT_A_REDIRECT'); return; }
    if (request.url === '/attachment') { response.writeHead(200, { 'Content-Type': 'text/html', 'Content-Disposition': 'attachment; filename=synthetic.html' }); response.end('SYNTHETIC_ATTACHMENT'); return; }
    if (request.url === '/missing-type') { response.end('SYNTHETIC_WITHOUT_CONTENT_TYPE'); return; }
    if (request.url === '/parent') {
      response.setHeader('Content-Type', 'text/html');
      // Real embedded apps may redirect with a binary MIME type. Keep a
      // different-site iframe too so a separate Chromium target is exercised.
      const otherSite = `http://localhost:${server.address().port}`;
      response.end(`<!doctype html><body>Readable parent document
        <iframe hidden src="/blocked-child"></iframe>
        <iframe hidden src="/redirect-same-site"></iframe>
        <iframe hidden src="${otherSite}/foreign-parent"></iframe>
        </body>`);
      return;
    }
    if (request.url === '/foreign-parent') {
      response.setHeader('Content-Type', 'text/html');
      response.end('<!doctype html><iframe src="/redirect-other-site"></iframe><iframe src="/child-file"></iframe>');
      return;
    }
    if (request.url === '/redirect-same-site' || request.url === '/redirect-other-site') {
      response.writeHead(302, { 'Content-Type': 'application/binary', Location: request.url.replace('/redirect-', '/loaded-') });
      response.end();
      return;
    }
    if (request.url === '/loaded-same-site' || request.url === '/loaded-other-site') children.add(request.url);
    if (request.url === '/child-file') {
      // A Location header on a final 200 response is not a redirect. The
      // iframe's HTML response must not be allowed to execute its script.
      response.writeHead(200, { 'Content-Type': 'application/octet-stream', Location: '/unexpected-child',
        'X-Content-Type-Options': 'nosniff' });
      response.end('<!doctype html><script>fetch("/unexpected-child")</script>');
      return;
    }
    if (request.url === '/unexpected-child') children.add(request.url);
    if (request.url === '/blocked-child') {
      childRequests++;
      // Match the native DNR MIME prefix, but fail the exact Fetch guard so
      // real Chromium delivers a rejected child Document to the extension.
      response.setHeader('Content-Type', 'text/html-invalid');
      response.end('SYNTHETIC_UNSUPPORTED_CHILD');
      return;
    }
    response.setHeader('Content-Type', 'text/html'); response.end('<!doctype html><body>Completed synthetic redirect</body>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const dependencies = await loadVisualDependencies({ root: fileURLToPath(new URL('../host-runtime/scripts/visual-browser-dependencies/', import.meta.url)), install: false });
  const store = { directory, async read() {}, async prepare() {}, async write() {}, close() {} };
  const browser = new ExtensionVisualBrowser({ dependencies, store, policy: createVisualOriginPolicy({ origins: [origin], allowLoopback: true }), origins: [origin], observationMode: 'text', lease: { deadlineAt: Date.now() + 110_000 + documentPacingBudgetMs }, testHeadless: process.env.TRELIO_VISUAL_EXTENSION_HEADED !== '1' });
  try {
    for (const suffix of ['/short', '/chain']) {
      const result = await browser.call('navigate', { url: origin + suffix });
      assert.equal(result.state, 'ready', JSON.stringify({ state: result.state, reason: result.reason }));
      assert.match(result.text, /Completed synthetic redirect/);
    }
    let linkFrame = await browser.call('navigate', { url: origin + '/link-fixture' });
    const refusedDownload = await browser.call('follow-link', { frameId: linkFrame.frameId, x: 25, y: 76 });
    assert.equal(refusedDownload.reason, 'navigation_download_link');
    linkFrame = await browser.call('screenshot');
    const refusedScript = await browser.call('follow-link', { frameId: linkFrame.frameId, x: 25, y: 116 });
    assert.equal(refusedScript.reason, 'navigation_link_missing');
    linkFrame = await browser.call('screenshot');
    const openedLink = await browser.call('follow-link', { frameId: linkFrame.frameId, x: 25, y: 26 });
    assert.equal(openedLink.state, 'ready', JSON.stringify({ state: openedLink.state, reason: openedLink.reason }));
    assert.match(openedLink.text, /Verified conversation/);
    assert.deepEqual(linkRequests, ['/link-fixture', '/chat-detail']);

    // The target is inside a rendered embedded document with a nonzero
    // offset and border. The same coordinates in the foreign frame must
    // disclose no destination and must not invoke its page handler.
    linkFrame = await browser.call('navigate', { url: origin + '/embedded-link-fixture' });
    const foreignLink = await browser.call('follow-link', { frameId: linkFrame.frameId, x: 469, y: 80 });
    assert.equal(foreignLink.reason, 'navigation_frame_unavailable');
    linkFrame = await browser.call('screenshot');
    const framedLink = await browser.call('follow-link', { frameId: linkFrame.frameId, x: 69, y: 80 });
    assert.equal(framedLink.state, 'ready', JSON.stringify({ state: framedLink.state, reason: framedLink.reason }));
    assert.match(framedLink.text, /Verified conversation/);
    assert.deepEqual(linkRequests, ['/link-fixture', '/chat-detail', '/link-fixture', '/link-fixture', '/chat-detail']);

    const parent = await browser.call('navigate', { url: origin + '/parent' });
    assert.equal(childRequests, 1, 'Chromium requested the embedded document');
    assert.equal(parent.state, 'ready', JSON.stringify({ state: parent.state, reason: parent.reason }));
    assert.match(parent.text, /Readable parent document/u);
    assert.deepEqual([...children].sort(), ['/loaded-other-site', '/loaded-same-site']);
    const read = await browser.call('read-text');
    assert.equal(read.state, 'ready');
    assert.match(read.text, /Readable parent document/u);
    for (const suffix of ['/json', '/binary-location', '/attachment', '/missing-type', '/blocked-child']) {
      const result = await browser.call('navigate', { url: origin + suffix });
      assert.equal(result.state, 'error');
      assert.equal(result.reason, 'document_blocked');
      assert.ok(['response_rejected', 'browser_error_page'].includes(result.documentDiagnostic?.stage),
        JSON.stringify({ state: result.state, diagnostic: result.documentDiagnostic }));
      if (result.documentDiagnostic?.stage === 'response_rejected')
        assert.equal(result.documentDiagnostic.httpStatus, 200);
      assert.equal(result.text, undefined);
      assert.equal(result.image, undefined);
    }
  } finally {
    await browser.close().catch(() => browser.abort());
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    // Windows may release Chromium's Account Web Data handle just after the
    // owned process has exited. Match the other native fixtures' bounded
    // cleanup; exhaustion still fails, and no document assertion is skipped.
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test('native Chromium downloads exact EPUB and TSV originals including empty sheets', {
  skip: process.env.TRELIO_VISUAL_EXTENSION_TEST !== '1', timeout: 90_000,
}, async () => {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'trelio-extension-originals-')));
  const expected = new Map([
    ['/stock', { bytes: Buffer.from('Код\tГород\r\n001\tТверь\r\n'), mimeType: 'text/tab-separated-values', extension: '.tsv' }],
    ['/empty', { bytes: Buffer.alloc(0), mimeType: 'text/tab-separated-values', extension: '.tsv' }],
    ['/book', { bytes: syntheticEpub(), mimeType: 'application/epub+zip', extension: '.epub' }],
  ]);
  const downloads = [];
  const server = http.createServer((request, response) => {
    const original = expected.get(request.url);
    if (original) {
      const { bytes, mimeType } = original;
      downloads.push(request.url);
      response.writeHead(200, {
        'Content-Type': mimeType, 'Content-Length': bytes.length, 'Content-Disposition': 'attachment',
      });
      response.end(bytes);
      return;
    }
    response.writeHead(200, { 'Content-Type': 'text/html' });
    response.end('<!doctype html><main style="font:25px sans-serif">Synthetic sheets'
      + '<a href="/stock" style="position:absolute;left:30px;top:60px">Stock sheet</a>'
      + '<a href="/empty" style="position:absolute;left:30px;top:120px">Empty sheet</a>'
      + '<a href="/book" style="position:absolute;left:30px;top:180px">Publication</a></main>');
  });
  let browser;
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const dependencies = await loadVisualDependencies({ root: fileURLToPath(new URL('../host-runtime/scripts/visual-browser-dependencies/', import.meta.url)), install: false });
    browser = new ExtensionVisualBrowser({ dependencies, store: { directory, async read() {}, async prepare() {}, async write() {}, close() {} },
      origins: [origin], policy: createVisualOriginPolicy({ origins: [origin], allowLoopback: true }), attachmentDownloads: true,
      observationMode: 'text', lease: { deadlineAt: Date.now() + 80_000 }, testHeadless: process.env.TRELIO_VISUAL_EXTENSION_HEADED !== '1' });
    let frame = await browser.call('navigate', { url: origin + '/' });
    for (const [source, y] of [['/stock', 75], ['/empty', 135], ['/book', 195]]) {
      assert.equal(frame.state, 'ready');
      const file = await browser.call('download-attachment', { frameId: frame.frameId, x: 50, y });
      const { bytes, mimeType, extension } = expected.get(source);
      assert.equal(file.mimeType, mimeType, JSON.stringify({ source, state: file.state, reason: file.reason }));
      assert.equal(file.sizeBytes, bytes.length);
      assert.equal(file.sha256, createHash('sha256').update(bytes).digest('hex'));
      assert.equal(path.extname(file.filePath), extension);
      assert.deepEqual(await fs.readFile(file.filePath), bytes);
      frame = await browser.call('read-text');
      assert.match(frame.text, /Synthetic sheets/u);
    }
    assert.deepEqual(downloads, [...expected.keys()]);
  } finally {
    if (browser) await browser.close().catch(() => browser.abort());
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test('native Chromium derives PNG thumbnails from one attachment click and retains a private file receipt', {
  skip: process.env.TRELIO_VISUAL_EXTENSION_TEST !== '1', timeout: 120_000,
}, async t => {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'visual-native-png-')));
  const landscape = syntheticPng(960, 540), portrait = syntheticPng(540, 960);
  const downloads = [];
  const server = http.createServer((request, response) => {
    const bytes = { '/landscape': landscape, '/portrait': portrait }[request.url];
    if (bytes) {
      downloads.push(request.url);
      response.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': bytes.length,
        'Content-Disposition': 'attachment; filename="original.png"' });
      response.end(bytes);
      return;
    }
    response.writeHead(200, { 'Content-Type': 'text/html' });
    response.end('<!doctype html><main><h1>Thumbnails fixture</h1>'
      + '<a href="/landscape">Landscape original</a><br><a href="/portrait">Portrait original</a></main>');
  });
  const listener = ownFixtureHttpServer(server, t.signal);
  let browser;
  try {
    await listener.listen();
    const origin = `http://127.0.0.1:${server.address().port}`;
    const root = fileURLToPath(new URL('../host-runtime/scripts/visual-browser-dependencies/', import.meta.url));
    browser = new ExtensionVisualBrowser({ dependencies: await loadVisualDependencies({ root, install: false }),
      store: { directory, async read() {}, async prepare() {}, async write() {}, close() {} }, origins: [origin],
      policy: createVisualOriginPolicy({ origins: [origin], allowLoopback: true }), attachmentDownloads: true,
      observationMode: 'text', semanticControls: true, presentation: 'hidden', lease: { deadlineAt: Date.now() + 105_000 } });
    t.signal.addEventListener('abort', () => browser.abort(), { once: true });
    const opened = await browser.call('navigate', { url: origin });
    assert.equal(opened.state, 'ready', opened.reason);
    for (const [label, original, maxEdge, width, height] of [
      ['Landscape original', landscape, 800, 800, 450],
      ['Portrait original', portrait, 200, 113, 200],
      ['Landscape original', landscape, 1600, 960, 540],
    ]) {
      const frame = await browser.call('read-text', { includeControls: true });
      assert.equal(frame.state, 'ready', frame.reason);
      assert.match(frame.text, /Thumbnails fixture/u);
      const control = frame.controls.find(control => control.label === label);
      assert.ok(control);
      const file = await browser.call('download-attachment', { frameId: frame.frameId, x: control.x, y: control.y, pngThumbnail: maxEdge });
      assert.equal(file.state, 'ready', file.reason);
      assert.equal(file.kind, 'trelio.browser-png-file/v1');
      assert.equal(file.sourceSha256, createHash('sha256').update(original).digest('hex'));
      assert.deepEqual([file.width, file.height], [width, height]);
      const saved = await fs.readFile(file.filePath);
      assert.equal(file.sizeBytes, saved.length);
      assert.equal(file.sha256, createHash('sha256').update(saved).digest('hex'));
      assert.deepEqual([saved.readUInt32BE(16), saved.readUInt32BE(20)], [width, height]);
    }
    assert.deepEqual(downloads, ['/landscape', '/portrait', '/landscape']);
    assert.equal((await fs.readdir(path.join(directory, 'attachments'))).length, 3);
    const after = await browser.call('read-text');
    assert.match(after.text, /Thumbnails fixture/u);
  } finally {
    await browser?.close().catch(() => browser.abort());
    await listener.stop();
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test('native Chromium rasterizes a downloaded SVG offscreen without exposing the source or fetching its links', {
  skip: process.env.TRELIO_VISUAL_EXTENSION_TEST !== '1', timeout: 120_000,
}, async t => {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'visual-native-svg-')));
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="160" height="90" viewBox="0 0 160 90">'
    + '<rect width="160" height="90" fill="white"/><path d="M16 20h128m-128 24h128m-128 24h128" stroke="black" stroke-width="0.2"/>'
    + '<a href="https://example.invalid/embedded-hyperlink"><rect x="16" y="78" width="8" height="6" fill="navy"/></a></svg>');
  const requests = [];
  let origin;
  const server = http.createServer((request, response) => {
    if (request.url === '/fixture' || request.url === '/external') {
      requests.push(request.url);
      const source = request.url === '/fixture' ? svg : Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="160" height="90">'
        + `<image width="160" height="90" href="${origin}/must-not-fetch"/></svg>`);
      response.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Content-Length': source.length,
        'Content-Disposition': 'attachment; filename="original.svg"' });
      response.end(source);
      return;
    }
    if (request.url !== '/') { requests.push(request.url); response.writeHead(404).end(); return; }
    response.writeHead(200, { 'Content-Type': 'text/html' });
    response.end('<!doctype html><link rel="icon" href="data:,"><h1>SVG fixture</h1>'
      + '<a href="/fixture">Self-contained SVG</a><br><a href="/external">External image SVG</a>');
  });
  const listener = ownFixtureHttpServer(server, t.signal);
  let browser;
  try {
    await listener.listen();
    origin = `http://127.0.0.1:${server.address().port}`;
    const root = fileURLToPath(new URL('../host-runtime/scripts/visual-browser-dependencies/', import.meta.url));
    browser = new ExtensionVisualBrowser({ dependencies: await loadVisualDependencies({ root, install: false }),
      store: { directory, async read() {}, async prepare() {}, async write() {}, close() {} }, origins: [origin],
      policy: createVisualOriginPolicy({ origins: [origin], allowLoopback: true }), attachmentDownloads: true,
      attachmentFilePolicy: { origins: [] }, observationMode: 'text', semanticControls: true, presentation: 'hidden',
      lease: { deadlineAt: Date.now() + 105_000 } });
    t.signal.addEventListener('abort', () => browser.abort(), { once: true });
    const opened = await browser.call('navigate', { url: origin });
    assert.equal(opened.state, 'ready', opened.reason);
    const get = async label => {
      const frame = await browser.call('read-text', { includeControls: true });
      assert.equal(frame.state, 'ready', frame.reason);
      assert.match(frame.text, /SVG fixture/u);
      const control = frame.controls.find(control => control.label === label);
      assert.ok(control);
      return browser.call('download-attachment', { frameId: frame.frameId, x: control.x, y: control.y, svgThumbnail: 1600 });
    };
    const receipt = await get('Self-contained SVG');
    assert.equal(receipt.state, 'ready', receipt.reason);
    assert.equal(receipt.kind, 'trelio.browser-png-file/v1');
    assert.equal(receipt.sourceSha256, createHash('sha256').update(svg).digest('hex'));
    assert.deepEqual([receipt.width, receipt.height], [1600, 900]);
    const file = await fs.readFile(receipt.filePath);
    assert.deepEqual([file.readUInt32BE(16), file.readUInt32BE(20)], [1600, 900]);
    assert.equal(receipt.sha256, createHash('sha256').update(file).digest('hex'));
    assert.equal((await get('External image SVG')).reason, 'attachment_unsupported');
    assert.deepEqual(requests, ['/fixture', '/external']);
    assert.deepEqual(await fs.readdir(path.join(directory, 'attachments')), [path.basename(receipt.filePath)]);
  } finally {
    await browser?.close().catch(() => browser.abort());
    await listener.stop();
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test('explicit incoming attachment uses browser transport, preserves the chat and delivers only verified local bytes', { skip: process.env.TRELIO_VISUAL_EXTENSION_TEST !== '1', timeout: 150_000 }, async t => {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'trelio-extension-attachment-')));
  const pdf = Buffer.from('%PDF-1.7\nSYNTHETIC_ATTACHMENT_NOT_MCP_TEXT\n%%EOF\n'), text = Buffer.from('Synthetic incoming document\n');
  const markdown = Buffer.from('# Синтетический заголовок\n\nОригинал в UTF-8.\n');
  const received = [], evidence = [];
  const server = http.createServer((request, response) => {
    received.push(request.url);
    if (request.url === '/redirect') { response.writeHead(302, { Location: '/file' }); response.end(); return; }
    if (request.url === '/file') { response.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': 'attachment; filename=untrusted-name.pdf; filename*=UTF-8\'\'%D0%A1%D0%BF%D0%B8%D1%81%D0%BE%D0%BA.PDF', 'Content-Length': pdf.length }); response.end(pdf); return; }
    if (request.url === '/csv') { response.writeHead(200, { 'Content-Type': 'text/csv', 'Content-Disposition': 'attachment' }); response.end('id,city\r\n1,Test'); return; }
    if (request.url === '/generated-markdown') {
      response.writeHead(200, { 'Content-Type': 'text/x-markdown; charset=utf-8', 'Content-Length': markdown.length });
      response.end(markdown);
      return;
    }
    if (request.url === '/text') { response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Disposition': 'attachment', 'Content-Length': text.length }); response.end(text); return; }
    if (request.url === '/html') { response.writeHead(200, { 'Content-Type': 'text/html', 'Content-Disposition': 'attachment; filename=pretend.pdf' }); response.end('<html>SYNTHETIC_SOURCE_MUST_NOT_EXPORT</html>'); return; }
    if (request.url === '/fake') { response.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Disposition': 'attachment' }); response.end('SYNTHETIC_NOT_PDF'); return; }
    if (request.url === '/large') { response.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Disposition': 'attachment', 'Content-Length': 30 * 1024 * 1024 }); response.end(); return; }
    const page = '<!doctype html><body style="font:25px sans-serif">Original synthetic chat<a target="_blank" download href="/redirect" style="position:absolute;left:30px;top:60px">PDF</a><a href="/csv" style="position:absolute;left:210px;top:120px">CSV</a><a href="/generated-markdown" style="position:absolute;left:210px;top:180px">Markdown</a><a href="/text" style="position:absolute;left:30px;top:120px">Text</a><a href="/html" style="position:absolute;left:30px;top:180px">HTML</a><a href="/fake" style="position:absolute;left:30px;top:240px">Invalid PDF</a><a href="/large" style="position:absolute;left:30px;top:300px">Large</a><button style="position:absolute;left:200px;top:60px" onclick="setTimeout(() =&gt; window.open(&quot;/file&quot;, &quot;_blank&quot;), 20)">Button file</button><script>Object.defineProperty(window,"open",{writable:false})</script>';
    response.setHeader('Content-Type', 'text/html');
    if (request.url === '/rebuild-document') {
      // document.open removes startup page listeners without a fresh browser
      // navigation. Only an attachment router installed on demand can work.
      const content = JSON.stringify(page).replaceAll('<', '\\u003c');
      response.end(`<!doctype html><script>setTimeout(() => {document.open();document.write(${content});document.close()},40)</script>`);
    } else response.end(page);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const dependencies = await loadVisualDependencies({ root: fileURLToPath(new URL('../host-runtime/scripts/visual-browser-dependencies/', import.meta.url)), install: false });
  const browser = new ExtensionVisualBrowser({ dependencies, testDiagnostics: value => evidence.push(value), store: { directory, async read() {}, async prepare() {}, async write() {}, close() {} }, policy: createVisualOriginPolicy({ origins: [origin], allowLoopback: true }), origins: [origin], observationMode: 'text', attachmentDownloads: true, lease: { deadlineAt: Date.now() + 140_000 }, testHeadless: process.env.TRELIO_VISUAL_EXTENSION_HEADED !== '1' });
  const focus = () => process.platform === 'darwin' && process.env.TRELIO_VISUAL_EXTENSION_HEADED === '1' ? execFileSync('/usr/bin/lsappinfo', ['front'], { encoding: 'utf8' }).trim() : null;
  try {
    let f = await browser.call('navigate', { url: origin + '/' }); assert.equal(f.state, 'ready');
    await new Promise(resolve => setTimeout(resolve, 1200)); const before = focus();
    const csv = await browser.call('download-attachment', { frameId: f.frameId, x: 230, y: 135, inlineMimeType: 'text/csv' });
    assert.equal(csv.kind, 'trelio.browser-inline-text/v1', JSON.stringify({ state: csv.state, reason: csv.reason }));
    assert.equal(csv.text, 'id,city\r\n1,Test');
    assert.equal(received.filter(url => url === '/csv').length, 1);
    await assert.rejects(fs.stat(path.join(directory, 'attachments')), { code: 'ENOENT' });
    f = await browser.call('read-text');
    const md = await browser.call('download-attachment', { frameId: f.frameId, x: 230, y: 195 });
    assert.equal(md.mimeType, 'text/markdown', JSON.stringify({ state: md.state, reason: md.reason }));
    assert.equal(path.extname(md.filePath), '.md');
    assert.deepEqual(await fs.readFile(md.filePath), markdown);
    assert.equal(received.filter(url => url === '/generated-markdown').length, 1);
    assert.doesNotMatch(JSON.stringify(md), /Синтетический заголовок|dataBase64/u);
    f = await browser.call('read-text');
    assert.match(f.text, /Original synthetic chat/);
    f = await browser.call('read-text');
    const file = await browser.call('download-attachment', { frameId: f.frameId, x: 50, y: 75 });
    assert.equal(file.state, 'ready', JSON.stringify({ reason: file.reason })); assert.equal(file.kind, 'trelio.browser-file/v1');
    assert.deepEqual(await fs.readFile(file.filePath), pdf); assert.equal(file.sha256, createHash('sha256').update(pdf).digest('hex')); assert.equal(file.mimeType, 'application/pdf');
    assert.match(path.basename(file.filePath), /^[a-f0-9-]{36}\.PDF$/u, 'the extended filename overrides the legacy filename');
    assert.doesNotMatch(JSON.stringify(file), /SYNTHETIC_ATTACHMENT|untrusted-name|\/redirect|dataBase64/);
    f = await browser.call('read-text'); assert.equal(f.state, 'ready'); assert.match(f.text, /Original synthetic chat/);
    // Test a non-link inside the document. Background Windows browsers can
    // open a narrower viewport, where an off-frame point fails coordinate
    // validation before it reaches the attachment link check.
    assert.equal((await browser.call('download-attachment', { frameId: f.frameId, x: 10, y: 40 })).reason, 'attachment_link_required');
    for (const [y, expected] of [[135, 'ready'], [195, 'attachment_unsupported'], [255, 'attachment_unsupported'], [315, 'attachment_too_large']]) {
      f = await browser.call('read-text'); assert.equal(f.state, 'ready');
      const value = await browser.call('download-attachment', { frameId: f.frameId, x: 50, y });
      assert.equal(value.state === 'ready' ? 'ready' : value.reason, expected);
      if (value.state === 'ready') assert.deepEqual(await fs.readFile(value.filePath), text);
      // An intentional refusal may leave Chrome's error document. A fresh
      // explicit fixture navigation is a new read, never a blind file retry.
      await browser.call('navigate', { url: origin + '/' });
    }
    if (before) assert.equal(focus(), before, 'attachment receipt never creates/activates a tab or native Save As');
    await browser.call('navigate', { url: origin + '/rebuild-document' });
    f = await browser.call('read-text');
    assert.match(f.text, /Original synthetic chat/, 'the rebuilt document is the one shown to the user');
    const button = await browser.call('download-attachment', {frameId:f.frameId,x:230,y:70});
    assert.equal(button.state, 'ready', JSON.stringify({reason:button.reason})); assert.deepEqual(await fs.readFile(button.filePath), pdf);
    if (before) assert.equal(focus(), before, 'script-open attachment never activates a popup');
    assert.equal(received.filter(url => url === '/file').length, 2, 'each of the two deliberate reads fetches once');
    await browser.close(); assert.deepEqual(await fs.readFile(file.filePath), pdf, 'browser close does not remove the delivered original');
  } catch (error) { t.diagnostic(JSON.stringify(evidence)); throw error; } finally {
    await browser.close().catch(() => browser.abort()); server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});


// Each additional button adds one real dispatch interval (2–15 s).
// Reserve its upper bound without shortening production pacing in the fixture.
const embeddedPopupPacingMs = 12 * 15_000;
test('download inside an embedded viewer keeps the chat and retrieves only the selected original',
  { skip: process.env.TRELIO_VISUAL_EXTENSION_TEST !== '1', timeout: 120_000 + embeddedPopupPacingMs }, async t => {
    const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'trelio-embedded-download-')));
    const original = syntheticPng(1280, 960);
    const requests = [];
    const server = http.createServer((request, response) => {
      const { port } = server.address();
      if (request.url === '/') {
        response.writeHead(200, { 'Content-Type': 'text/html' });
        // The second viewer has its own Chromium process and relative URL
        // base. Its neighbour serves the same URL and can open a file on
        // behalf of the selected viewer only through the original gesture.
        response.end(`<!doctype html><body>Original conversation
          <style>iframe { position:absolute; top:70px; border:4px solid; width:240px; height:270px;
            transform:scale(1.25); transform-origin:top left }</style>
          <iframe style="left:40px" src="/viewer/local"></iframe>
          <iframe id="selected" style="left:390px" src="http://localhost:${port}/viewer/selected"></iframe>
          <iframe style="left:740px" src="http://localhost:${port}/viewer/selected"></iframe>
          <iframe style="left:390px;top:430px" src="/host"></iframe>
          <iframe hidden id="background"></iframe>
          <script>
            // The cross-site viewer delegates this export to the chat.
            // The sibling has the same URL but cannot ask for this download.
            window.addEventListener('message', event => {
              if (event.source === document.getElementById('selected').contentWindow
                && event.origin === 'http://localhost:${port}' && event.data === 'export')
                window.open('/files/parent/delegated', '_blank');
              // This message finishes before the host opens the target.
              // Only the native gesture, tab and pre-network redirect can
              // identify it. A JS wrapper retaining this event would also
              // intercept unrelated host timers.
              if (event.source === document.getElementById('selected').contentWindow
                && event.origin === 'http://localhost:${port}' && event.data === 'prepare')
                setTimeout(() => window.open('/files/parent/prepared#view', '_blank'), 100);
            });
          </script>`);
        return;
      }
      if (request.url === '/host') {
        response.writeHead(200, { 'Content-Type': 'text/html' });
        response.end(`<!doctype html><iframe style="position:absolute;inset:0;border:0"
          src="http://localhost:${port}/nested"></iframe>
          <script>onmessage = event => {
            if (event.source === frames[0] && event.data === 'save') window.open('/files/intermediate', '_blank');
          };</script>`);
        return;
      }
      if (request.url === '/nested') {
        response.writeHead(200, { 'Content-Type': 'text/html' });
        response.end(`<!doctype html><button style="width:100px;height:64px"
          onclick="parent.postMessage('save','http://127.0.0.1:${port}')">Nested</button>`);
        return;
      }
      if (request.url === '/refresh') {
        response.writeHead(200, { 'Content-Type': 'text/html' });
        response.end('<!doctype html>Unrelated refresh');
        return;
      }
      if (request.url.startsWith('/viewer/')) {
        const name = request.url.slice('/viewer/'.length);
        response.writeHead(200, { 'Content-Type': 'text/html' });
        response.end(`<!doctype html><base href="/files/${name}/">
          <style>button,a { position:absolute;left:20px;width:120px;height:32px; }</style>
          <button style="top:20px" id="save">Download</button>
          <a style="top:80px" target="_blank" href="image" onclick="fetch('/unexpected-click')">Photo</a>
          <button style="top:140px" onmouseover="frameElement.remove()">Close on hover</button>
          <button style="top:176px;width:55px;height:20px" id="helper">Relay</button>
          <button style="left:82px;top:176px;width:58px;height:20px" id="same">Open</button>
          <button style="top:200px" onclick="window.location.assign('native')">Direct</button>
          <style>button.popup { left:150px; width:75px }</style>
          <button class="popup" style="top:20px" id="detached">Detached</button>
          <button class="popup" style="top:80px" id="connected">Attached</button>
          <button class="popup" style="top:140px" id="cached">Cached</button>
          <button class="popup" style="top:200px" id="delegated">Parent</button>
          <button class="popup" style="top:236px" id="mouse">Mouse</button>
          <button style="left:5px;top:236px;width:60px" id="root">Root</button>
          <button style="left:75px;top:236px;width:60px" id="tab">Tab</button>
          <button style="top:106px" id="prepare">Prepare</button>
          <script>
            document.getElementById('prepare').onclick = () => parent.postMessage('prepare', 'http://127.0.0.1:${port}');
            // Chromium can attribute the popup to a different document than
            // the one that received the press. Exercise both native paths:
            // an asynchronous link with no opener or referrer, and an open()
            // called synchronously on the sibling's own WindowProxy.
            document.getElementById('helper').onclick = () => parent.frames[2].postMessage('helper', location.origin);
            window.addEventListener('message', event => {
              if (event.source !== parent.frames[1] || event.origin !== location.origin || event.data !== 'helper') return;
              const link = document.createElement('a');
              link.href = 'helper';
              link.target = '_blank';
              link.rel = 'noreferrer noopener';
              document.body.append(link);
              link.click();
              link.remove();
            });
            document.getElementById('same').onclick = event => {
              event.stopPropagation();
              parent.frames[2].open('same', '_blank');
            };
            // Neither native navigation goes through window.open or a
            // replaceable anchor method. The root loses the chat if the
            // request escapes. The new tab has no source Fetch session.
            document.getElementById('root').onclick = () => {
              top.location.href = new URL('root', document.baseURI).href;
            };
            const nativeClick = HTMLElement.prototype.click;
            document.getElementById('tab').onclick = () => {
              const link = document.createElement('a');
              link.href = 'tab#fragment';
              link.target = '_blank';
              nativeClick.call(link);
            };
            // Neither temporary anchor is under the pointer. The first never
            // joins the document, the second never calls the click() method.
            for (const id of ['detached', 'connected', 'mouse']) {
              document.getElementById(id).onclick = () => {
                const link = document.createElement('a');
                link.href = id;
                link.target = '_blank';
                if (id === 'detached') return link.click();
                if (id === 'mouse') return link.dispatchEvent(new MouseEvent('click'));
                document.body.append(link);
                link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
                link.remove();
              };
            }
            // A startup-cached opener runs before the click event and cannot
            // be replaced by assigning window.open immediately before input.
            const openAtStartup = window.open.bind(window);
            document.getElementById('cached').onpointerdown = () => openAtStartup('cached', '_blank');
            document.getElementById('delegated').onclick = () => parent.postMessage('export', 'http://127.0.0.1:${port}');
            document.addEventListener('click', event => {
              if (!event.isTrusted || event.target.id !== 'save') return;
              if (!window.frameElement) return window.open(new URL('original', document.baseURI), '_blank');
              // Finish the sibling navigation first. Its document GET
              // must not take the place of this viewer's actual download.
              const background = parent.document.getElementById('background');
              background.onload = () => window.open('original', '_blank');
              background.src = '/refresh';
            }, true);
          </script>`);
        return;
      }
      if (request.url !== '/favicon.ico') requests.push([request.method, request.headers.host.split(':')[0], request.url]);
      response.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': original.length,
        'Cache-Control': 'no-store', 'Content-Disposition': 'attachment; filename="PRIVATE.png"' });
      response.end(original);
    });
    const fixture = ownFixtureHttpServer(server, t.signal);
    let browser;
    try {
      await fixture.listen();
      const origin = 'http://127.0.0.1:' + server.address().port;
      browser = new ExtensionVisualBrowser({ dependencies: await loadVisualDependencies({ install: false }),
        store: { directory, async read() {}, async prepare() {}, async write() {}, close() {} },
        origins: [origin], externalNavigation: true, standaloneBrowser: true, presentation: 'hidden',
        policy: createVisualOriginPolicy({ origins: [origin], allowLoopback: true, externalNavigation: true }),
        observationMode: 'text', attachmentDownloads: true, attachmentFilePolicy: { origins: [] },
        lease: { deadlineAt: Date.now() + 105_000 + embeddedPopupPacingMs } });
      t.signal.addEventListener('abort', () => browser.abort(), { once: true });
      const start = await browser.call('navigate', { url: origin });
      assert.equal(start.state, 'ready', start.reason);
      const action = async (operation, x, y) => {
        const frame = await browser.call('read-text');
        assert.match(frame.text, /Original conversation/u);
        return browser.call(operation, { frameId: frame.frameId, x, y });
      };
      // Size inspection cannot click a button. A real anchor is read
      // directly, without running the surrounding site's click handler.
      assert.equal((await action('attachment-size', 460, 120)).downloadSize.sizeBytes, null);
      assert.deepEqual(requests, []);
      for (const [x, y, host, expected] of [[460, 120, 'localhost', '/files/selected/original'],
        [110, 120, '127.0.0.1', '/files/local/original'], [460, 195, 'localhost', '/files/selected/image'],
        [110, 345, '127.0.0.1', '/files/local/native'], [460, 345, 'localhost', '/files/selected/native'],
        [630, 120, 'localhost', '/files/selected/detached'], [630, 195, 'localhost', '/files/selected/connected'],
        [630, 270, 'localhost', '/files/selected/cached'], [630, 345, '127.0.0.1', '/files/parent/delegated'],
        [630, 390, 'localhost', '/files/selected/mouse'], [420, 390, 'localhost', '/files/selected/root'],
        [520, 390, 'localhost', '/files/selected/tab'], [460, 480, '127.0.0.1', '/files/intermediate'],
        [460, 225, '127.0.0.1', '/files/parent/prepared'],
        [450, 307, 'localhost', '/files/selected/helper'], [535, 307, 'localhost', '/files/selected/same']]) {
        const file = await action('download-attachment', x, y);
        if (file.kind !== 'trelio.browser-file/v1') {
          const after = await browser.call('read-text');
          assert.fail(JSON.stringify({ x, y, reason: file.reason, stage: file.attachmentDiagnostic?.stage, count: requests.length,
            next: after.reason, document: after.documentDiagnostic }));
        }
        assert.deepEqual(requests.splice(0), [['GET', host, expected]], 'one GET from the chosen viewer');
        assert.equal(file.mimeType, 'image/png');
        assert.equal(file.sha256, createHash('sha256').update(original).digest('hex'));
        assert.deepEqual(await fs.readFile(file.filePath), original);
        assert.doesNotMatch(JSON.stringify(file), /PRIVATE|localhost|\/files\//u);
      }
      // A click on empty space receives a trusted press, but no destination.
      const empty = await action('download-attachment', 460, 160);
      assert.equal(empty.reason, 'attachment_link_required');
      assert.deepEqual(empty.attachmentDiagnostic, { stage: 'button_no_destination' });
      // The local iframe vanishes on hover. Its parent is still current,
      // but the next mouse press would now land on a different document.
      assert.equal((await action('download-attachment', 110, 270)).reason, 'stale_frame');
      assert.deepEqual(requests, []);
      assert.match((await browser.call('read-text')).text, /Original conversation/u);
    } finally {
      await browser?.close().catch(() => browser.abort());
      await fixture.stop();
      await fs.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  });

test('an existing child can open a delegated download but cannot spend shared activation on a timer',
  { skip: process.env.TRELIO_VISUAL_EXTENSION_TEST !== '1', timeout: 120_000 }, async t => {
    const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'trelio-embedded-download-')));
    const original = syntheticPng(640, 480);
    const requests = [];
    const server = http.createServer((request, response) => {
      if (request.url === '/') {
        response.writeHead(200, { 'Content-Type': 'text/html' });
        response.end(`<!doctype html><body>Top-level export
          <button style="position:absolute;left:10px;top:55px;width:150px;height:48px"
            onclick="frames[0].postMessage('open',location.origin)">Download</button>
          <button id="unavailable" style="position:absolute;left:10px;top:140px;width:150px;height:48px">Unavailable</button>
          <button id="idle" style="position:absolute;left:10px;top:220px;width:150px;height:48px">No download</button>
          <iframe hidden src="/helper"></iframe>
          <span id="draft"></span>
          <script>
            document.getElementById('unavailable').onclick = () => {
              const draft = document.getElementById('draft');
              draft.textContent = 'Unsaved conversation draft';
              // A 204 can cancel the navigation after the source has
              // already run its unload preparation. Observe that attempt
              // without blocking it or displaying a confirmation dialog.
              addEventListener('beforeunload', () => { draft.textContent = ''; }, { once: true });
              frames[0].postMessage('unavailable', location.origin);
            };
          </script>`);
      } else if (request.url === '/helper') {
        response.writeHead(200, { 'Content-Type': 'text/html' });
        // All three opens consume Chromium's transient activation. Only
        // the first two are delegated by the clicked document. The timer
        // polls for activation independently of the message handler.
        response.end(`<!doctype html><script>
          window.onmessage = event => {
            if (event.source !== parent) return;
            if (event.data === 'open') window.open('/original', '_blank');
            if (event.data === 'unavailable') window.open('/unavailable', '_blank');
          };
          const timer = setInterval(() => {
            if (!navigator.userActivation.isActive || !parent.document.querySelector('#idle:hover')) return;
            clearInterval(timer);
            window.open('/unrelated', '_blank');
          }, 30);
        </script>`);
      } else if (request.url === '/favicon.ico') {
        response.writeHead(204); response.end();
      } else {
        requests.push([request.method, request.url]);
        // A complete error response avoids Chromium retrying a dropped
        // connection independently of the worker under test.
        if (request.url === '/unavailable') return response.writeHead(503, { 'Cache-Control': 'no-store' }).end();
        response.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': original.length,
          'Cache-Control': 'no-store', 'Content-Disposition': 'attachment; filename="original.png"' });
        response.end(original);
      }
    });
    const fixture = ownFixtureHttpServer(server, t.signal);
    let browser;
    try {
      await fixture.listen();
      const origin = 'http://127.0.0.1:' + server.address().port;
      browser = new ExtensionVisualBrowser({ dependencies: await loadVisualDependencies({ install: false }),
        store: { directory, async read() {}, async prepare() {}, async write() {}, close() {} },
        origins: [origin], externalNavigation: true, standaloneBrowser: true, presentation: 'hidden',
        policy: createVisualOriginPolicy({ origins: [origin], allowLoopback: true, externalNavigation: true }),
        observationMode: 'text', attachmentDownloads: true, attachmentFilePolicy: { origins: [] },
        lease: { deadlineAt: Date.now() + 105_000 } });
      t.signal.addEventListener('abort', () => browser.abort(), { once: true });
      assert.equal((await browser.call('navigate', { url: origin })).state, 'ready');
      const download = async y => {
        const frame = await browser.call('read-text');
        assert.match(frame.text, /Top-level export/u);
        return browser.call('download-attachment', { frameId: frame.frameId, x: 75, y });
      };
      const selected = await download(75);
      assert.equal(selected.kind, 'trelio.browser-file/v1', selected.attachmentDiagnostic?.stage ?? selected.reason);
      assert.deepEqual(await fs.readFile(selected.filePath), original);
      const unavailable = await download(160);
      assert.equal(unavailable.reason, 'attachment_unsupported', JSON.stringify(unavailable.attachmentDiagnostic));
      const source = await browser.call('read-text');
      assert.equal(source.state, 'ready', source.reason);
      assert.match(source.text, /Unsaved conversation draft/u);
      const background = await download(240);
      assert.equal(background.reason, 'attachment_link_required');
      assert.deepEqual(background.attachmentDiagnostic, { stage: 'popup_no_relay' });
      assert.deepEqual(requests, [['GET', '/original'], ['GET', '/unavailable']]);
    } finally {
      await browser?.close().catch(() => browser.abort());
      await fixture.stop();
      await fs.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  });

test('a service worker redirect delivers the original download once and preserves the controlled document',
  { skip: process.env.TRELIO_VISUAL_EXTENSION_TEST !== '1', timeout: 120_000 }, async t => {
    const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'trelio-worker-download-')));
    const original = syntheticPng(640, 480);
    const requests = [];
    const server = http.createServer((request, response) => {
      if (request.url === '/') {
        requests.push([request.method, request.url]);
        response.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' });
        response.end(`<!doctype html><body>Original conversation
          <span id="state">Registering</span>
          <a href="/original" style="position:absolute;left:10px;top:55px;width:150px;height:48px">Download</a>
          <button id="export" style="position:absolute;left:10px;top:140px;width:150px;height:48px">Export</button>
          <a href="/managed" style="position:absolute;left:10px;top:220px;width:150px;height:48px">Managed</a>
          <a href="http://localhost:${server.address().port}/indirect" style="position:absolute;left:10px;top:300px;width:150px;height:48px">Indirect</a>
          <iframe hidden src="/relay"></iframe>
          <script>
            // The first hop of this export is a normal HTTP redirect on
            // another origin. Only the next hop is handled by the worker.
            document.getElementById('export').onclick = () => frames[0].postMessage('export', location.origin);
            // Registration alone does not put this first page under control.
            // claim() can finish either before or after ready resolves.
            (async () => {
              const worker = navigator.serviceWorker;
              await worker.register('/fixture.js');
              await worker.ready;
              if (!worker.controller) await new Promise(resolve =>
                worker.addEventListener('controllerchange', resolve, { once: true }));
              if (worker.controller) document.getElementById('state').textContent = 'Worker controls page';
            })();
          </script>`);
      } else if (request.url === '/relay') {
        response.writeHead(200, { 'Content-Type': 'text/html' });
        response.end(`<!doctype html><script>onmessage = event => {
          if (event.source === parent && event.data === 'export')
            window.open('http://localhost:${server.address().port}/step', '_blank');
        }</script>`);
      } else if (request.url === '/step' || request.url === '/indirect') {
        requests.push([request.method, request.url]);
        const destination = request.url === '/step' ? '/original' : '/managed';
        response.writeHead(302, { Location: 'http://127.0.0.1:' + server.address().port + destination }).end();
      } else if (request.url === '/fixture.js') {
        // Chromium can pause the final response without a preceding HTTP
        // redirect event. Only the service worker sees the original URL.
        response.writeHead(200, { 'Content-Type': 'application/javascript' });
        response.end(`
          self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
          self.addEventListener('fetch', event => {
            if (new URL(event.request.url).pathname === '/original')
              event.respondWith(Response.redirect(new URL('/fileSW', event.request.url), 302));
            // In contrast to a redirect, returning the response directly
            // sends this attachment to Chrome's native download manager.
            if (new URL(event.request.url).pathname === '/managed')
              event.respondWith(fetch(new URL('/fileSW', event.request.url)));
          });`);
      } else if (request.url === '/favicon.ico') {
        response.writeHead(204).end();
      } else {
        requests.push([request.method, request.url]);
        if (request.url !== '/fileSW') return response.writeHead(404).end();
        response.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': original.length,
          'Cache-Control': 'no-store', 'Content-Disposition': 'attachment; filename="original.png"' });
        response.end(original);
      }
    });
    const fixture = ownFixtureHttpServer(server, t.signal);
    let browser;
    try {
      await fixture.listen();
      const origin = 'http://127.0.0.1:' + server.address().port;
      browser = new ExtensionVisualBrowser({ dependencies: await loadVisualDependencies({ install: false }),
        store: { directory, async read() {}, async prepare() {}, async write() {}, close() {} },
        origins: [origin], externalNavigation: true, standaloneBrowser: true, presentation: 'hidden',
        policy: createVisualOriginPolicy({ origins: [origin], allowLoopback: true, externalNavigation: true }),
        observationMode: 'text', attachmentDownloads: true, attachmentFilePolicy: { origins: [] },
        lease: { deadlineAt: Date.now() + 105_000 } });
      t.signal.addEventListener('abort', () => browser.abort(), { once: true });
      let frame = await browser.call('navigate', { url: origin });
      const deadline = Date.now() + 10_000;
      while (!frame.text?.includes('Worker controls page')) {
        assert.equal(frame.state, 'ready', frame.reason);
        assert.ok(Date.now() < deadline, 'service worker never controlled the original document');
        await new Promise(resolve => setTimeout(resolve, 100));
        frame = await browser.call('read-text');
      }
      const selected = await browser.call('download-attachment', { frameId: frame.frameId, x: 75, y: 75 });
      assert.equal(selected.kind, 'trelio.browser-file/v1', selected.attachmentDiagnostic?.stage ?? selected.reason);
      assert.equal(selected.mimeType, 'image/png');
      assert.deepEqual(await fs.readFile(selected.filePath), original);
      frame = await browser.call('read-text');
      assert.match(frame.text, /Original conversation\s+Worker controls page/u);
      assert.deepEqual(requests, [['GET', '/'], ['GET', '/fileSW']], 'no origin replay, second download or document reload');
      requests.length = 0;
      const delegated = await browser.call('download-attachment', { frameId: frame.frameId, x: 75, y: 160 });
      assert.equal(delegated.kind, 'trelio.browser-file/v1', JSON.stringify(delegated.attachmentDiagnostic ?? delegated.reason));
      assert.deepEqual(await fs.readFile(delegated.filePath), original);
      assert.deepEqual(requests, [['GET', '/step'], ['GET', '/fileSW']]);
      for (const y of [240, 320]) {
        requests.length = 0;
        frame = await browser.call('read-text');
        assert.match(frame.text, /Original conversation\s+Worker controls page/u);
        const managed = await browser.call('download-attachment', { frameId: frame.frameId, x: 75, y });
        assert.equal(managed.kind, 'trelio.browser-file/v1', JSON.stringify(managed.attachmentDiagnostic ?? managed.reason));
        assert.equal(managed.mimeType, 'image/png');
        assert.deepEqual(await fs.readFile(managed.filePath), original);
        assert.deepEqual(requests, y === 240 ? [['GET', '/fileSW']] : [['GET', '/indirect'], ['GET', '/fileSW']]);
      }
      assert.match((await browser.call('read-text')).text, /Original conversation\s+Worker controls page/u);
    } finally {
      await browser?.close().catch(() => browser.abort());
      await fixture.stop();
      await fs.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  });

test('a native export from a hidden child frame returns the exact downloaded original',
  { skip: process.env.TRELIO_VISUAL_EXTENSION_TEST !== '1', timeout: 120_000 }, async t => {
    const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'trelio-native-original-')));
    const original = Buffer.from('%PDF-1.7\nSYNTHETIC_NATIVE_ORIGINAL\n%%EOF\n');
    const packageBytes = syntheticDocx();
    const events = [];
    const server = http.createServer((request, response) => {
      events.push(request.url);
      if (request.url === '/original') {
        response.writeHead(200, { 'Content-Type': 'application/pdf',
          'Content-Disposition': 'attachment; filename="synthetic-provider-name.PDF"', 'Content-Length': original.length });
        response.end(original);
        return;
      }
      if (request.url === '/package' || request.url === '/declared-package') {
        response.writeHead(200, { 'Content-Type': 'application/zip', ...(request.url === '/declared-package'
          ? { 'Content-Disposition': 'attachment; filename="synthetic-provider-name.ZIP"' } : {}) });
        response.end(packageBytes);
        return;
      }
      response.writeHead(200, { 'Content-Type': 'text/html' });
      response.end(`<!doctype html><body>Export fixture
        <button style="position:absolute;left:30px;top:60px" onclick="exportFile(true)">Blob</button>
        <button style="position:absolute;left:30px;top:120px" onclick="exportFile(false)">Link</button>
        <button style="position:absolute;left:30px;top:180px" onclick="exportFile(true, true)">Unnamed</button>
        <button style="position:absolute;left:30px;top:240px" onclick="exportFile(false, false, true)">Archive</button>
        <script>
          async function exportFile(asBlob, unnamed = false, declaredArchive = false) {
            // Mirror a file menu that starts a single native download using
            // a new, same-origin frame. The Blob has no interceptable body.
            const url = asBlob ? URL.createObjectURL(await (await fetch(unnamed ? '/package' : '/original')).blob()) : declaredArchive ? '/declared-package' : '/original';
            const frame = document.createElement('iframe');
            frame.hidden = true;
            document.body.append(frame);
            const link = frame.contentDocument.createElement('a');
            link.href = url;
            link.download = unnamed ? 'synthetic-provider-name' : 'synthetic-provider-name.PDF';
            frame.contentDocument.body.append(link);
            link.click();
          }
        </script>`);
    });
    const fixture = ownFixtureHttpServer(server, t.signal);
    let browser;
    try {
      await fixture.listen();
      const origin = `http://127.0.0.1:${server.address().port}`;
      const dependencies = await loadVisualDependencies({ root: fileURLToPath(new URL('../host-runtime/scripts/visual-browser-dependencies/', import.meta.url)), install: false });
      browser = new ExtensionVisualBrowser({ dependencies, store: { directory, async read() {}, async prepare() {}, async write() {}, close() {} },
        policy: createVisualOriginPolicy({ origins: [origin], allowLoopback: true }), origins: [origin], observationMode: 'text',
        attachmentDownloads: true, lease: { deadlineAt: Date.now() + 105_000 }, testHeadless: process.env.TRELIO_VISUAL_EXTENSION_HEADED !== '1' });
      assert.equal((await browser.call('navigate', { url: origin + '/' })).state, 'ready');
      const retainedRoots = new Set();
      for (const [y, bytes, extension, mime] of [[70, original, '.PDF', 'application/pdf'], [130, original, '.PDF', 'application/pdf'],
        [190, packageBytes, '.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
        [250, packageBytes, '.ZIP', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document']]) {
        const frame = await browser.call('read-text');
        assert.match(frame.text, /Export fixture/u);
        const file = await browser.call('download-attachment', { frameId: frame.frameId, x: 50, y });
        assert.equal(file.kind, 'trelio.browser-file/v1', file.reason);
        assert.deepEqual(await fs.readFile(file.filePath), bytes);
        assert.equal(file.sha256, createHash('sha256').update(bytes).digest('hex'));
        assert.equal(file.mimeType, mime);
        assert.match(path.basename(file.filePath), /^[a-f0-9-]{36}\./u);
        assert.equal(path.extname(file.filePath), extension);
        assert.doesNotMatch(JSON.stringify(file), /synthetic-provider-name|dataBase64|nativeDownloadId/u);
        retainedRoots.add(path.dirname(file.filePath));
      }
      assert.deepEqual(events.filter(url => ['/original', '/package', '/declared-package'].includes(url)),
        ['/original', '/original', '/package', '/declared-package'],
        'each selected export requests the original once');

      const readTemporaryPdf = async mime => {
        const view = await browser.call('read-text');
        const button = view.controls.find(control => control.label === 'Link');
        assert.ok(button);
        return browser.call('download-attachment', { frameId: view.frameId, x: button.x, y: button.y, temporaryMimeType: mime });
      };
      const temporary = await readTemporaryPdf('application/pdf');
      assert.equal(temporary.kind, 'trelio.browser-file/v1', temporary.reason);
      assert.deepEqual(await fs.readFile(temporary.filePath), original);
      assert.equal(path.extname(temporary.filePath), '.pdf');
      assert.equal(retainedRoots.has(path.dirname(temporary.filePath)), false);
      const rejected = await readTemporaryPdf('text/plain');
      assert.equal(rejected.reason, 'attachment_unsupported');
      assert.equal((await fs.readdir(path.dirname(temporary.filePath))).length, 1);
      const retainedCount = async () => (await Promise.all([...retainedRoots].map(root => fs.readdir(root))))
        .reduce((count, entries) => count + entries.length, 0);
      assert.equal(await retainedCount(), 4,
        'the temporary path leaves the retained attachments alone');
      await browser.close();
      browser = undefined;
      await assert.rejects(fs.stat(temporary.filePath), { code: 'ENOENT' });
      assert.equal(await retainedCount(), 4);
    } finally {
      try { await browser?.close(); } finally {
        await fixture.stop();
        await fs.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
      }
    }
  });

test('signed attachment policy downloads opaque originals without rendering them in Chromium',
  { skip: process.env.TRELIO_VISUAL_EXTENSION_TEST !== '1', timeout: 120_000 }, async t => {
    const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'trelio-opaque-original-')));
    const original = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg">synthetic attachment</svg>');
    const server = http.createServer((request, response) => {
      if (request.url.startsWith('/original.svg')) {
        response.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Content-Length': original.length,
          ...(request.url.endsWith('?download') ? { 'Content-Disposition': 'attachment; filename="synthetic.svg"' } : {}) });
        response.end(original); return;
      }
      response.writeHead(200, { 'Content-Type': 'text/html' });
      response.end('<!doctype html><body>Fixture chat<a href="/original.svg?download" style="position:absolute;left:30px;top:60px">Save</a><a href="/original.svg" style="position:absolute;left:30px;top:120px">Inline</a>');
    });
    const fixture = ownFixtureHttpServer(server, t.signal);
    let browser;
    try {
      await fixture.listen();
      const origin = 'http://127.0.0.1:' + server.address().port;
      const dependencies = await loadVisualDependencies({ root: fileURLToPath(new URL('../host-runtime/scripts/visual-browser-dependencies/', import.meta.url)), install: false });
      browser = new ExtensionVisualBrowser({ dependencies, testHeadless: process.env.TRELIO_VISUAL_EXTENSION_HEADED !== '1',
        store: { directory, async read() {}, async prepare() {}, async write() {}, close() {} },
        policy: createVisualOriginPolicy({ origins: [origin], allowLoopback: true }), origins: [origin],
        observationMode: 'text', attachmentDownloads: true, attachmentFilePolicy: { origins: [] },
        lease: { deadlineAt: Date.now() + 110_000 } });
      const chat = await browser.call('navigate', { url: origin + '/' });
      assert.equal(chat.state, 'ready', chat.reason);
      const downloaded = await browser.call('download-attachment', { frameId: chat.frameId, x: 45, y: 65 });
      assert.equal(downloaded.kind, 'trelio.browser-file/v1', downloaded.reason);
      assert.equal(path.extname(downloaded.filePath), '.bin');
      assert.equal(downloaded.mimeType, 'application/octet-stream');
      assert.deepEqual(await fs.readFile(downloaded.filePath), original);
      const preserved = await browser.call('read-text');
      assert.match(preserved.text, /Fixture chat/u);
      const inline = await browser.call('download-attachment', { frameId: preserved.frameId, x: 45, y: 125 });
      assert.equal(inline.reason, 'attachment_unsupported');
      assert.equal(inline.filePath, undefined);
    } finally {
      await browser?.close().catch(() => browser.abort());
      await fixture.stop();
      await fs.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  });

test('public search leaves the resolved CAPTCHA tab open and reads its exact results without a replay', { skip: process.env.TRELIO_VISUAL_EXTENSION_TEST !== '1', timeout: 180_000 }, async t => {
  const dependencies = await loadVisualDependencies({ root: fileURLToPath(new URL('../host-runtime/scripts/visual-browser-dependencies/', import.meta.url)), install: false });
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'visual-public-search-')));
  const query = 'exact+query', search = '/search?q=exact%2Bquery';
  let phase = 'captcha', hits = 0, window;
  const listeners = new Set();
  const server = http.createServer((request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (request.url === search) {
      hits++;
      if (phase === 'captcha') return response.writeHead(302, { Location: '/challenge' }).end();
      return response.end(`<!doctype html><input name="q" value="${query}"><main id="results">Exact result fixture</main>`);
    }
    if (request.url === '/challenge') return response.writeHead(429).end(
      `<!doctype html><div id="captcha">Human challenge</div><script>
        fetch('/continue').then(() => location.replace(${JSON.stringify(search)}));
      </script>`);
    if (request.url === '/continue') {
      if (phase === 'results') return response.writeHead(204).end();
      listeners.add(response); response.once('close', () => listeners.delete(response)); return;
    }
    response.writeHead(404).end();
  });
  const owned = ownFixtureHttpServer(server, t.signal);
  t.after(() => owned.stop());
  await owned.listen();
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = new ExtensionVisualBrowser({ dependencies, origins: [origin], presentation: 'hidden', observationMode: 'text',
    lease: { deadlineAt: Date.now() + 150_000 }, policy: createVisualOriginPolicy({ origins: [origin], allowLoopback: true }),
    manualCompletion: { success: [{ origin, pathPrefix: '/search', selectors: ['#results'], blocked: ['#captcha'] }],
      publicSearch: { parameter: 'q', field: 'input[name="q"]', captcha: [{ origin, pathPrefix: '/challenge', selector: '#captcha' }] } },
    store: { directory, async prepare() {}, async read() { return null; }, async write() {}, close() {} },
    testWindowController: value => { window = value; } });
  t.signal.addEventListener('abort', () => browser.abort(), { once: true });
  const poll = async until => {
    const deadline = Date.now() + 30_000;
    let status;
    do {
      status = await browser.call('status');
      if (until(status)) return status;
      await new Promise(resolve => setTimeout(resolve, 200));
    } while (Date.now() < deadline);
    return status;
  };
  try {
    assert.equal((await browser.call('setup', { url: origin + search })).state, 'manual_input_required');
    const challenge = await poll(status => status.reason === 'captcha_visible');
    assert.equal(challenge.reason, 'captcha_visible', JSON.stringify(challenge));
    assert.equal((await browser.call('read-text')).reason, 'manual_control_active');
    phase = 'results';
    for (const response of listeners) response.writeHead(204).end();
    listeners.clear();
    assert.equal((await poll(status => status.state === 'ready')).state, 'ready');
    const view = await browser.call('read-text');
    assert.match(view.text, /Exact result fixture/u);
    assert.equal(window.running(), true);
    assert.equal(hits, 2, 'only the first navigation and the site returning from CAPTCHA');
    assert.equal((await browser.call('request-ready', { frameId: view.frameId })).state, 'ready');
  } finally {
    await owned.stop();
    try { await browser.close(); }
    finally { await fs.rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
  }
});

test('public search reports a failed main GET and resumes the exact page once before accepting a new search', {
  skip: process.env.TRELIO_VISUAL_EXTENSION_TEST !== '1', timeout: 100_000,
}, async t => {
  const dependencies = await loadVisualDependencies({ root: fileURLToPath(new URL('../host-runtime/scripts/visual-browser-dependencies/', import.meta.url)), install: false });
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'visual-search-network-')));
  const first = '/search?q=original&lr=2';
  const failed = first + '&p=1';
  const wrongRegion = '/search?q=original&lr=213&p=1';
  const next = '/search?q=next&lr=2';
  let connectionBroken = true;
  const requests = [];
  const server = http.createServer((request, response) => {
    if (request.url.startsWith('/search?')) requests.push(request.url);
    if (request.url === failed && connectionBroken) {
      // Force Chromium to report a native network failure with no HTTP code.
      response.destroy();
      return;
    }
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    response.end('<!doctype html><main id="results">Results fixture</main>');
  });
  const owned = ownFixtureHttpServer(server, t.signal);
  let browser;
  try {
    await owned.listen();
    const origin = `http://127.0.0.1:${server.address().port}`;
    browser = new ExtensionVisualBrowser({ dependencies, origins: [origin], observationMode: 'text', testHeadless: true,
      policy: createVisualOriginPolicy({ origins: [origin], allowLoopback: true }),
      manualCompletion: { success: [{ origin, pathPrefix: '/search', selectors: ['#results'], blocked: ['#captcha'] }],
        publicSearch: { parameter: 'q', field: 'input[name="q"]', captcha: [{ origin, pathPrefix: '/challenge', selector: '#captcha' }] } },
      lease: { deadlineAt: Date.now() + 85_000 },
      store: { directory, async prepare() {}, async read() { return null; }, async write() {}, close() {} } });
    t.signal.addEventListener('abort', () => browser.abort(), { once: true });

    const submit = route => browser.call('submit', { action: 'navigate', url: origin + route });
    const navigate = route => browser.call('navigate', { url: origin + route });
    const resume = sessionId => browser.call('resume-browser', { sessionId });
    const review = ({ frameId }) => browser.call('request-ready', { frameId });
    const read = () => browser.call('read-text');
    assert.equal((await navigate('/search')).state, 'ready');
    assert.equal((await submit(first)).state, 'ready');
    const firstView = await read();
    assert.equal((await review(firstView)).state, 'ready');

    const initialError = await submit(failed);
    const expected = { stage: 'response_rejected', frame: 'main', networkError: true, recovery: 'resume_browser' };
    assert.equal(initialError.reason, 'document_blocked');
    assert.deepEqual(initialError.documentDiagnostic, expected);
    const sentBeforeResume = requests.slice();
    assert.ok(sentBeforeResume.includes(failed));
    const status = await browser.call('status');
    assert.equal(status.reason, 'document_blocked');
    assert.equal(status.sessionId, firstView.sessionId);
    assert.deepEqual(status.documentDiagnostic, expected);
    const result = JSON.parse(visualMcpResult(status).content[0].text);
    assert.match(result.instruction, /resume-browser/u);
    assert.equal(result.pageUrl, undefined);
    assert.deepEqual((await read()).documentDiagnostic, expected);
    assert.equal((await review(firstView)).reason, 'stale_frame');
    const blockedNext = await submit(next);
    assert.equal(blockedNext.reason, 'request_not_reviewed');
    assert.deepEqual(blockedNext.documentDiagnostic, expected);
    assert.equal((await navigate(wrongRegion)).reason, 'request_not_reviewed');
    assert.equal((await navigate(failed)).reason, 'request_not_reviewed');
    assert.equal((await resume(randomUUID())).reason, 'session_closed');
    assert.equal((await browser.call('resume-browser', { sessionId: status.sessionId, url: origin + wrongRegion })).reason, 'invalid_input');
    assert.deepEqual(requests, sentBeforeResume, 'read, status and rejected commands never revisit the site');

    connectionBroken = false;
    const recovered = await resume(status.sessionId);
    assert.equal(recovered.state, 'ready', recovered.reason);
    assert.equal(recovered.sessionId, firstView.sessionId);
    assert.equal(recovered.text, undefined, 'the common receipt leaves content to the skill read');
    assert.equal((await resume(status.sessionId)).reason, 'request_not_reviewed', 'the same recovery cannot dispatch again');
    assert.equal((await submit(next)).reason, 'request_not_reviewed', 'the recovered result needs its own acknowledgement');
    const recoveredView = await read();
    assert.match(recoveredView.text, /Results fixture/u);
    assert.equal(recoveredView.pageUrl, origin + failed);
    assert.equal((await review(recoveredView)).state, 'ready');
    assert.equal((await browser.call('status')).state, 'ready');
    assert.equal((await submit(next)).state, 'ready');
    assert.deepEqual(requests.slice(sentBeforeResume.length), [failed, next]);
  } finally {
    await browser?.close().catch(() => browser.abort());
    await owned.stop();
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test('signed manual completion closes only a stable authenticated document, saves once and resumes hidden without chat acknowledgement', { skip: process.env.TRELIO_VISUAL_EXTENSION_TEST !== '1', timeout: 180_000 }, async t => {
  const dependencies = await loadVisualDependencies({ root: fileURLToPath(new URL('../host-runtime/scripts/visual-browser-dependencies/', import.meta.url)), install: false });
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'visual-manual-complete-')));
  let phase = 'password', snapshot, writes = 0, restored = false, window, failure;
  const diagnostics = [];
  const phaseRequests = { password: 0, challenge: 0, success: 0 };
  const pendingTransitions = new Set();
  const advance = next => {
    phase = next;
    for (const response of pendingTransitions) response.writeHead(204).end();
    pendingTransitions.clear();
  };
  const server = http.createServer((request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    const transition = /^\/fixture-phase\?from=(password|challenge)$/u.exec(request.url);
    if (transition) {
      if (transition[1] !== phase) return response.writeHead(204).end();
      pendingTransitions.add(response);
      response.once('close', () => pendingTransitions.delete(response));
      return;
    }
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (request.url === '/after') {
      restored = Boolean(request.headers.cookie?.includes('fixture_completion=SYNTHETIC_SESSION'));
      response.end('<!doctype html><body>Hidden authenticated fixture</body>'); return;
    }
    if (request.url !== '/login') return response.writeHead(404).end();
    phaseRequests[phase]++;
    const challenge = phase === 'password' ? '<input type="password">' : phase === 'challenge' ? '<div role="dialog">Human challenge</div>' : '';
    if (phase === 'success') response.setHeader('Set-Cookie', 'fixture_completion=SYNTHETIC_SESSION; HttpOnly; SameSite=Strict; Path=/');
    // Drive one real document transition from the loopback server. Rapid
    // page-timer reloads can leave the synthetic challenge in flight when
    // the fixture advances. The production observer still sends no input.
    const transitionScript = phase === 'success' ? '' : `<script>
      fetch('/fixture-phase?from=${phase}').then(result => {
        if (result.status === 204) location.reload();
      });
    </script>`;
    response.end(`<!doctype html><body><nav id="account">Account</nav><main id="calendar">Calendar</main>${challenge}${transitionScript}</body>`);
  });
  const owned = ownFixtureHttpServer(server, t.signal);
  t.after(() => owned.stop());
  await owned.listen();
  const origin = `http://127.0.0.1:${server.address().port}`;
  const lease = { deadlineAt: Date.now() + 150_000 }, deadline = lease.deadlineAt;
  const browser = new ExtensionVisualBrowser({ dependencies, origins: [origin], presentation: 'hidden', lease,
    policy: createVisualOriginPolicy({ origins: [origin], allowLoopback: true }),
    manualCompletion: { success: [{ origin, pathPrefix: '/login', selectors: ['#account', '#calendar'], blocked: ['[role="dialog"]'] }] },
    store: { directory, async prepare() {}, async read() { return snapshot; }, async write(value) { snapshot = structuredClone(value); writes++; }, close() {} },
    testWindowController: value => { window = value; }, testDiagnostics: value => diagnostics.push(value) });
  t.signal.addEventListener('abort', () => browser.abort(), { once: true });
  const sessionId = browser.sessionId;
  let writesBeforeCleanup, runningBeforeCleanup;
  try {
    const setup = await browser.call('setup', { url: `${origin}/login` });
    assert.equal(setup.state, 'manual_input_required', JSON.stringify({ state: setup.state, reason: setup.reason, diagnostic: setup.diagnostic }));
    for (const next of ['password', 'challenge']) {
      if (next !== phase) advance(next);
      const loaded = Date.now() + 30_000;
      while (phaseRequests[next] === 0 && Date.now() < loaded)
        await new Promise(resolve => setTimeout(resolve, 50));
      assert.ok(phaseRequests[next] > 0, 'the real browser requested the selected fixture document');
      await new Promise(resolve => setTimeout(resolve, 3000));
      assert.equal((await browser.call('status')).state, 'manual_input_required');
      assert.equal(window.running(), true); assert.equal(writes, 0);
      assert.equal((await browser.call('screenshot')).reason, 'manual_control_active');
    }
    advance('success');
    const until = Date.now() + 30_000; let status;
    do { await new Promise(resolve => setTimeout(resolve, 100)); status = await browser.call('status'); }
    while (status.state === 'manual_input_required' && Date.now() < until);
    assert.ok(phaseRequests.success > 0, 'the real browser requested the authenticated fixture document');
    assert.equal(status.state, 'saved_unverified');
    assert.equal(window.running(), false, 'the owned visible process has actually stopped');
    assert.equal(writes, 1, 'one stopped-profile save, without ready/chat input');
    assert.equal((await browser.call('ready')).state, 'saved_unverified'); assert.equal(writes, 1);
    assert.equal((await browser.call('navigate', { url: `${origin}/after` })).state, 'ready');
    assert.equal(restored, true); assert.equal(browser.sessionId, sessionId); assert.equal(lease.deadlineAt, deadline);
  } catch (error) { failure = error; }
  finally {
    // Observe only closed lifecycle stages from the original operation. Always
    // release the owned listener independently of a stuck browser queue, keep
    // the original assertion, and retain failed profiles for exact diagnosis.
    writesBeforeCleanup = writes;
    runningBeforeCleanup = window?.running();
    await owned.stop();
    try { await browser.close(); } catch (error) { failure ||= error; browser.abort(); }
    if (!failure) await fs.rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
  if (failure) { failure.message += '; manual completion evidence: ' + JSON.stringify({
    phase, phaseRequests, writesBeforeCleanup, runningBeforeCleanup, writes, restored, diagnostics,
  }); throw failure; }
});

test('standalone Chromium runs a media worker and streams original attachments with an optional size check', {
  skip: process.env.TRELIO_VISUAL_EXTENSION_TEST !== '1', timeout: 150_000,
}, async t => {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'visual-stream-')));
  const bytes = Buffer.alloc(21 * 1024 * 1024 + 17);
  for (let i = 0; i < bytes.length; i++) bytes[i] = i % 251;
  const digest = createHash('sha256').update(bytes).digest('hex');
  const requests = [];
  const server = http.createServer((req, res) => {
    requests.push(req.url);
    if (req.url === '/') {
      // The first media segment must reach a real Blob worker. With the old
      // iframe-only filter it stayed paused before even the first message.
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(`<!doctype html><p id="status">Starting</p>
        <a href="/redirect" download>Size</a><br><a href="/known">Known</a><br>
        <a href="/chunked">Chunked</a><br><a href="/large">Over limit</a><br>
        <button onclick="document.title='Unexpected'">Button</button>
        <button onclick="saveBlob()">Blob</button>
        <script>
          function saveBlob() {
            const a = document.createElement('a');
            a.href = URL.createObjectURL(new Blob([new Uint8Array(21 * 1024 * 1024)], {type:'video/mp4'}));
            a.download = 'PRIVATE.mp4';
            a.click();
          }
          const worker = new Worker(URL.createObjectURL(new Blob(
            ['onmessage = e => postMessage(e.data.byteLength)'], {type:'text/javascript'})));
          worker.onmessage = e => document.querySelector('p').textContent = 'Processed ' + e.data + ' bytes';
          const segment = new ArrayBuffer(188);
          worker.postMessage(segment, [segment]);
        </script>`);
      return;
    }
    if (req.url === '/redirect') { res.writeHead(302, { location: '/size' }).end(); return; }
    if (!['/known', '/size', '/chunked', '/large'].includes(req.url)) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'content-disposition': 'attachment; filename="PRIVATE.mp4"',
      'content-type': 'video/mp4', 'cache-control': 'no-store',
      ...(req.url !== '/chunked' && { 'content-length': req.url === '/large' ? 12 * 1024 ** 3 : bytes.length }) });
    // The preview and the over-budget response must resolve from the headers
    // alone. No body is sent on either route, even if the client waits.
    if (req.url === '/size' || req.url === '/large') { res.flushHeaders(); return; }
    res.write(bytes.subarray(0, 1051));
    res.end(bytes.subarray(1051));
  });
  const listener = ownFixtureHttpServer(server, t.signal);
  let browser;
  try {
    await listener.listen();
    const origin = 'http://127.0.0.1:' + server.address().port;
    const dependencies = await loadVisualDependencies({ install: false });
    browser = new ExtensionVisualBrowser({ dependencies, origins: [origin], standaloneBrowser: true,
      store: { directory, async read() {}, async prepare() {}, async write() {}, close() {} },
      policy: createVisualOriginPolicy({ origins: [origin], allowLoopback: true }),
      presentation: 'hidden', observationMode: 'text', semanticControls: true, attachmentDownloads: true,
      attachmentFilePolicy: { origins: [] }, lease: { deadlineAt: Date.now() + 130_000 } });
    t.signal.addEventListener('abort', () => browser.abort(), { once: true });
    assert.equal((await browser.call('navigate', { url: origin })).state, 'ready');
    const action = async (operation, label) => {
      const frame = await browser.call('read-text', { includeControls: true });
      assert.equal(frame.state, 'ready', frame.reason);
      assert.match(frame.text, /Processed 188 bytes/u);
      const { x, y } = frame.controls.find(item => item.label === label);
      return browser.call(operation, { frameId: frame.frameId, x, y });
    };
    // Native Windows runners can schedule the dedicated worker after the
    // first page snapshot. Wait for the fixture's original message only.
    const deadline = Date.now() + 30_000;
    while (!(await browser.call('read-text')).text?.includes('Processed 188 bytes')) {
      assert.ok(Date.now() < deadline, 'media worker stayed paused');
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    const probe = await action('attachment-size', 'Size');
    assert.equal(probe.state, 'ready', probe.reason);
    assert.equal(probe.downloadSize.sizeBytes, bytes.length);
    assert.equal(probe.filePath, undefined);
    assert.equal(requests.filter(url => url === '/size').length, 1);
    assert.equal((await action('attachment-size', 'Button')).downloadSize.sizeBytes, null);
    assert.equal((await action('attachment-size', 'Chunked')).downloadSize.sizeBytes, null);
    const large = await action('download-attachment', 'Over limit');
    assert.equal(large.reason, 'attachment_too_large');
    assert.deepEqual(large.downloadSize, { sizeBytes: 12 * 1024 ** 3, limitBytes: probe.downloadSize.limitBytes });
    assert.equal(large.filePath, undefined);
    for (const label of ['Known', 'Chunked']) {
      const receipt = await action('download-attachment', label);
      assert.equal(receipt.state, 'ready', receipt.reason);
      assert.equal(receipt.sizeBytes, bytes.length);
      assert.equal(receipt.sha256, digest);
      assert.equal(path.extname(receipt.filePath), '.mp4');
      assert.equal(receipt.mimeType, 'application/octet-stream');
      assert.equal((await fs.readFile(receipt.filePath)).equals(bytes), true);
      assert.doesNotMatch(JSON.stringify(receipt), /PRIVATE|dataBase64|127\.0\.0\.1/u);
    }
    assert.equal(requests.filter(url => url === '/known').length, 1);
    assert.equal(requests.filter(url => url === '/chunked').length, 2);
    assert.equal((await fs.readdir(path.join(directory, 'attachments-by-extension'))).length, 2);
    const after = await action('attachment-size', 'Size');
    assert.equal(after.downloadSize.limitBytes, probe.downloadSize.limitBytes - 2 * bytes.length);
    const blob = await action('download-attachment', 'Blob');
    assert.equal(blob.state, 'ready', blob.reason);
    assert.equal(blob.sizeBytes, 21 * 1024 * 1024);
    assert.equal(blob.sha256, createHash('sha256').update(Buffer.alloc(blob.sizeBytes)).digest('hex'));
  } finally {
    await listener.stop();
    await browser?.close().catch(() => browser.abort());
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

for (const mode of ['normal', 'protected']) test('anonymous PIN in the original Fippo browser: ' + mode,
  { skip: process.env.TRELIO_VISUAL_EXTENSION_TEST !== '1', timeout: 120_000 }, async t => {
    const { codeForm } = await import('./fixtures/secret-code-form.mjs');
    const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'managed-code-')));
    let browser, listener, accepted = 0, rejected = 0;
    const submitted = Promise.withResolvers();
    t.signal.addEventListener('abort', () => browser?.abort(), { once: true });
    try {
      const keyFile = path.join(directory, 'key'), certFile = path.join(directory, 'cert');
      execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
        '-subj', '/CN=127.0.0.1', '-keyout', keyFile, '-out', certFile], { stdio: 'ignore', timeout: 30_000 });
      const [key, cert] = await Promise.all([fs.readFile(keyFile), fs.readFile(certFile)]);
      const spki = new X509Certificate(cert).publicKey.export({ type: 'spki', format: 'der' });
      const explicit = mode === 'protected';
      const server = https.createServer({ key, cert }, (req, res) => {
        if (req.url === '/accepted') { accepted++; submitted.resolve(); }
        if (req.url === '/rejected') { rejected++; submitted.resolve(); }
        res.setHeader('Content-Type', 'text/html');
        res.end(req.url === '/pin' ? codeForm(explicit ? '<input type="text">' : '') : '');
      });
      listener = ownFixtureHttpServer(server, t.signal); await listener.listen();
      const origin = 'https://127.0.0.1:' + server.address().port;
      const dependencies = await loadVisualDependencies({
        root: fileURLToPath(new URL('../host-runtime/scripts/visual-browser-dependencies/', import.meta.url)), install: false });
      browser = new ExtensionVisualBrowser({ dependencies, origins: [origin], observationMode: 'text',
        store: { directory, async read() {}, async prepare() {}, async write() {}, close() {} },
        presentation: 'hidden', standaloneBrowser: true, standaloneMode: mode, semanticControls: true, externalNavigation: true,
        policy: createVisualOriginPolicy({ origins: [origin], externalNavigation: true, allowLoopback: true }),
        testTlsSpki: createHash('sha256').update(spki).digest('base64'), lease: { deadlineAt: Date.now() + 100_000 } });
      browser.enableBrowserSecrets();
      const opened = await browser.call('navigate', { url: origin + '/pin' });
      assert.equal(opened.state, 'ready', opened.reason);
      // Protected navigation may return an image. Read the empty surface
      // through the same semantic command the caller uses for selection.
      const view = await browser.call('read-text');
      assert.equal(view.state, 'ready', view.reason);
      const { sessionId, frameId } = view;
      const observation = { sessionId, frameId };
      const receipt = await browser.secretBrowserCall({ operation: 'observe', ...observation, expectedOrigin: origin });
      assert.equal(receipt.state, 'observed', receipt.reasonCode);
      const { targetOrigin, targetUrlSha256, observedFrameSha256 } = receipt;
      const prepare = selector => browser.secretBrowserCall({ operation: 'prepare', observation, context: {
        deliveryMode: 'browser', executable: 'trelio-workspace', fieldKeys: ['password'], targetOrigin, targetUrlSha256,
        browserSteps: [{ targetOrigin, targetUrlSha256, observedFrameSha256, fields: [{ fieldKey: 'password', selector }] }],
      } });
      let selector = 'cells:4';
      if (explicit) {
        // The fifth edit makes auto detection ambiguous. Use the observed
        // first row only, including its real viewport size from the reader.
        assert.equal((await prepare(selector)).state, 'refused');
        const edits = view.controls.filter(c => c.role === 'textbox');
        assert.equal(edits.length, 5);
        const row = edits.filter(e => e.y === edits[0].y);
        assert.equal(row.length, 4);
        selector = 'centers:' + view.width + 'x' + view.height + ':' + row.map(e => [e.x,e.y].join(',')).join(';');
      }
      const ready = await prepare(selector);
      assert.equal(ready.state, 'ready', ready.reasonCode);
      const fill = () => browser.secretBrowserCall({ operation: 'fill', handle: ready.handle, secretValues: { password: '0731' } });
      assert.deepEqual(await fill(), { outcome: 'succeeded' });
      assert.equal((await fill()).outcome, 'failed');
      await browser.secretBrowserCall({ operation: 'release', handle: ready.handle });
      await submitted.promise;
      const result = await browser.call('read-text');
      assert.match(result.text, /Signed in/u);
      assert.doesNotMatch(JSON.stringify([view, ready, result]), /0731/u);
      assert.deepEqual([accepted, rejected], [1, 0]);
    } finally {
      await browser?.close().catch(() => browser.abort());
      await listener?.stop();
      await fs.rm(directory, { recursive: true, force: true, maxRetries: 5 });
    }
  });
