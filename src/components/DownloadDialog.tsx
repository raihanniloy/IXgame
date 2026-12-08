import { useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { useDownloadPlan, useStartDownload, type Release } from "../lib/api";
import { cachedImage, formatBytes } from "../lib/format";
import CoverImage from "./CoverImage";
import { Button, ICONS, Icon, InfoNote, Modal, ProgressBar, monoInputCls } from "./ui";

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
    <Modal
      title="Download"
      labelId="dl-title"
      onClose={onClose}
      footer={
        <>
          <Button size="lg" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            size="lg"
            onClick={submit}
            disabled={!plan.data || noSpace || start.isPending}
          >
            <Icon d={ICONS.download} size={16} stroke={2.4} />
            {start.isPending ? "Starting…" : "Start download"}
          </Button>
        </>
      }
    >
      <div className="flex items-center gap-4">
        <CoverImage
          src={cachedImage(release.cover_url)}
          title={title}
          showInitials={false}
          className="w-14 shrink-0 !rounded-lg"
        />
        <div className="flex min-w-0 flex-col gap-1">
          <div className="text-lg font-bold">{title}</div>
          <div className="break-all text-sm text-muted">{release.folder_name}</div>
          <div className="text-[13px] text-soft">
            <strong className="text-neon-cyan">{formatBytes(release.total_size)}</strong> ·{" "}
            {release.file_count} {release.file_count === 1 ? "file" : "files"}
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <label htmlFor="dest" className="text-[13px] font-semibold text-muted">
          Destination
        </label>
        <div className="flex gap-2.5">
          <input
            id="dest"
            readOnly
            title={plan.data?.dest_dir ?? destDir ?? ""}
            value={plan.data?.dest_dir ?? destDir ?? "…"}
            className={`${monoInputCls} !text-[13px] text-ellipsis`}
          />
          <Button onClick={change} className="shrink-0">
            Change…
          </Button>
        </div>
      </div>

      {plan.data && (
        <div className="flex flex-col gap-2">
          <div className={`flex justify-between text-[13px] ${noSpace ? "text-pink-light" : "text-muted"}`}>
            <span>
              Needs <strong className="text-ink">{formatBytes(needed)}</strong>
            </span>
            <span>
              {free === null ? (
                "free space unknown"
              ) : (
                <>
                  <strong className="text-ink">{formatBytes(free)}</strong> free
                  {noSpace && " — not enough disk space"}
                </>
              )}
            </span>
          </div>
          {free !== null && (
            <ProgressBar
              pct={free > 0 ? Math.max(1.5, Math.min(100, (needed / free) * 100)) : 100}
              tone={noSpace ? "danger" : "gradient"}
            />
          )}
        </div>
      )}
      {plan.error && <p className="m-0 break-words text-xs text-pink-light">{String(plan.error)}</p>}

      <InfoNote>Files are only downloaded. Extract and install them yourself.</InfoNote>
      {error && <p className="m-0 break-words text-xs text-pink-light">{error}</p>}
    </Modal>
  );
}
