import { useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowRight, RefreshCw } from 'lucide-react';
import type { BladeProgress, DashboardPayload, HealthMonitorState, MaintenanceDashboard, MaintenanceDeadlineStatus, InspectionReviewDashboard, InspectionStatus, EvidenceActivityDashboard, EvidenceIssue, EvidenceFileStatus, WorkspaceId } from '../types';
import { formatInspectionStatusLabel } from '../utils/coverageMath';

interface OverviewWorkspaceProps {
  dashboard: DashboardPayload | null;
  health: HealthMonitorState;
  cameraStatus: 'available' | 'unavailable' | 'checking';
  loading: boolean;
  onRefresh: () => void;
  onNavigate: (workspace: WorkspaceId, context?: { inspectionId?: number; componentId?: number }) => void;
}

function CoverageBar({ progress }: { progress: BladeProgress }) {
  const percent = (count: number) => progress.bladeCount > 0 ? count / progress.bladeCount * 100 : 0;
  const segments = [
    { label: 'Approved', count: progress.approvedBlades, color: 'bg-emerald-500' },
    { label: 'Pending review', count: progress.pendingReviewBlades, color: 'bg-sky-500' },
    { label: 'Hold', count: progress.holdBlades, color: 'bg-amber-500' },
    { label: 'Rejected', count: progress.rejectedBlades, color: 'bg-rose-500' },
  ];
  return (
    <div className="min-w-32">
      <div className="flex items-center justify-between gap-2 font-mono text-[11px] text-slate-200">
        <span>{progress.inspectedBlades}/{progress.bladeCount}</span>
        <span>{progress.bladeCount ? `${progress.coveragePercent}%` : 'N/A'}</span>
      </div>
      <div
        className="mt-1.5 flex h-2 overflow-hidden rounded-sm bg-[#25334a]"
        role="img"
        aria-label={`${progress.inspectedBlades} of ${progress.bladeCount} slots inspected; ${segments.map((s) => `${s.count} ${s.label}`).join(', ')}; ${progress.remainingBlades} remaining`}
      >
        {segments.map((segment) => (
          <div key={segment.label} className={segment.color} style={{ width: `${percent(segment.count)}%` }} title={`${segment.label}: ${segment.count}`} />
        ))}
      </div>
    </div>
  );
}

const DEADLINE_LABELS: Record<MaintenanceDeadlineStatus, { label: string; tone: string }> = {
  overdue: { label: 'Overdue', tone: 'text-rose-400' },
  due: { label: 'Due now', tone: 'text-amber-300' },
  upcoming: { label: 'Upcoming', tone: 'text-sky-300' },
  scheduled: { label: 'Scheduled', tone: 'text-slate-300' },
};

