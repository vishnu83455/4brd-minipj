import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compareImageBuffers,
  computeBlockSSIM,
  computeLaplacianVariance,
  evaluateImageQuality,
  rgbaToGrayscale,
} from './cvAnalysis';

function createSolidRgba(width: number, height: number, r: number, g: number, b: number): Uint8ClampedArray {
  const buf = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const idx = i * 4;
    buf[idx] = r;
    buf[idx + 1] = g;
    buf[idx + 2] = b;
    buf[idx + 3] = 255;
  }
  return buf;
}

function createTexturedBladeBuffer(width: number, height: number): Uint8ClampedArray {
  const buf = createSolidRgba(width, height, 42, 48, 56);
  for (let y = 20; y < height - 20; y++) {
    for (let x = 16; x < width - 16; x++) {
      const idx = (y * width + x) * 4;
      const stripe = ((x + y) % 4 === 0 ? 18 : 0) + (x % 7 === 0 ? -12 : 0);
      const val = Math.max(0, Math.min(255, 138 + stripe));
      buf[idx] = val;
      buf[idx + 1] = val;
      buf[idx + 2] = val - 4;
    }
  }
  return buf;
}

test('Laplacian variance distinguishes crisp edges from flat blurred surfaces', () => {
  const width = 64;
  const height = 64;
  const flat = createSolidRgba(width, height, 120, 120, 120);
  const textured = createTexturedBladeBuffer(width, height);

  const flatVar = computeLaplacianVariance(rgbaToGrayscale(flat, width, height), width, height);
  const texVar = computeLaplacianVariance(rgbaToGrayscale(textured, width, height), width, height);

  assert.equal(flatVar, 0);
  assert.ok(texVar > 80, `Expected textured sharpness > 80, got ${texVar}`);
});

test('evaluateImageQuality flags low sharpness, glare, and passes calibrated frames', () => {
  const width = 64;
  const height = 64;

  const crisp = createTexturedBladeBuffer(width, height);
  const crispRes = evaluateImageQuality(crisp, width, height, 800, 600);
  assert.equal(crispRes.overallStatus, 'pass');
  assert.equal(crispRes.checks.sharpnessOk, true);
  assert.equal(crispRes.checks.glareOk, true);

  const overexposed = createSolidRgba(width, height, 253, 253, 253);
  const glareRes = evaluateImageQuality(overexposed, width, height, 800, 600);
  assert.equal(glareRes.overallStatus, 'fail');
  assert.equal(glareRes.checks.glareOk, false);
  assert.ok(glareRes.glarePercent > 95);
});

test('compareImageBuffers yields SSIM ~ 1.0 and 0 indications for identical images', () => {
  const width = 96;
  const height = 64;
  const ref = createTexturedBladeBuffer(width, height);
  const cap = new Uint8ClampedArray(ref);

  const { analysis } = compareImageBuffers(ref, cap, width, height);
  assert.equal(analysis.ssimScore, 1);
  assert.equal(analysis.indications.length, 0);
  assert.equal(analysis.changedPixelPercent, 0);
});

test('compareImageBuffers detects and localizes a synthetic leading-edge nick', () => {
  const width = 120;
  const height = 80;
  const ref = createTexturedBladeBuffer(width, height);
  const cap = new Uint8ClampedArray(ref);

  // Inject dark high-contrast FOD nick at x in [50..65], y in [22..34]
  for (let y = 22; y <= 34; y++) {
    for (let x = 50; x <= 65; x++) {
      const idx = (y * width + x) * 4;
      cap[idx] = 12;
      cap[idx + 1] = 14;
      cap[idx + 2] = 18;
    }
  }

  const { analysis } = compareImageBuffers(ref, cap, width, height, {
    diffThreshold: 30,
    minRegionPixels: 25,
  });

  assert.ok(analysis.ssimScore < 0.99, `Expected SSIM drop, got ${analysis.ssimScore}`);
  assert.ok(analysis.indications.length >= 1, 'Expected at least 1 detected indication');
  const top = analysis.indications[0];
  assert.ok(top.bbox.x >= 0.35 && top.bbox.x <= 0.5, `Unexpected bbox.x=${top.bbox.x}`);
  assert.ok(top.bbox.y >= 0.2 && top.bbox.y <= 0.4, `Unexpected bbox.y=${top.bbox.y}`);
  assert.ok(top.pixelCount >= 100, `Expected detected nick pixels >= 100, got ${top.pixelCount}`);
});

test('computeBlockSSIM drops substantially on inverted contrast frame', () => {
  const width = 64;
  const height = 64;
  const a = rgbaToGrayscale(createTexturedBladeBuffer(width, height), width, height);
  const b = new Float32Array(a.length);
  for (let i = 0; i < a.length; i++) b[i] = 255 - a[i];

  const ssim = computeBlockSSIM(a, b, width, height);
  assert.ok(ssim < 0.5, `Expected inverted SSIM < 0.5, got ${ssim}`);
});

test('compareImageBuffers handles small translational fixture shifts without false alarms', () => {
  const width = 120;
  const height = 80;
  const ref = createTexturedBladeBuffer(width, height);
  const shifted = createSolidRgba(width, height, 42, 48, 56);

  // Shift blade by (+3, +2) pixels to simulate bench re-positioning
  for (let y = 2; y < height; y++) {
    for (let x = 3; x < width; x++) {
      const srcIdx = ((y - 2) * width + (x - 3)) * 4;
      const dstIdx = (y * width + x) * 4;
      shifted[dstIdx] = ref[srcIdx];
      shifted[dstIdx + 1] = ref[srcIdx + 1];
      shifted[dstIdx + 2] = ref[srcIdx + 2];
      shifted[dstIdx + 3] = 255;
    }
  }

  const { analysis } = compareImageBuffers(ref, shifted, width, height);
  assert.equal(analysis.indications.length, 0, 'Expected 0 false indications after translational alignment');
  assert.ok(analysis.ssimScore > 0.95, `Expected aligned SSIM > 0.95, got ${analysis.ssimScore}`);
});
