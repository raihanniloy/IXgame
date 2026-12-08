import { useState } from "react";
import { Link } from "react-router-dom";
import CoverImage from "../components/CoverImage";
import {
  openDownloadFolder,
  useCancelDownload,
  useDownloads,
  usePauseDownload,
  useRemoveDownload,
  useResumeDownload,
  type DownloadInfo,
  type DownloadStatus,
} from "../lib/api";
import { useDownloadStore } from "../lib/downloadStore";
import { cachedImage, formatBytes, formatDuration, formatSpeed } from "../lib/format";

const BADGE: Record<DownloadStatus, string> = {
  queued: "bg-zinc-500/20 text-zinc-300",
  active: "bg-accent/20 text-accent",
  paused: "bg-amber-500/20 text-amber-300",
  completed: "bg-green-500/20 text-green-300",
  failed: "bg-red-500/20 text-red-300",
  cancelled: "bg-white/10 text-zinc-400",
};

const BAR: Record<DownloadStatus, string> = {
  queued: "bg-zinc-500",
  active: "bg-accent",
  paused: "bg-amber-400",
  completed: "bg-green-500",
  failed: "bg-red-500",
  cancelled: "bg-zinc-600",
};

function Btn({
  children,
  onClick,
  danger = false,
}: {
  children: React.ReactNode;
  onClick: () => void;
  danger?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      className={`rounded-md border border-line px-3 py-1.5 text-xs hover:bg-white/10 ${
        danger ? "bg-white/5 text-red-300" : "bg-white/5 text-zinc-200"
      }`}
    >
      {children}
    </button>
  );
}

function CancelDialog({
  d,
  onClose,
  onConfirm,
}: {
  d: DownloadInfo;
  onClose: () => void;
  onConfirm: (deleteFiles: boolean) => void;
}) {
  const [del, setDel] = useState(false);
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-6"
      role="dialog"
      aria-modal="true"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-lg border border-line bg-panel p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="text-lg font-semibold text-zinc-100">Cancel download?</h2>
        <p className="mt-2 text-sm text-zinc-400">{d.title}</p>
        <label className="mt-4 flex cursor-pointer items-center gap-2 text-sm text-zinc-300">
          <input
            type="checkbox"
            checked={del}
            onChange={(e) => setDel(e.target.checked)}
            className="accent-[var(--color-accent)]"
          />
          Also delete downloaded files
        </label>
        <div className="mt-6 flex justify-end gap-3">
          <button
            onClick={onClose}
            className="rounded-md border border-line bg-white/5 px-4 py-2 text-sm text-zinc-200 hover:bg-white/10"
          >
            Keep downloading
          </button>
          <button
            onClick={() => onConfirm(del)}
            className="rounded-md bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-500"
          >
            Cancel download
          </button>
        </div>
      </div>
    </div>
  );
}

