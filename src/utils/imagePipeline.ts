import {
  compareImageBuffers,
  evaluateImageQuality,
  type DiffOptions,
  type QualityThresholds,
  DEFAULT_QUALITY_THRESHOLDS,
} from './cvAnalysis';
import type { DifferenceAnalysisResult, ImageQualityMetrics } from '../types';
import { prepareComparisonPair } from './imagePreprocessing';
import { classifyDefect } from './defectClassifier';
import { registerCapture, RegistrationError } from './imageRegistration';

export interface LoadedImageBuffer {
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
  naturalWidth: number;
  naturalHeight: number;
}

async function loadLocalImage(src: string): Promise<HTMLImageElement> {
  if (!/^\/(?:src\/assets\/images\/[A-Za-z0-9_-]+|api\/uploads\/[a-f0-9-]+)\.(?:jpg|jpeg|png|webp)$/i.test(src) && !src.startsWith('data:image/')) throw new Error('Only local image sources are supported.');
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.crossOrigin = 'anonymous';
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Unable to load the selected local image.'));
    el.src = src;
  });
  if (!img.naturalWidth || !img.naturalHeight) throw new Error('The selected image has no valid dimensions.');
  return img;
}

function imageToBuffer(img: HTMLImageElement, targetWidth: number, targetHeight: number): LoadedImageBuffer {
  const canvas = document.createElement('canvas');
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('2D canvas context unavailable.');
  ctx.drawImage(img, 0, 0, targetWidth, targetHeight);
  return { rgba: ctx.getImageData(0, 0, targetWidth, targetHeight).data, width: targetWidth,
    height: targetHeight, naturalWidth: img.naturalWidth, naturalHeight: img.naturalHeight };
}

export async function loadImageToBuffer(src: string, targetWidth = 320, targetHeight = 240): Promise<LoadedImageBuffer> {
  return imageToBuffer(await loadLocalImage(src), targetWidth, targetHeight);
}

/** Optical screening uses a bounded, aspect-preserving sample without upscaling. */
function qualityOfImage(img: HTMLImageElement, thresholds: QualityThresholds): ImageQualityMetrics {
  const scale = Math.min(1, 320 / Math.max(img.naturalWidth, img.naturalHeight));
  const width = Math.max(1, Math.round(img.naturalWidth * scale));
  const height = Math.max(1, Math.round(img.naturalHeight * scale));
  const buffer = imageToBuffer(img, width, height);
  return evaluateImageQuality(buffer.rgba, width, height, img.naturalWidth, img.naturalHeight, thresholds);
}

export async function assessSessionPhoto(src: string): Promise<{ quality: ImageQualityMetrics; thumbnail: string }> {
  const image = await loadLocalImage(src);
  const quality = qualityOfImage(image, DEFAULT_QUALITY_THRESHOLDS);
  const scale = Math.min(1, 160 / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Unable to create photo thumbnail.');
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  return { quality, thumbnail: canvas.toDataURL('image/jpeg', 0.75) };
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
  qualityThresholds: QualityThresholds = DEFAULT_QUALITY_THRESHOLDS,
  profile: 'optical-preprocess-v1' | 'legacy-stretch' = 'optical-preprocess-v1',
  alignmentProfile: 'rigid-v1' | 'legacy-translation' = 'rigid-v1',
  pixelProfile: 'direct-pixel-v1' | 'legacy-delta' = 'direct-pixel-v1',
  regionProfile: 'silhouette-regions-v1' | 'legacy-regions' = 'silhouette-regions-v1',
  boxProfile: 'mapped-boxes-v1' | 'legacy-boxes' = 'mapped-boxes-v1',
  heatmapProfile: 'direct-heatmap-v1' | 'legacy-heatmap' = 'direct-heatmap-v1',
  classificationProfile: 'rule-classifier-v1' | 'legacy-classification' = 'rule-classifier-v1'
): Promise<{
  quality: ImageQualityMetrics;
  referenceQuality: ImageQualityMetrics;
  diff: DifferenceAnalysisResult;
  heatmapDataUrl: string;
  preparedReferenceUrl?: string;
  preparedCaptureUrl?: string;
  alignedCaptureUrl?: string;
}> {
  const [reference, captured] = await Promise.all([loadLocalImage(referenceSrc), loadLocalImage(capturedSrc)]);
  const referenceQuality = qualityOfImage(reference, qualityThresholds);
  const quality = qualityOfImage(captured, qualityThresholds);
  // Optical screening above always measures the original images, not enhanced previews.
  const prepared = profile === 'optical-preprocess-v1' ? prepareComparisonPair(reference, captured) : null;
  const refBuf = prepared?.reference ?? imageToBuffer(reference, 320, 240);
  const capBuf = prepared?.capture ?? imageToBuffer(captured, 320, 240);

  const registration = prepared && alignmentProfile === 'rigid-v1' ? registerCapture(refBuf.rgba, capBuf.rgba, prepared.summary) : undefined;
  if (registration && registration.summary.status !== 'accepted') throw new RegistrationError(registration.summary);
  const { analysis, heatmapRgba } = compareImageBuffers(
    refBuf.rgba,
    capBuf.rgba,
    capBuf.width,
    capBuf.height,
    diffOptions,
    registration,
    pixelProfile,
    prepared?.summary,
    regionProfile,
    boxProfile,
    heatmapProfile
  );

  const heatmapDataUrl = rgbaBufferToDataUrl(heatmapRgba, capBuf.width, capBuf.height);
  const diff: DifferenceAnalysisResult = prepared ? { ...analysis, preprocessing: prepared.summary } : analysis;
  if (classificationProfile === 'rule-classifier-v1' && diff.regionDetection) diff.classification = classifyDefect(diff, referenceQuality, quality);

  return {
    quality,
    referenceQuality,
    diff,
    heatmapDataUrl,
    preparedReferenceUrl: prepared ? rgbaBufferToDataUrl(refBuf.rgba, refBuf.width, refBuf.height) : undefined,
    preparedCaptureUrl: prepared ? rgbaBufferToDataUrl(capBuf.rgba, capBuf.width, capBuf.height) : undefined,
    alignedCaptureUrl: registration ? rgbaBufferToDataUrl(registration.rgba, capBuf.width, capBuf.height) : undefined,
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
  const img = await loadLocalImage(referenceSrc);

  const canvas = document.createElement('canvas');
  const fit = Math.min(1, 640 / Math.max(img.naturalWidth, img.naturalHeight));
  canvas.width = Math.max(1, Math.round(img.naturalWidth * fit));
  canvas.height = Math.max(1, Math.round(img.naturalHeight * fit));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D context unavailable.');

  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  // Keep synthetic mark locations normalized to the original demonstration fixture.
  ctx.scale(canvas.width / 640, canvas.height / 480);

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
