/**
 * Multi-format pixel packing/unpacking (1-bit, 8-bit, 32-bit RGBA)
 * and LZ4-compressed single-tile binary packet serialization.
 */

import { lz4CompressBlock, lz4DecompressBlock } from '../lz4';
import {
  canUseCompressionWorker,
  lz4CompressBatchAsync,
  lz4DecompressBatchAsync,
} from '../asyncCompression';
import {
  compressTilesLz4BatchNative,
  decompressTilesLz4BatchNative,
  isNativeRustAvailable,
} from '../nativeBackend';
import {
  BYTES_1BIT,
  BYTES_32BIT,
  INK_BLACK_U32,
  PAPER_WHITE_U32,
  TILE_PIXELS,
  TILE_SIZE,
  TRANSPARENT_U32,
  TileBuffer,
  TileFormat,
  createTileBuffer,
  getTileByteSize,
  isLittleEndian,
} from './types';

/**
 * 256-entry lookup table mapping a 1-bit byte (8 pixels)
 * into eight 32-bit pixel values for ultra-fast zero-loop unpacking.
 */
const LUT_1BIT_TO_RGBA_BLACK = new Uint32Array(256 * 8);
const LUT_1BIT_TO_RGBA_WHITE = new Uint32Array(256 * 8);

for (let b = 0; b < 256; b++) {
  const offset = b * 8;
  for (let bit = 0; bit < 8; bit++) {
    // MSB first: bit 7 is the leftmost pixel
    const isSet = (b & (1 << (7 - bit))) !== 0;
    LUT_1BIT_TO_RGBA_BLACK[offset + bit] = isSet ? INK_BLACK_U32 : TRANSPARENT_U32;
    LUT_1BIT_TO_RGBA_WHITE[offset + bit] = isSet ? PAPER_WHITE_U32 : TRANSPARENT_U32;
  }
}

/**
 * Set a single 1-bit pixel (MSB first packing).
 */
export function setPixel1Bit(data: Uint8Array, x: number, y: number, value: boolean | number): void {
  const pixelIndex = y * TILE_SIZE + x;
  const byteIndex = pixelIndex >> 3;
  const bitOffset = 7 - (pixelIndex & 7);
  if (value) {
    data[byteIndex] |= 1 << bitOffset;
  } else {
    data[byteIndex] &= ~(1 << bitOffset);
  }
}

/**
 * Get a single 1-bit pixel (MSB first packing). Returns 0 or 1.
 */
export function getPixel1Bit(data: Uint8Array, x: number, y: number): number {
  const pixelIndex = y * TILE_SIZE + x;
  const byteIndex = pixelIndex >> 3;
  const bitOffset = 7 - (pixelIndex & 7);
  return (data[byteIndex] >> bitOffset) & 1;
}

/**
 * Unpacks an 8,192-byte 1-bit tile into a 262,144-byte RGBA buffer
 * using the precomputed 32-bit LUT.
 */
export function unpack1BitToRGBA(
  src1Bit: Uint8Array,
  dstRGBA: Uint8ClampedArray | Uint8Array,
  inkColorU32: number = INK_BLACK_U32,
  paperColorU32: number = TRANSPARENT_U32
): void {
  const dst32 = new Uint32Array(dstRGBA.buffer, dstRGBA.byteOffset, TILE_PIXELS);

  if (inkColorU32 === INK_BLACK_U32 && paperColorU32 === TRANSPARENT_U32) {
    // Fast path: direct copy from black ink LUT
    let dstOffset = 0;
    for (let i = 0; i < BYTES_1BIT; i++) {
      const lutOffset = src1Bit[i] * 8;
      dst32[dstOffset] = LUT_1BIT_TO_RGBA_BLACK[lutOffset];
      dst32[dstOffset + 1] = LUT_1BIT_TO_RGBA_BLACK[lutOffset + 1];
      dst32[dstOffset + 2] = LUT_1BIT_TO_RGBA_BLACK[lutOffset + 2];
      dst32[dstOffset + 3] = LUT_1BIT_TO_RGBA_BLACK[lutOffset + 3];
      dst32[dstOffset + 4] = LUT_1BIT_TO_RGBA_BLACK[lutOffset + 4];
      dst32[dstOffset + 5] = LUT_1BIT_TO_RGBA_BLACK[lutOffset + 5];
      dst32[dstOffset + 6] = LUT_1BIT_TO_RGBA_BLACK[lutOffset + 6];
      dst32[dstOffset + 7] = LUT_1BIT_TO_RGBA_BLACK[lutOffset + 7];
      dstOffset += 8;
    }
  } else {
    // General path with custom colors
    let dstOffset = 0;
    for (let i = 0; i < BYTES_1BIT; i++) {
      const b = src1Bit[i];
      dst32[dstOffset] = (b & 0x80) ? inkColorU32 : paperColorU32;
      dst32[dstOffset + 1] = (b & 0x40) ? inkColorU32 : paperColorU32;
      dst32[dstOffset + 2] = (b & 0x20) ? inkColorU32 : paperColorU32;
      dst32[dstOffset + 3] = (b & 0x10) ? inkColorU32 : paperColorU32;
      dst32[dstOffset + 4] = (b & 0x08) ? inkColorU32 : paperColorU32;
      dst32[dstOffset + 5] = (b & 0x04) ? inkColorU32 : paperColorU32;
      dst32[dstOffset + 6] = (b & 0x02) ? inkColorU32 : paperColorU32;
      dst32[dstOffset + 7] = (b & 0x01) ? inkColorU32 : paperColorU32;
      dstOffset += 8;
    }
  }
}

