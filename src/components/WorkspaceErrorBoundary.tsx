import { Component, type ReactNode } from 'react';

interface Props { children: ReactNode; onReturn: () => void }
interface State { failed: boolean }

/** Keep the shell and sign-out/navigation available if one workspace fails to render. */
export class WorkspaceErrorBoundary extends Component<Props, State> {
  state: State = { failed: false };
  static getDerivedStateFromError(): State { return { failed: true }; }
  render() {
    if (!this.state.failed) return this.props.children;
    return <section role="alert" className="max-w-2xl border border-amber-500/40 bg-[#0f1724] p-5 space-y-3">
      <h1 className="text-base font-semibold text-slate-100">Workspace could not be displayed</h1>
      <p className="text-sm text-slate-300">A display error occurred. No automatic retry was performed. Check saved records before resubmitting any write; unsaved work may be lost when reopening the workspace.</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => this.setState({ failed: false })} className="border border-sky-500 px-4 py-2 text-xs text-sky-200">Reopen workspace</button>
        <button type="button" onClick={() => { this.setState({ failed: false }); this.props.onReturn(); }} className="border border-[#223047] px-4 py-2 text-xs">Return to overview</button>
      </div>
    </section>;
  }
}
