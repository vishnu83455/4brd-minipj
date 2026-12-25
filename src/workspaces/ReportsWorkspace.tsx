import { useEffect, useMemo, useRef, useState } from 'react';
import { Download, FileText } from 'lucide-react';
import { apiRequest } from '../utils/api';
import { prepareInspectionPdfReport, downloadInspectionPdfReport } from '../utils/pdfReport';
import { formatInspectionStatusLabel } from '../utils/coverageMath';
import type { AuthUser, InspectionRecord, ReportLogRecord } from '../types';

interface ReportsWorkspaceProps {
  inspections: InspectionRecord[];
  reports: ReportLogRecord[];
  selectedInspectionId: number | null;
  authToken: string | null;
  authUser: AuthUser | null;
  onRequestSignIn: () => void;
  onReportGenerated: () => void;
}

export function ReportsWorkspace({
  inspections,
  reports,
  selectedInspectionId,
  authToken,
  authUser,
  onRequestSignIn,
  onReportGenerated,
}: ReportsWorkspaceProps) {
  const initialId = selectedInspectionId ?? inspections[0]?.id ?? 0;
  const [targetId, setTargetId] = useState<number>(initialId);
  const [generating, setGenerating] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const exportGeneration = useRef(0);
  useEffect(() => () => { exportGeneration.current++; }, [authToken]);

  const selectedInspection = useMemo(
    () => inspections.find((i) => i.id === targetId) ?? inspections[0] ?? null,
    [inspections, targetId]
  );

  const handleGeneratePdf = async () => {
    setError(null);
    setStatusMessage(null);
    if (!selectedInspection) return;

    setGenerating(true);
    const generation = ++exportGeneration.current;
    const current = () => generation === exportGeneration.current;
    try {
      if (!authToken || !authUser) {
        onRequestSignIn();
        return;
      }
      const doc = await prepareInspectionPdfReport(selectedInspection, authToken);
      if (!current()) return;
      const logged = await apiRequest<Pick<ReportLogRecord, 'reportCode' | 'generatedBy' | 'createdAt'>>('/api/reports', {
        method: 'POST',
        token: authToken,
        body: {
          inspectionId: selectedInspection.id,
          expectedDisposition: selectedInspection.status,
          expectedReviewedAt: selectedInspection.reviewedAt,
        },
      });
      if (!current()) return; // A signed-out or closed workspace cannot deliver prepared evidence.
      onReportGenerated();
      downloadInspectionPdfReport(doc, selectedInspection.recordCode, logged.reportCode, logged.generatedBy, logged.createdAt);
      setStatusMessage(`PDF download requested for ${logged.reportCode}. The export event is recorded in the local report registry.`);
    } catch (err) {
      if (current()) setError(err instanceof Error ? err.message : 'PDF report generation failed.');
    } finally {
      if (current()) setGenerating(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#223047] pb-3.5">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-slate-100">
            Maintenance Inspection Reports (Offline PDF)
          </h1>
          <p className="text-xs text-slate-400">
            Export local PDF dossiers with archived photos, mapped indications, classification, heatmap, retake history and recorded inspector disposition.
          </p>
        </div>
        {!authUser && (
          <button
            type="button"
            onClick={onRequestSignIn}
            className="border border-[#223047] bg-[#151f30] px-3 py-1.5 text-xs text-slate-200 hover:border-sky-500/60"
          >
            Sign In to Export Reports
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        {/* Report Builder & Live Preview */}
        <section className="space-y-4 border border-[#223047] bg-[#0f1724] p-4 xl:col-span-7">
          <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[#223047] pb-3">
            <div className="min-w-[260px] flex-1">
              <label htmlFor="report-inspection-select" className="mb-1 block text-xs text-slate-300">
                Select Inspection Record to Export
              </label>
              <select
                id="report-inspection-select"
                disabled={generating}
                value={selectedInspection?.id ?? ''}
                onChange={(e) => setTargetId(Number(e.target.value))}
                className="w-full border border-[#223047] bg-[#080d16] px-3 py-2 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
              >
                {inspections.map((ins) => (
                  <option key={ins.id} value={ins.id}>
                    {ins.recordCode} · {ins.engineSerial} · {ins.componentName} ({ins.serialNumber})
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              onClick={handleGeneratePdf}
              disabled={generating || !selectedInspection}
              className="flex items-center gap-2 border border-sky-500 bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50 whitespace-nowrap"
            >
              <Download className="h-4 w-4" />
              {generating ? 'Preparing verified evidence...' : 'Generate & Download PDF Report'}
            </button>
          </div>

          {error && (
            <div className="border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-300">
              {error}
            </div>
          )}
          {statusMessage && (
            <div className="border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs text-emerald-300">
              {statusMessage}
            </div>
          )}

          {/* Structured Engineering Dossier Preview */}
          {selectedInspection && (
            <div className="space-y-3 border border-[#223047] bg-[#0b1220] p-4 text-xs">
              <div className="flex items-center justify-between border-b border-[#1b293f] pb-2.5">
                <div className="flex items-center gap-2 font-semibold text-slate-100">
                  <FileText className="h-4 w-4 text-sky-400" />
                  Dossier Preview — {selectedInspection.recordCode}
                </div>
                <span className="font-mono text-[11px] text-amber-400">
                  INSPECTION ASSISTANCE REPORT (NON-CERTIFICATION)
                </span>
              </div>

              <div className="grid grid-cols-2 gap-y-2 font-mono text-[11px]">
                <div>
                  <span className="text-slate-400">Engine: </span>
                  <span className="text-slate-100">{selectedInspection.engineSerial} ({selectedInspection.engineModel})</span>
                </div>
                <div>
                  <span className="text-slate-400">Component: </span>
                  <span className="text-slate-100">{selectedInspection.componentCode}</span>
                </div>
                <div>
                  <span className="text-slate-400">Item S/N: </span>
                  <span className="text-slate-100">{selectedInspection.serialNumber} (Blade #{selectedInspection.bladeIndex})</span>
                </div>
                <div>
                  <span className="text-slate-400">Disposition: </span>
                  <span className="text-sky-300">{formatInspectionStatusLabel(selectedInspection.status)}</span>
                </div>
                <div>
                  <span className="text-slate-400">SSIM / Indications: </span>
                  <span className="text-slate-100">
                    {(selectedInspection.diffAnalysis.ssimScore * 100).toFixed(2)}% · {selectedInspection.indicationsCount} flagged
                  </span>
                </div>
                <div>
                  <span className="text-slate-400">3D Max Deviation: </span>
                  <span className="text-slate-100">{selectedInspection.maxDeviationMm.toFixed(3)} mm</span>
                </div>
              </div>

              <div className="space-y-2 border-t border-[#1b293f] pt-2.5 text-[11px] text-slate-300">
                <div>Primary classification: <span className="text-slate-100">{selectedInspection.diffAnalysis.classification?.demoClass.replace(/_/g, ' ') ?? 'Not recorded'}</span></div>
                <div>Combined evidence: <span className="text-slate-100">{selectedInspection.photoSet?.followUp?.decision.status.replace(/_/g, ' ') ?? 'Not recorded'}</span></div>
                <div>Archived photographs: {selectedInspection.photoSet?.photos.length ?? 0} · Heatmap: {selectedInspection.photoSet?.heatmap ? 'Archived' : 'Not recorded'} · History events: {selectedInspection.photoSet?.history.length ?? 0}</div>
                {selectedInspection.photoSet?.followUp?.decision.requiresRetake && (
                  <div className="border border-amber-500/40 bg-amber-500/10 p-2 text-amber-300">Unresolved evidence: additional capture or review required. Report export does not constitute approval.</div>
                )}
                {!selectedInspection.photoSet && <div className="text-amber-300">Legacy evidence: archived integrity metadata is unavailable.</div>}
                <div className="text-slate-400">Classification is an unvalidated prototype heuristic. Missing or altered archived evidence stops export.</div>
              </div>

              <div className="border-t border-[#1b293f] pt-2.5 text-[11px] text-slate-300">
                <span className="font-semibold text-slate-400">Inspector Review: </span>
                {selectedInspection.reviewedBy
                  ? `${selectedInspection.reviewedBy} — ${selectedInspection.reviewNotes}`
                  : 'Pending inspector review.'}
              </div>
            </div>
          )}
        </section>

        {/* Exported Reports Audit Log */}
        <section className="border border-[#223047] bg-[#0f1724] xl:col-span-5">
          <div className="border-b border-[#223047] px-4 py-2.5 text-xs font-semibold text-slate-100">
            Local PDF Export Registry ({reports.length})
          </div>
          <div className="divide-y divide-[#1b293f]">
            {reports.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                No PDF reports logged yet. Generate a report to record an entry.
              </div>
            ) : (
              reports.map((r) => (
                <div key={r.id} className="px-4 py-3 text-xs">
                  <div className="flex items-center justify-between font-mono">
                    <span className="font-semibold text-sky-300">{r.reportCode}</span>
                    <span className="text-[11px] text-slate-400">{r.createdAt.slice(0, 16).replace('T', ' ')}</span>
                  </div>
                  <div className="mt-0.5 text-slate-200">
                    {r.recordCode} · {r.componentName} ({r.serialNumber})
                  </div>
                  <div className="mt-0.5 font-mono text-[11px] text-slate-400">
                    Exported by {r.generatedBy} · Status: {r.dispositionAtExport.toUpperCase()}
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
