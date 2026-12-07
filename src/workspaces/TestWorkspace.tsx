import { useCallback, useEffect, useState } from 'react';
import { FlaskConical, Play, RotateCcw } from 'lucide-react';
import { LOCAL_BLADE_ASSETS } from '../constants/assets';
import { generateSyntheticBladeSample, runFullVisualComparison } from '../utils/imagePipeline';
import { generateBladePointCloudComparison, type DefectProfileType } from '../utils/geometryAnalysis';
import { BladePointCloud3D } from '../components/BladePointCloud3D';
import type { DifferenceAnalysisResult, ImageQualityMetrics } from '../types';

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
