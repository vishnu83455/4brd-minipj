import type {
  DetectedIndication,
  DifferenceAnalysisResult,
  ImageQualityMetrics,
  ImageQualityLimits,
  ImagePreprocessingSummary,
} from '../types';
import type { RegisteredCapture } from './imageRegistration';
import { calculateDirectPixelDeltas, estimateGlobalIllumination } from './pixelDifference';
import { detectRegions } from './regionDetection';
import { createDirectHeatmap } from './differenceHeatmap';

export type QualityThresholds = ImageQualityLimits;

export const DEFAULT_QUALITY_THRESHOLDS: QualityThresholds = {
  minWidth: 320,
  minHeight: 240,
  minSharpnessVariance: 45,
  minBrightness: 40,
  maxBrightness: 215,
  minContrastStdDev: 18,
  maxGlarePercent: 8.5,
  maxUnderexposedPercent: 20,
};

export interface DiffOptions {
  diffThreshold?: number;
  minRegionPixels?: number;
  mmPerPixel?: number;
}

/**
 * Converts RGBA pixel buffer to grayscale luminance array (0..255).
 */
export function rgbaToGrayscale(rgba: Uint8ClampedArray, width: number, height: number): Float32Array {
  const total = width * height;
  const gray = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    const idx = i * 4;
    gray[i] = 0.299 * rgba[idx] + 0.587 * rgba[idx + 1] + 0.114 * rgba[idx + 2];
  }
  return gray;
}

/**
 * Computes discrete 4-neighbor Laplacian variance for focus/sharpness assessment.
 * Equivalent to cv2.Laplacian(gray, cv2.CV_64F).var().
 */
export function computeLaplacianVariance(gray: Float32Array, width: number, height: number): number {
  if (width < 3 || height < 3) return 0;
  let sum = 0;
  let sumSq = 0;
  let count = 0;

  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const idx = row + x;
      const lap =
        gray[idx - width] +
        gray[idx + width] +
        gray[idx - 1] +
        gray[idx + 1] -
        4 * gray[idx];
      sum += lap;
      sumSq += lap * lap;
      count++;
    }
  }

  if (count === 0) return 0;
  const mean = sum / count;
  return Math.max(0, sumSq / count - mean * mean);
}

/**
 * Evaluates optical quality of an inspection image buffer.
 */
export function evaluateImageQuality(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  originalWidth: number = width,
  originalHeight: number = height,
  thresholds: QualityThresholds = DEFAULT_QUALITY_THRESHOLDS
): ImageQualityMetrics {
  const gray = rgbaToGrayscale(rgba, width, height);
  const total = width * height;
  let sum = 0;
  let glareCount = 0;
  let darkCount = 0;

  for (let i = 0; i < total; i++) {
    const val = gray[i];
    sum += val;
    if (val >= 248) glareCount++;
    if (val <= 12) darkCount++;
  }

  const meanBrightness = total > 0 ? sum / total : 0;
  let varianceSum = 0;
  for (let i = 0; i < total; i++) {
    const d = gray[i] - meanBrightness;
    varianceSum += d * d;
  }

  const contrastStdDev = total > 0 ? Math.sqrt(varianceSum / total) : 0;
  const sharpnessVariance = computeLaplacianVariance(gray, width, height);
  const glarePercent = total > 0 ? (glareCount / total) * 100 : 0;
  const underexposedPercent = total > 0 ? (darkCount / total) * 100 : 0;

  // Round once before classification so the submitted values and check
  // results can be verified consistently against the same limits.
  const values = {
    width: originalWidth, height: originalHeight,
    sharpnessVariance: Number(sharpnessVariance.toFixed(1)),
    meanBrightness: Number(meanBrightness.toFixed(1)),
    contrastStdDev: Number(contrastStdDev.toFixed(1)),
    glarePercent: Number(glarePercent.toFixed(2)),
    underexposedPercent: Number(underexposedPercent.toFixed(2)),
  };
  const checks = deriveQualityChecks(values, thresholds);
  const notes: string[] = [];
  if (!checks.resolutionOk) notes.push(`Resolution ${originalWidth}×${originalHeight} is below the ${thresholds.minWidth}×${thresholds.minHeight} long/short-side minimum. Choose a higher-resolution capture.`);
  if (!checks.sharpnessOk) notes.push(`Low Laplacian sharpness (${values.sharpnessVariance}). Stabilize the camera, clean the lens and refocus before retaking.`);
  if (!checks.brightnessOk) notes.push(`Mean brightness (${values.meanBrightness}/255) is outside the screening range. Adjust exposure and diffuse lighting.`);
  if (!checks.contrastOk) notes.push(`Low contrast (${values.contrastStdDev}). Improve lighting and distinguish the component from its background.`);
  if (!checks.glareOk) notes.push(`Near-white pixels cover ${values.glarePercent}% of the frame. Check for reflective hotspots or clipped highlights; reduce direct lighting or adjust angle.`);
  if (!checks.underexposureOk) notes.push(`Near-black pixels cover ${values.underexposedPercent}% of the frame. Improve fill lighting or exposure to reveal shadow detail.`);
  const overallStatus = classifyQuality(checks);
  if (overallStatus === 'pass') notes.push('All prototype optical screening checks passed. Verify visible detail manually.');
  return { ...values, qualityProfile: 'optical-v2', sampleWidth: width, sampleHeight: height, limits: { ...thresholds }, overallStatus, checks, notes };
}

