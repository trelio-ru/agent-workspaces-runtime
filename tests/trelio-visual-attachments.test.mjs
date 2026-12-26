import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { crc32 } from 'node:zlib';
import { createVisualOriginPolicy, normalizeVisualAttachmentFilePolicy, visualAttachmentFormat, visualAudioFormat, MAX_ATTACHMENT_BYTES } from '../host-runtime/scripts/trelio-visual-browser.mjs';
import { createVisualAttachmentStream, saveVisualAttachment, freezeVisualUploads } from '../host-runtime/scripts/trelio-visual-extension-browser.mjs';
import { validateVisualCommandResult, validateVisualResult, parseVisualSkillOutput, visualMcpResult } from '../host-runtime/scripts/trelio-visual-result.mjs';
import { validVisualArguments, visualStatus } from '../host-runtime/scripts/trelio-visual-result.mjs';
import { syntheticEpub, syntheticStoredZip } from './fixtures/visual-original-zips.mjs';
import { pngTestChunk, syntheticPng } from './fixtures/visual-test-png.mjs';

test('temporary downloads use the exact native click and expected MIME', () => {
  const args = { frameId: randomUUID(), x: 1, y: 1, temporaryMimeType: 'text/plain' };
  assert.equal(validVisualArguments('download-attachment', args), true);
  assert.equal(validVisualArguments('download-attachment', { ...args, temporaryMimeType: 'application/pdf' }), true);
  assert.equal(validVisualArguments('click', args), false);
  for (const change of [{ frameId: 'unknown' }, { y: -1 }, { temporaryMimeType: true }, { temporaryMimeType: 'text/html' },
    { temporaryMimeType: '*/*' }, { inlineMimeType: 'text/csv' }, { temporaryOriginal: true }, { url: 'https://other.example/file' }]) {
    assert.equal(validVisualArguments('download-attachment', { ...args, ...change }), false);
  }
});

test('a thumbnail preserves source provenance and puts only verified PNG bytes in the file cache', async t => {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'visual-png-derivative-')));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const sessionId = randomUUID(), root = path.join(directory, 'attachments');
  const source = syntheticPng(8, 16), resized = syntheticPng(3, 5);
  const mimeType = 'image/png', dataBase64 = source.toString('base64');
  const original = { mimeType, dataBase64, sourceExtension: 'JPG' };
  const ready = (bytes, width = 3, height = 5) => ({ state: 'ready', width, height,
    file: { mimeType, dataBase64: bytes.toString('base64') } });
  const save = (file, resizePng) => saveVisualAttachment(directory, file, sessionId, { pngThumbnail: 5, resizePng });
  await assert.rejects(save({ mimeType: 'text/plain', dataBase64: Buffer.from('not PNG').toString('base64') },
    () => assert.fail('non-image bytes must not reach the renderer')), { code: 'attachment_unsupported' });
  const huge = Buffer.from(source);
  huge.writeUInt32BE(5000, 16);
  await assert.rejects(save({ mimeType, dataBase64: huge.toString('base64') },
    () => assert.fail('source dimensions must be bounded before decode')), { code: 'attachment_too_large' });
  for (const result of [ready(resized, 4), ready(source), ready(Buffer.concat([resized, Buffer.from('suffix')])),
    ready(Buffer.concat([resized.subarray(0, -12), pngTestChunk('tEXt', Buffer.from('name\0value')), resized.subarray(-12)]))]) {
    await assert.rejects(save(original, async () => result), { code: 'attachment_unsupported' });
  }
  assert.deepEqual(await fs.readdir(directory), []);

  const receipt = await save(original, async (input, maxEdge) => {
    assert.equal(input, dataBase64);
    assert.equal(maxEdge, 5);
    return ready(resized);
  });
  assert.deepEqual(await fs.readFile(receipt.filePath), resized);
  assert.equal(receipt.kind, 'trelio.browser-png-file/v1');
  assert.equal(receipt.sessionId, sessionId);
  assert.equal(receipt.sourceSha256, createHash('sha256').update(source).digest('hex'));
  assert.equal(receipt.sha256, createHash('sha256').update(resized).digest('hex'));
  assert.deepEqual([receipt.width, receipt.height], [3, 5]);
  assert.equal(receipt.sizeBytes, resized.length);
  assert.equal(path.extname(receipt.filePath), '.png');
  assert.deepEqual(await fs.readdir(root), [path.basename(receipt.filePath)]);
});

test('a temporary original accepts only the native file click shape', () => {
  const bound = { frameId: randomUUID(), x: 1, y: 1, temporaryMimeType: null };
  assert.equal(validVisualArguments('download-attachment', bound), true);
  for (const change of [{ frameId: 'unknown' }, { y: -1 }, { inlineMimeType: 'text/csv' },
    { preparedAttachment: true }, { temporaryMimeType: false }]) {
    assert.equal(validVisualArguments('download-attachment', { ...bound, ...change }), false);
  }
});

test('a PDF form opt-in can request a private PDF from the same fresh click', () => {
  const args = { frameId: randomUUID(), x: 1, y: 1, pdfFormDownload: true };
  assert.equal(validVisualArguments('download-attachment', args), true);
  assert.equal(validVisualArguments('click', args), false);
  const temporary = { ...args, temporaryMimeType: 'application/pdf' };
  assert.equal(validVisualArguments('download-attachment', temporary), true);
  assert.equal(validVisualArguments('click', temporary), false);
  for (const change of [{ frameId: 'unknown' }, { y: -1 }, { pdfFormDownload: false }, { pdfFormDownload: '/pdf' },
    { inlineMimeType: 'text/csv' }, { preparedAttachment: true }, { temporaryMimeType: null }, { temporaryMimeType: 'image/png' },
    { pngThumbnail: 128 }, { svgThumbnail: 128 }]) {
    assert.equal(validVisualArguments('download-attachment', { ...args, ...change }), false);
    if (change.temporaryMimeType === undefined) {
      assert.equal(validVisualArguments('download-attachment', { ...temporary, ...change }), false);
    }
  }
});

