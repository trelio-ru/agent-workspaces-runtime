import { crc32, deflateSync } from 'node:zlib';

export function pngTestChunk(type, payload) {
  const body = Buffer.concat([Buffer.from(type, 'ascii'), payload]);
  const chunk = Buffer.alloc(body.length + 8);
  chunk.writeUInt32BE(payload.length);
  body.copy(chunk, 4);
  chunk.writeUInt32BE(crc32(body), 4 + body.length);
  return chunk;
}

export function syntheticPng(width, height) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // Eight bits per sample, RGB.
  header[9] = 2;
  const stride = 1 + width * 3;
  const pixels = Buffer.alloc(stride * height);
  // Each row has an explicit filter byte and two contrasting colour bands.
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const channel = x < width / 2 ? 0 : 2;
      pixels[y * stride + 1 + 3 * x + channel] = 255;
    }
  }
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), pngTestChunk('IHDR', header),
    pngTestChunk('IDAT', deflateSync(pixels)), pngTestChunk('IEND', Buffer.alloc(0))]);
}
