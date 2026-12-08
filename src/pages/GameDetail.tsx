import { Fragment, useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { openUrl } from "@tauri-apps/plugin-opener";
import CoverImage from "../components/CoverImage";
import DownloadDialog from "../components/DownloadDialog";
import { Button, ICONS, Icon, Panel, Pill, SectionTitle, btnClass } from "../components/ui";
import FavoriteButton from "../components/FavoriteButton";
import LibraryButton from "../components/LibraryButton";
import TrackButton from "../components/TrackButton";
import MetadataMatchDialog from "../components/MetadataMatchDialog";
import {
  openDownloadFolder,
  useDownloads,
  useGame,
  useUserGame,
  type FileEntry, type GameDetail as GameDetailData,
  type Release,
} from "../lib/api";
import { cachedImage, formatBytes, formatRelativeTime, rawgThumb } from "../lib/format";

function BackButton() {
  const navigate = useNavigate();
  return (
    <button
      onClick={() => navigate(-1)}
      className="inline-flex min-h-9 cursor-pointer items-center gap-2 self-start text-sm font-semibold text-neon-cyan hover:text-[#7ff0ff]"
    >
      <Icon d={ICONS.back} size={16} />
      Back to store
    </button>
  );
}

function Skeleton() {
  return (
    <div className="animate-pulse px-10 py-8">
      <div className="h-4 w-32 rounded bg-white/10" />
      <div className="mt-8 flex gap-8">
        <div className="aspect-[3/4] w-[220px] shrink-0 rounded-[14px] bg-white/10" />
        <div className="flex-1 space-y-4 pt-4">
          <div className="h-12 w-2/3 rounded bg-white/10" />
          <div className="h-4 w-1/3 rounded bg-white/10" />
          <div className="h-4 w-1/4 rounded bg-white/10" />
        </div>
      </div>
      <div className="mt-10 h-40 rounded-2xl bg-white/5" />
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

const KIND_TONE: Record<FileEntry["kind"], "cyan" | "violet" | "gold" | "pink" | "muted"> = {
  part: "cyan",
  archive: "violet",
  update: "gold",
  image: "pink",
  other: "muted",
};

function metaBox(m: number) {
  return m >= 75 ? "bg-[#22c55e] text-[#062010]" : m >= 50 ? "bg-[#eab308] text-[#2a2000]" : "bg-[#ef4444] text-white";
}

function Hero({ game }: { game: GameDetailData }) {
  const bg = game.background_url ? rawgThumb(game.background_url, 1280) : null;
  const n = game.releases.length;
  const user = useUserGame(game.id).data;
  return (
    <section className="synth-sky relative overflow-hidden border-b border-neon-pink/35">
      {bg ? (
        <img src={bg} alt="" aria-hidden className="absolute inset-0 h-full w-full object-cover" />
      ) : (
        <>
          <div aria-hidden className="synth-sun absolute right-[7%] top-[60px] h-[300px] w-[300px] rounded-full" />
          <div aria-hidden className="synth-grid absolute inset-x-0 bottom-0 h-[110px]" />
        </>
      )}
      <div
        aria-hidden
        className="absolute inset-0 bg-[linear-gradient(90deg,rgba(7,6,15,0.94)_0%,rgba(7,6,15,0.72)_45%,rgba(7,6,15,0.05)_80%)]"
      />
      <div className="relative flex flex-col gap-6 px-10 pb-11 pt-7">
        <BackButton />
        <div className="flex flex-wrap items-end gap-8">
          <div className="w-[220px] shrink-0 rounded-[14px] shadow-[0_0_0_1px_rgba(255,46,154,0.4),0_20px_60px_rgba(255,46,154,0.35)]">
            <CoverImage
              src={cachedImage(game.cover_url)}
              title={game.title}
              textClass="text-6xl"
              className="!rounded-[14px] !border-white/20"
            />
          </div>
          <div className="flex min-w-0 flex-[1_1_320px] flex-col gap-3.5 pb-1.5">
            <span className="text-xs font-bold tracking-[3px] text-neon-cyan [text-shadow:0_0_12px_rgba(34,228,255,0.7)]">
              {n} {n === 1 ? "VERSION" : "VERSIONS"} AVAILABLE
            </span>
            <h1 className="font-exo m-0 text-[64px] font-black leading-[0.98] tracking-[-0.5px] text-white [overflow-wrap:anywhere] [text-shadow:0_0_28px_rgba(255,46,154,0.6)] max-md:text-[40px]">
              {game.title}
            </h1>
            {(game.released || game.rating != null || game.metacritic != null) && (
              <div className="flex flex-wrap items-center gap-3.5 text-sm text-soft">
                {game.released && <span>Released {game.released.slice(0, 4)}</span>}
                {game.rating != null && <span className="font-bold text-gold">★ {game.rating.toFixed(1)}</span>}
                {game.metacritic != null && (
                  <span className="inline-flex items-center gap-1.5" title="Metacritic">
                    <span className={`rounded-md px-2 py-[3px] font-extrabold ${metaBox(game.metacritic)}`}>
                      {game.metacritic}
                    </span>
                    Metacritic
                  </span>
                )}
              </div>
            )}
            {game.genres.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {game.genres.map((g) => (
                  <span
                    key={g}
                    className="rounded-full border border-white/25 bg-app/50 px-3 py-1.5 text-[13px] font-semibold"
                  >
                    {g}
                  </span>
                ))}
              </div>
            )}
            <div className="mt-1 flex flex-wrap items-center gap-3">
              <LibraryButton gameId={game.id} inLibrary={!!user?.in_library} />
              <FavoriteButton gameId={game.id} favorite={!!user?.favorite} />
              <TrackButton gameId={game.id} title={game.title} entry={user} />
            </div>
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
    <div role="radiogroup" aria-label="Versions" className="grid grid-cols-[repeat(auto-fit,minmax(260px,1fr))] gap-3.5">
      {releases.map((r) => {
        const sel = r.id === selectedId;
        return (
          <button
            key={r.id}
            role="radio"
            aria-checked={sel}
            onClick={() => onSelect(r.id)}
            className={`flex cursor-pointer flex-col gap-2.5 rounded-[14px] border p-[18px] text-left transition ${
              sel
                ? "border-neon-cyan bg-neon-cyan/10 shadow-[0_0_24px_rgba(34,228,255,0.28)]"
                : "border-line bg-panel hover:border-neon-cyan/50"
            }`}
          >
            <span className="flex items-center gap-2.5 text-[17px] font-bold text-ink">
              <span
                className={`box-border h-3.5 w-3.5 shrink-0 rounded-full ${
                  sel
                    ? "border-4 border-neon-cyan bg-app shadow-[0_0_10px_#22e4ff]"
                    : "border-2 border-faint"
                }`}
              />
              <span className="truncate">{releaseLabel(r)}</span>
              {r.mtime != null && (
                <span className="ml-auto shrink-0 text-xs font-semibold text-muted" title={fullDate(r.mtime)}>
                  {formatRelativeTime(r.mtime)}
                </span>
              )}
            </span>
            {(r.repacker || r.source_tag) && (
              <span className="flex flex-wrap gap-1.5">
                {r.repacker && <Pill>{r.repacker}</Pill>}
                {r.source_tag && <Pill tone="muted">{r.source_tag}</Pill>}
              </span>
            )}
            <span className="text-sm text-muted">
              <strong className="font-semibold text-ink">{formatBytes(r.total_size)}</strong> · {r.file_count}{" "}
              {r.file_count === 1 ? "file" : "files"}
            </span>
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

  const big = "!min-h-[52px] !rounded-xl !px-5 !text-[15px]";
  return (
    <Panel className="flex flex-col gap-[18px] !p-[26px]">
      <div className="flex flex-wrap items-center gap-3">
        {existing &&
        (existing.status === "queued" || existing.status === "active" || existing.status === "paused") ? (
          <Link to="/downloads" className={btnClass("cyan", "lg", `${big} !px-6 !text-base`)}>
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
          <div className="flex min-h-[52px] items-center gap-3 rounded-xl border border-mint/40 bg-mint/10 px-5 text-base font-bold text-mint">
            Downloaded ✓
            <span className="text-faint">·</span>
            <button
              onClick={() => openDownloadFolder(existing.id).catch((e) => setOpenErr(String(e)))}
              className="cursor-pointer font-bold hover:underline"
            >
              Open folder
            </button>
          </div>
        ) : (
          <Button
            variant="primary"
            size="lg"
            onClick={() => setDialog(true)}
            className="!min-h-[52px] !gap-2.5 !rounded-xl !px-[26px] !text-base"
          >
            <Icon d={ICONS.download} size={18} stroke={2.4} />
            Download · {formatBytes(release.total_size)}
          </Button>
        )}
        <Button onClick={open} className={big}>
          Open on server
        </Button>
        <Button onClick={copy} className={big}>
          {copied ? "Copied!" : "Copy folder name"}
        </Button>
      </div>
      {openErr && <p className="m-0 text-xs text-pink-light">{openErr}</p>}
      {toast && (
        <div className="inline-flex items-center gap-3 self-start rounded-[10px] border border-neon-cyan/25 bg-neon-cyan/[0.07] px-3.5 py-2 text-[13px] text-soft">
          Added to downloads
          <Link to="/downloads" className="font-semibold text-neon-cyan hover:underline">
            View
          </Link>
          <button onClick={() => setToast(false)} aria-label="Dismiss" className="h-8 w-8 cursor-pointer text-muted hover:text-white">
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
      <code className="break-all font-mono text-[13px] text-muted">{release.folder_name}</code>

      <div className="mt-1 flex items-center justify-between gap-3">
        <h3 className="m-0 text-base font-bold">Files</h3>
        {images > 0 && (
          <label className="inline-flex min-h-10 cursor-pointer items-center gap-2 text-sm text-muted">
            <input
              type="checkbox"
              checked={showImages}
              onChange={(e) => setShowImages(e.target.checked)}
              className="h-4 w-4"
            />
            Show images ({images})
          </label>
        )}
      </div>
      <div className="overflow-x-auto rounded-xl border border-line">
        <table className="w-full min-w-[520px] border-collapse text-sm">
          <thead>
            <tr className="bg-neon-purple/[0.08] text-left text-xs font-bold tracking-[1px] text-muted">
              <th scope="col" className="px-4 py-3">NAME</th>
              <th scope="col" className="w-[120px] px-4 py-3">TYPE</th>
              <th scope="col" className="w-[110px] px-4 py-3 text-right">SIZE</th>
            </tr>
          </thead>
          <tbody>
            {files.map((f) => (
              <tr key={f.id} className="border-t border-neon-purple/[0.14]">
                <td className="break-all px-4 py-3 font-mono text-[13px] text-ink">{f.name}</td>
                <td className="whitespace-nowrap px-4 py-3">
                  <Pill tone={KIND_TONE[f.kind]} className="!text-xs">{kindLabel(f)}</Pill>
                </td>
                <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-soft">
                  {formatBytes(f.size)}
                </td>
              </tr>
            ))}
            {files.length === 0 && (
              <tr className="border-t border-neon-purple/[0.14]">
                <td colSpan={3} className="px-4 py-3 text-center text-muted">
                  No files
                </td>
              </tr>
            )}
            <tr className="border-t border-neon-purple/30 bg-neon-pink/[0.06] font-bold">
              <td className="px-4 py-3.5" colSpan={2}>
                Total ({release.file_count} {release.file_count === 1 ? "file" : "files"})
              </td>
              <td className="px-4 py-3.5 text-right tabular-nums">{formatBytes(release.total_size)}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </Panel>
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
      className="fixed inset-0 z-50 flex items-center justify-center bg-[rgba(4,3,10,0.94)] p-6"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <img
        src={shots[index]}
        alt={`Screenshot ${index + 1}`}
        onClick={(e) => e.stopPropagation()}
        className="max-h-full max-w-full rounded-xl object-contain shadow-[0_0_60px_rgba(168,85,247,0.35)]"
      />
      {n > 1 && (
        <>
          <button
            onClick={(e) => {
              e.stopPropagation();
              onChange((index - 1 + n) % n);
            }}
            aria-label="Previous"
            className="absolute left-4 top-1/2 -translate-y-1/2 inline-flex h-11 w-11 items-center justify-center rounded-full border border-line-strong bg-app/70 text-xl text-white hover:border-neon-cyan"
          >
            ‹
          </button>
          <button
            onClick={(e) => {
              e.stopPropagation();
              onChange((index + 1) % n);
            }}
            aria-label="Next"
            className="absolute right-4 top-1/2 -translate-y-1/2 inline-flex h-11 w-11 items-center justify-center rounded-full border border-line-strong bg-app/70 text-xl text-white hover:border-neon-cyan"
          >
            ›
          </button>
        </>
      )}
      <button
        onClick={onClose}
        aria-label="Close"
        className="absolute right-4 top-4 inline-flex h-11 w-11 items-center justify-center rounded-full border border-line-strong bg-app/70 text-white hover:border-neon-cyan"
      >
        ✕
      </button>
      <span className="absolute bottom-4 text-xs text-muted">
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
  const rows: [string, React.ReactNode][] = [];
  if (game.released) rows.push(["Released", game.released]);
  if (game.rating != null) rows.push(["Rating", <span key="r" className="font-bold text-gold">★ {game.rating.toFixed(1)}</span>]);
  if (game.metacritic != null) rows.push(["Metacritic", game.metacritic]);
  if (game.genres.length > 0) rows.push(["Genres", game.genres.join(", ")]);
  if (game.meta_source) rows.push(["Source", game.meta_source === "rawg" ? "RAWG" : "Steam"]);

  return (
    <>
      {(hasDesc || rows.length > 0) && (
        <section className="flex flex-wrap gap-7">
          {hasDesc && (
            <div className="flex min-w-0 flex-[2_1_420px] flex-col gap-3.5">
              <SectionTitle>About</SectionTitle>
              <p className="m-0 whitespace-pre-line text-[15px] leading-[1.65] text-soft2">{game.description}</p>
            </div>
          )}
          {rows.length > 0 && (
            <dl className="m-0 grid flex-[1_1_240px] grid-cols-[auto_1fr] content-start gap-x-[18px] gap-y-3 rounded-[14px] border border-line bg-panel p-5 text-sm">
              {rows.map(([k, v]) => (
                <Fragment key={k}>
                  <dt className="text-muted">{k}</dt>
                  <dd className="m-0">{v}</dd>
                </Fragment>
              ))}
            </dl>
          )}
        </section>
      )}
      {hasShots && (
        <section className="flex flex-col gap-3.5">
          <SectionTitle>Screenshots</SectionTitle>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-3.5">
            {game.screenshots.map((s, i) => (
              <button
                key={s}
                onClick={() => setLightbox(i)}
                aria-label={`Open screenshot ${i + 1}`}
                className="aspect-video cursor-pointer overflow-hidden rounded-xl border border-white/10 transition hover:border-neon-pink hover:shadow-[0_0_24px_rgba(255,46,154,0.3)]"
              >
                <img
                  src={rawgThumb(s, 640)}
                  alt={`Screenshot ${i + 1}`}
                  loading="lazy"
                  className="h-full w-full object-cover"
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
  const btn = "min-h-9 cursor-pointer font-semibold text-pink-light hover:underline";
  let content: React.ReactNode = null;
  if (game.meta_url) {
    content = (
      <>
        <button
          onClick={() => openUrl(game.meta_url!).catch(() => {})}
          className="min-h-9 cursor-pointer font-semibold text-neon-cyan hover:text-[#7ff0ff] hover:underline"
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
    <div className="flex flex-wrap items-center gap-2 text-sm text-muted">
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
      <div className="flex flex-col px-10 py-8">
        <BackButton />
        <div className="mt-24 text-center">
          <p className="font-exo m-0 text-2xl font-extrabold">Game not found</p>
          {game.error && !String(game.error).includes("not found") && (
            <p className="mt-1 text-xs text-pink-light">{String(game.error)}</p>
          )}
          <Link to="/" className="mt-4 inline-block text-sm font-semibold text-neon-cyan hover:underline">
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
    <div className="pb-8">
      <Hero game={data} />
      <div className="flex flex-col gap-9 bg-[radial-gradient(800px_400px_at_100%_0%,rgba(168,85,247,0.10),transparent_60%)] px-10 pb-12 pt-9">
        {releases.length === 0 ? (
          <p className="m-0 text-sm text-muted">No releases available.</p>
        ) : (
          <>
            {releases.length > 1 && (
              <section className="flex flex-col gap-3.5">
                <SectionTitle count={`${releases.length} available`}>Choose a version</SectionTitle>
                <ReleasePicker releases={releases} selectedId={selected.id} onSelect={select} />
              </section>
            )}
            <section className="flex flex-col gap-3.5">
              {releases.length === 1 && <SectionTitle>{releaseLabel(selected)}</SectionTitle>}
              <ReleasePanel key={selected.id} release={selected} title={data.title} />
            </section>
          </>
        )}
        <Details game={data} />
      </div>
    </div>
  );
}
