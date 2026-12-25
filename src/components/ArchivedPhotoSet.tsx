import { useState } from 'react';
import type { InspectionPhotoSet } from '../types';
import { ImageQualityCard } from './ImageQualityCard';

export function ArchivedPhotoSet({ photoSet }: { photoSet?: InspectionPhotoSet | null }) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  if (!photoSet) return <p className="text-xs text-slate-400">Legacy single-image record; no photo-set manifest.</p>;
  const photo = photoSet.photos.find((item) => item.id === selectedId) ?? photoSet.photos.find((item) => item.id === photoSet.primaryPhotoId);
  if (!photo) return <p role="alert" className="text-xs text-amber-300">Archive manifest is incomplete.</p>;
  const valid = /^\/api\/uploads\/[a-f0-9-]+\.(jpg|jpeg|png|webp)$/.test(photo.imageUrl);
  return (
    <section className="space-y-3 border border-[#223047] bg-[#0b1220] p-3 text-xs">
      <h3 className="font-semibold text-slate-100">Archived photo set · {photoSet.photos.length} views</h3>
      <p className="text-slate-400">Only the primary view was used for difference analysis. Extra views support visual review.</p>
      <div className="flex flex-wrap gap-1.5">
        {photoSet.photos.map((item) => <button key={item.id} type="button" aria-pressed={photo.id === item.id} onClick={() => { setSelectedId(item.id); setFailedUrl(null); }} className={`border px-2 py-1 ${photo.id === item.id ? 'border-sky-400 text-sky-200' : 'border-[#354663] text-slate-300'}`}>
          {item.angle}{item.id === photoSet.primaryPhotoId ? ' · Primary' : ''} · {item.quality.overallStatus}
        </button>)}
      </div>
      {valid && failedUrl !== photo.imageUrl ? <img key={photo.imageUrl} src={photo.imageUrl} alt={photo.angle + ' archived blade photo'} onError={() => setFailedUrl(photo.imageUrl)} className="max-h-72 w-full border border-[#223047] bg-[#080d16] object-contain" /> : <p role="alert" className="text-amber-300">Archived image unavailable.</p>}
      <p className="break-words text-slate-300">{photo.source === 'sample' ? 'Calibration sample' : photo.source} · {new Date(photo.capturedAt).toLocaleString()} · {photo.retakes} retakes · {(photo.byteLength / 1024).toFixed(1)} KiB</p>
      <ImageQualityCard title={photo.angle + ' quality'} quality={photo.quality} />
      <details className="space-y-1">
        <summary className="cursor-pointer text-slate-300">Capture metadata and stored checksums</summary>
        <p className="break-all text-slate-400">Photo SHA-256: {photo.sha256}</p>
        <p className="break-all text-slate-400">Reference SHA-256: {photoSet.referenceSha256}</p>
        <p className="break-all text-slate-400">Reference source: {photoSet.referenceSourceUrl}</p>
        <p className="text-slate-400">Archived {new Date(photoSet.archivedAt).toLocaleString()}</p>
        <pre className="whitespace-pre-wrap break-all text-[11px] text-slate-400">{JSON.stringify(photo.captureMetadata, null, 2)}</pre>
        <p className="text-slate-500">Stored checksums are capture-time identifiers; they are not proof of current file integrity.</p>
      </details>
      <details className="space-y-1">
        <summary className="cursor-pointer text-slate-300">Capture history ({photoSet.history.length} entries)</summary>
        {photoSet.history.map((event) => <p key={event.id} className="break-words text-slate-400">{new Date(event.time).toLocaleString()} · {event.text}</p>)}
      </details>
    </section>
  );
}