export function deriveQualityChecks(values: Pick<ImageQualityMetrics, 'width'|'height'|'sharpnessVariance'|'meanBrightness'|'contrastStdDev'|'glarePercent'|'underexposedPercent'>, limits: QualityThresholds = DEFAULT_QUALITY_THRESHOLDS): ImageQualityMetrics['checks'] {
  return {
    resolutionOk: Math.max(values.width, values.height) >= limits.minWidth && Math.min(values.width, values.height) >= limits.minHeight,
    sharpnessOk: values.sharpnessVariance >= limits.minSharpnessVariance,
    brightnessOk: values.meanBrightness >= limits.minBrightness && values.meanBrightness <= limits.maxBrightness,
    contrastOk: values.contrastStdDev >= limits.minContrastStdDev,
    glareOk: values.glarePercent <= limits.maxGlarePercent,
    underexposureOk: values.underexposedPercent <= limits.maxUnderexposedPercent,
  };
}

export function classifyQuality(checks: ImageQualityMetrics['checks']): ImageQualityMetrics['overallStatus'] {
  const failures = Object.values(checks).filter((ok) => ok === false).length;
  return !checks.resolutionOk || !checks.sharpnessOk || failures >= 2 ? 'fail' : failures === 1 ? 'warning' : 'pass';
}

// Checks the shape, limits and internal consistency of client-reported metrics.
// It does not independently measure the uploaded image on the server.
export function isConsistentQualityAssessment(value: unknown): value is ImageQualityMetrics {
  if (!value || typeof value !== 'object') return false;
  const q = value as ImageQualityMetrics;
  if (q.qualityProfile !== 'optical-v2' || !q.checks || !q.limits || !Array.isArray(q.notes) ||
      q.notes.length > 12 || q.notes.some((note) => typeof note !== 'string' || note.length > 1000)) return false;
  const dimensions = [q.width, q.height, q.sampleWidth, q.sampleHeight];
  if (dimensions.some((n) => typeof n !== 'number' || !Number.isSafeInteger(n) || n < 1 || n > 8192)) return false;
  if (q.sampleWidth! > 320 || q.sampleHeight! > 320 || q.sampleWidth! > q.width || q.sampleHeight! > q.height) return false;
  const bounded = (n: unknown, max: number) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= max;
  if (!bounded(q.sharpnessVariance, 1040400) || !bounded(q.meanBrightness, 255) ||
      !bounded(q.contrastStdDev, 255) || !bounded(q.glarePercent, 100) || !bounded(q.underexposedPercent, 100) ||
      q.glarePercent + q.underexposedPercent > 100.01) return false;
  if (Object.entries(DEFAULT_QUALITY_THRESHOLDS).some(([key, expected]) =>
    q.limits![key as keyof QualityThresholds] !== expected)) return false;
  const expected = deriveQualityChecks(q, DEFAULT_QUALITY_THRESHOLDS);
  if (Object.entries(expected).some(([key, ok]) => q.checks[key as keyof ImageQualityMetrics['checks']] !== ok)) return false;
  return q.overallStatus === classifyQuality(expected);
}

