import type { ImagePreprocessingSummary, ImageRegistrationSummary } from '../types';

const MAX_SHIFT = 12;
const MAX_ROTATION = 8;
const MIN_SCORE = 0.57;
const MIN_GAP = 0.018;
const MIN_SUPPORT = 48;
const MIN_OVERLAP = 82;
const MIN_FEATURES = 40;
const MIN_CELLS = 4;
type Rect = ImagePreprocessingSummary['referenceContent'];
type Pose = { dx: number; dy: number; angle: number };
type Candidate = Pose & { score: number; support: number };
export interface RegisteredCapture {
  summary: ImageRegistrationSummary;
  rgba: Uint8ClampedArray;
  validMask: Uint8Array;
}

function gradients(rgba: Uint8ClampedArray, width: number, height: number) {
  const gray = new Float32Array(width * height);
  const gx = new Float32Array(gray.length), gy = new Float32Array(gray.length);
  for (let i = 0; i < gray.length; i++) gray[i] = 0.299 * rgba[4*i] + 0.587 * rgba[4*i+1] + 0.114 * rgba[4*i+2];
  for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
    const i = y * width + x;
    gx[i] = (gray[i+1] - gray[i-1]) / 2;
    gy[i] = (gray[i+width] - gray[i-width]) / 2;
  }
  return { gx, gy };
}
const contains = (r: Rect, x: number, y: number, margin = 0) =>
  x >= r.x + margin && y >= r.y + margin && x <= r.x + r.width - 1 - margin && y <= r.y + r.height - 1 - margin;

function sample(array: Float32Array | Uint8ClampedArray, width: number, x: number, y: number, channels = 1, channel = 0) {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const start = (iy * width + ix) * channels + channel;
  return (array[start] * (1-fx) + array[start+channels] * fx) * (1-fy) +
    (array[start+width*channels] * (1-fx) + array[start+(width+1)*channels] * fx) * fy;
}
const round = (n: number, digits = 3) => Number(n.toFixed(digits));

/** Bounded rigid inverse mapping; no scale, shear, perspective warp, or deformation.
 * Score compares signed luminance gradients, using a robust capped error so
 * localized damage cannot dominate registration. Scores are heuristics, not probabilities.
 */
