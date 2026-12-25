import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  Layers,
  Save,
  ShieldAlert,
  SlidersHorizontal,
  Upload,
  Video,
  VideoOff,
} from 'lucide-react';
import { FollowUpReviewPanel, useFollowUpReview, RecordedFollowUp } from '../components/FollowUpReview';
import { CaptureSessionGallery, useCaptureSession } from '../components/CaptureSessionGallery';
import { DifferenceHeatmapViewer } from '../components/DifferenceHeatmapViewer';
import { DefectBoxExplorer } from '../components/DefectBoxExplorer';
import { DefectClassificationCard } from '../components/DefectClassificationCard';
import { RegionDetectionDetails } from '../components/RegionDetectionDetails';
import { PixelDifferenceDetails } from '../components/PixelDifferenceDetails';
import { PreprocessingDetails } from '../components/PreprocessingDetails';
import { ImageQualityCard } from '../components/ImageQualityCard';
import { LocalCameraDeviceSelector, LocalCameraPreview, useLocalCamera } from '../components/LocalCameraControls';
import { LocalImageUpload, type ValidatedLocalImage } from '../components/LocalImageUpload';
import { OFFLINE_CALIBRATION_SAMPLES, REFERENCE_IMAGE_LIBRARY } from '../constants/assets';
import { apiRequest } from '../utils/api';
import { runFullVisualComparison } from '../utils/imagePipeline';
import { generateBladePointCloudComparison, type DefectProfileType } from '../utils/geometryAnalysis';
import type {
  AuthUser,
  ComponentRecord,
  EngineRecord,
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

  const initialSlot = Math.min(Math.max(1, preselectedBladeIndex ?? 14), initialComponent?.bladeCount ?? 1);
  const [serialNumber, setSerialNumber] = useState<string>(() => initialComponent ? initialComponent.componentCode.split('-').slice(0,2).join('') + '-B' + String(initialSlot).padStart(3,'0') : '');
  const [bladeIndex, setBladeIndex] = useState<number>(initialSlot);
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
  const [uploadBusy, setUploadBusy] = useState(false);
  const sessionScope = JSON.stringify([authUser?.id ?? null, selectedComponent?.id ?? null, bladeIndex, effectiveSerial.trim()]);
  const session = useCaptureSession(sessionScope);
  const primary = session.primary;
  const capturedImageSrc = primary?.src ?? '';
  const capturedSource = primary?.source ?? null;
  const capturedFrameInfo = primary?.frameInfo ?? null;
  const defectProfile: DefectProfileType = primary?.defectProfile ?? 'nominal';
  const primaryKey = primary ? primary.id + ':' + primary.revision : '';
  const identityLocked = session.photos.length > 0 || uploadBusy;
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
  const [differenceThreshold, setDifferenceThreshold] = useState(48);
  type Comparison = Awaited<ReturnType<typeof runFullVisualComparison>>;
  const [analysis, setAnalysis] = useState<{
    reference: string; capture: string; photoKey: string; revision: number; threshold: number;
    result: Comparison | null; error: string | null; pending: boolean;
  } | null>(null);
  const [analysisRevision, setAnalysisRevision] = useState(0);
  const [warningAcknowledgement, setWarningAcknowledgement] = useState<{ result: Comparison; signature: string; reason: string } | null>(null);
  const currentAnalysis = analysis && analysis.reference === referenceImageUrl &&
    analysis.capture === capturedImageSrc && analysis.photoKey === primaryKey && analysis.revision === analysisRevision && analysis.threshold === differenceThreshold ? analysis : null;
  const result = currentAnalysis?.result ?? null;
  const qualityMetrics = result?.quality ?? null;
  const referenceQuality = result?.referenceQuality ?? null;
  const qualityFailed = qualityMetrics?.overallStatus === 'fail' || referenceQuality?.overallStatus === 'fail';
  const otherPhotos = session.photos.filter((photo) => photo.id !== primary?.id);
  const allPhotosReady = session.photos.length > 0 && session.photos.every((photo) => !!photo.quality && !photo.qualityError && photo.quality.overallStatus !== 'fail');
  const sessionSignature = JSON.stringify(session.photos.map((photo) => [photo.id, photo.revision, photo.angle, photo.quality]));
  const qualityWarned = qualityMetrics?.overallStatus === 'warning' || referenceQuality?.overallStatus === 'warning' || otherPhotos.some((photo) => photo.quality?.overallStatus === 'warning');
  const warningReason = result && warningAcknowledgement?.result === result && warningAcknowledgement.signature === sessionSignature ? warningAcknowledgement.reason : '';
  const qualityAccepted = !!result && result.diff.alignment?.status === 'accepted' && !!result.diff.pixelDifference && !!result.diff.regionDetection && result.diff.boxProfile === 'mapped-boxes-v1' && !!result.diff.heatmap && !!result.diff.classification && !!result.heatmapDataUrl && allPhotosReady && !qualityFailed && (!qualityWarned || warningReason.trim().length >= 5);
  const diffAnalysis = result && !qualityFailed ? result.diff : null;
  const followUp = useFollowUpReview(session, referenceImageUrl, diffAnalysis, differenceThreshold, 32);
  const [referral, setReferral] = useState<{ result: Comparison; key: string; reason: string } | null>(null);
  const referralKey = JSON.stringify([followUp.key, sessionSignature, followUp.decision]);
  const referralReason = result && referral?.result === result && referral.key === referralKey ? referral.reason : '';
  const followUpReady = !followUp.pending && !!followUp.decision && (!followUp.decision.requiresRetake || referralReason.trim().length >= 10);
  const analyzing = Boolean(referenceImageUrl && capturedImageSrc && (!currentAnalysis || currentAnalysis.pending));
  const analysisError = currentAnalysis?.error ?? null;

  // Save state
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedRecord, setSavedRecord] = useState<InspectionRecord | null>(null);
  const archiveAttempt = useRef<{ key: string; submissionId: string; geometry: ReturnType<typeof generateBladePointCloudComparison>['summary'] } | null>(null);

  useEffect(() => { setSavedRecord(null); setSaveError(null); }, [sessionScope]);

  // The application remounts this workspace on explicit navigation to a different component/slot.
  // Ordinary registry/dashboard refreshes must never overwrite the identity of an in-progress photo set.

  // Each result is bound to the exact reference/capture pair and revision.
  // Out-of-order or unmounted requests cannot overwrite newer analysis.
  useEffect(() => {
    if (!referenceImageUrl || !capturedImageSrc) return;
    let cancelled = false;
    const key = { reference: referenceImageUrl, capture: capturedImageSrc, photoKey: primaryKey, revision: analysisRevision, threshold: differenceThreshold };
    setAnalysis({ ...key, result: null, error: null, pending: true });
    setWarningAcknowledgement(null);
    void runFullVisualComparison(referenceImageUrl, capturedImageSrc, { diffThreshold: differenceThreshold, minRegionPixels: 32 })
      .then((next) => { if (!cancelled) setAnalysis({ ...key, result: next, error: null, pending: false }); })
      .catch((error) => { if (!cancelled) setAnalysis({ ...key, result: null, error: error instanceof Error ? error.message : 'Optical analysis failed.', pending: false }); });
    return () => { cancelled = true; };
  }, [referenceImageUrl, capturedImageSrc, primaryKey, analysisRevision, differenceThreshold]);

  const handleCaptureFromWebcam = () => {
    if (!webcamActive || saving || uploadBusy || savedRecord) return;
    try {
      const { dataUrl, ...frameInfo } = camera.captureFrame();
      if (session.acquire({ src: dataUrl, source: 'webcam', encodedBytes: frameInfo.encodedBytes, capturedAt: frameInfo.capturedAt, frameInfo, defectProfile: 'nominal' })) {
        setSavedRecord(null); setCaptureError(null); setSaveError(null);
      }
    } catch (err) {
      setCaptureError(err instanceof Error ? err.message : 'Unable to capture the camera frame.');
    }
  };

  const handleValidatedUpload = ({ dataUrl, ...fileInfo }: ValidatedLocalImage) => {
    if (saving || savedRecord) return;
    if (session.acquire({ src: dataUrl, source: 'upload', encodedBytes: fileInfo.encodedBytes, capturedAt: fileInfo.selectedAt, uploadInfo: fileInfo, defectProfile: 'nominal' })) {
      setSavedRecord(null); setSaveError(null);
    }
  };

  const handleComponentChange = (newCompId: number) => {
    setSelectedComponentId(newCompId);
    const comp = components.find((c) => c.id === newCompId);
    if (comp) {
      setReferenceImageUrl(comp.referenceImageUrl);
      const prefix = comp.componentCode.split('-').slice(0, 2).join('');
      const slot = Math.min(Math.max(1, bladeIndex), comp.bladeCount);
      setBladeIndex(slot);
      setSerialNumber(`${prefix}-B${String(slot).padStart(3, '0')}`);
    }
    setSavedRecord(null);
  };

  const handleSaveEvidence = async () => {
    setSaveError(null);
    if (saving || savedRecord) return;
    if (uploadBusy) {
      setSaveError('Wait for image validation to finish before saving.');
      return;
    }
    if (!authToken || !authUser) {
      onRequestSignIn();
      return;
    }
    if (!selectedComponent) {
      setSaveError('Select a registered engine component first.');
      return;
    }
    if (selectedComponent.lifecycleStatus === 'retired' || !Number.isSafeInteger(bladeIndex) || bladeIndex < 1 || bladeIndex > selectedComponent.bladeCount) {
      setSaveError('Choose an active component and valid blade slot before saving.');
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
    if (!primary || session.retake) {
      setSaveError('Acquire a primary image and finish or cancel any pending retake before saving.');
      return;
    }
    if (!allPhotosReady) {
      setSaveError('Every photo must finish quality screening and pass or have an acknowledged warning. Retake failed views.');
      return;
    }
    if (qualityFailed) { setSaveError('Image quality failed. Retake or replace the affected image before saving.'); return; }
    if (qualityWarned && warningReason.trim().length < 5) { setSaveError('Record a reason for continuing with the quality warning.'); return; }
    if (!followUpReady) { setSaveError('Complete all same-angle comparisons and resolve the ambiguity or record an explicit manual-review referral.'); return; }
    if (!qualityAccepted || !qualityMetrics || !referenceQuality || !diffAnalysis || analyzing) {
      setSaveError('Wait for quality screening and accepted image registration before saving.');
      return;
    }

    setSaving(true);
    try {
      const inferredProfile: DefectProfileType =
        diffAnalysis.indications.length > 0
          ? defectProfile === 'nominal'
            ? 'leading_edge_nick'
            : defectProfile
          : 'nominal';
      const followUpQuality = new Map(followUp.entries.flatMap(entry => entry.status === 'completed' ? [[entry.photoId, entry.quality] as const] : []));
      const followUpEvidence = { comparisons: followUp.entries, decision: followUp.decision!, referralReason: followUp.decision!.requiresRetake ? referralReason.trim() : '' };
      const key = JSON.stringify([followUpEvidence, sessionScope, sessionSignature, session.events, primary.id, referenceImageUrl, inspectionType, shift, lightingCondition, magnification, cameraStationId, workOrderRef, technicianNotes, warningReason, qualityMetrics, referenceQuality, diffAnalysis, result?.heatmapDataUrl]);
      if (archiveAttempt.current?.key !== key) {
        archiveAttempt.current = { key, submissionId: crypto.randomUUID(), geometry: generateBladePointCloudComparison(inferredProfile, 0.15).summary };
      }
      const attempt = archiveAttempt.current!;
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
          submissionId: attempt.submissionId,
          primaryPhotoId: primary.id,
          heatmapDataUrl: result!.heatmapDataUrl,
          captureHistory: session.events,
          followUp: followUpEvidence,
          photoSet: session.photos.map((photo) => ({
            id: photo.id, angle: photo.angle, source: photo.source, capturedAt: photo.capturedAt,
            revision: photo.revision, retakes: photo.retakes,
            quality: photo.id === primary.id ? qualityMetrics : (followUpQuality.get(photo.id) ?? photo.quality),
            ...(photo.source === 'sample' ? { sampleUrl: photo.src } : { dataUrl: photo.src }),
            captureMetadata: { frameInfo: photo.frameInfo, uploadInfo: photo.uploadInfo, sampleLabel: photo.sampleLabel },
          })),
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
            referenceQuality,
            qualityWarningAcknowledged: qualityWarned,
            qualityWarningReason: qualityWarned ? warningReason.trim() : '',
          },
          qualityMetrics,
          diffAnalysis,
          geometryDeviation: attempt.geometry,
        },
      });

      setSavedRecord(created);
      camera.stop();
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
              disabled={identityLocked || saving}
              value={selectedComponent?.id ?? ''}
              onChange={(e) => handleComponentChange(Number(e.target.value))}
              className="w-full border border-[#223047] bg-[#080d16] px-2.5 py-2 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
            >
              {components.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.engineSerial} · {c.name} ({c.componentCode}){c.lifecycleStatus === 'retired' ? ' — retired' : ''}
                </option>
              ))}
            </select>
          </div>

          {identityLocked && <p className="text-[11px] text-amber-300">Component and blade identity are locked for this photo set. Clear the set before changing them.</p>}
          <div className="grid grid-cols-3 gap-2">
            <div className="col-span-2">
              <label htmlFor="studio-serial" className="mb-1 block text-xs text-slate-300">
                Component Serial No.
              </label>
              <input
                id="studio-serial"
                type="text"
                value={effectiveSerial}
                readOnly={!!registeredBlade || identityLocked || saving}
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
                disabled={identityLocked || saving}
                type="number"
                min={1}
                max={selectedComponent?.bladeCount ?? 64}
                value={bladeIndex}
                onChange={(e) => setBladeIndex(Math.min(selectedComponent?.bladeCount ?? 64, Math.max(1, Math.trunc(Number(e.target.value) || 1))))}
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
                        disabled={saving || !!savedRecord}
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
                          disabled={!webcamActive || !camera.frameReady || saving || uploadBusy || !!savedRecord}
                          className="flex items-center gap-1.5 border border-emerald-500 bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                        >
                          <Camera className="h-3.5 w-3.5" />
                          {session.retake ? 'Retake view' : 'Add photo'}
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
                <LocalCameraDeviceSelector camera={camera} disabled={saving || !!savedRecord} />
                {captureError && <p role="alert" className="text-xs text-amber-300">{captureError}</p>}
                <LocalCameraPreview camera={camera} />
              </div>
            )}

            {captureMode === 'upload' && (
              <LocalImageUpload
                key={sessionScope + ':' + (session.retake?.id ?? 'add')}
                label={session.retake ? 'Replace selected view' : 'Add local inspection photograph'}
                currentFile={session.retake?.uploadInfo ?? null}
                hasExistingImage={Boolean(session.retake)}
                disabled={saving || !!savedRecord}
                onImage={handleValidatedUpload}
                onBusyChange={setUploadBusy}
              />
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
                        disabled={saving || uploadBusy || !!savedRecord}
                        onClick={() => {
                          if (session.acquire({ src: sample.imageUrl, source: 'sample', encodedBytes: 0, capturedAt: new Date().toISOString(), defectProfile: sample.defectProfile, sampleLabel: sample.label })) {
                            setSavedRecord(null); setSaveError(null);
                          }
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

          <div className="border-b border-[#223047] p-4">
            <CaptureSessionGallery session={session} disabled={saving || uploadBusy || !!savedRecord}
              onRetake={(photo) => { if (photo.source !== 'webcam') camera.stop(); setCaptureMode(photo.source); setCaptureError(null); }}
              onPrimaryChanged={() => { setSavedRecord(null); setSaveError(null); }}
              onClear={() => { setSavedRecord(null); setSaveError(null); }} />
            <p className="mt-2 text-[11px] text-slate-400">Choose a view matching the reference framing for primary comparison. Distinct same-angle photos are compared for corroboration; different angles remain separate manual evidence. Photo sets are temporary; changing account or blade identity resets the set.</p>
          </div>

          {/* Main Image Preview with Live Indication Bounding Boxes */}
          <div className="flex flex-1 flex-col p-4">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-mono text-[11px] text-slate-300">
                PRIMARY CAPTURE · {primary?.angle ?? 'NO PHOTO'} · {capturedSource === 'sample' ? 'CALIBRATION SAMPLE' : capturedSource === 'upload' ? 'FILE UPLOAD' : capturedSource === 'webcam' ? 'WEBCAM' : 'AWAITING ACQUISITION'}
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
                  Indication Boxes ({diffAnalysis?.regionDetection?.totalRegions ?? diffAnalysis?.indications.length ?? 0})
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

            <label className="mb-2 flex flex-wrap items-center gap-2 text-xs text-slate-300">
              Difference threshold <input type="range" min={14} max={80} step={2} value={differenceThreshold} disabled={saving || !!savedRecord} onChange={event => setDifferenceThreshold(Number(event.target.value))} className="w-32 accent-sky-500" />
              <span className="font-mono text-sky-300">{differenceThreshold}/255</span>
              <span className="text-slate-400">Lower values flag more visual changes.</span>
            </label>
            {capturedSource === 'webcam' && capturedFrameInfo && (
              <div className="mb-2 flex flex-wrap gap-x-3 gap-y-1 border border-[#223047] bg-[#0b1220] p-2 font-mono text-[11px] text-slate-300">
                <span>{capturedFrameInfo.width} × {capturedFrameInfo.height} px</span>
                <span>{(capturedFrameInfo.encodedBytes / 1024).toFixed(1)} KiB JPEG</span>
                <span>{capturedFrameInfo.deviceLabel}</span>
                <span>Captured {new Date(capturedFrameInfo.capturedAt).toLocaleString()}</span>
              </div>
            )}
            {primary?.uploadInfo && <p className="mb-2 break-words font-mono text-[11px] text-slate-400">{primary.uploadInfo.fileName} · {primary.uploadInfo.width} × {primary.uploadInfo.height} px</p>}
            {!primary && <p className="mb-2 text-xs text-slate-400">Acquire or select a primary photo to begin comparison.</p>}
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
                {capturedImageSrc ? <img
                  src={capturedImageSrc}
                  alt="Primary inspection photograph"
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-contain"
                /> : <div className="flex min-h-32 items-center justify-center p-4 text-xs text-slate-400">No primary image</div>}
                {/* Detected CV Indication Boxes */}
                {showOverlayBoxes && !diffAnalysis?.preprocessing &&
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
                  {primary ? 'PRIMARY INSPECTION CAPTURE' : 'NO CAPTURE'}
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
              <button type="button" onClick={() => setAnalysisRevision((previous) => previous + 1)} className="ml-2 underline">Retry assessment</button>
            </div>
          )}

          {primary && (savedRecord?.photoSet?.followUp ? <RecordedFollowUp followUp={savedRecord.photoSet.followUp} primary={savedRecord.diffAnalysis.classification} photos={savedRecord.photoSet.photos} primaryId={savedRecord.photoSet.primaryPhotoId} /> : <FollowUpReviewPanel decision={followUp.decision} entries={followUp.entries} pending={followUp.pending} candidateCount={followUp.candidateCount} primary={diffAnalysis?.classification} primaryAngle={primary.angle} request onRequest={session.prepareFollowUp} disabled={saving || uploadBusy || !!savedRecord} referralReason={referralReason} onReferralChange={reason => { if(result) setReferral({result,key:referralKey,reason}); }} photos={session.photos} />)}
          {qualityMetrics && (
            <div className="mt-3 space-y-3 text-xs">
              <ImageQualityCard title="Captured image quality" quality={qualityMetrics} />
              {referenceQuality && <ImageQualityCard title="Reference image quality" quality={referenceQuality} />}
              {qualityFailed && <p role="alert" className="border border-rose-500/40 bg-rose-950/20 p-3 text-rose-300">Comparison and normal evidence save are blocked until the failed image is retaken or replaced.</p>}
              {!qualityFailed && qualityWarned && result && (
                <label className="block space-y-1 border border-amber-500/40 bg-amber-950/20 p-3 text-amber-200">
                  Quality warning: record why continuing is appropriate after visually checking every affected view.
                  <textarea rows={3} maxLength={1000} value={warningReason} onChange={(event) => setWarningAcknowledgement({ result, signature: sessionSignature, reason: event.target.value })} placeholder="Verified visible detail; explain remaining warning…" className="block w-full border border-[#223047] bg-[#080d16] p-2 text-slate-100" />
                </label>
              )}

              {showOverlayBoxes && diffAnalysis?.boxProfile === 'mapped-boxes-v1' && <DefectBoxExplorer key={primaryKey + ':' + differenceThreshold + ':' + analysisRevision} diff={diffAnalysis} referenceUrl={referenceImageUrl} captureUrl={capturedImageSrc} />}
              {diffAnalysis?.preprocessing && result && <PreprocessingDetails diff={diffAnalysis} referenceUrl={result.preparedReferenceUrl} captureUrl={result.preparedCaptureUrl} alignedCaptureUrl={result.alignedCaptureUrl} showBoxes={showOverlayBoxes && !diffAnalysis.boxProfile} />}
              {diffAnalysis && <PixelDifferenceDetails diff={diffAnalysis} />}
              {diffAnalysis && <DefectClassificationCard classification={diffAnalysis.classification} recorded={!!savedRecord} />}
              {diffAnalysis && <RegionDetectionDetails diff={diffAnalysis} />}
              {diffAnalysis?.heatmap && result && <details className="space-y-2 text-xs"><summary className="cursor-pointer text-sky-300">View difference heatmap</summary><DifferenceHeatmapViewer key={primaryKey + ':' + differenceThreshold + ':' + (savedRecord?.id ?? 'live')} diff={savedRecord?.photoSet?.heatmap ? savedRecord.diffAnalysis : diffAnalysis} heatmapUrl={savedRecord?.photoSet?.heatmap?.imageUrl ?? result.heatmapDataUrl} referenceUrl={savedRecord?.photoSet?.heatmap ? savedRecord.referenceImageUrl : referenceImageUrl} captureUrl={savedRecord?.photoSet?.heatmap ? savedRecord.capturedImageUrl : capturedImageSrc} archived={savedRecord?.photoSet?.heatmap} /></details>}
              {diffAnalysis && (
                <div className="border border-[#223047] bg-[#0b1220] p-3">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-slate-300">Reference Comparison</span>
                    <span
                      className={`font-mono font-semibold ${
                        diffAnalysis.indications.length > 0 ? 'text-amber-400' : 'text-emerald-400'
                      }`}
                    >
                      {diffAnalysis.regionDetection?.totalRegions ?? diffAnalysis.indications.length} Indications
                    </span>
                  </div>
                  <div className="mt-2.5 space-y-1.5 font-mono text-[11px]">
                    <div className="flex justify-between">
                      <span className="text-slate-400">Structural Similarity (SSIM)</span>
                      <span className="text-sky-300">{(diffAnalysis.ssimScore * 100).toFixed(2)}%</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-400">Changed Compared Area</span>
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
                          <span className="font-mono text-slate-500"> ({ind.pixelCount} px)</span>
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
                Evidence Archived: {savedRecord.recordCode} · {savedRecord.photoSet?.photos.length ?? 1} views
              </div>
              <button
                type="button"
                onClick={() => onOpenInDifferenceExplorer(savedRecord.id)}
                className="w-full border border-emerald-500/50 bg-[#0b1220] px-2.5 py-1.5 text-center font-mono text-[11px] text-emerald-300 hover:bg-emerald-500/15"
              >
                Inspect in Difference Explorer
              </button>
              <button type="button" onClick={() => { session.clear(); setSavedRecord(null); setSaveError(null); archiveAttempt.current = null; }} className="w-full border border-[#354663] px-2.5 py-1.5 text-slate-200">Start a new photo set</button>
            </div>
          )}

          <div className="mt-auto pt-4">
            {session.photos.length > 0 && !allPhotosReady && <p className="mb-2 text-xs text-amber-300">Finish quality screening for every view and replace failed photos before archiving.</p>}
            <button
              type="button"
              onClick={handleSaveEvidence}
              disabled={saving || analyzing || uploadBusy || !!session.retake || !!savedRecord || !qualityAccepted || !followUpReady}
              className="flex w-full items-center justify-center gap-2 border border-sky-500 bg-sky-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50"
            >
              <Save className="h-4 w-4" />
              {saving
                ? 'Archiving to Local SQLite...'
                : authUser
                  ? savedRecord ? 'Photo Set Archived' : followUp.decision?.requiresRetake ? 'Archive Unresolved Evidence for Review' : 'Archive Complete Photo Set'
                  : 'Sign In to Save Evidence'}
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
