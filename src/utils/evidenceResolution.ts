import type { DefectClassificationSummary, EvidenceResolution, FollowUpComparison } from '../types';

/** Combine independent same-angle comparisons conservatively.
 * A new image cannot erase an ambiguous or contradictory earlier result.
 */
export function resolveEvidence(primary:DefectClassificationSummary|undefined,comparisons:FollowUpComparison[]):EvidenceResolution{
  const completed=comparisons.filter((entry):entry is Extract<FollowUpComparison,{status:'completed'}>=>entry.status==='completed');
  const classes=[primary,...completed.map(entry=>entry.diff.classification)];
  const conclusive=classes.filter((c):c is DefectClassificationSummary=>!!c&&c.demoClass!=='inconclusive');
  const result:EvidenceResolution={profile:'multi-view-review-v1',status:'retake_required',demoClass:'inconclusive',requiresRetake:true,comparedPhotoCount:primary?1+completed.length:completed.length,reasons:[]};
  if(!primary){result.reasons.push('The primary photograph has no current classification. Reposition or replace it before archiving.');return result;}
  if(conclusive.some(c=>c.demoClass!==conclusive[0]?.demoClass||c.finding!==conclusive[0]?.finding)){
    result.status='conflicting';result.reasons.push('Same-angle photographs disagree on the candidate condition or finding. No combined condition is assigned.');return result;
  }
  if(comparisons.some(entry=>entry.status==='failed'))result.reasons.push('At least one same-angle follow-up could not be compared. Retake with matching framing and quality.');
  if(comparisons.some(entry=>entry.status==='duplicate'))result.reasons.push('Duplicate photograph detected; it is not independent corroboration. Acquire a fresh frame.');
  if(classes.some(c=>!c||c.demoClass==='inconclusive'))result.reasons.push('At least one compared view remains inconclusive. Preserve the evidence and retake or refer for manual review.');
  if(result.reasons.length){result.status=completed.length?'inconclusive':'retake_required';return result;}
  if(!comparisons.length){
    if(primary.confidence==='high'&&primary.demoClass!=='inconclusive'){
      result.status='single_view_candidate';result.demoClass=primary.demoClass;result.requiresRetake=false;
      result.reasons.push('Primary classification has strong rule agreement; an additional same-angle photograph is optional. Manual review is still required.');
    }else result.reasons.push('Primary classification lacks strong rule agreement. Acquire a fresh photograph of the same angle for corroboration.');
    return result;
  }
  if(conclusive.length>=2&&conclusive.some(c=>c.confidence==='high')){
    result.status='corroborated_candidate';result.demoClass=primary.demoClass;result.requiresRetake=false;
    result.reasons.push('Independent same-angle comparisons agree on the candidate condition and finding, including at least one strong rule result. Manual review is still required.');
  }else result.reasons.push('Same-angle comparisons do not yet provide strong corroboration. Acquire another photograph or refer for manual review.');
  return result;
}
export function sameResolution(actual:unknown,expected:EvidenceResolution){
  if(!actual||typeof actual!=='object')return false;
  const a=actual as EvidenceResolution;
  return a.profile===expected.profile&&a.status===expected.status&&a.demoClass===expected.demoClass&&a.requiresRetake===expected.requiresRetake&&a.comparedPhotoCount===expected.comparedPhotoCount&&Array.isArray(a.reasons)&&a.reasons.length===expected.reasons.length&&a.reasons.every((reason,i)=>reason===expected.reasons[i]);
}