test('file-only destinations and diagnostic stages have a closed signed contract', () => {
  const origins = ['https://z.files.test', 'https://a.files.test'];
  assert.deepEqual(normalizeVisualAttachmentFilePolicy({ origins }, true), { origins: [...origins].sort() });
  const preparation = { sourceOrigin: 'https://app.example', origin: 'https://files.example', path: '/prepare' };
  const browserOrigins = [preparation.sourceOrigin, preparation.origin];
  const browserPolicy = createVisualOriginPolicy({ origins: browserOrigins });
  assert.deepEqual(normalizeVisualAttachmentFilePolicy({ origins, preparation }, true, browserOrigins, browserPolicy),
    { origins: [...origins].sort(), preparation });
  for (const change of [{ sourceOrigin: 'https://foreign.example' }, { origin: 'https://foreign.example' }, { path: '/prepare?extra=1' }]) {
    assert.throws(() => normalizeVisualAttachmentFilePolicy({ origins, preparation: { ...preparation, ...change } }, true, browserOrigins, browserPolicy),
      { code: 'invalid_input' });
  }
  assert.throws(() => normalizeVisualAttachmentFilePolicy({ origins }, false), { code: 'invalid_input' });
  for (const origin of ['https://localhost', 'https://127.0.0.1', 'https://a.files.test:443',
    'http://a.files.test', 'https://a.files.test/path', 'https://user@a.files.test']) {
    assert.throws(() => normalizeVisualAttachmentFilePolicy({ origins: [origin] }, true), { code: 'invalid_input' });
  }
  for (const stage of ['initial_url', 'redirect', 'response_url']) {
    const attachmentDiagnostic = { stage };
    const value = visualStatus('error', 'navigation_blocked', { attachmentDiagnostic });
    assert.deepEqual(JSON.parse(visualMcpResult(parseVisualSkillOutput(JSON.stringify(value))).content[0].text).attachmentDiagnostic, attachmentDiagnostic);
    assert.throws(() => visualStatus('error', 'navigation_blocked', {
      attachmentDiagnostic: { stage, url: 'https://synthetic.test/private' },
    }), { code: 'VISUAL_RESULT_INVALID' });
    assert.throws(() => visualStatus('error', 'attachment_unsupported', { attachmentDiagnostic }), { code: 'VISUAL_RESULT_INVALID' });
  }
  for (const code of ['request_not_allowed', 'response_not_allowed', 'address_mismatch',
    'navigation_unconfirmed', 'navigation_replaced', 'request_unconfirmed', 'navigation_source',
    'request_replaced', 'request_initiator', 'request_address', 'non_http_response']) {
    const attachmentDiagnostic = { stage: 'response_url', code };
    const status = visualStatus('error', 'navigation_blocked', { attachmentDiagnostic });
    assert.deepEqual(JSON.parse(visualMcpResult(status).content[0].text).attachmentDiagnostic, attachmentDiagnostic);
    assert.throws(() => visualStatus('error', 'navigation_blocked', {
      attachmentDiagnostic: { ...attachmentDiagnostic, requestId: 'PRIVATE' },
    }), { code: 'VISUAL_RESULT_INVALID' });
  }
  const attachmentDiagnostic = { stage: 'redirect', code: 'origin_not_allowed', originSha256: 'a'.repeat(64) };
  const refusal = visualStatus('error', 'navigation_blocked', { attachmentDiagnostic });
  assert.deepEqual(JSON.parse(visualMcpResult(parseVisualSkillOutput(JSON.stringify(refusal))).content[0].text).attachmentDiagnostic, attachmentDiagnostic);
  for (const patch of [
    { stage: 'initial_url' }, { stage: 'response_url' }, { stage: ['redirect'] }, { code: 'regex_unsupported' },
    { code: 'PRIVATE_NATIVE_ERROR' }, { originSha256: 'https://synthetic.test/private' },
    { origin: 'https://synthetic.test' },
  ]) {
    assert.throws(() => visualStatus('error', 'navigation_blocked', {
      attachmentDiagnostic: { ...attachmentDiagnostic, ...patch },
    }), { code: 'VISUAL_RESULT_INVALID' });
  }
});

test('a preparation child uses navigation permission without becoming a cookie origin', () => {
  const preparation = { sourceOrigin: 'https://app.example', origin: 'https://files.example', path: '/prepare' };
  const origins = [preparation.sourceOrigin];
  const policy = createVisualOriginPolicy({ origins, externalNavigation: true });
  assert.deepEqual(normalizeVisualAttachmentFilePolicy({ origins: [], preparation }, true, origins, policy),
    { origins: [], preparation });
  assert.equal(policy.allowsCookie('files.example'), false);

  for (const origin of ['http://files.example', 'https://user@files.example', 'https://files.example/another-path']) {
    assert.throws(() => normalizeVisualAttachmentFilePolicy({ origins: [], preparation: { ...preparation, origin } },
      true, origins, policy), { code: 'invalid_input' });
  }
});

test('outgoing receipts expose hashes only on the private command for the same file count', () => {
  const args = { frameId: randomUUID(), x: 1, y: 1, files: ['/fixture/a.bin'] };
  const file = { sizeBytes: 0, sha256: createHash('sha256').digest('hex') };
  const receipt = { kind: 'trelio.browser-upload-receipt/v1', state: 'ready', reason: 'none', sessionId: randomUUID(), files: [file] };
  assert.equal(validateVisualCommandResult(receipt, 'upload-files-with-receipt', args), receipt);
  assert.throws(() => validateVisualResult(receipt), /VISUAL_RESULT_INVALID/u);
  assert.throws(() => validateVisualCommandResult(receipt, 'upload-files', args), /VISUAL_RESULT_INVALID/u);
  for (const files of [[], [file, file], [{ ...file, source: args.files[0] }], [{ ...file, sha256: 'unverified' }]]) {
    assert.throws(() => validateVisualCommandResult({ ...receipt, files }, 'upload-files-with-receipt', args), /VISUAL_RESULT_INVALID/u);
  }
});

