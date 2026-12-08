import { Component, type ErrorInfo, type ReactNode } from "react";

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
        <h1 className="text-xl font-semibold">Something went wrong</h1>
        <p className="max-w-md text-sm text-zinc-400">
          The app hit an unexpected error. Reloading usually fixes it.
        </p>
        <p className="max-w-md break-words text-xs text-zinc-600">{this.state.error.message}</p>
        <button
          onClick={() => window.location.reload()}
          className="rounded-md bg-accent px-5 py-2 text-sm font-medium text-white hover:bg-accent-hover"
        >
          Reload
        </button>
      </div>
    );
  }
}
