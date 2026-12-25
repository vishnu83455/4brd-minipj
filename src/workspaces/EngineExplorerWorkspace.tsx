import { useEffect, useMemo, useState } from 'react';
import { apiRequest } from '../utils/api';
import { ArrowRight, Layers, ShieldAlert } from 'lucide-react';
import { Engine3DViewport } from '../components/Engine3DViewport';
import { Engine2DSchematic } from '../components/Engine2DSchematic';
import type { ComponentRecord, EngineRecord, EngineSectionId, InspectionRecord } from '../types';

interface EngineExplorerWorkspaceProps {
  engines: EngineRecord[];
  components: ComponentRecord[];
  inspections?: InspectionRecord[];
  authToken?: string | null;
  canManageMaintenance?: boolean;
  preselectedComponentId?: number | null;
  onMaintenanceChanged?: () => void;
  onOpenInInspectionStudio: (engineId: number, componentId: number) => void;
}

const SECTION_ENGINEERING_NOTES: Record<
  EngineSectionId,
  { title: string; stageRole: string; primaryCheck: string; tempRange: string }
> = {
  fan: {
    title: 'Fan Stage 1 (Intake)',
    stageRole: 'Primary bypass mass-flow compression and FOD frontline.',
    primaryCheck: 'Leading-edge titanium sheath nicks, bird-strike dents, tip erosion.',
    tempRange: '-40°C to +90°C',
  },
  lpc: {
    title: 'Low-Pressure Compressor (LPC)',
    stageRole: 'Initial axial pressure rise feeding the high-pressure core spool.',
    primaryCheck: 'Airfoil leading-edge gouges, root fretting, tip-rub burrs.',
    tempRange: '+90°C to +260°C',
  },
  hpc: {
    title: 'High-Pressure Compressor (HPC)',
    stageRole: 'Multi-stage high-ratio axial compression prior to combustion.',
    primaryCheck: 'Blade tip clearance rub, chordal bowing, foreign debris pitting.',
    tempRange: '+260°C to +580°C',
  },
  combustor: {
    title: 'Annular Combustor Liner',
    stageRole: 'Fuel-air stoichiometry mixing and continuous thermal energy release.',
    primaryCheck: 'Thermal barrier coating spallation, dilution hole cracking, carbon buildup.',
    tempRange: '+950°C to +1,650°C',
  },
  hpt: {
    title: 'High-Pressure Turbine (HPT)',
    stageRole: 'Extracts high-enthalpy energy to drive the HPC shaft under extreme thermal load.',
    primaryCheck: 'Leading-edge FOD nicks, film-cooling hole blockage, thermal oxidation, tip curl.',
    tempRange: '+1,100°C to +1,480°C',
  },
  lpt: {
    title: 'Low-Pressure Turbine (LPT)',
    stageRole: 'Drives front fan and LPC via concentric inner shaft.',
    primaryCheck: 'Trailing-edge sulfidation, shroud interlock wear, creep elongation.',
    tempRange: '+620°C to +950°C',
  },
  exhaust: {
    title: 'Variable Exhaust Nozzle',
    stageRole: 'Accelerates core & bypass exhaust gas to generate thrust.',
    primaryCheck: 'Actuator seal distortion, thermal fatigue cracks on convergent petals.',
    tempRange: '+480°C to +780°C',
  },
};