test('explicit unknown formats are stored as inert originals and legacy scopes cannot receive them', async t => {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'visual-opaque-')));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const bytes = Buffer.from('<svg>synthetic original</svg>');
  const session = randomUUID();
  const file = { mimeType: 'image/svg+xml', dataBase64: bytes.toString('base64'), explicitFile: true };
  await assert.rejects(saveVisualAttachment(directory, file, session), { code: 'attachment_unsupported' });
  await assert.rejects(saveVisualAttachment(directory, file, session, { allowOpaque: true, audioOnly: true }), { code: 'attachment_unsupported' });
  const result = await saveVisualAttachment(directory, file, session, { allowOpaque: true });
  assert.equal(result.mimeType, 'application/octet-stream');
  assert.equal(path.dirname(result.filePath), path.join(directory, 'opaque-attachments'));
  assert.equal(path.extname(result.filePath), '.bin');
  assert.deepEqual(await fs.readFile(result.filePath), bytes);
  assert.equal(result.sha256, createHash('sha256').update(bytes).digest('hex'));
  const providerFile = await saveVisualAttachment(directory, { mimeType: 'application/x-mxl',
    dataBase64: Buffer.from('synthetic provider bytes').toString('base64'), explicitFile: true, sourceExtension: 'MXL' }, session,
  { allowOpaque: true });
  assert.equal(providerFile.mimeType, 'application/octet-stream');
  assert.equal(path.extname(providerFile.filePath), '.MXL');
  const active = await saveVisualAttachment(directory, { ...file, sourceExtension: 'svg' }, session, { allowOpaque: true });
  assert.equal(path.extname(active.filePath), '.bin');
  const typed = await saveVisualAttachment(directory, { ...file, mimeType: 'text/plain',
    dataBase64: Buffer.from('Полный оригинал').toString('base64') }, session, { allowOpaque: true });
  assert.equal(typed.mimeType, 'text/plain');
  assert.equal(path.dirname(typed.filePath), path.join(directory, 'attachments'));
});

test('inline CSV uses the private reply only and never creates or sweeps the attachment cache', async t => {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'visual-inline-')));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const sessionId = randomUUID();
  const operation = 'download-attachment', args = { frameId: randomUUID(), x: 4, y: 5, inlineMimeType: 'text/csv' };
  const inline = (bytes, mimeType = 'text/csv') => saveVisualAttachment(directory, {
    mimeType, dataBase64: bytes.toString('base64'),
  }, sessionId, { inlineMimeType: args.inlineMimeType });
  const value = await inline(Buffer.from('A,B\r\n1,«Тест»'));
  assert.deepEqual(value, { kind: 'trelio.browser-inline-text/v1', state: 'ready', reason: 'none',
    sessionId, mimeType: 'text/csv', text: 'A,B\r\n1,«Тест»' });
  assert.equal((await inline(Buffer.alloc(0))).text, '');
  assert.equal(validateVisualCommandResult(value, operation, args), value);
  for (const check of [() => validateVisualCommandResult(value, 'click', args),
    () => validateVisualCommandResult(value, operation, {}), () => validateVisualResult(value),
    () => parseVisualSkillOutput(JSON.stringify(value)), () => visualMcpResult(value)]) {
    assert.throws(check, { code: 'VISUAL_RESULT_INVALID' });
  }
  for (const [bytes, type] of [[Buffer.from([0xff]), 'text/csv'], [Buffer.from('<html>private'), 'text/csv'],
    [Buffer.from('plain text'), 'text/plain'], [Buffer.alloc(2 * 1024 * 1024 + 1, 65), 'text/csv']]) {
    await assert.rejects(inline(bytes, type));
  }
  assert.deepEqual(await fs.readdir(directory), []);
  assert.equal(validVisualArguments(operation, args), true);
  assert.equal(validVisualArguments(operation, { ...args, inlineMimeType: 'text/html' }), false);
  assert.equal(validVisualArguments('click', args), false);
  const ordinary = await saveVisualAttachment(directory, { mimeType: 'text/csv', dataBase64: '' }, sessionId);
  assert.equal(ordinary.kind, 'trelio.browser-file/v1');
  assert.throws(() => validateVisualCommandResult(ordinary, operation, args), { code: 'VISUAL_RESULT_INVALID' });
});

test('Markdown remains a private original in a rollback-safe cache', async t => {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'visual-markdown-')));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const sessionId = randomUUID();
  const bytes = Buffer.from('# Заголовок\n\n- Синтетическая строка\n');
  const save = (data, mimeType = 'text/markdown') => saveVisualAttachment(directory, {
    mimeType, dataBase64: data.toString('base64'),
  }, sessionId);
  const receipt = await save(bytes);
  assert.equal(receipt.kind, 'trelio.browser-file/v1');
  assert.equal(receipt.mimeType, 'text/markdown');
  assert.equal(receipt.sha256, createHash('sha256').update(bytes).digest('hex'));
  assert.equal(path.extname(receipt.filePath), '.md');
  assert.equal(path.dirname(receipt.filePath), path.join(directory, 'attachments-by-extension'));
  assert.deepEqual(await fs.readFile(receipt.filePath), bytes);
  assert.doesNotMatch(JSON.stringify(receipt), /Синтетическая строка|dataBase64/u);
  assert.equal((await save(Buffer.alloc(0))).sizeBytes, 0);
  const alias = await save(bytes, 'text/x-markdown');
  assert.equal(alias.mimeType, receipt.mimeType);
  assert.equal(alias.sha256, receipt.sha256);
  for (const data of [Buffer.from([0xff]), Buffer.from('<html>synthetic full document'), Buffer.alloc(2 * 1024 * 1024 + 1, 65)]) {
    await assert.rejects(save(data), { code: 'attachment_unsupported' });
  }
  assert.equal(path.dirname((await save(bytes, 'text/plain')).filePath), path.join(directory, 'attachments'));
});

