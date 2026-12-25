import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, Box, Columns2, Flame, Layers, ScanEye } from 'lucide-react';
import { DifferenceHeatmapViewer } from '../components/DifferenceHeatmapViewer';
import { DefectBoxExplorer } from '../components/DefectBoxExplorer';
import { RecordedFollowUp } from '../components/FollowUpReview';
import { DefectClassificationCard } from '../components/DefectClassificationCard';
import { RegionDetectionDetails } from '../components/RegionDetectionDetails';
import { PixelDifferenceDetails } from '../components/PixelDifferenceDetails';
import { PreprocessingDetails } from '../components/PreprocessingDetails';
import { runFullVisualComparison } from '../utils/imagePipeline';
import { BladePointCloud3D } from '../components/BladePointCloud3D';
import { formatInspectionStatusLabel } from '../utils/coverageMath';
import type { InspectionRecord } from '../types';

interface DifferenceExplorerWorkspaceProps {
  inspections: InspectionRecord[];
  selectedInspectionId: number | null;
  onSelectInspectionId: (id: number) => void;
  onOpenInInspectorReview: (id: number) => void;
}

type DiffViewMode = 'side-by-side' | 'split' | 'heatmap' | 'overlay' | 'pointcloud';

export function DifferenceExplorerWorkspace({
  inspections,
  selectedInspectionId,
  onSelectInspectionId,
  onOpenInInspectorReview,
}: DifferenceExplorerWorkspaceProps) {
  const activeInspection = useMemo(() => {
    if (selectedInspectionId) {
      const found = inspections.find((i) => i.id === selectedInspectionId);
      if (found) return found;
    }
    return inspections.find((i) => i.indicationsCount > 0) ?? inspections[0] ?? null;
  }, [inspections, selectedInspectionId]);

  const [viewMode, setViewMode] = useState<DiffViewMode>('overlay');
  const [splitPercent, setSplitPercent] = useState<number>(50);
  const [heatmapSelection, setHeatmapSelection] = useState<{ id: number; mode: 'recorded' | 'live' } | null>(null);
  const [thresholdSelection, setThresholdSelection] = useState<{ id: number; value: number } | null>(null);
  const liveThreshold = thresholdSelection && thresholdSelection.id === activeInspection?.id ? thresholdSelection.value : activeInspection?.diffAnalysis.thresholdUsed ?? 48;
  type Comparison = Awaited<ReturnType<typeof runFullVisualComparison>>;
  const key = activeInspection ? JSON.stringify([activeInspection.id, activeInspection.referenceImageUrl, activeInspection.capturedImageUrl, activeInspection.diffAnalysis.preprocessing?.profile, activeInspection.diffAnalysis.alignment?.profile, activeInspection.diffAnalysis.pixelDifference?.profile, activeInspection.diffAnalysis.regionDetection?.profile, activeInspection.diffAnalysis.boxProfile, activeInspection.diffAnalysis.heatmap?.profile, activeInspection.diffAnalysis.classification?.profile, liveThreshold]) : '';
  const [live, setLive] = useState<{ key: string; result: Comparison | null; error: string | null; pending: boolean } | null>(null);
  const current = live?.key === key ? live : null;
  const computing = !!activeInspection && (!current || current.pending);
  const heatmapUrl = current?.result?.heatmapDataUrl ?? '';
  const liveDiff = current?.result?.diff ?? null;

  useEffect(() => {
    if (!activeInspection) return;
    let cancelled = false;
    setLive({ key, result: null, error: null, pending: true });
    runFullVisualComparison(
      activeInspection.referenceImageUrl,
      activeInspection.capturedImageUrl,
      { diffThreshold: liveThreshold, minRegionPixels: activeInspection.diffAnalysis.pixelDifference?.minRegionPixels ?? 34 },
      undefined,
      activeInspection.diffAnalysis.preprocessing?.profile ?? 'legacy-stretch',
      activeInspection.diffAnalysis.alignment?.profile ?? 'legacy-translation',
      activeInspection.diffAnalysis.pixelDifference?.profile ?? 'legacy-delta',
      activeInspection.diffAnalysis.regionDetection?.profile ?? 'legacy-regions',
      activeInspection.diffAnalysis.boxProfile ?? 'legacy-boxes',
      activeInspection.diffAnalysis.heatmap?.profile ?? 'legacy-heatmap',
      activeInspection.diffAnalysis.classification?.profile ?? 'legacy-classification'
    )
      .then((result) => {
        if (!cancelled) setLive({ key, result, error: null, pending: false });
      })
      .catch((error) => {
        if (!cancelled) setLive({ key, result: null, error: error instanceof Error ? error.message : 'Comparison failed.', pending: false });
      });
    return () => { cancelled = true; };
  }, [activeInspection, key, liveThreshold]);

  if (!activeInspection) {
    return (
      <div className="border border-[#223047] bg-[#0f1724] p-6 text-xs text-slate-400">
        No inspection records available in local database. Capture or upload an inspection in Inspection Studio first.
      </div>
    );
  }

  const archivedHeatmap = activeInspection.photoSet?.heatmap;
  const showArchivedHeatmap = viewMode === 'heatmap' && !!archivedHeatmap && (heatmapSelection?.id !== activeInspection.id || heatmapSelection?.mode === 'recorded');
  const displayedDiff = showArchivedHeatmap ? activeInspection.diffAnalysis : liveDiff ?? activeInspection.diffAnalysis;
  const geom = activeInspection.geometryDeviation;

  return (
    <div className="space-y-4">
      {/* Header & Record Selector */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#223047] pb-3.5">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-slate-100">
            Difference Explorer
          </h1>
          <p className="text-xs text-slate-400">
            Pixel-level reference comparison, calibrated anomaly heatmap, indication bounding boxes, and 3D blade geometric deviation
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="diff-record-select" className="text-xs text-slate-400">
            Inspection Record:
          </label>
          <select
            id="diff-record-select"
            value={activeInspection.id}
            onChange={(e) => onSelectInspectionId(Number(e.target.value))}
            className="border border-[#223047] bg-[#0f1724] px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
          >
            {inspections.map((ins) => (
              <option key={ins.id} value={ins.id}>
                {ins.recordCode} · {ins.serialNumber} ({ins.indicationsCount} ind · {formatInspectionStatusLabel(ins.status)})
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => onOpenInInspectorReview(activeInspection.id)}
            className="flex items-center gap-1.5 border border-sky-500 bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-500 whitespace-nowrap"
          >
            Open in Inspector Review
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Mode Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border border-[#223047] bg-[#0f1724] px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ['overlay', 'Indication Overlay', ScanEye],
              ['side-by-side', 'Side-by-Side', Columns2],
              ['split', 'Split Curtain', Layers],
              ['heatmap', 'Difference Heatmap', Flame],
              ['pointcloud', '3D Point-Cloud Deviation', Box],
            ] as const
          ).map(([mode, label, Icon]) => (
            <button
              key={mode}
              type="button"
              onClick={() => setViewMode(mode)}
              className={`flex items-center gap-1.5 border px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                viewMode === mode
                  ? 'border-sky-500 bg-sky-500/20 text-sky-200'
                  : 'border-[#223047] bg-[#151f30] text-slate-300 hover:text-white'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
            </button>
          ))}
        </div>

        {viewMode !== 'pointcloud' && (
          <div className="flex items-center gap-2 text-xs">
            <label htmlFor="diff-sensitivity" className="text-slate-400 whitespace-nowrap">
              Delta Threshold:
            </label>
            <input
              id="diff-sensitivity"
              type="range"
              min={16}
              max={76}
              step={2}
              value={liveThreshold}
              onChange={(e) => { setThresholdSelection({ id: activeInspection.id, value: Number(e.target.value) }); setHeatmapSelection({ id: activeInspection.id, mode: 'live' }); }}
              className="w-28 accent-sky-500"
            />
            <span className="w-12 font-mono text-sky-300">{liveThreshold}/255</span>
            <button type="button" className="text-sky-300 underline" onClick={() => { setThresholdSelection(null); setHeatmapSelection({ id: activeInspection.id, mode: 'recorded' }); }}>Recorded threshold</button>
          </div>
        )}
      </div>

      {/* Primary Visual Stage + Metrics Sidebar */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <section className="border border-[#223047] bg-[#0f1724] p-4 xl:col-span-8">
          {viewMode === 'pointcloud' ? (
            <div className="space-y-3">
              <BladePointCloud3D
                defectProfile={geom.defectProfile}
                toleranceMm={geom.toleranceMm}
              />
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="border border-[#223047] bg-[#0b1220] p-3">
                  <div className="text-[11px] text-slate-400">RMS Deviation</div>
                  <div className="mt-1 font-mono text-base font-semibold text-sky-300">
                    {geom.rmsDeviationMm.toFixed(3)} mm
                  </div>
                </div>
                <div className="border border-[#223047] bg-[#0b1220] p-3">
                  <div className="text-[11px] text-slate-400">Max Recess</div>
                  <div className="mt-1 font-mono text-base font-semibold text-blue-400">
                    {geom.maxNegativeMm.toFixed(3)} mm
                  </div>
                </div>
                <div className="border border-[#223047] bg-[#0b1220] p-3">
                  <div className="text-[11px] text-slate-400">Max Protrusion</div>
                  <div className="mt-1 font-mono text-base font-semibold text-amber-300">
                    +{geom.maxPositiveMm.toFixed(3)} mm
                  </div>
                </div>
                <div className="border border-[#223047] bg-[#0b1220] p-3">
                  <div className="text-[11px] text-slate-400">Out of Tolerance</div>
                  <div className="mt-1 font-mono text-base font-semibold text-rose-400">
                    {geom.outOfTolerancePercent.toFixed(1)}%
                  </div>
                </div>
              </div>
              <p className="text-xs text-slate-300">{geom.profileNote}</p>
            </div>
          ) : viewMode === 'side-by-side' ? (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <div className="relative border border-[#223047] bg-[#080d16]">
                <img
                  src={activeInspection.referenceImageUrl}
                  alt="Baseline reference blade"
                  referrerPolicy="no-referrer"
                  className="h-auto w-full object-contain"
                />
                <span className="absolute top-2 left-2 border border-[#223047] bg-[#0b1220]/90 px-2 py-0.5 font-mono text-[10px] text-sky-300">
                  NOMINAL REFERENCE
                </span>
              </div>
              <div className="relative border border-[#223047] bg-[#080d16]">
                <img
                  src={activeInspection.capturedImageUrl}
                  alt="Inspected blade capture"
                  referrerPolicy="no-referrer"
                  className="h-auto w-full object-contain"
                />
                <span className="absolute top-2 left-2 border border-[#223047] bg-[#0b1220]/90 px-2 py-0.5 font-mono text-[10px] text-amber-300">
                  CAPTURED EVIDENCE ({activeInspection.serialNumber})
                </span>
              </div>
            </div>
          ) : viewMode === 'split' ? (
            <div className="space-y-3">
              <div className="relative aspect-[4/3] w-full overflow-hidden border border-[#223047] bg-[#080d16]">
                <img
                  src={activeInspection.capturedImageUrl}
                  alt="Captured inspection image"
                  referrerPolicy="no-referrer"
                  className="absolute inset-0 h-full w-full object-contain"
                />
                <div
                  style={{ clipPath: `inset(0 ${100 - splitPercent}% 0 0)` }}
                  className="absolute inset-0"
                >
                  <img
                    src={activeInspection.referenceImageUrl}
                    alt="Reference image overlay"
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-contain"
                  />
                </div>
                <div
                  style={{ left: `${splitPercent}%` }}
                  className="pointer-events-none absolute top-0 bottom-0 w-0.5 bg-sky-400"
                />
                <span className="absolute top-2 left-2 bg-[#0b1220]/90 px-2 py-0.5 font-mono text-[10px] text-sky-300">
                  LEFT: REFERENCE
                </span>
                <span className="absolute top-2 right-2 bg-[#0b1220]/90 px-2 py-0.5 font-mono text-[10px] text-amber-300">
                  RIGHT: CAPTURED
                </span>
              </div>
              <div className="flex items-center gap-3 text-xs">
                <label htmlFor="split-curtain-range" className="text-slate-400">
                  Curtain Position:
                </label>
                <input
                  id="split-curtain-range"
                  type="range"
                  min={5}
                  max={95}
                  value={splitPercent}
                  onChange={(e) => setSplitPercent(Number(e.target.value))}
                  className="flex-1 accent-sky-500"
                />
                <span className="font-mono text-sky-300">{splitPercent}%</span>
              </div>
            </div>
          ) : viewMode === 'heatmap' ? (
            <div className="space-y-2">
              {archivedHeatmap && <div className="flex flex-wrap gap-1.5 text-xs">
                <button type="button" aria-pressed={showArchivedHeatmap} onClick={() => {setHeatmapSelection({id:activeInspection.id,mode:'recorded'});setThresholdSelection(null);}} className={`border px-2.5 py-1.5 ${showArchivedHeatmap?'border-sky-500 text-sky-200':'border-[#354663] text-slate-300'}`}>Recorded heatmap</button>
                <button type="button" aria-pressed={!showArchivedHeatmap} onClick={() => setHeatmapSelection({id:activeInspection.id,mode:'live'})} className={`border px-2.5 py-1.5 ${!showArchivedHeatmap?'border-sky-500 text-sky-200':'border-[#354663] text-slate-300'}`}>Live recomputation</button>
              </div>}
              {showArchivedHeatmap && archivedHeatmap ? <DifferenceHeatmapViewer key={activeInspection.id+':recorded'} diff={activeInspection.diffAnalysis} heatmapUrl={archivedHeatmap.imageUrl} referenceUrl={activeInspection.referenceImageUrl} captureUrl={activeInspection.capturedImageUrl} archived={archivedHeatmap} /> :
                liveDiff?.heatmap && heatmapUrl ? <DifferenceHeatmapViewer key={activeInspection.id+':live:'+liveThreshold} diff={liveDiff} heatmapUrl={heatmapUrl} referenceUrl={activeInspection.referenceImageUrl} captureUrl={activeInspection.capturedImageUrl} /> :
                heatmapUrl ? <div className="space-y-2"><img src={heatmapUrl} alt="Legacy difference heatmap" className="block h-auto w-full border border-[#223047]" /><p className="text-xs text-slate-400">Legacy heatmap · historical colour scale; not directly comparable to the fixed 0–255 palette.</p></div> :
                <p className="p-4 text-xs text-slate-400">{current?.error?'Live heatmap unavailable.':'Computing difference heatmap…'}</p>}
            </div>
          ) : (
            <div className="space-y-2">
              {displayedDiff.boxProfile === 'mapped-boxes-v1' ? <DefectBoxExplorer key={activeInspection.id + ':' + displayedDiff.thresholdUsed + ':' + (liveDiff ? 'live' : 'archive')} diff={displayedDiff} referenceUrl={activeInspection.referenceImageUrl} captureUrl={activeInspection.capturedImageUrl} /> : displayedDiff.preprocessing ? <PreprocessingDetails diff={displayedDiff} referenceUrl={current?.result?.preparedReferenceUrl} captureUrl={current?.result?.preparedCaptureUrl} alignedCaptureUrl={current?.result?.alignedCaptureUrl} showBoxes /> : <div className="relative w-full overflow-hidden border border-[#223047] bg-[#080d16]">
              <img
                src={activeInspection.capturedImageUrl}
                alt="Legacy captured blade with approximate indication bounding boxes"
                referrerPolicy="no-referrer"
                className="block h-auto w-full"
              />
              {displayedDiff.indications.map((ind) => (
                <div
                  key={ind.id}
                  style={{
                    left: `${ind.bbox.x * 100}%`,
                    top: `${ind.bbox.y * 100}%`,
                    width: `${ind.bbox.width * 100}%`,
                    height: `${ind.bbox.height * 100}%`,
                  }}
                  className={`pointer-events-none absolute border-2 ${
                    ind.severity === 'critical'
                      ? 'border-rose-500 bg-rose-500/15'
                      : ind.severity === 'moderate'
                        ? 'border-amber-400 bg-amber-400/15'
                        : 'border-sky-400 bg-sky-400/10'
                  }`}
                >
                  <span className="absolute -top-4 left-0 whitespace-nowrap bg-[#080d16]/95 px-1 font-mono text-[10px] font-semibold text-amber-300">
                    {ind.id} · Δ{ind.peakDelta}
                  </span>
                </div>
              ))}
            </div>}
            </div>
          )}
        </section>

        {/* Right Quantitative Findings Panel */}
        <aside className="flex flex-col space-y-4 border border-[#223047] bg-[#0f1724] p-4 xl:col-span-4">
          <div className="border-b border-[#223047] pb-2">
            <div className="font-mono text-[11px] text-sky-400">{activeInspection.recordCode}</div>
            <h2 className="text-sm font-semibold text-slate-100">
              {activeInspection.componentName} · S/N {activeInspection.serialNumber}
            </h2>
          </div>

          {current?.error && <p role="alert" className="text-xs text-amber-300">Live comparison unavailable: {current.error} Showing archived metrics.</p>}
          <PixelDifferenceDetails diff={displayedDiff} />
          <RecordedFollowUp followUp={activeInspection.photoSet?.followUp} primary={activeInspection.diffAnalysis.classification} photos={activeInspection.photoSet?.photos} primaryId={activeInspection.photoSet?.primaryPhotoId} />
          <DefectClassificationCard classification={displayedDiff.classification} recorded={showArchivedHeatmap || !liveDiff} />
          <RegionDetectionDetails diff={displayedDiff} />
          <p className="text-xs text-slate-400">{!showArchivedHeatmap && liveDiff ? 'Live experimental recomputation' : 'Archived comparison metrics'} · {displayedDiff.preprocessing?.profile ?? 'Legacy preprocessing'}</p>
          <div className="divide-y divide-[#1b293f] border border-[#223047] bg-[#0b1220] font-mono text-xs">
            <div className="flex justify-between px-3 py-2">
              <span className="text-slate-400">Structural Similarity (SSIM)</span>
              <span className="text-sky-300">{(displayedDiff.ssimScore * 100).toFixed(2)}%</span>
            </div>
            <div className="flex justify-between px-3 py-2">
              <span className="text-slate-400">Changed Compared Area</span>
              <span className="text-slate-200">{displayedDiff.changedPixelPercent}%</span>
            </div>
            <div className="flex justify-between px-3 py-2">
              <span className="text-slate-400">Mean / Peak Delta</span>
              <span className="text-slate-200">
                {displayedDiff.meanAbsDiff} / {displayedDiff.maxAbsDiff}
              </span>
            </div>
            <div className="flex justify-between px-3 py-2">
              <span className="text-slate-400">3D Max Deviation</span>
              <span className={geom.maxAbsDeviationMm > geom.toleranceMm ? 'text-amber-400 font-semibold' : 'text-emerald-400'}>
                {geom.maxAbsDeviationMm.toFixed(3)} mm (Tol ±{geom.toleranceMm})
              </span>
            </div>
          </div>

          <div className="flex-1 space-y-2">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-200">
              <span>Detected Indications ({displayedDiff.regionDetection?.totalRegions ?? displayedDiff.indications.length})</span>
              {computing && !showArchivedHeatmap && <span className="font-mono text-[10px] text-sky-400">Recomputing...</span>}
            </div>

            {displayedDiff.indications.length === 0 ? (
              <div className="border border-[#223047] bg-[#0b1220] p-3 text-xs text-emerald-400">
                No localized regions exceed the displayed delta threshold {displayedDiff.thresholdUsed}/255 and region-size rule. This does not establish absence of damage.
              </div>
            ) : (
              <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
                {displayedDiff.indications.map((ind) => (
                  <div key={ind.id} className="border border-[#223047] bg-[#0b1220] p-3 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-semibold text-sky-300">{ind.id}</span>
                      <span
                        className={`font-mono text-[11px] font-semibold uppercase ${
                          ind.severity === 'critical'
                            ? 'text-rose-400'
                            : ind.severity === 'moderate'
                              ? 'text-amber-400'
                              : 'text-sky-400'
                        }`}
                      >
                        {ind.severity}
                      </span>
                    </div>
                    <div className="mt-1 font-medium text-slate-100">{ind.morphology}</div>
                    <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 font-mono text-[11px] text-slate-400">
                      <span>Area: {ind.regionKind ? ind.pixelCount + ' px' : ind.estimatedAreaMm2 + ' mm² (legacy estimate)'}</span>
                      <span>Peak Δ: {ind.peakDelta}</span>
                      <span>
                        {ind.mappedBox ? `Capture box: ${ind.mappedBox.capture.pixelBounds.x}, ${ind.mappedBox.capture.pixelBounds.y} · ${ind.mappedBox.capture.pixelBounds.width} × ${ind.mappedBox.capture.pixelBounds.height} px` : `Legacy box: (${ind.bbox.x.toFixed(2)}, ${ind.bbox.y.toFixed(2)})`}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
