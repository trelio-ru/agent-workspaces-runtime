import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { ExtensionVisualBrowser } from '../host-runtime/scripts/trelio-visual-extension-browser.mjs';
import { loadVisualDependencies } from '../host-runtime/scripts/trelio-visual-bootstrap.mjs';
import { createVisualOriginPolicy } from '../host-runtime/scripts/trelio-visual-browser.mjs';
import { observeVisualForeground } from './fixtures/visual-foreground.mjs';

// Keep this in its own suite so Windows ARM can observe the native desktop
// and retry this fixture without running the long browser extension scenarios.
test('native windowed work preserves desktop focus and explicit handoff presents the owned window', {
  skip: !['darwin', 'win32'].includes(process.platform) || process.env.TRELIO_VISUAL_EXTENSION_HEADED !== '1',
  timeout: 150_000,
}, async t => {
  const observer = await observeVisualForeground(t.signal);
  t.after(() => observer.close());
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'visual-focus-')));
  const server = http.createServer((_request, response) => {
    response.setHeader('Content-Type', 'text/html');
    response.end('<!doctype html><title>Foreground fixture</title><input aria-label="Login">');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  let browser;
  try {
    const dependencies = await loadVisualDependencies({ root: fileURLToPath(new URL('../host-runtime/scripts/visual-browser-dependencies/', import.meta.url)), install: false });
    for (const operation of ['navigate', 'setup']) {
      let window, snapshot;
      const diagnostics = [];
      browser = new ExtensionVisualBrowser({
        dependencies, origins: [origin], policy: createVisualOriginPolicy({ origins: [origin], allowLoopback: true }),
        lease: { deadlineAt: Date.now() + 45_000 },
        store: { directory, async prepare() {}, async read() { return snapshot; }, async write(value) { snapshot = value; }, close() {} },
        testWindowController: value => { window = value; },
        testDiagnostics: value => diagnostics.push(value),
      });
      const result = await browser.call(operation, { url: origin });
      assert.equal(result.state, operation === 'setup' ? 'manual_input_required' : 'ready',
        JSON.stringify({ reason: result.reason, diagnostic: result.diagnostic, diagnostics }));
      const state = await window.windowState();
      assert.equal(state.count, 1);
      assert.equal(state.minimized, false);
      if (operation === 'navigate') {
        assert.equal(state.focused, false);
        assert.equal(result.manualWindowPresentation, undefined);
        const shown = await browser.call('show-login');
        assert.equal(shown.reason, 'manual_window_not_open');
        assert.equal(shown.manualWindowPresentation, undefined);
        observer.assertUnchanged('ordinary navigation must preserve native foreground');
      } else {
        assert.ok(['focused', 'attention_requested'].includes(result.manualWindowPresentation));
        t.diagnostic(`setup presentation: ${result.manualWindowPresentation}`);
        if (result.manualWindowPresentation === 'focused') {
          await observer.assertActivated(window.processId());
        }
        const shown = await browser.call('show-login');
        assert.equal(shown.state, 'manual_input_required');
        assert.equal(shown.sessionId, result.sessionId);
        assert.equal((await browser.call('status')).manualWindowPresentation, shown.manualWindowPresentation);
        t.diagnostic(`show-login presentation: ${shown.manualWindowPresentation}`);
        if (shown.manualWindowPresentation === 'focused') {
          await observer.assertActivated(window.processId());
        }
        assert.equal((await browser.call('screenshot')).reason, 'manual_control_active');
      }
      await browser.close();
      browser = undefined;
      if (operation === 'navigate') observer.assertUnchanged('ordinary close must preserve native foreground');
    }
  } catch (error) {
    // Keep the first assertion/startup failure if closing also reports it.
    await browser?.close().catch(() => browser.abort());
    throw error;
  } finally {
    server.close();
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