/**
 * Packs a 256x256 RGBA buffer (262,144 bytes) into an 8,192-byte 1-bit tile.
 * Applies perceptual ITU-R BT.601 luminance thresholding and alpha checking.
 */
export function packRGBATo1Bit(
  srcRGBA: Uint8ClampedArray | Uint8Array,
  dst1Bit: Uint8Array,
  threshold: number = 128
): void {
  const thresh1000 = threshold * 1000;
  const src32 =
    srcRGBA.byteOffset % 4 === 0
      ? new Uint32Array(srcRGBA.buffer, srcRGBA.byteOffset, TILE_PIXELS)
      : null;
  let srcOffset = 0;

  for (let i = 0; i < BYTES_1BIT; i++) {
    if (src32 !== null) {
      const p = i << 3;
      if (
        (src32[p] |
          src32[p + 1] |
          src32[p + 2] |
          src32[p + 3] |
          src32[p + 4] |
          src32[p + 5] |
          src32[p + 6] |
          src32[p + 7]) === 0
      ) {
        dst1Bit[i] = 0;
        srcOffset += 32;
        continue;
      }
    }
    let byteVal = 0;
    for (let bit = 7; bit >= 0; bit--) {
      const a = srcRGBA[srcOffset + 3];
      if (a >= 24) {
        // Luminance: 0.299*R + 0.587*G + 0.114*B (integer scaled x1000)
        const lum1000 =
          srcRGBA[srcOffset] * 299 +
          srcRGBA[srcOffset + 1] * 587 +
          srcRGBA[srcOffset + 2] * 114;
        // Dark pixels become ink (1), light pixels transparent (0)
        if (lum1000 < thresh1000) {
          byteVal |= 1 << bit;
        }
      }
      srcOffset += 4;
    }
    dst1Bit[i] = byteVal;
  }
}

/**
 * Unpacks an 8-bit grayscale tile into RGBA.
 */
export function unpack8BitToRGBA(
  src8Bit: Uint8Array,
  dstRGBA: Uint8ClampedArray | Uint8Array
): void {
  const dst32 = new Uint32Array(dstRGBA.buffer, dstRGBA.byteOffset, TILE_PIXELS);
  for (let i = 0; i < TILE_PIXELS; i++) {
    const val = src8Bit[i];
    if (val === 0) {
      dst32[i] = TRANSPARENT_U32;
    } else {
      const a = 255;
      dst32[i] = isLittleEndian
        ? (a << 24) | (val << 16) | (val << 8) | val
        : (val << 24) | (val << 16) | (val << 8) | a;
    }
  }
}

/**
 * Packs RGBA to 8-bit grayscale using perceptual ITU-R BT.601 luminance.
 */
export function packRGBATo8Bit(
  srcRGBA: Uint8ClampedArray | Uint8Array,
  dst8Bit: Uint8Array
): void {
  let srcOffset = 0;
  for (let i = 0; i < TILE_PIXELS; i++) {
    const a = srcRGBA[srcOffset + 3];
    if (a < 10) {
      dst8Bit[i] = 0;
    } else {
      const r = srcRGBA[srcOffset];
      const g = srcRGBA[srcOffset + 1];
      const b = srcRGBA[srcOffset + 2];
      dst8Bit[i] = Math.round((r * 299 + g * 587 + b * 114) / 1000);
    }
    srcOffset += 4;
  }
}

export const TILE_CODEC_EMPTY = 0;
export const TILE_CODEC_RAW = 1;
export const TILE_CODEC_LZ4 = 2;
export const TILE_CODEC_SOLID = 3;
export const TILE_CODEC_SUBRECT_LZ4 = 4;
export const TILE_PACKET_HEADER_BYTES = 14;
export const TILE_SUBRECT_HEADER_BYTES = 6; // [rx: u8, ry: u8, rw: u16, rh: u16]
/** Sub-rect patch is only emitted when changed area is strictly less than 35% of the 256x256 tile. */
export const TILE_SUBRECT_MAX_AREA_RATIO = 0.35;

export interface TileSubRectData {
  rx: number;
  ry: number;
  rw: number;
  rh: number;
  data: Uint8Array;
}

export type DecodedTilePacket =
  | { kind: 'full'; tile: TileBuffer }
  | {
      kind: 'subrect';
      layerId: string;
      tileX: number;
      tileY: number;
      format: TileFormat;
      version: number;
      subRect: TileSubRectData;
    };

function formatToCode(format: TileFormat): number {
  return format === 'monochrome-1bit' ? 1 : format === 'grayscale-8bit' ? 2 : 4;
}

function codeToFormat(formatCode: number): TileFormat | null {
  if (formatCode === 1) return 'monochrome-1bit';
  if (formatCode === 2) return 'grayscale-8bit';
  if (formatCode === 4) return 'color-32bit';
  return null;
}

/**
 * Checks whether an entire tile consists of a single uniform pixel value.
 * Returns the compact solid payload (1 byte for 1-bit/8-bit, 4 bytes RGBA for 32-bit)
 * or null if any pixel differs. Exits on the first mismatch in nanoseconds for painted tiles.
 */
