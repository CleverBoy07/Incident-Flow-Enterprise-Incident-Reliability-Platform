import { Component, ErrorInfo, ReactNode } from 'react';

type Props = { children: ReactNode };
type State = { error: Error | null };

/** Keeps a rendering bug in one page from blanking the whole application. */
export default class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('UI error', error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="page" role="alert">
        <div className="card card-pad">
          <h2 className="section-title">Something went wrong on this page</h2>
          <p className="metric-hint" style={{ marginBottom: 14 }}>
            The rest of IncidentFlow still works. Reload to try again; if it keeps happening, the error is in the browser console.
          </p>
          <button className="btn btn-primary btn-sm" onClick={() => window.location.reload()}>
            Reload
          </button>
        </div>
      </div>
    );
  }
}