export function registerCapture(reference: Uint8ClampedArray, capture: Uint8ClampedArray, info: ImagePreprocessingSummary): RegisteredCapture {
  const { width, height, referenceContent: refRect, captureContent: capRect } = info;
  if (reference.length !== width * height * 4 || capture.length !== reference.length) throw new Error('Invalid registration raster.');
  const ref = gradients(reference, width, height), cap = gradients(capture, width, height);
  const cx = (width - 1)/2, cy = (height - 1)/2;
  const features: Array<{ x: number; y: number; gx: number; gy: number; mag: number; weight: number }> = [];
  const cells = new Set<number>();
  let totalWeight = 0;
  // Offset sampling phases by row to avoid locking onto a periodic pixel lattice.
  for (let y = refRect.y + 3; y < refRect.y + refRect.height - 3; y += 3) {
    for (let x = refRect.x + 3 + (y % 2); x < refRect.x + refRect.width - 3; x += 3) {
      const i = y * width + x;
      const mag = Math.hypot(ref.gx[i], ref.gy[i]);
      if (mag < 12) continue;
      const weight = Math.min(48, mag);
      features.push({ x: x-cx, y: y-cy, gx: ref.gx[i], gy: ref.gy[i], mag, weight });
      cells.add(Math.min(3, Math.floor(x*4/width)) + 4*Math.min(3, Math.floor(y*4/height)));
      totalWeight += weight;
    }
  }
  const seen = new Map<string, Candidate>();
  function evaluate(pose: Pose): Candidate {
    const key = `${pose.dx},${pose.dy},${pose.angle}`;
    const prior = seen.get(key); if (prior) return prior;
    const rad = pose.angle * Math.PI / 180, cos = Math.cos(rad), sin = Math.sin(rad);
    let score = 0, support = 0;
    for (const f of features) {
      const x = cx + cos*f.x - sin*f.y + pose.dx;
      const y = cy + sin*f.x + cos*f.y + pose.dy;
      if (!contains(capRect, x, y, 2)) continue;
      const gx = sample(cap.gx, width, x, y), gy = sample(cap.gy, width, x, y);
      // Rotate captured gradients back to reference coordinates.
      const ax = cos*gx + sin*gy, ay = -sin*gx + cos*gy;
      const mag = Math.hypot(ax, ay);
      const error = Math.min(1, Math.hypot(f.gx-ax, f.gy-ay) / Math.max(12, f.mag + mag));
      score += f.weight * (1-error);
      if (error <= 0.45 && mag >= 6) support++;
    }
    const result = { ...pose, score: totalWeight ? score / totalWeight : 0, support: features.length ? 100 * support / features.length : 0 };
    seen.set(key, result); return result;
  }
  const ranked = (list: Candidate[]) => list.sort((a,b) => b.score-a.score || Math.abs(a.angle)+Math.abs(a.dx)+Math.abs(a.dy) - Math.abs(b.angle)-Math.abs(b.dx)-Math.abs(b.dy));
  let best = evaluate({ dx: 0, dy: 0, angle: 0 });
  if (features.length >= MIN_FEATURES && cells.size >= MIN_CELLS) {
    const coarse: Candidate[] = [];
    for (let angle = -MAX_ROTATION; angle <= MAX_ROTATION; angle += 2)
      for (let dy = -MAX_SHIFT; dy <= MAX_SHIFT; dy += 4)
        for (let dx = -MAX_SHIFT; dx <= MAX_SHIFT; dx += 4)
          coarse.push(evaluate({ dx, dy, angle }));
    // Refine multiple separated hypotheses, not just the first coarse optimum.
    const seeds: Candidate[] = [];
    for (const candidate of ranked(coarse)) {
      if (seeds.every(s => Math.hypot(s.dx-candidate.dx,s.dy-candidate.dy) >= 4 || Math.abs(s.angle-candidate.angle) >= 4)) seeds.push(candidate);
      if (seeds.length >= 5) break;
    }
    for (const seed of seeds) for (let da = -1; da <= 1; da++) for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      const pose = { dx: seed.dx+dx, dy: seed.dy+dy, angle: seed.angle+da };
      if (Math.abs(pose.dx) <= MAX_SHIFT && Math.abs(pose.dy) <= MAX_SHIFT && Math.abs(pose.angle) <= MAX_ROTATION) evaluate(pose);
    }
    best = ranked([...seen.values()])[0];
    const fine = best;
    for (let da = -0.5; da <= 0.5; da += 0.5) for (let dy = -0.5; dy <= 0.5; dy += 0.5) for (let dx = -0.5; dx <= 0.5; dx += 0.5) {
      const pose = { dx: fine.dx+dx, dy: fine.dy+dy, angle: fine.angle+da };
      if (Math.abs(pose.dx) <= MAX_SHIFT && Math.abs(pose.dy) <= MAX_SHIFT && Math.abs(pose.angle) <= MAX_ROTATION) evaluate(pose);
    }
    best = ranked([...seen.values()])[0];
  }
  const second = ranked([...seen.values()].filter(p => Math.hypot(p.dx-best.dx,p.dy-best.dy) >= 4 || Math.abs(p.angle-best.angle) >= 3))[0];
  const gap = second ? Math.max(0, best.score-second.score) : 0;
  const rad = best.angle*Math.PI/180, cos=Math.cos(rad), sin=Math.sin(rad);
  const rgba = new Uint8ClampedArray(width*height*4), validMask = new Uint8Array(width*height);
  let valid = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const sx = cx + cos*(x-cx) - sin*(y-cy) + best.dx;
    const sy = cy + sin*(x-cx) + cos*(y-cy) + best.dy;
    if (!contains(refRect,x,y) || !contains(capRect,sx,sy,1)) continue;
    const i = y*width+x;
    validMask[i]=1; valid++;
    for (let k=0;k<3;k++) rgba[i*4+k] = sample(capture,width,sx,sy,4,k);
    rgba[i*4+3]=255;
  }
  const overlap = 100*valid/(width*height);
  const reasons: string[] = [];
  if (features.length < MIN_FEATURES || cells.size < MIN_CELLS) reasons.push('Too few distributed reference edges for reliable registration. Use a textured, unobstructed reference and fixed lighting.');
  if (best.score < MIN_SCORE || best.support < MIN_SUPPORT) reasons.push('Insufficient matching structure. Check blade identity, distance, angle and lighting; preserve genuine differences for manual review.');
  if (gap < MIN_GAP) reasons.push('Several positions have similar match scores. Recenter the blade and use the same fixture orientation.');
  if (Math.abs(best.dx) >= MAX_SHIFT-0.5 || Math.abs(best.dy) >= MAX_SHIFT-0.5 || Math.abs(best.angle) >= MAX_ROTATION-0.5) reasons.push('Correction is at the search boundary. Physically reposition rather than extrapolate.');
  if (overlap < MIN_OVERLAP) reasons.push('Too little shared field of view. Retake with the entire blade visible.');
  const summary: ImageRegistrationSummary = {
    profile: 'rigid-v1', status: reasons.length ? 'retake' : 'accepted',
    shiftX: best.dx, shiftY: best.dy, rotationDegrees: best.angle, matchScore: round(best.score, 4),
    uniquenessGap: round(gap, 4), matchedFeaturePercent: round(best.support, 2),
    featureCount: features.length, occupiedFeatureCells: cells.size,
    overlapPercent: round(overlap, 2), validPixelCount: valid, reasons,
  };
  return { summary, rgba, validMask };
}