test('TSV preserves original bytes in the rollback-safe attachment cache', async t => {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'visual-tsv-')));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const mimeType = 'text/tab-separated-values';
  const sessionId = randomUUID();
  const save = bytes => saveVisualAttachment(directory, { mimeType, dataBase64: bytes.toString('base64') }, sessionId);
  for (const bytes of [Buffer.from('SKU\tГород\r\n001\tТверь\r\n'), Buffer.alloc(0)]) {
    const receipt = await save(bytes);
    assert.equal(receipt.kind, 'trelio.browser-file/v1');
    assert.equal(receipt.mimeType, mimeType);
    assert.equal(receipt.sizeBytes, bytes.length);
    assert.equal(receipt.sha256, createHash('sha256').update(bytes).digest('hex'));
    assert.equal(path.extname(receipt.filePath), '.tsv');
    assert.equal(path.dirname(receipt.filePath), path.join(directory, 'attachments-by-extension'));
    assert.deepEqual(await fs.readFile(receipt.filePath), bytes);
  }
  for (const bytes of [Buffer.from([0xff]), Buffer.from('<html>synthetic full document')]) {
    await assert.rejects(save(bytes), { code: 'attachment_unsupported' });
  }
});

test('EPUB uses its physical format marker and preserves the original publication bytes', async t => {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'visual-epub-')));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const mimeType = 'application/epub+zip';
  const bytes = syntheticEpub();
  const marker = ['mimetype', mimeType];
  const container = ['META-INF/container.xml', '<container/>'];
  const disabledMarker = Buffer.from(bytes);
  disabledMarker.writeUInt16LE(1, 6);
  const badCrc = Buffer.from(bytes);
  badCrc[38] ^= 1;
  for (const invalid of [syntheticStoredZip([container, marker]), syntheticStoredZip([marker]), disabledMarker, badCrc]) {
    assert.throws(() => visualAttachmentFormat(invalid, mimeType), { code: 'attachment_unsupported' });
    assert.equal(visualAttachmentFormat(invalid, 'application/zip').mimeType, 'application/zip');
  }
  for (const declaredType of [mimeType, 'application/octet-stream', 'application/zip']) {
    assert.deepEqual(visualAttachmentFormat(bytes, declaredType), { mimeType, extension: 'epub' });
  }
  const receipt = await saveVisualAttachment(directory, {
    mimeType, dataBase64: bytes.toString('base64'),
  }, randomUUID());
  assert.equal(receipt.mimeType, mimeType);
  assert.equal(receipt.sha256, createHash('sha256').update(bytes).digest('hex'));
  assert.equal(path.extname(receipt.filePath), '.epub');
  assert.equal(path.dirname(receipt.filePath), path.join(directory, 'attachments-by-extension'));
  assert.deepEqual(await fs.readFile(receipt.filePath), bytes);
});

test('audio refusal diagnostics survive MCP with closed evidence only and never authorize a receipt', () => {
  const diagnostics = [
    { stage: 'audio_response', code: 'unsupported_status', httpStatus: 206 },
    { stage: 'audio_response', code: 'invalid_headers' },
    { stage: 'audio_blob', code: 'unsupported_mime', format: 'webm' },
    { stage: 'audio_container', code: 'unsupported_container', format: 'mpeg' },
  ];
  for (const audioDiagnostic of diagnostics) {
    const value = visualStatus('error', 'attachment_unsupported', { audioDiagnostic });
    assert.deepEqual(JSON.parse(visualMcpResult(parseVisualSkillOutput(JSON.stringify(value))).content[0].text).audioDiagnostic, audioDiagnostic);
    for (const patch of [{ url: 'https://example.test/private' }, { message: 'PRIVATE_HEADER_BODY' }, { format: 'PRIVATE_MIME' }, { httpStatus: 999 }, { detail: 'PRIVATE_DETAIL' }, { declaredFormat: 'PRIVATE_HEADER' }]) {
      assert.throws(() => visualStatus('error', 'attachment_unsupported', { audioDiagnostic: { ...audioDiagnostic, ...patch } }), { code: 'VISUAL_RESULT_INVALID' });
    }
    assert.throws(() => visualStatus('ready', 'none', { audioDiagnostic }), { code: 'VISUAL_RESULT_INVALID' });
    assert.throws(() => visualStatus('error', 'operation_failed', { audioDiagnostic }), { code: 'VISUAL_RESULT_INVALID' });
  }
  let refusal;
  try { visualAudioFormat(Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0]), 'application/octet-stream'); } catch (error) { refusal = error; }
  assert.equal(refusal.code, 'attachment_unsupported');
  assert.deepEqual(refusal.audioDiagnostic, { stage: 'audio_container', code: 'unsupported_container', format: 'ebml', detail: 'container_structure' });
});