export function detectSolidTilePayload(format: TileFormat, rawBytes: Uint8Array): Uint8Array | null {
  const expectedLen = getTileByteSize(format);
  if (rawBytes.byteLength !== expectedLen) return null;

  if (format === 'monochrome-1bit') {
    const first = rawBytes[0];
    if (first !== 0x00 && first !== 0xff) return null;
    const expectedWord = first === 0xff ? 0xffffffff : 0x00000000;
    if ((rawBytes.byteOffset & 3) === 0) {
      const u32 = new Uint32Array(rawBytes.buffer, rawBytes.byteOffset, expectedLen >>> 2);
      for (let i = 0; i < u32.length; i++) {
        if (u32[i] !== expectedWord) return null;
      }
    } else {
      for (let i = 1; i < expectedLen; i++) {
        if (rawBytes[i] !== first) return null;
      }
    }
    return new Uint8Array([first]);
  }

  if (format === 'grayscale-8bit') {
    const first = rawBytes[0];
    const expectedWord = ((first << 24) | (first << 16) | (first << 8) | first) >>> 0;
    if ((rawBytes.byteOffset & 3) === 0) {
      const u32 = new Uint32Array(rawBytes.buffer, rawBytes.byteOffset, expectedLen >>> 2);
      for (let i = 0; i < u32.length; i++) {
        if (u32[i] !== expectedWord) return null;
      }
    } else {
      for (let i = 1; i < expectedLen; i++) {
        if (rawBytes[i] !== first) return null;
      }
    }
    return new Uint8Array([first]);
  }

  // color-32bit
  const r = rawBytes[0];
  const g = rawBytes[1];
  const b = rawBytes[2];
  const a = rawBytes[3];
  if ((rawBytes.byteOffset & 3) === 0) {
    const u32 = new Uint32Array(rawBytes.buffer, rawBytes.byteOffset, TILE_PIXELS);
    const firstPx = u32[0];
    for (let i = 1; i < TILE_PIXELS; i++) {
      if (u32[i] !== firstPx) return null;
    }
  } else {
    for (let i = 4; i < expectedLen; i += 4) {
      if (
        rawBytes[i] !== r ||
        rawBytes[i + 1] !== g ||
        rawBytes[i + 2] !== b ||
        rawBytes[i + 3] !== a
      ) {
        return null;
      }
    }
  }
  return new Uint8Array([r, g, b, a]);
}

/**
 * Expands a validated TILE_CODEC_SOLID payload into a full tile buffer.
 * Returns null on malformed payload length or invalid 1-bit solid byte.
 */
export function expandSolidTilePayload(
  format: TileFormat,
  payload: Uint8Array
): { data: Uint8Array; solidColorU32?: number } | null {
  if (format === 'monochrome-1bit') {
    if (payload.byteLength !== 1) return null;
    const v = payload[0];
    if (v !== 0x00 && v !== 0xff) return null;
    const data = new Uint8Array(BYTES_1BIT);
    if (v !== 0) data.fill(v);
    return { data };
  }

  if (format === 'grayscale-8bit') {
    if (payload.byteLength !== 1) return null;
    const data = new Uint8Array(TILE_PIXELS);
    if (payload[0] !== 0) data.fill(payload[0]);
    return { data };
  }

  if (payload.byteLength !== 4) return null;
  const data = new Uint8Array(BYTES_32BIT);
  const pView = new DataView(payload.buffer, payload.byteOffset, 4);
  const pixelU32 = pView.getUint32(0, isLittleEndian);
  if (pixelU32 !== 0) {
    new Uint32Array(data.buffer, data.byteOffset, TILE_PIXELS).fill(pixelU32);
  }
  return { data, solidColorU32: pixelU32 };
}

function getExpectedSubRectByteLength(
  format: TileFormat,
  rx: number,
  ry: number,
  rw: number,
  rh: number
): number | null {
  if (
    !Number.isInteger(rx) ||
    !Number.isInteger(ry) ||
    !Number.isInteger(rw) ||
    !Number.isInteger(rh) ||
    rx < 0 ||
    ry < 0 ||
    rw < 1 ||
    rh < 1 ||
    rx + rw > TILE_SIZE ||
    ry + rh > TILE_SIZE
  ) {
    return null;
  }
  if (format === 'monochrome-1bit') {
    if ((rx & 7) !== 0 || (rw & 7) !== 0) return null;
    return (rw >>> 3) * rh;
  }
  if (format === 'grayscale-8bit') {
    return rw * rh;
  }
  return rw * rh * 4;
}

/**
 * Computes the tight bounding sub-rectangle of modified pixels between `beforeData` and `afterData`.
 * Returns null if buffers are identical or invalid. For 1-bit tiles, horizontal bounds are 8-pixel byte-aligned.
 */
