import type { DifferenceAnalysisResult, RegionKind } from '../types';
const LABELS:Record<RegionKind,string>={missing_material:'Possible missing material',added_material:'Possible added/displaced material',surface_change:'Possible surface change',unclassified_change:'Unclassified differences'};
export function RegionDetectionDetails({diff}:{diff:DifferenceAnalysisResult}){
  const r=diff.regionDetection;
  if(!r)return <p className="text-xs text-slate-400">Legacy region detection; no silhouette assessment recorded.</p>;
  const headline={material_change_candidate:'Possible material loss or displacement detected',visual_change_candidate:'Visual changes detected — review required',no_region_above_threshold:'No significant region above detection settings',inconclusive:'Inconclusive — review or retake'}[r.assessment];
  const missing=r.referenceForegroundPixels?100*r.pixelCounts.missing_material/r.referenceForegroundPixels:null;
  return <section className="space-y-2 border border-[#223047] bg-[#0b1220] p-3 text-xs">
    <h3 className="font-semibold text-slate-100">Missing or damaged region detection</h3>
    <p className={r.assessment==='no_region_above_threshold'?'text-sky-300':'text-amber-300'}>{headline}</p>
    <p className="text-slate-400">Silhouette: {r.silhouetteStatus==='usable'?'usable under current background checks':'inconclusive — no material-loss conclusion'}</p>
    <div className="grid grid-cols-2 gap-x-3 gap-y-1 font-mono text-[11px] text-slate-300">
      {(Object.keys(LABELS) as RegionKind[]).map(kind=><div key={kind} className="contents"><span>{LABELS[kind]}</span><span className="text-right">{r.counts[kind]} regions · {r.pixelCounts[kind].toLocaleString()} px</span></div>)}
      <span>Shared reference silhouette</span><span className="text-right">{r.referenceForegroundPixels?.toLocaleString()??'Unavailable'} px</span>
      <span>Estimated missing fraction</span><span className="text-right">{missing===null?'Unavailable':missing.toFixed(2)+'% of visible reference silhouette'}</span>
      <span>Visible silhouette (ref/capture)</span><span className="text-right">{r.referenceVisiblePercent??'—'}% / {r.captureVisiblePercent??'—'}%</span>
      <span>Suppressed candidate pixels</span><span className="text-right">{r.suppressedCandidatePixels.toLocaleString()} px</span>
      <span>Reported regions</span><span className="text-right">{r.displayedRegions} of {r.totalRegions}</span>
    </div>
    {r.reasons.length>0&&<ul className="list-disc space-y-1 pl-4 text-amber-200">{r.reasons.map(reason=><li key={reason}>{reason}</li>)}</ul>}
    {diff.indications.some(i=>i.regionKind==='missing_material'&&i.touchesReferenceBoundary)&&<p className="text-amber-300">At least one reported missing-material candidate reaches the original blade boundary.</p>}
    <p className="text-slate-400">Use the same fixed camera and plain contrasting background. Region counts and areas are image-space estimates; thin or low-contrast damage may be missed. No result certifies the component as intact or airworthy.</p>
  </section>;
}