export class RegistrationError extends Error {
  constructor(public readonly summary: ImageRegistrationSummary) {
    super(`Alignment not accepted (match ${(summary.matchScore*100).toFixed(1)}%, overlap ${summary.overlapPercent}%). ${summary.reasons.join(' ')}`);
    this.name = 'RegistrationError';
  }
}

/** Server-side consistency gate only; it does not independently analyze uploaded pixels. */
export function isAcceptedRegistration(value: unknown, width: number, height: number): value is ImageRegistrationSummary {
  if (!value || typeof value !== 'object' || !Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 96 || height < 96 || width > 320 || height > 320) return false;
  const a = value as ImageRegistrationSummary;
  return a.profile === 'rigid-v1' && a.status === 'accepted' &&
    [a.shiftX,a.shiftY,a.rotationDegrees,a.matchScore,a.uniquenessGap,a.matchedFeaturePercent,a.overlapPercent].every(Number.isFinite) &&
    Math.abs(a.shiftX) < MAX_SHIFT-0.5 && Math.abs(a.shiftY) < MAX_SHIFT-0.5 && Math.abs(a.rotationDegrees) < MAX_ROTATION-0.5 &&
    a.matchScore >= MIN_SCORE && a.matchScore <= 1 && a.uniquenessGap >= MIN_GAP && a.uniquenessGap <= a.matchScore &&
    a.matchedFeaturePercent >= MIN_SUPPORT && a.matchedFeaturePercent <= 100 &&
    Number.isSafeInteger(a.featureCount) && a.featureCount >= MIN_FEATURES && a.featureCount <= width*height &&
    Number.isSafeInteger(a.occupiedFeatureCells) && a.occupiedFeatureCells >= MIN_CELLS && a.occupiedFeatureCells <= 16 &&
    Number.isSafeInteger(a.validPixelCount) && a.validPixelCount > 0 && a.validPixelCount <= width*height &&
    a.overlapPercent >= MIN_OVERLAP && a.overlapPercent <= 100 &&
    Math.abs(a.overlapPercent - 100*a.validPixelCount/(width*height)) < 0.011 &&
    Array.isArray(a.reasons) && a.reasons.length === 0;
}
