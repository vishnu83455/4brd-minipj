import { useEffect, useMemo, useState } from 'react';
import { ImageQualityCard } from './ImageQualityCard';
import { assessSessionPhoto } from '../utils/imagePipeline';
import type { ImageQualityMetrics } from '../types';
import type { CameraFrame } from './LocalCameraControls';
import type { UploadedImageInfo } from './LocalImageUpload';
import type { DefectProfileType } from '../utils/geometryAnalysis';

export const MAX_SESSION_PHOTOS = 8;
export const MAX_SESSION_BYTES = 40 * 1024 * 1024;
export const PHOTO_ANGLES = ['Overview', 'Leading edge', 'Trailing edge', 'Tip', 'Root', 'Pressure side', 'Suction side', 'Other'] as const;
export type PhotoAngle = typeof PHOTO_ANGLES[number];
export type SessionPhotoSource = 'sample' | 'upload' | 'webcam';

export interface SessionPhotoDraft {
  src: string;
  source: SessionPhotoSource;
  encodedBytes: number;
  capturedAt: string;
  frameInfo?: Omit<CameraFrame, 'dataUrl'>;
  uploadInfo?: UploadedImageInfo;
  defectProfile?: DefectProfileType;
  sampleLabel?: string;
}
export interface SessionPhoto extends SessionPhotoDraft {
  id: string;
  angle: PhotoAngle;
  revision: number;
  retakes: number;
  quality: ImageQualityMetrics | null;
  thumbnail: string | null;
  qualityError: string | null;
}
interface SessionEvent {
  id: string;
  time: string;
  text: string;
}
interface SessionState {
  scope: string;
  photos: SessionPhoto[];
  primaryId: string | null;
  retakeId: string | null;
  events: SessionEvent[];
}
const empty = (scope: string): SessionState => ({ scope, photos: [], primaryId: null, retakeId: null, events: [] });
const event = (text: string): SessionEvent => ({ id: crypto.randomUUID(), time: new Date().toISOString(), text });
const append = (events: SessionEvent[], next: SessionEvent) => [...events, next].slice(-50);

