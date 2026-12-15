import { useCallback, useEffect, useRef, useState } from 'react';
import { FlaskConical, Play, RotateCcw } from 'lucide-react';
import { LOCAL_BLADE_ASSETS } from '../constants/assets';
import { generateSyntheticBladeSample, runFullVisualComparison } from '../utils/imagePipeline';
import { generateBladePointCloudComparison, type DefectProfileType } from '../utils/geometryAnalysis';
import { BladePointCloud3D } from '../components/BladePointCloud3D';
import type { DifferenceAnalysisResult, ImageQualityMetrics } from '../types';

function PhysicalBladeTest() {
  const [component, setComponent] = useState('Fan blade');
  const [reference, setReference] = useState('');
  const [capture, setCapture] = useState('');
  const [result, setResult] = useState<Awaited<ReturnType<typeof runFullVisualComparison>> | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [threshold, setThreshold] = useState(34);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const generation = useRef(0);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraStarting, setCameraStarting] = useState(false);
  const stopCamera = useCallback(() => {
    generation.current++;
    streamRef.current?.getTracks().forEach(track => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setCameraActive(false);
    setCameraStarting(false);
  }, []);
  useEffect(() => () => {
    generation.current++;
    streamRef.current?.getTracks().forEach(track => track.stop());
  }, []);
  const startCamera = async () => {
    setError('');
    setCameraStarting(true);
    const token = ++generation.current;
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('Camera unavailable. Use localhost or upload an image.');
      const stream = await navigator.mediaDevices.getUserMedia({video: {width: {ideal: 1280}, height: {ideal: 960}}, audio: false});
      if (token !== generation.current || !videoRef.current) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      streamRef.current = stream;
      videoRef.current.srcObject = stream;
      await videoRef.current.play();
      if (token === generation.current) setCameraActive(true);
    } catch (e) {
      if (token === generation.current) {
        stopCamera();
        setError(e instanceof Error ? e.message : 'Camera access failed. Use image upload.');
      }
    } finally {
      if (token === generation.current) setCameraStarting(false);
    }
  };
  const captureFrame = (target: 'reference' | 'capture') => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || video.readyState < 2) {
      setError('Camera is not ready. Try again.');
      return;
    }
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) { setError('Unable to capture frame.'); return; }
    ctx.drawImage(video, 0, 0);
    const src = canvas.toDataURL('image/jpeg', 0.95);
    if (target === 'reference') setReference(src); else setCapture(src);
    setResult(null);
    setError('');
  };
  const supported = ['Fan blade', 'Compressor blade', 'Turbine blade'].includes(component);
  const load = async (file: File | undefined, target: 'reference' | 'capture') => {
    if (!file) return;
    setResult(null);
    setError('');
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 10 * 1024 * 1024) {
      setError('Choose a JPEG, PNG or WebP image up to 10 MB.');
      return;
    }
    setBusy(true);
    try {
      const url = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      if (target === 'reference') setReference(url); else setCapture(url);
    } catch { setError('Unable to read image.'); }
    finally { setBusy(false); }
  };
  const compare = async () => {
    if (!supported || !reference || !capture || busy) return;
    setBusy(true); setResult(null); setError('');
    try {
      const baseline = await runFullVisualComparison(reference, reference);
      const next = await runFullVisualComparison(reference, capture, { diffThreshold: threshold });
      if (baseline.quality.overallStatus === 'fail' || next.quality.overallStatus === 'fail') {
        setError('Image quality failed. Retake the reference or inspection image. ' + [...baseline.quality.notes, ...next.quality.notes].join(' '));
        return;
      }
      setResult(next);
    } catch { setError('Comparison failed. Check both images and retry.'); }
    finally { setBusy(false); }
  };
  return (
    <section className="space-y-4 border border-[#223047] bg-[#0f1724] p-4 text-slate-200">
      <h2 className="text-sm font-semibold">Physical Component Test — Experimental</h2>
      <p className="text-xs text-slate-400">Use the same fixed camera, background, distance and lighting for both images. Results are visual differences only, not certified defect diagnoses or physical measurements. No inspection records are saved.</p>
      <label className="block text-xs">Component type
        <select disabled={busy} value={component} onChange={e => { stopCamera(); setComponent(e.target.value); setReference(''); setCapture(''); setResult(null); setError(''); }} className="ml-2 border border-[#223047] bg-[#080d16] p-2">
          {['Fan blade','Compressor blade','Turbine blade','Shaft','Bearing','Combustor'].map(c => <option key={c}>{c}</option>)}
        </select>
      </label>
      {!supported && error && <p role="alert" className="text-xs text-amber-300">{error}</p>}
      {!supported ? <p className="text-amber-300 text-xs">Inspection for this component is not implemented.</p> : <>
        <div className="space-y-2 border border-[#223047] p-3">
          <p className="text-xs">Live camera — keep the camera and component fixture stationary between captures.</p>
          <video ref={videoRef} muted playsInline className={cameraActive || cameraStarting ? 'w-full max-w-lg bg-black' : 'hidden'} />
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy || cameraStarting || cameraActive} onClick={startCamera} className="bg-sky-600 px-3 py-2 text-xs disabled:opacity-50">{cameraStarting ? 'Starting camera...' : 'Start webcam'}</button>
            <button type="button" disabled={!cameraActive || busy} onClick={() => captureFrame('reference')} className="border border-sky-500 px-3 py-2 text-xs disabled:opacity-50">Capture reference</button>
            <button type="button" disabled={!cameraActive || busy} onClick={() => captureFrame('capture')} className="border border-sky-500 px-3 py-2 text-xs disabled:opacity-50">Capture inspection</button>
            <button type="button" disabled={!cameraActive && !cameraStarting} onClick={stopCamera} className="border border-[#223047] px-3 py-2 text-xs disabled:opacity-50">Stop webcam</button>
          </div>
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          {(['reference','capture'] as const).map(target => {
            const src = target === 'reference' ? reference : capture;
            return <div key={target} className="space-y-2">
              <label className="block text-xs">{target === 'reference' ? 'Intact reference image' : 'Inspection image'}
                <input disabled={busy} type="file" accept="image/jpeg,image/png,image/webp" className="block w-full mt-2 text-xs" onChange={e => { void load(e.target.files?.[0], target); e.target.value = ''; }} />
              </label>
              {src && <div className="relative aspect-[4/3] border border-[#223047]">
                <img src={src} alt={target} className="absolute inset-0 h-full w-full object-fill" />
                {target === 'capture' && result?.diff.indications.map(ind => <div key={ind.id} className="absolute pointer-events-none border-2 border-amber-400" style={{left: ind.bbox.x*100+'%',top:ind.bbox.y*100+'%',width:ind.bbox.width*100+'%',height:ind.bbox.height*100+'%'}}><span className="bg-[#080d16] text-[10px]">{ind.id}</span></div>)}
              </div>}
            </div>;
          })}
        </div>
        <label className="block text-xs">Difference threshold: {threshold}
          <input disabled={busy} type="range" min={14} max={80} step={2} value={threshold} onChange={e => {setThreshold(Number(e.target.value));setResult(null);}} className="block w-full accent-sky-500"/>
        </label>
        <button disabled={busy || !reference || !capture} onClick={compare} className="bg-sky-600 px-4 py-2 text-xs disabled:opacity-50">{busy ? 'Processing...' : 'Compare physical images'}</button>
        {error && <p role="alert" className="text-xs text-amber-300">{error}</p>}
        {result && <div className="space-y-2">
          <p className="text-xs">Image quality: {result.quality.overallStatus} · SSIM: {(result.diff.ssimScore*100).toFixed(2)}% · Localized regions: {result.diff.indications.length} · Changed pixels: {result.diff.changedPixelPercent}%</p>
          <p className="text-xs text-amber-300">{result.diff.indications.length ? 'Visual differences require review.' : 'No regions exceeded the selected threshold; this does not establish absence of damage.'}</p>
          <p className="text-xs">{result.quality.notes.join(' ')}</p>
          <img src={result.heatmapDataUrl} alt="Difference heatmap in reference coordinates" className="w-full max-w-lg border border-[#223047]"/>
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

  const [testImageUrl, setTestImageUrl] = useState<string>('');
  const [heatmapUrl, setHeatmapUrl] = useState<string>('');
  const [quality, setQuality] = useState<ImageQualityMetrics | null>(null);
  const [diff, setDiff] = useState<DifferenceAnalysisResult | null>(null);
  const [running, setRunning] = useState<boolean>(false);

  const runBenchTest = useCallback(async () => {
    setRunning(true);
    try {
      const generated = await generateSyntheticBladeSample(
        LOCAL_BLADE_ASSETS.hptReference,
        syntheticDefect
      );
      setTestImageUrl(generated);
      const result = await runFullVisualComparison(
        LOCAL_BLADE_ASSETS.hptReference,
        generated,
        { diffThreshold, minRegionPixels }
      );
      setQuality(result.quality);
      setDiff(result.diff);
      setHeatmapUrl(result.heatmapDataUrl);
    } finally {
      setRunning(false);
    }
  }, [syntheticDefect, diffThreshold, minRegionPixels]);

  useEffect(() => {
    runBenchTest();
  }, [runBenchTest]);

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
            onClick={runBenchTest}
            disabled={running}
            className="flex w-full items-center justify-center gap-1.5 border border-sky-500 bg-sky-600 px-3 py-2 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50"
          >
            <Play className="h-3.5 w-3.5" />
            {running ? 'Running Bench Pipeline...' : 'Re-Run CV Bench Check'}
          </button>

          {diff && quality && (
            <div className="divide-y divide-[#1b293f] border border-[#223047] bg-[#0b1220] font-mono text-[11px]">
              <div className="flex justify-between px-3 py-2">
                <span className="text-slate-400">SSIM Index</span>
                <span className="text-sky-300">{(diff.ssimScore * 100).toFixed(2)}%</span>
              </div>
              <div className="flex justify-between px-3 py-2">
                <span className="text-slate-400">Detected Regions</span>
                <span className={diff.indications.length > 0 ? 'text-amber-400 font-semibold' : 'text-emerald-400'}>
                  {diff.indications.length}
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
              SYNTHETIC TEST TARGET WITH LOCALIZED BOXES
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
              {diff?.indications.map((ind) => (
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
              CALIBRATED PIXEL-DELTA HEATMAP OUTPUT
            </div>
            <div className="relative flex-1 overflow-hidden border border-[#223047] bg-[#080d16]">
              {heatmapUrl && (
                <img
                  src={heatmapUrl}
                  alt="Calibrated pixel delta heatmap"
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-contain"
                />
              )}
            </div>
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
