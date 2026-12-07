import { useMemo, useState } from 'react';
import { Eye, FileText, ScanEye, Search } from 'lucide-react';
import { formatInspectionStatusLabel } from '../utils/coverageMath';
import type { InspectionRecord, InspectionStatus } from '../types';

interface EvidenceExplorerWorkspaceProps {
  inspections: InspectionRecord[];
  onOpenDifference: (id: number) => void;
  onOpenReview: (id: number) => void;
  onOpenReport: (id: number) => void;
}

export function EvidenceExplorerWorkspace({
  inspections,
  onOpenDifference,
  onOpenReview,
  onOpenReport,
}: EvidenceExplorerWorkspaceProps) {
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | InspectionStatus>('all');
  const [onlyIndications, setOnlyIndications] = useState(false);
  const [selectedId, setSelectedId] = useState<number | null>(inspections[0]?.id ?? null);

  const filtered = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return inspections.filter((rec) => {
      if (statusFilter !== 'all' && rec.status !== statusFilter) return false;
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
  }, [inspections, searchTerm, statusFilter, onlyIndications]);

  const activeRecord = filtered.find((r) => r.id === selectedId) ?? filtered[0] ?? null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#223047] pb-3.5">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-slate-100">
            Evidence Explorer
          </h1>
          <p className="text-xs text-slate-400">
            Immutable local SQLite archive of captured inspection imagery, optical quality logs, and geometric deviation evidence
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
                        {rec.recordCode}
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

              <div className="aspect-[4/3] overflow-hidden border border-[#223047] bg-[#080d16]">
                <img
                  src={activeRecord.capturedImageUrl}
                  alt={`Evidence ${activeRecord.recordCode}`}
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-contain"
                />
              </div>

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
                  <span className="text-emerald-400 uppercase">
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
