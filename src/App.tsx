import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Archive,
  Box,
  Camera,
  ClipboardCheck,
  FileText,
  FlaskConical,
  LayoutDashboard,
  Lock,
  LogOut,
  Menu,
  Radar,
  ScanEye,
  Settings,
  ShieldCheck,
  X,
} from 'lucide-react';
import { apiRequest, subscribeUnauthorized } from './utils/api';
import { WorkspaceErrorBoundary } from './components/WorkspaceErrorBoundary';
import { AuthModal } from './components/AuthModal';
import { OverviewWorkspace } from './workspaces/OverviewWorkspace';
import { EngineExplorerWorkspace } from './workspaces/EngineExplorerWorkspace';
import { InspectionStudioWorkspace } from './workspaces/InspectionStudioWorkspace';
import { TestWorkspace } from './workspaces/TestWorkspace';
import { DifferenceExplorerWorkspace } from './workspaces/DifferenceExplorerWorkspace';
import { CoverageMapWorkspace } from './workspaces/CoverageMapWorkspace';
import { EvidenceExplorerWorkspace } from './workspaces/EvidenceExplorerWorkspace';
import { InspectorReviewWorkspace } from './workspaces/InspectorReviewWorkspace';
import { ReportsWorkspace } from './workspaces/ReportsWorkspace';
import { AdministrationWorkspace } from './workspaces/AdministrationWorkspace';
import type {
  AuthUser,
  ComponentRecord,
  DashboardPayload,
  EngineRecord,
  InspectionRecord,
  ReportLogRecord,
  WorkspaceId,
  HealthMonitorState,
  WorkstationHealth,
} from './types';

interface NavItem {
  id: WorkspaceId;
  label: string;
  icon: typeof LayoutDashboard;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'engine-explorer', label: 'Engine Explorer', icon: Box },
  { id: 'inspection-studio', label: 'Inspection Studio', icon: Camera },
  { id: 'test-workspace', label: 'Test Workspace', icon: FlaskConical },
  { id: 'difference-explorer', label: 'Difference Explorer', icon: ScanEye },
  { id: 'coverage-map', label: 'Coverage Map', icon: Radar },
  { id: 'evidence-explorer', label: 'Evidence Explorer', icon: Archive },
  { id: 'inspector-review', label: 'Inspector Review', icon: ClipboardCheck },
  { id: 'reports', label: 'Reports', icon: FileText },
  { id: 'administration', label: 'Administration', icon: Settings },
];

