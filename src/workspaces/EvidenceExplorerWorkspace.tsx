import { useMemo, useState } from 'react';
import { Eye, FileText, ScanEye, Search } from 'lucide-react';
import { RecordedFollowUp } from '../components/FollowUpReview';
import { DefectClassificationCard } from '../components/DefectClassificationCard';
import { DifferenceHeatmapViewer } from '../components/DifferenceHeatmapViewer';
import { DefectBoxExplorer } from '../components/DefectBoxExplorer';
import { ArchivedPhotoSet } from '../components/ArchivedPhotoSet';
import { ImageQualityCard } from '../components/ImageQualityCard';
import { formatInspectionStatusLabel } from '../utils/coverageMath';
import type { EvidenceIssue, InspectionRecord, InspectionStatus, RecordedCaptureSource } from '../types';

interface EvidenceExplorerWorkspaceProps {
  inspections: InspectionRecord[];
  selectedInspectionId?: number | null;
  evidenceIssues?: EvidenceIssue[];
  onOpenDifference: (id: number) => void;
  onOpenReview: (id: number) => void;
  onOpenReport: (id: number) => void;
}

const CAPTURE_SOURCE_LABEL: Record<RecordedCaptureSource, string> = {
  webcam: 'Webcam', upload: 'File upload', calibration_sample: 'Calibration sample', unknown: 'Unknown',
};
function recordedSource(record: InspectionRecord): RecordedCaptureSource {
  const source = record.metadata?.captureSource;
  return source === 'webcam' || source === 'upload' || source === 'calibration_sample' ? source : 'unknown';
}

function EvidenceImage({ url, label }: { url: string; label: string }) {
  const [failed, setFailed] = useState(false);
  // Limit this preview to the workstation's two supported local image paths.
  const valid = /^\/api\/uploads\/[a-f0-9-]+\.(jpg|jpeg|png|webp)$/.test(url) ||
    /^\/src\/assets\/images\/[A-Za-z0-9_-]+\.(jpg|jpeg|png|webp)$/i.test(url);
  return (
    <div className="aspect-[4/3] overflow-hidden border border-[#223047] bg-[#080d16]">
      {failed || !valid ? <div role="status" className="flex h-full items-center justify-center p-4 text-center text-xs text-amber-300">{valid ? 'Image unavailable or could not be decoded.' : 'Invalid local image reference.'}</div> :
        <img src={url} alt={label} referrerPolicy="no-referrer" onError={() => setFailed(true)} className="h-full w-full object-contain" />}
    </div>
  );
}