function computeSobelMagnitude(gray: Float32Array, width: number, height: number): Float32Array {
  const mag = new Float32Array(width * height);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const tl = gray[(y - 1) * width + (x - 1)];
      const tc = gray[(y - 1) * width + x];
      const tr = gray[(y - 1) * width + (x + 1)];
      const ml = gray[y * width + (x - 1)];
      const mr = gray[y * width + (x + 1)];
      const bl = gray[(y + 1) * width + (x - 1)];
      const bc = gray[(y + 1) * width + x];
      const br = gray[(y + 1) * width + (x + 1)];
      const gx = -tl + tr - 2 * ml + 2 * mr - bl + br;
      const gy = -tl - 2 * tc - tr + bl + 2 * bc + br;
      mag[y * width + x] = Math.min(255, Math.sqrt(gx * gx + gy * gy) * 0.25);
    }
  }
  return mag;
}

/**
 * Computes Structural Similarity Index (SSIM) over 8x8 blocks on grayscale buffers.
 */
export function computeBlockSSIM(
  grayA: Float32Array,
  grayB: Float32Array,
  width: number,
  height: number,
  validMask?: Uint8Array
): number {
  const blockSize = 8;
  const c1 = (0.01 * 255) ** 2;
  const c2 = (0.03 * 255) ** 2;
  let ssimSum = 0;
  let blocks = 0;

  for (let by = 0; by + blockSize <= height; by += blockSize) {
    for (let bx = 0; bx + blockSize <= width; bx += blockSize) {
      if (validMask) {
        let complete = true;
        for (let y=0; y<blockSize && complete; y++) for (let x=0; x<blockSize; x++) if (!validMask[(by+y)*width+bx+x]) { complete=false; break; }
        if (!complete) continue;
      }
      let meanA = 0;
      let meanB = 0;
      const n = blockSize * blockSize;

      for (let y = 0; y < blockSize; y++) {
        const row = (by + y) * width + bx;
        for (let x = 0; x < blockSize; x++) {
          meanA += grayA[row + x];
          meanB += grayB[row + x];
        }
      }
      meanA /= n;
      meanB /= n;

      let varA = 0;
      let varB = 0;
      let cov = 0;
      for (let y = 0; y < blockSize; y++) {
        const row = (by + y) * width + bx;
        for (let x = 0; x < blockSize; x++) {
          const da = grayA[row + x] - meanA;
          const db = grayB[row + x] - meanB;
          varA += da * da;
          varB += db * db;
          cov += da * db;
        }
      }
      varA /= n;
      varB /= n;
      cov /= n;

      const num = (2 * meanA * meanB + c1) * (2 * cov + c2);
      const den = (meanA * meanA + meanB * meanB + c1) * (varA + varB + c2);
      ssimSum += den > 0 ? num / den : 1;
      blocks++;
    }
  }

  return blocks > 0 ? Math.max(0, Math.min(1, ssimSum / blocks)) : 1;
}

/**
 * Maps a normalized intensity delta [0..1] to an industrial calibrated heatmap RGBA color.
 * Low -> Deep Navy, Mid -> Technical Cyan, High -> Telemetry Amber, Peak -> Crimson.
 */
