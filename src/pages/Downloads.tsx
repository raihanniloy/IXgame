import { useState } from "react";
import { Link } from "react-router-dom";
import CoverImage from "../components/CoverImage";
import {
  Button,
  ICONS,
  Icon,
  Modal,
  PageTitle,
  ProgressBar,
  SectionTitle,
  StatTile,
  StatusPill,
} from "../components/ui";
import {
  openDownloadFolder,
  useCancelDownload,
  useDiskFree,
  useDownloads,
  usePauseDownload,
  useRemoveDownload,
  useResumeDownload,
  type DownloadInfo,
} from "../lib/api";
import { useDownloadStore } from "../lib/downloadStore";
import { cachedImage, formatBytes, formatDuration, formatSpeed } from "../lib/format";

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
    <Modal
      alert
      tone="pink"
      width="max-w-[480px]"
      labelId="cx-title"
      title="Cancel download?"
      subtitle={`${d.title} · ${formatBytes(d.bytes_done)} of ${formatBytes(d.bytes_total)} done`}
      onClose={onClose}
      icon={
        <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-neon-pink/50 bg-neon-pink/15 text-pink-light">
          <Icon d={ICONS.warn} size={22} />
        </span>
      }
      footer={
        <>
          <Button size="lg" onClick={onClose}>
            Keep downloading
          </Button>
          <Button variant="solid-danger" size="lg" onClick={() => onConfirm(del)}>
            Cancel download
          </Button>
        </>
      }
    >
      <label className="flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border border-line-strong/75 bg-field px-3.5 text-sm">
        <input
          type="checkbox"
          checked={del}
          onChange={(e) => setDel(e.target.checked)}
          className="m-0 h-[18px] w-[18px]"
        />
        Also delete downloaded files
      </label>
    </Modal>
  );
}

function useRun() {
  const [err, setErr] = useState<string | null>(null);
  const run = (fn: () => Promise<unknown>) => {
    setErr(null);
    fn().catch((e) => setErr(String(e)));
  };
  return { err, run };
}

function TitleLink({ d, className }: { d: DownloadInfo; className: string }) {
  return d.game_id != null ? (
    <Link to={`/game/${d.game_id}`} className={`${className} block truncate text-ink no-underline hover:underline`}>
      {d.title}
    </Link>
  ) : (
    <div className={`${className} truncate`}>{d.title}</div>
  );
}

/** Big card for active / paused downloads. */
function ActiveCard({ d, onCancel }: { d: DownloadInfo; onCancel: (d: DownloadInfo) => void }) {
  const live = useDownloadStore((s) => s.progress[d.id]);
  const pause = usePauseDownload();
  const resume = useResumeDownload();
  const { err, run } = useRun();

  const active = d.status === "active";
  const p = active && live ? live : null;
  const done = p?.bytes_done ?? d.bytes_done;
  const total = p?.bytes_total ?? d.bytes_total;
  const filesDone = p?.files_done ?? d.files_done;
  const fileCount = p?.file_count ?? d.file_count;
  const pct = total > 0 ? Math.min(100, (done / total) * 100) : 0;

  return (
    <article className="flex flex-wrap gap-6 rounded-2xl border border-neon-pink/45 bg-[linear-gradient(135deg,rgba(255,46,154,0.10),rgba(16,13,34,0.9)_40%)] p-6 shadow-[0_0_34px_rgba(255,46,154,0.16)]">
      <CoverImage
        src={cachedImage(d.cover_url)}
        title={d.title}
        textClass="text-2xl"
        className="w-24 shrink-0 self-start !rounded-[10px]"
      />
      <div className="flex min-w-0 flex-[1_1_360px] flex-col gap-3">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <TitleLink d={d} className="text-xl font-bold" />
            <p className="m-0 mt-1 truncate font-mono text-[13px] text-muted">{d.folder_name}</p>
          </div>
          <StatusPill tone={active ? "cyan" : "gold"}>{active ? "Active" : "Paused"}</StatusPill>
        </div>
        <div className="flex items-end gap-3.5">
          <span className="font-exo text-[40px] font-black leading-[0.9] text-white">
            {Math.floor(pct)}
            <span className="text-[22px]">%</span>
          </span>
          <ProgressBar pct={pct} height={10} tone={active ? "gradient" : "muted"} className="mb-1.5 flex-1" />
        </div>
        <div className="flex flex-wrap gap-x-[22px] gap-y-2 text-sm tabular-nums text-muted">
          <span>
            <strong className="font-semibold text-ink">{formatBytes(done)}</strong> of {formatBytes(total)}
          </span>
          {p && p.speed_bps > 0 && (
            <span>
              <strong className="font-semibold text-neon-cyan">{formatSpeed(p.speed_bps)}</strong>
            </span>
          )}
          {p && p.eta_secs != null && (
            <span>
              ETA <strong className="font-semibold text-ink">{formatDuration(p.eta_secs)}</strong>
            </span>
          )}
          <span>
            {filesDone} / {fileCount} files
          </span>
        </div>
        {active && p && p.current_files.length > 0 && (
          <code className="truncate font-mono text-xs text-faint">{p.current_files.join(", ")}</code>
        )}
        {err && <p className="m-0 break-words text-xs text-pink-light">{err}</p>}
        <div className="mt-1 flex flex-wrap gap-2.5">
          {active ? (
            <Button variant="cyan" onClick={() => run(() => pause.mutateAsync(d.id))}>
              <Icon d={ICONS.pause} size={14} />
              Pause
            </Button>
          ) : (
            <Button variant="cyan" onClick={() => run(() => resume.mutateAsync(d.id))}>
              <Icon d={ICONS.play} size={14} />
              Resume
            </Button>
          )}
          <Button variant="danger" onClick={() => onCancel(d)}>
            Cancel
          </Button>
        </div>
      </div>
    </article>
  );
}