export function useCaptureSession(scope: string) {
  const [state, setState] = useState<SessionState>(() => empty(scope));
  const [nextAngle, setNextAngle] = useState<PhotoAngle>('Overview');
  const [error, setError] = useState<string | null>(null);
  const fallback = useMemo(() => empty(scope), [scope]);
  const current = state.scope === scope ? state : fallback;
  const photos = current.photos;
  const primary = photos.find((photo) => photo.id === current.primaryId) ?? null;
  const retake = photos.find((photo) => photo.id === current.retakeId) ?? null;
  const bytes = photos.reduce((sum, photo) => sum + photo.encodedBytes, 0);
  useEffect(() => {
    setState((previous) => previous.scope === scope ? previous : empty(scope));
    setError(null);
    setNextAngle('Overview');
  }, [scope]);

  // Assess one pending photo at a time. A removed/replaced photo or a changed
  // identity cannot be updated by a result from an earlier assessment.
  const pending = photos.find((photo) => !photo.quality && !photo.qualityError);
  const pendingId = pending?.id;
  const pendingRevision = pending?.revision;
  const pendingSrc = pending?.src;
  useEffect(() => {
    if (!pendingId || pendingRevision === undefined || !pendingSrc) return;
    let cancelled = false;
    const update = (quality: ImageQualityMetrics | null, thumbnail: string | null, qualityError: string | null) => {
      if (cancelled) return;
      setState((previous) => previous.scope !== scope ? previous : ({
        ...previous,
        photos: previous.photos.map((photo) => photo.id === pendingId && photo.revision === pendingRevision && photo.src === pendingSrc
          ? { ...photo, quality, thumbnail, qualityError } : photo),
      }));
    };
    void assessSessionPhoto(pendingSrc).then((result) => update(result.quality, result.thumbnail, null))
      .catch((err) => update(null, null, err instanceof Error ? err.message : 'Photo quality assessment failed.'));
    return () => { cancelled = true; };
  }, [scope, pendingId, pendingRevision, pendingSrc]);

  const acquire = (draft: SessionPhotoDraft): boolean => {
    setError(null);
    const others = photos.filter((photo) => photo.id !== retake?.id);
    if (others.some((photo) => (photo.source === 'sample') !== (draft.source === 'sample'))) {
      setError('Calibration samples and physical-image sources cannot be mixed. Clear the photo set or replace the only existing image.');
      return false;
    }
    if (!retake && photos.length >= MAX_SESSION_PHOTOS) {
      setError('Photo set is full. Retake or remove an existing view before adding another.');
      return false;
    }
    if (others.reduce((sum, photo) => sum + photo.encodedBytes, 0) + draft.encodedBytes > MAX_SESSION_BYTES) {
      setError('Photo set exceeds the 40 MiB compressed-image budget. Remove images or choose a smaller capture.');
      return false;
    }
    const photo: SessionPhoto = {
      ...draft, id: retake?.id ?? crypto.randomUUID(), angle: retake?.angle ?? nextAngle,
      revision: (retake?.revision ?? 0) + 1, retakes: retake ? retake.retakes + 1 : 0,
      quality: null, thumbnail: null, qualityError: null,
    };
    const action = event(retake ? `Retook ${photo.angle} (${photo.source})` : `Added ${photo.angle} (${photo.source})`);
    setState((previous) => {
      const base = previous.scope === scope ? previous : empty(scope);
      return { ...base,
        photos: retake ? base.photos.map((item) => item.id === retake.id ? photo : item) : [...base.photos, photo],
        primaryId: base.primaryId ?? photo.id, retakeId: null, events: append(base.events, action),
      };
    });
    return true;
  };

  const selectPrimary = (id: string) => {
    setError(null);
    const photo = photos.find((item) => item.id === id);
    if (!photo || primary?.id === id) return;
    const action = event(`Selected ${photo.angle} as primary`);
    setState((previous) => previous.scope === scope ? { ...previous, primaryId: id, events: append(previous.events, action) } : previous);
  };
  const requestRetake = (id: string) => {
    setError(null);
    setState((previous) => previous.scope === scope && previous.photos.some((photo) => photo.id === id) ? { ...previous, retakeId: id } : previous);
  };
  const prepareFollowUp = () => {
    if (!primary) return;
    setError(null); setNextAngle(primary.angle);
    const action = event(`Requested fresh same-angle follow-up (${primary.angle}) for ${primary.id}; preserve primary evidence`);
    setState(previous => previous.scope === scope ? {...previous, retakeId:null, events:append(previous.events, action)} : previous);
  };
  const cancelRetake = () => {
    setError(null);
    setState((previous) => previous.scope === scope ? { ...previous, retakeId: null } : previous);
  };
  const remove = (id: string) => {
    const photo = photos.find((item) => item.id === id);
    if (!photo) return;
    const action = event(`Removed ${photo.angle} (${photo.source})`);
    setState((previous) => {
      if (previous.scope !== scope) return previous;
      const remaining = previous.photos.filter((item) => item.id !== id);
      return { ...previous, photos: remaining,
        primaryId: previous.primaryId === id ? remaining[0]?.id ?? null : previous.primaryId,
        retakeId: previous.retakeId === id ? null : previous.retakeId,
        events: append(previous.events, action) };
    });
    setError(null);
  };
  const renameAngle = (id: string, angle: PhotoAngle) => {
    const before=photos.find(photo=>photo.id===id);
    if(!before||before.angle===angle)return;
    const action=event(`Changed angle of ${id} from ${before.angle} to ${angle}`);
    setState((previous) => previous.scope === scope ? { ...previous, photos: previous.photos.map((photo) => photo.id === id ? { ...photo, angle } : photo), events:append(previous.events,action) } : previous);
  };
  const retryQuality = (id: string) => {
    setState((previous) => previous.scope === scope ? { ...previous, photos: previous.photos.map((photo) => photo.id === id ? { ...photo, quality: null, thumbnail: null, qualityError: null, revision: photo.revision + 1 } : photo) } : previous);
  };
  const clear = () => { setState(empty(scope)); setError(null); setNextAngle('Overview'); };

  return { photos, primary, retake, bytes, error, nextAngle, setNextAngle, acquire, selectPrimary, requestRetake, prepareFollowUp, cancelRetake, remove, renameAngle, retryQuality, clear, events: current.events };
}
export type CaptureSessionController = ReturnType<typeof useCaptureSession>;

