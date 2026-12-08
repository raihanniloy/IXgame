import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { openUrl } from "@tauri-apps/plugin-opener";
import CoverImage from "../components/CoverImage";
import DownloadDialog from "../components/DownloadDialog";
import MetadataMatchDialog from "../components/MetadataMatchDialog";
import {
  openDownloadFolder,
  useDownloads,
  useGame,
  type FileEntry, type GameDetail as GameDetailData,
  type Release,
} from "../lib/api";
import { cachedImage, formatBytes, formatRelativeTime, rawgThumb } from "../lib/format";

function Chip({ children, muted = false }: { children: React.ReactNode; muted?: boolean }) {
  return (
    <span
      className={`rounded px-1.5 py-0.5 text-[11px] ${
        muted ? "bg-white/5 text-zinc-500" : "bg-white/10 text-zinc-300"
      }`}
    >
      {children}
    </span>
  );
}

function BackButton() {
  const navigate = useNavigate();
  return (
    <button onClick={() => navigate(-1)} className="text-sm text-accent hover:underline">
      &larr; Back to store
    </button>
  );
}

function Skeleton() {
  return (
    <div className="animate-pulse p-8">
      <div className="h-4 w-32 rounded bg-white/10" />
      <div className="mt-8 flex gap-8">
        <div className="aspect-[3/4] w-56 shrink-0 rounded-lg bg-white/10" />
        <div className="flex-1 space-y-4 pt-4">
          <div className="h-9 w-2/3 rounded bg-white/10" />
          <div className="h-4 w-1/3 rounded bg-white/10" />
          <div className="h-4 w-1/4 rounded bg-white/10" />
        </div>
      </div>
      <div className="mt-10 h-40 rounded-lg bg-white/5" />
    </div>
  );
}

function releaseLabel(r: Release) {
  return r.edition || "Standard";
}

function fullDate(ms: number) {
  return new Date(ms).toLocaleString();
}

function kindLabel(f: FileEntry): string {
  switch (f.kind) {
    case "part":
      return f.part_no != null ? `Part ${f.part_no}` : "Part";
    case "archive":
      return "Archive";
    case "update":
      return "Update";
    case "image":
      return "Image";
    default:
      return "Other";
  }
}

const KIND_STYLE: Record<FileEntry["kind"], string> = {
  part: "bg-accent/20 text-accent",
  archive: "bg-sky-500/20 text-sky-300",
  update: "bg-amber-500/20 text-amber-300",
  image: "bg-purple-500/20 text-purple-300",
  other: "bg-white/10 text-zinc-400",
};

function Hero({ game }: { game: GameDetailData }) {
  const banner = game.background_url ? rawgThumb(game.background_url, 640) : cachedImage(game.cover_url);
  const hasBg = !!game.background_url;
  const meta: React.ReactNode[] = [];
  if (game.released) meta.push(<span key="y">{game.released.slice(0, 4)}</span>);
  if (game.rating != null)
    meta.push(
      <span key="r" className="text-amber-300">
        ★ {game.rating.toFixed(1)}
      </span>,
    );
  if (game.metacritic != null) {
    const m = game.metacritic;
    const color = m >= 75 ? "bg-green-600" : m >= 50 ? "bg-yellow-600" : "bg-red-600";
    meta.push(
      <span key="m" title="Metacritic" className={`rounded px-1.5 py-0.5 text-xs font-semibold text-white ${color}`}>
        {m}
      </span>,
    );
  }
  const n = game.releases.length;
  return (
    <section className="relative overflow-hidden border-b border-line">
      {banner && (
        <img
          src={banner}
          alt=""
          aria-hidden
          className={`absolute inset-0 h-full w-full scale-110 object-cover ${
            hasBg ? "blur-sm brightness-50" : "blur-3xl brightness-50 saturate-150"
          }`}
        />
      )}
      <div className="absolute inset-0 bg-gradient-to-b from-black/30 via-black/50 to-app" />
      <div className="relative p-8 pb-10">
        <BackButton />
        <div className="mt-6 flex flex-wrap gap-8">
          <div className="w-52 shrink-0 shadow-2xl shadow-black/60">
            <CoverImage src={cachedImage(game.cover_url)} title={game.title} textClass="text-6xl" />
          </div>
          <div className="min-w-0 flex-1 self-end">
            <h1 className="text-4xl font-bold leading-tight text-white">{game.title}</h1>
            {meta.length > 0 && (
              <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-zinc-300">
                {meta.map((m, i) => (
                  <span key={i} className="flex items-center gap-3">
                    {i > 0 && <span className="text-zinc-600">·</span>}
                    {m}
                  </span>
                ))}
              </div>
            )}
            {game.genres.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-1.5">
                {game.genres.map((g) => (
                  <span key={g} className="rounded-full bg-white/10 px-2.5 py-0.5 text-xs text-zinc-200">
                    {g}
                  </span>
                ))}
              </div>
            )}
            <p className="mt-3 text-sm text-zinc-400">
              {n} {n === 1 ? "version" : "versions"} available
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}

