import type { CandidateDefectType, DefectClassificationSummary } from '../types';

const FINDINGS:Record<DefectClassificationSummary['finding'],string>={
  no_damage_indicated:'No damage indicated within current image criteria',
  suspected_missing_material:'Suspected missing or broken material',
  suspected_displaced_material:'Suspected added or displaced material',
  suspected_surface_change:'Suspected surface change',
  mixed_visual_changes:'Multiple visual change categories',
  inconclusive:'Evidence is insufficient or ambiguous',
};
const REGION_LABELS:Record<CandidateDefectType,string>={
  boundary_material_loss:'Possible broken edge / material loss',
  internal_material_loss:'Possible internal material loss',
  material_displacement:'Possible displacement or addition',
  surface_change:'Possible surface change',
  unclassified:'Unclassified visual change',
};
export function DefectClassificationCard({classification,recorded=false}:{classification?:DefectClassificationSummary;recorded?:boolean}){
  if(!classification)return <p className="text-xs text-slate-400">Legacy comparison; no rule-based classification recorded.</p>;
  const c=classification;
  const label=c.demoClass==='intact_candidate'?'Intact candidate':c.demoClass==='damaged_candidate'?'Damaged candidate':'Inconclusive';
  return <section className="space-y-3 border border-[#223047] bg-[#0b1220] p-3 text-xs">
    <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold text-slate-100">Experimental defect classification</h3><span className="text-slate-400">{recorded?'Recorded rules':'Current rules'} · {c.profile}</span></div>
    <div className={`space-y-1 border p-3 ${c.demoClass==='intact_candidate'?'border-sky-500/40 bg-sky-950/20 text-sky-200':'border-amber-500/40 bg-amber-950/20 text-amber-200'}`}>
      <p className="text-base font-semibold">{label}</p>
      <p>{FINDINGS[c.finding]}</p>
      <p className="text-[11px]">Rule agreement: <strong className="capitalize">{c.confidence}</strong> · not a calibrated probability</p>
    </div>
    <div>
      <p className="mb-1 font-medium text-slate-200">Decision basis</p>
      <ul className="list-disc space-y-1 pl-4 text-slate-300">{c.reasons.map((reason,index)=><li key={index}>{reason}</li>)}</ul>
    </div>
    {c.regionClasses.length>0&&<details className="space-y-1 border border-[#223047] p-2"><summary className="cursor-pointer text-slate-200">Reported region categories ({c.regionClasses.length})</summary>{c.regionClasses.map(region=><p key={region.indicationId} className="font-mono text-[11px] text-slate-300">{region.indicationId} · {REGION_LABELS[region.type]}</p>)}</details>}
    <div className="grid grid-cols-2 gap-1 text-[11px] text-slate-400"><span>Material-area rule: {c.thresholds.minimumMaterialPixels} px</span><span>Surface-area rule: {c.thresholds.minimumSurfacePixels} px</span><span>Reference quality: {c.referenceQuality}</span><span>Capture quality: {c.captureQuality}</span></div>
    <p className="text-slate-400">Unvalidated, rule-based prototype; not a trained model or certified defect diagnosis. Intact candidate does not establish safety. Manual inspector review is always required.</p>
  </section>;
}