export function EvidenceExplorerWorkspace({
  inspections,
  selectedInspectionId = null,
  evidenceIssues = [],
  onOpenDifference,
  onOpenReview,
  onOpenReport,
}: EvidenceExplorerWorkspaceProps) {
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | InspectionStatus>('all');
  const [onlyIndications, setOnlyIndications] = useState(false);
  const [sourceFilter, setSourceFilter] = useState<RecordedCaptureSource | 'all'>('all');
  const [selectedId, setSelectedId] = useState<number | null>(selectedInspectionId ?? inspections[0]?.id ?? null);

  const filtered = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return inspections.filter((rec) => {
      if (statusFilter !== 'all' && rec.status !== statusFilter) return false;
      if (sourceFilter !== 'all' && recordedSource(rec) !== sourceFilter) return false;
      if (onlyIndications && rec.indicationsCount === 0) return false;
      if (!q) return true;
      return (
        rec.recordCode.toLowerCase().includes(q) ||
        rec.serialNumber.toLowerCase().includes(q) ||
        rec.componentName.toLowerCase().includes(q) ||
        rec.engineSerial.toLowerCase().includes(q) ||
        rec.technicianName.toLowerCase().includes(q)
      );
    });
  }, [inspections, searchTerm, statusFilter, onlyIndications, sourceFilter]);

  const activeRecord = filtered.find((r) => r.id === selectedId) ?? filtered[0] ?? null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#223047] pb-3.5">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-slate-100">
            Evidence Explorer
          </h1>
          <p className="text-xs text-slate-400">
            Local SQLite inspection archive with captured image references, optical quality logs, and geometric deviation evidence
          </p>
        </div>
        <div className="font-mono text-xs text-slate-400">
          Showing {filtered.length} of {inspections.length} archived records
        </div>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center gap-3 border border-[#223047] bg-[#0f1724] p-3">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            aria-label="Search evidence records"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search by record code, blade S/N, engine, technician..."
            className="w-full border border-[#223047] bg-[#080d16] py-1.5 pr-3 pl-8 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
          />
        </div>

        <div className="flex items-center gap-1">
          {(
            [
              ['all', 'All'],
              ['pending_review', 'Pending Review'],
              ['hold', 'Hold'],
              ['approved', 'Approved'],
              ['rejected', 'Rejected'],
            ] as const
          ).map(([val, label]) => (
            <button
              key={val}
              type="button"
              onClick={() => setStatusFilter(val)}
              className={`border px-2.5 py-1.5 text-xs whitespace-nowrap ${
                statusFilter === val
                  ? 'border-sky-500 bg-sky-500/20 text-sky-200'
                  : 'border-[#223047] bg-[#151f30] text-slate-300'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <label className="flex items-center gap-2 text-xs text-slate-300">Capture source
          <select aria-label="Capture source" value={sourceFilter} onChange={(event) => setSourceFilter(event.target.value as RecordedCaptureSource | 'all')} className="border border-[#223047] bg-[#151f30] px-2 py-1.5 text-slate-100">
            <option value="all">All sources</option>
            {(Object.keys(CAPTURE_SOURCE_LABEL) as RecordedCaptureSource[]).map((source) => <option key={source} value={source}>{CAPTURE_SOURCE_LABEL[source]}</option>)}
          </select>
        </label>

        <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-300 whitespace-nowrap">
          <input
            type="checkbox"
            checked={onlyIndications}
            onChange={(e) => setOnlyIndications(e.target.checked)}
            className="accent-sky-500"
          />
          Indications Only
        </label>
      </div>

      {/* Table + Selected Evidence Drawer */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <section className="overflow-x-auto border border-[#223047] bg-[#0f1724] xl:col-span-8">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[#223047] bg-[#0b1220] text-[11px] text-slate-400">
                <th className="px-3.5 py-2.5 font-medium">Record</th>
                <th className="px-3 py-2.5 font-medium">Engine / Component</th>
                <th className="px-3 py-2.5 font-medium">Serial / Slot</th>
                <th className="px-3 py-2.5 font-medium">SSIM</th>
                <th className="px-3 py-2.5 font-medium">Indications</th>
                <th className="px-3 py-2.5 font-medium">Disposition</th>
                <th className="px-3.5 py-2.5 font-medium">Date</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1b293f]">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-400">
                    No archived evidence records match the current filter criteria.
                  </td>
                </tr>
              ) : (
                filtered.map((rec) => {
                  const selected = activeRecord?.id === rec.id;
                  return (
                    <tr
                      key={rec.id}
                      onClick={() => setSelectedId(rec.id)}
                      className={`cursor-pointer transition-colors ${
                        selected ? 'bg-sky-500/15' : 'hover:bg-[#151f30]/70'
                      }`}
                    >
                      <td className="px-3.5 py-2.5 font-mono font-semibold text-sky-300">
                        <button type="button" onClick={() => setSelectedId(rec.id)} className="text-left hover:text-sky-200">{rec.recordCode}</button>
                        <div className="mt-1 font-sans font-normal text-[11px] text-slate-400">{CAPTURE_SOURCE_LABEL[recordedSource(rec)]}</div>
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="font-medium text-slate-100">{rec.componentName}</div>
                        <div className="font-mono text-[11px] text-slate-400">{rec.engineSerial}</div>
                      </td>
                      <td className="px-3 py-2.5 font-mono text-slate-200">
                        {rec.serialNumber} <span className="text-slate-500">#{rec.bladeIndex}</span>
                      </td>
                      <td className="px-3 py-2.5 font-mono text-slate-200">
                        {(rec.diffAnalysis.ssimScore * 100).toFixed(1)}%
                      </td>
                      <td className="px-3 py-2.5 font-mono">
                        <span className={rec.indicationsCount > 0 ? 'font-semibold text-amber-400' : 'text-slate-400'}>
                          {rec.indicationsCount}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 font-mono text-[11px]">
                        <span
                          className={
                            rec.status === 'approved'
                              ? 'text-emerald-400'
                              : rec.status === 'rejected'
                                ? 'text-rose-400'
                                : 'text-amber-400'
                          }
                        >
                          {formatInspectionStatusLabel(rec.status)}
                        </span>
                      </td>
                      <td className="px-3.5 py-2.5 font-mono text-slate-400">
                        {rec.createdAt.slice(0, 10)}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </section>

        {/* Evidence Inspector Detail */}
        <aside className="flex flex-col border border-[#223047] bg-[#0f1724] p-4 xl:col-span-4">
          {activeRecord ? (
            <div className="flex flex-1 flex-col space-y-3.5 text-xs">
              <div className="border-b border-[#223047] pb-2">
                <div className="font-mono text-[11px] text-sky-400">{activeRecord.recordCode}</div>
                <h2 className="text-sm font-semibold text-slate-100">
                  {activeRecord.componentName} · {activeRecord.serialNumber}
                </h2>
              </div>

              <div>
                <div className="mb-1 text-slate-400">Captured image · {CAPTURE_SOURCE_LABEL[recordedSource(activeRecord)]}</div>
                <EvidenceImage key={activeRecord.id + ':capture:' + activeRecord.capturedImageUrl} url={activeRecord.capturedImageUrl} label={`Evidence ${activeRecord.recordCode}`} />
              </div>
              <div>
                <div className="mb-1 text-slate-400">Recorded reference image</div>
                <EvidenceImage key={activeRecord.id + ':reference:' + activeRecord.referenceImageUrl} url={activeRecord.referenceImageUrl} label={`Reference for ${activeRecord.recordCode}`} />
              </div>
              {activeRecord.diffAnalysis.boxProfile && <details className="space-y-2 text-xs"><summary className="cursor-pointer text-sky-300">View archived defect boxes</summary><DefectBoxExplorer key={activeRecord.id} diff={activeRecord.diffAnalysis} referenceUrl={activeRecord.referenceImageUrl} captureUrl={activeRecord.capturedImageUrl} /></details>}
              <RecordedFollowUp followUp={activeRecord.photoSet?.followUp} primary={activeRecord.diffAnalysis.classification} photos={activeRecord.photoSet?.photos} primaryId={activeRecord.photoSet?.primaryPhotoId} />
              <DefectClassificationCard classification={activeRecord.diffAnalysis.classification} recorded />
              {activeRecord.photoSet?.heatmap ? <details className="space-y-2 text-xs"><summary className="cursor-pointer text-sky-300">View archived difference heatmap</summary><DifferenceHeatmapViewer key={activeRecord.id} diff={activeRecord.diffAnalysis} heatmapUrl={activeRecord.photoSet.heatmap.imageUrl} referenceUrl={activeRecord.referenceImageUrl} captureUrl={activeRecord.capturedImageUrl} archived={activeRecord.photoSet.heatmap} /></details> : <p className="text-xs text-slate-400">No stored heatmap derivative (legacy record).</p>}
              {evidenceIssues.filter((issue) => issue.inspectionId === activeRecord.id).map((issue) => (
                <p key={`${issue.field}-${issue.photoId ?? ''}`} role="status" className="border border-amber-500/30 bg-amber-950/20 p-2 text-amber-300">{issue.field === 'captured_image' ? 'Captured image' : issue.field === 'additional_photo' ? `Additional photo (${issue.angle ?? 'view'})` : issue.field === 'difference_heatmap' ? 'Difference heatmap' : 'Reference image'}: {issue.status.replace(/_/g, ' ')} at last dashboard check.</p>
              ))}
              <p className="text-[11px] text-slate-400">Recorded capture source does not establish image authenticity or physical inspection provenance.</p>

              <div className="divide-y divide-[#1b293f] border border-[#223047] bg-[#0b1220] font-mono text-[11px]">
                <div className="flex justify-between px-3 py-2">
                  <span className="text-slate-400">Inspection Type</span>
                  <span className="text-slate-200">{activeRecord.inspectionType}</span>
                </div>
                <div className="flex justify-between px-3 py-2">
                  <span className="text-slate-400">Technician</span>
                  <span className="text-slate-200">{activeRecord.technicianName}</span>
                </div>
                <div className="flex justify-between px-3 py-2">
                  <span className="text-slate-400">Optical Quality</span>
                  <span className={`uppercase ${activeRecord.qualityMetrics.overallStatus === 'pass' ? 'text-emerald-400' : activeRecord.qualityMetrics.overallStatus === 'warning' ? 'text-amber-300' : 'text-rose-400'}`}>
                    {activeRecord.qualityMetrics.overallStatus} (Var {activeRecord.qualityMetrics.sharpnessVariance})
                  </span>
                </div>
                <div className="flex justify-between px-3 py-2">
                  <span className="text-slate-400">3D Max Offset</span>
                  <span className="text-slate-200">{activeRecord.maxDeviationMm.toFixed(3)} mm</span>
                </div>
                <div className="flex justify-between px-3 py-2">
                  <span className="text-slate-400">Reviewed By</span>
                  <span className="text-slate-200">{activeRecord.reviewedBy ?? 'Pending'}</span>
                </div>
              </div>

              <ArchivedPhotoSet key={activeRecord.id} photoSet={activeRecord.photoSet} />
              <details className="space-y-2 border border-[#223047] bg-[#0b1220] p-3 text-xs">
                <summary className="cursor-pointer font-medium text-slate-200">Recorded image quality details</summary>
                <ImageQualityCard title="Captured image quality" quality={activeRecord.qualityMetrics} />
                {activeRecord.metadata?.referenceQuality ? <ImageQualityCard title="Reference image quality" quality={activeRecord.metadata.referenceQuality} /> : <p className="text-slate-400">Reference assessment not recorded (legacy record).</p>}
              </details>
              {activeRecord.metadata?.qualityWarningAcknowledged && <div className="space-y-1 border border-amber-500/40 bg-amber-950/20 p-3 text-xs text-amber-200"><p className="font-semibold">Operator continued with a quality warning</p><p className="break-words">{activeRecord.metadata.qualityWarningReason || 'Reason not recorded.'}</p></div>}

              {activeRecord.metadata.technicianNotes && (
                <div className="border border-[#223047] bg-[#0b1220] p-2.5 text-[11px] text-slate-300">
                  <span className="font-semibold text-slate-400">Technician Notes: </span>
                  {activeRecord.metadata.technicianNotes}
                </div>
              )}

              <div className="mt-auto grid grid-cols-3 gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => onOpenDifference(activeRecord.id)}
                  className="flex items-center justify-center gap-1 border border-[#223047] bg-[#151f30] px-2 py-2 text-[11px] font-medium text-slate-200 hover:border-sky-500/60"
                >
                  <ScanEye className="h-3.5 w-3.5" />
                  Diff
                </button>
                <button
                  type="button"
                  onClick={() => onOpenReview(activeRecord.id)}
                  className="flex items-center justify-center gap-1 border border-sky-500 bg-sky-600 px-2 py-2 text-[11px] font-semibold text-white hover:bg-sky-500"
                >
                  <Eye className="h-3.5 w-3.5" />
                  Review
                </button>
                <button
                  type="button"
                  onClick={() => onOpenReport(activeRecord.id)}
                  className="flex items-center justify-center gap-1 border border-[#223047] bg-[#151f30] px-2 py-2 text-[11px] font-medium text-slate-200 hover:border-sky-500/60"
                >
                  <FileText className="h-3.5 w-3.5" />
                  PDF
                </button>
              </div>
            </div>
          ) : (
            <div className="flex h-full items-center justify-center text-xs text-slate-500">
              Select an inspection record to view evidence details.
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
