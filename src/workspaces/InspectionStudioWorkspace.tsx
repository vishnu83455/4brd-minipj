import { useCallback, useEffect, useMemo, useState, type ChangeEvent } from 'react';
import {
  Camera,
  CheckCircle2,
  FolderOpen,
  Layers,
  Save,
  ShieldAlert,
  SlidersHorizontal,
  Upload,
  Video,
  VideoOff,
} from 'lucide-react';
import { LocalCameraDeviceSelector, useLocalCamera } from '../components/LocalCameraControls';
import { OFFLINE_CALIBRATION_SAMPLES, REFERENCE_IMAGE_LIBRARY } from '../constants/assets';
import { apiRequest } from '../utils/api';
import { runFullVisualComparison } from '../utils/imagePipeline';
import { generateBladePointCloudComparison, type DefectProfileType } from '../utils/geometryAnalysis';
import type {
  AuthUser,
  ComponentRecord,
  DifferenceAnalysisResult,
  EngineRecord,
  ImageQualityMetrics,
  InspectionRecord,
} from '../types';

interface InspectionStudioWorkspaceProps {
  engines: EngineRecord[];
  components: ComponentRecord[];
  preselectedComponentId: number | null;
  preselectedBladeIndex: number | null;
  authToken: string | null;
  authUser: AuthUser | null;
  onRequestSignIn: () => void;
  onInspectionSaved: (record: InspectionRecord) => void;
  onOpenInDifferenceExplorer: (inspectionId: number) => void;
}

const INSPECTION_TYPES = [
  'Blade Visual Inspection',
  'Leading Edge FOD Check',
  'Thermal Coating Assessment',
  'Borescope Surface Check',
  'Geometric Profile Check',
];