export function computeTileDiffSubRect(
  beforeData: Uint8Array,
  afterData: Uint8Array,
  format: TileFormat
): { rx: number; ry: number; rw: number; rh: number } | null {
  const expectedLen = getTileByteSize(format);
  if (beforeData.byteLength !== expectedLen || afterData.byteLength !== expectedLen) {
    return null;
  }

  if (format === 'color-32bit') {
    const aligned = (beforeData.byteOffset & 3) === 0 && (afterData.byteOffset & 3) === 0;
    let minX = TILE_SIZE;
    let minY = TILE_SIZE;
    let maxX = -1;
    let maxY = -1;
    if (aligned) {
      const b32 = new Uint32Array(beforeData.buffer, beforeData.byteOffset, TILE_PIXELS);
      const a32 = new Uint32Array(afterData.buffer, afterData.byteOffset, TILE_PIXELS);
      for (let y = 0; y < TILE_SIZE; y++) {
        const rowOff = y * TILE_SIZE;
        let rowMinX = TILE_SIZE;
        let rowMaxX = -1;
        for (let x = 0; x < TILE_SIZE; x++) {
          if (b32[rowOff + x] !== a32[rowOff + x]) {
            if (x < rowMinX) rowMinX = x;
            rowMaxX = x;
          }
        }
        if (rowMaxX >= 0) {
          if (y < minY) minY = y;
          maxY = y;
          if (rowMinX < minX) minX = rowMinX;
          if (rowMaxX > maxX) maxX = rowMaxX;
        }
      }
    } else {
      for (let y = 0; y < TILE_SIZE; y++) {
        const rowByteOff = y * TILE_SIZE * 4;
        for (let x = 0; x < TILE_SIZE; x++) {
          const off = rowByteOff + (x << 2);
          if (
            beforeData[off] !== afterData[off] ||
            beforeData[off + 1] !== afterData[off + 1] ||
            beforeData[off + 2] !== afterData[off + 2] ||
            beforeData[off + 3] !== afterData[off + 3]
          ) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }
    }
    if (maxX < 0 || maxY < 0) return null;
    return { rx: minX, ry: minY, rw: maxX - minX + 1, rh: maxY - minY + 1 };
  }

  if (format === 'grayscale-8bit') {
    let minX = TILE_SIZE;
    let minY = TILE_SIZE;
    let maxX = -1;
    let maxY = -1;
    for (let y = 0; y < TILE_SIZE; y++) {
      const rowOff = y * TILE_SIZE;
      let rowMinX = TILE_SIZE;
      let rowMaxX = -1;
      for (let x = 0; x < TILE_SIZE; x++) {
        if (beforeData[rowOff + x] !== afterData[rowOff + x]) {
          if (x < rowMinX) rowMinX = x;
          rowMaxX = x;
        }
      }
      if (rowMaxX >= 0) {
        if (y < minY) minY = y;
        maxY = y;
        if (rowMinX < minX) minX = rowMinX;
        if (rowMaxX > maxX) maxX = rowMaxX;
      }
    }
    if (maxX < 0 || maxY < 0) return null;
    return { rx: minX, ry: minY, rw: maxX - minX + 1, rh: maxY - minY + 1 };
  }

  // monochrome-1bit (32 bytes per row, 8 pixels per byte)
  const ROW_BYTES = TILE_SIZE >>> 3;
  let minBx = ROW_BYTES;
  let minY = TILE_SIZE;
  let maxBx = -1;
  let maxY = -1;
  for (let y = 0; y < TILE_SIZE; y++) {
    const rowOff = y * ROW_BYTES;
    for (let bx = 0; bx < ROW_BYTES; bx++) {
      if (beforeData[rowOff + bx] !== afterData[rowOff + bx]) {
        if (bx < minBx) minBx = bx;
        if (bx > maxBx) maxBx = bx;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxBx < 0 || maxY < 0) return null;
  return {
    rx: minBx << 3,
    ry: minY,
    rw: (maxBx - minBx + 1) << 3,
    rh: maxY - minY + 1,
  };
}

function extractSubRectBytes(
  tileData: Uint8Array,
  format: TileFormat,
  rx: number,
  ry: number,
  rw: number,
  rh: number
): Uint8Array {
  if (format === 'color-32bit') {
    const rowBytes = rw * 4;
    const out = new Uint8Array(rowBytes * rh);
    const tileRowStride = TILE_SIZE * 4;
    const srcColOff = rx * 4;
    for (let row = 0; row < rh; row++) {
      const srcStart = (ry + row) * tileRowStride + srcColOff;
      out.set(tileData.subarray(srcStart, srcStart + rowBytes), row * rowBytes);
    }
    return out;
  }
  if (format === 'grayscale-8bit') {
    const out = new Uint8Array(rw * rh);
    for (let row = 0; row < rh; row++) {
      const srcStart = (ry + row) * TILE_SIZE + rx;
      out.set(tileData.subarray(srcStart, srcStart + rw), row * rw);
    }
    return out;
  }
  // monochrome-1bit (byte-aligned rx & rw)
  const rowBytes = rw >>> 3;
  const tileRowStride = TILE_SIZE >>> 3;
  const srcColOff = rx >>> 3;
  const out = new Uint8Array(rowBytes * rh);
  for (let row = 0; row < rh; row++) {
    const srcStart = (ry + row) * tileRowStride + srcColOff;
    out.set(tileData.subarray(srcStart, srcStart + rowBytes), row * rowBytes);
  }
  return out;
}

/**
 * Applies a validated `TileSubRectData` patch in place onto an existing full tile buffer.
 * Returns true if applied cleanly, or false on bounds/alignment/size mismatch.
 */
export function applyTileSubRectPatch(
  targetData: Uint8Array,
  format: TileFormat,
  subRect: TileSubRectData
): boolean {
  const expectedTileLen = getTileByteSize(format);
  if (targetData.byteLength !== expectedTileLen) return false;
  const expectedSubLen = getExpectedSubRectByteLength(
    format,
    subRect.rx,
    subRect.ry,
    subRect.rw,
    subRect.rh
  );
  if (expectedSubLen === null || subRect.data.byteLength !== expectedSubLen) {
    return false;
  }

  if (format === 'color-32bit') {
    const rowBytes = subRect.rw * 4;
    const tileRowStride = TILE_SIZE * 4;
    const dstColOff = subRect.rx * 4;
    for (let row = 0; row < subRect.rh; row++) {
      const srcStart = row * rowBytes;
      const dstStart = (subRect.ry + row) * tileRowStride + dstColOff;
      targetData.set(subRect.data.subarray(srcStart, srcStart + rowBytes), dstStart);
    }
    return true;
  }

  if (format === 'grayscale-8bit') {
    for (let row = 0; row < subRect.rh; row++) {
      const srcStart = row * subRect.rw;
      const dstStart = (subRect.ry + row) * TILE_SIZE + subRect.rx;
      targetData.set(subRect.data.subarray(srcStart, srcStart + subRect.rw), dstStart);
    }
    return true;
  }

  // monochrome-1bit
  const rowBytes = subRect.rw >>> 3;
  const tileRowStride = TILE_SIZE >>> 3;
  const dstColOff = subRect.rx >>> 3;
  for (let row = 0; row < subRect.rh; row++) {
    const srcStart = row * rowBytes;
    const dstStart = (subRect.ry + row) * tileRowStride + dstColOff;
    targetData.set(subRect.data.subarray(srcStart, srcStart + rowBytes), dstStart);
  }
  return true;
}

/**
 * Serializes a single tile into a compact binary packet:
 * [tileX: i32][tileY: i32][formatCode: u8][version: u32][codec: u8][payload...]
 * - Empty/deleted tiles (tile.data === null) -> 14-byte tombstone (codec = 0).
 * - Uniform solid tiles -> 15-byte (1-bit/8-bit) or 18-byte (32-bit) packet (codec = 3).
 * - Non-uniform tiles -> LZ4 block (codec = 2) or raw fallback (codec = 1).
 */
export function serializeTileBuffer(tile: TileBuffer): Uint8Array {
  const formatCode = formatToCode(tile.format);

  if (tile.data === null) {
    const packet = new Uint8Array(TILE_PACKET_HEADER_BYTES);
    const view = new DataView(packet.buffer, packet.byteOffset, packet.byteLength);
    view.setInt32(0, tile.tileX, true);
    view.setInt32(4, tile.tileY, true);
    view.setUint8(8, formatCode);
    view.setUint32(9, tile.version, true);
    view.setUint8(13, TILE_CODEC_EMPTY);
    return packet;
  }

  const expectedLen = getTileByteSize(tile.format);
  const rawBytes =
    tile.data.byteLength === expectedLen ? tile.data : new Uint8Array(expectedLen);

  // Fast path: uniform solid tile (18 bytes total for RGBA, 15 bytes for 8-bit/1-bit)
  const solidPayload = detectSolidTilePayload(tile.format, rawBytes);
  if (solidPayload !== null) {
    const packet = new Uint8Array(TILE_PACKET_HEADER_BYTES + solidPayload.byteLength);
    const view = new DataView(packet.buffer, packet.byteOffset, packet.byteLength);
    view.setInt32(0, tile.tileX, true);
    view.setInt32(4, tile.tileY, true);
    view.setUint8(8, formatCode);
    view.setUint32(9, tile.version, true);
    view.setUint8(13, TILE_CODEC_SOLID);
    packet.set(solidPayload, TILE_PACKET_HEADER_BYTES);
    return packet;
  }

  const compressed = lz4CompressBlock(rawBytes);

  // Use LZ4 whenever it does not exceed raw size; otherwise raw fallback prevents expansion on noise
  const useLz4 = compressed.byteLength <= rawBytes.byteLength;
  const payload = useLz4 ? compressed : rawBytes;
  const codec = useLz4 ? TILE_CODEC_LZ4 : TILE_CODEC_RAW;

  const packet = new Uint8Array(TILE_PACKET_HEADER_BYTES + payload.byteLength);
  const view = new DataView(packet.buffer, packet.byteOffset, packet.byteLength);
  view.setInt32(0, tile.tileX, true);
  view.setInt32(4, tile.tileY, true);
  view.setUint8(8, formatCode);
  view.setUint32(9, tile.version, true);
  view.setUint8(13, codec);
  packet.set(payload, TILE_PACKET_HEADER_BYTES);

  return packet;
}

/**
 * Attempts to serialize a small localized edit onto an already-known base tile as a
 * `TILE_CODEC_SUBRECT_LZ4` packet `[rx: u8, ry: u8, rw: u16, rh: u16, lz4SubRectBytes...]`.
 * Returns `null` if the tile is solid, unchanged, the dirty sub-rect exceeds
 * `TILE_SUBRECT_MAX_AREA_RATIO` (35% of tile area), or the sub-rect packet is not
 * strictly smaller than a full-tile packet.
 */
export function serializeTileSubRectPatch(
  tile: TileBuffer,
  beforeData: Uint8Array,
  maxAreaRatio: number = TILE_SUBRECT_MAX_AREA_RATIO
): Uint8Array | null {
  if (!tile.data) return null;
  const expectedLen = getTileByteSize(tile.format);
  if (tile.data.byteLength !== expectedLen || beforeData.byteLength !== expectedLen) {
    return null;
  }

  // Solid tiles are 15-18 bytes full-tile — always strictly better & self-contained
  if (detectSolidTilePayload(tile.format, tile.data) !== null) {
    return null;
  }

  const rect = computeTileDiffSubRect(beforeData, tile.data, tile.format);
  if (!rect) return null;

  const area = rect.rw * rect.rh;
  if (area >= TILE_PIXELS * maxAreaRatio) {
    return null;
  }

  const subRaw = extractSubRectBytes(tile.data, tile.format, rect.rx, rect.ry, rect.rw, rect.rh);
  const subCompressed = lz4CompressBlock(subRaw);
  const subPacketLen = TILE_PACKET_HEADER_BYTES + TILE_SUBRECT_HEADER_BYTES + subCompressed.byteLength;

  // Only emit sub-rect patch when it actually beats full-tile LZ4 serialization
  const fullLz4 = lz4CompressBlock(tile.data);
  const fullPacketLen = TILE_PACKET_HEADER_BYTES + Math.min(fullLz4.byteLength, tile.data.byteLength);
  if (subPacketLen >= fullPacketLen) {
    return null;
  }

  const packet = new Uint8Array(subPacketLen);
  const view = new DataView(packet.buffer, packet.byteOffset, packet.byteLength);
  view.setInt32(0, tile.tileX, true);
  view.setInt32(4, tile.tileY, true);
  view.setUint8(8, formatToCode(tile.format));
  view.setUint32(9, tile.version, true);
  view.setUint8(13, TILE_CODEC_SUBRECT_LZ4);

  view.setUint8(TILE_PACKET_HEADER_BYTES, rect.rx);
  view.setUint8(TILE_PACKET_HEADER_BYTES + 1, rect.ry);
  view.setUint16(TILE_PACKET_HEADER_BYTES + 2, rect.rw, true);
  view.setUint16(TILE_PACKET_HEADER_BYTES + 4, rect.rh, true);
  packet.set(subCompressed, TILE_PACKET_HEADER_BYTES + TILE_SUBRECT_HEADER_BYTES);
  return packet;
}

/**
 * Strictly validates and deserializes any tile packet (`EMPTY`, `RAW`, `LZ4`, `SOLID`, `SUBRECT_LZ4`).
 * Returns null on malformed headers, unsupported codecs, out-of-bounds sub-rects, or corrupt LZ4 streams.
 */
export function deserializeTilePacketStrict(
  layerId: string,
  packet: Uint8Array
): DecodedTilePacket | null {
  if (!packet || packet.byteLength < TILE_PACKET_HEADER_BYTES) {
    return null;
  }
  const view = new DataView(packet.buffer, packet.byteOffset, packet.byteLength);
  const tileX = view.getInt32(0, true);
  const tileY = view.getInt32(4, true);
  const formatCode = view.getUint8(8);
  const version = view.getUint32(9, true);
  const codec = view.getUint8(13);

  const format = codeToFormat(formatCode);
  if (!format) return null;

  const expectedLen = getTileByteSize(format);
  const payload = packet.subarray(TILE_PACKET_HEADER_BYTES);
  const now = typeof performance !== 'undefined' ? performance.now() : Date.now();

  if (codec === TILE_CODEC_SUBRECT_LZ4) {
    if (payload.byteLength < TILE_SUBRECT_HEADER_BYTES + 1) return null;
    const pView = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
    const rx = pView.getUint8(0);
    const ry = pView.getUint8(1);
    const rw = pView.getUint16(2, true);
    const rh = pView.getUint16(4, true);
    const expectedSubLen = getExpectedSubRectByteLength(format, rx, ry, rw, rh);
    if (expectedSubLen === null || expectedSubLen > BYTES_32BIT) return null;

    const lz4Bytes = payload.subarray(TILE_SUBRECT_HEADER_BYTES);
    const subData = lz4DecompressBlock(lz4Bytes, expectedSubLen, BYTES_32BIT);
    if (!subData) return null;

    return {
      kind: 'subrect',
      layerId,
      tileX,
      tileY,
      format,
      version,
      subRect: { rx, ry, rw, rh, data: subData },
    };
  }

  let data: Uint8Array | null;
  let solidColorU32: number | undefined;

  if (codec === TILE_CODEC_EMPTY) {
    if (payload.byteLength !== 0) return null;
    data = null;
  } else if (codec === TILE_CODEC_SOLID) {
    const expanded = expandSolidTilePayload(format, payload);
    if (!expanded) return null;
    data = expanded.data;
    solidColorU32 = expanded.solidColorU32;
  } else if (codec === TILE_CODEC_LZ4) {
    data = lz4DecompressBlock(payload, expectedLen, BYTES_32BIT);
    if (!data) return null;
  } else if (codec === TILE_CODEC_RAW) {
    if (payload.byteLength !== expectedLen) return null;
    data = new Uint8Array(expectedLen);
    data.set(payload);
  } else {
    return null;
  }

  return {
    kind: 'full',
    tile: {
      layerId,
      tileX,
      tileY,
      format,
      data,
      dirty: true,
      version,
      isPagedToDisk: false,
      lastAccessTimestamp: now,
      lod: 0,
      ...(solidColorU32 !== undefined ? { solidColorU32 } : {}),
    },
  };
}

/**
 * Strictly validates and deserializes a tile packet into a full `TileBuffer`.
 * If `packet` uses `TILE_CODEC_SUBRECT_LZ4`, `baseTileData` must be provided so the
 * sub-rectangle can be composed onto a clone of the base tile; otherwise returns `null`.
 */
export function deserializeTileBufferStrict(
  layerId: string,
  packet: Uint8Array,
  baseTileData?: Uint8Array | null
): TileBuffer | null {
  const decoded = deserializeTilePacketStrict(layerId, packet);
  if (!decoded) return null;
  if (decoded.kind === 'full') return decoded.tile;

  if (!baseTileData) return null;
  const expectedLen = getTileByteSize(decoded.format);
  if (baseTileData.byteLength !== expectedLen) return null;
  const merged = new Uint8Array(expectedLen);
  merged.set(baseTileData);
  if (!applyTileSubRectPatch(merged, decoded.format, decoded.subRect)) {
    return null;
  }
  return {
    layerId,
    tileX: decoded.tileX,
    tileY: decoded.tileY,
    format: decoded.format,
    data: merged,
    dirty: true,
    version: decoded.version,
    isPagedToDisk: false,
    lastAccessTimestamp: typeof performance !== 'undefined' ? performance.now() : Date.now(),
    lod: 0,
  };
}

/**
 * Composes a `TILE_CODEC_SUBRECT_LZ4` packet onto an existing self-contained base tile packet
 * (`RAW`, `LZ4`, or `SOLID`) and re-serializes it into a self-contained full tile packet.
 * Used by WebRTC Host Hub to ensure op_log and snapshots never serve orphaned sub-rect patches.
 */
export function composeSubRectOntoTilePacket(
  layerId: string,
  basePacket: Uint8Array,
  subRectPacket: Uint8Array
): Uint8Array | null {
  const baseDecoded = deserializeTilePacketStrict(layerId, basePacket);
  if (!baseDecoded || baseDecoded.kind !== 'full' || !baseDecoded.tile.data) {
    return null;
  }
  const subDecoded = deserializeTilePacketStrict(layerId, subRectPacket);
  if (
    !subDecoded ||
    subDecoded.kind !== 'subrect' ||
    subDecoded.tileX !== baseDecoded.tile.tileX ||
    subDecoded.tileY !== baseDecoded.tile.tileY ||
    subDecoded.format !== baseDecoded.tile.format
  ) {
    return null;
  }
  const merged = new Uint8Array(baseDecoded.tile.data.byteLength);
  merged.set(baseDecoded.tile.data);
  if (!applyTileSubRectPatch(merged, subDecoded.format, subDecoded.subRect)) {
    return null;
  }
  return serializeTileBuffer({
    ...baseDecoded.tile,
    data: merged,
    version: subDecoded.version,
    solidColorU32: undefined,
  });
}

export function deserializeTileBuffer(layerId: string, packet: Uint8Array): TileBuffer {
  return (
    deserializeTileBufferStrict(layerId, packet) ??
    createTileBuffer(layerId, 0, 0, 'color-32bit', 0)
  );
}

const NATIVE_BATCH_CHUNK_LIMIT = 512;

/**
 * Parallel batch tile serialization:
 * - Uniform solid & empty tiles are encoded synchronously in O(1) without IPC/worker overhead.
 * - Non-uniform tiles offload to Rust Rayon + LZ4 (Tauri) or Compression Web Worker (Browser)
 *   with exact byte-for-byte parity with synchronous `serializeTileBuffer`.
 */
export async function serializeTileBatchAsync(tiles: TileBuffer[]): Promise<Uint8Array[]> {
  if (tiles.length === 0) return [];

  const useNative = isNativeRustAvailable();
  const useWorker = !useNative && canUseCompressionWorker();
  if (tiles.length < 2 || (!useNative && !useWorker)) {
    return tiles.map(serializeTileBuffer);
  }

  const out: Array<Uint8Array | null> = new Array(tiles.length).fill(null);
  const rawPayloads: Uint8Array[] = [];
  const rawIndices: number[] = [];

  for (let i = 0; i < tiles.length; i++) {
    const tile = tiles[i];
    const formatCode = formatToCode(tile.format);
    if (tile.data === null) {
      const packet = new Uint8Array(TILE_PACKET_HEADER_BYTES);
      const view = new DataView(packet.buffer);
      view.setInt32(0, tile.tileX, true);
      view.setInt32(4, tile.tileY, true);
      view.setUint8(8, formatCode);
      view.setUint32(9, tile.version, true);
      view.setUint8(13, TILE_CODEC_EMPTY);
      out[i] = packet;
      continue;
    }

    const expectedLen = getTileByteSize(tile.format);
    const rawBytes =
      tile.data.byteLength === expectedLen ? tile.data : new Uint8Array(expectedLen);

    const solidPayload = detectSolidTilePayload(tile.format, rawBytes);
    if (solidPayload !== null) {
      const packet = new Uint8Array(TILE_PACKET_HEADER_BYTES + solidPayload.byteLength);
      const view = new DataView(packet.buffer);
      view.setInt32(0, tile.tileX, true);
      view.setInt32(4, tile.tileY, true);
      view.setUint8(8, formatCode);
      view.setUint32(9, tile.version, true);
      view.setUint8(13, TILE_CODEC_SOLID);
      packet.set(solidPayload, TILE_PACKET_HEADER_BYTES);
      out[i] = packet;
      continue;
    }

    rawIndices.push(i);
    rawPayloads.push(rawBytes);
  }

  if (rawPayloads.length > 0) {
    let compressed: Array<{ codec: number; data: Uint8Array }> = [];
    try {
      if (useNative) {
        if (rawPayloads.length <= NATIVE_BATCH_CHUNK_LIMIT) {
          compressed = await compressTilesLz4BatchNative(rawPayloads);
        } else {
          compressed = [];
          for (let start = 0; start < rawPayloads.length; start += NATIVE_BATCH_CHUNK_LIMIT) {
            const slice = rawPayloads.slice(start, start + NATIVE_BATCH_CHUNK_LIMIT);
            const part = await compressTilesLz4BatchNative(slice);
            for (let j = 0; j < part.length; j++) compressed.push(part[j]);
          }
        }
      } else {
        compressed = await lz4CompressBatchAsync(rawPayloads);
      }
    } catch {
      return tiles.map(serializeTileBuffer);
    }

    if (compressed.length !== rawPayloads.length) {
      return tiles.map(serializeTileBuffer);
    }

    for (let k = 0; k < rawIndices.length; k++) {
      const i = rawIndices[k];
      const tile = tiles[i];
      const entry = compressed[k];
      const packet = new Uint8Array(TILE_PACKET_HEADER_BYTES + entry.data.byteLength);
      const view = new DataView(packet.buffer);
      view.setInt32(0, tile.tileX, true);
      view.setInt32(4, tile.tileY, true);
      view.setUint8(8, formatToCode(tile.format));
      view.setUint32(9, tile.version, true);
      view.setUint8(13, entry.codec);
      packet.set(entry.data, TILE_PACKET_HEADER_BYTES);
      out[i] = packet;
    }
  }

  return out as Uint8Array[];
}

/**
 * Parallel batch tile deserialization across mixed layerIds:
 * - Handles `EMPTY` and `SOLID` tiles synchronously without IPC/worker overhead.
 * - Offloads `RAW` / `LZ4` full tiles to Rust Rayon (Tauri) or Compression Worker (Web).
 * - Also preserves `SUBRECT_LZ4` packets cleanly via `deserializeMixedTilePacketBatchAsync`.
 */
export async function deserializeMixedTilePacketBatchAsync(
  entries: ReadonlyArray<{ layerId: string; packet: Uint8Array }>
): Promise<Array<DecodedTilePacket | null>> {
  if (entries.length === 0) return [];

  const useNative = isNativeRustAvailable();
  const useWorker = !useNative && canUseCompressionWorker();
  if (entries.length < 2 || (!useNative && !useWorker)) {
    return entries.map((e) => deserializeTilePacketStrict(e.layerId, e.packet));
  }

  const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const results: Array<DecodedTilePacket | null> = new Array(entries.length).fill(null);
  const batchMeta: Array<{
    idx: number;
    layerId: string;
    tileX: number;
    tileY: number;
    format: TileFormat;
    version: number;
  }> = [];
  const batchItems: Array<{ codec: number; expectedLen: number; data: Uint8Array }> = [];

  for (let i = 0; i < entries.length; i++) {
    const { layerId, packet } = entries[i];
    if (!packet || packet.byteLength < TILE_PACKET_HEADER_BYTES) continue;
    const view = new DataView(packet.buffer, packet.byteOffset, packet.byteLength);
    const tileX = view.getInt32(0, true);
    const tileY = view.getInt32(4, true);
    const formatCode = view.getUint8(8);
    const version = view.getUint32(9, true);
    const codec = view.getUint8(13);

    const format = codeToFormat(formatCode);
    if (!format) continue;

    const expectedLen = getTileByteSize(format);
    const payload = packet.subarray(TILE_PACKET_HEADER_BYTES);
    if (codec === TILE_CODEC_EMPTY) {
      if (payload.byteLength === 0) {
        results[i] = {
          kind: 'full',
          tile: {
            layerId,
            tileX,
            tileY,
            format,
            data: null,
            dirty: true,
            version,
            isPagedToDisk: false,
            lastAccessTimestamp: now,
            lod: 0,
          },
        };
      }
      continue;
    }

    if (codec === TILE_CODEC_SOLID) {
      const expanded = expandSolidTilePayload(format, payload);
      if (expanded) {
        results[i] = {
          kind: 'full',
          tile: {
            layerId,
            tileX,
            tileY,
            format,
            data: expanded.data,
            dirty: true,
            version,
            isPagedToDisk: false,
            lastAccessTimestamp: now,
            lod: 0,
            ...(expanded.solidColorU32 !== undefined
              ? { solidColorU32: expanded.solidColorU32 }
              : {}),
          },
        };
      }
      continue;
    }

    if (codec === TILE_CODEC_SUBRECT_LZ4) {
      results[i] = deserializeTilePacketStrict(layerId, packet);
      continue;
    }

    if (codec === TILE_CODEC_RAW) {
      if (payload.byteLength !== expectedLen) continue;
      batchMeta.push({ idx: i, layerId, tileX, tileY, format, version });
      batchItems.push({ codec, expectedLen, data: payload });
    } else if (codec === TILE_CODEC_LZ4) {
      if (payload.byteLength === 0) continue;
      batchMeta.push({ idx: i, layerId, tileX, tileY, format, version });
      batchItems.push({ codec, expectedLen, data: payload });
    }
  }

  if (batchItems.length > 0) {
    let decoded: Array<Uint8Array | null> | null = null;
    try {
      if (useNative) {
        if (batchItems.length <= NATIVE_BATCH_CHUNK_LIMIT) {
          decoded = await decompressTilesLz4BatchNative(batchItems);
        } else {
          const allDecoded: Array<Uint8Array | null> = [];
          for (let start = 0; start < batchItems.length; start += NATIVE_BATCH_CHUNK_LIMIT) {
            const slice = batchItems.slice(start, start + NATIVE_BATCH_CHUNK_LIMIT);
            const part = await decompressTilesLz4BatchNative(slice);
            for (let j = 0; j < part.length; j++) allDecoded.push(part[j]);
          }
          decoded = allDecoded;
        }
      } else {
        decoded = await lz4DecompressBatchAsync(batchItems, { maxOutputBytes: BYTES_32BIT });
      }
    } catch {
      decoded = null;
    }

    if (!decoded || decoded.length !== batchMeta.length) {
      // Per-packet strict fallback ensures a single corrupt tile never drops valid siblings
      for (let k = 0; k < batchMeta.length; k++) {
        const m = batchMeta[k];
        const orig = entries[m.idx];
        results[m.idx] = deserializeTilePacketStrict(orig.layerId, orig.packet);
      }
      return results;
    }

    for (let k = 0; k < batchMeta.length; k++) {
      const data = decoded[k];
      if (!data) continue;
      const m = batchMeta[k];
      results[m.idx] = {
        kind: 'full',
        tile: {
          layerId: m.layerId,
          tileX: m.tileX,
          tileY: m.tileY,
          format: m.format,
          data,
          dirty: true,
          version: m.version,
          isPagedToDisk: false,
          lastAccessTimestamp: now,
          lod: 0,
        },
      };
    }
  }

  return results;
}

export async function deserializeMixedTileBatchAsync(
  entries: ReadonlyArray<{ layerId: string; packet: Uint8Array }>
): Promise<Array<TileBuffer | null>> {
  const decoded = await deserializeMixedTilePacketBatchAsync(entries);
  return decoded.map((d) => (d && d.kind === 'full' ? d.tile : null));
}

/**
 * Parallel batch tile deserialization via Rust Rayon + LZ4 (Tauri) or Compression Worker (Web).
 */
export async function deserializeTileBatchAsync(
  layerId: string,
  packets: Uint8Array[]
): Promise<Array<TileBuffer | null>> {
  if (packets.length === 0) return [];
  return deserializeMixedTileBatchAsync(packets.map((packet) => ({ layerId, packet })));
}
