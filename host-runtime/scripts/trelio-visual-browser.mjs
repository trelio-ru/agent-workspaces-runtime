import { crc32, inflateRawSync } from 'node:zlib';
import { validEmbeddedTextPath } from './trelio-browser-text.mjs';

const fault = code => Object.assign(new Error(code), { code });
const sourcePath = /\.(?:js|mjs|css|json|map|xml|txt|pdf|wasm|zip|exe|dmg)$/iu;

export const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;

/** Audio is a separate signed disclosure path. A server name or audio MIME is
 * not evidence: recognize the bounded original container before publishing a
 * local receipt. This is format validation, not decoding or an antivirus scan.
 * In particular, never fall back to exporting an HTML/JSON response as text.
 */
export function visualAudioFormat(bytes, mimeType) {
  if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.length > MAX_ATTACHMENT_BYTES) throw fault('attachment_too_large');
  // A fixed magic-family bucket is diagnostic evidence, never permission to
  // export an unsupported container. No file prefix or MIME prose is returned.
  let containerFamily = 'other';
  const reject = (detail = 'container_structure', declaredFormat) => { throw Object.assign(fault('attachment_unsupported'), {
    audioDiagnostic: { stage: 'audio_container', code: 'unsupported_container', format: containerFamily,
      detail, ...(declaredFormat ? { declaredFormat } : {}) },
  }); };
  const accept = (mime, extension, aliases = []) => {
    if (mimeType !== 'application/octet-stream' && ![mime, ...aliases].includes(mimeType)) {
      // Distinguish a valid audio container with a conflicting declared type
      // from damaged bytes. Emit only this finite MIME family, never the raw
      // header. A mismatch remains a refusal; diagnostics cannot admit a file.
      const families = { 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/wave': 'wav',
        'audio/mpeg': 'mpeg', 'audio/mp3': 'mpeg', 'audio/ogg': 'ogg', 'audio/opus': 'ogg', 'application/ogg': 'ogg',
        'audio/mp4': 'mp4', 'audio/x-m4a': 'mp4', 'audio/aac': 'aac', 'audio/aacp': 'aac', 'audio/flac': 'flac', 'audio/x-flac': 'flac' };
      reject('mime_mismatch', Object.hasOwn(families, mimeType) ? families[mimeType] : 'other');
    }
    return { mimeType: mime, extension };
  };
  const text = (start, end) => bytes.subarray(start, end).toString('latin1');
  if (text(0, 4) === 'RIFF' && text(8, 12) === 'WAVE') {
    containerFamily = 'wav';
    if (bytes.length < 44 || bytes.readUInt32LE(4) + 8 !== bytes.length) reject();
    let offset = 12, format = false, data = false;
    while (offset < bytes.length) {
      if (offset + 8 > bytes.length) reject();
      const size = bytes.readUInt32LE(offset + 4), end = offset + 8 + size;
      if (end > bytes.length) reject();
      if (text(offset, offset + 4) === 'fmt ') format ||= size >= 16;
      if (text(offset, offset + 4) === 'data') data ||= size > 0;
      offset = end + (size & 1);
    }
    if (offset !== bytes.length || !format || !data) reject();
    return accept('audio/wav', 'wav', ['audio/x-wav', 'audio/wave']);
  }
  if (text(0, 4) === 'OggS') {
    containerFamily = 'ogg';
    let offset = 0, serial, first = true, opus = false;
    while (offset < bytes.length) {
      if (offset + 27 > bytes.length || text(offset, offset + 4) !== 'OggS' || bytes[offset + 4] !== 0) reject();
      const segments = bytes[offset + 26], start = offset + 27 + segments;
      if (!segments || start > bytes.length) reject();
      let size = 0;
      for (let i = offset + 27; i < start; i++) size += bytes[i];
      if (start + size > bytes.length) reject();
      const pageSerial = bytes.readUInt32LE(offset + 14);
      if (first) {
        serial = pageSerial;
        opus = size >= 19 && text(start, start + 8) === 'OpusHead';
        if (!opus && !(size >= 30 && text(start, start + 7) === '\x01vorbis')) reject();
        first = false;
      } else if (pageSerial !== serial) reject(); // No unrelated multiplexed streams.
      offset = start + size;
    }
    return accept('audio/ogg', opus ? 'opus' : 'ogg', opus ? ['audio/opus', 'application/ogg'] : ['application/ogg']);
  }
  if (text(0, 4) === 'fLaC') {
    containerFamily = 'flac';
    let offset = 4, last = false, blocks = 0;
    while (!last) {
      if (offset + 4 > bytes.length || ++blocks > 128) reject();
      const type = bytes[offset] & 127, size = bytes.readUIntBE(offset + 1, 3);
      last = Boolean(bytes[offset] & 128);
      if ((blocks === 1 && (type !== 0 || size !== 34)) || type === 127 || offset + 4 + size > bytes.length) reject();
      offset += 4 + size;
    }
    if (offset >= bytes.length) reject();
    return accept('audio/flac', 'flac', ['audio/x-flac']);
  }
  // ISO BMFF: inspect only bounded box headers/handler metadata, never decode
  // samples. Require an actual audio track and data; an ftyp/video or a file
  // containing the word 'soun' in arbitrary payload is not an audio original.
  if (text(4, 8) === 'ftyp') {
    containerFamily = 'mp4';
    let audio = false, video = false, data = false, boxes = 0;
    const walk = (start, end, depth) => {
      if (depth > 4) reject('box_depth');
      for (let offset = start; offset < end;) {
        if (offset + 8 > end) reject('box_bounds');
        if (++boxes > 4096) reject('box_count');
        let size = bytes.readUInt32BE(offset), header = 8;
        if (size === 1) { if (offset + 16 > end) reject('box_bounds'); const wide = bytes.readBigUInt64BE(offset + 8); if (wide > BigInt(bytes.length)) reject('box_bounds'); size = Number(wide); header = 16; }
        if (size === 0) size = end - offset;
        if (size < header || offset + size > end) reject('box_bounds');
        const type = text(offset + 4, offset + 8), body = offset + header;
        if (['moov', 'trak', 'mdia'].includes(type)) walk(body, offset + size, depth + 1);
        if (type === 'hdlr' && depth === 3 && size >= header + 12) { audio ||= text(body + 8, body + 12) === 'soun'; video ||= text(body + 8, body + 12) === 'vide'; }
        if (type === 'mdat' && depth === 0) data ||= size > header;
        offset += size;
      }
    };
    if (bytes.length < 24 || bytes.readUInt32BE(0) < 16) reject('ftyp_header');
    walk(0, bytes.length, 0);
    if (video) reject('video_track_present');
    if (!audio) reject('audio_track_missing');
    if (!data) reject('media_data_missing');
    // Some voice players label an AAC-in-M4A original as audio/aac(aacp),
    // describing the codec rather than its ISO BMFF container. Admit those
    // two existing audio-only MIME labels ONLY after the complete bounded
    // box/handler/data walk above. Never infer M4A from the MIME, accept a
    // video track, transcode samples or rewrite the original bytes. Receipts
    // describe the verified container, so readers receive audio/mp4 + .m4a.
    return accept('audio/mp4', 'm4a', ['audio/x-m4a', 'audio/aac', 'audio/aacp']);
  }
  // MPEG Layer III and ADTS are sequences of complete frames. ID3's bounded
  // synchsafe length is skipped, never interpreted as speech or site content.
  let offset = 0, count = 0;
  if (bytes.subarray(0, 4).toString('hex') === '1a45dfa3') containerFamily = 'ebml';
  if (text(0, 5) === '#!AMR') containerFamily = 'amr';
  if (text(0, 3) === 'ID3') {
    containerFamily = 'mpeg';
    if (bytes.length < 10 || [6, 7, 8, 9].some(i => bytes[i] & 128)) reject();
    offset = 10 + bytes[6] * 2097152 + bytes[7] * 16384 + bytes[8] * 128 + bytes[9] + ((bytes[5] & 16) ? 10 : 0);
  }
  const adts = offset + 7 <= bytes.length && bytes[offset] === 255 && (bytes[offset + 1] & 246) === 240;
  if (adts) containerFamily = 'aac';
  else if (offset + 2 <= bytes.length && bytes[offset] === 255 && (bytes[offset + 1] & 224) === 224) containerFamily = 'mpeg';
  while (offset + (adts ? 7 : 4) <= bytes.length) {
    if (!adts && bytes.length - offset === 128 && text(offset, offset + 3) === 'TAG') { offset += 128; break; }
    const a = bytes[offset], b = bytes[offset + 1], c = bytes[offset + 2];
    let size;
    if (adts) {
      if (a !== 255 || (b & 246) !== 240 || (c >> 2 & 15) > 12) reject();
      size = (bytes[offset + 3] & 3) * 2048 + bytes[offset + 4] * 8 + (bytes[offset + 5] >> 5);
      if (size < ((b & 1) ? 7 : 9)) reject();
    } else {
      const version = b >> 3 & 3, bitrate = c >> 4, sample = c >> 2 & 3;
      if (a !== 255 || (b & 224) !== 224 || version === 1 || (b >> 1 & 3) !== 1 || !bitrate || bitrate === 15 || sample === 3) reject();
      const kbps = (version === 3 ? [0,32,40,48,56,64,80,96,112,128,160,192,224,256,320] : [0,8,16,24,32,40,48,56,64,80,96,112,128,144,160])[bitrate];
      const hz = [44100,48000,32000][sample] / (version === 3 ? 1 : version === 2 ? 2 : 4);
      size = Math.floor((version === 3 ? 144000 : 72000) * kbps / hz) + (c >> 1 & 1);
    }
    if (!size || offset + size > bytes.length) reject();
    offset += size; count++;
  }
  if (count >= 2 && offset === bytes.length) return adts ? accept('audio/aac', 'aac', ['audio/aacp']) : accept('audio/mpeg', 'mp3', ['audio/mp3']);
  return reject();
}