function ReleasePicker({
  releases,
  selectedId,
  onSelect,
}: {
  releases: Release[];
  selectedId: number;
  onSelect: (id: number) => void;
}) {
  return (
    <div role="radiogroup" aria-label="Versions" className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
      {releases.map((r) => {
        const sel = r.id === selectedId;
        return (
          <button
            key={r.id}
            role="radio"
            aria-checked={sel}
            onClick={() => onSelect(r.id)}
            className={`rounded-lg border p-3 text-left transition ${
              sel ? "border-accent bg-accent/10" : "border-line bg-panel hover:border-white/30"
            }`}
          >
            <div className="flex items-center gap-2">
              <span
                className={`h-3.5 w-3.5 shrink-0 rounded-full border-2 ${
                  sel ? "border-accent bg-accent" : "border-zinc-600"
                }`}
              />
              <span className="truncate text-sm font-medium text-zinc-100">{releaseLabel(r)}</span>
            </div>
            {(r.repacker || r.source_tag) && (
              <div className="mt-2 flex flex-wrap gap-1">
                {r.repacker && <Chip>{r.repacker}</Chip>}
                {r.source_tag && <Chip muted>{r.source_tag}</Chip>}
              </div>
            )}
            <p className="mt-2 text-xs text-zinc-400">
              {formatBytes(r.total_size)} · {r.file_count} {r.file_count === 1 ? "file" : "files"}
              {r.mtime != null && (
                <>
                  {" · "}
                  <span title={fullDate(r.mtime)}>{formatRelativeTime(r.mtime)}</span>
                </>
              )}
            </p>
          </button>
        );
      })}
    </div>
  );
}

