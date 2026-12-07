import {
  compareImageBuffers,
  evaluateImageQuality,
  type DiffOptions,
  type QualityThresholds,
  DEFAULT_QUALITY_THRESHOLDS,
} from './cvAnalysis';
import type { DifferenceAnalysisResult, ImageQualityMetrics } from '../types';

export interface LoadedImageBuffer {
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
  naturalWidth: number;
  naturalHeight: number;
}

/**
 * Loads an image URL or data URL into a fixed-resolution offscreen canvas RGBA buffer.
 */
export async function loadImageToBuffer(
  src: string,
  targetWidth: number = 320,
  targetHeight: number = 240
): Promise<LoadedImageBuffer> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.crossOrigin = 'anonymous';
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error(`Unable to load local image: ${src}`));
    el.src = src;
  });

  const canvas = document.createElement('canvas');
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    throw new Error('2D canvas context unavailable.');
  }
  ctx.drawImage(img, 0, 0, targetWidth, targetHeight);
  const imageData = ctx.getImageData(0, 0, targetWidth, targetHeight);

  return {
    rgba: imageData.data,
    width: targetWidth,
    height: targetHeight,
    naturalWidth: img.naturalWidth || targetWidth,
    naturalHeight: img.naturalHeight || targetHeight,
  };
}

export function rgbaBufferToDataUrl(rgba: Uint8ClampedArray, width: number, height: number): string {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  const copy = new Uint8ClampedArray(rgba);
  const imgData = new ImageData(copy, width, height);
  ctx.putImageData(imgData, 0, 0);
  return canvas.toDataURL('image/png');
}

export async function runFullVisualComparison(
  referenceSrc: string,
  capturedSrc: string,
  diffOptions?: DiffOptions,
  qualityThresholds: QualityThresholds = DEFAULT_QUALITY_THRESHOLDS
): Promise<{
  quality: ImageQualityMetrics;
  diff: DifferenceAnalysisResult;
  heatmapDataUrl: string;
}> {
  const [refBuf, capBuf] = await Promise.all([
    loadImageToBuffer(referenceSrc, 320, 240),
    loadImageToBuffer(capturedSrc, 320, 240),
  ]);

  const quality = evaluateImageQuality(
    capBuf.rgba,
    capBuf.width,
    capBuf.height,
    capBuf.naturalWidth,
    capBuf.naturalHeight,
    qualityThresholds
  );

  const { analysis, heatmapRgba } = compareImageBuffers(
    refBuf.rgba,
    capBuf.rgba,
    capBuf.width,
    capBuf.height,
    diffOptions
  );

  const heatmapDataUrl = rgbaBufferToDataUrl(heatmapRgba, capBuf.width, capBuf.height);

  return {
    quality,
    diff: analysis,
    heatmapDataUrl,
  };
}

/**
 * Generates a synthetic test image by drawing a reference blade and optionally
 * injecting calibrated synthetic defects (leading-edge nick, thermal oxidation, crack).
 */
export async function generateSyntheticBladeSample(
  referenceSrc: string,
  defectType: 'none' | 'nick' | 'oxidation' | 'crack'
): Promise<string> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.crossOrigin = 'anonymous';
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Failed to load reference image for synthetic test.'));
    el.src = referenceSrc;
  });

  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 480;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D context unavailable.');

  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

  if (defectType === 'nick') {
    ctx.save();
    ctx.fillStyle = '#141a24';
    ctx.beginPath();
    ctx.moveTo(355, 175);
    ctx.lineTo(395, 175);
    ctx.lineTo(382, 212);
    ctx.lineTo(368, 198);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.restore();
  } else if (defectType === 'oxidation') {
    ctx.save();
    const grad = ctx.createRadialGradient(505, 240, 8, 505, 240, 52);
    grad.addColorStop(0, 'rgba(138, 64, 18, 0.85)');
    grad.addColorStop(0.55, 'rgba(84, 58, 110, 0.65)');
    grad.addColorStop(1, 'rgba(30, 41, 59, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(505, 240, 52, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  } else if (defectType === 'crack') {
    ctx.save();
    ctx.strokeStyle = '#090d14';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(295, 188);
    ctx.lineTo(306, 218);
    ctx.lineTo(299, 248);
    ctx.lineTo(315, 278);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(226, 232, 240, 0.6)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();
  }

  return canvas.toDataURL('image/jpeg', 0.92);
}
