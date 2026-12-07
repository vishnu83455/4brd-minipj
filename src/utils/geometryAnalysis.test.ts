import test from 'node:test';
import assert from 'node:assert/strict';
import { deviationMmToRgb, generateBladePointCloudComparison } from './geometryAnalysis';
import { computeComponentCoverage } from './coverageMath';
import type { ComponentRecord, InspectionRecord } from '../types';

test('nominal 3D blade point cloud remains strictly inside ±0.15 mm tolerance', () => {
  const { points, summary } = generateBladePointCloudComparison('nominal', 0.15);
  assert.equal(points.length, summary.pointCount);
  assert.ok(summary.maxAbsDeviationMm < 0.05, `Expected nominal max dev < 0.05 mm, got ${summary.maxAbsDeviationMm}`);
  assert.equal(summary.outOfTolerancePercent, 0);
});

test('leading_edge_nick 3D blade point cloud reports negative recess exceeding tolerance', () => {
  const { summary } = generateBladePointCloudComparison('leading_edge_nick', 0.15);
  assert.ok(summary.maxNegativeMm < -0.45, `Expected deep recess < -0.45 mm, got ${summary.maxNegativeMm}`);
  assert.ok(summary.outOfTolerancePercent > 1.5, `Expected >1.5% out-of-tolerance points, got ${summary.outOfTolerancePercent}`);
});

test('deviationMmToRgb maps negative recess to blue channel dominance and positive warp to warm red', () => {
  const [rNeg, , bNeg] = deviationMmToRgb(-0.5, 0.15);
  const [rPos, , bPos] = deviationMmToRgb(0.5, 0.15);
  assert.ok(bNeg > rNeg, 'Expected negative recess to be blue-dominant');
  assert.ok(rPos > bPos, 'Expected positive protrusion to be red/amber-dominant');
});

test('computeComponentCoverage tracks inspected slots, indications, and percentage accurately', () => {
  const component: ComponentRecord = {
    id: 5,
    engineId: 1,
    componentCode: 'HPT-STG1-014',
    name: 'HPT Stage 1 Blade Set',
    section: 'hpt',
    partNumber: 'PN-1',
    bladeCount: 10,
    inspectionIntervalHrs: 150,
    materialSpec: 'CMSX-4',
    referenceImageUrl: '/src/assets/images/test.jpg',
    status: 'in_progress',
    createdAt: '2026-12-01T00:00:00.000Z',
  };

  const baseInspection = (bladeIndex: number, status: InspectionRecord['status'], indicationsCount: number): InspectionRecord => ({
    id: bladeIndex,
    recordCode: `INS-${bladeIndex}`,
    engineId: 1,
    engineSerial: 'ENG-1',
    engineModel: 'TF-2S',
    componentId: 5,
    componentCode: 'HPT-STG1-014',
    componentName: 'HPT Stage 1 Blade Set',
    componentSection: 'hpt',
    serialNumber: `B-${bladeIndex}`,
    bladeIndex,
    inspectionType: 'Blade Visual Inspection',
    technicianName: 'Tech',
    referenceImageUrl: '/ref.jpg',
    capturedImageUrl: '/cap.jpg',
    metadata: {
      shift: 'A',
      lightingCondition: 'Diffuse',
      captureSource: 'calibration_sample',
      magnification: '1x',
      cameraStationId: 'CAM1',
      workOrderRef: 'WO1',
      technicianNotes: '',
    },
    qualityMetrics: {
      width: 800,
      height: 600,
      sharpnessVariance: 200,
      meanBrightness: 120,
      contrastStdDev: 40,
      glarePercent: 0.2,
      underexposedPercent: 0.1,
      overallStatus: 'pass',
      checks: { resolutionOk: true, sharpnessOk: true, brightnessOk: true, contrastOk: true, glareOk: true },
      notes: [],
    },
    diffAnalysis: {
      ssimScore: 0.99,
      meanAbsDiff: 2,
      maxAbsDiff: 10,
      changedPixelPercent: 0,
      edgeDiffScore: 0,
      thresholdUsed: 34,
      indications: [],
      analyzedWidth: 320,
      analyzedHeight: 240,
    },
    geometryDeviation: {
      pointCount: 100,
      toleranceMm: 0.15,
      rmsDeviationMm: 0.02,
      maxPositiveMm: 0.03,
      maxNegativeMm: -0.02,
      maxAbsDeviationMm: 0.03,
      outOfTolerancePercent: 0,
      profileNote: 'Nominal',
      defectProfile: 'nominal',
    },
    indicationsCount,
    maxDeviationMm: 0.03,
    status,
    reviewNotes: '',
    reviewedBy: null,
    reviewedAt: null,
    createdAt: '2026-12-05T10:00:00.000Z',
  });

  const cov = computeComponentCoverage(component, [
    baseInspection(1, 'approved', 0),
    baseInspection(2, 'pending_review', 2),
    baseInspection(3, 'hold', 1),
  ]);

  assert.equal(cov.inspectedBlades, 3);
  assert.equal(cov.coveragePercent, 30);
  assert.equal(cov.approvedBlades, 1);
  assert.equal(cov.indicationBlades, 2);
  assert.equal(cov.slots[0].state, 'approved');
  assert.equal(cov.slots[1].state, 'indication');
  assert.equal(cov.slots[2].state, 'hold');
  assert.equal(cov.slots[3].state, 'uninspected');
});