function ReleasePanel({ release, title }: { release: Release; title: string }) {
  const [copied, setCopied] = useState(false);
  const [showImages, setShowImages] = useState(false);
  const [openErr, setOpenErr] = useState<string | null>(null);
  const [dialog, setDialog] = useState(false);
  const [toast, setToast] = useState(false);
  const downloads = useDownloads();
  const existing = (downloads.data ?? []).find((d) => d.release_id === release.id);

  const images = release.files.filter((f) => f.kind === "image").length;
  const files = showImages ? release.files : release.files.filter((f) => f.kind !== "image");

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(release.folder_name);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* ignore */
    }
  };
  const open = async () => {
    setOpenErr(null);
    try {
      await openUrl(release.folder_url);
    } catch (e) {
      setOpenErr(String(e));
    }
  };

  return (
    <div className="rounded-lg border border-line bg-panel p-5">
      <div className="flex flex-wrap items-center gap-3">
        {existing &&
        (existing.status === "queued" || existing.status === "active" || existing.status === "paused") ? (
          <Link
            to="/downloads"
            className="rounded-md bg-white/10 px-6 py-3 text-sm font-semibold text-white hover:bg-white/15"
          >
            {existing.status === "active"
              ? `Downloading ${
                  existing.bytes_total > 0
                    ? Math.floor((existing.bytes_done / existing.bytes_total) * 100)
                    : 0
                }%`
              : existing.status === "queued"
                ? "Queued"
                : "Paused"}
          </Link>
        ) : existing?.status === "completed" ? (
          <div className="flex items-center gap-3 rounded-md bg-green-600/15 px-4 py-3 text-sm font-semibold text-green-300">
            Downloaded ✓
            <span className="text-zinc-500">·</span>
            <button
              onClick={() => openDownloadFolder(existing.id).catch((e) => setOpenErr(String(e)))}
              className="hover:underline"
            >
              Open folder
            </button>
          </div>
        ) : (
          <button
            onClick={() => setDialog(true)}
            className="rounded-md bg-accent px-6 py-3 text-sm font-semibold text-white hover:bg-accent-hover"
          >
            Download · {formatBytes(release.total_size)}
          </button>
        )}
        <button
          onClick={open}
          className="rounded-md border border-line bg-white/5 px-4 py-3 text-sm text-zinc-200 hover:bg-white/10"
        >
          Open on server
        </button>
        <button
          onClick={copy}
          className="rounded-md border border-line bg-white/5 px-4 py-3 text-sm text-zinc-200 hover:bg-white/10"
        >
          {copied ? "Copied!" : "Copy folder name"}
        </button>
      </div>
      {openErr && <p className="mt-2 text-xs text-red-400">{openErr}</p>}
      {toast && (
        <div className="mt-3 inline-flex items-center gap-3 rounded-md border border-line bg-white/5 px-3 py-2 text-xs text-zinc-200">
          Added to downloads
          <Link to="/downloads" className="text-accent hover:underline">
            View
          </Link>
          <button onClick={() => setToast(false)} aria-label="Dismiss" className="text-zinc-500 hover:text-zinc-300">
            ✕
          </button>
        </div>
      )}
      {dialog && (
        <DownloadDialog
          release={release}
          title={title}
          onClose={() => setDialog(false)}
          onStarted={() => {
            setDialog(false);
            setToast(true);
            setTimeout(() => setToast(false), 6000);
          }}
        />
      )}
      <p className="mt-3 break-all text-xs text-zinc-500">{release.folder_name}</p>

      <div className="mt-5 flex items-center justify-between">
        <h3 className="text-sm font-semibold text-zinc-200">Files</h3>
        {images > 0 && (
          <label className="flex cursor-pointer items-center gap-2 text-xs text-zinc-400">
            <input
              type="checkbox"
              checked={showImages}
              onChange={(e) => setShowImages(e.target.checked)}
              className="accent-[var(--color-accent)]"
            />
            Show images ({images})
          </label>
        )}
      </div>
      <div className="mt-2 overflow-hidden rounded-md border border-line">
        <table className="w-full text-sm">
          <thead className="bg-white/5 text-left text-xs text-zinc-500">
            <tr>
              <th className="px-3 py-2 font-medium">Name</th>
              <th className="px-3 py-2 font-medium">Type</th>
              <th className="px-3 py-2 text-right font-medium">Size</th>
            </tr>
          </thead>
          <tbody>
            {files.map((f) => (
              <tr key={f.id} className="border-t border-line">
                <td className="break-all px-3 py-1.5 text-zinc-300">{f.name}</td>
                <td className="whitespace-nowrap px-3 py-1.5">
                  <span className={`rounded px-1.5 py-0.5 text-[11px] ${KIND_STYLE[f.kind]}`}>
                    {kindLabel(f)}
                  </span>
                </td>
                <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums text-zinc-400">
                  {formatBytes(f.size)}
                </td>
              </tr>
            ))}
            {files.length === 0 && (
              <tr className="border-t border-line">
                <td colSpan={3} className="px-3 py-3 text-center text-zinc-500">
                  No files
                </td>
              </tr>
            )}
          </tbody>
          <tfoot>
            <tr className="border-t border-line bg-white/5 text-zinc-200">
              <td className="px-3 py-2 font-medium" colSpan={2}>
                Total ({release.file_count} {release.file_count === 1 ? "file" : "files"})
              </td>
              <td className="px-3 py-2 text-right font-medium tabular-nums">
                {formatBytes(release.total_size)}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}

function Lightbox({
  shots,
  index,
  onChange,
  onClose,
}: {
  shots: string[];
  index: number;
  onChange: (i: number) => void;
  onClose: () => void;
}) {
  const n = shots.length;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowRight") onChange((index + 1) % n);
      else if (e.key === "ArrowLeft") onChange((index - 1 + n) % n);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [index, n, onChange, onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-6"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <img
        src={shots[index]}
        alt={`Screenshot ${index + 1}`}
        onClick={(e) => e.stopPropagation()}
        className="max-h-full max-w-full rounded object-contain"
      />
      {n > 1 && (
        <>
          <button
            onClick={(e) => {
              e.stopPropagation();
              onChange((index - 1 + n) % n);
            }}
            aria-label="Previous"
            className="absolute left-4 top-1/2 -translate-y-1/2 rounded-full bg-white/10 px-3 py-2 text-xl text-white hover:bg-white/20"
          >
            ‹
          </button>
          <button
            onClick={(e) => {
              e.stopPropagation();
              onChange((index + 1) % n);
            }}
            aria-label="Next"
            className="absolute right-4 top-1/2 -translate-y-1/2 rounded-full bg-white/10 px-3 py-2 text-xl text-white hover:bg-white/20"
          >
            ›
          </button>
        </>
      )}
      <button
        onClick={onClose}
        aria-label="Close"
        className="absolute right-4 top-4 rounded-full bg-white/10 px-3 py-1.5 text-white hover:bg-white/20"
      >
        ✕
      </button>
      <span className="absolute bottom-4 text-xs text-zinc-400">
        {index + 1} / {n}
      </span>
    </div>
  );
}