export function InspectionStudioWorkspace({
  engines,
  components,
  preselectedComponentId,
  preselectedBladeIndex,
  authToken,
  authUser,
  onRequestSignIn,
  onInspectionSaved,
  onOpenInDifferenceExplorer,
}: InspectionStudioWorkspaceProps) {
  const initialComponent = useMemo(() => {
    if (preselectedComponentId) {
      const found = components.find((c) => c.id === preselectedComponentId);
      if (found) return found;
    }
    return components.find((c) => c.section === 'hpt') ?? components[0];
  }, [components, preselectedComponentId]);

  const [selectedComponentId, setSelectedComponentId] = useState<number>(initialComponent?.id ?? 1);
  const selectedComponent = useMemo(
    () => components.find((c) => c.id === selectedComponentId) ?? initialComponent,
    [components, selectedComponentId, initialComponent]
  );

  const [serialNumber, setSerialNumber] = useState<string>('HPT1-B042');
  const [bladeIndex, setBladeIndex] = useState<number>(preselectedBladeIndex ?? 14);
  const [registry,setRegistry]=useState<{componentId:number;token:string;rows:{id:number;blade_index:number;serial_number:string;removed_at:string|null}[]}|null>(null);
  const [registryError,setRegistryError]=useState('');
  const registryComponentId=selectedComponent?.id;
  useEffect(()=>{
    let current=true;
    setRegistry(null);setRegistryError('');
    if(authToken&&registryComponentId){
      apiRequest<{id:number;blade_index:number;serial_number:string;removed_at:string|null}[]>('/api/components/'+registryComponentId+'/blades',{token:authToken})
        .then(rows=>{if(current)setRegistry({componentId:registryComponentId,token:authToken,rows});})
        .catch(err=>{if(current)setRegistryError(err instanceof Error?err.message:'Blade registry unavailable.');});
    }
    return ()=>{current=false;};
  },[registryComponentId,authToken]);
  const registryReady=!!registry&&registry.componentId===registryComponentId&&registry.token===authToken;
  const registeredBlade=registryReady?registry?.rows.find(b=>b.blade_index===bladeIndex&&!b.removed_at):undefined;
  const effectiveSerial=registeredBlade?.serial_number??serialNumber;
  const [inspectionType, setInspectionType] = useState<string>(INSPECTION_TYPES[0]);
  const [referenceImageUrl, setReferenceImageUrl] = useState<string>(
    selectedComponent?.referenceImageUrl ?? REFERENCE_IMAGE_LIBRARY[0].imageUrl
  );

  // Capture / Acquisition State
  const [captureMode, setCaptureMode] = useState<'sample' | 'upload' | 'webcam'>('sample');
  const [capturedImageSrc, setCapturedImageSrc] = useState<string>(OFFLINE_CALIBRATION_SAMPLES[0].imageUrl);
  const [capturedSource, setCapturedSource] = useState<'sample' | 'upload' | 'webcam'>('sample');
  const [capturedIsDataUrl, setCapturedIsDataUrl] = useState<boolean>(false);
  const [defectProfile, setDefectProfile] = useState<DefectProfileType>('leading_edge_nick');
  const [showOverlayBoxes, setShowOverlayBoxes] = useState<boolean>(true);
  const [showRefSplit, setShowRefSplit] = useState<boolean>(false);

  // Metadata State
  const [shift, setShift] = useState('Day Shift A');
  const [lightingCondition, setLightingCondition] = useState('Calibrated Diffuse 5500K');
  const [magnification, setMagnification] = useState('2.0x Macro Fixture');
  const [cameraStationId, setCameraStationId] = useState('OPT-BAY02-CAM2');
  const [workOrderRef, setWorkOrderRef] = useState('WO-4BRD-2026-102');
  const [technicianNotes, setTechnicianNotes] = useState('');

  // Webcam state
  const camera = useLocalCamera(captureMode === 'webcam');
  const webcamActive = camera.status === 'active';
  const webcamStarting = camera.status === 'starting';
  const [captureError, setCaptureError] = useState<string | null>(null);

  // Real-time CV analysis state
  const [analyzing, setAnalyzing] = useState(false);
  const [qualityMetrics, setQualityMetrics] = useState<ImageQualityMetrics | null>(null);
  const [diffAnalysis, setDiffAnalysis] = useState<DifferenceAnalysisResult | null>(null);
  const [analysisError, setAnalysisError] = useState<string | null>(null);

  // Save state
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedRecord, setSavedRecord] = useState<InspectionRecord | null>(null);

  // Sync when preselected component changes from Engine Explorer or Coverage Map
  useEffect(() => {
    if (preselectedComponentId) {
      const comp = components.find((c) => c.id === preselectedComponentId);
      if (comp) {
        setSelectedComponentId(comp.id);
        setReferenceImageUrl(comp.referenceImageUrl);
        const prefix = comp.componentCode.split('-').slice(0, 2).join('');
        const slot = preselectedBladeIndex ?? 14;
        setBladeIndex(slot);
        setSerialNumber(`${prefix}-B${String(slot).padStart(3, '0')}`);
      }
    }
  }, [preselectedComponentId, preselectedBladeIndex, components]);

  // Run CV Quality + Reference Comparison whenever reference or captured image updates
  const executeAnalysis = useCallback(async () => {
    if (!referenceImageUrl || !capturedImageSrc) return;
    setAnalyzing(true);
    setAnalysisError(null);
    try {
      const result = await runFullVisualComparison(referenceImageUrl, capturedImageSrc, {
        diffThreshold: 48,
        minRegionPixels: 32,
      });
      setQualityMetrics(result.quality);
      setDiffAnalysis(result.diff);
    } catch (err) {
      setAnalysisError(err instanceof Error ? err.message : 'Optical analysis failed.');
    } finally {
      setAnalyzing(false);
    }
  }, [referenceImageUrl, capturedImageSrc]);

  useEffect(() => {
    executeAnalysis();
  }, [executeAnalysis]);

  const handleCaptureFromWebcam = () => {
    const video = camera.videoRef.current;
    if (!video || !webcamActive || !video.videoWidth || !video.videoHeight || video.readyState < 2) {
      setCaptureError('Camera frame is not ready. Wait for the preview and retry.');
      return;
    }
    try {
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Unable to initialize image capture.');
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.92);
      setCapturedImageSrc(dataUrl);
      setCapturedSource('webcam');
      setCapturedIsDataUrl(true);
      setDefectProfile('nominal');
      setSavedRecord(null);
      setCaptureError(null);
    } catch (err) {
      setCaptureError(err instanceof Error ? err.message : 'Unable to capture the camera frame.');
    }
  };

  const handleFileUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setSaveError('Unsupported image format. Select a JPEG, PNG, or WEBP inspection image.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setCapturedImageSrc(reader.result);
        setCapturedSource('upload');
        setCapturedIsDataUrl(true);
        setSavedRecord(null);
        setSaveError(null);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleComponentChange = (newCompId: number) => {
    setSelectedComponentId(newCompId);
    const comp = components.find((c) => c.id === newCompId);
    if (comp) {
      setReferenceImageUrl(comp.referenceImageUrl);
      const prefix = comp.componentCode.split('-').slice(0, 2).join('');
      setSerialNumber(`${prefix}-B${String(bladeIndex).padStart(3, '0')}`);
    }
    setSavedRecord(null);
  };

  const handleSaveEvidence = async () => {
    setSaveError(null);
    if (!authToken || !authUser) {
      onRequestSignIn();
      return;
    }
    if (!selectedComponent) {
      setSaveError('Select a registered engine component first.');
      return;
    }
    if (!registryReady) {
      setSaveError(registryError||'Wait for blade registry verification before saving.');
      return;
    }
    if (!effectiveSerial.trim()) {
      setSaveError('Component serial number is required.');
      return;
    }
    if (capturedSource !== captureMode) {
      setSaveError('Acquire an image in the selected capture mode before saving. The preview is from a different source.');
      return;
    }
    if (!qualityMetrics || !diffAnalysis) {
      setSaveError('Wait for optical quality validation to finish before saving.');
      return;
    }

    setSaving(true);
    try {
      let persistedCapturedUrl = capturedImageSrc;
      if (capturedIsDataUrl) {
        const uploadRes = await apiRequest<{ url: string }>('/api/uploads', {
          method: 'POST',
          token: authToken,
          body: { dataUrl: capturedImageSrc },
        });
        persistedCapturedUrl = uploadRes.url;
      }

      const inferredProfile: DefectProfileType =
        diffAnalysis.indications.length > 0
          ? defectProfile === 'nominal'
            ? 'leading_edge_nick'
            : defectProfile
          : 'nominal';
      const { summary: geomSummary } = generateBladePointCloudComparison(inferredProfile, 0.15);

      const created = await apiRequest<InspectionRecord>('/api/inspections', {
        method: 'POST',
        token: authToken,
        body: {
          engineId: selectedComponent.engineId,
          componentId: selectedComponent.id,
          serialNumber: effectiveSerial.trim(),
          bladeId: registeredBlade?.id ?? null,
          bladeIndex,
          inspectionType,
          referenceImageUrl,
          capturedImageUrl: persistedCapturedUrl,
          metadata: {
            shift,
            lightingCondition,
            captureSource:
              capturedSource === 'webcam'
                ? 'webcam'
                : capturedSource === 'upload'
                  ? 'upload'
                  : 'calibration_sample',
            magnification,
            cameraStationId,
            workOrderRef,
            technicianNotes: technicianNotes.trim(),
          },
          qualityMetrics,
          diffAnalysis,
          geometryDeviation: geomSummary,
        },
      });

      setSavedRecord(created);
      onInspectionSaved(created);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Failed to persist inspection evidence.');
    } finally {
      setSaving(false);
    }
  };

  const activeEngine = engines.find((e) => e.id === selectedComponent?.engineId);

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#223047] pb-3.5">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-slate-100">
            Inspection Studio — Aero-Engine Blade Visual Inspection
          </h1>
          <p className="text-xs text-slate-400">
            Acquire or upload blade imagery, validate optical quality, compare against local baseline reference, and archive SQLite evidence
          </p>
        </div>
        <div className="font-mono text-xs text-slate-400">
          {activeEngine ? `${activeEngine.serialNumber} · ${activeEngine.modelCode}` : 'No Engine Selected'}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        {/* LEFT COLUMN: Component, Serial, Inspection Type, Reference & Metadata */}
        <section className="space-y-3.5 border border-[#223047] bg-[#0f1724] p-4 xl:col-span-3">
          <h2 className="border-b border-[#223047] pb-2 text-xs font-semibold text-slate-100">
            1. Inspection Setup & Metadata
          </h2>

          <div>
            <label htmlFor="studio-component" className="mb-1 block text-xs text-slate-300">
              Component Selection
            </label>
            <select
              id="studio-component"
              value={selectedComponent?.id ?? ''}
              onChange={(e) => handleComponentChange(Number(e.target.value))}
              className="w-full border border-[#223047] bg-[#080d16] px-2.5 py-2 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
            >
              {components.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.engineSerial} · {c.name} ({c.componentCode})
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div className="col-span-2">
              <label htmlFor="studio-serial" className="mb-1 block text-xs text-slate-300">
                Component Serial No.
              </label>
              <input
                id="studio-serial"
                type="text"
                value={effectiveSerial}
                readOnly={!!registeredBlade}
                onChange={(e) => setSerialNumber(e.target.value)}
                placeholder="HPT1-B042"
                className="w-full border border-[#223047] bg-[#080d16] px-2.5 py-2 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
              />
            </div>
            <div className="text-xs text-slate-300">{registeredBlade?'Registered blade ID: '+registeredBlade.id:registryError||(!authToken?'Sign in to verify blade identity.':registryReady?'Unregistered slot: manually verify serial.':'Checking blade registry...')}</div>
            <div>
              <label htmlFor="studio-blade-slot" className="mb-1 block text-xs text-slate-300">
                Blade Slot #
              </label>
              <input
                id="studio-blade-slot"
                type="number"
                min={1}
                max={selectedComponent?.bladeCount ?? 64}
                value={bladeIndex}
                onChange={(e) => setBladeIndex(Math.max(1, Number(e.target.value)))}
                className="w-full border border-[#223047] bg-[#080d16] px-2.5 py-2 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label htmlFor="studio-type" className="mb-1 block text-xs text-slate-300">
              Inspection Type
            </label>
            <select
              id="studio-type"
              value={inspectionType}
              onChange={(e) => setInspectionType(e.target.value)}
              className="w-full border border-[#223047] bg-[#080d16] px-2.5 py-2 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
            >
              {INSPECTION_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="studio-reference" className="mb-1 block text-xs text-slate-300">
              Reference Image Selection
            </label>
            <select
              id="studio-reference"
              value={referenceImageUrl}
              onChange={(e) => setReferenceImageUrl(e.target.value)}
              className="w-full border border-[#223047] bg-[#080d16] px-2.5 py-2 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
            >
              {selectedComponent && !REFERENCE_IMAGE_LIBRARY.some(ref => ref.imageUrl === selectedComponent.referenceImageUrl) && (
                <option value={selectedComponent.referenceImageUrl}>Registered component reference (local upload)</option>
              )}
              {REFERENCE_IMAGE_LIBRARY.map((ref) => (
                <option key={ref.id} value={ref.imageUrl}>
                  {ref.label}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-2 pt-1">
            <div>
              <label htmlFor="studio-wo" className="mb-1 block text-[11px] text-slate-400">
                Work Order Ref
              </label>
              <input
                id="studio-wo"
                type="text"
                value={workOrderRef}
                onChange={(e) => setWorkOrderRef(e.target.value)}
                className="w-full border border-[#223047] bg-[#080d16] px-2 py-1.5 font-mono text-[11px] text-slate-200 focus:border-sky-500 focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="studio-station" className="mb-1 block text-[11px] text-slate-400">
                Optical Station
              </label>
              <input
                id="studio-station"
                type="text"
                value={cameraStationId}
                onChange={(e) => setCameraStationId(e.target.value)}
                className="w-full border border-[#223047] bg-[#080d16] px-2 py-1.5 font-mono text-[11px] text-slate-200 focus:border-sky-500 focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="studio-lighting" className="mb-1 block text-[11px] text-slate-400">
                Lighting
              </label>
              <input
                id="studio-lighting"
                type="text"
                value={lightingCondition}
                onChange={(e) => setLightingCondition(e.target.value)}
                className="w-full border border-[#223047] bg-[#080d16] px-2 py-1.5 text-[11px] text-slate-200 focus:border-sky-500 focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="studio-mag" className="mb-1 block text-[11px] text-slate-400">
                Magnification
              </label>
              <input
                id="studio-mag"
                type="text"
                value={magnification}
                onChange={(e) => setMagnification(e.target.value)}
                className="w-full border border-[#223047] bg-[#080d16] px-2 py-1.5 text-[11px] text-slate-200 focus:border-sky-500 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label htmlFor="studio-shift" className="mb-1 block text-[11px] text-slate-400">
              Shift & Technician Notes
            </label>
            <input
              id="studio-shift"
              type="text"
              value={shift}
              onChange={(e) => setShift(e.target.value)}
              className="mb-2 w-full border border-[#223047] bg-[#080d16] px-2 py-1.5 text-[11px] text-slate-200 focus:border-sky-500 focus:outline-none"
            />
            <textarea
              id="studio-notes"
              rows={3}
              value={technicianNotes}
              onChange={(e) => setTechnicianNotes(e.target.value)}
              placeholder="Record surface condition, root cleanliness, or borescope observation..."
              className="w-full border border-[#223047] bg-[#080d16] px-2.5 py-2 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
            />
          </div>
        </section>

        {/* CENTER COLUMN: Live Webcam Preview, Upload, Offline Samples & Image Preview */}
        <section className="flex flex-col border border-[#223047] bg-[#0f1724] xl:col-span-6">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#223047] px-4 py-2.5">
            <h2 className="text-xs font-semibold text-slate-100">
              2. Optical Capture & Reference Alignment Stage
            </h2>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  camera.stop();
                  setCaptureMode('sample');
                }}
                className={`border px-2.5 py-1 text-[11px] font-medium whitespace-nowrap ${
                  captureMode === 'sample'
                    ? 'border-sky-500 bg-sky-500/20 text-sky-200'
                    : 'border-[#223047] bg-[#151f30] text-slate-300'
                }`}
              >
                Local Bench Samples
              </button>
              <button
                type="button"
                onClick={() => {
                  setCaptureError(null);
                  setCaptureMode('webcam');
                }}
                className={`flex items-center gap-1 border px-2.5 py-1 text-[11px] font-medium whitespace-nowrap ${
                  captureMode === 'webcam'
                    ? 'border-sky-500 bg-sky-500/20 text-sky-200'
                    : 'border-[#223047] bg-[#151f30] text-slate-300'
                }`}
              >
                <Video className="h-3 w-3" />
                Live Webcam
              </button>
              <button
                type="button"
                onClick={() => {
                  camera.stop();
                  setCaptureMode('upload');
                }}
                className={`flex items-center gap-1 border px-2.5 py-1 text-[11px] font-medium whitespace-nowrap ${
                  captureMode === 'upload'
                    ? 'border-sky-500 bg-sky-500/20 text-sky-200'
                    : 'border-[#223047] bg-[#151f30] text-slate-300'
                }`}
              >
                <Upload className="h-3 w-3" />
                Upload Image
              </button>
            </div>
          </div>

          {/* Acquisition Source Controls */}
          <div className="border-b border-[#223047] bg-[#0b1220] px-4 py-3">
            {captureMode === 'webcam' && (
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs text-slate-300">
                    Local Optical Borescope / Bench Camera Feed
                  </span>
                  <div className="flex items-center gap-2">
                    {!webcamActive && !webcamStarting ? (
                      <button
                        type="button"
                        onClick={() => { setCaptureError(null); void camera.start(); }}
                        className="flex items-center gap-1.5 border border-sky-500 bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-500"
                      >
                        <Video className="h-3.5 w-3.5" />
                        Start Camera Preview
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={handleCaptureFromWebcam}
                          disabled={!webcamActive}
                          className="flex items-center gap-1.5 border border-emerald-500 bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                        >
                          <Camera className="h-3.5 w-3.5" />
                          Capture Image
                        </button>
                        <button
                          type="button"
                          onClick={camera.stop}
                          className="flex items-center gap-1.5 border border-[#223047] bg-[#151f30] px-3 py-1.5 text-xs text-slate-300 hover:text-white"
                        >
                          <VideoOff className="h-3.5 w-3.5" />
                          {webcamStarting ? 'Cancel startup' : 'Stop feed'}
                        </button>
                      </>
                    )}
                  </div>
                </div>
                <LocalCameraDeviceSelector camera={camera} disabled={saving} />
                {captureError && <p role="alert" className="text-xs text-amber-300">{captureError}</p>}
                <div className="relative aspect-[16/9] max-h-52 w-full overflow-hidden border border-[#223047] bg-[#060a12]">
                  <video
                    ref={camera.videoRef}
                    playsInline
                    muted
                    className={`h-full w-full object-contain ${webcamActive ? 'block' : 'hidden'}`}
                  />
                  {!webcamActive && (
                    <div className="flex h-full flex-col items-center justify-center p-4 text-center text-xs text-slate-400">
                      <Camera className="mb-2 h-6 w-6 text-slate-500" />
                      {webcamStarting ? <span>Starting camera — allow access if prompted.</span> : <span>Choose a camera and start the preview. Stop the feed before switching inputs.</span>}
                    </div>
                  )}
                </div>
              </div>
            )}

            {captureMode === 'upload' && (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs text-slate-300">
                  Import a local JPEG, PNG, or WEBP blade photograph from workstation storage.
                </div>
                <label className="inline-flex cursor-pointer items-center gap-1.5 border border-sky-500 bg-sky-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-sky-500">
                  <FolderOpen className="h-3.5 w-3.5" />
                  Upload Image File
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={handleFileUpload}
                    className="sr-only"
                  />
                </label>
              </div>
            )}

            {captureMode === 'sample' && (
              <div className="space-y-2">
                <div className="text-[11px] text-slate-400">
                  Offline Local Blade Calibration Samples (stored locally — select to test real pixel-level inspection):
                </div>
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  {OFFLINE_CALIBRATION_SAMPLES.map((sample) => {
                    const active = capturedImageSrc === sample.imageUrl;
                    return (
                      <button
                        key={sample.id}
                        type="button"
                        onClick={() => {
                          setCapturedImageSrc(sample.imageUrl);
                          setCapturedSource('sample');
                          setCapturedIsDataUrl(false);
                          setDefectProfile(sample.defectProfile);
                          setSerialNumber(sample.suggestedSerial);
                          setSavedRecord(null);
                        }}
                        className={`border px-2.5 py-1.5 text-left text-[11px] transition-colors ${
                          active
                            ? 'border-sky-500 bg-sky-500/15 text-sky-200'
                            : 'border-[#223047] bg-[#0f1724] text-slate-300 hover:border-sky-500/50'
                        }`}
                      >
                        <div className="font-medium truncate">{sample.label}</div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Main Image Preview with Live Indication Bounding Boxes */}
          <div className="flex flex-1 flex-col p-4">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-mono text-[11px] text-slate-300">
                ACTIVE CAPTURE PREVIEW · {effectiveSerial || 'UNSET'} · {capturedSource === 'sample' ? 'CALIBRATION SAMPLE' : capturedSource === 'upload' ? 'FILE UPLOAD' : 'WEBCAM'}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowOverlayBoxes((v) => !v)}
                  className={`flex items-center gap-1 border px-2 py-1 text-[11px] ${
                    showOverlayBoxes
                      ? 'border-amber-500/60 bg-amber-500/15 text-amber-200'
                      : 'border-[#223047] bg-[#151f30] text-slate-400'
                  }`}
                >
                  <SlidersHorizontal className="h-3 w-3" />
                  Indication Boxes ({diffAnalysis?.indications.length ?? 0})
                </button>
                <button
                  type="button"
                  onClick={() => setShowRefSplit((v) => !v)}
                  className={`flex items-center gap-1 border px-2 py-1 text-[11px] ${
                    showRefSplit
                      ? 'border-sky-500/60 bg-sky-500/15 text-sky-200'
                      : 'border-[#223047] bg-[#151f30] text-slate-400'
                  }`}
                >
                  <Layers className="h-3 w-3" />
                  {showRefSplit ? 'Hide Reference' : 'Compare Reference'}
                </button>
              </div>
            </div>

            {capturedSource !== captureMode && <p className="mb-2 text-xs text-amber-300">Preview contains an earlier image from another capture mode. Acquire a new image before saving.</p>}
            <div className={`grid flex-1 gap-3 ${showRefSplit ? 'grid-cols-2' : 'grid-cols-1'}`}>
              {showRefSplit && (
                <div className="relative overflow-hidden border border-[#223047] bg-[#080d16]">
                  <img
                    src={referenceImageUrl}
                    alt="Baseline reference blade"
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-contain"
                  />
                  <div className="absolute top-2 left-2 border border-[#223047] bg-[#0b1220]/90 px-2 py-0.5 font-mono text-[10px] text-sky-300">
                    NOMINAL REFERENCE
                  </div>
                </div>
              )}

              <div className="relative overflow-hidden border border-[#223047] bg-[#080d16]">
                <img
                  src={capturedImageSrc}
                  alt="Captured inspection blade"
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-contain"
                />
                {/* Detected CV Indication Boxes */}
                {showOverlayBoxes &&
                  diffAnalysis?.indications.map((ind) => (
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
                        {ind.id}
                      </span>
                    </div>
                  ))}
                <div className="absolute top-2 left-2 border border-[#223047] bg-[#0b1220]/90 px-2 py-0.5 font-mono text-[10px] text-slate-200">
                  INSPECTION CAPTURE
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* RIGHT COLUMN: Optical Quality Validation, CV Reference Diff & Save Evidence */}
        <section className="flex flex-col border border-[#223047] bg-[#0f1724] p-4 xl:col-span-3">
          <h2 className="border-b border-[#223047] pb-2 text-xs font-semibold text-slate-100">
            3. Quality Validation & Evidence Save
          </h2>

          {analyzing && (
            <div className="mt-3 border border-sky-500/40 bg-sky-500/10 p-3 text-xs text-sky-300">
              Running Laplacian sharpness, glare, SSIM & Sobel edge comparison...
            </div>
          )}

          {analysisError && (
            <div className="mt-3 border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-300">
              {analysisError}
            </div>
          )}

          {qualityMetrics && (
            <div className="mt-3 space-y-3 text-xs">
              <div className="border border-[#223047] bg-[#0b1220] p-3">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-slate-300">Optical Quality Gate</span>
                  <span
                    className={`font-mono font-semibold ${
                      qualityMetrics.overallStatus === 'pass'
                        ? 'text-emerald-400'
                        : qualityMetrics.overallStatus === 'warning'
                          ? 'text-amber-400'
                          : 'text-rose-400'
                    }`}
                  >
                    {qualityMetrics.overallStatus === 'pass'
                      ? '● PASS'
                      : qualityMetrics.overallStatus === 'warning'
                        ? '▲ WARNING'
                        : '✖ FAIL'}
                  </span>
                </div>

                <div className="mt-2.5 space-y-1.5 font-mono text-[11px]">
                  <div className="flex justify-between">
                    <span className="text-slate-400">Resolution</span>
                    <span className={qualityMetrics.checks.resolutionOk ? 'text-slate-200' : 'text-rose-400'}>
                      {qualityMetrics.width}×{qualityMetrics.height}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Laplacian Sharpness</span>
                    <span className={qualityMetrics.checks.sharpnessOk ? 'text-emerald-400' : 'text-rose-400'}>
                      {qualityMetrics.sharpnessVariance}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Mean Brightness</span>
                    <span className={qualityMetrics.checks.brightnessOk ? 'text-slate-200' : 'text-amber-400'}>
                      {qualityMetrics.meanBrightness} / 255
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Contrast StdDev</span>
                    <span className={qualityMetrics.checks.contrastOk ? 'text-slate-200' : 'text-amber-400'}>
                      {qualityMetrics.contrastStdDev}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Specular Glare</span>
                    <span className={qualityMetrics.checks.glareOk ? 'text-emerald-400' : 'text-rose-400'}>
                      {qualityMetrics.glarePercent}%
                    </span>
                  </div>
                </div>
              </div>

              {diffAnalysis && (
                <div className="border border-[#223047] bg-[#0b1220] p-3">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-slate-300">Reference Comparison</span>
                    <span
                      className={`font-mono font-semibold ${
                        diffAnalysis.indications.length > 0 ? 'text-amber-400' : 'text-emerald-400'
                      }`}
                    >
                      {diffAnalysis.indications.length} Indications
                    </span>
                  </div>
                  <div className="mt-2.5 space-y-1.5 font-mono text-[11px]">
                    <div className="flex justify-between">
                      <span className="text-slate-400">Structural Similarity (SSIM)</span>
                      <span className="text-sky-300">{(diffAnalysis.ssimScore * 100).toFixed(2)}%</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-400">Changed Frame Area</span>
                      <span className="text-slate-200">{diffAnalysis.changedPixelPercent}%</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-400">Peak Pixel Delta</span>
                      <span className="text-slate-200">{diffAnalysis.maxAbsDiff} / 255</span>
                    </div>
                  </div>

                  {diffAnalysis.indications.length > 0 && (
                    <div className="mt-2.5 space-y-1 border-t border-[#1b293f] pt-2">
                      {diffAnalysis.indications.slice(0, 3).map((ind) => (
                        <div key={ind.id} className="text-[11px]">
                          <span className="font-mono font-semibold text-amber-300">{ind.id}</span>
                          <span className="text-slate-400"> · {ind.morphology}</span>
                          <span className="font-mono text-slate-500"> ({ind.estimatedAreaMm2} mm²)</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Non-certification reminder */}
          <div className="mt-3 flex items-start gap-2 border border-amber-500/30 bg-amber-500/5 p-2.5 text-[11px] text-amber-200/90">
            <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
            <span>
              Saving queues this evidence for Certified Inspector review. Automated indications never certify airworthiness.
            </span>
          </div>

          {saveError && (
            <div className="mt-3 border border-rose-500/40 bg-rose-500/10 p-2.5 text-xs text-rose-300">
              {saveError}
            </div>
          )}

          {savedRecord && (
            <div className="mt-3 space-y-2 border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs text-emerald-200">
              <div className="flex items-center gap-1.5 font-semibold">
                <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                Evidence Archived: {savedRecord.recordCode}
              </div>
              <button
                type="button"
                onClick={() => onOpenInDifferenceExplorer(savedRecord.id)}
                className="w-full border border-emerald-500/50 bg-[#0b1220] px-2.5 py-1.5 text-center font-mono text-[11px] text-emerald-300 hover:bg-emerald-500/15"
              >
                Inspect in Difference Explorer
              </button>
            </div>
          )}

          <div className="mt-auto pt-4">
            <button
              type="button"
              onClick={handleSaveEvidence}
              disabled={saving || analyzing || capturedSource !== captureMode}
              className="flex w-full items-center justify-center gap-2 border border-sky-500 bg-sky-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50"
            >
              <Save className="h-4 w-4" />
              {saving
                ? 'Archiving to Local SQLite...'
                : authUser
                  ? 'Save Inspection Evidence'
                  : 'Sign In to Save Evidence'}
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