test('audio originals require complete containers/frames and a compatible MIME, independently of document downloads', async () => {
  const wav = Buffer.alloc(204);
  wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
  wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40);
  const ogg = Buffer.alloc(47); ogg.write('OggS'); ogg[26] = 1; ogg[27] = 19; ogg.write('OpusHead', 28);
  const mp3 = Buffer.alloc(417 * 2); for (const offset of [0, 417]) mp3.set([255, 251, 144, 0], offset);
  const aac = Buffer.from([255,241,80,128,1,63,252,0,0, 255,241,80,128,1,63,252,0,0]);
  const flac = Buffer.alloc(43); flac.write('fLaC'); flac[4] = 128; flac[7] = 34;
  const box = (type, data) => { const value = Buffer.alloc(data.length + 8); value.writeUInt32BE(value.length); value.write(type, 4); data.copy(value, 8); return value; };
  const handler = Buffer.alloc(12); handler.write('soun', 8);
  const m4a = Buffer.concat([box('ftyp', Buffer.from('M4A \0\0\0\0')), box('moov', box('trak', box('mdia', box('hdlr', handler)))), box('mdat', Buffer.from([1]))]);
  const refusal = (bytes, mime, detail, declaredFormat) => {
    let failure; try { visualAudioFormat(bytes, mime); } catch (error) { failure = error; }
    assert.equal(failure?.code, 'attachment_unsupported');
    assert.equal(failure.audioDiagnostic.detail, detail);
    assert.equal(failure.audioDiagnostic.declaredFormat, declaredFormat);
    assert.deepEqual(validateVisualResult(visualStatus('error', 'attachment_unsupported', { audioDiagnostic: failure.audioDiagnostic })).audioDiagnostic, failure.audioDiagnostic);
  };
  refusal(m4a, 'audio/mpeg', 'mime_mismatch', 'mpeg');
  const noAudio = Buffer.from(m4a); noAudio.write('meta', noAudio.indexOf('soun'));
  refusal(noAudio, 'audio/mp4', 'audio_track_missing');
  refusal(m4a.subarray(0, -9), 'audio/mp4', 'media_data_missing');
  const bounds = Buffer.from(m4a); bounds.writeUInt32BE(bounds.length + 1);
  refusal(bounds, 'audio/mp4', 'box_bounds');
  const manyBoxes = Buffer.concat([m4a, ...Array.from({ length: 4097 }, () => box('free', Buffer.alloc(0)))]);
  refusal(manyBoxes, 'audio/mp4', 'box_count');
  const deep = Buffer.concat([box('ftyp', Buffer.from('M4A \0\0\0\0')),
    Array.from({ length: 6 }).reduce(child => box('moov', child), Buffer.alloc(0))]);
  refusal(deep, 'audio/mp4', 'box_depth');
  for (const [bytes, mime, extension] of [[wav,'audio/x-wav','wav'],[ogg,'audio/opus','opus'],[mp3,'audio/mpeg','mp3'],[aac,'audio/aac','aac'],[flac,'audio/flac','flac'],[m4a,'audio/mp4','m4a']]) {
    assert.equal(visualAudioFormat(bytes, mime).extension, extension);
    assert.equal(visualAudioFormat(bytes, 'application/octet-stream').extension, extension);
    assert.throws(() => visualAudioFormat(bytes, 'text/html'), { code: 'attachment_unsupported' });
    assert.throws(() => visualAttachmentFormat(bytes, mime), { code: 'attachment_unsupported' });
    assert.throws(() => visualAudioFormat(bytes.subarray(0, -1), mime), { code: 'attachment_unsupported' });
  }
  for (const bytes of [Buffer.from('<html>not audio</html>'), Buffer.from('{"url":"private"}'), Buffer.from('OggS'), Buffer.from('ID3'), Buffer.from('RIFF\0\0\0\0WAVE')]) assert.throws(() => visualAudioFormat(bytes, 'audio/mpeg'), { code: 'attachment_unsupported' });
  assert.throws(() => visualAudioFormat(Buffer.alloc(MAX_ATTACHMENT_BYTES + 1), 'audio/wav'), { code: 'attachment_too_large' });
  const video = Buffer.from(m4a); video.write('vide', video.indexOf('soun'));
  assert.throws(() => visualAudioFormat(video, 'audio/mp4'), { code: 'attachment_unsupported' });
  refusal(video, 'audio/mp4', 'video_track_present');
  const videoHandler = Buffer.alloc(12); videoHandler.write('vide', 8);
  const mixed = Buffer.concat([box('ftyp', Buffer.from('M4A \0\0\0\0')),
    box('moov', Buffer.concat([box('trak', box('mdia', box('hdlr', handler))), box('trak', box('mdia', box('hdlr', videoHandler)))])),
    box('mdat', Buffer.from([1]))]);
  // Codec-labelled M4A is a narrow compatibility case, not a MIME override:
  // every structural/video guard still executes before either AAC alias.
  for (const mime of ['audio/aac', 'audio/aacp']) {
    assert.deepEqual(visualAudioFormat(m4a, mime), { mimeType: 'audio/mp4', extension: 'm4a' });
    refusal(noAudio, mime, 'audio_track_missing');
    refusal(m4a.subarray(0, -9), mime, 'media_data_missing');
    refusal(bounds, mime, 'box_bounds');
    refusal(manyBoxes, mime, 'box_count');
    refusal(deep, mime, 'box_depth');
    refusal(video, mime, 'video_track_present');
    refusal(mixed, mime, 'video_track_present');
    for (const bytes of [Buffer.from('<html>not audio</html>'), mp3, m4a.subarray(0, -1)]) {
      assert.throws(() => visualAudioFormat(bytes, mime), { code: 'attachment_unsupported' });
    }
  }
  refusal(aac, 'audio/mp4', 'mime_mismatch', 'mp4');
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'visual-audio-receipt-')));
  try {
    const file = { mimeType: 'audio/wav', dataBase64: wav.toString('base64') }, sessionId = randomUUID();
    await assert.rejects(saveVisualAttachment(directory, file, sessionId), { code: 'attachment_unsupported' });
    const receipt = await saveVisualAttachment(directory, file, sessionId, { audioOnly: true });
    assert.deepEqual(await fs.readFile(receipt.filePath), wav);
    assert.equal(receipt.mimeType, 'audio/wav'); assert.equal(path.extname(receipt.filePath), '.wav');
    assert.equal(Object.keys(receipt).sort().join(), 'expiresAt,filePath,kind,mimeType,reason,sessionId,sha256,sizeBytes,state');
    await saveVisualAttachment(directory, { mimeType: 'audio/opus', dataBase64: ogg.toString('base64') }, sessionId, { audioOnly: true });
    assert.deepEqual(await fs.readFile(receipt.filePath), wav, 'a later audio receipt never evicts a fresh original');
    for (const mimeType of ['audio/aac', 'audio/aacp']) {
      const original = await saveVisualAttachment(directory, { mimeType, dataBase64: m4a.toString('base64') }, sessionId, { audioOnly: true });
      assert.equal(original.mimeType, 'audio/mp4'); assert.equal(path.extname(original.filePath), '.m4a');
      assert.deepEqual(await fs.readFile(original.filePath), m4a);
      assert.equal(original.sha256, createHash('sha256').update(m4a).digest('hex'));
      const projected = visualMcpResult(parseVisualSkillOutput(JSON.stringify(original)));
      // MCP uses its existing file-receipt projection: the validated producer
      // kind marker is consumed, all original identity fields remain exact.
      const { kind, ...modelReceipt } = original;
      assert.equal(kind, 'trelio.browser-file/v1');
      assert.deepEqual(JSON.parse(projected.content[0].text), modelReceipt);
      assert.doesNotMatch(JSON.stringify(projected), /dataBase64|Content-Type|http:/u);
    }
  } finally { await fs.rm(directory, { recursive: true, force: true }); }
});