function Details({ game }: { game: GameDetailData }) {
  const [lightbox, setLightbox] = useState<number | null>(null);
  const close = useCallback(() => setLightbox(null), []);
  const hasDesc = !!game.description?.trim();
  const hasShots = game.screenshots.length > 0;

  return (
    <>
      {hasDesc && (
        <section>
          <h2 className="mb-3 text-lg font-semibold text-zinc-100">About</h2>
          <p className="max-w-3xl whitespace-pre-line text-sm leading-relaxed text-zinc-300">
            {game.description}
          </p>
        </section>
      )}
      {hasShots && (
        <section>
          <h2 className="mb-3 text-lg font-semibold text-zinc-100">Screenshots</h2>
          <div className="flex gap-3 overflow-x-auto pb-2">
            {game.screenshots.map((s, i) => (
              <button key={s} onClick={() => setLightbox(i)} className="shrink-0">
                <img
                  src={rawgThumb(s, 640)}
                  alt={`Screenshot ${i + 1}`}
                  loading="lazy"
                  className="h-40 rounded-md border border-line object-cover hover:brightness-110"
                />
              </button>
            ))}
          </div>
        </section>
      )}
      {lightbox != null && (
        <Lightbox shots={game.screenshots} index={lightbox} onChange={setLightbox} onClose={close} />
      )}
      <InfoSource game={game} />
    </>
  );
}

function InfoSource({ game }: { game: GameDetailData }) {
  const [dialog, setDialog] = useState(false);
  const status = game.enrich_status;
  const btn = "text-accent hover:underline";
  let content: React.ReactNode = null;
  if (game.meta_url) {
    content = (
      <>
        <button
          onClick={() => openUrl(game.meta_url!).catch(() => {})}
          className="hover:text-zinc-300 hover:underline"
        >
          {game.meta_source === "rawg" ? "View on RAWG" : "View on Steam"}
        </button>
        <span>·</span>
        <button onClick={() => setDialog(true)} className={btn}>
          Wrong game?
        </button>
      </>
    );
  } else if (status === "not_found" || status === "manual") {
    content = (
      <>
        <span>No game info found.</span>
        <button onClick={() => setDialog(true)} className={btn}>
          Find game info
        </button>
      </>
    );
  } else if (status === "pending") {
    content = <span>Game info pending…</span>;
  } else if (status === "error") {
    content = (
      <>
        <span>Couldn't fetch game info.</span>
        <button onClick={() => setDialog(true)} className={btn}>
          Find game info
        </button>
      </>
    );
  }
  if (!content) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-500">
      {content}
      {dialog && (
        <MetadataMatchDialog gameId={game.id} title={game.title} onClose={() => setDialog(false)} />
      )}
    </div>
  );
}

export default function GameDetail() {
  const { id } = useParams();
  const gameId = Number(id);
  const game = useGame(gameId);
  const [params, setParams] = useSearchParams();

  if (game.isLoading) return <Skeleton />;
  if (game.error || !game.data) {
    return (
      <div className="p-8">
        <BackButton />
        <div className="mt-24 text-center">
          <p className="text-lg text-zinc-300">Game not found</p>
          {game.error && !String(game.error).includes("not found") && (
            <p className="mt-1 text-xs text-red-400">{String(game.error)}</p>
          )}
          <Link to="/" className="mt-4 inline-block text-sm text-accent hover:underline">
            Back to store
          </Link>
        </div>
      </div>
    );
  }

  const data = game.data;
  const releases = data.releases;
  const wanted = Number(params.get("release"));
  const selected = releases.find((r) => r.id === wanted) ?? releases[0];

  const select = (rid: number) =>
    setParams(
      (p) => {
        const n = new URLSearchParams(p);
        n.set("release", String(rid));
        return n;
      },
      { replace: true },
    );

  return (
    <div className="pb-16">
      <Hero game={data} />
      <div className="space-y-10 p-8">
        {releases.length === 0 ? (
          <p className="text-sm text-zinc-500">No releases available.</p>
        ) : (
          <>
            {releases.length > 1 && (
              <section>
                <h2 className="mb-3 text-lg font-semibold text-zinc-100">Choose a version</h2>
                <ReleasePicker releases={releases} selectedId={selected.id} onSelect={select} />
              </section>
            )}
            <section>
              <h2 className="mb-3 text-lg font-semibold text-zinc-100">{releaseLabel(selected)}</h2>
              <ReleasePanel key={selected.id} release={selected} title={data.title} />
            </section>
          </>
        )}
        <Details game={data} />
      </div>
    </div>
  );
}
