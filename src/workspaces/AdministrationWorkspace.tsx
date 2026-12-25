import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Database, Lock, Plus, ShieldCheck, UserPlus, Users } from 'lucide-react';
import { REFERENCE_IMAGE_LIBRARY } from '../constants/assets';
import { apiRequest } from '../utils/api';
import type {
  AuditLogRecord,
  AuthUser,
  ComponentRecord,
  EngineRecord,
  EngineSectionId,
  UserRole,
} from '../types';

interface AdministrationWorkspaceProps {
  engines: EngineRecord[];
  components: ComponentRecord[];
  authToken: string | null;
  authUser: AuthUser | null;
  needsAdminSetup: boolean;
  onRequestSignIn: () => void;
  onDataChanged: () => void;
}

export function AdministrationWorkspace({
  engines,
  components,
  authToken,
  authUser,
  needsAdminSetup,
  onRequestSignIn,
  onDataChanged,
}: AdministrationWorkspaceProps) {
  const [users, setUsers] = useState<AuthUser[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogRecord[]>([]);
  const [adminError, setAdminError] = useState<string | null>(null);
  const [adminSuccess, setAdminSuccess] = useState<string | null>(null);

  // Add Engine Form
  const [engSerial, setEngSerial] = useState('');
  const [engModel, setEngModel] = useState('TF-2S-125');
  const [engFamily, setEngFamily] = useState('Two-Spool Low-Bypass Turbofan');
  const [engBay, setEngBay] = useState('4 BRD Hangar Bay 03 — Stand B');
  const [engHours, setEngHours] = useState('420');
  const [engCycles, setEngCycles] = useState('310');

  // Add Component Form
  const [compEngineId, setCompEngineId] = useState<number>(engines[0]?.id ?? 1);
  const [compCode, setCompCode] = useState('');
  const [compName, setCompName] = useState('');
  const [compSection, setCompSection] = useState<EngineSectionId>('hpt');
  const [compPartNo, setCompPartNo] = useState('PN-4BRD-HPT2-004');
  const [compBlades, setCompBlades] = useState('32');
  const [compMaterial, setCompMaterial] = useState('CMSX-4 Single-Crystal Nickel Superalloy');
  const [compRefUrl, setCompRefUrl] = useState(REFERENCE_IMAGE_LIBRARY[0].imageUrl);

  // Add User Form
  const [newUsername, setNewUsername] = useState('');
  const [newFullName, setNewFullName] = useState('');
  const [newRole, setNewRole] = useState<UserRole>('inspector');
  const [newBadge, setNewBadge] = useState('LIC-4BRD-205');
  const [newPassword, setNewPassword] = useState('');

  const isAdmin = authUser?.role === 'admin';
  const canRegisterAssets = authUser && (authUser.role === 'admin' || authUser.role === 'inspector');

  const loadAdminRecords = useCallback(async () => {
    if (!authToken || !authUser) return;
    try {
      if (authUser.role === 'admin') {
        const [u, logs] = await Promise.all([
          apiRequest<AuthUser[]>('/api/users', { token: authToken }),
          apiRequest<AuditLogRecord[]>('/api/audit-logs', { token: authToken }),
        ]);
        setUsers(u);
        setAuditLogs(logs);
      } else if (authUser.role === 'inspector') {
        const logs = await apiRequest<AuditLogRecord[]>('/api/audit-logs', { token: authToken });
        setAuditLogs(logs);
      }
    } catch {
      // ignore if role does not allow
    }
  }, [authToken, authUser]);

  useEffect(() => {
    loadAdminRecords();
  }, [loadAdminRecords]);

  const handleRegisterEngine = async (e: FormEvent) => {
    e.preventDefault();
    setAdminError(null);
    setAdminSuccess(null);
    if (!authToken) {
      onRequestSignIn();
      return;
    }
    try {
      await apiRequest('/api/engines', {
        method: 'POST',
        token: authToken,
        body: {
          serialNumber: engSerial,
          modelCode: engModel,
          engineFamily: engFamily,
          bayLocation: engBay,
          totalHours: Number(engHours),
          totalCycles: Number(engCycles),
        },
      });
      setAdminSuccess(`Registered engine ${engSerial.toUpperCase()} in local SQLite database.`);
      setEngSerial('');
      onDataChanged();
      loadAdminRecords();
    } catch (err) {
      setAdminError(err instanceof Error ? err.message : 'Failed to register engine.');
    }
  };

  const handleRegisterComponent = async (e: FormEvent) => {
    e.preventDefault();
    setAdminError(null);
    setAdminSuccess(null);
    if (!authToken) {
      onRequestSignIn();
      return;
    }
    try {
      await apiRequest('/api/components', {
        method: 'POST',
        token: authToken,
        body: {
          engineId: compEngineId,
          componentCode: compCode,
          name: compName,
          section: compSection,
          partNumber: compPartNo,
          bladeCount: Number(compBlades),
          materialSpec: compMaterial,
          referenceImageUrl: compRefUrl,
        },
      });
      setAdminSuccess(`Registered component ${compCode.toUpperCase()} in local SQLite database.`);
      setCompCode('');
      setCompName('');
      onDataChanged();
      loadAdminRecords();
    } catch (err) {
      setAdminError(err instanceof Error ? err.message : 'Failed to register component.');
    }
  };

  const handleCreateUser = async (e: FormEvent) => {
    e.preventDefault();
    setAdminError(null);
    setAdminSuccess(null);
    if (!authToken) {
      onRequestSignIn();
      return;
    }
    try {
      await apiRequest('/api/users', {
        method: 'POST',
        token: authToken,
        body: {
          username: newUsername,
          fullName: newFullName,
          role: newRole,
          badgeNumber: newBadge,
          password: newPassword,
        },
      });
      setAdminSuccess(`Created local ${newRole} account (${newUsername.toLowerCase()}).`);
      setNewUsername('');
      setNewFullName('');
      setNewPassword('');
      loadAdminRecords();
    } catch (err) {
      setAdminError(err instanceof Error ? err.message : 'Failed to create local user.');
    }
  };

  const toggleUserActive = async (user: AuthUser) => {
    if (!authToken) return;
    setAdminError(null);
    try {
      await apiRequest(`/api/users/${user.id}`, {
        method: 'PATCH',
        token: authToken,
        body: { active: !user.active },
      });
      loadAdminRecords();
    } catch (err) {
      setAdminError(err instanceof Error ? err.message : 'Failed to update account.');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#223047] pb-3.5">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-slate-100">
            Workstation Administration
          </h1>
          <p className="text-xs text-slate-400">
            Local user role management (Technician / Certified Inspector / Administrator), engine & component registry, and offline audit trail
          </p>
        </div>

        {!authUser ? (
          <button
            type="button"
            onClick={onRequestSignIn}
            className="flex items-center gap-1.5 border border-sky-500 bg-sky-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-sky-500"
          >
            {needsAdminSetup ? <ShieldCheck className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
            {needsAdminSetup ? 'Claim Local Administrator' : 'Sign In as Administrator'}
          </button>
        ) : (
          <div className="font-mono text-xs text-slate-300">
            Session: {authUser.fullName} · Role: <span className="text-sky-400 uppercase">{authUser.role}</span>
          </div>
        )}
      </div>

      {adminError && (
        <div className="border border-rose-500/40 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-300">
          {adminError}
        </div>
      )}
      {adminSuccess && (
        <div className="border border-emerald-500/40 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-300">
          {adminSuccess}
        </div>
      )}

      {!canRegisterAssets && (
        <div className="border border-[#223047] bg-[#0f1724] p-5 text-xs text-slate-300">
          {needsAdminSetup
            ? 'First-run setup required: claim the local workstation Administrator account to manage users, engines, and components.'
            : 'Sign in with an Administrator or Certified Inspector account to register assets or manage local workstation users.'}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        {isAdmin && authToken && <ComponentCorrectionPanel engines={engines} components={components} token={authToken} onSaved={()=>{onDataChanged();loadAdminRecords();}} />}
        {isAdmin && authToken && <EngineCorrectionPanel engines={engines} token={authToken} onSaved={()=>{onDataChanged();loadAdminRecords();}} />}
        {/* Register Engine */}
        <section className="border border-[#223047] bg-[#0f1724] p-4 xl:col-span-6">
          <h2 className="mb-3 flex items-center gap-2 border-b border-[#223047] pb-2 text-xs font-semibold text-slate-100">
            <Database className="h-4 w-4 text-sky-400" />
            Register Aero-Engine ({engines.length} in SQLite)
          </h2>
          <form onSubmit={handleRegisterEngine} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="admin-eng-serial" className="mb-1 block text-[11px] text-slate-400">
                Engine Serial Number
              </label>
              <input
                id="admin-eng-serial"
                type="text"
                required
                value={engSerial}
                onChange={(e) => setEngSerial(e.target.value)}
                placeholder="ENG-4BRD-042"
                className="w-full border border-[#223047] bg-[#080d16] px-2.5 py-1.5 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="admin-eng-model" className="mb-1 block text-[11px] text-slate-400">
                Model Code
              </label>
              <input
                id="admin-eng-model"
                type="text"
                required
                value={engModel}
                onChange={(e) => setEngModel(e.target.value)}
                className="w-full border border-[#223047] bg-[#080d16] px-2.5 py-1.5 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
              />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="admin-eng-family" className="mb-1 block text-[11px] text-slate-400">
                Engine Family / Architecture
              </label>
              <input
                id="admin-eng-family"
                type="text"
                required
                value={engFamily}
                onChange={(e) => setEngFamily(e.target.value)}
                className="w-full border border-[#223047] bg-[#080d16] px-2.5 py-1.5 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
              />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="admin-eng-bay" className="mb-1 block text-[11px] text-slate-400">
                4 BRD Bay / Stand Location
              </label>
              <input
                id="admin-eng-bay"
                type="text"
                required
                value={engBay}
                onChange={(e) => setEngBay(e.target.value)}
                className="w-full border border-[#223047] bg-[#080d16] px-2.5 py-1.5 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="admin-eng-hrs" className="mb-1 block text-[11px] text-slate-400">
                Total Engine Hours
              </label>
              <input
                id="admin-eng-hrs"
                type="number"
                min={0}
                step="0.5"
                value={engHours}
                onChange={(e) => setEngHours(e.target.value)}
                className="w-full border border-[#223047] bg-[#080d16] px-2.5 py-1.5 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="admin-eng-cyc" className="mb-1 block text-[11px] text-slate-400">
                Total Cycles
              </label>
              <input
                id="admin-eng-cyc"
                type="number"
                min={0}
                value={engCycles}
                onChange={(e) => setEngCycles(e.target.value)}
                className="w-full border border-[#223047] bg-[#080d16] px-2.5 py-1.5 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
              />
            </div>
            <div className="sm:col-span-2">
              <button
                type="submit"
                disabled={!canRegisterAssets}
                className="flex items-center gap-1.5 border border-sky-500 bg-sky-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-40"
              >
                <Plus className="h-3.5 w-3.5" />
                Register Engine in SQLite
              </button>
            </div>
          </form>
        </section>

        {/* Register Component */}
        <section className="border border-[#223047] bg-[#0f1724] p-4 xl:col-span-6">
          <h2 className="mb-3 flex items-center gap-2 border-b border-[#223047] pb-2 text-xs font-semibold text-slate-100">
            <Database className="h-4 w-4 text-sky-400" />
            Register Engine Component ({components.length} in SQLite)
          </h2>
          <form onSubmit={handleRegisterComponent} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="admin-comp-eng" className="mb-1 block text-[11px] text-slate-400">
                Parent Engine
              </label>
              <select
                id="admin-comp-eng"
                value={compEngineId}
                onChange={(e) => setCompEngineId(Number(e.target.value))}
                className="w-full border border-[#223047] bg-[#080d16] px-2.5 py-1.5 font-mono text-xs text-slate-100"
              >
                {engines.map((eng) => (
                  <option key={eng.id} value={eng.id}>
                    {eng.serialNumber} ({eng.modelCode})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="admin-comp-section" className="mb-1 block text-[11px] text-slate-400">
                Engine Section
              </label>
              <select
                id="admin-comp-section"
                value={compSection}
                onChange={(e) => setCompSection(e.target.value as EngineSectionId)}
                className="w-full border border-[#223047] bg-[#080d16] px-2.5 py-1.5 font-mono text-xs text-slate-100"
              >
                <option value="fan">FAN</option>
                <option value="lpc">LPC</option>
                <option value="hpc">HPC</option>
                <option value="combustor">COMBUSTOR</option>
                <option value="hpt">HPT</option>
                <option value="lpt">LPT</option>
                <option value="exhaust">EXHAUST</option>
              </select>
            </div>
            <div>
              <label htmlFor="admin-comp-code" className="mb-1 block text-[11px] text-slate-400">
                Component Code
              </label>
              <input
                id="admin-comp-code"
                type="text"
                required
                value={compCode}
                onChange={(e) => setCompCode(e.target.value)}
                placeholder="HPT-STG2-014"
                className="w-full border border-[#223047] bg-[#080d16] px-2.5 py-1.5 font-mono text-xs text-slate-100"
              />
            </div>
            <div>
              <label htmlFor="admin-comp-name" className="mb-1 block text-[11px] text-slate-400">
                Assembly Name
              </label>
              <input
                id="admin-comp-name"
                type="text"
                required
                value={compName}
                onChange={(e) => setCompName(e.target.value)}
                placeholder="HPT Stage 2 Blade Set"
                className="w-full border border-[#223047] bg-[#080d16] px-2.5 py-1.5 text-xs text-slate-100"
              />
            </div>
            <div>
              <label htmlFor="admin-comp-pn" className="mb-1 block text-[11px] text-slate-400">
                Part Number
              </label>
              <input
                id="admin-comp-pn"
                type="text"
                required
                value={compPartNo}
                onChange={(e) => setCompPartNo(e.target.value)}
                className="w-full border border-[#223047] bg-[#080d16] px-2.5 py-1.5 font-mono text-xs text-slate-100"
              />
            </div>
            <div>
              <label htmlFor="admin-comp-blades" className="mb-1 block text-[11px] text-slate-400">
                Blade / Element Count
              </label>
              <input
                id="admin-comp-blades"
                type="number"
                min={1}
                max={240}
                value={compBlades}
                onChange={(e) => setCompBlades(e.target.value)}
                className="w-full border border-[#223047] bg-[#080d16] px-2.5 py-1.5 font-mono text-xs text-slate-100"
              />
            </div>
            <div>
              <label htmlFor="admin-comp-mat" className="mb-1 block text-[11px] text-slate-400">
                Material Specification
              </label>
              <input
                id="admin-comp-mat"
                type="text"
                required
                value={compMaterial}
                onChange={(e) => setCompMaterial(e.target.value)}
                className="w-full border border-[#223047] bg-[#080d16] px-2.5 py-1.5 text-xs text-slate-100"
              />
            </div>
            <div>
              <label htmlFor="admin-comp-ref" className="mb-1 block text-[11px] text-slate-400">
                Baseline Reference Image
              </label>
              <select
                id="admin-comp-ref"
                value={compRefUrl}
                onChange={(e) => setCompRefUrl(e.target.value)}
                className="w-full border border-[#223047] bg-[#080d16] px-2.5 py-1.5 text-xs text-slate-100"
              >
                {REFERENCE_IMAGE_LIBRARY.map((r) => (
                  <option key={r.id} value={r.imageUrl}>
                    {r.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-2">
              <button
                type="submit"
                disabled={!canRegisterAssets}
                className="flex items-center gap-1.5 border border-sky-500 bg-sky-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-40"
              >
                <Plus className="h-3.5 w-3.5" />
                Register Component in SQLite
              </button>
            </div>
          </form>
        </section>
      </div>

      {authToken && (authUser?.role==='admin'||authUser?.role==='inspector') && <AuditIntegrityPanel key={authToken} token={authToken}/>}
      {authToken && isAdmin && <StorageIntegrityPanel key={authToken} token={authToken}/>}
      {/* Local User & Role Management + Audit Trail */}
      {isAdmin && (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
          <section className="space-y-4 border border-[#223047] bg-[#0f1724] p-4 xl:col-span-6">
            <h2 className="flex items-center gap-2 border-b border-[#223047] pb-2 text-xs font-semibold text-slate-100">
              <Users className="h-4 w-4 text-sky-400" />
              Local Workstation Accounts & Role Control
            </h2>

            <form onSubmit={handleCreateUser} className="grid grid-cols-1 gap-2.5 border border-[#223047] bg-[#0b1220] p-3 sm:grid-cols-2">
              <input
                type="text"
                required
                aria-label="New account username"
                placeholder="Username (e.g. r.kulkarni)"
                value={newUsername}
                onChange={(e) => setNewUsername(e.target.value)}
                className="border border-[#223047] bg-[#080d16] px-2.5 py-1.5 font-mono text-xs text-slate-100"
              />
              <input
                type="text"
                required
                aria-label="New account full name"
                placeholder="Full Name (e.g. Sgt. R. Kulkarni)"
                value={newFullName}
                onChange={(e) => setNewFullName(e.target.value)}
                className="border border-[#223047] bg-[#080d16] px-2.5 py-1.5 text-xs text-slate-100"
              />
              <select
                aria-label="New account role"
                value={newRole}
                onChange={(e) => setNewRole(e.target.value as UserRole)}
                className="border border-[#223047] bg-[#080d16] px-2.5 py-1.5 text-xs text-slate-100"
              >
                <option value="technician">Maintenance Technician</option>
                <option value="inspector">Certified Inspector</option>
                <option value="admin">Administrator</option>
              </select>
              <input
                type="text"
                required
                aria-label="New account badge number"
                placeholder="Badge / License ID"
                value={newBadge}
                onChange={(e) => setNewBadge(e.target.value)}
                className="border border-[#223047] bg-[#080d16] px-2.5 py-1.5 font-mono text-xs text-slate-100"
              />
              <input
                type="password"
                required
                minLength={15}
                maxLength={1024}
                autoComplete="new-password"
                aria-label="New account password"
                placeholder="Initial Password (min 8 chars)"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="border border-[#223047] bg-[#080d16] px-2.5 py-1.5 font-mono text-xs text-slate-100 sm:col-span-2"
              />
              <button
                type="submit"
                className="flex items-center justify-center gap-1.5 border border-sky-500 bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-500 sm:col-span-2"
              >
                <UserPlus className="h-3.5 w-3.5" />
                Create Local User Account
              </button>
            </form>

            <div className="divide-y divide-[#1b293f] border border-[#223047]">
              {users.map((u) => (
                <div key={u.id} className="flex items-center justify-between px-3 py-2.5 text-xs">
                  <div>
                    <div className="font-medium text-slate-100">
                      {u.fullName}{' '}
                      <span className="font-mono text-[11px] text-sky-400">({u.username})</span>
                    </div>
                    <div className="font-mono text-[11px] text-slate-400">
                      {u.role.toUpperCase()} · {u.badgeNumber}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => toggleUserActive(u)}
                    disabled={u.id === authUser?.id}
                    className={`border px-2.5 py-1 font-mono text-[11px] ${
                      u.active
                        ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-300'
                        : 'border-rose-500/50 bg-rose-500/10 text-rose-300'
                    } disabled:opacity-40`}
                  >
                    {u.active ? 'ACTIVE' : 'DISABLED'}
                  </button>
                </div>
              ))}
            </div>
          </section>

          <section className="border border-[#223047] bg-[#0f1724] p-4 xl:col-span-6">
            <h2 className="mb-3 border-b border-[#223047] pb-2 text-xs font-semibold text-slate-100">
              Local Workstation Audit Log (Latest {auditLogs.length})
            </h2>
            <div className="max-h-96 divide-y divide-[#1b293f] overflow-y-auto border border-[#223047] bg-[#0b1220]">
              {auditLogs.map((log) => (
                <div key={log.id} className="px-3 py-2 text-[11px]">
                  <div className="flex items-center justify-between font-mono">
                    <span className="font-semibold text-sky-300">{log.action}</span>
                    <span className="text-slate-500">{log.createdAt.slice(0, 19).replace('T', ' ')}</span>
                  </div>
                  <div className="mt-0.5 text-slate-300">{log.details}</div>
                  <div className="font-mono text-[10px] text-slate-500">
                    Actor: {log.actor} · Entity: {log.entityType}/{log.entityId}
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

function ComponentCorrectionPanel({engines,components,token,onSaved}:{engines:EngineRecord[];components:ComponentRecord[];token:string;onSaved:()=>void}) {
  const [selected,setSelected] = useState<number|null>(null);
  const [search,setSearch] = useState('');
  const component = components.find(c=>c.id===selected);
  return <section className="space-y-3 border border-[#223047] bg-[#0f1724] p-4 text-xs text-slate-200">
    <h2 className="text-sm font-semibold">Administrator · Component corrections</h2>
    <p className="text-slate-400">Internal IDs and parent engines remain unchanged. Use corrections only for registry errors, not physical replacements.</p>
    <input aria-label="Search components" placeholder="Search code, name or part number" className="w-full border border-[#223047] bg-[#0b1220] p-2" value={search} onChange={e=>setSearch(e.target.value)}/>
    <select aria-label="Select component" className="w-full border border-[#223047] bg-[#0b1220] p-2" value={selected??''} onChange={e=>setSelected(e.target.value?Number(e.target.value):null)}>
      <option value="">Select component to edit</option>
      {components.filter(c=>[c.componentCode,c.name,c.partNumber,c.engineSerial??''].join(' ').toLowerCase().includes(search.toLowerCase())||c.id===selected).map(c=><option key={c.id} value={c.id}>{c.componentCode} · {c.name} · {c.engineSerial}</option>)}
    </select>
    {component && <LifecycleControl key={component.id+':'+component.lifecycleStatus} component={component} token={token} onSaved={onSaved}/>}
    {component && <ReferenceControl key={component.id+':'+component.referenceImageUrl} component={component} token={token} onSaved={onSaved}/>}
    {component && <TransferControl key={component.id+':'+component.engineId+':'+component.lifecycleStatus} component={component} engines={engines} token={token} onSaved={onSaved}/>}
    {component && <BladeRegistryControl key={component.id+':'+component.lifecycleStatus} component={component} token={token}/>}
    {component && <BladeCountControl key={component.id+':'+component.bladeCount+':'+component.lifecycleStatus} component={component} token={token} onSaved={onSaved}/>}
    {component && <ComponentCorrectionForm key={component.id+':'+component.componentCode+':'+component.partNumber+':'+component.name+':'+component.materialSpec+':'+component.inspectionIntervalHrs} component={component} token={token} onSaved={onSaved}/>}
  </section>;
}
function ComponentCorrectionForm({component,token,onSaved}:{component:ComponentRecord;token:string;onSaved:()=>void}) {
  const [form,setForm] = useState({componentCode:component.componentCode,name:component.name,partNumber:component.partNumber,materialSpec:component.materialSpec,inspectionIntervalHrs:String(component.inspectionIntervalHrs),reason:''});
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  return <form className="grid gap-2" onSubmit={async e=>{
    e.preventDefault();setBusy(true);setMessage('');
    try{await apiRequest('/api/components/'+component.id,{method:'PATCH',token,body:{...form,inspectionIntervalHrs:Number(form.inspectionIntervalHrs)}});setMessage('Correction saved.');setForm(f=>({...f,reason:''}));onSaved();}
    catch(err){setMessage(err instanceof Error?err.message:'Correction failed.');}
    finally{setBusy(false);}
  }}>
    <p>Permanent database ID: {component.id}</p>
    {(['componentCode','name','partNumber','materialSpec','inspectionIntervalHrs','reason'] as const).map(key=><label key={key}>{({componentCode:'Component code',name:'Component name',partNumber:'Part number',materialSpec:'Material specification',inspectionIntervalHrs:'Inspection interval (hours)',reason:'Reason for correction'})[key]}
      <input className="block w-full border border-[#223047] bg-[#0b1220] p-2" required type={key==='inspectionIntervalHrs'?'number':'text'} min={key==='inspectionIntervalHrs'?1:undefined} step={key==='inspectionIntervalHrs'?1:undefined} minLength={key==='reason'?5:undefined} maxLength={key==='reason'?2000:250} value={form[key]} onChange={e=>setForm(f=>({...f,[key]:e.target.value}))}/>
    </label>)}
    <button disabled={busy} className="border border-sky-500 p-2 text-sky-300">Save audited correction</button>
    {message && <p role="status">{message}</p>}
  </form>;
}

function EngineCorrectionPanel({engines,token,onSaved}:{engines:EngineRecord[];token:string;onSaved:()=>void}) {
  const [id,setId]=useState('');
  const engine=engines.find(e=>String(e.id)===id);
  return <section className="space-y-3 border border-[#223047] bg-[#0f1724] p-4 text-xs text-slate-200">
    <h2 className="text-sm font-semibold">Administrator · Engine corrections</h2>
    <select aria-label="Select engine" className="w-full border border-[#223047] bg-[#0b1220] p-2" value={id} onChange={e=>setId(e.target.value)}>
      <option value="">Select engine to edit</option>
      {engines.map(e=><option key={e.id} value={e.id}>{e.serialNumber} · {e.modelCode}</option>)}
    </select>
    {engine && <EngineCorrectionForm key={JSON.stringify([engine.id,engine.serialNumber,engine.modelCode,engine.engineFamily,engine.bayLocation])} engine={engine} token={token} onSaved={onSaved}/>}
  </section>;
}
function EngineCorrectionForm({engine,token,onSaved}:{engine:EngineRecord;token:string;onSaved:()=>void}) {
  const [form,setForm]=useState({serialNumber:engine.serialNumber,modelCode:engine.modelCode,engineFamily:engine.engineFamily,bayLocation:engine.bayLocation,reason:''});
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  return <form className="grid gap-2" onSubmit={async e=>{
    e.preventDefault();setBusy(true);setMessage('');
    try {await apiRequest('/api/engines/'+engine.id,{method:'PATCH',token,body:form});setMessage('Correction saved.');setForm(f=>({...f,reason:''}));onSaved();}
    catch(err){setMessage(err instanceof Error?err.message:'Correction failed.');}
    finally{setBusy(false);}
  }}>
    <p>Permanent engine ID: {engine.id}</p>
    {(['serialNumber','modelCode','engineFamily','bayLocation','reason'] as const).map(k=><label key={k}>{({serialNumber:'Engine serial number',modelCode:'Model code',engineFamily:'Engine family',bayLocation:'Bay location',reason:'Correction reason'})[k]}
      <input className="block w-full border border-[#223047] bg-[#0b1220] p-2" required minLength={k==='reason'?5:k==='serialNumber'?3:1} maxLength={k==='reason'?2000:250} value={form[k]} onChange={e=>setForm(f=>({...f,[k]:e.target.value}))}/>
    </label>)}
    <button disabled={busy} className="border border-sky-500 p-2 text-sky-300">Save engine correction</button>
    {message && <p role="status">{message}</p>}
  </form>;
}

function LifecycleControl({component,token,onSaved}:{component:ComponentRecord;token:string;onSaved:()=>void}) {
  const [reason,setReason]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const retired=component.lifecycleStatus==='retired';
  return <form className="space-y-2 border border-[#223047] p-3" onSubmit={async e=>{
    e.preventDefault();setBusy(true);setError('');
    try {await apiRequest('/api/components/'+component.id+'/lifecycle',{method:'PATCH',token,body:{status:retired?'active':'retired',reason}});setReason('');onSaved();}
    catch(err){setError(err instanceof Error?err.message:'Lifecycle update failed.');}
    finally{setBusy(false);}
  }}>
    <p>Lifecycle: {retired?'Retired':'Active'}</p>
    <p>Retirement blocks new inspections and maintenance orders. Reactivation is not serviceability approval.</p>
    <label>Reason<input required minLength={5} maxLength={2000} className="block w-full border border-[#223047] bg-[#0b1220] p-2" value={reason} onChange={e=>setReason(e.target.value)}/></label>
    <button disabled={busy||reason.trim().length<5} className="border border-amber-500 p-2 text-amber-300">{retired?'Reactivate component':'Retire component'}</button>
    {error && <p role="alert">{error}</p>}
  </form>;
}

function ReferenceControl({component,token,onSaved}:{component:ComponentRecord;token:string;onSaved:()=>void}) {
  const [file,setFile]=useState<File|null>(null);
  const [preview,setPreview]=useState('');
  const [reason,setReason]=useState('');
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  useEffect(()=>{
    if(!file){setPreview('');return;}
    const url=URL.createObjectURL(file);setPreview(url);
    return ()=>URL.revokeObjectURL(url);
  },[file]);
  return <form className="space-y-2 border border-[#223047] p-3" onSubmit={async e=>{
    e.preventDefault();if(!file)return;setBusy(true);setMessage('');
    try {
      const dataUrl=await new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>reject(new Error('Image read failed.'));reader.readAsDataURL(file);});
      const upload=await apiRequest<{url:string}>('/api/uploads',{method:'POST',token,body:{dataUrl}});
      await apiRequest('/api/components/'+component.id+'/reference',{method:'PATCH',token,body:{referenceImageUrl:upload.url,reason}});
      setMessage('Reference saved.');setFile(null);setReason('');onSaved();
    } catch(err){setMessage(err instanceof Error?err.message:'Reference update failed.');}
    finally{setBusy(false);}
  }}>
    <h3 className="font-semibold">Local reference image</h3>
    <div className="grid grid-cols-2 gap-2">
      <div>Current reference<img className="h-32 w-full object-contain" src={component.referenceImageUrl} alt="Current reference"/></div>
      {preview && <div>Proposed reference<img className="h-32 w-full object-contain" src={preview} alt="Proposed reference"/></div>}
    </div>
    <input aria-label="New reference image" type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={e=>{const f=e.target.files?.[0];if(f&&['image/jpeg','image/png','image/webp'].includes(f.type)&&f.size<=10*1024*1024&&f.size>=16){setFile(f);setMessage('');}else{setFile(null);setMessage('Select JPEG, PNG or WebP up to 10 MB.');}}}/>
    <label>Replacement reason<input required minLength={5} maxLength={2000} disabled={busy} className="block w-full border border-[#223047] bg-[#0b1220] p-2" value={reason} onChange={e=>setReason(e.target.value)}/></label>
    <button disabled={busy||!file||reason.trim().length<5} className="border border-sky-500 p-2 text-sky-300">Save new reference</button>
    {message && <p role="status">{message}</p>}
  </form>;
}

function BladeCountControl({component,token,onSaved}:{component:ComponentRecord;token:string;onSaved:()=>void}) {
  const [count,setCount]=useState(String(component.bladeCount));
  const [reason,setReason]=useState('');
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const locked=component.lifecycleStatus==='retired'||(component.inspectedCount??0)>0;
  return <form className="space-y-2 border border-[#223047] p-3" onSubmit={async e=>{
    e.preventDefault();if(locked||busy)return;setBusy(true);setMessage('');
    try{await apiRequest('/api/components/'+component.id+'/blade-count',{method:'PATCH',token,body:{bladeCount:Number(count),reason}});setMessage('Blade count corrected.');setReason('');onSaved();}
    catch(err){setMessage(err instanceof Error?err.message:'Blade count correction failed.');}
    finally{setBusy(false);}
  }}>
    <h3 className="font-semibold">Blade count correction</h3>
    <p>Current registered count: {component.bladeCount}. Only active components without inspection or maintenance history can be corrected.</p>
    <label>Corrected count<input className="block w-full border border-[#223047] bg-[#0b1220] p-2" type="number" required min={1} max={240} step={1} disabled={locked||busy} value={count} onChange={e=>setCount(e.target.value)}/></label>
    <label>Correction reason<input className="block w-full border border-[#223047] bg-[#0b1220] p-2" required minLength={5} maxLength={2000} disabled={locked||busy} value={reason} onChange={e=>setReason(e.target.value)}/></label>
    <button disabled={locked||busy||!Number.isInteger(Number(count))||Number(count)<1||Number(count)>240||Number(count)===component.bladeCount||reason.trim().length<5} className="border border-sky-500 p-2 text-sky-300">Save blade count correction</button>
    {locked && <p>Correction locked due to retirement or recorded inspections.</p>}
    {message && <p role="status">{message}</p>}
  </form>;
}

interface TransferRecord {
  id:number;
  source_engine_id:number;
  destination_engine_id:number;
  source_engine_serial:string;
  destination_engine_serial:string;
  reason:string;
  transferred_by:string;
  transferred_at:string;
}
function TransferControl({component,engines,token,onSaved}:{component:ComponentRecord;engines:EngineRecord[];token:string;onSaved:()=>void}) {
  const [destination,setDestination]=useState('');
  const [reason,setReason]=useState('');
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const [history,setHistory]=useState<TransferRecord[]>([]);
  const [loading,setLoading]=useState(true);
  const [historyError,setHistoryError]=useState('');
  const locked=component.lifecycleStatus==='retired'||(component.inspectedCount??0)>0;
  useEffect(()=>{
    let current=true;
    setLoading(true);setHistoryError('');
    apiRequest<TransferRecord[]>('/api/components/'+component.id+'/transfers',{token}).then(rows=>{if(current)setHistory(rows);}).catch(err=>{if(current)setHistoryError(err instanceof Error?err.message:'History unavailable.');}).finally(()=>{if(current)setLoading(false);});
    return ()=>{current=false;};
  },[component.id,component.engineId,token]);
  return <section className="space-y-3 border border-[#223047] p-3">
    <h3 className="font-semibold">Component transfer and installation history</h3>
    <p>Current engine: {component.engineSerial??component.engineId}. Transfers are limited to active components without inspection or maintenance history.</p>
    <form className="space-y-2" onSubmit={async e=>{
      e.preventDefault();if(locked||busy||!destination)return;setBusy(true);setMessage('');
      try{await apiRequest('/api/components/'+component.id+'/transfers',{method:'POST',token,body:{destinationEngineId:Number(destination),reason}});setMessage('Transfer saved.');setDestination('');setReason('');onSaved();}
      catch(err){setMessage(err instanceof Error?err.message:'Transfer failed.');}
      finally{setBusy(false);}
    }}>
      <label>Destination engine<select required disabled={locked||busy} className="block w-full border border-[#223047] bg-[#0b1220] p-2" value={destination} onChange={e=>setDestination(e.target.value)}>
        <option value="">Select destination</option>
        {engines.filter(e=>e.id!==component.engineId).map(e=><option key={e.id} value={e.id}>{e.serialNumber} · {e.modelCode}</option>)}
      </select></label>
      <label>Transfer reason<input required minLength={5} maxLength={2000} disabled={locked||busy} className="block w-full border border-[#223047] bg-[#0b1220] p-2" value={reason} onChange={e=>setReason(e.target.value)}/></label>
      <button disabled={locked||busy||!destination||reason.trim().length<5} className="border border-sky-500 p-2 text-sky-300">Transfer component</button>
      {message && <p role="status">{message}</p>}
    </form>
    <h4 className="font-semibold">Recorded transfers</h4>
    {loading?<p>Loading history...</p>:historyError?<p role="alert">{historyError}</p>:history.length===0?<p>No recorded transfers.</p>:history.map(t=><div key={t.id} className="border-t border-[#223047] pt-2">
      <p>{t.source_engine_serial} → {t.destination_engine_serial}</p>
      <p>{t.transferred_at} · {t.transferred_by}</p><p>{t.reason}</p>
    </div>)}
  </section>;
}

interface BladeRegistryRow {
  id:number; blade_index:number; serial_number:string; installed_at:string; installed_by:string;
  installation_reason:string; removed_at:string|null; removed_by:string|null; removal_reason:string|null;
}
function BladeRegistryControl({component,token}:{component:ComponentRecord;token:string}) {
  const [rows,setRows]=useState<BladeRegistryRow[]>([]);
  const [slot,setSlot]=useState('1');
  const [serial,setSerial]=useState('');
  const [reason,setReason]=useState('');
  const [operation,setOperation]=useState('register');
  const [busy,setBusy]=useState(false);
  const [loading,setLoading]=useState(true);
  const [message,setMessage]=useState('');
  const [revision,setRevision]=useState(0);
  const active=rows.find(b=>b.blade_index===Number(slot)&&!b.removed_at);
  const retired=component.lifecycleStatus==='retired';
  useEffect(()=>{
    let current=true;setLoading(true);
    apiRequest<BladeRegistryRow[]>('/api/components/'+component.id+'/blades',{token}).then(data=>{if(current)setRows(data);}).catch(err=>{if(current)setMessage(err instanceof Error?err.message:'Blade registry unavailable.');}).finally(()=>{if(current)setLoading(false);});
    return ()=>{current=false;};
  },[component.id,token,revision]);
  const valid=Number.isInteger(Number(slot))&&Number(slot)>=1&&Number(slot)<=component.bladeCount&&serial.trim().length>=3&&reason.trim().length>=5&&(operation==='register'?!active:!!active);
  return <section className="space-y-3 border border-[#223047] p-3">
    <h3 className="font-semibold">Individual blade registry</h3>
    <p>Registered identities are separate from assembly positions. Historical slots require identity reconciliation before changes.</p>
    <form className="space-y-2" onSubmit={async e=>{
      e.preventDefault();if(!valid||busy||retired||loading)return;setBusy(true);setMessage('');
      try {
        const body={serialNumber:serial,reason,bladeIndex:Number(slot)};
        if(operation==='register')await apiRequest('/api/components/'+component.id+'/blades',{method:'POST',token,body});
        else if(active)await apiRequest('/api/blades/'+active.id+(operation==='correct'?'/serial':'/replacement'),{method:operation==='correct'?'PATCH':'POST',token,body});
        setSerial('');setReason('');setMessage('Blade registry updated.');setRevision(v=>v+1);
      }catch(err){setMessage(err instanceof Error?err.message:'Blade registry update failed.');}
      finally{setBusy(false);}
    }}>
      <label>Blade position<input className="block w-full border border-[#223047] bg-[#0b1220] p-2" type="number" min={1} max={component.bladeCount} step={1} required value={slot} onChange={e=>setSlot(e.target.value)} disabled={busy}/></label>
      <p>Current identity: {active?active.serial_number+' (ID '+active.id+')':'Unregistered'}</p>
      <label>Operation<select className="block w-full border border-[#223047] bg-[#0b1220] p-2" value={operation} onChange={e=>setOperation(e.target.value)} disabled={busy}>
        <option value="register">Register blade</option><option value="correct">Correct serial</option><option value="replace">Replace blade</option>
      </select></label>
      <label>New serial number<input required minLength={3} maxLength={250} className="block w-full border border-[#223047] bg-[#0b1220] p-2" value={serial} onChange={e=>setSerial(e.target.value)} disabled={busy}/></label>
      <label>Reason<input required minLength={5} maxLength={2000} className="block w-full border border-[#223047] bg-[#0b1220] p-2" value={reason} onChange={e=>setReason(e.target.value)} disabled={busy}/></label>
      <button disabled={!valid||busy||retired||loading} className="border border-sky-500 p-2 text-sky-300">Save blade registry operation</button>
      {message&&<p role="status">{message}</p>}
    </form>
    <h4 className="font-semibold">Blade installation history</h4>
    {loading?<p>Loading registry...</p>:rows.length===0?<p>No registered blade identities.</p>:rows.map(b=><div key={b.id} className="border-t border-[#223047] pt-2">
      <p>Position {b.blade_index} · {b.serial_number} · ID {b.id} · {b.removed_at?'Removed':'Installed'}</p>
      <p>{b.installed_at} · {b.installed_by} · {b.installation_reason}</p>
      {b.removed_at&&<p>Removed: {b.removed_at} · {b.removed_by} · {b.removal_reason}</p>}
    </div>)}
  </section>;
}

function AuditIntegrityPanel({token}:{token:string}){
  const [result,setResult]=useState<{valid:boolean;checked:number;legacy:number;failedId:number|null}|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  async function verify(){
    setBusy(true);setError('');setResult(null);
    try{setResult(await apiRequest<{valid:boolean;checked:number;legacy:number;failedId:number|null}>('/api/audit-logs/integrity',{token}));}
    catch(e){setError(e instanceof Error?e.message:'Verification failed.');}
    finally{setBusy(false);}
  }
  return <section className="border border-[#223047] bg-[#0b1220] p-4 space-y-3">
    <h2 className="font-semibold">Audit integrity verification</h2>
    <p className="text-xs text-slate-400">Checks the local SHA-256 chain. Legacy records are not verified; a valid chain does not prove completeness or prevent privileged rewriting.</p>
    <button type="button" disabled={busy} onClick={verify} className="border border-sky-500 px-3 py-2 text-sm">{busy?'Verifying...':'Verify Audit Integrity'}</button>
    {error&&<p role="alert" className="text-red-400">{error}</p>}
    {result&&<div role="status" className="space-y-1">
      <p className={result.valid&&result.checked>0?'text-emerald-400':'text-amber-400'}>{!result.valid?'Integrity mismatch detected':result.checked===0?'No chained records to verify':'Checked chain is consistent'}</p>
      <p>Verified records: {result.checked}</p><p>Unverified legacy records: {result.legacy}</p>
      {result.failedId!==null&&<p>First inconsistent audit ID: {result.failedId}</p>}
    </div>}
  </section>;
}

type StorageCheck = {
  checkedAt:string;databaseOk:boolean;foreignKeyViolations:number;
  audit:{valid:boolean;checked:number;legacy:number;failedId:number|null};
  verifiedArchives:number;unverifiedLegacyReferences:number;uploadCount:number;unreferencedUploads:number;
  issues:{record:string;issue:string}[];issueCount:number;
};
function StorageIntegrityPanel({token}:{token:string}){
  const [result,setResult]=useState<StorageCheck|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  async function inspect(){
    setBusy(true);setError('');setResult(null);
    try{setResult(await apiRequest<StorageCheck>('/api/admin/storage-integrity',{token}));}
    catch(e){setError(e instanceof Error?e.message:'Storage check failed.');}
    finally{setBusy(false);}
  }
  return <section className="border border-[#223047] bg-[#0b1220] p-4 space-y-3">
    <h2 className="font-semibold">Storage integrity &amp; recovery</h2>
    <p className="text-xs text-slate-400">On-demand check of SQLite, audit chain, archived image hashes and upload inventory. No files are deleted or modified; legacy references have no recorded digest. Results are a point-in-time check, not a certification.</p>
    <button type="button" disabled={busy} onClick={inspect} className="border border-sky-500 px-3 py-2 text-sm disabled:opacity-50">{busy?'Checking storage...':'Check Storage Integrity'}</button>
    {error&&<p role="alert" className="text-red-400">{error}</p>}
    {result&&<div role="status" className="space-y-2 text-xs">
      <p className={result.databaseOk&&!result.foreignKeyViolations&&result.audit.valid&&!result.issueCount?'text-emerald-400':'text-amber-400'}>{result.databaseOk&&!result.foreignKeyViolations&&result.audit.valid&&!result.issueCount?'No inconsistencies detected by this check':'Storage inconsistency detected; investigate before relying on evidence'}</p>
      <p>Checked: {result.checkedAt} · SQLite: {result.databaseOk?'consistent':'error'} · Foreign key violations: {result.foreignKeyViolations}</p>
      <p>Audit chain: {result.audit.valid?'consistent':'mismatch'} · Verified: {result.audit.checked} · Legacy: {result.audit.legacy}</p>
      <p>Verified archived references: {result.verifiedArchives} · Unverified legacy/catalog references: {result.unverifiedLegacyReferences}</p>
      <p>Uploads: {result.uploadCount} · Unreferenced: {result.unreferencedUploads} (not safe to delete automatically)</p>
      <p>Evidence issues: {result.issueCount}{result.issueCount>result.issues.length?' (first 200 shown)':''}</p>
      {result.issues.length>0&&<div className="max-h-48 overflow-auto space-y-1">{result.issues.map((v,i)=><p key={i} className="text-amber-300">{v.record}: {v.issue}</p>)}</div>}
    </div>}
    <div className="border-t border-[#223047] pt-3 text-xs text-slate-400 space-y-1">
      <p className="text-slate-200">Offline backup and recovery</p>
      <p>Stop the workstation before backup. Run these commands from its installation directory:</p>
      <code className="block break-all">npm run data:maintenance -- backup ../aeroqa-backup</code>
      <code className="block break-all">npm run data:maintenance -- verify-backup ../aeroqa-backup</code>
      <p>Restore to a new data directory using the recovery guide in README.md. Never overwrite active inspection records.</p>
    </div>
  </section>;
}