export function mapDeltaToHeatmapColor(norm: number): [number, number, number] {
  const t = Math.max(0, Math.min(1, norm));
  if (t < 0.25) {
    const k = t / 0.25;
    return [Math.round(8 + k * 6), Math.round(18 + k * 70), Math.round(36 + k * 105)];
  }
  if (t < 0.55) {
    const k = (t - 0.25) / 0.3;
    return [Math.round(14 + k * 231), Math.round(88 + k * 70), Math.round(141 - k * 130)];
  }
  const k = (t - 0.55) / 0.45;
  return [Math.round(245 - k * 6), Math.round(158 - k * 90), Math.round(11 + k * 57)];
}

/**
 * Finds best small integer translational shift (dx, dy) to align captured grayscale
 * image onto reference grayscale image (minimizes L1 error on strided grid).
 */
function findBestTranslationalShift(
  refGray: Float32Array,
  capGray: Float32Array,
  width: number,
  height: number,
  maxShift: number = 10
): { dx: number; dy: number } {
  let bestDx = 0;
  let bestDy = 0;
  let bestErr = Number.POSITIVE_INFINITY;
  const stride = 3;
  const margin = maxShift + 4;
  if (width <= margin * 2 || height <= margin * 2) {
    return { dx: 0, dy: 0 };
  }

  for (let dy = -maxShift; dy <= maxShift; dy += 2) {
    for (let dx = -maxShift; dx <= maxShift; dx += 2) {
      let err = 0;
      let count = 0;
      for (let y = margin; y < height - margin; y += stride) {
        const refRow = y * width;
        const capRow = (y + dy) * width + dx;
        for (let x = margin; x < width - margin; x += stride) {
          err += Math.abs(refGray[refRow + x] - capGray[capRow + x]);
          count++;
        }
      }
      const meanErr = count > 0 ? err / count : Number.POSITIVE_INFINITY;
      if (meanErr < bestErr) {
        bestErr = meanErr;
        bestDx = dx;
        bestDy = dy;
      }
    }
  }

  // Fine ±1 pixel refinement around coarse optimum
  const coarseDx = bestDx;
  const coarseDy = bestDy;
  for (let dy = coarseDy - 1; dy <= coarseDy + 1; dy++) {
    for (let dx = coarseDx - 1; dx <= coarseDx + 1; dx++) {
      if (Math.abs(dx) > maxShift || Math.abs(dy) > maxShift) continue;
      let err = 0;
      let count = 0;
      for (let y = margin; y < height - margin; y += stride) {
        const refRow = y * width;
        const capRow = (y + dy) * width + dx;
        for (let x = margin; x < width - margin; x += stride) {
          err += Math.abs(refGray[refRow + x] - capGray[capRow + x]);
          count++;
        }
      }
      const meanErr = count > 0 ? err / count : Number.POSITIVE_INFINITY;
      if (meanErr < bestErr) {
        bestErr = meanErr;
        bestDx = dx;
        bestDy = dy;
      }
    }
  }

  return { dx: bestDx, dy: bestDy };
}

/**
 * Compares reference and captured RGBA buffers of equal dimensions.
 * Performs translational alignment, illumination compensation, SSIM, Sobel gradient
 * comparison, heatmap generation, and connected-component bounding-box localization.
 */
