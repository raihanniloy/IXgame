import { useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { useDownloadPlan, useStartDownload, type Release } from "../lib/api";
import { formatBytes } from "../lib/format";

export default function DownloadDialog({
  release,
  title,
  onClose,
  onStarted,
}: {
  release: Release;
  title: string;
  onClose: () => void;
  onStarted: () => void;
}) {
  const [destDir, setDestDir] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const plan = useDownloadPlan(release.id, destDir, true);
  const start = useStartDownload();

  const change = async () => {
    try {
      const dir = await open({ directory: true, multiple: false });
      if (typeof dir === "string") setDestDir(dir);
    } catch (e) {
      setError(String(e));
    }
  };

  const free = plan.data?.free_bytes ?? null;
  const needed = plan.data?.needed_bytes ?? 0;
  const noSpace = free !== null && free < needed;

  const submit = () => {
    setError(null);
    start.mutate(
      { releaseId: release.id, destDir },
      { onSuccess: onStarted, onError: (e) => setError(String(e)) },
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-6"
      role="dialog"
      aria-modal="true"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-lg border border-line bg-panel p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="text-lg font-semibold text-zinc-100">Download</h2>
        <p className="mt-1 text-sm text-zinc-300">{title}</p>
        <p className="break-all text-xs text-zinc-500">{release.folder_name}</p>
        <p className="mt-1 text-xs text-zinc-400">
          Total size: {formatBytes(release.total_size)} · {release.file_count}{" "}
          {release.file_count === 1 ? "file" : "files"}
        </p>

        <div className="mt-5">
          <div className="text-xs font-medium text-zinc-400">Destination</div>
          <div className="mt-1 flex items-center gap-2">
            <div className="min-w-0 flex-1 break-all rounded-md border border-line bg-app px-3 py-2 text-xs text-zinc-300">
              {plan.data?.dest_dir ?? destDir ?? "…"}
            </div>
            <button
              onClick={change}
              className="shrink-0 rounded-md border border-line bg-white/5 px-3 py-2 text-sm text-zinc-200 hover:bg-white/10"
            >
              Change…
            </button>
          </div>
        </div>

        {plan.data && (
          <p className={`mt-3 text-xs ${noSpace ? "text-red-400" : "text-zinc-400"}`}>
            {free === null
              ? `Needs ${formatBytes(needed)} (free space unknown)`
              : `Needs ${formatBytes(needed)} · ${formatBytes(free)} free`}
            {noSpace && " — not enough disk space"}
          </p>
        )}
        {plan.error && <p className="mt-3 text-xs text-red-400">{String(plan.error)}</p>}

        <p className="mt-4 text-xs text-zinc-500">
          Files are only downloaded. Extract and install them yourself.
        </p>
        {error && <p className="mt-3 break-words text-xs text-red-400">{error}</p>}

        <div className="mt-6 flex justify-end gap-3">
          <button
            onClick={onClose}
            className="rounded-md border border-line bg-white/5 px-4 py-2 text-sm text-zinc-200 hover:bg-white/10"
          >
            Cancel
          </button>
          <button
            onClick={submit}
            disabled={!plan.data || noSpace || start.isPending}
            className="rounded-md bg-accent px-5 py-2 text-sm font-semibold text-white hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50"
          >
            {start.isPending ? "Starting…" : "Start download"}
          </button>
        </div>
      </div>
    </div>
  );
}
