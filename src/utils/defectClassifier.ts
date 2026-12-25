import type { CandidateDefectType, DefectClassificationSummary, DifferenceAnalysisResult, ImageQualityMetrics, DetectedIndication } from '../types';

/** Experimental controlled-fixture rules; not a trained model or certified NDT.
 * Keep thresholds versioned and intentionally conservative for the no-damage result.
 */
const REFERENCE_FRACTION_MATERIAL=0.005;
const REFERENCE_FRACTION_SURFACE=0.003;
const MIN_PIXELS=32;
const STRONG_ALIGNMENT={matchScore:0.72,uniquenessGap:0.035,matchedFeatures:60,overlap:90,visible:95};
const CLEAN={maxThreshold:48,maxMinRegion:36,maxChangedPercent:0.25,maxRawMae:14,maxCorrectedMae:7,minRawSsim:0.9,minCorrectedSsim:0.94};

function regionType(ind:DetectedIndication):CandidateDefectType{
  switch(ind.regionKind){
    case 'missing_material':return ind.touchesReferenceBoundary?'boundary_material_loss':'internal_material_loss';
    case 'added_material':return 'material_displacement';
    case 'surface_change':return 'surface_change';
    default:return 'unclassified';
  }
}

export function classifyDefect(diff:DifferenceAnalysisResult,referenceQuality:ImageQualityMetrics,captureQuality:ImageQualityMetrics):DefectClassificationSummary {
  const a=diff.alignment,p=diff.pixelDifference,r=diff.regionDetection;
  const minimumMaterialPixels=Math.max(MIN_PIXELS,Math.ceil((r?.referenceForegroundPixels??0)*REFERENCE_FRACTION_MATERIAL));
  const minimumSurfacePixels=Math.max(MIN_PIXELS,Math.ceil((r?.referenceForegroundPixels??0)*REFERENCE_FRACTION_SURFACE));
  const significantCandidates={
    missingMaterial:!!r&&r.counts.missing_material>0&&r.pixelCounts.missing_material>=minimumMaterialPixels,
    addedMaterial:!!r&&r.counts.added_material>0&&r.pixelCounts.added_material>=minimumMaterialPixels,
    surfaceChange:!!r&&r.counts.surface_change>0&&r.pixelCounts.surface_change>=minimumSurfacePixels,
  };
  const regionClasses=diff.indications.map(ind=>({indicationId:ind.id,type:regionType(ind)}));
  const result:DefectClassificationSummary={profile:'rule-classifier-v1',demoClass:'inconclusive',finding:'inconclusive',confidence:'low',calibration:'unvalidated_heuristic',reasons:[],
    referenceQuality:referenceQuality.overallStatus,captureQuality:captureQuality.overallStatus,thresholds:{minimumMaterialPixels,minimumSurfacePixels},significantCandidates,regionClasses};
  const reasons=result.reasons;
  if(!a||!p||!r||a.status!=='accepted'){reasons.push('Current accepted registration, direct pixel measurements and region summary are required.');return result;}
  const failed=referenceQuality.overallStatus==='fail'||captureQuality.overallStatus==='fail';
  const warned=referenceQuality.overallStatus==='warning'||captureQuality.overallStatus==='warning';
  const uncertainLighting=p.illumination.status==='unreliable'||p.illumination.status==='out_of_range';
  const strongAlignment=a.matchScore>=STRONG_ALIGNMENT.matchScore&&a.uniquenessGap>=STRONG_ALIGNMENT.uniquenessGap&&a.matchedFeaturePercent>=STRONG_ALIGNMENT.matchedFeatures&&a.overlapPercent>=STRONG_ALIGNMENT.overlap&&
    (r.referenceVisiblePercent??0)>=STRONG_ALIGNMENT.visible&&(r.captureVisiblePercent??0)>=STRONG_ALIGNMENT.visible;
  if(failed)reasons.push('Optical quality failed; retake the affected photograph.');
  if(r.silhouetteStatus!=='usable')reasons.push('Blade silhouette is inconclusive; use a plain contrasting background and complete blade framing.');
  if(uncertainLighting)reasons.push('Lighting consistency is insufficient for classification; repeat with fixed diffuse lighting.');
  if(failed||r.silhouetteStatus!=='usable'||uncertainLighting){
    if(r.totalRegions>0)reasons.push('Visual candidate regions are retained for manual review, but their cause is unresolved.');
    return result;
  }
  const named=Number(significantCandidates.missingMaterial)+Number(significantCandidates.addedMaterial)+Number(significantCandidates.surfaceChange);
  const unresolved=r.counts.unclassified_change>0||r.suppressedCandidatePixels>=p.minRegionPixels||
    (r.counts.missing_material>0&&!significantCandidates.missingMaterial)||(r.counts.added_material>0&&!significantCandidates.addedMaterial)||(r.counts.surface_change>0&&!significantCandidates.surfaceChange);
  if(named>0){
    result.demoClass='damaged_candidate';
    result.finding=named>1?'mixed_visual_changes':significantCandidates.missingMaterial?'suspected_missing_material':significantCandidates.addedMaterial?'suspected_displaced_material':'suspected_surface_change';
    result.confidence=!warned&&strongAlignment&&!unresolved?'high':'moderate';
    if(significantCandidates.missingMaterial)reasons.push(`Missing-material candidate area ${r.pixelCounts.missing_material} px meets the rule minimum of ${minimumMaterialPixels} px.`);
    if(significantCandidates.addedMaterial)reasons.push(`Added or displaced-material candidate area ${r.pixelCounts.added_material} px meets the rule minimum of ${minimumMaterialPixels} px.`);
    if(significantCandidates.surfaceChange)reasons.push(`Surface-change candidate area ${r.pixelCounts.surface_change} px meets the rule minimum of ${minimumSurfacePixels} px.`);
    if(significantCandidates.missingMaterial&&significantCandidates.addedMaterial)reasons.push('Both loss and addition are indicated; possible movement or framing ambiguity must be reviewed.');
    if(warned)reasons.push('An optical quality warning reduces rule-based confidence.');
    if(!strongAlignment)reasons.push('Registration is accepted but not within the stronger confidence criteria.');
    if(unresolved)reasons.push('Other unresolved or suppressed changes reduce confidence.');
    return result;
  }
  // No known candidate is not enough to infer intact condition.
  if(r.totalRegions>0)reasons.push('Reported regions remain below category rules or are unclassified.');
  if(r.assessment!=='no_region_above_threshold'||r.suppressedCandidatePixels>=p.minRegionPixels)reasons.push('Region detection remains inconclusive or significant candidate pixels were suppressed.');
  if(warned)reasons.push('An optical quality warning prevents an intact candidate result.');
  if(!strongAlignment)reasons.push('Alignment or visible coverage does not meet stronger intact-candidate criteria.');
  if(diff.thresholdUsed>CLEAN.maxThreshold||p.minRegionPixels>CLEAN.maxMinRegion)reasons.push('Detection settings are too insensitive to support an intact candidate result.');
  if(diff.changedPixelPercent>CLEAN.maxChangedPercent||p.rawLuminanceMae>CLEAN.maxRawMae||p.correctedLuminanceMae>CLEAN.maxCorrectedMae||p.rawSsim<CLEAN.minRawSsim||diff.ssimScore<CLEAN.minCorrectedSsim)reasons.push('Residual image differences exceed the conservative no-change criteria.');
  if(reasons.length===0){
    result.demoClass='intact_candidate';result.finding='no_damage_indicated';result.confidence='high';
    reasons.push('Both photos passed optical screening; alignment, silhouette and lighting criteria agree.');
    reasons.push('No reportable regions and residual visual differences are within the experimental no-change thresholds.');
  }
  return result;
}

