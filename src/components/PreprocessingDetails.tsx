import type { DifferenceAnalysisResult } from '../types';

export function PreprocessingDetails({ diff, referenceUrl, captureUrl, alignedCaptureUrl, showBoxes = false }: {
  diff: DifferenceAnalysisResult;
  referenceUrl?: string;
  captureUrl?: string;
  alignedCaptureUrl?: string;
  showBoxes?: boolean;
}) {
  const info = diff.preprocessing;
  const alignment = diff.alignment;
  if (!info) return <p className="text-xs text-slate-400">Legacy comparison: fixed-size stretched frame; no preprocessing metadata.</p>;
  return (
    <details className="space-y-2 border border-[#223047] bg-[#0b1220] p-3 text-xs" open={showBoxes || undefined}>
      <summary className="cursor-pointer font-medium text-slate-200">Image preprocessing · {info.width} × {info.height} px</summary>
      <div className="grid grid-cols-2 gap-2 text-slate-300">
        <div>Reference: {info.referenceOriginal.width} × {info.referenceOriginal.height}</div>
        <div>Capture: {info.captureOriginal.width} × {info.captureOriginal.height}</div>
        <div>Aspect mismatch: {info.aspectMismatchPercent}%</div>
        <div>Profile: {info.profile}</div>
      </div>
      <p className="text-slate-400">Aspect-preserving resize, small edge extension when required, and mild luminance noise reduction. Original images and optical quality measurements remain unchanged.</p>
      {alignment ? <div className="space-y-2 border border-emerald-500/30 bg-emerald-950/20 p-2">
        <div className="font-semibold text-emerald-300">Rigid alignment accepted</div>
        <div className="grid grid-cols-2 gap-1 font-mono text-slate-300">
          <span>Translation: {alignment.shiftX}, {alignment.shiftY} px</span>
          <span>Rotation: {alignment.rotationDegrees}°</span>
          <span>Match score: {(alignment.matchScore * 100).toFixed(1)}%</span>
          <span>Distinctness: {(alignment.uniquenessGap * 100).toFixed(1)} pts</span>
          <span>Shared area: {alignment.overlapPercent}%</span>
          <span>Matched features: {alignment.matchedFeaturePercent}%</span>
        </div>
        <p className="text-slate-400">Transform maps reference coordinates to capture coordinates. Scores are heuristic, not probabilities; unobserved borders are excluded from comparison.</p>
      </div> : <p className="text-slate-400">Legacy translation registration; no recorded alignment confidence.</p>}
      {referenceUrl && captureUrl && <div className="grid grid-cols-2 gap-2">
        <div><p className="mb-1 text-slate-400">Prepared reference{showBoxes && alignment ? ' · indication coordinates' : ''}</p>
          <div className="relative border border-[#223047]">
            <img src={referenceUrl} alt="Preprocessed reference image" className="block h-auto w-full" />
            {showBoxes && alignment && diff.indications.map(ind => <div key={ind.id} className="pointer-events-none absolute border-2 border-amber-400" style={{ left: ind.bbox.x * 100 + '%', top: ind.bbox.y * 100 + '%', width: ind.bbox.width * 100 + '%', height: ind.bbox.height * 100 + '%' }}><span className="bg-[#080d16] text-[10px] text-amber-300">{ind.id}</span></div>)}
          </div>
        </div>
        <div><p className="mb-1 text-slate-400">Prepared capture (before alignment)</p><div className="relative"><img src={captureUrl} alt="Preprocessed inspection photograph" className="block h-auto w-full border border-[#223047]" />
          {showBoxes && !alignment && diff.indications.map(ind => <div key={ind.id} className="pointer-events-none absolute border-2 border-amber-400" style={{ left: ind.bbox.x * 100 + '%', top: ind.bbox.y * 100 + '%', width: ind.bbox.width * 100 + '%', height: ind.bbox.height * 100 + '%' }}><span className="bg-[#080d16] text-[10px] text-amber-300">{ind.id}</span></div>)}
        </div></div>
      </div>}
      {alignedCaptureUrl && alignment && <div>
        <p className="mb-1 text-slate-400">Aligned capture · reference coordinate frame (transparent outside shared area)</p>
        <div className="relative border border-[#223047] bg-[#080d16]">
          <img src={alignedCaptureUrl} alt="Registered inspection image with unavailable borders excluded" className="block h-auto w-full" />
          {showBoxes && diff.indications.map(ind => <div key={ind.id} className="pointer-events-none absolute border-2 border-amber-400" style={{ left: ind.bbox.x * 100 + '%', top: ind.bbox.y * 100 + '%', width: ind.bbox.width * 100 + '%', height: ind.bbox.height * 100 + '%' }}><span className="bg-[#080d16] text-[10px] text-amber-300">{ind.id}</span></div>)}
        </div>
      </div>}
      <p className="text-slate-400">Experimental analysis: small or subtle differences may be affected by resampling and filtering. Review original evidence.</p>
    </details>
  );
}