export default function App() {
  const [activeWorkspace, setActiveWorkspace] = useState<WorkspaceId>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Core SQLite Data
  const [dashboard, setDashboard] = useState<DashboardPayload | null>(null);
  const [engines, setEngines] = useState<EngineRecord[]>([]);
  const [components, setComponents] = useState<ComponentRecord[]>([]);
  const [inspections, setInspections] = useState<InspectionRecord[]>([]);
  const [reports, setReports] = useState<ReportLogRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [dataError, setDataError] = useState<string | null>(null);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);

  // Cross-workspace navigation context
  const [explorerComponentId, setExplorerComponentId] = useState<number | null>(null);
  const [studioComponentId, setStudioComponentId] = useState<number | null>(null);
  const [studioBladeIndex, setStudioBladeIndex] = useState<number | null>(null);
  const [focusedInspectionId, setFocusedInspectionId] = useState<number | null>(null);

  // Independent, local-only heartbeat. A failed request never reports a cached
  // healthy result as current. HTTP 503 still carries individual check results.
  const [health, setHealth] = useState<HealthMonitorState>({
    status: 'checking', snapshot: null, checkedAt: null,
  });
  useEffect(() => {
    let stopped = false;
    let nextPoll: ReturnType<typeof setTimeout> | undefined;
    let controller: AbortController | undefined;
    const poll = async () => {
      controller = new AbortController();
      const timeout = setTimeout(() => controller?.abort(), 8000);
      try {
        const response = await fetch('/api/health', {
          signal: controller.signal, cache: 'no-store',
        });
        if (!response.ok && response.status !== 503) throw new Error('Health request failed');
        const snapshot = await response.json() as WorkstationHealth;
        if (snapshot.serverStatus !== 'online' ||
            typeof snapshot.databaseConnected !== 'boolean' ||
            typeof snapshot.evidenceStorageAccessible !== 'boolean' ||
            typeof snapshot.serverTimestamp !== 'string' ||
            !Number.isFinite(snapshot.port) || !Number.isFinite(snapshot.uptimeSeconds)) {
          throw new Error('Invalid health response');
        }
        if (!stopped) setHealth({ status: 'reachable', snapshot, checkedAt: new Date().toISOString() });
      } catch {
        if (!stopped) setHealth((previous) => ({
          status: 'unreachable', snapshot: previous.snapshot, checkedAt: new Date().toISOString(),
        }));
      } finally {
        clearTimeout(timeout);
        if (!stopped) nextPoll = setTimeout(poll, 15000);
      }
    };
    void poll();
    return () => {
      stopped = true;
      clearTimeout(nextPoll);
      controller?.abort();
    };
  }, []);

  // Hardware camera probe
  const [cameraStatus, setCameraStatus] = useState<'available' | 'unavailable' | 'checking'>('checking');

  // Local authentication state (token held strictly in React memory)
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [needsAdminSetup, setNeedsAdminSetup] = useState<boolean>(false);
  const [envAdminConfigured, setEnvAdminConfigured] = useState<boolean>(false);
  const [authModalOpen, setAuthModalOpen] = useState<boolean>(false);
  const [sessionExpiresAt, setSessionExpiresAt] = useState<string | null>(null);
  const activeToken = useRef<string | null>(null);

  const requestGeneration = useRef(0);
  const clearData = useCallback(() => {
    setDashboard(null); setEngines([]); setComponents([]); setInspections([]); setReports([]);
  }, []);
  const clearSession = useCallback((notice: string | null) => {
    activeToken.current = null;
    requestGeneration.current++;
    clearData();
    setAuthToken(null); setAuthUser(null); setSessionExpiresAt(null);
    setFocusedInspectionId(null); setExplorerComponentId(null);
    setStudioComponentId(null); setStudioBladeIndex(null);
    setActiveWorkspace('overview'); setMobileMenuOpen(false); setAuthModalOpen(false);
    setSessionNotice(notice); setDataError(null); setLoading(false);
  }, [clearData]);

  useEffect(() => subscribeUnauthorized(token => {
    if (activeToken.current === token) clearSession('Session expired or was revoked. Sign in again to access inspection records.');
  }), [clearSession]);

  // Enforce the server-issued expiry even if there are no user requests.
  useEffect(() => {
    if (!authToken || !sessionExpiresAt) return;
    const milliseconds = Date.parse(sessionExpiresAt) - Date.now();
    if (!Number.isFinite(milliseconds)) return;
    const timer = setTimeout(() => {
      if (activeToken.current === authToken) clearSession('Session expired. Sign in again.');
    }, Math.max(0, milliseconds));
    return () => clearTimeout(timer);
  }, [authToken, sessionExpiresAt, clearSession]);

  // Detect revoked sessions while the workstation is idle without reloading drafts.
  useEffect(() => {
    if (!authToken) return;
    let stopped = false;
    const poll = async () => {
      try {
        const status = await apiRequest<{authenticated:boolean;user:AuthUser|null}>('/api/auth/status', {token:authToken,timeoutMs:8000});
        if (stopped || activeToken.current !== authToken) return;
        if (!status.authenticated || !status.user) clearSession('Session revoked. Sign in again.');
        else setAuthUser(previous => previous?.role === status.user?.role && previous?.id === status.user?.id ? previous : status.user);
      } catch { /* independent health indicator surfaces workstation connection loss */ }
    };
    const timer = setInterval(() => { void poll(); }, 60000);
    return () => { stopped = true; clearInterval(timer); };
  }, [authToken, clearSession]);

  const loadWorkstationData = useCallback(async () => {
    if (authToken !== activeToken.current) return;
    const generation = ++requestGeneration.current;
    const current = () => generation === requestGeneration.current && activeToken.current === authToken;
    setLoading(true);
    setDataError(null);
    try {
      const status = await apiRequest<{authenticated:boolean;user:AuthUser|null;needsAdminSetup:boolean;envAdminConfigured:boolean}>('/api/auth/status',{token:authToken,timeoutMs:15000});
      if (!current()) return;
      setNeedsAdminSetup(status.needsAdminSetup); setEnvAdminConfigured(status.envAdminConfigured);
      if (!authToken) { clearData(); return; }
      if (!status.authenticated || !status.user) { clearSession('Session expired or was revoked. Sign in again.'); return; }
      setAuthUser(status.user);
      const [dash,eng,comp,ins,rpts] = await Promise.all([
        apiRequest<DashboardPayload>('/api/dashboard',{token:authToken}),
        apiRequest<EngineRecord[]>('/api/engines',{token:authToken}),
        apiRequest<ComponentRecord[]>('/api/components',{token:authToken}),
        apiRequest<InspectionRecord[]>('/api/inspections',{token:authToken}),
        apiRequest<ReportLogRecord[]>('/api/reports',{token:authToken})
      ]);
      if (!current()) return;
      setDashboard(dash); setEngines(eng); setComponents(comp); setInspections(ins); setReports(rpts);
    } catch (e) {
      if (current()) {
        clearData();
        setDataError(e instanceof Error ? e.message : 'Workstation data is unavailable.');
      }
    } finally {
      if (current()) setLoading(false);
    }
  }, [authToken, clearData, clearSession]);
  useEffect(() => { void loadWorkstationData(); return () => { requestGeneration.current++; }; }, [loadWorkstationData]);

  // Detect camera changes without requesting capture permission.
  useEffect(() => {
    const media = navigator.mediaDevices;
    if (!media?.enumerateDevices) {
      setCameraStatus('unavailable');
      return;
    }
    let generation = 0;
    let stopped = false;
    const probe = async () => {
      const current = ++generation;
      setCameraStatus('checking');
      try {
        const devices = await media.enumerateDevices();
        if (!stopped && current === generation) {
          setCameraStatus(devices.some((device) => device.kind === 'videoinput') ? 'available' : 'unavailable');
        }
      } catch {
        if (!stopped && current === generation) setCameraStatus('unavailable');
      }
    };
    void probe();
    media.addEventListener('devicechange', probe);
    return () => {
      stopped = true;
      media.removeEventListener('devicechange', probe);
    };
  }, []);

  const handleSignOut = async () => {
    const token = activeToken.current;
    setSigningOut(true);
    clearSession(null); // discard local protected state immediately
    try {
      if (token) await apiRequest('/api/auth/logout', { method: 'POST', token, timeoutMs: 8000 });
    } catch {
      setSessionNotice('Signed out locally, but the server could not confirm session revocation. Reconnect before signing in again.');
    } finally { setSigningOut(false); }
  };

  const navigateTo = (
    workspace: WorkspaceId,
    context?: { inspectionId?: number; componentId?: number; bladeIndex?: number }
  ) => {
    if (workspace === 'engine-explorer') {
      setExplorerComponentId(context?.componentId ?? null);
    } else if (context?.componentId !== undefined) {
      setStudioComponentId(context.componentId);
    }
    if (context?.bladeIndex !== undefined) {
      setStudioBladeIndex(context.bladeIndex);
    } else if (workspace === 'inspection-studio' && context?.componentId !== undefined) {
      setStudioBladeIndex(null);
    }
    if (context?.inspectionId !== undefined) {
      setFocusedInspectionId(context.inspectionId);
    } else if (workspace === 'inspector-review' || workspace === 'evidence-explorer' || workspace === 'reports') {
      setFocusedInspectionId(null);
    }
    setActiveWorkspace(workspace);
    setMobileMenuOpen(false);
  };

  const pendingCount = dashboard?.counts.pendingReviews ?? 0;
  const publicWorkspace = activeWorkspace === 'overview' || activeWorkspace === 'test-workspace';
  const workspaceReady = publicWorkspace || (!!authToken && !!authUser && !!dashboard && !dataError);

  return (
    <div className="flex min-h-screen flex-col bg-[#080d16] text-slate-100">
      {/* Persistent Top Status Bar */}
      <header className="sticky top-0 z-30 flex h-12 shrink-0 items-center justify-between gap-4 border-b border-[#223047] bg-[#0b1220] px-4">
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            aria-label="Toggle workspace navigation"
            aria-expanded={mobileMenuOpen}
            aria-controls="workspace-navigation"
            onClick={() => setMobileMenuOpen((v) => !v)}
            className="border border-[#223047] bg-[#151f30] p-1.5 text-slate-300 lg:hidden"
          >
            {mobileMenuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
          </button>
          <span className="truncate text-sm font-semibold tracking-tight text-slate-100 whitespace-nowrap">
            Aero-Engine QA & Maintenance Assistance System
          </span>
          <span className="hidden font-mono text-[11px] text-slate-400 md:inline whitespace-nowrap">
            · 4 BRD Offline Workstation
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-4 text-xs">
          <div className="hidden items-center gap-3 font-mono text-[11px] text-slate-300 xl:flex">
            <span className="text-sky-400">OFFLINE LOCAL MODE</span>
            <span className="text-slate-600">|</span>
            <span className={health.status === 'reachable' && health.snapshot?.databaseConnected ? 'text-emerald-400' : 'text-amber-400'}>
              SQLITE: {health.status === 'checking' ? 'CHECKING' : health.status === 'unreachable' ? 'UNKNOWN' : health.snapshot?.databaseConnected ? 'CONNECTED' : 'UNAVAILABLE'}
            </span>
          </div>

          {authUser ? (
            <div className="flex items-center gap-2">
              <span className="hidden font-mono text-[11px] text-slate-200 sm:inline whitespace-nowrap">
                {authUser.fullName} · {authUser.role.toUpperCase()}
              </span>
              <button
                type="button"
                onClick={handleSignOut}
                className="flex items-center gap-1.5 border border-[#223047] bg-[#151f30] px-2.5 py-1 text-xs text-slate-200 hover:border-sky-500/60 hover:text-white whitespace-nowrap"
              >
                <LogOut className="h-3.5 w-3.5" />
                Sign Out
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setAuthModalOpen(true)}
              disabled={signingOut}
              className="flex items-center gap-1.5 border border-sky-500 bg-sky-600 px-3 py-1 text-xs font-semibold text-white hover:bg-sky-500 whitespace-nowrap"
            >
              {needsAdminSetup ? <ShieldCheck className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
              {signingOut ? 'Signing out...' : needsAdminSetup ? 'Setup Admin' : 'Sign In'}
            </button>
          )}
        </div>
      </header>

      <div className="flex flex-1">
        {/* Persistent Left Sidebar Navigation */}
        <aside
          className={`${
            mobileMenuOpen ? 'fixed inset-y-12 left-0 z-30 block' : 'hidden'
          } w-60 shrink-0 border-r border-[#223047] bg-[#0b1220] lg:sticky lg:top-12 lg:block lg:h-[calc(100vh-3rem)] lg:overflow-y-auto`}
        >
          <nav id="workspace-navigation" aria-label="Main workspaces" className="flex h-full flex-col justify-between p-3">
            <div className="space-y-0.5">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = activeWorkspace === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => navigateTo(item.id)}
                    aria-current={active ? 'page' : undefined}
                    className={`flex w-full items-center justify-between px-3 py-2 text-left text-xs font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'border border-sky-500/50 bg-sky-500/15 text-sky-200'
                        : 'border border-transparent text-slate-300 hover:bg-[#151f30] hover:text-white'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 truncate">
                      <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-sky-400' : 'text-slate-400'}`} />
                      {item.label}
                    </span>
                    {item.id === 'inspector-review' && pendingCount > 0 && (
                      <span className="font-mono text-[11px] font-semibold text-amber-400">
                        {pendingCount}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="mt-4 border-t border-[#223047] pt-3 text-[11px] leading-relaxed text-slate-400">
              <div className="font-semibold text-slate-300">4 BRD Inspection Assistance</div>
              <p className="mt-1">
                Does not independently certify airworthiness or replace a certified inspector.
              </p>
            </div>
          </nav>
        </aside>

        {/* Main Engineering Workspace Stage */}
        <main className="bg-tech-grid min-w-0 flex-1 p-4 lg:p-6">
          {sessionNotice && <div role="status" className="mb-4 border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200">{sessionNotice}</div>}
          {dataError && <div role="alert" className="mb-4 flex flex-wrap items-center justify-between gap-3 border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200">
            <span>Workstation data could not be loaded: {dataError}</span>
            <button type="button" disabled={loading} onClick={() => void loadWorkstationData()} className="border border-rose-500/60 px-3 py-1.5">Retry loading</button>
          </div>}
          {health.status === 'unreachable' && !dataError && <div role="status" className="mb-4 border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200">Local server unreachable. Saved data shown may be outdated; reconnect before writing inspection evidence.</div>}
          {!workspaceReady && <section className="max-w-2xl border border-[#223047] bg-[#0f1724] p-5 space-y-3">
            <h1 className="text-base font-semibold">{!authUser ? 'Sign in to access this workspace' : 'Workstation records unavailable'}</h1>
            <p className="text-xs text-slate-300">{!authUser ? 'Inspection records and administrative actions require a local account.' : loading ? 'Loading authenticated workstation records...' : 'Refresh the workstation data before working with inspection records.'}</p>
            {!authUser ? <button type="button" disabled={signingOut} onClick={() => setAuthModalOpen(true)} className="border border-sky-500 bg-sky-600 px-4 py-2 text-xs">Sign in</button> : <button type="button" disabled={loading} onClick={() => void loadWorkstationData()} className="border border-sky-500 px-4 py-2 text-xs">Refresh</button>}
          </section>}
          {workspaceReady && <WorkspaceErrorBoundary key={activeWorkspace + ':' + (authUser?.id ?? 'public')} onReturn={() => navigateTo('overview')}>

          {activeWorkspace === 'overview' && (
            <OverviewWorkspace
              dashboard={dashboard}
              health={health}
              cameraStatus={cameraStatus}
              loading={loading}
              onRefresh={loadWorkstationData}
              onNavigate={navigateTo}
            />
          )}

          {activeWorkspace === 'engine-explorer' && (
            <EngineExplorerWorkspace
              key={explorerComponentId ?? 'default'}
              preselectedComponentId={explorerComponentId}
              onMaintenanceChanged={loadWorkstationData}
              authToken={authToken}
              canManageMaintenance={authUser?.role === 'admin' || authUser?.role === 'inspector'}
              inspections={inspections}
              engines={engines}
              components={components}
              onOpenInInspectionStudio={(_engId, compId) =>
                navigateTo('inspection-studio', { componentId: compId })
              }
            />
          )}

          {activeWorkspace === 'inspection-studio' && (
            <InspectionStudioWorkspace
              key={(studioComponentId ?? 'default') + ':' + (studioBladeIndex ?? 'default')}
              engines={engines}
              components={components}
              preselectedComponentId={studioComponentId}
              preselectedBladeIndex={studioBladeIndex}
              authToken={authToken}
              authUser={authUser}
              onRequestSignIn={() => setAuthModalOpen(true)}
              onInspectionSaved={(record) => {
                if (!authToken || activeToken.current !== authToken) return;
                setInspections(previous => [record, ...previous.filter(item => item.id !== record.id)]);
                void loadWorkstationData();
              }}
              onOpenInDifferenceExplorer={(inspectionId) =>
                navigateTo('difference-explorer', { inspectionId })
              }
            />
          )}

          {activeWorkspace === 'test-workspace' && <TestWorkspace />}

          {activeWorkspace === 'difference-explorer' && (
            <DifferenceExplorerWorkspace
              inspections={inspections}
              selectedInspectionId={focusedInspectionId}
              onSelectInspectionId={setFocusedInspectionId}
              onOpenInInspectorReview={(id) => navigateTo('inspector-review', { inspectionId: id })}
            />
          )}

          {activeWorkspace === 'coverage-map' && (
            <CoverageMapWorkspace
              components={components}
              inspections={inspections}
              onInspectBlade={(componentId, bladeIndex) =>
                navigateTo('inspection-studio', { componentId, bladeIndex })
              }
              onOpenInspectionDiff={(inspectionId) =>
                navigateTo('difference-explorer', { inspectionId })
              }
            />
          )}

          {activeWorkspace === 'evidence-explorer' && (
            <EvidenceExplorerWorkspace
              key={focusedInspectionId ?? 'default'}
              selectedInspectionId={focusedInspectionId}
              evidenceIssues={dashboard?.evidenceActivity.issues ?? []}
              inspections={inspections}
              onOpenDifference={(id) => navigateTo('difference-explorer', { inspectionId: id })}
              onOpenReview={(id) => navigateTo('inspector-review', { inspectionId: id })}
              onOpenReport={(id) => navigateTo('reports', { inspectionId: id })}
            />
          )}

          {activeWorkspace === 'inspector-review' && (
            <InspectorReviewWorkspace
              key={focusedInspectionId ?? 'default'}
              inspections={inspections}
              selectedInspectionId={focusedInspectionId}
              authToken={authToken}
              authUser={authUser}
              onRequestSignIn={() => setAuthModalOpen(true)}
              onReviewSubmitted={() => {
                loadWorkstationData();
              }}
              onOpenInDifferenceExplorer={(id) =>
                navigateTo('difference-explorer', { inspectionId: id })
              }
            />
          )}

          {activeWorkspace === 'reports' && (
            <ReportsWorkspace
              key={focusedInspectionId ?? 'default'}
              inspections={inspections}
              reports={reports}
              selectedInspectionId={focusedInspectionId}
              authToken={authToken}
              authUser={authUser}
              onRequestSignIn={() => setAuthModalOpen(true)}
              onReportGenerated={loadWorkstationData}
            />
          )}

          {activeWorkspace === 'administration' && (
            <AdministrationWorkspace
              engines={engines}
              components={components}
              authToken={authToken}
              authUser={authUser}
              needsAdminSetup={needsAdminSetup}
              onRequestSignIn={() => setAuthModalOpen(true)}
              onDataChanged={loadWorkstationData}
            />
          )}
          </WorkspaceErrorBoundary>}
        </main>
      </div>

      {/* Local Authentication & First-Run Admin Claim Modal */}
      <AuthModal
        open={authModalOpen}
        needsAdminSetup={needsAdminSetup}
        envAdminConfigured={envAdminConfigured}
        onClose={() => setAuthModalOpen(false)}
        onAuthenticated={(token, user, expiresAt) => {
          activeToken.current = token;
          requestGeneration.current++;
          clearData();
          setSessionNotice(null); setDataError(null);
          setSessionExpiresAt(expiresAt);
          setAuthToken(token);
          setAuthUser(user);
          setNeedsAdminSetup(false);
        }}
      />
    </div>
  );
}