const officeZipTypes = [
  ['word/document.xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml', 'docx'],
  ['xl/workbook.xml', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml', 'xlsx'],
  ['ppt/presentation.xml', 'application/vnd.openxmlformats-officedocument.presentationml.presentation', 'application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml', 'pptx'],
];
const openDocumentTypes = { 'application/vnd.oasis.opendocument.text': 'odt',
  'application/vnd.oasis.opendocument.spreadsheet': 'ods', 'application/vnd.oasis.opendocument.presentation': 'odp' };
const epubMimeType = 'application/epub+zip';

/** Read only a small format descriptor in memory. An invalid or oversized
 * descriptor leaves a valid ZIP unclassified. No paths or parts are extracted.
 */
function readZipFormatDescriptor(bytes, entry) {
  if (!entry || entry.unpacked > 256 * 1024) return '';
  try {
    const packed = bytes.subarray(entry.data, entry.data + entry.packed);
    const body = entry.method === 0 ? packed : inflateRawSync(packed, { maxOutputLength: 256 * 1024 });
    if (body.length === entry.unpacked && crc32(body) === entry.crc) return body.toString('utf8');
  } catch { /* The format descriptor is optional evidence for a generic ZIP. */ }
  return '';
}

function hasEpubMarker(bytes, entries) {
  const marker = entries.get('mimetype');
  // EPUB identifies its format in the first physical ZIP member. Verify the
  // local header as well as the directory entry, then read only that marker.
  return marker?.local === 0 && marker.method === 0
    && (bytes.readUInt16LE(6) & 1) === 0 && bytes.readUInt16LE(8) === 0
    && bytes.readUInt16LE(26) === 8 && bytes.readUInt16LE(28) === 0
    && bytes.subarray(30, 38).toString('utf8') === 'mimetype'
    && entries.has('META-INF/container.xml')
    && readZipFormatDescriptor(bytes, marker) === epubMimeType;
}

function formatGenericZip(bytes, entries) {
  if (entries.has('content.xml')) {
    const mimeType = readZipFormatDescriptor(bytes, entries.get('mimetype'));
    if (Object.hasOwn(openDocumentTypes, mimeType)) return { mimeType, extension: openDocumentTypes[mimeType] };
  }
  const manifest = readZipFormatDescriptor(bytes, entries.get('[Content_Types].xml'))
    .replace(/<!--[\s\S]*?-->/gu, '');
  // Match the OPC content-types document, then compare complete attribute
  // values. A workbook-like ZIP entry or a macro-enabled main type alone is
  // insufficient to classify a generic ZIP as an ordinary Excel workbook.
  const types = /^(?:\ufeff)?\s*(?:<\?xml[^?]*\?>\s*)?<((?:[\w.-]+:)?Types)\b([^<>]*)>([\s\S]*)<\/\1>\s*$/u.exec(manifest);
  if (types && /["']http:\/\/schemas\.openxmlformats\.org\/package\/2006\/content-types["']/u.test(types[2])) {
    const overrides = new Map();
    for (const [, attributes] of types[3].matchAll(/<(?:[\w.-]+:)?Override\b((?:[^<>"']|"[^"]*"|'[^']*')*)\/>/gu)) {
      const values = new Map([...attributes.matchAll(/\s+([\w:.-]+)\s*=\s*(["'])(.*?)\2/gsu)]
        .map(([, key, , value]) => [key, value]));
      const part = values.get('PartName');
      if (overrides.has(part)) return { mimeType: 'application/zip', extension: 'zip' };
      overrides.set(part, values.get('ContentType'));
    }
    const candidates = officeZipTypes.filter(([part, , declared]) => entries.has(part) && overrides.get('/' + part) === declared);
    if (candidates.length === 1) return { mimeType: candidates[0][1], extension: candidates[0][3] };
  }
  return { mimeType: 'application/zip', extension: 'zip' };
}

/** Classify received attachment bytes locally, never from a suggested name.
 * No file is executed, extracted, parsed by Office or rendered as HTML here.
 * Original bytes remain intact; the model receives a local file receipt only.
 */
export function visualAttachmentFormat(bytes, mimeType) {
  // Some browser exports still label a Markdown original as x-markdown.
  // The alias uses the same UTF-8 validation and canonical receipt MIME.
  if (mimeType === 'text/x-markdown') mimeType = 'text/markdown';
  if (!Buffer.isBuffer(bytes) || bytes.length > MAX_ATTACHMENT_BYTES
    || (!bytes.length && !['text/csv', 'text/tab-separated-values', 'text/markdown'].includes(mimeType))) throw fault('attachment_too_large');
  const starts = hex => bytes.subarray(0, hex.length / 2).toString('hex') === hex;
  const generic = mimeType === 'application/octet-stream';
  const accept = (mime, extension) => {
    if (!generic && mimeType !== mime) throw fault('attachment_unsupported');
    return { mimeType: mime, extension };
  };
  if (bytes.subarray(0, 5).toString() === '%PDF-' && /%%EOF\s*$/u.test(bytes.subarray(-1024).toString('latin1'))) return accept('application/pdf', 'pdf');
  if (starts('89504e470d0a1a0a')) return accept('image/png', 'png');
  if (starts('ffd8ff') && bytes.subarray(-2).toString('hex') === 'ffd9') return accept('image/jpeg', 'jpg');
  if (['GIF87a', 'GIF89a'].includes(bytes.subarray(0, 6).toString()) && bytes.at(-1) === 0x3b) return accept('image/gif', 'gif');
  if (bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP' && bytes.readUInt32LE(4) + 8 === bytes.length) return accept('image/webp', 'webp');
  if (starts('49492a00') || starts('4d4d002a')) return accept('image/tiff', 'tiff');
  if (starts('424d') && bytes.length >= 26 && bytes.readUInt32LE(2) === bytes.length) return accept('image/bmp', 'bmp');
  // Legacy compound Office documents are delivered as data, never opened in
  // the installed Office application. Macro execution is not a download API.
  if (starts('d0cf11e0a1b11e1')) {
    const extension = { 'application/msword': 'doc', 'application/vnd.ms-excel': 'xls', 'application/vnd.ms-powerpoint': 'ppt' }[mimeType];
    if (extension) return { mimeType, extension };
  }
  if (starts('504b0304')) {
    // Validate the ZIP directory before using any metadata-bearing entry.
    // Traversal, encryption, symlinks, ZIP64 and oversized declarations stay
    // outside this reader. The download never extracts the archive itself.
    let end = -1;
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) if (bytes.readUInt32LE(i) === 0x06054b50 && i + 22 + bytes.readUInt16LE(i + 20) === bytes.length) { end = i; break; }
    if (end < 0 || bytes.readUInt16LE(end + 4) || bytes.readUInt16LE(end + 6)) throw fault('attachment_unsupported');
    const count = bytes.readUInt16LE(end + 10), size = bytes.readUInt32LE(end + 12), start = bytes.readUInt32LE(end + 16);
    if (!count || count > 5000 || bytes.readUInt16LE(end + 8) !== count || start + size !== end) throw fault('attachment_unsupported');
    const entries = new Map(); let offset = start, expanded = 0;
    for (let i = 0; i < count; i++) {
      if (offset + 46 > end || bytes.readUInt32LE(offset) !== 0x02014b50) throw fault('attachment_unsupported');
      const flags = bytes.readUInt16LE(offset + 8), method = bytes.readUInt16LE(offset + 10), packed = bytes.readUInt32LE(offset + 20), unpacked = bytes.readUInt32LE(offset + 24);
      const length = bytes.readUInt16LE(offset + 28), extra = bytes.readUInt16LE(offset + 30), comment = bytes.readUInt16LE(offset + 32), local = bytes.readUInt32LE(offset + 42), attrs = bytes.readUInt32LE(offset + 38);
      const next = offset + 46 + length + extra + comment;
      if (next > end || flags & 1 || ![0, 8].includes(method) || packed === 0xffffffff || unpacked === 0xffffffff || (expanded += unpacked) > 200 * 1024 * 1024 || local + 30 > start || bytes.readUInt32LE(local) !== 0x04034b50 || ((attrs >>> 16) & 0xf000) === 0xa000) throw fault('attachment_unsupported');
      const nameBytes = bytes.subarray(offset + 46, offset + 46 + length), name = nameBytes.toString('utf8');
      if (!length || length > 1024 || !Buffer.from(name).equals(nameBytes) || /[\x00-\x1f\\:]/u.test(name) || name.startsWith('/') || name.split('/').some(part => part === '..' || part === '.') || entries.has(name)) throw fault('attachment_unsupported');
      const localLength = bytes.readUInt16LE(local + 26), localExtra = bytes.readUInt16LE(local + 28);
      if (local + 30 + localLength + localExtra + packed > start || !bytes.subarray(local + 30, local + 30 + localLength).equals(nameBytes)) throw fault('attachment_unsupported');
      const data = local + 30 + localLength + localExtra;
      entries.set(name, { local, data, packed, unpacked, method, crc: bytes.readUInt32LE(offset + 16) });
      offset = next;
    }
    if (offset !== end) throw fault('attachment_unsupported');
    const office = officeZipTypes.find(([, mime]) => mime === mimeType);
    if (office && entries.has('[Content_Types].xml') && entries.has(office[0])) return { mimeType, extension: office[3] };
    const odf = openDocumentTypes[mimeType];
    if (odf && entries.has('mimetype') && entries.has('content.xml')) return { mimeType, extension: odf };
    const genericZip = generic || ['application/zip', 'application/x-zip-compressed'].includes(mimeType);
    if ((mimeType === epubMimeType || genericZip) && hasEpubMarker(bytes, entries)) {
      return { mimeType: epubMimeType, extension: 'epub' };
    }
    if (genericZip) return formatGenericZip(bytes, entries);
  }
  // TSV uses the same UTF-8 and size checks as existing text originals.
  // Preserve the supplied bytes, including literal tabs and line endings.
  const textExtension = { 'text/plain': 'txt', 'text/csv': 'csv', 'text/tab-separated-values': 'tsv',
    'text/markdown': 'md', 'application/rtf': 'rtf', 'text/rtf': 'rtf' };
  if (Object.hasOwn(textExtension, mimeType) && bytes.length <= 2 * 1024 * 1024) {
    const text = bytes.toString('utf8');
    if (!Buffer.from(text).equals(bytes) || /[\x00-\x08\x0b\x0c\x0e-\x1f]/u.test(text) || /^\s*(?:<!doctype\s+html|<html\b|<script\b|<\?xml)/iu.test(text)) throw fault('attachment_unsupported');
    if (mimeType.endsWith('rtf') && !text.startsWith('{\\rtf')) throw fault('attachment_unsupported');
    return { mimeType, extension: textExtension[mimeType] };
  }
  throw fault('attachment_unsupported');
}

// File-only origins never join navigation, content script or credential scope.
export function normalizeVisualAttachmentFilePolicy(value, attachmentDownloads, browserOrigins = [], browserPolicy) {
  if (value === null) return null;
  if (!attachmentDownloads || !value || typeof value !== 'object' || Array.isArray(value)
    || !Object.hasOwn(value, 'origins') || Object.keys(value).some(key => !['origins', 'preparation'].includes(key))
    || !Array.isArray(value.origins) || value.origins.length > 8
    || new Set(value.origins).size !== value.origins.length
    || value.origins.some(origin => typeof origin !== 'string' || origin.length > 261
      || !/^https:\/\/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/u.test(origin))) throw fault('invalid_input');
  const { preparation } = value;
  if (Object.hasOwn(value, 'preparation')) {
    let target;
    try { target = new URL(preparation?.origin); }
    catch { throw fault('invalid_input'); }
    if (!preparation || Object.keys(preparation).sort().join() !== 'origin,path,sourceOrigin'
      || !browserOrigins.includes(preparation.sourceOrigin) || target.origin !== preparation.origin
      || (target.protocol !== 'https:' && !browserOrigins.includes(target.origin))
      || !browserPolicy?.allowsOrigin(target.origin) || !validEmbeddedTextPath(preparation.path)) {
      throw fault('invalid_input');
    }
  }
  // The file dialog may sit over a collection. Bind its preparation to the
  // signed source origin and exact child endpoint under ordinary navigation
  // permission. Listing that endpoint as a browser origin would also let its
  // cookies enter the saved profile. The native worker checks the actual
  // child GET against this declaration for the pending click.
  return { origins: [...value.origins].sort(), ...(preparation && {
    preparation: { sourceOrigin: preparation.sourceOrigin, origin: preparation.origin, path: preparation.path },
  }) };
}

/** A redirect-only suffix never enters the content or session-cookie scope.
 * Accept a small canonical set of DNS names so live owner comparisons and
 * native rules cannot depend on request order or malformed pattern syntax. */
export function normalizeVisualAttachmentRedirectDomains(value, attachmentDownloads) {
  if (!Array.isArray(value) || value.length > 8 || (!attachmentDownloads && value.length)
      || new Set(value).size !== value.length
      || value.some(domain => typeof domain !== 'string' || domain.length > 253
        || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/u.test(domain))) throw fault('invalid_input');
  return [...value].sort();
}

// Embedded upload is restricted to a signed pathname on the exact editor
// origin. A pinned editor reference route is required independently below.
export function normalizeVisualPickerPaths(value, fileUploads, referenceRoutes) {
  if (!Array.isArray(value) || value.length > 4 || (value.length && (!fileUploads || !referenceRoutes.length))
      || value.some(item => typeof item !== 'string' || !/^\/[A-Za-z0-9_-]{1,32}(?:\/[A-Za-z0-9_-]{1,32}){0,3}$/u.test(item))
      || new Set(value).size !== value.length) throw fault('invalid_input');
  return [...value].sort();
}

export function createVisualOriginPolicy({ origins, domains = [], externalNavigation = false, allowLoopback = false }) {
  if (typeof externalNavigation !== 'boolean' || !Array.isArray(origins) || !origins.length || origins.length > 16 || !Array.isArray(domains) || domains.length > 8) throw fault('invalid_input');
  const exact = new Set(origins.map(value => {
    const url = new URL(value);
    if (url.origin !== value || url.username || url.password || (url.protocol !== 'https:' && !(allowLoopback && url.protocol === 'http:' && url.hostname === '127.0.0.1'))) throw fault('invalid_input');
    return value;
  }));
  if (domains.some(value => !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/u.test(value))) throw fault('invalid_input');
  const allowsOrigin = raw => {
    // A signed reading provider may follow ordinary web links without turning
    // every destination into a credential-delivery or saved-cookie origin.
    // Keep those scopes separate: allowsCookie below remains exact/domain-bound.
    try { const url = new URL(raw); return (externalNavigation && ['http:', 'https:'].includes(url.protocol)) || exact.has(url.origin) || (url.protocol === 'https:' && !url.port && domains.some(domain => url.hostname === domain || url.hostname.endsWith(`.${domain}`))); }
    catch { return false; }
  };
  return Object.freeze({
    fixtureOnly: allowLoopback && domains.length === 0 && [...exact].every(value => new URL(value).hostname === '127.0.0.1'),
    allowsOrigin,
    allowsCookie(domain) { const host = domain.replace(/^\./u, ''); return domains.some(root => host === root || host.endsWith(`.${root}`)) || [...exact].some(value => new URL(value).hostname === host); },
    navigate(raw, { checkResponseType = false } = {}) {
      try {
        const url = new URL(raw);
        // A normal browser can display /current and /current.json equally.
        // Its guarded renderer decides by the real response after redirects.
        // All other callers retain the original resource URL policy.
        const checkPath = !checkResponseType || !['http:', 'https:'].includes(url.protocol);
        if (!allowsOrigin(raw) || url.username || url.password
          || checkPath && sourcePath.test(decodeURIComponent(url.pathname))) throw fault('navigation_blocked');
        return url.href;
      } catch { throw fault('navigation_blocked'); }
    },
  });
}
