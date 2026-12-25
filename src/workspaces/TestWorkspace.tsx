import { useEffect, useState } from 'react';
import { FlaskConical, Play, RotateCcw } from 'lucide-react';
import { FollowUpReviewPanel, useFollowUpReview } from '../components/FollowUpReview';
import { CaptureSessionGallery, useCaptureSession } from '../components/CaptureSessionGallery';
import { DifferenceHeatmapViewer } from '../components/DifferenceHeatmapViewer';
import { DefectBoxExplorer } from '../components/DefectBoxExplorer';
import { DefectClassificationCard } from '../components/DefectClassificationCard';
import { RegionDetectionDetails } from '../components/RegionDetectionDetails';
import { PixelDifferenceDetails } from '../components/PixelDifferenceDetails';
import { PreprocessingDetails } from '../components/PreprocessingDetails';
import { ImageQualityCard } from '../components/ImageQualityCard';
import { LocalCameraDeviceSelector, LocalCameraPreview, useLocalCamera, type CameraFrame } from '../components/LocalCameraControls';
import { LocalImageUpload, type UploadedImageInfo, type ValidatedLocalImage } from '../components/LocalImageUpload';
import { LOCAL_BLADE_ASSETS } from '../constants/assets';
import { generateSyntheticBladeSample, runFullVisualComparison } from '../utils/imagePipeline';
import { generateBladePointCloudComparison, type DefectProfileType } from '../utils/geometryAnalysis';
import { BladePointCloud3D } from '../components/BladePointCloud3D';
import type { ImageQualityMetrics } from '../types';