// A tiny stored ZIP builder keeps the fixture public, deterministic and free
// of Office tooling, downloaded documents and corporate source/code samples.
function zip(names) {
  const local = [], central = []; let offset = 0;
  for (const name of names) {
    const [leaf, contents] = Array.isArray(name) ? name : [name, 'synthetic data'];
    const filename = Buffer.from(leaf), body = Buffer.from(contents);
    const head = Buffer.alloc(30); head.writeUInt32LE(0x04034b50); head.writeUInt16LE(20, 4); head.writeUInt32LE(crc32(body), 14); head.writeUInt32LE(body.length, 18); head.writeUInt32LE(body.length, 22); head.writeUInt16LE(filename.length, 26);
    const entry = Buffer.alloc(46); entry.writeUInt32LE(0x02014b50); entry.writeUInt16LE(20, 4); entry.writeUInt16LE(20, 6); entry.writeUInt32LE(crc32(body), 16); entry.writeUInt32LE(body.length, 20); entry.writeUInt32LE(body.length, 24); entry.writeUInt16LE(filename.length, 28); entry.writeUInt32LE(offset, 42);
    local.push(head, filename, body); central.push(entry, filename); offset += head.length + filename.length + body.length;
  }
  const directory = Buffer.concat(central), end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50); end.writeUInt16LE(names.length, 8); end.writeUInt16LE(names.length, 10); end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, directory, end]);
}

test('file validation recognizes documents from bytes and never treats a filename/MIME as proof', () => {
  const pdf = Buffer.from('%PDF-1.7\nSYNTHETIC_ORIGINAL\n%%EOF\n');
  assert.equal(visualAttachmentFormat(pdf, 'application/octet-stream').extension, 'pdf');
  assert.equal(visualAttachmentFormat(Buffer.from('Заметка\n'), 'text/plain').extension, 'txt');
  assert.equal(visualAttachmentFormat(Buffer.from('a,b\n1,2\n'), 'text/csv').extension, 'csv');
  assert.equal(visualAttachmentFormat(Buffer.from('{\\rtf1 synthetic}'), 'application/rtf').extension, 'rtf');
  const docx = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  assert.equal(visualAttachmentFormat(zip(['[Content_Types].xml', 'word/document.xml']), docx).extension, 'docx');
  assert.equal(visualAttachmentFormat(zip(['data.csv']), 'application/zip').extension, 'zip');
  for (const [bytes, mime] of [[Buffer.from('<!doctype html>source'), 'text/plain'], [pdf, 'text/html'], [Buffer.from('MZ SYNTHETIC_EXECUTABLE'), 'application/pdf'], [zip(['../escape']), 'application/zip'], [zip(['same', 'same']), 'application/zip'], [zip(['data.csv']), docx], [Buffer.from([0, 1, 2]), 'text/plain'], [Buffer.from('<svg/>'), 'image/svg+xml']]) assert.throws(() => visualAttachmentFormat(bytes, mime), { code: 'attachment_unsupported' });
  assert.throws(() => visualAttachmentFormat(Buffer.alloc(MAX_ATTACHMENT_BYTES + 1), 'application/pdf'), { code: 'attachment_too_large' });
});

test('a generic ZIP resolves Office extensions from the package descriptor', () => {
  const manifest = (part, type) => `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override ContentType="${type}" PartName="/${part}" /></Types>`;
  const excelType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  const workbook = zip([['[Content_Types].xml', manifest('xl/workbook.xml', excelType + '.main+xml')], 'xl/workbook.xml']);
  const macro = zip([['[Content_Types].xml', manifest('xl/workbook.xml', 'application/vnd.ms-excel.sheet.macroEnabled.main+xml')], 'xl/workbook.xml']);
  const decoy = zip(['[Content_Types].xml', 'xl/workbook.xml']);
  const ods = zip([['mimetype', 'application/vnd.oasis.opendocument.spreadsheet'], 'content.xml']);
  for (const type of ['application/zip', 'application/octet-stream']) {
    assert.deepEqual(visualAttachmentFormat(workbook, type), { mimeType: excelType, extension: 'xlsx' });
    assert.equal(visualAttachmentFormat(macro, type).extension, 'zip');
    assert.equal(visualAttachmentFormat(decoy, type).extension, 'zip');
    assert.equal(visualAttachmentFormat(ods, type).extension, 'ods');
  }
});

test('private delivery retains original bytes and MCP projects only a bounded local receipt', async () => {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'visual-attachment-receipt-'))), sessionId = randomUUID();
  const bytes = Buffer.from('%PDF-1.7\nSYNTHETIC_PRIVATE_FILE_CONTENT\n%%EOF\n');
  try {
    const receipt = await saveVisualAttachment(directory, { mimeType: 'application/pdf', dataBase64: bytes.toString('base64') }, sessionId);
    assert.deepEqual(await fs.readFile(receipt.filePath), bytes); assert.equal(receipt.sha256, createHash('sha256').update(bytes).digest('hex'));
    assert.equal(path.basename(receipt.filePath).endsWith('.pdf'), true);
    const source = { mimeType: 'application/pdf', dataBase64: bytes.toString('base64') };
    const kept = await saveVisualAttachment(directory, { ...source, sourceExtension: 'PDF' }, sessionId);
    assert.match(path.basename(kept.filePath), /^[a-f0-9-]{36}\.PDF$/u);
    assert.equal(kept.sha256, receipt.sha256);
    for (const sourceExtension of ['../xlsx', 'cmd', 'pdf:payload']) {
      const safe = await saveVisualAttachment(directory, { ...source, sourceExtension }, sessionId);
      assert.equal(path.extname(safe.filePath), '.pdf');
    }
    const result = visualMcpResult(parseVisualSkillOutput(JSON.stringify(receipt)));
    assert.equal(result.content.length, 1); assert.equal(result.content[0].type, 'text');
    assert.doesNotMatch(JSON.stringify(result), /SYNTHETIC_PRIVATE|dataBase64|Content-Type|http:/);
    assert.ok(receipt.expiresAt > Date.now() + 23 * 60 * 60 * 1000);
    for (const extra of [{ body: 'forbidden' }, { headers: {} }, { url: 'https://example.test/file' }, { image: {} }, { filePath: '../unsafe' }]) assert.throws(() => validateVisualResult({ ...receipt, ...extra }), { code: 'VISUAL_RESULT_INVALID' });
    const previous = path.join(directory, 'attachments', `${randomUUID()}.txt`); await fs.writeFile(previous, 'old', { mode: 0o600 }); await fs.utimes(previous, 0, 0);
    await saveVisualAttachment(directory, { mimeType: 'application/pdf', dataBase64: bytes.toString('base64') }, sessionId);
    assert.equal(await fs.stat(previous).then(() => true, error => error.code !== 'ENOENT'), false, 'only expired own-cache originals are removed');
    const unexpected = path.join(directory, 'attachments', 'unknown.txt'); await fs.writeFile(unexpected, 'keep', { mode: 0o600 });
    await assert.rejects(saveVisualAttachment(directory, { mimeType: 'application/pdf', dataBase64: bytes.toString('base64') }, sessionId), { code: 'storage_unavailable' }); assert.equal(await fs.readFile(unexpected, 'utf8'), 'keep');
  } finally { await fs.rm(directory, { recursive: true, force: true }); }
});

