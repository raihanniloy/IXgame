import { Component, type ErrorInfo, type ReactNode } from "react";
import { Button } from "./ui";

export default class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(error, info);
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 p-8 text-center">
        <h1 className="title-grad text-3xl">Something went wrong</h1>
        <p className="max-w-md text-sm text-muted">
          The app hit an unexpected error. Reloading usually fixes it.
        </p>
        <p className="max-w-md break-words font-mono text-xs text-faint">{this.state.error.message}</p>
        <Button variant="primary" size="lg" onClick={() => window.location.reload()}>
          Reload
        </Button>
      </div>
    );
  }
}
