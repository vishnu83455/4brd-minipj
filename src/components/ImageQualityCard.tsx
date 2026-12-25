import type { ImageQualityMetrics } from '../types';

export function ImageQualityCard({ title, quality }: { title: string; quality: ImageQualityMetrics }) {
  const status = quality.overallStatus;
  const tones = { pass: 'text-emerald-400', warning: 'text-amber-300', fail: 'text-rose-400' };
  const limits = quality.limits;
  const metrics: Array<{ label: string; value: string; ok: boolean | undefined; target?: string }> = [
    { label: 'Native resolution', value: `${quality.width} × ${quality.height} px`, ok: quality.checks.resolutionOk, target: limits && `Long / short side ≥ ${limits.minWidth} / ${limits.minHeight} px` },
    { label: 'Laplacian sharpness', value: String(quality.sharpnessVariance), ok: quality.checks.sharpnessOk, target: limits && `≥ ${limits.minSharpnessVariance}` },
    { label: 'Mean brightness', value: `${quality.meanBrightness}/255`, ok: quality.checks.brightnessOk, target: limits && `${limits.minBrightness}–${limits.maxBrightness}` },
    { label: 'Contrast (std. dev.)', value: String(quality.contrastStdDev), ok: quality.checks.contrastOk, target: limits && `≥ ${limits.minContrastStdDev}` },
    { label: 'Highlight clipping / glare proxy', value: `${quality.glarePercent}%`, ok: quality.checks.glareOk, target: limits && `≤ ${limits.maxGlarePercent}%` },
    { label: 'Shadow clipping', value: `${quality.underexposedPercent}%`, ok: quality.checks.underexposureOk, target: limits && `≤ ${limits.maxUnderexposedPercent}%` },
  ];
  return (
    <section className="space-y-2 border border-[#223047] bg-[#0b1220] p-3 text-xs">
      <div className="flex items-center justify-between gap-2"><h3 className="font-semibold text-slate-100">{title}</h3><span className={`font-mono font-semibold ${tones[status]}`}>{status.toUpperCase()}</span></div>
      <dl className="divide-y divide-[#1b293f] text-[11px]">
        {metrics.map((metric) => <div key={metric.label} className="flex items-center justify-between gap-2 py-2">
          <dt className="text-slate-300">{metric.label}{metric.target && <div className="text-slate-400">{metric.target}</div>}</dt>
          <dd className={`shrink-0 text-right font-mono ${metric.ok === undefined ? 'text-slate-400' : metric.ok ? 'text-emerald-400' : 'text-amber-300'}`}>{metric.value}<div>{metric.ok === undefined ? 'Not assessed' : metric.ok ? 'OK' : 'Check'}</div></dd>
        </div>)}
      </dl>
      {quality.sampleWidth && quality.sampleHeight && <p className="font-mono text-[10px] text-slate-400">Quality sample: {quality.sampleWidth} × {quality.sampleHeight} px (aspect preserved)</p>}
      <div className={`space-y-1 border-t border-[#223047] pt-2 text-[11px] ${status === 'pass' ? 'text-slate-300' : 'text-amber-200'}`}>
        {status !== 'pass' && <p className="font-semibold">{status === 'fail' ? 'Retake or replace this image' : 'Review warning before continuing'}</p>}
        {quality.notes.map((note, i) => <p key={i}>{note}</p>)}
      </div>
      <p className="text-[10px] text-slate-400">Screening uses whole-frame luminance and focus proxies; it does not certify image suitability or component condition.</p>
    </section>
  );
}