export function EngineExplorerWorkspace({
  engines,
  components,
  inspections = [],
  authToken = null,
  canManageMaintenance = false,
  preselectedComponentId = null,
  onMaintenanceChanged,
  onOpenInInspectionStudio,
}: EngineExplorerWorkspaceProps) {
  const initialComponent = components.find((component) => component.id === preselectedComponentId);
  const [selectedEngineId, setSelectedEngineId] = useState<number>(initialComponent?.engineId ?? engines[0]?.id ?? 1);
  const [selectedSection, setSelectedSection] = useState<EngineSectionId>(initialComponent?.section ?? 'hpt');

  const [selectedComponentId, setSelectedComponentId] = useState<number | null>(initialComponent?.id ?? null);
  const activeEngine = engines.find((e) => e.id === selectedEngineId) ?? engines[0];
  const engineComponents = useMemo(
    () => components.filter((c) => c.engineId === activeEngine?.id),
    [components, activeEngine]
  );

  const selectedComponent = useMemo(
    () =>
      engineComponents.find((c) => c.id === selectedComponentId && c.section === selectedSection) ??
      engineComponents.find((c) => c.section === selectedSection),
    [engineComponents, selectedComponentId, selectedSection]
  );

  const history = inspections.filter(i => i.componentId === selectedComponent?.id && i.engineId === activeEngine?.id)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const engNote = SECTION_ENGINEERING_NOTES[selectedSection];

  return (
    <div className="space-y-4">
      {/* Header + Engine Selector */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#223047] pb-3.5">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-slate-100">
            Engine Explorer
          </h1>
          <p className="text-xs text-slate-400">
            Synchronized 3D illustrative engineering model & 2D schematic · Click any module to inspect assembly data
          </p>
        </div>

        <div className="flex items-center gap-2">
          <label htmlFor="explorer-engine-select" className="text-xs text-slate-400">
            Active Engine:
          </label>
          <select
            id="explorer-engine-select"
            value={activeEngine?.id ?? ''}
            onChange={(e) => setSelectedEngineId(Number(e.target.value))}
            className="border border-[#223047] bg-[#0f1724] px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
          >
            {engines.map((eng) => (
              <option key={eng.id} value={eng.id}>
                {eng.serialNumber} · {eng.modelCode} ({eng.bayLocation})
              </option>
            ))}
          </select>
        </div>
      </div>

      {activeEngine && <OperatingHoursPanel key={activeEngine.id} engine={activeEngine} token={authToken} canManage={canManageMaintenance} onChanged={onMaintenanceChanged} />}

      {/* Main Split: 3D Viewport + Synchronized 2D Schematic on Left, Component Inspector on Right */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <div className="flex flex-col gap-4 xl:col-span-8">
          <div className="h-[440px]">
            <Engine3DViewport
              selectedSection={selectedSection}
              onSelectSection={setSelectedSection}
            />
          </div>
          <Engine2DSchematic
            selectedSection={selectedSection}
            onSelectSection={setSelectedSection}
            components={engineComponents}
          />
        </div>

        {/* Right Component Information Panel */}
        <aside className="flex flex-col border border-[#223047] bg-[#0f1724] xl:col-span-4">
          <div className="border-b border-[#223047] px-4 py-3">
            <div className="font-mono text-[11px] text-sky-400">
              SELECTED ASSEMBLY · {selectedSection.toUpperCase()}
            </div>
            <h2 className="mt-0.5 text-base font-semibold text-slate-100">
              {selectedComponent?.name ?? engNote.title}
            </h2>
            {selectedComponent ? (
              <button
                type="button"
                onClick={() =>
                  onOpenInInspectionStudio(selectedComponent.engineId, selectedComponent.id)
                }
                className="mt-3 flex w-full items-center justify-center gap-2 border border-sky-500 bg-sky-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-sky-500"
              >
                Open {selectedComponent.componentCode} in Inspection Studio
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            ) : (
              <div className="mt-2.5 flex items-center gap-2 text-xs text-amber-400">
                <ShieldAlert className="h-4 w-4 shrink-0" />
                Register a component for this stage in Administration to inspect.
              </div>
            )}
          </div>

          <div className="flex-1 space-y-3.5 p-4 text-xs">
            {/* Reference Preview */}
            {selectedComponent && (
              <div className="border border-[#223047] bg-[#080d16]">
                <div className="flex items-center justify-between border-b border-[#223047] px-3 py-1.5 font-mono text-[11px] text-slate-400">
                  <span>LOCAL BASELINE REFERENCE</span>
                  <span>{selectedComponent.partNumber}</span>
                </div>
                <div className="aspect-[16/10] w-full overflow-hidden bg-[#0a101d]">
                  <img
                    src={selectedComponent.referenceImageUrl}
                    alt={`${selectedComponent.name} baseline reference`}
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover"
                  />
                </div>
              </div>
            )}

            {/* Technical Specifications from SQLite */}
            <div className="divide-y divide-[#1b293f] border border-[#223047] bg-[#0b1220]">
              <div className="flex justify-between px-3 py-2">
                <span className="text-slate-400">Component Code</span>
                <span className="font-mono text-slate-100">
                  {selectedComponent?.componentCode ?? 'Unregistered on this engine'}
                </span>
              </div>
              <div className="flex justify-between px-3 py-2">
                <span className="text-slate-400">Blade / Element Count</span>
                <span className="font-mono text-slate-100">
                  {selectedComponent ? `${selectedComponent.bladeCount} units` : '—'}
                </span>
              </div>
              <div className="flex justify-between px-3 py-2">
                <span className="text-slate-400">Inspection Interval</span>
                <span className="font-mono text-slate-100">
                  {selectedComponent ? `${selectedComponent.inspectionIntervalHrs} EFH` : '—'}
                </span>
              </div>
              <div className="flex justify-between px-3 py-2">
                <span className="text-slate-400">Operating Temp Envelope</span>
                <span className="font-mono text-slate-200">{engNote.tempRange}</span>
              </div>
              <div className="flex justify-between px-3 py-2">
                <span className="text-slate-400">Inspected Blades</span>
                <span className="font-mono text-sky-300">
                  {selectedComponent
                    ? `${selectedComponent.inspectedCount ?? 0} / ${selectedComponent.bladeCount}`
                    : '0'}
                </span>
              </div>
              <div className="flex justify-between px-3 py-2">
                <span className="text-slate-400">Flagged Indications</span>
                <span
                  className={`font-mono font-semibold ${
                    (selectedComponent?.indicationCount ?? 0) > 0 ? 'text-amber-400' : 'text-emerald-400'
                  }`}
                >
                  {selectedComponent?.indicationCount ?? 0}
                </span>
              </div>
            </div>

            {/* Alloy & Inspection Guidance */}
            <div className="space-y-2 border border-[#223047] bg-[#0b1220] p-3">
              <div>
                <div className="text-[11px] font-medium text-slate-400">Material Specification</div>
                <div className="mt-0.5 text-slate-200">
                  {selectedComponent?.materialSpec ?? 'Nickel / Titanium Aerospace Alloy'}
                </div>
              </div>
              <div>
                <div className="text-[11px] font-medium text-slate-400">Primary Visual & Geometric Focus</div>
                <div className="mt-0.5 text-slate-300">{engNote.primaryCheck}</div>
              </div>
            </div>

            {/* Component quick-selector list */}
            <div>
              <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium text-slate-400">
                <Layers className="h-3.5 w-3.5 text-sky-400" />
                Registered Assemblies on {activeEngine?.serialNumber}
              </div>
              <div className="max-h-40 space-y-1 overflow-y-auto pr-1">
                {engineComponents.map((comp) => {
                  const active = comp.id === selectedComponent?.id;
                  return (
                    <button
                      key={comp.id}
                      type="button"
                      onClick={() => { setSelectedSection(comp.section); setSelectedComponentId(comp.id); }}
                      className={`flex w-full items-center justify-between border px-2.5 py-1.5 text-left text-xs transition-colors ${
                        active
                          ? 'border-sky-500 bg-sky-500/15 text-sky-200'
                          : 'border-[#223047] bg-[#0b1220] text-slate-300 hover:border-sky-500/40'
                      }`}
                    >
                      <span className="truncate">{comp.name}</span>
                      <span className="ml-2 shrink-0 font-mono text-[10px] text-slate-400">
                        {comp.section.toUpperCase()}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </aside>
      </div>
      {selectedComponent && (
        <section className="border border-[#223047] bg-[#0f1724] p-4 text-xs text-slate-200">
          <h2 className="text-base font-semibold">Digital Component Passport</h2>
          <p className="mt-1 text-slate-400">Assembly-level registry and recorded inspection history. Not an airworthiness determination.</p>
          <div className="my-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              ['Engine serial', activeEngine?.serialNumber],
              ['Component code', selectedComponent.componentCode],
              ['Part number', selectedComponent.partNumber],
              ['Registered', selectedComponent.createdAt],
              ['Registry status', selectedComponent.status],
              ['Inspection interval (hours)', selectedComponent.inspectionIntervalHrs],
              ['Recorded inspections', history.length],
              ['Last recorded inspection', history[0]?.createdAt ?? 'None'],
            ].map(([label, value]) => (
              <div key={label} className="border border-[#223047] p-2">
                <div className="text-slate-400">{label}</div>
                <div className="mt-1 break-words font-mono">{value}</div>
              </div>
            ))}
          </div>
          <h3 className="mb-2 font-semibold">Inspection history</h3>
          {history.length === 0 ? <p className="text-slate-400">No inspection records available for this assembly.</p> : (
            <div className="max-h-80 space-y-2 overflow-y-auto">
              {history.map(record => (
                <article key={record.id} className="border border-[#223047] p-3">
                  <div className="flex flex-wrap justify-between gap-2">
                    <strong>{record.recordCode}</strong>
                    <span>{record.status}</span>
                  </div>
                  <p className="mt-1 text-slate-400">{record.createdAt} · Blade {record.bladeIndex} · Recorded serial: {record.serialNumber}</p>
                  <p>Source: {record.metadata.captureSource === 'calibration_sample' ? 'Calibration sample (demonstration)' : record.metadata.captureSource} · Technician: {record.technicianName}</p>
                  <p>Reviewer: {record.reviewedBy ?? 'Not reviewed'}</p>
                  {record.reviewNotes && <p className="mt-1 break-words">Review notes: {record.reviewNotes}</p>}
                </article>
              ))}
            </div>
          )}
          <p className="mt-3 text-slate-400">Installation history is not yet recorded.</p>
          <BladeInspectionHistory key={selectedComponent.id+':'+(authToken??'')} componentId={selectedComponent.id} token={authToken}/>
          <MaintenancePanel key={selectedComponent.id + ":" + (authToken ?? "")} componentId={selectedComponent.id} token={authToken} canManage={canManageMaintenance} onChanged={onMaintenanceChanged} recordedHours={activeEngine?.totalHours ?? null} />
        </section>
      )}
    </div>
  );
}

function OperatingHoursPanel({ engine, token, canManage, onChanged }: { engine: EngineRecord; token: string | null; canManage: boolean; onChanged?: () => void }) {
  const [hours, setHours] = useState('');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState(false);
  const field = 'border border-[#223047] bg-[#0b1220] p-2 text-slate-100';
  return (
    <section className="space-y-3 border border-[#223047] bg-[#0f1724] p-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><h2 className="text-sm font-semibold text-slate-100">Recorded engine operating hours</h2><p className="mt-1 text-slate-400">{engine.hoursRecordedAt ? `Meter logged ${new Date(engine.hoursRecordedAt).toLocaleString()}` : 'Meter log timestamp unavailable'}</p></div>
        <span className="font-mono text-lg font-semibold text-sky-300">{engine.totalHours.toLocaleString()} h</span>
      </div>
      {token && canManage && <form className="flex flex-wrap items-end gap-2" onSubmit={async (event) => {
        event.preventDefault();
        if (saving || hours.trim() === '') return;
        setSaving(true); setMessage(''); setFailed(false);
        try {
          await apiRequest('/api/engines/' + engine.id + '/operating-hours', { method: 'PATCH', token, body: { totalHours: Number(hours), reason } });
          setHours(''); setReason(''); setMessage('Operating hours recorded.'); onChanged?.();
        } catch (err) { setFailed(true); setMessage(err instanceof Error ? err.message : 'Unable to record operating hours.'); }
        finally { setSaving(false); }
      }}>
        <label className="flex flex-col gap-1 text-slate-300">New total hours<input className={field} type="number" min={engine.totalHours} step="any" required value={hours} onChange={(event) => setHours(event.target.value)} /></label>
        <label className="flex flex-1 flex-col gap-1 text-slate-300">Meter record source / reason<input className={field} required minLength={5} maxLength={2000} value={reason} onChange={(event) => setReason(event.target.value)} /></label>
        <button type="submit" disabled={saving} className="border border-sky-500 px-3 py-2 text-sky-300 disabled:opacity-50">Record hours</button>
      </form>}
      {message && <p role={failed ? 'alert' : 'status'} className={failed ? 'text-rose-400' : 'text-emerald-400'}>{message}</p>}
      <p className="text-slate-400">Use a verified meter record. Hours are manually recorded, not live telemetry.</p>
    </section>
  );
}

type MaintenanceOrder = { id:number; work_order:string; kind:string; description:string; due_date:string; due_engine_hours:number|null; status:string; created_by:string; closed_by:string|null; closure_notes:string|null };
function MaintenancePanel({componentId,token,canManage,onChanged,recordedHours}:{componentId:number;token:string|null;canManage:boolean;onChanged?:()=>void;recordedHours:number|null}) {
  const [orders,setOrders] = useState<MaintenanceOrder[]>([]);
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  const [revision,setRevision] = useState(0);
  const [workOrder,setWorkOrder] = useState('');
  const [kind,setKind] = useState('inspection');
  const [description,setDescription] = useState('');
  const [dueDate,setDueDate] = useState('');
  const [dueEngineHours,setDueEngineHours] = useState('');
  const [notes,setNotes] = useState<Record<number,string>>({});
  const [loading,setLoading] = useState(true);
  useEffect(() => {
    if (!token) return;
    let active = true;
    setLoading(true);
    apiRequest<MaintenanceOrder[]>('/api/components/'+componentId+'/maintenance',{token})
      .then(data => {if(active) setOrders(data);})
      .catch(err => {if(active) setError(String(err.message ?? err));})
      .finally(() => {if(active) setLoading(false);});
    return () => {active=false;};
  },[componentId,token,revision]);
  async function save(url:string,method:'POST'|'PATCH',body:unknown) {
    setBusy(true); setError('');
    try {await apiRequest(url,{token,method,body}); setRevision(v=>v+1); onChanged?.(); return true;}
    catch(err){setError(err instanceof Error?err.message:'Request failed');return false;}
    finally{setBusy(false);}
  }
  const field = 'border border-[#223047] bg-[#0b1220] p-2 text-slate-100';
  const today = new Date();
  const localDate = new Date(today.getTime()-today.getTimezoneOffset()*60000).toISOString().slice(0,10);
  return <section className="mt-4 space-y-3 border-t border-[#223047] pt-4">
    <h3 className="text-sm font-semibold">Maintenance work orders</h3>
    <p className="text-slate-400">Completion records work performed; it does not certify serviceability.</p>
    {!token ? <p>Sign in to access maintenance history.</p> : <>
      {error && <p role="alert" className="text-red-400">{error}</p>}
      {canManage && <form className="grid gap-2 sm:grid-cols-2" onSubmit={async e=>{e.preventDefault();if(await save('/api/components/'+componentId+'/maintenance','POST',{workOrder,kind,description,dueDate,dueEngineHours:dueEngineHours.trim()===''?null:Number(dueEngineHours)})){setWorkOrder('');setDescription('');setDueDate('');setDueEngineHours('');}}}>
        <label>Work order<input className={field+' block w-full'} required maxLength={80} value={workOrder} onChange={e=>setWorkOrder(e.target.value)}/></label>
        <label>Activity<select className={field+' block w-full'} value={kind} onChange={e=>setKind(e.target.value)}>{['inspection','repair','replacement','service'].map(k=><option key={k}>{k}</option>)}</select></label>
        <label>Due date<input className={field+' block w-full'} type="date" required value={dueDate} onChange={e=>setDueDate(e.target.value)}/></label>
        <label>Due at total engine hours (optional)<input className={field+' block w-full'} type="number" min="0" step="any" value={dueEngineHours} onChange={e=>setDueEngineHours(e.target.value)} placeholder="Absolute meter target" /></label>
        <label>Description<input className={field+' block w-full'} required minLength={5} maxLength={2000} value={description} onChange={e=>setDescription(e.target.value)}/></label>
        <button disabled={busy} className="border border-sky-500 p-2 text-sky-300">Schedule work order</button>
      </form>}
      {loading ? <p>Loading maintenance history...</p> : orders.length===0 ? <p>No maintenance orders returned.</p> : orders.map(o=><article key={o.id} className="space-y-2 border border-[#223047] p-3">
        <strong>{o.work_order} · {o.kind}</strong>
        <p>{o.status} · Due {o.due_date} {o.status==='scheduled' && o.due_date<localDate && <span className="text-amber-400">OVERDUE</span>}</p>
        {o.due_engine_hours != null && <p>Meter target: {o.due_engine_hours} h {o.status === 'scheduled' && recordedHours != null && <span className={recordedHours > o.due_engine_hours ? 'text-rose-400' : 'text-slate-300'}>· {recordedHours > o.due_engine_hours ? `${(recordedHours-o.due_engine_hours).toLocaleString()} h past target` : recordedHours===o.due_engine_hours ? 'Target reached' : `${(o.due_engine_hours-recordedHours).toLocaleString()} h remaining`}</span>}</p>}
        <p className="break-words">{o.description}</p><p>Created by {o.created_by}</p>
        {o.closed_by && <p>Closed by {o.closed_by}: {o.closure_notes}</p>}
        {canManage && o.status==='scheduled' && <div className="flex flex-wrap gap-2">
          <input aria-label="Closure notes" placeholder="Closure notes" className={field} value={notes[o.id]??''} onChange={e=>setNotes(n=>({...n,[o.id]:e.target.value}))}/>
          {['completed','cancelled'].map(status=><button key={status} disabled={busy||(notes[o.id]??'').trim().length<5} className="border border-[#223047] p-2" onClick={()=>void save('/api/maintenance/'+o.id,'PATCH',{status,notes:notes[o.id]})}>{status==='completed'?'Complete':'Cancel order'}</button>)}
        </div>}
      </article>)}
    </>}
  </section>;
}

function BladeInspectionHistory({componentId,token}:{componentId:number;token:string|null}) {
  const [blades,setBlades]=useState<{id:number;blade_index:number;serial_number:string;removed_at:string|null}[]>([]);
  const [selected,setSelected]=useState('');
  const [records,setRecords]=useState<InspectionRecord[]>([]);
  const [registryError,setRegistryError]=useState('');
  const [historyError,setHistoryError]=useState('');
  const [loading,setLoading]=useState(false);
  const [registryLoading,setRegistryLoading]=useState(true);
  useEffect(()=>{
    let current=true;
    if(token)apiRequest<typeof blades>('/api/components/'+componentId+'/blades',{token}).then(data=>{if(current)setBlades(data);}).catch(e=>{if(current)setRegistryError(e instanceof Error?e.message:'Registry unavailable.');}).finally(()=>{if(current)setRegistryLoading(false);});
    return ()=>{current=false;};
  },[componentId,token]);
  useEffect(()=>{
    let current=true;setRecords([]);setHistoryError('');
    if(token&&selected){setLoading(true);apiRequest<InspectionRecord[]>('/api/blades/'+selected+'/inspections',{token}).then(data=>{if(current)setRecords(data);}).catch(e=>{if(current)setHistoryError(e instanceof Error?e.message:'History unavailable.');}).finally(()=>{if(current)setLoading(false);});}
    else setLoading(false);
    return ()=>{current=false;};
  },[selected,token]);
  return <section className="space-y-2 border border-[#223047] p-3">
    <h3 className="font-semibold">Individual blade inspection history</h3>
    <p className="text-xs text-slate-400">Only inspections linked to the permanent blade identity appear here. Unlinked historical records remain in the assembly history.</p>
    {!token?<p>Sign in to view blade history.</p>:registryLoading?<p>Loading blade registry...</p>:registryError?<p role="alert">{registryError}</p>:blades.length===0?<p>No registered blade identities.</p>:<>
      <label>Select blade identity<select className="block w-full border border-[#223047] bg-[#0b1220] p-2" value={selected} onChange={e=>{setRecords([]);setSelected(e.target.value);}}>
        <option value="">Select blade</option>
        {blades.map(b=><option key={b.id} value={b.id}>Position {b.blade_index} · {b.serial_number} · {b.removed_at?'Removed':'Installed'}</option>)}
      </select></label>
      {selected&&(loading?<p>Loading inspections...</p>:historyError?<p role="alert">{historyError}</p>:records.length===0?<p>No linked inspections.</p>:records.map(i=><div key={i.id} className="border-t border-[#223047] pt-2">
        <p>{i.recordCode} · {i.status} · {i.createdAt}</p>
        <p>Recorded serial: {i.serialNumber} · Engine: {i.engineSerial}</p>
        <p>Technician: {i.technicianName}</p><p>{i.reviewNotes}</p>
      </div>))}
    </>}
  </section>;
}