export function compareImageBuffers(
  refRgba: Uint8ClampedArray,
  capRgba: Uint8ClampedArray,
  width: number,
  height: number,
  options: DiffOptions = {},
  registration?: RegisteredCapture,
  pixelProfile: 'direct-pixel-v1' | 'legacy-delta' = 'legacy-delta',
  preprocessing?: ImagePreprocessingSummary,
  regionProfile: 'silhouette-regions-v1' | 'legacy-regions' = 'legacy-regions',
  boxProfile: 'mapped-boxes-v1' | 'legacy-boxes' = 'legacy-boxes',
  heatmapProfile: 'direct-heatmap-v1' | 'legacy-heatmap' = 'legacy-heatmap'
): {
  analysis: DifferenceAnalysisResult;
  heatmapRgba: Uint8ClampedArray;
} {
  const diffThreshold = options.diffThreshold ?? 44;
  const minRegionPixels = options.minRegionPixels ?? 36;
  const mmPerPixel = options.mmPerPixel ?? 0.14;
  const direct = !!registration && pixelProfile === 'direct-pixel-v1';
  if (direct && (!Number.isInteger(diffThreshold) || diffThreshold < 1 || diffThreshold > 255 || !Number.isSafeInteger(minRegionPixels) || minRegionPixels < 1 || minRegionPixels > width * height)) throw new Error('Invalid comparison threshold or minimum region size.');

  const refGray = rgbaToGrayscale(refRgba, width, height);
  const workingCap = registration?.rgba ?? capRgba;
  const rawCapGray = rgbaToGrayscale(workingCap, width, height);
  const total = width * height;

  // Step 1: Translational fixture registration alignment
  // A rigid-registered capture is already in reference coordinates. Never align twice.
  const { dx: shiftX, dy: shiftY } = registration ? { dx: 0, dy: 0 } : findBestTranslationalShift(refGray, rawCapGray, width, height, 10);
  const valid = registration?.validMask;
  // Erode overlap by two pixels so gradient and local smoothing neighborhoods
  // do not cross the unobserved boundary into padded or transparent pixels.
  const usable = valid ? new Uint8Array(total) : undefined;
  const rawUsable = valid ? new Uint8Array(total) : undefined;
  let usableCount = 0;
  if (valid && usable && rawUsable) {
    for (let y=1; y<height-1; y++) for (let x=1; x<width-1; x++) {
      let complete = true;
      for (let dy=-1;dy<=1 && complete;dy++) for (let dx=-1;dx<=1;dx++) if (!valid[(y+dy)*width+x+dx]) { complete=false; break; }
      if (complete) rawUsable[y*width+x]=1;
    }
    for (let y=2; y<height-2; y++) for (let x=2; x<width-2; x++) {
      let complete = true;
      for (let dy=-1;dy<=1 && complete;dy++) for (let dx=-1;dx<=1;dx++) if (!rawUsable[(y+dy)*width+x+dx]) { complete=false; break; }
      if (complete) { usable[y*width+x]=1; usableCount++; }
    }
    if (!usableCount) throw new Error('No usable shared image area after registration.');
  }

  const safeMinX = Math.max(2, -shiftX + 2);
  const safeMaxX = Math.min(width - 2, width - shiftX - 2);
  const safeMinY = Math.max(2, -shiftY + 2);
  const safeMaxY = Math.min(height - 2, height - shiftY - 2);

  // Compute global mean illumination offset on strictly overlapping interior
  let sumRef = 0;
  let sumCap = 0;
  let overlapCount = 0;
  for (let y = safeMinY; y < safeMaxY; y++) {
    for (let x = safeMinX; x < safeMaxX; x++) {
      const refIdx = y * width + x;
      if (valid && !valid[refIdx]) continue;
      const sx = x + shiftX;
      const sy = y + shiftY;
      sumRef += refGray[refIdx];
      sumCap += rawCapGray[sy * width + sx];
      overlapCount++;
    }
  }
  const meanOffset = overlapCount > 0 ? (sumCap - sumRef) / overlapCount : 0;
  const illumination = direct && usable ? estimateGlobalIllumination(refGray, rawCapGray, usable, width, height) : undefined;
  const clampedOffset = illumination ? illumination.appliedOffset : Math.max(-36, Math.min(36, meanOffset));

  const adjustedCapGray = new Float32Array(total);
  const alignedCapRgba = new Uint8ClampedArray(total * 4);
  for (let y = 0; y < height; y++) {
    const sy = Math.max(0, Math.min(height - 1, y + shiftY));
    for (let x = 0; x < width; x++) {
      const sx = Math.max(0, Math.min(width - 1, x + shiftX));
      const dst = y * width + x;
      const src = sy * width + sx;
      adjustedCapGray[dst] = Math.max(0, Math.min(255, rawCapGray[src] - clampedOffset));
      alignedCapRgba[dst * 4] = workingCap[src * 4];
      alignedCapRgba[dst * 4 + 1] = workingCap[src * 4 + 1];
      alignedCapRgba[dst * 4 + 2] = workingCap[src * 4 + 2];
      alignedCapRgba[dst * 4 + 3] = 255;
    }
  }

  const ssimScore = computeBlockSSIM(refGray, adjustedCapGray, width, height, usable);
  const refEdges = computeSobelMagnitude(refGray, width, height);
  const capEdges = computeSobelMagnitude(adjustedCapGray, width, height);

  // Step 2: Compute pixel delta with local 3x3 minimum-match tolerance to suppress 1-2px silhouette jitter
  const directResult = direct && rawUsable && usable ? calculateDirectPixelDeltas(refRgba, alignedCapRgba, refGray, rawCapGray, adjustedCapGray, rawUsable, usable, width, height, diffThreshold) : undefined;
  const rawDeltaMap = directResult?.combined ?? new Float32Array(total);
  let diffSum = 0;
  let maxAbsDiff = 0;
  let edgeDiffSum = 0;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const idx = i * 4;
      if (rawUsable && !rawUsable[i]) continue;
      const edgeDiff = directResult?.edges[i] ?? Math.abs(refEdges[i] - capEdges[i]);
      if (!usable || usable[i]) edgeDiffSum += edgeDiff;
      if (directResult) {
        if (usable?.[i]) { diffSum += rawDeltaMap[i]; if (rawDeltaMap[i] > maxAbsDiff) maxAbsDiff = rawDeltaMap[i]; }
        continue;
      }

      let minLumaDiff = Math.abs(refGray[i] - adjustedCapGray[i]);
      if (y > 0 && y < height - 1 && x > 0 && x < width - 1) {
        const refVal = refGray[i];
        for (let ny = -1; ny <= 1; ny++) {
          const row = (y + ny) * width + x;
          for (let nx = -1; nx <= 1; nx++) {
            const d = Math.abs(refVal - adjustedCapGray[row + nx]);
            if (d < minLumaDiff) minLumaDiff = d;
          }
        }
      }

      const dr = Math.abs(refRgba[idx] - alignedCapRgba[idx]);
      const dg = Math.abs(refRgba[idx + 1] - alignedCapRgba[idx + 1]);
      const db = Math.abs(refRgba[idx + 2] - alignedCapRgba[idx + 2]);
      const chromaDiff = (dr + dg + db) / 3;
      const combinedDelta = Math.min(255, minLumaDiff * 0.72 + chromaDiff * 0.16 + edgeDiff * 0.18);

      rawDeltaMap[i] = combinedDelta;
      if (!usable || usable[i]) {
        diffSum += combinedDelta;
        if (combinedDelta > maxAbsDiff) maxAbsDiff = combinedDelta;
      }
    }
  }

  // Step 3: 3x3 box-smooth delta map for coherent defect regions & calibrated heatmap
  const deltaMap = new Float32Array(total);
  const mask = new Uint8Array(total);
  const heatmapRgba = new Uint8ClampedArray(total * 4);
  let changedPixels = 0;
  const borderPad = registration ? 1 : Math.min(10, Math.floor(Math.min(width, height) * 0.08));
  const maskMinX = Math.max(borderPad, safeMinX);
  const maskMaxX = Math.min(width - borderPad, safeMaxX);
  const maskMinY = Math.max(borderPad, safeMinY);
  const maskMaxY = Math.min(height - borderPad, safeMaxY);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (usable && !usable[i]) { heatmapRgba[i*4+3] = 0; continue; }
      let val = rawDeltaMap[i];
      if (y > 0 && y < height - 1 && x > 0 && x < width - 1) {
        val =
          (rawDeltaMap[i - width - 1] +
            rawDeltaMap[i - width] +
            rawDeltaMap[i - width + 1] +
            rawDeltaMap[i - 1] +
            rawDeltaMap[i] * 2 +
            rawDeltaMap[i + 1] +
            rawDeltaMap[i + width - 1] +
            rawDeltaMap[i + width] +
            rawDeltaMap[i + width + 1]) /
          10;
      }
      deltaMap[i] = val;

      const insideSafeZone = usable ? Boolean(usable[i]) :
        x >= maskMinX && x < maskMaxX && y >= maskMinY && y < maskMaxY;
      if (insideSafeZone && val >= diffThreshold) {
        mask[i] = 1;
        changedPixels++;
      }

      const idx = i * 4;
      const [hr, hg, hb] = mapDeltaToHeatmapColor(val / 130);
      heatmapRgba[idx] = hr;
      heatmapRgba[idx + 1] = hg;
      heatmapRgba[idx + 2] = hb;
      heatmapRgba[idx + 3] = 255;
    }
  }

  const directHeatmap = directResult && usable && heatmapProfile === 'direct-heatmap-v1' ? createDirectHeatmap(rawDeltaMap, usable, width, height) : undefined;
  const regionResult = regionProfile === 'silhouette-regions-v1' && registration && preprocessing && directResult && illumination && usable ? detectRegions({ reference: refRgba, capture: capRgba, usable, preprocessing, alignment: registration.summary, rawDelta: rawDeltaMap, smoothedMask: mask, minRegionPixels, mmPerPixel, illuminationStatus: illumination.status, appliedOffset: illumination.appliedOffset, mapBoxes: boxProfile === 'mapped-boxes-v1' }) : undefined;

  // Step 4: Legacy connected-component extraction (new profile uses the silhouette-aware detector above)
  const visited = new Uint8Array(total);
  const rawRegions: Array<{
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
    pixelCount: number;
    peakDelta: number;
    deltaSum: number;
    edgeSum: number;
  }> = [];

  const queue = new Int32Array(total);

  for (let y = borderPad; !regionResult && y < height - borderPad; y++) {
    for (let x = borderPad; x < width - borderPad; x++) {
      const startIdx = y * width + x;
      if (!mask[startIdx] || visited[startIdx]) continue;

      let head = 0;
      let tail = 0;
      queue[tail++] = startIdx;
      visited[startIdx] = 1;

      let minX = x;
      let maxX = x;
      let minY = y;
      let maxY = y;
      let pixelCount = 0;
      let peakDelta = 0;
      let regionDeltaSum = 0;
      let regionEdgeSum = 0;

      while (head < tail) {
        const curr = queue[head++];
        const cx = curr % width;
        const cy = (curr - cx) / width;

        pixelCount++;
        const d = deltaMap[curr];
        regionDeltaSum += d;
        regionEdgeSum += directResult?.edges[curr] ?? Math.abs(refEdges[curr] - capEdges[curr]);
        if (d > peakDelta) peakDelta = d;
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;

        const neighbors = [
          cx > borderPad ? curr - 1 : -1,
          cx < width - borderPad - 1 ? curr + 1 : -1,
          cy > borderPad ? curr - width : -1,
          cy < height - borderPad - 1 ? curr + width : -1,
        ];
        for (let k = 0; k < 4; k++) {
          const nIdx = neighbors[k];
          if (nIdx >= 0 && mask[nIdx] && !visited[nIdx]) {
            visited[nIdx] = 1;
            queue[tail++] = nIdx;
          }
        }
      }

      if (pixelCount >= minRegionPixels) {
        rawRegions.push({
          minX,
          minY,
          maxX,
          maxY,
          pixelCount,
          peakDelta,
          deltaSum: regionDeltaSum,
          edgeSum: regionEdgeSum,
        });
      }
    }
  }

  // Sort by severity/impact and cap to top 6 distinct indications
  rawRegions.sort((a, b) => b.pixelCount * b.peakDelta - a.pixelCount * a.peakDelta);

  const indications: DetectedIndication[] = regionResult?.indications ?? rawRegions.slice(0, 6).map((reg, index) => {
    const meanDelta = reg.deltaSum / reg.pixelCount;
    const meanEdgeDelta = reg.edgeSum / reg.pixelCount;
    const estimatedAreaMm2 = Number((reg.pixelCount * mmPerPixel * mmPerPixel).toFixed(2));
    const aspect = (reg.maxX - reg.minX + 1) / Math.max(1, reg.maxY - reg.minY + 1);

    let severity: 'minor' | 'moderate' | 'critical' = 'minor';
    if (reg.peakDelta >= 95 || estimatedAreaMm2 >= 10) {
      severity = 'critical';
    } else if (reg.peakDelta >= 62 || estimatedAreaMm2 >= 3.5) {
      severity = 'moderate';
    }

    let morphology = 'Surface Discoloration / Thermal Oxidation';
    if (meanEdgeDelta > 18 && reg.peakDelta > 75) {
      morphology = 'Edge Geometry Deviation / Nick';
    } else if (aspect > 3.2 || aspect < 0.3) {
      morphology = 'Linear Surface Scratch / Crack Indication';
    } else if (reg.pixelCount < 140 && reg.peakDelta > 75) {
      morphology = 'Localized Coating Spall / Pit';
    }

    // Rigid registration uses reference-frame boxes. Legacy translation maps back to capture.
    const boxX = Math.max(0, Math.min(width - 1, reg.minX + shiftX));
    const boxY = Math.max(0, Math.min(height - 1, reg.minY + shiftY));

    return {
      id: `IND-${String(index + 1).padStart(2, '0')}`,
      bbox: {
        x: Number((boxX / width).toFixed(4)),
        y: Number((boxY / height).toFixed(4)),
        width: Number(((reg.maxX - reg.minX + 1) / width).toFixed(4)),
        height: Number(((reg.maxY - reg.minY + 1) / height).toFixed(4)),
      },
      pixelCount: reg.pixelCount,
      estimatedAreaMm2,
      peakDelta: Number(reg.peakDelta.toFixed(1)),
      meanDelta: Number(meanDelta.toFixed(1)),
      severity,
      morphology,
    };
  });

  const denominator = registration ? usableCount : total;
  const analysis: DifferenceAnalysisResult = {
    ...(registration ? { alignment: registration.summary } : {}),
    ...(directHeatmap ? { heatmap: directHeatmap.summary } : {}),
    ...(regionResult ? { regionDetection: regionResult.summary, ...(boxProfile === 'mapped-boxes-v1' ? { boxProfile: 'mapped-boxes-v1' as const } : {}) } : {}),
    ...(directResult && illumination ? { pixelDifference: { profile: 'direct-pixel-v1' as const, ...directResult.metrics, regionCandidatePixelCount: changedPixels, minRegionPixels, rawSsim: Number(computeBlockSSIM(refGray, rawCapGray, width, height, usable).toFixed(4)), illumination } } : {}),
    ssimScore: Number(ssimScore.toFixed(4)),
    meanAbsDiff: Number((denominator > 0 ? diffSum / denominator : 0).toFixed(2)),
    maxAbsDiff: Number(maxAbsDiff.toFixed(1)),
    changedPixelPercent: Number((denominator > 0 ? ((directResult?.metrics.changedPixelCount ?? changedPixels) / denominator) * 100 : 0).toFixed(2)),
    edgeDiffScore: Number((denominator > 0 ? edgeDiffSum / (denominator * 255) : 0).toFixed(4)),
    thresholdUsed: diffThreshold,
    indications,
    analyzedWidth: width,
    analyzedHeight: height,
  };

  return { analysis, heatmapRgba: directHeatmap?.rgba ?? heatmapRgba };
}
