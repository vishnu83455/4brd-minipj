import { useEffect, useState } from 'react';
import type { CaptureSessionController } from './CaptureSessionGallery';
import type { DefectClassificationSummary, DifferenceAnalysisResult, EvidenceResolution, FollowUpComparison, InspectionFollowUp, ArchivedInspectionPhoto } from '../types';
import { runFullVisualComparison } from '../utils/imagePipeline';
import { resolveEvidence } from '../utils/evidenceResolution';
import { DefectClassificationCard } from './DefectClassificationCard';

export function useFollowUpReview(session:CaptureSessionController,reference:string,primaryDiff:DifferenceAnalysisResult|null,threshold:number,minRegionPixels:number){
  const primary=session.primary;
  const candidates=primary?session.photos.filter(p=>p.id!==primary.id&&p.angle===primary.angle):[];
  const key=JSON.stringify([primary?.id,primary?.revision,primary?.angle,threshold,minRegionPixels,candidates.map(p=>[p.id,p.revision,p.angle])]);
  const [state,setState]=useState<{key:string;reference:string;primaryDiff:DifferenceAnalysisResult;entries:FollowUpComparison[];pending:boolean}|null>(null);
  const current=state&&state.key===key&&state.reference===reference&&state.primaryDiff===primaryDiff?state:null;
  const entries=candidates.length?(current?.entries??[]):[];
  const pending=!!primaryDiff&&candidates.length>0&&(!current||current.pending);
  const decision=primaryDiff&&!pending?resolveEvidence(primaryDiff.classification,entries):null;
  useEffect(()=>{
    if(!primaryDiff||!primary||!reference||!candidates.length)return;
    let cancelled=false;
    const exactPrimary=primaryDiff;
    const results:FollowUpComparison[]=[];
    const seen=new Set([primary.src]);
    const publish=(loading:boolean)=>{if(!cancelled)setState({key,reference,primaryDiff:exactPrimary,entries:[...results],pending:loading});};
    publish(true);
    void(async()=>{
      for(const photo of candidates){
        if(cancelled)return;
        if(seen.has(photo.src)){
          results.push({photoId:photo.id,status:'duplicate',reason:'Identical image source; acquire an independent fresh photograph.'});
        }else{
          seen.add(photo.src);
          try{
            const next=await runFullVisualComparison(reference,photo.src,{diffThreshold:threshold,minRegionPixels});
            if(next.quality.overallStatus==='fail'||next.referenceQuality.overallStatus==='fail')throw new Error('Optical quality failed; retake this photograph.');
            results.push({photoId:photo.id,status:'completed',diff:next.diff,quality:next.quality,referenceQuality:next.referenceQuality});
          }catch(error){results.push({photoId:photo.id,status:'failed',reason:(error instanceof Error?error.message:'Follow-up analysis unavailable.').slice(0,1000)});}
        }
        publish(true);
      }
      publish(false);
    })();
    return()=>{cancelled=true;};
    // Snapshot is keyed by photo identity/revision/angle and exact primary result.
  },[key,reference,primaryDiff,threshold,minRegionPixels]);
  return {entries,pending,decision,key,candidateCount:candidates.length};
}

const LABELS:Record<EvidenceResolution['status'],string>={
  single_view_candidate:'Single-view candidate',
  corroborated_candidate:'Corroborated candidate',
  retake_required:'Fresh same-angle photo required',
  conflicting:'Conflicting photographs — unresolved',
  inconclusive:'Inconclusive evidence — unresolved',
};
const CLA=(c:DefectClassificationSummary|undefined)=>c?.demoClass==='intact_candidate'?'Intact candidate':c?.demoClass==='damaged_candidate'?'Damaged candidate':'Inconclusive';