function PhysicalBladeTest() {
  const [component, setComponent] = useState('Fan blade');
  const [reference, setReference] = useState('');
  const session = useCaptureSession(component);
  const capture = session.primary?.src ?? '';
  const [cameraFrames, setCameraFrames] = useState<Partial<Record<'reference' | 'capture', Omit<CameraFrame, 'dataUrl'>>>>({});
  const [uploadFiles, setUploadFiles] = useState<Partial<Record<'reference' | 'capture', UploadedImageInfo>>>({});
  const [uploading, setUploading] = useState({ reference: false, capture: false });
  const anyUploading = uploading.reference || uploading.capture;
  const [result, setResult] = useState<Awaited<ReturnType<typeof runFullVisualComparison>> | null>(null);
  const [qualityPair, setQualityPair] = useState<{ reference: ImageQualityMetrics; capture: ImageQualityMetrics } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [threshold, setThreshold] = useState(34);
  const followUp = useFollowUpReview(session, reference, result?.diff ?? null, threshold, 36);
  const supported = ['Fan blade', 'Compressor blade', 'Turbine blade'].includes(component);
  const camera = useLocalCamera(supported);
  const cameraActive = camera.status === 'active';
  const cameraStarting = camera.status === 'starting';
  const stopCamera = camera.stop;
  const startCamera = () => { setError(''); void camera.start(); };
  const captureFrame = (target: 'reference' | 'capture') => {
    if (!cameraActive || busy || anyUploading) return;
    try {
      const { dataUrl, ...info } = camera.captureFrame();
      if (target === 'reference') {
        setReference(dataUrl);
        setCameraFrames((previous) => ({ ...previous, reference: info }));
        setUploadFiles((previous) => ({ ...previous, reference: undefined }));
      } else if (!session.acquire({ src: dataUrl, source: 'webcam', encodedBytes: info.encodedBytes, capturedAt: info.capturedAt, frameInfo: info })) return;
      setResult(null);
      setQualityPair(null);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to capture camera frame.');
    }
  };
  const acceptUpload = ({ dataUrl, ...fileInfo }: ValidatedLocalImage, target: 'reference' | 'capture') => {
    if (target === 'reference') {
      setReference(dataUrl);
      setUploadFiles((previous) => ({ ...previous, reference: fileInfo }));
      setCameraFrames((previous) => ({ ...previous, reference: undefined }));
    } else if (!session.acquire({ src: dataUrl, source: 'upload', encodedBytes: fileInfo.encodedBytes, capturedAt: fileInfo.selectedAt, uploadInfo: fileInfo })) return;
    setResult(null);
    setQualityPair(null);
    setError('');
  };
  const compare = async () => {
    if (!supported || !reference || !capture || busy || anyUploading || session.retake) return;
    setBusy(true); setResult(null); setQualityPair(null); setError('');
    try {
      const next = await runFullVisualComparison(reference, capture, { diffThreshold: threshold });
      setQualityPair({ reference: next.referenceQuality, capture: next.quality });
      if (next.referenceQuality.overallStatus === 'fail' || next.quality.overallStatus === 'fail') {
        setError('Image quality failed. Retake or replace the affected image before comparing.');
        return;
      }
      setResult(next);
    } catch (error) { setError(error instanceof Error ? error.message : 'Comparison failed. Check both images and retry.'); }
    finally { setBusy(false); }
  };
  return (
    <section className="space-y-4 border border-[#223047] bg-[#0f1724] p-4 text-slate-200">
      <h2 className="text-sm font-semibold">Physical Component Test — Experimental</h2>
      <p className="text-xs text-slate-400">Use the same fixed camera, distance and lighting for both images, with the complete cardboard blade on a plain contrasting background. Results are visual differences only, not certified defect diagnoses or physical measurements. No inspection records are saved.</p>
      <label className="block text-xs">Component type
        <select disabled={busy || anyUploading || session.photos.length > 0} value={component} onChange={e => { stopCamera(); setComponent(e.target.value); setReference(''); setCameraFrames({}); setUploadFiles({}); setResult(null); setQualityPair(null); setError(''); }} className="ml-2 border border-[#223047] bg-[#080d16] p-2">
          {['Fan blade','Compressor blade','Turbine blade','Shaft','Bearing','Combustor'].map(c => <option key={c}>{c}</option>)}
        </select>
      </label>
      {!supported && error && <p role="alert" className="text-xs text-amber-300">{error}</p>}
      {!supported ? <p className="text-amber-300 text-xs">Inspection for this component is not implemented.</p> : <>
        <div className="space-y-2 border border-[#223047] p-3">
          <p className="text-xs">Live camera — keep the camera and component fixture stationary between captures.</p>
          <LocalCameraDeviceSelector camera={camera} disabled={busy || anyUploading || followUp.pending} />
          <LocalCameraPreview camera={camera} />
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy || anyUploading || cameraStarting || cameraActive} onClick={startCamera} className="bg-sky-600 px-3 py-2 text-xs disabled:opacity-50">{cameraStarting ? 'Starting camera...' : 'Start webcam'}</button>
            <button type="button" disabled={!cameraActive || !camera.frameReady || busy || anyUploading} onClick={() => captureFrame('reference')} className="border border-sky-500 px-3 py-2 text-xs disabled:opacity-50">Capture reference</button>
            <button type="button" disabled={!cameraActive || !camera.frameReady || busy || anyUploading} onClick={() => captureFrame('capture')} className="border border-sky-500 px-3 py-2 text-xs disabled:opacity-50">{session.retake ? 'Retake selected view' : 'Add inspection photo'}</button>
            <button type="button" disabled={!cameraActive && !cameraStarting} onClick={stopCamera} className="border border-[#223047] px-3 py-2 text-xs disabled:opacity-50">{cameraStarting ? 'Cancel startup' : 'Stop webcam'}</button>
          </div>
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          {(['reference','capture'] as const).map(target => {
            const src = target === 'reference' ? reference : capture;
            const frame = target === 'reference' ? cameraFrames.reference : session.primary?.frameInfo;
            return <div key={target} className="space-y-2">
              <LocalImageUpload
                key={target === 'reference' ? 'reference:' + component : 'capture:' + component + ':' + (session.retake?.id ?? 'add')}
                label={target === 'reference' ? 'Intact reference image' : session.retake ? 'Replace selected inspection view' : 'Add inspection photograph'}
                currentFile={target === 'reference' ? uploadFiles.reference ?? null : session.retake?.uploadInfo ?? null}
                hasExistingImage={target === 'reference' ? Boolean(src) : Boolean(session.retake)}
                disabled={busy || uploading[target === 'reference' ? 'capture' : 'reference']}
                onImage={(image) => acceptUpload(image, target)}
                onBusyChange={(value) => setUploading((previous) => ({ ...previous, [target]: value }))}
              />
              {target === 'capture' && session.primary && <p className="font-medium text-sky-300">Primary: {session.primary.angle}</p>}
              {frame && <p className="font-mono text-[11px] text-slate-400">{frame.width} × {frame.height} px · {(frame.encodedBytes / 1024).toFixed(1)} KiB JPEG · {frame.deviceLabel} · {new Date(frame.capturedAt).toLocaleTimeString()}</p>}
              {src && <div className="relative border border-[#223047]">
                <img src={src} alt={target} className="block h-auto w-full" />
                {target === 'capture' && !result?.diff.preprocessing && result?.diff.indications.map(ind => <div key={ind.id} className="absolute pointer-events-none border-2 border-amber-400" style={{left: ind.bbox.x*100+'%',top:ind.bbox.y*100+'%',width:ind.bbox.width*100+'%',height:ind.bbox.height*100+'%'}}><span className="bg-[#080d16] text-[10px]">{ind.id}</span></div>)}
              </div>}
            </div>;
          })}
        </div>
        <CaptureSessionGallery session={session} disabled={busy || anyUploading || followUp.pending}
          onPrimaryChanged={() => { setResult(null); setQualityPair(null); setError(''); }}
          onClear={() => { setResult(null); setQualityPair(null); setError(''); }} />
        <p className="text-xs text-slate-400">Distinct same-angle photographs are compared against the intact reference. After adding a fresh photo, run Compare physical images again. Other angles are screened independently; no test photos are saved to inspection records. Clear the photo set before changing component type.</p>
        <label className="block text-xs">Difference threshold: {threshold}
          <input disabled={busy || anyUploading || followUp.pending} type="range" min={14} max={80} step={2} value={threshold} onChange={e => {setThreshold(Number(e.target.value));setResult(null);}} className="block w-full accent-sky-500"/>
        </label>
        <button disabled={busy || anyUploading || followUp.pending || !reference || !capture || Boolean(session.retake)} onClick={compare} className="bg-sky-600 px-4 py-2 text-xs disabled:opacity-50">{busy ? 'Processing...' : 'Compare physical images'}</button>
        {error && <p role="alert" className="text-xs text-amber-300">{error}</p>}
        {qualityPair && <div className="grid gap-3 md:grid-cols-2"><ImageQualityCard title="Reference image quality" quality={qualityPair.reference} /><ImageQualityCard title="Inspection image quality" quality={qualityPair.capture} /></div>}
        {session.primary && <FollowUpReviewPanel decision={followUp.decision} entries={followUp.entries} pending={followUp.pending} candidateCount={followUp.candidateCount} primary={result?.diff.classification} primaryAngle={session.primary.angle} request onRequest={session.prepareFollowUp} disabled={busy || anyUploading || followUp.pending} photos={session.photos} />}
        {result && <div className="space-y-2">
          <PixelDifferenceDetails diff={result.diff} />
          <DefectClassificationCard classification={result.diff.classification} />
          <RegionDetectionDetails diff={result.diff} />
          {result.diff.boxProfile && <DefectBoxExplorer key={session.primary?.id + ':' + session.primary?.revision + ':' + threshold} diff={result.diff} referenceUrl={reference} captureUrl={capture} />}
          <PreprocessingDetails diff={result.diff} referenceUrl={result.preparedReferenceUrl} captureUrl={result.preparedCaptureUrl} alignedCaptureUrl={result.alignedCaptureUrl} showBoxes={!result.diff.boxProfile} />
          <p className="text-xs">Image quality: {result.quality.overallStatus} · SSIM: {(result.diff.ssimScore*100).toFixed(2)}% · Localized regions: {result.diff.regionDetection?.totalRegions ?? result.diff.indications.length} · Changed pixels: {result.diff.changedPixelPercent}%</p>
          <p className="text-xs text-amber-300">Classification is experimental and applies only to the compared primary photo. Inspect all views manually.</p>
          {(result.referenceQuality.overallStatus === 'warning' || result.quality.overallStatus === 'warning') && <p className="text-xs text-amber-300">Comparison shown for experimental evaluation only; inspect the quality warning before interpreting differences.</p>}
          {result.diff.heatmap && <DifferenceHeatmapViewer key={session.primary?.id + ':' + threshold} diff={result.diff} heatmapUrl={result.heatmapDataUrl} referenceUrl={reference} captureUrl={capture} />}
        </div>}
      </>}
    </section>
  );
}