/** Re-evaluate the deterministic rules on the submitted measurements.
 * This verifies decision consistency, not measurement accuracy or airworthiness.
 */
export function isConsistentClassification(diff:DifferenceAnalysisResult,referenceQuality:ImageQualityMetrics,captureQuality:ImageQualityMetrics){
  if(!diff?.classification||diff.classification.profile!=='rule-classifier-v1')return false;
  try{
    const expected=classifyDefect(diff,referenceQuality,captureQuality);
    const actual=diff.classification;
    return actual.demoClass===expected.demoClass&&actual.finding===expected.finding&&actual.confidence===expected.confidence&&actual.calibration===expected.calibration&&
      actual.referenceQuality===expected.referenceQuality&&actual.captureQuality===expected.captureQuality&&
      actual.thresholds?.minimumMaterialPixels===expected.thresholds.minimumMaterialPixels&&actual.thresholds?.minimumSurfacePixels===expected.thresholds.minimumSurfacePixels&&
      actual.significantCandidates?.missingMaterial===expected.significantCandidates.missingMaterial&&actual.significantCandidates?.addedMaterial===expected.significantCandidates.addedMaterial&&actual.significantCandidates?.surfaceChange===expected.significantCandidates.surfaceChange&&
      Array.isArray(actual.reasons)&&actual.reasons.length===expected.reasons.length&&actual.reasons.every((v,i)=>v===expected.reasons[i])&&
      Array.isArray(actual.regionClasses)&&actual.regionClasses.length===expected.regionClasses.length&&actual.regionClasses.every((v,i)=>v?.indicationId===expected.regionClasses[i].indicationId&&v.type===expected.regionClasses[i].type);
  }catch{return false;}
}