/** Compact row for queued / completed / failed / cancelled downloads. */
function Row({ d, onCancel }: { d: DownloadInfo; onCancel: (d: DownloadInfo) => void }) {
  const pause = usePauseDownload();
  const resume = useResumeDownload();
  const remove = useRemoveDownload();
  const { err, run } = useRun();

  let note: React.ReactNode;
  if (d.status === "queued") note = "waits for a free slot";
  else if (d.status === "completed")
    note = <span className="font-semibold text-mint">Done — ready to extract</span>;
  else if (d.status === "failed") note = <span className="font-semibold text-pink-light">Failed</span>;
  else note = <span className="font-semibold text-faint">Cancelled</span>;

  return (
    <article className="flex flex-wrap items-center gap-[18px] rounded-[14px] border border-line bg-panel px-5 py-4">
      <CoverImage
        src={cachedImage(d.cover_url)}
        title={d.title}
        textClass="text-lg"
        className="w-12 shrink-0 !rounded-lg"
      />
      <div className="min-w-0 flex-[1_1_240px]">
        <TitleLink d={d} className="text-base font-bold" />
        <p className="m-0 mt-1 truncate text-sm text-muted">
          {formatBytes(d.bytes_total)} · {d.files_done}/{d.file_count} files · {note}
        </p>
        <p className="m-0 mt-0.5 truncate font-mono text-xs text-faint">{d.folder_name}</p>
        {d.status === "failed" && d.error && (
          <p className="m-0 mt-1 break-words text-xs text-pink-light">{d.error}</p>
        )}
        {err && <p className="m-0 mt-1 break-words text-xs text-pink-light">{err}</p>}
      </div>
      <div className="flex flex-wrap gap-2.5">
        {d.status === "queued" && (
          <>
            <Button onClick={() => run(() => pause.mutateAsync(d.id))}>Pause</Button>
            <Button variant="danger" onClick={() => onCancel(d)}>
              Cancel
            </Button>
          </>
        )}
        {(d.status === "failed" || d.status === "cancelled") && (
          <Button onClick={() => run(() => resume.mutateAsync(d.id))}>Retry</Button>
        )}
        {d.status === "completed" && (
          <Button onClick={() => run(() => openDownloadFolder(d.id))}>
            <Icon d={ICONS.folder} size={16} />
            Open folder
          </Button>
        )}
        {(d.status === "completed" || d.status === "failed" || d.status === "cancelled") && (
          <Button onClick={() => run(() => remove.mutateAsync(d.id))}>Remove</Button>
        )}
      </div>
    </article>
  );
}

function Section({
  title,
  items,
  children,
}: {
  title: string;
  items: DownloadInfo[];
  children: (d: DownloadInfo) => React.ReactNode;
}) {
  if (items.length === 0) return null;
  return (
    <section className="flex flex-col gap-3.5">
      <SectionTitle size="md" count={items.length}>
        {title}
      </SectionTitle>
      <div className="flex flex-col gap-3.5">{items.map(children)}</div>
    </section>
  );
}

export default function Downloads() {
  const downloads = useDownloads();
  const cancel = useCancelDownload();
  const free = useDiskFree().data ?? null;
  const progress = useDownloadStore((s) => s.progress);
  const [cancelling, setCancelling] = useState<DownloadInfo | null>(null);
  const items = downloads.data ?? [];

  const inProgress = items.filter((d) => d.status === "active" || d.status === "paused");
  const queued = items.filter((d) => d.status === "queued");
  const completed = items.filter((d) => d.status === "completed");
  const failed = items.filter((d) => d.status === "failed" || d.status === "cancelled");

  const speed = inProgress.reduce((n, d) => n + (d.status === "active" ? (progress[d.id]?.speed_bps ?? 0) : 0), 0);
  const queueCount = inProgress.length + queued.length;

  return (
    <div className="flex flex-col gap-[30px] px-10 pb-12 pt-[30px]">
      <div className="flex flex-wrap items-end justify-between gap-[18px]">
        <PageTitle>Downloads</PageTitle>
        <div className="flex flex-wrap gap-3">
          <StatTile label="Speed" tone="cyan" value={formatSpeed(speed)} />
          <StatTile label="Queue" value={`${queueCount} ${queueCount === 1 ? "game" : "games"}`} />
          <StatTile label="Free space" value={free != null ? formatBytes(free) : "—"} />
        </div>
      </div>
      {downloads.error && <p className="m-0 text-sm text-pink-light">{String(downloads.error)}</p>}
      {items.length === 0 && !downloads.isLoading && (
        <div className="mt-20 text-center text-muted">No downloads</div>
      )}
      <Section title="In progress" items={inProgress}>
        {(d) => <ActiveCard key={d.id} d={d} onCancel={setCancelling} />}
      </Section>
      <Section title="Queued" items={queued}>
        {(d) => <Row key={d.id} d={d} onCancel={setCancelling} />}
      </Section>
      <Section title="Completed" items={completed}>
        {(d) => <Row key={d.id} d={d} onCancel={setCancelling} />}
      </Section>
      <Section title="Failed / cancelled" items={failed}>
        {(d) => <Row key={d.id} d={d} onCancel={setCancelling} />}
      </Section>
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