function MaintenanceDeadlines({ maintenance, onOpen }: {
  maintenance: MaintenanceDashboard;
  onOpen: (componentId: number) => void;
}) {
  const [filter, setFilter] = useState<MaintenanceDeadlineStatus | 'all'>('all');
  const [engine, setEngine] = useState('all');
  const engineOptions = Array.from(new Map(maintenance.orders.map((order) => [String(order.engineId), order.engineSerial])));
  const selectedEngine = engineOptions.some(([id]) => id === engine) ? engine : 'all';
  const visible = maintenance.orders.filter((order) =>
    (filter === 'all' || order.deadlineStatus === filter) && (selectedEngine === 'all' || String(order.engineId) === selectedEngine)
  );
  const formatHours = (value: number) => value.toLocaleString(undefined, { maximumFractionDigits: 3 });
  return (
    <section className="border border-[#223047] bg-[#0f1724]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#223047] px-4 py-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-100">Maintenance Deadlines</h2>
          <p className="mt-1 text-xs text-slate-400">Open work orders · as of {maintenance.asOfDate} (workstation date)</p>
        </div>
        <label className="flex items-center gap-2 text-xs text-slate-300">
          Engine
          <select value={selectedEngine} onChange={(event) => setEngine(event.target.value)} className="border border-[#223047] bg-[#151f30] px-2 py-1.5 text-slate-100">
            <option value="all">All engines</option>
            {engineOptions.map(([id, serial]) => <option key={id} value={id}>{serial}</option>)}
          </select>
        </label>
      </div>
      <div className="grid grid-cols-2 gap-2 border-b border-[#223047] p-4 sm:grid-cols-5">
        <button type="button" aria-pressed={filter === 'all'} onClick={() => setFilter('all')} className={`border p-3 text-left ${filter === 'all' ? 'border-sky-500' : 'border-[#223047]'}`}>
          <div className="text-xs text-slate-400">All open orders</div>
          <div className="mt-1 font-mono text-xl text-slate-100">{maintenance.orders.length}</div>
        </button>
        {(Object.keys(DEADLINE_LABELS) as MaintenanceDeadlineStatus[]).map((status) => (
          <button key={status} type="button" aria-pressed={filter === status} onClick={() => setFilter(status)} className={`border p-3 text-left ${filter === status ? 'border-sky-500' : 'border-[#223047]'}`}>
            <div className="text-xs text-slate-400">{DEADLINE_LABELS[status].label}</div>
            <div className={`mt-1 font-mono text-xl ${DEADLINE_LABELS[status].tone}`}>{maintenance.counts[status]}</div>
          </button>
        ))}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-[#223047] bg-[#0b1220] text-slate-400">
            <tr>{['Work order', 'Engine / component', 'Calendar deadline', 'Operating-hour deadline', 'Deadline status', 'Action'].map((label) => <th key={label} scope="col" className="whitespace-nowrap px-4 py-2 font-medium">{label}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-[#1b293f]">
            {visible.map((order) => (
              <tr key={order.id} className="hover:bg-[#151f30]/70">
                <td className="max-w-64 px-4 py-3"><div className="break-words font-mono font-semibold text-slate-100">{order.workOrder}</div><div className="mt-1 capitalize text-slate-400">{order.kind}</div><div className="mt-1 break-words text-slate-300">{order.description}</div></td>
                <td className="px-4 py-3"><div className="font-mono text-slate-100">{order.engineSerial}</div><div className="mt-1 text-slate-300">{order.componentCode} · {order.componentName}</div>{order.componentLifecycle === 'retired' && <div className="mt-1 text-amber-300">Retired component · order still open</div>}</td>
                <td className="whitespace-nowrap px-4 py-3"><div className="font-mono text-slate-100">{order.dueDate}</div><div className={order.daysRemaining < 0 ? 'text-rose-400' : 'text-slate-400'}>{order.daysRemaining < 0 ? `${Math.abs(order.daysRemaining)} days past due` : order.daysRemaining === 0 ? 'Due today' : `${order.daysRemaining} days remaining`}</div></td>
                <td className="px-4 py-3">{order.dueEngineHours == null ? <span className="text-slate-400">Not specified</span> : <>
                  <div className="whitespace-nowrap font-mono text-slate-200">{formatHours(order.recordedEngineHours)} / {formatHours(order.dueEngineHours)} h</div>
                  <div className={order.hoursRemaining! < 0 ? 'text-rose-400' : 'text-slate-300'}>{order.hoursRemaining! < 0 ? `${formatHours(Math.abs(order.hoursRemaining!))} h past target` : order.hoursRemaining === 0 ? 'Target reached' : `${formatHours(order.hoursRemaining!)} h remaining`}</div>
                  <div className="mt-1 text-slate-400">{order.hoursRecordedAt ? `Meter logged ${new Date(order.hoursRecordedAt).toLocaleString()}` : 'Meter log timestamp unavailable'}</div>
                </>}</td>
                <td className={`whitespace-nowrap px-4 py-3 font-medium ${DEADLINE_LABELS[order.deadlineStatus].tone}`}>{DEADLINE_LABELS[order.deadlineStatus].label}</td>
                <td className="whitespace-nowrap px-4 py-3"><button type="button" onClick={() => onOpen(order.componentId)} className="text-sky-400 hover:text-sky-300">Open component</button></td>
              </tr>
            ))}
            {visible.length === 0 && <tr><td colSpan={6} className="px-4 py-6 text-center text-slate-400">No open work orders match this view.</td></tr>}
          </tbody>
        </table>
      </div>
      <p className="border-t border-[#223047] px-4 py-3 text-[11px] text-slate-400">Upcoming = within {maintenance.upcomingDays} days or {maintenance.upcomingHours} recorded operating hours. The earlier deadline controls. These are planning alerts, not engineering severity or serviceability determinations. Refresh data after changes; hour alerts depend on recorded meter accuracy.</p>
    </section>
  );
}

type ReviewFilter = 'all' | 'open' | 'overdue' | 'critical' | InspectionStatus;

const REVIEW_STATUS_TONES: Record<InspectionStatus, string> = {
  pending_review: 'text-sky-300',
  hold: 'text-amber-300',
  approved: 'text-emerald-400',
  rejected: 'text-rose-400',
};

function InspectionReviewMonitor({ reviews, onOpen, onViewAll }: {
  reviews: InspectionReviewDashboard;
  onOpen: (inspectionId: number) => void;
  onViewAll: () => void;
}) {
  const [filter, setFilter] = useState<ReviewFilter>('open');
  const [engine, setEngine] = useState('all');
  const [page, setPage] = useState(0);
  const pageSize = 10;
  const engineOptions = Array.from(new Map(reviews.records.map((record) => [String(record.engineId), record.engineSerial])));
  const selectedEngine = engineOptions.some(([id]) => id === engine) ? engine : 'all';
  const openCount = reviews.counts.pending_review + reviews.counts.hold;
  const tiles: Array<{ filter: ReviewFilter; label: string; value: number; tone: string }> = [
    { filter: 'open', label: 'Open review records', value: openCount, tone: 'text-slate-100' },
    { filter: 'pending_review', label: 'Pending review', value: reviews.counts.pending_review, tone: 'text-sky-300' },
    { filter: 'hold', label: 'Engineering hold', value: reviews.counts.hold, tone: 'text-amber-300' },
    { filter: 'approved', label: 'Approved records', value: reviews.counts.approved, tone: 'text-emerald-400' },
    { filter: 'rejected', label: 'Rejected records', value: reviews.counts.rejected, tone: 'text-rose-400' },
    { filter: 'overdue', label: 'Overdue pending', value: reviews.overduePendingRecords, tone: 'text-rose-400' },
    { filter: 'critical', label: 'Open with critical flags', value: reviews.openCriticalRecords, tone: 'text-rose-400' },
    { filter: 'all', label: 'All records', value: reviews.records.length, tone: 'text-slate-100' },
  ];
  const visible = reviews.records.filter((record) => {
    if (selectedEngine !== 'all' && String(record.engineId) !== selectedEngine) return false;
    const isOpen = record.status === 'pending_review' || record.status === 'hold';
    switch (filter) {
      case 'all': return true;
      case 'open': return isOpen;
      case 'overdue': return record.overdue;
      case 'critical': return isOpen && record.criticalIndications > 0;
      default: return record.status === filter;
    }
  });
  const pages = Math.max(1, Math.ceil(visible.length / pageSize));
  const currentPage = Math.min(page, pages - 1);
  const rows = visible.slice(currentPage * pageSize, (currentPage + 1) * pageSize);
  const formatDate = (value: string | null) => {
    if (!value || !Number.isFinite(Date.parse(value))) return 'Unknown';
    return new Date(value).toLocaleString();
  };
  const formatAge = (hours: number | null) => hours === null ? 'Unknown' :
    hours < 1 ? 'Under 1 h' : `${Math.floor(hours / 24)}d ${Math.floor(hours % 24)}h`;
  return (
    <section className="border border-[#223047] bg-[#0f1724]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#223047] px-4 py-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-100">Inspection &amp; Review Monitoring</h2>
          <p className="mt-1 text-xs text-slate-400">Record-level review status · includes historical inspection records · as of {formatDate(reviews.asOf)}</p>
        </div>
        <button type="button" onClick={onViewAll} className="text-xs text-sky-400 hover:text-sky-300">Open Inspector Review</button>
      </div>
      <div className="grid grid-cols-2 gap-2 border-b border-[#223047] p-4 md:grid-cols-4 xl:grid-cols-8">
        {tiles.map((tile) => (
          <button type="button" key={tile.filter} aria-pressed={filter === tile.filter} onClick={() => { setFilter(tile.filter); setPage(0); }} className={`border p-3 text-left ${filter === tile.filter ? 'border-sky-500' : 'border-[#223047]'}`}>
            <div className="text-xs text-slate-400">{tile.label}</div>
            <div className={`mt-1 font-mono text-xl font-semibold ${tile.tone}`}>{tile.value}</div>
          </button>
        ))}
      </div>
      {(reviews.openCriticalRecords > 0 || reviews.overduePendingRecords > 0 || reviews.openIncompleteSeverityRecords > 0 || reviews.openUnknownAgeRecords > 0) && (
        <div className="space-y-1 border-b border-[#223047] px-4 py-3 text-xs" role="status">
          {reviews.openCriticalRecords > 0 && <p className="text-rose-300">{reviews.openCriticalIndications} algorithm-reported critical indication(s) across {reviews.openCriticalRecords} open record(s). Human verification required.</p>}
          {reviews.overduePendingRecords > 0 && <p className="text-amber-300">{reviews.overduePendingRecords} pending record(s) have reached or exceeded the {reviews.pendingReviewTargetHours}-hour review target.</p>}
          {reviews.openIncompleteSeverityRecords > 0 && <p className="text-amber-300">{reviews.openIncompleteSeverityRecords} open record(s) contain incomplete or inconsistent indication severity data; critical counts may be partial.</p>}
          {reviews.openUnknownAgeRecords > 0 && <p className="text-amber-300">{reviews.openUnknownAgeRecords} open record(s) have unavailable age information.</p>}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#223047] px-4 py-2.5 text-xs text-slate-300">
        <span>{visible.length} matching records · totals above are all-engine counts</span>
        <label className="flex items-center gap-2">Engine
          <select value={selectedEngine} onChange={(event) => { setEngine(event.target.value); setPage(0); }} className="border border-[#223047] bg-[#151f30] px-2 py-1.5 text-slate-100">
            <option value="all">All engines</option>
            {engineOptions.map(([id, serial]) => <option key={id} value={id}>{serial}</option>)}
          </select>
        </label>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-[#223047] bg-[#0b1220] text-slate-400">
            <tr>{['Record / technician', 'Engine / component', 'Disposition', 'Timing', 'Indications', 'Action'].map((label) => <th key={label} scope="col" className="whitespace-nowrap px-4 py-2 font-medium">{label}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-[#1b293f]">
            {rows.map((record) => (
              <tr key={record.inspectionId} className="hover:bg-[#151f30]/70">
                <td className="px-4 py-3"><div className="font-mono font-semibold text-sky-300">{record.recordCode}</div><div className="mt-1 text-slate-300">{record.technicianName}</div><div className="mt-1 text-slate-400">{record.captureSource === 'calibration_sample' ? 'Calibration sample' : record.captureSource === 'unknown' ? 'Capture source unknown' : record.captureSource === 'webcam' ? 'Webcam capture' : 'Uploaded image'}</div></td>
                <td className="px-4 py-3"><div className="font-mono text-slate-100">{record.engineSerial}</div><div className="mt-1 text-slate-300">{record.componentCode} · {record.componentName}</div><div className="mt-1 text-slate-400">Blade slot {record.bladeIndex}</div></td>
                <td className="px-4 py-3"><div className={`font-medium ${REVIEW_STATUS_TONES[record.status]}`}>{formatInspectionStatusLabel(record.status)}</div>{record.overdue && <div className="mt-1 font-medium text-rose-400">Review target overdue</div>}{record.reviewedBy && <div className="mt-1 text-slate-400">{record.reviewedBy}</div>}</td>
                <td className="px-4 py-3 text-slate-300">
                  {record.status === 'pending_review' ? <><div>Queue age: {formatAge(record.ageHours)}</div><div className="mt-1 text-slate-400">Target: {formatDate(record.reviewDeadlineAt)}</div></> :
                    record.status === 'hold' ? <><div>Since last hold: {formatAge(record.ageHours)}</div><div className="mt-1 text-slate-400">Last disposition: {formatDate(record.reviewedAt)}</div></> :
                    <div>Reviewed: {formatDate(record.reviewedAt)}</div>}
                  <div className="mt-1 text-slate-400">Created: {formatDate(record.createdAt)}</div>
                </td>
                <td className="px-4 py-3"><div className="font-mono text-slate-200">{record.reportedIndications} reported</div><div className={record.criticalIndications > 0 ? 'mt-1 font-semibold text-rose-400' : 'mt-1 text-slate-400'}>{record.criticalIndications} critical {record.severityDataIncomplete ? '(partial / unknown)' : 'flagged'}</div></td>
                <td className="whitespace-nowrap px-4 py-3"><button type="button" onClick={() => onOpen(record.inspectionId)} className="text-sky-400 hover:text-sky-300">Open record</button></td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={6} className="px-4 py-6 text-center text-slate-400">No inspection records match this view.</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#223047] px-4 py-3 text-[11px] text-slate-400">
        <span>Pending review target: {reviews.pendingReviewTargetHours} hours from record creation. Holds have no automatic release or deadline.</span>
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => setPage(currentPage - 1)} disabled={currentPage === 0} className="border border-[#223047] px-2 py-1 text-slate-200 disabled:opacity-40">Previous</button>
          <span>Page {currentPage + 1} of {pages}</span>
          <button type="button" onClick={() => setPage(currentPage + 1)} disabled={currentPage >= pages - 1} className="border border-[#223047] px-2 py-1 text-slate-200 disabled:opacity-40">Next</button>
        </div>
      </div>
      <p className="border-t border-[#223047] px-4 py-2.5 text-[11px] text-slate-400">Review counts describe recorded dispositions, not current blade coverage or airworthiness. Automated severity is decision support, not a confirmed defect diagnosis.</p>
    </section>
  );
}

const EVIDENCE_STATUS_LABELS: Record<EvidenceFileStatus, string> = {
  present: 'File present', missing: 'Missing file', unreadable: 'Unreadable / empty',
  invalid: 'Invalid reference', not_served: 'Source only — not in served build', unknown: 'Unable to verify',
};
const EVIDENCE_FIELDS: Record<EvidenceIssue['field'], string> = {
  captured_image: 'Captured image', inspection_reference: 'Inspection reference', component_reference: 'Component baseline', additional_photo: 'Additional photo', difference_heatmap: 'Difference heatmap',
};

function EvidenceActivityMonitor({ evidence, onNavigate }: {
  evidence: EvidenceActivityDashboard;
  onNavigate: OverviewWorkspaceProps['onNavigate'];
}) {
  type IssueFilter = 'all' | EvidenceIssue['status'];
  const [filter, setFilter] = useState<IssueFilter>('all');
  const [page, setPage] = useState(0);
  const issues = evidence.issues.filter((issue) => filter === 'all' || issue.status === filter);
  const pageSize = 10;
  const pages = Math.max(1, Math.ceil(issues.length / pageSize));
  const currentPage = Math.min(page, pages - 1);
  const issuePage = issues.slice(currentPage * pageSize, (currentPage + 1) * pageSize);
  const count = (value: number | null) => value === null ? 'Unknown' : value.toLocaleString();
  const bytes = (value: number | null) => value === null ? 'Unknown' :
    value < 1024 ? `${value} B` : value < 1048576 ? `${(value / 1024).toFixed(1)} KiB` : `${(value / 1048576).toFixed(2)} MiB`;
  const date = (value: string) => Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString() : 'Unknown';
  return (
    <div className="space-y-4">
      <section className="border border-[#223047] bg-[#0f1724]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#223047] px-4 py-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">Evidence Storage &amp; Capture Sources</h2>
            <p className="mt-1 text-xs text-slate-400">Local inventory · as of {date(evidence.asOf)}</p>
          </div>
          <button type="button" onClick={() => onNavigate('evidence-explorer')} className="text-xs text-sky-400 hover:text-sky-300">Open Evidence Explorer</button>
        </div>
        <div className="grid grid-cols-2 gap-3 border-b border-[#223047] p-4 md:grid-cols-4">
          {[
            ['Local upload files', count(evidence.storage.uploadFiles)],
            ['Upload storage size', bytes(evidence.storage.uploadBytes)],
            ['Unlinked upload files', count(evidence.storage.unreferencedUploadFiles)],
            ['Report export logs', count(evidence.reports.total)],
          ].map(([label, value]) => <div key={label}><div className="text-xs text-slate-400">{label}</div><div className="mt-1 font-mono text-lg text-slate-100">{value}</div></div>)}
        </div>
        {!evidence.storage.accessible && <p role="status" className="border-b border-[#223047] px-4 py-3 text-xs text-amber-300">Unable to read the complete upload inventory. Storage totals are unknown.</p>}
        <div className="grid gap-4 p-4 lg:grid-cols-2">
          <div>
            <h3 className="mb-2 text-xs font-semibold text-slate-100">Recorded capture method</h3>
            <dl className="grid grid-cols-2 gap-2 text-xs">
              {[
                ['Webcam', evidence.captureSources.webcam], ['File upload', evidence.captureSources.upload],
                ['Calibration sample', evidence.captureSources.calibration_sample], ['Unknown', evidence.captureSources.unknown],
              ].map(([label, value]) => <div key={label} className="border border-[#223047] p-3"><dt className="text-slate-400">{label}</dt><dd className="mt-1 font-mono text-lg text-slate-100">{value}</dd></div>)}
            </dl>
          </div>
          <div>
            <h3 className="mb-2 text-xs font-semibold text-slate-100">Captured image reference location</h3>
            <dl className="space-y-2 text-xs">
              <div className="flex justify-between gap-2 border border-[#223047] p-3"><dt className="text-slate-400">Bundled asset paths</dt><dd className="font-mono text-slate-100">{evidence.bundledCaptureRecords}</dd></div>
              <div className="flex justify-between gap-2 border border-[#223047] p-3"><dt className="text-slate-400">Local upload paths</dt><dd className="font-mono text-slate-100">{evidence.uploadCaptureRecords}</dd></div>
            </dl>
            <p className="mt-2 text-[11px] text-slate-400">Capture method is recorded metadata; an upload or webcam label does not verify real-world provenance. Unlinked uploads are not automatically deleted.</p>
          </div>
        </div>
      </section>

      <section className="border border-[#223047] bg-[#0f1724]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#223047] px-4 py-3">
          <div><h2 className="text-sm font-semibold text-slate-100">Evidence Reference Alerts</h2><p className="mt-1 text-xs text-slate-400">{evidence.affectedInspections} inspection record(s) · {evidence.affectedComponentBaselines} component baseline(s) affected</p></div>
          <label className="flex items-center gap-2 text-xs text-slate-300">Status
            <select className="border border-[#223047] bg-[#151f30] px-2 py-1.5 text-slate-100" value={filter} onChange={(event) => { setFilter(event.target.value as IssueFilter); setPage(0); }}>
              <option value="all">All alerts</option>
              {(Object.keys(EVIDENCE_STATUS_LABELS) as EvidenceFileStatus[]).filter((status) => status !== 'present').map((status) => <option key={status} value={status}>{EVIDENCE_STATUS_LABELS[status]} ({evidence.referenceStatusCounts[status]})</option>)}
            </select>
          </label>
        </div>
        <div className="grid grid-cols-2 gap-2 border-b border-[#223047] p-4 sm:grid-cols-3 xl:grid-cols-6">
          {(Object.keys(EVIDENCE_STATUS_LABELS) as EvidenceFileStatus[]).map((status) => <div key={status}><div className="text-xs text-slate-400">{EVIDENCE_STATUS_LABELS[status]}</div><div className={`mt-1 font-mono text-lg ${status === 'present' ? 'text-emerald-400' : evidence.referenceStatusCounts[status] ? 'text-amber-300' : 'text-slate-400'}`}>{evidence.referenceStatusCounts[status]}</div></div>)}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#223047] bg-[#0b1220] text-slate-400"><tr>{['Record / component', 'Engine', 'Reference', 'File status', 'Action'].map((label) => <th key={label} scope="col" className="whitespace-nowrap px-4 py-2 font-medium">{label}</th>)}</tr></thead>
            <tbody className="divide-y divide-[#1b293f]">
              {issuePage.map((issue) => <tr key={`${issue.inspectionId ?? 'component'}-${issue.componentId}-${issue.field}-${issue.photoId ?? ''}`}>
                <td className="px-4 py-3"><div className="font-mono font-semibold text-slate-100">{issue.recordCode}</div><div className="text-slate-400">{issue.componentCode}</div></td>
                <td className="px-4 py-3 font-mono text-slate-300">{issue.engineSerial}</td>
                <td className="px-4 py-3 text-slate-300">{EVIDENCE_FIELDS[issue.field]}{issue.angle ? ' · ' + issue.angle : ''}</td>
                <td className="px-4 py-3 text-amber-300">{EVIDENCE_STATUS_LABELS[issue.status]}</td>
                <td className="whitespace-nowrap px-4 py-3"><button type="button" onClick={() => issue.inspectionId === null ? onNavigate('engine-explorer', { componentId: issue.componentId }) : onNavigate('evidence-explorer', { inspectionId: issue.inspectionId })} className="text-sky-400 hover:text-sky-300">{issue.inspectionId === null ? 'Open component' : 'Open evidence'}</button></td>
              </tr>)}
              {issuePage.length === 0 && <tr><td colSpan={5} className="px-4 py-6 text-center text-slate-400">No alerts match the current filter.</td></tr>}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#223047] px-4 py-3 text-[11px] text-slate-400">
          <span>File metadata checks only; file presence does not establish image integrity, authenticity or successful decoding.</span>
          <div className="flex items-center gap-2"><button type="button" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)} className="border border-[#223047] px-2 py-1 disabled:opacity-40">Previous</button><span>Page {currentPage + 1} of {pages}</span><button type="button" disabled={currentPage >= pages - 1} onClick={() => setPage(currentPage + 1)} className="border border-[#223047] px-2 py-1 disabled:opacity-40">Next</button></div>
        </div>
      </section>

      <div className="grid gap-4 xl:grid-cols-2">
        <section className="border border-[#223047] bg-[#0f1724]">
          <div className="flex items-center justify-between gap-2 border-b border-[#223047] px-4 py-3"><h2 className="text-sm font-semibold text-slate-100">Recent Report Exports</h2><button type="button" onClick={() => onNavigate('reports')} className="text-xs text-sky-400 hover:text-sky-300">Open Reports</button></div>
          <div className="divide-y divide-[#1b293f] text-xs">
            {evidence.reports.recent.map((report) => <div key={report.id} className="flex items-center justify-between gap-3 px-4 py-3"><div><div className="font-mono font-semibold text-sky-300">{report.reportCode}</div><div className="mt-1 text-slate-300">{report.recordCode} · {report.generatedBy}</div><div className="mt-1 text-slate-400">{date(report.createdAt)} · {report.dispositionAtExport}</div></div><button type="button" onClick={() => onNavigate('reports', { inspectionId: report.inspectionId })} className="shrink-0 text-sky-400 hover:text-sky-300">Open record</button></div>)}
            {evidence.reports.recent.length === 0 && <p className="px-4 py-4 text-slate-400">No report exports logged.</p>}
          </div>
          <p className="border-t border-[#223047] px-4 py-3 text-[11px] text-slate-400">Export records do not prove a PDF is still present on disk.</p>
        </section>
        <section className="border border-[#223047] bg-[#0f1724]">
          <div className="border-b border-[#223047] px-4 py-3"><h2 className="text-sm font-semibold text-slate-100">Recent System Activity</h2></div>
          {evidence.recentAuditEvents === null ? <p className="px-4 py-4 text-xs text-slate-400">Audit activity is restricted to inspector and administrator accounts.</p> : <div className="divide-y divide-[#1b293f] text-xs">
            {evidence.recentAuditEvents.map((event) => <div key={event.id} className="px-4 py-3"><div className="flex flex-wrap items-baseline justify-between gap-2"><span className="font-medium text-slate-100">{event.action.replace(/_/g, ' ').toLowerCase()}</span><span className="text-[11px] text-slate-400">{date(event.createdAt)}</span></div><div className="mt-1 break-words font-mono text-slate-400">{event.actor} · {event.entityType} {event.entityId}</div></div>)}
            {evidence.recentAuditEvents.length === 0 && <p className="px-4 py-4 text-slate-400">No audit activity recorded.</p>}
          </div>}
        </section>
      </div>
    </div>
  );
}

export function OverviewWorkspace({
  dashboard,
  health,
  cameraStatus,
  loading,
  onRefresh,
  onNavigate,
}: OverviewWorkspaceProps) {
  const [engineFilter, setEngineFilter] = useState('all');
  const [showRetired, setShowRetired] = useState(false);
  const snapshot = health.status === 'reachable' ? health.snapshot : null;
  const healthRows = [
    { label: 'Local server', value: snapshot ? `REACHABLE (PORT ${snapshot.port})` : health.status.toUpperCase(), tone: snapshot ? 'text-emerald-400' : health.status === 'checking' ? 'text-slate-400' : 'text-rose-400' },
    { label: 'Database connection', value: snapshot ? (snapshot.databaseConnected ? `CONNECTED (${snapshot.databasePath})` : 'UNAVAILABLE') : 'UNKNOWN', tone: snapshot?.databaseConnected ? 'text-emerald-400' : snapshot ? 'text-rose-400' : 'text-slate-400' },
    { label: 'Camera input', value: cameraStatus === 'available' ? 'VIDEO INPUT DETECTED' : cameraStatus === 'checking' ? 'CHECKING' : 'NOT DETECTED / ACCESS UNKNOWN', tone: cameraStatus === 'available' ? 'text-emerald-400' : cameraStatus === 'checking' ? 'text-slate-400' : 'text-amber-400' },
    { label: 'Operation mode', value: snapshot ? (snapshot.offlineMode ? 'LOCAL ONLY' : 'NOT LOCAL ONLY') : 'UNKNOWN', tone: snapshot?.offlineMode ? 'text-sky-400' : 'text-slate-400' },
    { label: 'Evidence folder access', value: snapshot ? (snapshot.evidenceStorageAccessible ? 'READ / WRITE ACCESS' : 'UNAVAILABLE') : 'UNKNOWN', tone: snapshot?.evidenceStorageAccessible ? 'text-emerald-400' : snapshot ? 'text-rose-400' : 'text-slate-400' },
    { label: 'Local evidence files', value: snapshot?.localUploadsCount == null ? 'UNKNOWN' : `${snapshot.localUploadsCount} files`, tone: 'text-slate-200' },
    { label: 'Server uptime', value: snapshot ? `${Math.floor(snapshot.uptimeSeconds / 3600)}h ${Math.floor(snapshot.uptimeSeconds % 3600 / 60)}m ${snapshot.uptimeSeconds % 60}s` : 'UNKNOWN', tone: 'text-slate-200' },
  ];
  const healthPanel = (
    <section className="flex flex-col border border-[#223047] bg-[#0f1724] xl:col-span-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#223047] px-4 py-2.5">
        <h2 className="text-xs font-semibold text-slate-100">Local Workstation System Status</h2>
        <span className="text-[11px] text-slate-400">Auto-refresh · 15s</span>
      </div>
      <dl className="divide-y divide-[#1b293f] px-4 text-xs" aria-live="polite">
        {healthRows.map((row) => (
          <div key={row.label} className="flex items-center justify-between gap-3 py-3">
            <dt className="text-slate-400">{row.label}</dt>
            <dd className={`text-right font-mono font-medium break-words ${row.tone}`}>{row.value}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-auto space-y-1 border-t border-[#223047] bg-[#0b1220] px-4 py-2.5 text-[11px] text-slate-400">
        <div>Last check: {health.checkedAt ? new Date(health.checkedAt).toLocaleTimeString() : 'Not yet checked'}</div>
        {health.status === 'unreachable' && health.snapshot && (
          <div className="text-amber-300">Last successful response: {new Date(health.snapshot.serverTimestamp).toLocaleString()}. Cached metrics are not shown as current.</div>
        )}
        {cameraStatus === 'unavailable' && <div>Camera permission or hardware may be unavailable; use upload if needed.</div>}
      </div>
    </section>
  );

  if (loading && !dashboard) {
    return (
      <div className="space-y-4">
        <div className="flex h-24 items-center justify-center border border-[#223047] bg-[#0f1724] text-xs text-slate-400">
          Loading local SQLite inspection repository...
        </div>
        {healthPanel}
      </div>
    );
  }

  if (!dashboard) {
    return (
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-3 border border-[#223047] bg-[#0f1724] p-5 text-xs text-slate-300">
          <span>Dashboard summary unavailable. Sign in or refresh to load local inspection records.</span>
          <button type="button" onClick={onRefresh} className="shrink-0 text-sky-400 hover:text-sky-300">Refresh Data</button>
        </div>
        {healthPanel}
      </div>
    );
  }

  const { counts, engineProgress, componentStatus, inspectionHistory, recentActivity } = dashboard;
  const selectedEngine = engineProgress.some((engine) => String(engine.engineId) === engineFilter) ? engineFilter : 'all';
  const visibleComponents = componentStatus.filter((component) =>
    (selectedEngine === 'all' || String(component.engineId) === selectedEngine) &&
    (showRetired || component.lifecycleStatus === 'active')
  );
  const fleet = engineProgress.reduce((total, engine) => ({
    inspected: total.inspected + engine.inspectedBlades,
    slots: total.slots + engine.bladeCount,
    remaining: total.remaining + engine.remainingBlades,
    approved: total.approved + engine.approvedBlades,
  }), { inspected: 0, slots: 0, remaining: 0, approved: 0 });

  const kpis = [
    { label: 'Registered Engines', value: counts.registeredEngines, unit: 'UNITS', tone: 'text-slate-100' },
    { label: 'Registered Components', value: counts.registeredComponents, unit: 'ASSEMBLIES', tone: 'text-slate-100' },
    { label: 'Total Inspection Records', value: counts.totalInspections, unit: 'RECORDS', tone: 'text-sky-300' },
    { label: 'Open Inspector Reviews', value: counts.pendingReviews, unit: 'OPEN QUEUE', tone: counts.pendingReviews > 0 ? 'text-amber-300' : 'text-emerald-300' },
    { label: 'Indications Requiring Review', value: counts.indicationsRequiringReview, unit: 'FLAGGED', tone: counts.indicationsRequiringReview > 0 ? 'text-rose-300' : 'text-emerald-300' },
  ];

  return (
    <div className="space-y-5">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#223047] pb-3.5">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-slate-100">
            Workstation Overview
          </h1>
          <p className="text-xs text-slate-400">
            4 BRD local SQLite operational summary · Inspection assistance only (certified inspector sign-off mandatory)
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onRefresh}
            className="flex items-center gap-1.5 border border-[#223047] bg-[#151f30] px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-sky-500/60 hover:text-white whitespace-nowrap"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh Data
          </button>
          <button
            type="button"
            onClick={() => onNavigate('inspection-studio')}
            className="flex items-center gap-1.5 border border-sky-500 bg-sky-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-sky-500 whitespace-nowrap"
          >
            Open Inspection Studio
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* KPI Strip — live SQLite counts */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {kpis.map((item) => (
          <div key={item.label} className="border border-[#223047] bg-[#0f1724] px-4 py-3.5">
            <div className="text-xs text-slate-400">{item.label}</div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className={`font-mono text-2xl font-semibold tabular-nums ${item.tone}`}>
                {item.value}
              </span>
              <span className="font-mono text-[10px] text-slate-500">{item.unit}</span>
            </div>
          </div>
        ))}
      </div>

      <section className="border border-[#223047] bg-[#0f1724]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#223047] px-4 py-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">Engine Inspection Progress</h2>
            <p className="mt-1 text-xs text-slate-400">Active assemblies · latest eligible record per blade slot</p>
          </div>
          <button type="button" onClick={() => onNavigate('engine-explorer')} className="text-xs text-sky-400 hover:text-sky-300">Open Engine Explorer</button>
        </div>
        <div className="grid grid-cols-2 gap-3 border-b border-[#223047] p-4 sm:grid-cols-4">
          {[
            { label: 'Configured blade slots', value: fleet.slots },
            { label: 'Inspected slots', value: fleet.inspected },
            { label: 'Remaining slots', value: fleet.remaining },
            { label: 'Latest approved slots', value: fleet.approved },
          ].map((metric) => (
            <div key={metric.label}>
              <div className="text-xs text-slate-400">{metric.label}</div>
              <div className="mt-1 font-mono text-xl font-semibold text-slate-100">{metric.value}</div>
            </div>
          ))}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#223047] bg-[#0b1220] text-slate-400">
              <tr>
                {['Engine', 'Covered assemblies', 'Blade coverage', 'Remaining', 'Approved', 'Pending / Hold / Rejected', 'Action'].map((heading) => <th key={heading} scope="col" className="whitespace-nowrap px-4 py-2 font-medium">{heading}</th>)}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1b293f]">
              {engineProgress.map((engine) => (
                <tr key={engine.engineId} className="hover:bg-[#151f30]/70">
                  <td className="whitespace-nowrap px-4 py-3"><div className="font-mono font-semibold text-slate-100">{engine.engineSerial}</div><div className="mt-1 text-slate-400">{engine.modelCode}</div></td>
                  <td className="px-4 py-3"><div className="font-mono text-slate-200">{engine.coveredComponents}/{engine.activeComponents}</div>{engine.retiredComponents > 0 && <div className="mt-1 text-slate-400">{engine.retiredComponents} retired</div>}</td>
                  <td className="px-4 py-3"><CoverageBar progress={engine} /></td>
                  <td className="px-4 py-3 font-mono text-slate-200">{engine.remainingBlades}</td>
                  <td className="px-4 py-3 font-mono text-emerald-400">{engine.approvedBlades}</td>
                  <td className="whitespace-nowrap px-4 py-3 font-mono"><span className="text-sky-400">{engine.pendingReviewBlades}</span> / <span className="text-amber-400">{engine.holdBlades}</span> / <span className="text-rose-400">{engine.rejectedBlades}</span></td>
                  <td className="whitespace-nowrap px-4 py-3"><button type="button" onClick={() => setEngineFilter(String(engine.engineId))} className="text-sky-400 hover:text-sky-300">Filter components</button></td>
                </tr>
              ))}
              {engineProgress.length === 0 && <tr><td colSpan={7} className="px-4 py-6 text-center text-slate-400">No registered engines.</td></tr>}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-[#223047] px-4 py-3 text-[11px] text-slate-400">
          {[
            ['bg-emerald-500', 'Approved'], ['bg-sky-500', 'Pending review'],
            ['bg-amber-500', 'Hold'], ['bg-rose-500', 'Rejected'], ['bg-[#25334a]', 'Not inspected'],
          ].map(([color, label]) => <span key={label} className="flex items-center gap-1.5"><span className={`h-2.5 w-2.5 rounded-sm ${color}`} />{label}</span>)}
          <span>Coverage records inspection activity, not airworthiness or maintenance release.</span>
        </div>
      </section>

      <MaintenanceDeadlines maintenance={dashboard.maintenance} onOpen={(componentId) => onNavigate('engine-explorer', { componentId })} />

      <InspectionReviewMonitor reviews={dashboard.reviews} onOpen={(inspectionId) => onNavigate('inspector-review', { inspectionId })} onViewAll={() => onNavigate('inspector-review')} />

      {/* Middle Row: Inspection History Chart + Local System Status */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <section className="border border-[#223047] bg-[#0f1724] xl:col-span-8">
          <div className="flex items-center justify-between border-b border-[#223047] px-4 py-2.5">
            <h2 className="text-xs font-semibold text-slate-100">
              Inspection History (SQLite Recorded Activity)
            </h2>
            <div className="flex items-center gap-4 text-[11px] text-slate-400">
              <span>Total Records</span>
              <span className="text-sky-400">■ Approved</span>
              <span className="text-amber-400">■ With Indications</span>
            </div>
          </div>
          <div className="h-64 p-4">
            {inspectionHistory.length === 0 ? (
              <div className="flex h-full items-center justify-center text-xs text-slate-500">
                No inspection history recorded in database yet.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={inspectionHistory} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
                  <CartesianGrid stroke="#1e2d44" strokeDasharray="3 3" vertical={false} />
                  <XAxis
                    dataKey="date"
                    stroke="#64748b"
                    tick={{ fill: '#94a3b8', fontSize: 11, fontFamily: 'monospace' }}
                  />
                  <YAxis
                    allowDecimals={false}
                    stroke="#64748b"
                    tick={{ fill: '#94a3b8', fontSize: 11, fontFamily: 'monospace' }}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0b1220',
                      border: '1px solid #223047',
                      fontSize: '12px',
                      color: '#f1f5f9',
                    }}
                  />
                  <Bar dataKey="total" name="Total Inspections" fill="#334866" maxBarSize={28} />
                  <Bar dataKey="approved" name="Approved" fill="#0ea5e9" maxBarSize={28} />
                  <Bar dataKey="withIndications" name="Indications Flagged" fill="#f59e0b" maxBarSize={28} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </section>

        {healthPanel}
      </div>

      <EvidenceActivityMonitor evidence={dashboard.evidenceActivity} onNavigate={onNavigate} />

      {/* Bottom Row: Component Inspection Status + Recent Activity */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <section className="border border-[#223047] bg-[#0f1724] xl:col-span-7">
          <div className="flex items-center justify-between border-b border-[#223047] px-4 py-2.5">
            <h2 className="text-xs font-semibold text-slate-100">Component Inspection Status</h2>
            <button
              type="button"
              onClick={() => onNavigate('coverage-map')}
              className="text-xs text-sky-400 hover:text-sky-300"
            >
              Open Coverage Map
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-3 border-b border-[#223047] px-4 py-3 text-xs text-slate-300">
            <label className="flex items-center gap-2">
              Engine
              <select value={selectedEngine} onChange={(event) => setEngineFilter(event.target.value)} className="border border-[#223047] bg-[#151f30] px-2 py-1.5 text-slate-100">
                <option value="all">All engines</option>
                {engineProgress.map((engine) => <option key={engine.engineId} value={String(engine.engineId)}>{engine.engineSerial}</option>)}
              </select>
            </label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={showRetired} onChange={(event) => setShowRetired(event.target.checked)} /> Include retired</label>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[#223047] bg-[#0b1220] text-[11px] text-slate-400">
                  <th className="px-4 py-2 font-medium">Component</th>
                  <th className="px-3 py-2 font-medium">Engine</th>
                  <th className="px-3 py-2 font-medium">Coverage</th>
                  <th className="px-3 py-2 font-medium">Remaining</th>
                  <th className="px-3 py-2 font-medium">Approved</th>
                  <th className="px-3 py-2 font-medium">Latest indications</th>
                  <th className="px-3 py-2 font-medium">Lifecycle / coverage</th>
                  <th className="px-4 py-2 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1b293f]">
                {visibleComponents.map((comp) => {
                  return (
                    <tr key={comp.componentId} className="hover:bg-[#151f30]/70">
                      <td className="px-4 py-2.5">
                        <div className="font-medium text-slate-100">{comp.name}</div>
                        <div className="font-mono text-[11px] text-slate-400">{comp.componentCode}</div>
                      </td>
                      <td className="px-3 py-2.5 font-mono text-slate-300 whitespace-nowrap">{comp.engineSerial}</td>
                      <td className="px-3 py-2.5 font-mono text-slate-200 whitespace-nowrap">
                        <CoverageBar progress={comp} />
                      </td>
                      <td className="px-3 py-2.5 font-mono text-slate-200">{comp.remainingBlades}</td>
                      <td className="px-3 py-2.5 font-mono text-emerald-400">{comp.approvedBlades}</td>
                      <td className="px-3 py-2.5 font-mono whitespace-nowrap">
                        <span className={comp.indicationsCount > 0 ? 'text-amber-400 font-semibold' : 'text-slate-400'}>
                          {comp.indicationsCount}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 font-mono text-[11px] whitespace-nowrap">
                        {comp.lifecycleStatus === 'retired' ? (
                          <span className="text-slate-400">Retired</span>
                        ) : comp.bladeCount > 0 && comp.remainingBlades === 0 ? (
                          <span className="text-sky-300">All slots recorded</span>
                        ) : comp.inspectedBlades > 0 ? (
                          <span className="text-amber-300">In progress</span>
                        ) : (
                          <span className="text-slate-400">Awaiting inspection</span>
                        )}
                        <div className="mt-1 text-slate-400">{comp.pendingReviewBlades} pending · {comp.holdBlades} hold · {comp.rejectedBlades} rejected</div>
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => onNavigate('inspection-studio', { componentId: comp.componentId })}
                          disabled={comp.lifecycleStatus === 'retired'}
                          className="text-sky-400 hover:text-sky-300 whitespace-nowrap disabled:cursor-not-allowed disabled:text-slate-500"
                        >
                          {comp.lifecycleStatus === 'retired' ? 'Retired' : 'Inspect'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
                {visibleComponents.length === 0 && <tr><td colSpan={8} className="px-4 py-6 text-center text-slate-400">No components match the current filters.</td></tr>}
              </tbody>
            </table>
          </div>
        </section>

        <section className="border border-[#223047] bg-[#0f1724] xl:col-span-5">
          <div className="flex items-center justify-between border-b border-[#223047] px-4 py-2.5">
            <h2 className="text-xs font-semibold text-slate-100">Recent Inspection Activity</h2>
            <button
              type="button"
              onClick={() => onNavigate('evidence-explorer')}
              className="text-xs text-sky-400 hover:text-sky-300"
            >
              View All Evidence
            </button>
          </div>
          <div className="divide-y divide-[#1b293f]">
            {recentActivity.map((rec) => (
              <div
                key={rec.id}
                className="flex items-center justify-between gap-3 px-4 py-2.5 hover:bg-[#151f30]/60"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-xs">
                    <span className="font-mono font-semibold text-sky-300">{rec.recordCode}</span>
                    <span className="text-slate-500">·</span>
                    <span className="truncate font-medium text-slate-100">{rec.componentName}</span>
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-2 font-mono text-[11px] text-slate-400">
                    <span>S/N {rec.serialNumber}</span>
                    <span>·</span>
                    <span>{rec.indicationsCount} ind</span>
                    <span>·</span>
                    <span>{rec.createdAt.slice(0, 10)}</span>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-3">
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
                  <button
                    type="button"
                    onClick={() => onNavigate('difference-explorer', { inspectionId: rec.id })}
                    className="border border-[#223047] bg-[#151f30] px-2 py-1 text-[11px] text-slate-200 hover:border-sky-500/60 hover:text-sky-200"
                  >
                    Diff
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