test('attachment delivery refuses a symlink-backed destination before writing', async () => {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'visual-attachment-link-')));
  try {
    const other = path.join(directory, 'other'); await fs.mkdir(other, { mode: 0o700 }); await fs.symlink(other, path.join(directory, 'attachments'), process.platform === 'win32' ? 'junction' : 'dir');
    await assert.rejects(saveVisualAttachment(directory, { mimeType: 'text/plain', dataBase64: Buffer.from('synthetic').toString('base64') }, randomUUID()));
    assert.deepEqual(await fs.readdir(other), []);
  } finally { await fs.rm(directory, { recursive: true, force: true }); }
});

test('maximum-size original uses canonical decoding and a full cache never evicts fresh files', async () => {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'visual-attachment-bounds-')));
  try {
    const bytes = Buffer.alloc(MAX_ATTACHMENT_BYTES, 0x20); bytes.write('%PDF-1.7\n'); bytes.write('%%EOF\n',bytes.length-6);
    const sessionId = randomUUID(), input = {mimeType:'application/pdf',dataBase64:bytes.toString('base64')};
    const receipt = await saveVisualAttachment(directory,input,sessionId); assert.equal(receipt.sizeBytes,MAX_ATTACHMENT_BYTES);
    assert.equal((await fs.stat(receipt.filePath)).size,MAX_ATTACHMENT_BYTES);
    await assert.rejects(saveVisualAttachment(directory,{...input,dataBase64:input.dataBase64+'\n'},sessionId),{code:'attachment_unsupported'});
    for (let i=1;i<32;i++) await fs.writeFile(path.join(directory,'attachments',`${randomUUID()}.txt`),'synthetic',{mode:0o600});
    await assert.rejects(saveVisualAttachment(directory,{mimeType:'text/plain',dataBase64:Buffer.from('extra').toString('base64')},sessionId),{code:'attachment_limit_reached'});
    const launch = path.join(directory, 'owned-launch');
    await fs.mkdir(launch, { mode: 0o700 });
    const pptx = { mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      dataBase64: zip(['[Content_Types].xml', 'ppt/presentation.xml']).toString('base64'), browserExtension: 'zip' };
    const internal = await saveVisualAttachment(launch, pptx, sessionId, { temporaryMimeType: pptx.mimeType });
    assert.equal(internal.mimeType, pptx.mimeType);
    assert.equal(path.dirname(internal.filePath), path.join(launch, 'attachments'));
    assert.equal(path.extname(internal.filePath), '.pptx');
    await assert.rejects(saveVisualAttachment(launch, pptx, sessionId, { temporaryMimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), {code:'attachment_unsupported'});
    const text = Buffer.from('Temporary text from a native action');
    const source = { mimeType: 'text/plain', dataBase64: text.toString('base64'), browserExtension: 'csv' };
    const temporary = await saveVisualAttachment(launch, source, sessionId, { temporaryMimeType: 'text/plain' });
    assert.deepEqual(await fs.readFile(temporary.filePath), text);
    assert.equal(path.extname(temporary.filePath), '.txt');
    assert.equal(temporary.mimeType, 'text/plain');
    assert.equal(path.dirname(temporary.filePath), path.join(launch, 'attachments'));
    await assert.rejects(saveVisualAttachment(launch, source, sessionId, { temporaryMimeType: 'text/csv' }), { code: 'attachment_unsupported' });
    assert.equal((await fs.readdir(path.join(launch, 'attachments'))).length, 2);
    assert.equal((await fs.readdir(path.join(directory,'attachments'))).length,32); assert.equal((await fs.stat(receipt.filePath)).size,MAX_ATTACHMENT_BYTES);
  } finally { await fs.rm(directory,{recursive:true,force:true}); }
});

test('outgoing staging preserves arbitrary formats, original names, empty files and bytes above the incoming limit', async t => {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'visual-upload-')));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const owned = path.join(directory, 'owned'); await fs.mkdir(owned, { mode: 0o700 });
  const entries = [
    ['документ.docx', Buffer.from('synthetic document bytes')],
    ['archive.zip', Buffer.from('opaque original archive, never extracted')],
    ['script.js', Buffer.from('untrusted file bytes, never executed')],
    ['unknown.data', Buffer.alloc(21 * 1024 * 1024, 0x78)],
    ['empty.txt', Buffer.alloc(0)],
  ];
  const files = [];
  for (const [name, bytes] of entries) { const file = path.join(directory, name); await fs.writeFile(file, bytes); files.push(file); }
  const modes = await Promise.all(files.map(async file => (await fs.stat(file)).mode));
  const frozen = await freezeVisualUploads({ directory: owned, files, deadlineAt: Date.now() + 30_000 });
  assert.equal(frozen.files.length, entries.length);
  for (const [index, result] of frozen.files.entries()) {
    assert.equal(path.basename(result.filePath), entries[index][0]);
    assert.notEqual(result.filePath, files[index]);
    assert.deepEqual(await fs.readFile(result.filePath), entries[index][1]);
    assert.equal(result.sha256, createHash('sha256').update(entries[index][1]).digest('hex'));
    assert.equal((await fs.stat(files[index])).mode, modes[index], 'never harden or rewrite a selected source');
  }
  await fs.writeFile(files[0], 'changed after selection');
  assert.deepEqual(await fs.readFile(frozen.files[0].filePath), entries[0][1], 'browser receives frozen bytes');
  assert.equal(validVisualArguments('upload-files', { frameId: randomUUID(), x: 1, y: 2, files }), true);
  for (const input of [[], ['relative'], [files[0], files[0]], null]) {
    assert.equal(validVisualArguments('upload-files', { frameId: randomUUID(), x: 1, y: 2, files: input }), false);
  }
});