export function TestWorkspace() {
  const [syntheticDefect, setSyntheticDefect] = useState<'none' | 'nick' | 'oxidation' | 'crack'>('nick');
  const [diffThreshold, setDiffThreshold] = useState<number>(34);
  const [minRegionPixels, setMinRegionPixels] = useState<number>(32);
  const [geomProfile, setGeomProfile] = useState<DefectProfileType>('leading_edge_nick');
  const [geomToleranceMm, setGeomToleranceMm] = useState<number>(0.15);

  const [benchRevision, setBenchRevision] = useState(0);
  const benchKey = `${syntheticDefect}:${diffThreshold}:${minRegionPixels}:${benchRevision}`;
  const [bench, setBench] = useState<{ key: string; image: string; result: Awaited<ReturnType<typeof runFullVisualComparison>> | null; error: string | null; running: boolean } | null>(null);
  const currentBench = bench?.key === benchKey ? bench : null;
  const testImageUrl = currentBench?.image ?? '';
  const heatmapUrl = currentBench?.result?.heatmapDataUrl ?? '';
  const quality = currentBench?.result?.quality ?? null;
  const diff = currentBench?.result?.diff ?? null;
  const running = !currentBench || currentBench.running;

  useEffect(() => {
    let cancelled = false;
    setBench({ key: benchKey, image: '', result: null, error: null, running: true });
    void (async () => {
      try {
        const generated = await generateSyntheticBladeSample(LOCAL_BLADE_ASSETS.hptReference, syntheticDefect);
        const result = await runFullVisualComparison(LOCAL_BLADE_ASSETS.hptReference, generated, { diffThreshold, minRegionPixels });
        if (!cancelled) setBench({ key: benchKey, image: generated, result, error: null, running: false });
      } catch (error) {
        if (!cancelled) setBench({ key: benchKey, image: '', result: null, error: error instanceof Error ? error.message : 'Calibration comparison failed.', running: false });
      }
    })();
    return () => { cancelled = true; };
  }, [benchKey, syntheticDefect, diffThreshold, minRegionPixels]);

  const geomResult = generateBladePointCloudComparison(geomProfile, geomToleranceMm, 44, 18);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#223047] pb-3.5">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-slate-100">
            Test Workspace — CV & 3D Metrology Calibration Bench
          </h1>
          <p className="text-xs text-slate-400">
            Verify offline difference thresholds, synthetic defect localization, and 3D airfoil deviation envelopes without altering production SQLite records
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setSyntheticDefect('nick');
            setDiffThreshold(34);
            setMinRegionPixels(32);
            setGeomProfile('leading_edge_nick');
            setGeomToleranceMm(0.15);
          }}
          className="flex items-center gap-1.5 border border-[#223047] bg-[#151f30] px-3 py-1.5 text-xs text-slate-200 hover:border-sky-500/60"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          Reset Calibration Defaults
        </button>
      </div>

      <PhysicalBladeTest />
      {/* 2D Computer Vision Calibration Bench */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <section className="space-y-4 border border-[#223047] bg-[#0f1724] p-4 xl:col-span-4">
          <div className="flex items-center gap-2 border-b border-[#223047] pb-2">
            <FlaskConical className="h-4 w-4 text-sky-400" />
            <h2 className="text-xs font-semibold text-slate-100">
              2D Computer Vision Parameters
            </h2>
          </div>

          <div>
            <div className="mb-1.5 text-xs text-slate-300">Injected Calibration Anomaly</div>
            <div className="grid grid-cols-2 gap-1.5">
              {(
                [
                  ['none', 'Baseline Clean'],
                  ['nick', 'Leading-Edge Nick'],
                  ['oxidation', 'Thermal Oxidation'],
                  ['crack', 'Surface Crack'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setSyntheticDefect(key)}
                  className={`border px-2.5 py-2 text-xs font-medium transition-colors ${
                    syntheticDefect === key
                      ? 'border-sky-500 bg-sky-500/20 text-sky-200'
                      : 'border-[#223047] bg-[#0b1220] text-slate-300 hover:border-sky-500/50'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="mb-1 flex justify-between text-xs">
              <label htmlFor="test-diff-threshold" className="text-slate-300">
                Difference Delta Threshold
              </label>
              <span className="font-mono text-sky-300">{diffThreshold} / 255</span>
            </div>
            <input
              id="test-diff-threshold"
              type="range"
              min={14}
              max={80}
              step={2}
              value={diffThreshold}
              onChange={(e) => setDiffThreshold(Number(e.target.value))}
              className="w-full accent-sky-500"
            />
          </div>

          <div>
            <div className="mb-1 flex justify-between text-xs">
              <label htmlFor="test-min-region" className="text-slate-300">
                Minimum Connected Region Size
              </label>
              <span className="font-mono text-sky-300">{minRegionPixels} px</span>
            </div>
            <input
              id="test-min-region"
              type="range"
              min={10}
              max={150}
              step={4}
              value={minRegionPixels}
              onChange={(e) => setMinRegionPixels(Number(e.target.value))}
              className="w-full accent-sky-500"
            />
          </div>

          <button
            type="button"
            onClick={() => setBenchRevision((previous) => previous + 1)}
            disabled={running}
            className="flex w-full items-center justify-center gap-1.5 border border-sky-500 bg-sky-600 px-3 py-2 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50"
          >
            <Play className="h-3.5 w-3.5" />
            {running ? 'Running Bench Pipeline...' : 'Re-Run CV Bench Check'}
          </button>

          {currentBench?.error && <p role="alert" className="text-xs text-amber-300">{currentBench.error}</p>}
          {diff && <PixelDifferenceDetails diff={diff} />}
          {diff && <DefectClassificationCard classification={diff.classification} />}
          {diff && <RegionDetectionDetails diff={diff} />}
          {diff?.boxProfile && testImageUrl && <DefectBoxExplorer key={benchKey} diff={diff} referenceUrl={LOCAL_BLADE_ASSETS.hptReference} captureUrl={testImageUrl} />}
          {diff && currentBench?.result && <PreprocessingDetails diff={diff} referenceUrl={currentBench.result.preparedReferenceUrl} captureUrl={currentBench.result.preparedCaptureUrl} alignedCaptureUrl={currentBench.result.alignedCaptureUrl} showBoxes={!diff.boxProfile} />}
          {diff && quality && (
            <div className="divide-y divide-[#1b293f] border border-[#223047] bg-[#0b1220] font-mono text-[11px]">
              <div className="flex justify-between px-3 py-2">
                <span className="text-slate-400">SSIM Index</span>
                <span className="text-sky-300">{(diff.ssimScore * 100).toFixed(2)}%</span>
              </div>
              <div className="flex justify-between px-3 py-2">
                <span className="text-slate-400">Detected Regions</span>
                <span className={diff.indications.length > 0 ? 'text-amber-400 font-semibold' : 'text-emerald-400'}>
                  {diff.regionDetection?.totalRegions ?? diff.indications.length}
                </span>
              </div>
              <div className="flex justify-between px-3 py-2">
                <span className="text-slate-400">Peak Delta</span>
                <span className="text-slate-200">{diff.maxAbsDiff} / 255</span>
              </div>
              <div className="flex justify-between px-3 py-2">
                <span className="text-slate-400">Laplacian Focus Var</span>
                <span className="text-emerald-400">{quality.sharpnessVariance}</span>
              </div>
            </div>
          )}
        </section>

        <section className="grid grid-cols-1 gap-4 border border-[#223047] bg-[#0f1724] p-4 md:grid-cols-2 xl:col-span-8">
          <div className="flex flex-col">
            <div className="mb-1.5 font-mono text-[11px] text-slate-300">
              SYNTHETIC TEST TARGET
            </div>
            <div className="relative flex-1 overflow-hidden border border-[#223047] bg-[#080d16]">
              {testImageUrl && (
                <img
                  src={testImageUrl}
                  alt="Synthetic blade calibration target"
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-contain"
                />
              )}
              {!diff?.preprocessing && diff?.indications.map((ind) => (
                <div
                  key={ind.id}
                  style={{
                    left: `${ind.bbox.x * 100}%`,
                    top: `${ind.bbox.y * 100}%`,
                    width: `${ind.bbox.width * 100}%`,
                    height: `${ind.bbox.height * 100}%`,
                  }}
                  className="pointer-events-none absolute border-2 border-amber-400 bg-amber-400/15"
                >
                  <span className="absolute -top-4 left-0 bg-[#080d16]/90 px-1 font-mono text-[10px] text-amber-300">
                    {ind.id} · {ind.estimatedAreaMm2}mm²
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="flex flex-col">
            <div className="mb-1.5 font-mono text-[11px] text-slate-300">
              PIXEL-DELTA HEATMAP OUTPUT
            </div>
            {heatmapUrl && diff?.heatmap && <DifferenceHeatmapViewer key={benchKey} diff={diff} heatmapUrl={heatmapUrl} referenceUrl={LOCAL_BLADE_ASSETS.hptReference} captureUrl={testImageUrl} />}
          </div>
        </section>
      </div>

      {/* 3D Point-Cloud Geometric Deviation Bench */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <section className="space-y-3 border border-[#223047] bg-[#0f1724] p-4 xl:col-span-4">
          <h2 className="border-b border-[#223047] pb-2 text-xs font-semibold text-slate-100">
            3D Point-Cloud Deviation Simulator
          </h2>
          <div>
            <label htmlFor="test-geom-profile" className="mb-1 block text-xs text-slate-300">
              Airfoil Scan Profile
            </label>
            <select
              id="test-geom-profile"
              value={geomProfile}
              onChange={(e) => setGeomProfile(e.target.value as DefectProfileType)}
              className="w-full border border-[#223047] bg-[#080d16] px-2.5 py-2 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
            >
              <option value="nominal">Nominal Baseline Airfoil</option>
              <option value="leading_edge_nick">Leading-Edge Material Recess (-0.61 mm)</option>
              <option value="tip_curl">Tip Curl Deflection (+0.48 mm)</option>
              <option value="thermal_warp">Mid-Span Thermal Camber Warp</option>
            </select>
          </div>
          <div>
            <div className="mb-1 flex justify-between text-xs">
              <label htmlFor="test-geom-tol" className="text-slate-300">
                Engineering Tolerance Band
              </label>
              <span className="font-mono text-sky-300">±{geomToleranceMm.toFixed(2)} mm</span>
            </div>
            <input
              id="test-geom-tol"
              type="range"
              min={0.05}
              max={0.35}
              step={0.01}
              value={geomToleranceMm}
              onChange={(e) => setGeomToleranceMm(Number(e.target.value))}
              className="w-full accent-sky-500"
            />
          </div>

          <div className="divide-y divide-[#1b293f] border border-[#223047] bg-[#0b1220] font-mono text-[11px]">
            <div className="flex justify-between px-3 py-2">
              <span className="text-slate-400">Sampled 3D Points</span>
              <span className="text-slate-200">{geomResult.summary.pointCount}</span>
            </div>
            <div className="flex justify-between px-3 py-2">
              <span className="text-slate-400">RMS Surface Deviation</span>
              <span className="text-sky-300">{geomResult.summary.rmsDeviationMm.toFixed(3)} mm</span>
            </div>
            <div className="flex justify-between px-3 py-2">
              <span className="text-slate-400">Max Recess / Protrusion</span>
              <span className="text-amber-300">
                {geomResult.summary.maxNegativeMm.toFixed(3)} / +{geomResult.summary.maxPositiveMm.toFixed(3)} mm
              </span>
            </div>
            <div className="flex justify-between px-3 py-2">
              <span className="text-slate-400">Out-of-Tolerance Points</span>
              <span className={geomResult.summary.outOfTolerancePercent > 0 ? 'text-rose-400 font-semibold' : 'text-emerald-400'}>
                {geomResult.summary.outOfTolerancePercent.toFixed(2)}%
              </span>
            </div>
          </div>
          <p className="text-[11px] text-slate-400">{geomResult.summary.profileNote}</p>
        </section>

        <section className="border border-[#223047] bg-[#0f1724] p-4 xl:col-span-8">
          <BladePointCloud3D defectProfile={geomProfile} toleranceMm={geomToleranceMm} />
        </section>
      </div>
    </div>
  );
}
