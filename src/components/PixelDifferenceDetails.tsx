import type { DifferenceAnalysisResult } from '../types';

export function PixelDifferenceDetails({ diff }: { diff: DifferenceAnalysisResult }) {
  const metric = diff.pixelDifference;
  if (!metric) return <p className="text-xs text-slate-400">Legacy pixel comparison; detailed direct-pixel metrics were not recorded.</p>;
  const illumination=metric.illumination;
  const warning=illumination.status==='unreliable'||illumination.status==='out_of_range';
  const status={
    not_needed:'No brightness correction needed',
    applied:'Global brightness correction applied',
    unreliable:'Inconsistent or insufficient lighting samples — correction withheld',
    out_of_range:'Brightness difference exceeds correction limit — correction withheld',
  }[illumination.status];
  return <section className="space-y-2 border border-[#223047] bg-[#0b1220] p-3 text-xs">
    <h3 className="font-semibold text-slate-100">Direct pixel comparison</h3>
    <div className="grid grid-cols-2 gap-x-3 gap-y-1 font-mono text-[11px] text-slate-300">
      <span>Compared pixels</span><span className="text-right">{metric.comparedPixelCount.toLocaleString()} ({metric.comparedFramePercent}%)</span>
      <span>Changed pixels</span><span className="text-right">{metric.changedPixelCount.toLocaleString()} ({diff.changedPixelPercent}%)</span>
      <span>Delta threshold</span><span className="text-right">{diff.thresholdUsed}/255</span>
      <span>Region candidates</span><span className="text-right">{metric.regionCandidatePixelCount.toLocaleString()} px</span>
      <span>Raw → corrected SSIM</span><span className="text-right">{(metric.rawSsim*100).toFixed(2)}% → {(diff.ssimScore*100).toFixed(2)}%</span>
      <span>Raw → corrected luma MAE</span><span className="text-right">{metric.rawLuminanceMae} → {metric.correctedLuminanceMae}</span>
      <span>Corrected luma RMSE</span><span className="text-right">{metric.correctedLuminanceRmse}</span>
      <span>95th percentile luma delta</span><span className="text-right">{metric.correctedLuminanceP95}</span>
      <span>Mean signed luma delta</span><span className="text-right">{metric.meanSignedLuminanceDelta}</span>
      <span>Mean chroma / edge delta</span><span className="text-right">{metric.meanChromaDelta} / {metric.meanEdgeDelta}</span>
    </div>
    <div className={`border p-2 ${warning?'border-amber-500/40 bg-amber-950/20 text-amber-200':'border-[#223047] text-slate-300'}`}>
      <p className="font-medium">{status}</p>
      <p className="mt-1">Estimated offset {illumination.estimatedOffset}, applied {illumination.appliedOffset} / 255 · {illumination.eligibleTileCount}/16 tiles · {illumination.agreementPercent}% tile agreement.</p>
      {warning && <p className="mt-1">Review original evidence and consider retaking under consistent lighting. Real widespread surface changes can also cause disagreement.</p>}
    </div>
    <p className="text-slate-400">Pixel scores combine corresponding luminance, chroma and gradient changes. Candidate regions use a separate local smoothing step. Unobserved borders are excluded; these are image-space measurements, not physical defect sizes or certification results.</p>
  </section>;
}