test('outgoing staging refuses directories, hardlinks, linked ancestors, resource overflow and expired work before browser input', async t => {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'visual-upload-guards-')));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const owned = path.join(directory, 'owned'); await fs.mkdir(owned, { mode: 0o700 });
  const file = path.join(directory, 'source.bin'); await fs.writeFile(file, 'synthetic bytes');
  const stage = (files, extra = {}) => freezeVisualUploads({ directory: owned, files, deadlineAt: Date.now() + 30_000, ...extra });
  await assert.rejects(stage([directory]), { code: 'upload_file_invalid' });
  await assert.rejects(stage([file], { remainingBytes: 1 }), { code: 'upload_limit_reached' });
  await assert.rejects(stage([file], { deadlineAt: 0 }), { code: 'lease_expired' });
  const alias = path.join(directory, 'linked');
  await fs.symlink(owned, alias, process.platform === 'win32' ? 'junction' : 'dir');
  const linkedSource = path.join(owned, 'linked-source.bin'); await fs.writeFile(linkedSource, 'keep');
  await assert.rejects(stage([path.join(alias, 'linked-source.bin')]), { code: 'upload_file_invalid' });
  const hardlink = path.join(directory, 'hardlink.bin'); await fs.link(file, hardlink);
  await assert.rejects(stage([hardlink]), { code: 'upload_file_invalid' });
  assert.deepEqual((await fs.readdir(owned)).sort(), ['linked-source.bin']);
  assert.equal(await fs.readFile(file, 'utf8'), 'synthetic bytes');
});

test('a source changed during streaming is never handed to the browser and its partial copy is removed', async t => {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'visual-upload-race-')));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const owned = path.join(directory, 'owned'); await fs.mkdir(owned, { mode: 0o700 });
  const file = path.join(directory, 'source.bin'); await fs.writeFile(file, Buffer.alloc(128 * 1024, 1));
  const open = fs.open;
  let changed = false;
  fs.open = async function(target, ...args) {
    const handle = await open.call(this, target, ...args);
    if (target === file) {
      const read = handle.read.bind(handle);
      handle.read = async (...readArgs) => {
        const result = await read(...readArgs);
        if (!changed) { changed = true; await fs.appendFile(file, 'replacement bytes'); }
        return result;
      };
    }
    return handle;
  };
  try {
    await assert.rejects(freezeVisualUploads({ directory: owned, files: [file], deadlineAt: Date.now() + 30_000 }), { code: 'upload_file_changed' });
    assert.equal(changed, true);
    assert.deepEqual(await fs.readdir(owned), []);
  } finally { fs.open = open; }
});

test('partial originals are discarded on cancellation, excess bytes, bad offsets and premature EOF', async () => {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'visual-partial-')));
  const root = path.join(directory, 'attachments-by-extension');
  try {
    const controller = new AbortController();
    const stream = createVisualAttachmentStream(directory, randomUUID(), 8, () => controller.signal.throwIfAborted());
    try {
      assert.equal(await stream.write(Buffer.from('test'), 0, 'exe'), 4);
      const [name] = await fs.readdir(root);
      assert.equal(path.extname(name), '.bin');
      await assert.rejects(stream.write(Buffer.from('test'), 0), { code: 'attachment_unsupported' });
      await assert.rejects(stream.write(Buffer.from('extra'), 4), { code: 'attachment_too_large' });
      await assert.rejects(stream.finish(8), { code: 'attachment_unsupported' });
      controller.abort();
      await assert.rejects(stream.write(Buffer.from('next'), 4), { name: 'AbortError' });
    } finally { await stream.dispose(); }
    assert.deepEqual(await fs.readdir(root), []);
    // The host must wait for an in-flight exclusive open even if the client
    // goes away before receiving the first block acknowledgement.
    const pending = createVisualAttachmentStream(directory, randomUUID(), 8, () => {});
    await Promise.all([pending.write(Buffer.from('part'), 0, 'mp4'), pending.dispose()]);
    assert.deepEqual(await fs.readdir(root), []);
  } finally { await fs.rm(directory, { recursive: true, force: true }); }
});

test('standalone size receipts separate unknown length and bytes received without leaking response headers', () => {
  const info = { sizeBytes: null, limitBytes: 65536, receivedBytes: 65537 };
  const sessionId = randomUUID();
  const result = visualStatus('error', 'attachment_too_large', { sessionId, downloadSize: info });
  const reply = visualMcpResult(result, { standaloneOperation: 'download-attachment' });
  assert.equal(reply.isError, true);
  assert.deepEqual(JSON.parse(reply.content[0].text).downloadSize, info);
  for (const extra of [{ url: 'x' }, { headers: {} }, { limitBytes: -1 }, { sizeBytes: '123' }]) {
    assert.throws(() => validateVisualResult({ ...result, downloadSize: { ...info, ...extra } }));
  }
  assert.throws(() => validateVisualCommandResult(result, 'read-text', {}));
  assert.throws(() => parseVisualSkillOutput(JSON.stringify(result)));
  const receipt = { kind: 'trelio.browser-file/v1', state: 'ready', reason: 'none', sessionId,
    mimeType: 'application/octet-stream', sizeBytes: MAX_ATTACHMENT_BYTES + 1, filePath: path.resolve('large.bin'),
    expiresAt: Date.now() + 10000, sha256: '0'.repeat(64) };
  assert.equal(validateVisualCommandResult(receipt, 'download-attachment', {}).sizeBytes, receipt.sizeBytes);
  assert.throws(() => parseVisualSkillOutput(JSON.stringify(receipt)));
  assert.throws(() => visualStatus('ready', 'none', { sessionId, downloadSize: info }));
});
