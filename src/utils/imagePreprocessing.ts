import type { ImagePreprocessingSummary } from '../types';

export const PREPROCESS_MAX_SIDE = 320;
const MIN_SIDE = 96;
const MAX_ASPECT_MISMATCH_PERCENT = 1;
const RANGE_SIGMA = 12;
const BLEND = 0.25;

type Rect = ImagePreprocessingSummary['referenceContent'];
type Raster = { rgba: Uint8ClampedArray; width: number; height: number };
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** Mild luminance-only smoothing; keep strong edges and chromatic differences.
 * Identical, fixed parameters are used for both images. No histogram matching,
 * independent auto-contrast, thresholding, or sharpening is applied.
 */
export function reduceLuminanceNoise(rgba: Uint8ClampedArray, width: number, height: number): Uint8ClampedArray {
  if (rgba.length !== width * height * 4) throw new Error('Invalid preprocessing raster.');
  const luma = new Float32Array(width * height);
  for (let p = 0; p < luma.length; p++) {
    const i = p * 4;
    luma[p] = 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
  }
  const output = new Uint8ClampedArray(rgba);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const p = y * width + x;
      const center = luma[p];
      let weighted = center * 4;
      let weights = 4;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const neighbor = luma[p + dy * width + dx];
          const distance = Math.abs(neighbor - center);
          if (distance > RANGE_SIGMA * 2) continue;
          const weight = (dx === 0 || dy === 0 ? 2 : 1) * Math.exp(-(distance * distance) / (2 * RANGE_SIGMA * RANGE_SIGMA));
          weighted += neighbor * weight;
          weights += weight;
        }
      }
      const correction = (weighted / weights - center) * BLEND;
      const i = p * 4;
      for (let channel = 0; channel < 3; channel++) output[i + channel] = clamp(rgba[i + channel] + correction, 0, 255);
    }
  }
  return output;
}

function fitImage(image: HTMLImageElement, width: number, height: number): { raster: Raster; content: Rect } {
  const scale = Math.min(width / image.naturalWidth, height / image.naturalHeight);
  const contentWidth = Math.min(width, Math.max(1, Math.round(image.naturalWidth * scale)));
  const contentHeight = Math.min(height, Math.max(1, Math.round(image.naturalHeight * scale)));
  const content = { x: Math.floor((width - contentWidth) / 2), y: Math.floor((height - contentHeight) / 2), width: contentWidth, height: contentHeight };
  const canvas = document.createElement('canvas');
  canvas.width = contentWidth;
  canvas.height = contentHeight;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas preprocessing unavailable.');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, 0, 0, contentWidth, contentHeight);
  const pixels = ctx.getImageData(0, 0, contentWidth, contentHeight).data;
  // Do not infer structural evidence from transparency; require an opaque photo.
  for (let i = 3; i < pixels.length; i += 4) if (pixels[i] !== 255) throw new Error('Transparent image pixels are unsupported for structural comparison. Use an opaque photograph.');
  const rgba = new Uint8ClampedArray(width * height * 4);
  // Edge extension, rather than black bars, avoids artificial padding boundaries.
  // Extents are persisted so subsequent alignment can distinguish content and padding.
  const filtered = reduceLuminanceNoise(pixels, contentWidth, contentHeight);
  for (let y = 0; y < height; y++) {
    const sy = clamp(y - content.y, 0, contentHeight - 1);
    for (let x = 0; x < width; x++) {
      const sx = clamp(x - content.x, 0, contentWidth - 1);
      const src = (sy * contentWidth + sx) * 4;
      const dst = (y * width + x) * 4;
      rgba[dst] = filtered[src]; rgba[dst + 1] = filtered[src + 1]; rgba[dst + 2] = filtered[src + 2]; rgba[dst + 3] = 255;
    }
  }
  return { raster: { rgba, width, height }, content };
}

export function prepareComparisonPair(reference: HTMLImageElement, capture: HTMLImageElement) {
  const referenceOriginal = { width: reference.naturalWidth, height: reference.naturalHeight };
  const captureOriginal = { width: capture.naturalWidth, height: capture.naturalHeight };
  if ([referenceOriginal.width, referenceOriginal.height, captureOriginal.width, captureOriginal.height].some(n => !Number.isSafeInteger(n) || n <= 0)) throw new Error('Invalid image dimensions.');
  const refAspect = referenceOriginal.width / referenceOriginal.height;
  const capAspect = captureOriginal.width / captureOriginal.height;
  const mismatch = 100 * (Math.max(refAspect, capAspect) / Math.min(refAspect, capAspect) - 1);
  if (mismatch > MAX_ASPECT_MISMATCH_PERCENT) {
    throw new Error('Reference and inspection framing have different aspect ratios. Select or retake photos with the same orientation and aspect ratio; images will not be stretched or cropped.');
  }
  const aspect = Math.sqrt(refAspect * capAspect);
  const maxSide = Math.min(PREPROCESS_MAX_SIDE, Math.max(referenceOriginal.width, referenceOriginal.height), Math.max(captureOriginal.width, captureOriginal.height));
  const width = Math.round(maxSide * Math.min(1, aspect));
  const height = Math.round(maxSide * Math.min(1, 1 / aspect));
  if (Math.min(width, height) < MIN_SIDE) throw new Error('Comparison frame is too narrow or small. Retake both views with adequate resolution and matching framing.');
  const ref = fitImage(reference, width, height);
  const cap = fitImage(capture, width, height);
  const summary: ImagePreprocessingSummary = {
    profile: 'optical-preprocess-v1', width, height, referenceOriginal, captureOriginal,
    referenceContent: ref.content, captureContent: cap.content, aspectMismatchPercent: Number(mismatch.toFixed(3)),
    noiseReduction: 'edge-preserving-luma',
  };
  return { reference: ref.raster, capture: cap.raster, summary };
}
