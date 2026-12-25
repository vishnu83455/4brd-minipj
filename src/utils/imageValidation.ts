// Pure binary checks shared by the browser and local upload API.
// These checks inspect container structure and dimensions; they are not a
// substitute for decoding the compressed image data.
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const MAX_IMAGE_SIDE = 8192;
export const MAX_IMAGE_PIXELS = 32_000_000;
export type SupportedImageMime = 'image/jpeg' | 'image/png' | 'image/webp';

export interface ImageHeader {
  mimeType: SupportedImageMime;
  width: number;
  height: number;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function validateDimensions(width: number, height: number): void {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0) {
    throw new Error('Image has invalid dimensions.');
  }
  if (width > MAX_IMAGE_SIDE || height > MAX_IMAGE_SIDE || width * height > MAX_IMAGE_PIXELS) {
    throw new Error('Image dimensions exceed 8192 pixels per side or 32 megapixels. Choose a smaller original image.');
  }
}

function ascii(bytes: Uint8Array, offset: number, length: number): string {
  return String.fromCharCode(...bytes.subarray(offset, offset + length));
}

function parsePng(bytes: Uint8Array, view: DataView): ImageHeader {
  let offset = 8, width = 0, height = 0, seenData = false, seenEnd = false;
  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset);
    const kind = ascii(bytes, offset + 4, 4);
    const payload = offset + 8;
    if (length > bytes.length - payload - 4) throw new Error('PNG contains a truncated chunk.');
    if (offset === 8) {
      if (kind !== 'IHDR' || length !== 13) throw new Error('PNG has an invalid header.');
      width = view.getUint32(payload);
      height = view.getUint32(payload + 4);
      validateDimensions(width, height);
    } else if (kind === 'IHDR') throw new Error('PNG contains multiple headers.');
    if (kind === 'acTL') throw new Error('Animated PNG is not supported; use a still image.');
    if (kind === 'IDAT' && length > 0) seenData = true;
    offset = payload + length + 4; // skip the chunk CRC
    if (kind === 'IEND') {
      if (length !== 0) throw new Error('PNG has an invalid end chunk.');
      seenEnd = true;
      break;
    }
  }
  if (!width || !height || !seenData || !seenEnd || offset !== bytes.length) {
    throw new Error('PNG is incomplete or its container is invalid.');
  }
  return { mimeType: 'image/png', width, height };
}

function parseJpeg(bytes: Uint8Array, view: DataView): ImageHeader {
  let offset = 2, width = 0, height = 0, seenScan = false;
  // Parse markers before the first scan to obtain the coded dimensions.
  while (offset < bytes.length) {
    if (bytes[offset++] !== 0xff) throw new Error('JPEG contains an invalid marker.');
    while (offset < bytes.length && bytes[offset] === 0xff) offset++;
    if (offset >= bytes.length) break;
    const marker = bytes[offset++];
    if (marker === 0xd9) break;
    if (marker === 0x00 || marker === 0xd8) throw new Error('JPEG contains an invalid header marker.');
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (offset + 2 > bytes.length) throw new Error('JPEG contains a truncated marker.');
    const length = view.getUint16(offset);
    if (length < 2 || length > bytes.length - offset) throw new Error('JPEG contains a truncated segment.');
    const isSof = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
    if (isSof) {
      if (length < 8) throw new Error('JPEG frame header is invalid.');
      height = view.getUint16(offset + 3);
      width = view.getUint16(offset + 5);
      validateDimensions(width, height);
    }
    if (marker === 0xda) { seenScan = true; break; }
    offset += length;
  }
  if (!width || !height || !seenScan || bytes[bytes.length - 2] !== 0xff || bytes[bytes.length - 1] !== 0xd9) {
    throw new Error('JPEG must include a valid frame, scan and end-of-image marker.');
  }
  return { mimeType: 'image/jpeg', width, height };
}

function parseWebp(bytes: Uint8Array, view: DataView): ImageHeader {
  if (view.getUint32(4, true) + 8 !== bytes.length) throw new Error('WebP container size is invalid.');
  let offset = 12, width = 0, height = 0, canvasWidth = 0, canvasHeight = 0;
  const uint24 = (at: number) => bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16);
  while (offset + 8 <= bytes.length) {
    const kind = ascii(bytes, offset, 4);
    const length = view.getUint32(offset + 4, true);
    const payload = offset + 8;
    const padded = length + (length % 2);
    if (padded > bytes.length - payload) throw new Error('WebP contains a truncated chunk.');
    if (kind === 'ANIM' || kind === 'ANMF') throw new Error('Animated WebP is not supported; use a still image.');
    if (kind === 'VP8X') {
      if (length !== 10 || canvasWidth) throw new Error('WebP extended header is invalid.');
      if (bytes[payload] & 0x02) throw new Error('Animated WebP is not supported; use a still image.');
      canvasWidth = uint24(payload + 4) + 1;
      canvasHeight = uint24(payload + 7) + 1;
      validateDimensions(canvasWidth, canvasHeight);
    } else if (kind === 'VP8 ') {
      if (width || length < 10 || (bytes[payload] & 1) ||
          bytes[payload + 3] !== 0x9d || bytes[payload + 4] !== 0x01 || bytes[payload + 5] !== 0x2a) {
        throw new Error('WebP lossy frame header is invalid.');
      }
      width = view.getUint16(payload + 6, true) & 0x3fff;
      height = view.getUint16(payload + 8, true) & 0x3fff;
      validateDimensions(width, height);
    } else if (kind === 'VP8L') {
      if (width || length < 5 || bytes[payload] !== 0x2f) throw new Error('WebP lossless frame header is invalid.');
      const bits = view.getUint32(payload + 1, true);
      width = (bits & 0x3fff) + 1;
      height = ((bits >>> 14) & 0x3fff) + 1;
      validateDimensions(width, height);
    }
    offset = payload + padded;
  }
  if (!width || !height || offset !== bytes.length ||
      (canvasWidth && (canvasWidth !== width || canvasHeight !== height))) {
    throw new Error('WebP image container is incomplete or dimensions are inconsistent.');
  }
  return { mimeType: 'image/webp', width, height };
}

export function inspectImageBytes(bytes: Uint8Array): ImageHeader {
  if (bytes.byteLength < 16 || bytes.byteLength > MAX_IMAGE_BYTES) {
    throw new Error('Choose a non-empty JPEG, PNG or WebP file up to 10 MiB.');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (PNG_SIGNATURE.every((value, index) => bytes[index] === value)) return parsePng(bytes, view);
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return parseJpeg(bytes, view);
  if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') return parseWebp(bytes, view);
  throw new Error('Unsupported image signature. Select a JPEG, PNG or WebP still image.');
}