export function FollowUpReviewPanel({decision,entries,pending=false,candidateCount,primary,primaryAngle,request,onRequest,disabled=false,referralReason,onReferralChange,recorded=false,photos=[]}:{
  decision:EvidenceResolution|null;entries:FollowUpComparison[];pending?:boolean;candidateCount:number;primary?:DefectClassificationSummary;primaryAngle?:string;
  request?:boolean;onRequest?:()=>void;disabled?:boolean;referralReason?:string;onReferralChange?:(value:string)=>void;recorded?:boolean;photos?:Array<Pick<ArchivedInspectionPhoto,'id'|'angle'|'source'>>;
}){
  return <section className="space-y-3 border border-[#223047] bg-[#0b1220] p-3 text-xs">
    <h3 className="font-semibold text-slate-100">{recorded?'Recorded multi-photo review':'Ambiguity and follow-up review'}</h3>
    {pending?<p role="status" className="text-sky-300">Comparing same-angle photos… {entries.length}/{candidateCount}</p>:decision?<div className={`space-y-1 border p-2.5 ${decision.requiresRetake?'border-amber-500/40 bg-amber-950/20 text-amber-200':'border-sky-500/40 bg-sky-950/20 text-sky-200'}`}>
      <p className="font-semibold">{LABELS[decision.status]}</p>
      <p>Combined candidate: {decision.demoClass==='intact_candidate'?'Intact candidate':decision.demoClass==='damaged_candidate'?'Damaged candidate':'Unresolved'}</p>
      <p>{decision.comparedPhotoCount} completed comparison(s)</p>
      {decision.reasons.map((reason,i)=><p key={i}>{reason}</p>)}
    </div>:<p className="text-amber-300">Complete a current primary comparison first. If it fails, retake with matching framing or select a fresh same-angle primary.</p>}
    <div className="space-y-1.5 text-slate-300">
      <p className="font-mono text-[11px]">Primary{primaryAngle?' · '+primaryAngle:''}: {CLA(primary)}{primary?' · '+primary.confidence+' rule agreement':''}</p>
      {entries.map((entry,index)=><details key={entry.photoId} className="border border-[#223047] p-2">
        <summary className="cursor-pointer">Follow-up {index+1}{photos.find(p=>p.id===entry.photoId)?.source==='sample'?' · calibration sample':''} · {entry.status==='completed'?CLA(entry.diff.classification):entry.status==='duplicate'?'Duplicate — excluded':'Comparison failed'}</summary>
        <p className="mt-1 break-all font-mono text-[10px] text-slate-400">Photo ID: {entry.photoId}</p>
        {entry.status==='completed'?<DefectClassificationCard classification={entry.diff.classification} recorded={recorded}/>:<p className="mt-1 text-amber-200">{entry.reason}</p>}
      </details>)}
      <p className="text-slate-400">Only distinct photographs matching the primary angle are compared against this reference. Other views are retained for manual review; a different angle is not corroboration.</p>
    </div>
    {!recorded&&onRequest&&(request||decision?.requiresRetake||!decision)&&<div className="space-y-2 border border-amber-500/30 p-2 text-amber-200">
      <p>Retake guidance: keep the same blade identity, reference, fixture, distance, orientation and plain contrasting background. Use fixed diffuse lighting, capture a new frame, and add it without replacing the primary.</p>
      <button type="button" disabled={disabled||pending} onClick={onRequest} className="border border-amber-400 px-2.5 py-1.5 font-semibold disabled:opacity-50">Prepare fresh same-angle photo</button>
    </div>}
    {decision?.requiresRetake&&!pending&&onReferralChange&&<label className="block space-y-1 text-amber-200">If a fresh photo cannot resolve the result, record why it must be archived for manual review (minimum 10 characters).
      <textarea value={referralReason??''} onChange={e=>onReferralChange(e.target.value)} disabled={disabled} maxLength={1000} rows={3} className="block w-full border border-[#223047] bg-[#080d16] p-2 text-slate-100" placeholder="Reason for unresolved referral…"/>
    </label>}
    {recorded&&referralReason&&<p className="break-words text-amber-200">Manual-review referral: {referralReason}</p>}
    <p className="text-slate-400">This procedure cannot certify airworthiness. An unresolved record cannot be approved through the workstation.</p>
  </section>;
}

export function RecordedFollowUp({followUp,primary,photos,primaryId}:{followUp?:InspectionFollowUp;primary?:DefectClassificationSummary;photos?:ArchivedInspectionPhoto[];primaryId?:string}){
  if(!followUp)return <p className="text-xs text-slate-400">Legacy record; no multi-photo decision was archived.</p>;
  return <FollowUpReviewPanel decision={followUp.decision} entries={followUp.comparisons} candidateCount={followUp.comparisons.length} primary={primary} primaryAngle={photos?.find(p=>p.id===primaryId)?.angle} referralReason={followUp.referralReason} recorded photos={photos}/>;
}
