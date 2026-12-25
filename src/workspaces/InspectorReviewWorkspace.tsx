import { useMemo, useState, type FormEvent } from 'react';
import { CheckCircle2, ClipboardCheck, ShieldAlert } from 'lucide-react';
import { apiRequest } from '../utils/api';
import { RecordedFollowUp } from '../components/FollowUpReview';
import { DefectClassificationCard } from '../components/DefectClassificationCard';
import { DifferenceHeatmapViewer } from '../components/DifferenceHeatmapViewer';
import { DefectBoxExplorer } from '../components/DefectBoxExplorer';
import { ArchivedPhotoSet } from '../components/ArchivedPhotoSet';
import { ImageQualityCard } from '../components/ImageQualityCard';
import { formatInspectionStatusLabel } from '../utils/coverageMath';
import type { AuthUser, InspectionRecord, InspectionStatus } from '../types';

interface InspectorReviewWorkspaceProps {
  inspections: InspectionRecord[];
  selectedInspectionId: number | null;
  authToken: string | null;
  authUser: AuthUser | null;
  onRequestSignIn: () => void;
  onReviewSubmitted: (updated: InspectionRecord) => void;
  onOpenInDifferenceExplorer: (id: number) => void;
}

export function InspectorReviewWorkspace({
  inspections,
  selectedInspectionId,
  authToken,
  authUser,
  onRequestSignIn,
  onReviewSubmitted,
  onOpenInDifferenceExplorer,
}: InspectorReviewWorkspaceProps) {
  const defaultTarget = useMemo(() => {
    if (selectedInspectionId) {
      const found = inspections.find((i) => i.id === selectedInspectionId);
      if (found) return found;
    }
    return (
      inspections.find((i) => i.status === 'pending_review') ??
      inspections.find((i) => i.status === 'hold') ??
      inspections[0] ??
      null
    );
  }, [inspections, selectedInspectionId]);

  const [activeId, setActiveId] = useState<number>(defaultTarget?.id ?? 0);
  const activeRecord = inspections.find((i) => i.id === activeId) ?? defaultTarget;

  const [disposition, setDisposition] = useState<InspectionStatus>('approved');
  const [reviewNotes, setReviewNotes] = useState<string>('');
  const [acknowledgedDisclaimer, setAcknowledgedDisclaimer] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const approvalBlocked = !!activeRecord?.photoSet?.followUp?.decision.requiresRetake;
  const effectiveDisposition = approvalBlocked && disposition === 'approved' ? 'hold' : disposition;
  const canReviewRole = authUser && (authUser.role === 'inspector' || authUser.role === 'admin');

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);

    if (!authToken || !authUser) {
      onRequestSignIn();
      return;
    }
    if (!canReviewRole) {
      setError('Only Certified Inspectors or Administrators can submit formal inspection dispositions.');
      return;
    }
    if (!activeRecord) return;
    if (!acknowledgedDisclaimer) {
      setError('Confirm physical/visual verification acknowledgement before signing disposition.');
      return;
    }
    if (reviewNotes.trim().length < 5) {
      setError('Enter concise inspector review rationale (minimum 5 characters).');
      return;
    }

    setSubmitting(true);
    try {
      const updated = await apiRequest<InspectionRecord>(`/api/inspections/${activeRecord.id}/review`, {
        method: 'POST',
        token: authToken,
        body: {
          status: effectiveDisposition,
          reviewNotes: reviewNotes.trim(),
        },
      });
      setSuccessMsg(`Recorded ${formatInspectionStatusLabel(updated.status)} disposition for ${updated.recordCode}.`);
      setReviewNotes('');
      setAcknowledgedDisclaimer(false);
      onReviewSubmitted(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to submit review.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="border-b border-[#223047] pb-3.5">
        <h1 className="text-lg font-semibold tracking-tight text-slate-100">
          Certified Inspector Review Queue
        </h1>
        <p className="text-xs text-slate-400">
          Human-in-the-loop maintenance sign-off for queued 4 BRD aero-engine inspection records
        </p>
      </div>

      {/* Mandatory Engineering Non-Certification Banner */}
      <div className="flex items-start gap-3 border border-amber-500/40 bg-amber-950/20 px-4 py-3 text-xs text-amber-200">
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
        <div>
          <span className="font-semibold text-amber-300">
            Inspection Assistance Only — Not an Independent Airworthiness Certification System:
          </span>{' '}
          All computer vision indications and 3D deviation metrics are decision-support aids. Only a certified 4 BRD maintenance inspector may determine component serviceability or release an aero-engine.
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        {/* Queue List */}
        <section className="border border-[#223047] bg-[#0f1724] xl:col-span-4">
          <div className="border-b border-[#223047] px-4 py-2.5 text-xs font-semibold text-slate-100">
            Inspection Records ({inspections.filter((i) => i.status === 'pending_review' || i.status === 'hold').length} Open)
          </div>
          <div className="max-h-[580px] divide-y divide-[#1b293f] overflow-y-auto">
            {inspections.map((rec) => {
              const selected = activeRecord?.id === rec.id;
              return (
                <button
                  key={rec.id}
                  type="button"
                  disabled={submitting}
                  onClick={() => {
                    if (rec.id !== activeRecord?.id) {
                      setReviewNotes('');
                      setAcknowledgedDisclaimer(false);
                      setDisposition('approved');
                    }
                    setActiveId(rec.id);
                    setError(null);
                    setSuccessMsg(null);
                  }}
                  className={`block w-full px-4 py-3 text-left transition-colors ${
                    selected ? 'bg-sky-500/15' : 'hover:bg-[#151f30]/60'
                  }`}
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-mono font-semibold text-sky-300">{rec.recordCode}</span>
                    <span
                      className={`font-mono text-[11px] ${
                        rec.status === 'approved'
                          ? 'text-emerald-400'
                          : rec.status === 'rejected'
                            ? 'text-rose-400'
                            : 'text-amber-400'
                      }`}
                    >
                      {formatInspectionStatusLabel(rec.status)}
                    </span>
                  </div>
                  <div className="mt-0.5 text-xs font-medium text-slate-100">
                    {rec.componentName} · {rec.serialNumber}
                  </div>
                  <div className="mt-0.5 font-mono text-[11px] text-slate-400">
                    {rec.engineSerial} · {rec.indicationsCount} ind · Max {rec.maxDeviationMm.toFixed(3)} mm
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* Active Review Panel */}
        <section className="border border-[#223047] bg-[#0f1724] p-4 xl:col-span-8">
          {activeRecord ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#223047] pb-3">
                <div>
                  <div className="font-mono text-xs text-sky-400">
                    {activeRecord.recordCode} · {activeRecord.engineSerial}
                  </div>
                  <h2 className="text-base font-semibold text-slate-100">
                    {activeRecord.componentName} — Serial {activeRecord.serialNumber} (Blade #{activeRecord.bladeIndex})
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => onOpenInDifferenceExplorer(activeRecord.id)}
                  className="border border-[#223047] bg-[#151f30] px-3 py-1.5 text-xs text-slate-200 hover:border-sky-500/60"
                >
                  Open Full Difference Explorer
                </button>
              </div>

              {/* Reference vs Capture Side-by-Side */}
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div className="relative border border-[#223047] bg-[#080d16]">
                  <img
                    src={activeRecord.referenceImageUrl}
                    alt="Reference baseline"
                    referrerPolicy="no-referrer"
                    className="h-52 w-full object-contain"
                  />
                  <span className="absolute top-2 left-2 bg-[#0b1220]/90 px-2 py-0.5 font-mono text-[10px] text-sky-300">
                    REFERENCE
                  </span>
                </div>
                <div className="relative border border-[#223047] bg-[#080d16]">
                  <img
                    src={activeRecord.capturedImageUrl}
                    alt="Captured blade"
                    referrerPolicy="no-referrer"
                    className="h-52 w-full object-contain"
                  />
                  <span className="absolute top-2 left-2 bg-[#0b1220]/90 px-2 py-0.5 font-mono text-[10px] text-amber-300">
                    CAPTURED ({activeRecord.indicationsCount} INDICATIONS)
                  </span>
                </div>
              </div>

              {activeRecord.diffAnalysis.boxProfile ? <DefectBoxExplorer key={activeRecord.id} diff={activeRecord.diffAnalysis} referenceUrl={activeRecord.referenceImageUrl} captureUrl={activeRecord.capturedImageUrl} /> : <p className="text-xs text-slate-400">Legacy indication coordinates are not projected on the original capture. Open Difference Explorer for the recorded comparison.</p>}

              <RecordedFollowUp followUp={activeRecord.photoSet?.followUp} primary={activeRecord.diffAnalysis.classification} photos={activeRecord.photoSet?.photos} primaryId={activeRecord.photoSet?.primaryPhotoId} />
              <DefectClassificationCard classification={activeRecord.diffAnalysis.classification} recorded />
              {activeRecord.photoSet?.heatmap ? <details className="space-y-2 text-xs"><summary className="cursor-pointer text-sky-300">View archived difference heatmap</summary><DifferenceHeatmapViewer key={activeRecord.id} diff={activeRecord.diffAnalysis} heatmapUrl={activeRecord.photoSet.heatmap.imageUrl} referenceUrl={activeRecord.referenceImageUrl} captureUrl={activeRecord.capturedImageUrl} archived={activeRecord.photoSet.heatmap} /></details> : <p className="text-xs text-slate-400">No stored heatmap derivative (legacy record).</p>}
              {/* Quantitative Metrics */}
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                <div className="border border-[#223047] bg-[#0b1220] p-2.5">
                  <div className="text-[11px] text-slate-400">Optical Quality</div>
                  <div className={`mt-0.5 font-mono text-xs font-semibold uppercase ${activeRecord.qualityMetrics.overallStatus === 'pass' ? 'text-emerald-400' : activeRecord.qualityMetrics.overallStatus === 'warning' ? 'text-amber-300' : 'text-rose-400'}`}>
                    {activeRecord.qualityMetrics.overallStatus} (Var {activeRecord.qualityMetrics.sharpnessVariance})
                  </div>
                </div>
                <div className="border border-[#223047] bg-[#0b1220] p-2.5">
                  <div className="text-[11px] text-slate-400">Reference SSIM</div>
                  <div className="mt-0.5 font-mono text-xs font-semibold text-sky-300">
                    {(activeRecord.diffAnalysis.ssimScore * 100).toFixed(2)}%
                  </div>
                </div>
                <div className="border border-[#223047] bg-[#0b1220] p-2.5">
                  <div className="text-[11px] text-slate-400">3D Max Offset</div>
                  <div className="mt-0.5 font-mono text-xs font-semibold text-amber-300">
                    {activeRecord.maxDeviationMm.toFixed(3)} mm
                  </div>
                </div>
                <div className="border border-[#223047] bg-[#0b1220] p-2.5">
                  <div className="text-[11px] text-slate-400">Current Status</div>
                  <div className="mt-0.5 font-mono text-xs font-semibold text-slate-100">
                    {formatInspectionStatusLabel(activeRecord.status)}
                  </div>
                </div>
              </div>

              <ArchivedPhotoSet key={activeRecord.id} photoSet={activeRecord.photoSet} />
              <details className="space-y-2 border border-[#223047] bg-[#0b1220] p-3 text-xs">
                <summary className="cursor-pointer font-medium text-slate-200">Recorded image quality details</summary>
                <ImageQualityCard title="Captured image quality" quality={activeRecord.qualityMetrics} />
                {activeRecord.metadata?.referenceQuality ? <ImageQualityCard title="Reference image quality" quality={activeRecord.metadata.referenceQuality} /> : <p className="text-slate-400">Reference assessment not recorded (legacy record).</p>}
              </details>
              {activeRecord.metadata?.qualityWarningAcknowledged && <div className="space-y-1 border border-amber-500/40 bg-amber-950/20 p-3 text-xs text-amber-200"><p className="font-semibold">Operator continued with a quality warning</p><p className="break-words">{activeRecord.metadata.qualityWarningReason || 'Reason not recorded.'}</p></div>}

              {activeRecord.reviewedBy && (
                <div className="border border-[#223047] bg-[#0b1220] p-3 text-xs">
                  <div className="font-mono text-[11px] text-slate-400">
                    PRIOR REVIEW BY {activeRecord.reviewedBy} ON {activeRecord.reviewedAt?.slice(0, 19).replace('T', ' ')} UTC
                  </div>
                  <div className="mt-1 text-slate-200">{activeRecord.reviewNotes}</div>
                </div>
              )}

              {/* Inspector Disposition Form */}
              <form onSubmit={handleSubmit} className="space-y-3 border border-[#223047] bg-[#0b1220] p-4">
                <div className="flex items-center justify-between">
                  <h3 className="flex items-center gap-1.5 text-xs font-semibold text-slate-100">
                    <ClipboardCheck className="h-4 w-4 text-sky-400" />
                    Record Certified Inspector Disposition
                  </h3>
                  {authUser && (
                    <span className="font-mono text-[11px] text-slate-400">
                      Signing as: {authUser.fullName} ({authUser.badgeNumber})
                    </span>
                  )}
                </div>

                {approvalBlocked && <p role="alert" className="border border-amber-500/40 bg-amber-950/20 p-2 text-xs text-amber-200">Approval is blocked because photo evidence is unresolved. Record hold or rejection and obtain a new inspection with resolved evidence.</p>}
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  {(
                    [
                      ['approved', 'Approved — Within Limits', 'border-emerald-500/70 bg-emerald-500/15 text-emerald-300'],
                      ['hold', 'Hold — Engineering / NDT', 'border-amber-500/70 bg-amber-500/15 text-amber-300'],
                      ['rejected', 'Rejected — Replace Blade', 'border-rose-500/70 bg-rose-500/15 text-rose-300'],
                    ] as const
                  ).map(([val, label, activeClass]) => (
                    <button
                      key={val}
                      type="button"
                      disabled={submitting || (val === 'approved' && approvalBlocked)}
                      onClick={() => setDisposition(val)}
                      className={`border px-3 py-2 text-xs font-medium transition-colors disabled:opacity-50 ${
                        effectiveDisposition === val
                          ? activeClass
                          : 'border-[#223047] bg-[#0f1724] text-slate-300 hover:border-slate-500'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div>
                  <label htmlFor="inspector-rationale" className="mb-1 block text-xs text-slate-300">
                    Inspector Findings & Maintenance Rationale
                  </label>
                  <textarea
                    id="inspector-rationale"
                    rows={3}
                    required
                    value={reviewNotes}
                    onChange={(e) => setReviewNotes(e.target.value)}
                    placeholder="Document physical verification result, applicable AMM limit reference, and required corrective action..."
                    className="w-full border border-[#223047] bg-[#080d16] px-3 py-2 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                  />
                </div>

                <label className="flex cursor-pointer items-start gap-2 text-xs text-slate-300">
                  <input
                    type="checkbox"
                    checked={acknowledgedDisclaimer}
                    onChange={(e) => setAcknowledgedDisclaimer(e.target.checked)}
                    className="mt-0.5 accent-sky-500"
                  />
                  <span>
                    I confirm this disposition is based on my certified inspection authority and not solely on automated visual assistance outputs.
                  </span>
                </label>

                {error && (
                  <div className="border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                    {error}
                  </div>
                )}

                {successMsg && (
                  <div className="flex items-center gap-2 border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                    {successMsg}
                  </div>
                )}

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={submitting}
                    className="border border-sky-500 bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50"
                  >
                    {submitting
                      ? 'Saving Disposition...'
                      : authUser
                        ? 'Submit Inspector Disposition'
                        : 'Sign In as Inspector'}
                  </button>
                </div>
              </form>
            </div>
          ) : (
            <div className="py-12 text-center text-xs text-slate-500">
              No inspection records available for review.
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
