import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectImageBytes } from '../src/utils/imageValidation';
import { createDirectHeatmap, deltaColor } from '../src/utils/differenceHeatmap';
import { resolveEvidence, sameResolution } from '../src/utils/evidenceResolution';
import { computeComponentCoverage } from '../src/utils/coverageMath';
import type { ComponentRecord, InspectionRecord, DefectClassificationSummary, FollowUpComparison, DifferenceAnalysisResult, ImageQualityMetrics } from '../src/types';

test('image container rejects unsupported and truncated payloads', () => {
  assert.throws(() => inspectImageBytes(new Uint8Array(32)), /Unsupported image signature/);
  assert.throws(() => inspectImageBytes(new Uint8Array(0)), /Choose a non-empty/);
  const png = Uint8Array.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,0,0,0,13,73,72,68,82]);
  assert.throws(() => inspectImageBytes(png), /PNG/);
});

test('heatmap preserves masked pixels and fixed intensity bins', () => {
  const result = createDirectHeatmap(new Float32Array([0,64,128,255]),new Uint8Array([1,1,0,1]),2,2);
  assert.deepEqual(result.summary.bins,[1,1,0,1]);
  assert.equal(result.summary.validPixelCount,3);
  assert.equal(result.summary.maskedPixelCount,1);
  assert.deepEqual(Array.from(result.rgba.slice(8,12)),[0,0,0,0]);
  assert.deepEqual(deltaColor(0),[13,24,55]);
  assert.deepEqual(deltaColor(255),[221,54,58]);
});

function classification(demoClass: DefectClassificationSummary['demoClass'], confidence: DefectClassificationSummary['confidence']='high'):DefectClassificationSummary {
  return {
    profile:'rule-classifier-v1', demoClass, confidence, calibration:'unvalidated_heuristic',
    finding:demoClass==='intact_candidate'?'no_damage_indicated':demoClass==='damaged_candidate'?'suspected_missing_material':'inconclusive',
    reasons:[], referenceQuality:'pass', captureQuality:'pass',
    thresholds:{minimumMaterialPixels:12,minimumSurfacePixels:12},
    significantCandidates:{missingMaterial:demoClass==='damaged_candidate',addedMaterial:false,surfaceChange:false},regionClasses:[],
  };
}
// Only classification is read by the resolver; other fields are deliberately not fabricated.
function comparison(c:DefectClassificationSummary):FollowUpComparison {
  return {photoId:'followup-1',status:'completed',diff:{classification:c} as DifferenceAnalysisResult,quality:{} as ImageQualityMetrics,referenceQuality:{} as ImageQualityMetrics};
}
test('high-agreement primary remains a candidate, not an approval', () => {
  const outcome=resolveEvidence(classification('intact_candidate'),[]);
  assert.equal(outcome.status,'single_view_candidate');
  assert.equal(outcome.requiresRetake,false);
  assert.equal(outcome.demoClass,'intact_candidate');
  assert.equal(sameResolution(outcome,{...outcome,requiresRetake:true}),false);
});
test('weak primary, duplicate or failed follow-up cannot become corroboration', () => {
  assert.equal(resolveEvidence(classification('intact_candidate','low'),[]).requiresRetake,true);
  for (const status of ['duplicate','failed'] as const) {
    const outcome=resolveEvidence(classification('intact_candidate'),[{photoId:'f',status,reason:'fixture'}]);
    assert.equal(outcome.requiresRetake,true);
    assert.equal(outcome.demoClass,'inconclusive');
  }
});
test('independent agreement and disagreement are distinguished', () => {
  const intact=classification('intact_candidate');
  assert.equal(resolveEvidence(intact,[comparison(intact)]).status,'corroborated_candidate');
  const conflict=resolveEvidence(intact,[comparison(classification('damaged_candidate'))]);
  assert.equal(conflict.status,'conflicting');
  assert.equal(conflict.requiresRetake,true);
  assert.equal(conflict.demoClass,'inconclusive');
});
test('replacement blade does not inherit approval of a removed blade', () => {
  // The coverage function only reads these component/inspection identity fields.
  const component={id:1,engineId:2,bladeCount:3,activeBladeIds:{1:101}} as ComponentRecord;
  const removed={id:100,componentId:1,engineId:2,bladeIndex:1,bladeId:99,createdAt:'2026-01-02T00:00:00.000Z',status:'approved',indicationsCount:0} as InspectionRecord;
  const before=computeComponentCoverage(component,[removed]);
  assert.equal(before.inspectedBlades,0);
  assert.equal(before.slots[0].state,'uninspected');
  const pending={...removed,id:101,bladeId:101,status:'pending_review' as const,indicationsCount:1};
  const after=computeComponentCoverage(component,[pending,removed]);
  assert.equal(after.inspectedBlades,1);
  assert.equal(after.approvedBlades,0);
  assert.equal(after.slots[0].state,'indication');
  assert.equal(after.slots[1].state,'uninspected');
  assert.equal(after.coveragePercent,33.3);
});
