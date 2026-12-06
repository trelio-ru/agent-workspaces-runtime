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
test('native macOS and Windows windowed work and manual setup leave desktop focus unchanged', {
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
      assert.deepEqual(await window.windowState(), { state: 'fixture', count: 1, minimized: false, focused: false });
      observer.assertUnchanged(`${operation} must preserve native foreground throughout startup`);
      if (operation === 'setup') {
        assert.equal((await browser.call('show-login')).state, 'manual_input_required');
        assert.equal((await window.windowState()).focused, false);
        assert.equal((await browser.call('screenshot')).reason, 'manual_control_active');
      }
      await browser.close();
      browser = undefined;
      observer.assertUnchanged(`${operation} must preserve native foreground through handoff and close`);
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