export function CaptureSessionGallery({ session, disabled = false, onRetake, onPrimaryChanged, onClear }: {
  session: CaptureSessionController;
  disabled?: boolean;
  onRetake?: (photo: SessionPhoto) => void;
  onPrimaryChanged?: () => void;
  onClear?: () => void;
}) {
  const [confirmClear, setConfirmClear] = useState(false);
  return (
    <section className="space-y-3 border border-[#223047] bg-[#0b1220] p-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><h3 className="font-semibold text-slate-100">Photo set</h3><p className="mt-1 text-slate-400">{session.photos.length}/{MAX_SESSION_PHOTOS} views · {(session.bytes / 1048576).toFixed(1)}/40 MiB acquired image bytes</p></div>
        {session.photos.length > 0 && <button type="button" disabled={disabled} onClick={() => setConfirmClear((value) => !value)} className="border border-[#354663] px-2 py-1 text-slate-300 disabled:opacity-50">Clear photo set</button>}
      </div>
      {confirmClear && <div className="space-y-2 border border-amber-500/40 bg-amber-950/20 p-2 text-amber-200"><p>Discard every photo and temporary capture-history entry in this session?</p><button type="button" disabled={disabled} onClick={() => { session.clear(); setConfirmClear(false); onClear?.(); }} className="mr-2 border border-rose-500 px-2 py-1 text-rose-300">Discard set</button><button type="button" onClick={() => setConfirmClear(false)} className="border border-[#354663] px-2 py-1">Cancel</button></div>}
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2 text-slate-300">Next view
          <select value={session.nextAngle} disabled={disabled || Boolean(session.retake)} onChange={(e) => session.setNextAngle(e.target.value as PhotoAngle)} className="border border-[#223047] bg-[#151f30] p-1.5 text-slate-100">
            {PHOTO_ANGLES.map((angle) => <option key={angle}>{angle}</option>)}
          </select>
        </label>
        {session.retake && <div className="flex flex-wrap items-center gap-2 text-amber-300">Retaking {session.retake.angle} — next successful acquisition replaces this view. <button type="button" disabled={disabled} onClick={session.cancelRetake} className="border border-[#354663] px-2 py-1">Cancel retake</button></div>}
      </div>
      {session.error && <p role="alert" className="text-amber-300">{session.error}</p>}
      <div className="grid gap-2 sm:grid-cols-2">
        {session.photos.map((photo) => {
          const isPrimary = photo.id === session.primary?.id;
          const status = photo.quality?.overallStatus;
          return (
            <div key={photo.id} className={`space-y-2 border p-2 ${isPrimary ? 'border-sky-500/70' : 'border-[#223047]'}`}>
              <div className="relative flex aspect-[4/3] items-center justify-center bg-[#080d16]">
                {photo.thumbnail ? <img src={photo.thumbnail} alt={photo.angle + ' view'} className="h-full w-full object-contain" /> : <span className="text-slate-500">{photo.qualityError ? 'Preview unavailable' : 'Assessing image…'}</span>}
                {isPrimary && <span className="absolute left-1 top-1 bg-sky-950 px-1.5 py-0.5 text-sky-200">Primary</span>}
              </div>
              <label className="flex items-center gap-2 text-slate-400">View
                <select value={photo.angle} disabled={disabled} onChange={(e) => session.renameAngle(photo.id, e.target.value as PhotoAngle)} className="min-w-0 flex-1 border border-[#223047] bg-[#151f30] p-1 text-slate-100">{PHOTO_ANGLES.map((angle) => <option key={angle}>{angle}</option>)}</select>
              </label>
              <div className="text-[11px] text-slate-400">{photo.source === 'sample' ? 'Calibration sample' : photo.source === 'upload' ? 'File upload' : 'Webcam'} · {new Date(photo.capturedAt).toLocaleTimeString()} · {photo.retakes} retake(s)</div>
              {photo.quality && <div className="space-y-1"><p className={status === 'pass' ? 'text-emerald-400' : status === 'warning' ? 'text-amber-300' : 'text-rose-400'}>{status?.toUpperCase()} · {photo.quality.width} × {photo.quality.height} px</p>{status !== 'pass' && <p className="text-slate-400">{photo.quality.notes.join(' ')}</p>}</div>}
              {(photo.uploadInfo || photo.sampleLabel) && <p className="break-words text-[11px] text-slate-400">{photo.uploadInfo?.fileName ?? photo.sampleLabel}</p>}
              {photo.quality && <details className="border-t border-[#223047] pt-1"><summary className="cursor-pointer text-sky-300">Quality details</summary><ImageQualityCard title={photo.angle + ' quality'} quality={photo.quality} /></details>}
              {photo.qualityError && <p className="text-amber-300">{photo.qualityError} <button type="button" disabled={disabled} onClick={() => session.retryQuality(photo.id)} className="underline">Retry</button></p>}
              <div className="flex flex-wrap gap-1">
                <button type="button" disabled={disabled || isPrimary} onClick={() => { session.selectPrimary(photo.id); onPrimaryChanged?.(); }} className="border border-sky-500/50 px-2 py-1 text-sky-300 disabled:opacity-50">Use as primary</button>
                <button type="button" disabled={disabled} onClick={() => { session.requestRetake(photo.id); onRetake?.(photo); }} className="border border-[#354663] px-2 py-1 text-slate-200 disabled:opacity-50">Retake</button>
                <button type="button" disabled={disabled} onClick={() => { session.remove(photo.id); if (isPrimary) onPrimaryChanged?.(); }} className="border border-[#354663] px-2 py-1 text-rose-300 disabled:opacity-50">Remove</button>
              </div>
            </div>
          );
        })}
      </div>
      {!session.photos.length && <p className="text-slate-400">Acquire an image to begin. The first image is the primary comparison view.</p>}
      {session.events.length > 0 && <details className="border-t border-[#223047] pt-2"><summary className="cursor-pointer text-slate-300">Capture history ({session.events.length})</summary><ul className="mt-2 max-h-40 space-y-1 overflow-y-auto text-slate-400">{[...session.events].reverse().map((item) => <li key={item.id}>{new Date(item.time).toLocaleTimeString()} · {item.text}</li>)}</ul><p className="mt-1 text-[10px] text-slate-500">Retakes retain event history only, not superseded image bytes.</p></details>}
    </section>
  );
}