function Row({ d, onCancel }: { d: DownloadInfo; onCancel: (d: DownloadInfo) => void }) {
  const live = useDownloadStore((s) => s.progress[d.id]);
  const pause = usePauseDownload();
  const resume = useResumeDownload();
  const remove = useRemoveDownload();
  const [err, setErr] = useState<string | null>(null);

  const active = d.status === "active";
  const p = active && live ? live : null;
  const done = p?.bytes_done ?? d.bytes_done;
  const total = p?.bytes_total ?? d.bytes_total;
  const filesDone = p?.files_done ?? d.files_done;
  const fileCount = p?.file_count ?? d.file_count;
  const pct = total > 0 ? Math.min(100, (done / total) * 100) : d.status === "completed" ? 100 : 0;

  const run = (fn: () => Promise<unknown>) => {
    setErr(null);
    fn().catch((e) => setErr(String(e)));
  };

  const stats: string[] = [`${formatBytes(done)} of ${formatBytes(total)}`];
  if (p && p.speed_bps > 0) stats.push(formatSpeed(p.speed_bps));
  if (p && p.eta_secs != null) stats.push(`ETA ${formatDuration(p.eta_secs)}`);

  return (
    <div className="flex gap-4 rounded-lg border border-line bg-panel p-4">
      <CoverImage src={cachedImage(d.cover_url)} title={d.title} className="w-14 shrink-0 self-start" textClass="text-lg" />
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            {d.game_id != null ? (
              <Link to={`/game/${d.game_id}`} className="block truncate font-medium text-zinc-100 hover:underline">
                {d.title}
              </Link>
            ) : (
              <div className="truncate font-medium text-zinc-100">{d.title}</div>
            )}
            <div className="truncate text-xs text-zinc-500">{d.folder_name}</div>
          </div>
          <span className={`shrink-0 rounded px-2 py-0.5 text-[11px] capitalize ${BADGE[d.status]}`}>
            {d.status}
          </span>
        </div>

        <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-white/10">
          <div className={`h-full ${BAR[d.status]}`} style={{ width: `${pct}%` }} />
        </div>
        <div className="mt-2 flex flex-wrap gap-x-3 text-xs tabular-nums text-zinc-400">
          <span>{stats.join(" · ")}</span>
          <span>
            {filesDone}/{fileCount} files
          </span>
        </div>
        {active && p && p.current_files.length > 0 && (
          <div className="mt-1 truncate text-xs text-zinc-500">{p.current_files.join(", ")}</div>
        )}
        {d.status === "failed" && d.error && (
          <p className="mt-1 break-words text-xs text-red-400">{d.error}</p>
        )}
        {err && <p className="mt-1 break-words text-xs text-red-400">{err}</p>}

        <div className="mt-3 flex gap-2">
          {(d.status === "active" || d.status === "queued") && (
            <Btn onClick={() => run(() => pause.mutateAsync(d.id))}>Pause</Btn>
          )}
          {d.status === "paused" && <Btn onClick={() => run(() => resume.mutateAsync(d.id))}>Resume</Btn>}
          {(d.status === "active" || d.status === "queued" || d.status === "paused") && (
            <Btn danger onClick={() => onCancel(d)}>
              Cancel
            </Btn>
          )}
          {(d.status === "failed" || d.status === "cancelled") && (
            <Btn onClick={() => run(() => resume.mutateAsync(d.id))}>Retry</Btn>
          )}
          {d.status === "completed" && <Btn onClick={() => run(() => openDownloadFolder(d.id))}>Open folder</Btn>}
          {(d.status === "completed" || d.status === "failed" || d.status === "cancelled") && (
            <Btn onClick={() => run(() => remove.mutateAsync(d.id))}>Remove</Btn>
          )}
        </div>
      </div>
    </div>
  );
}

function Section({
  title,
  items,
  onCancel,
}: {
  title: string;
  items: DownloadInfo[];
  onCancel: (d: DownloadInfo) => void;
}) {
  if (items.length === 0) return null;
  return (
    <section className="mt-8">
      <h2 className="mb-3 text-lg font-semibold text-zinc-100">
        {title} <span className="text-sm font-normal text-zinc-500">{items.length}</span>
      </h2>
      <div className="space-y-3">
        {items.map((d) => (
          <Row key={d.id} d={d} onCancel={onCancel} />
        ))}
      </div>
    </section>
  );
}

export default function Downloads() {
  const downloads = useDownloads();
  const cancel = useCancelDownload();
  const [cancelling, setCancelling] = useState<DownloadInfo | null>(null);
  const items = downloads.data ?? [];

  const inProgress = items.filter((d) => ["active", "queued", "paused"].includes(d.status));
  const completed = items.filter((d) => d.status === "completed");
  const failed = items.filter((d) => d.status === "failed" || d.status === "cancelled");

  return (
    <div className="p-8">
      <h1 className="text-2xl font-semibold">Downloads</h1>
      {downloads.error && <p className="mt-4 text-sm text-red-400">{String(downloads.error)}</p>}
      {items.length === 0 && !downloads.isLoading && (
        <div className="mt-24 text-center text-zinc-500">No downloads</div>
      )}
      <Section title="In progress" items={inProgress} onCancel={setCancelling} />
      <Section title="Completed" items={completed} onCancel={setCancelling} />
      <Section title="Failed / cancelled" items={failed} onCancel={setCancelling} />
      {cancelling && (
        <CancelDialog
          d={cancelling}
          onClose={() => setCancelling(null)}
          onConfirm={(deleteFiles) => {
            cancel.mutate({ id: cancelling.id, deleteFiles });
            setCancelling(null);
          }}
        />
      )}
    </div>
  );
}
