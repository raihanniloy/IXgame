import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import GameCard from "../components/GameCard";
import { Button, ChevronDown, ICONS, Icon, PageTitle, ProgressBar, btnClass, selectCls } from "../components/ui";
import {
  useCatalogStatus,
  useGame,
  useGames,
  useGenres,
  useSettings,
  useSyncCatalog,
  type GameSort,
} from "../lib/api";
import { cachedImage, formatBytes, formatRelativeTime, rawgThumb } from "../lib/format";
import { useEnrichStore } from "../lib/enrichStore";
import { useSyncStore } from "../lib/syncStore";

const SORTS: { value: GameSort; label: string }[] = [
  { value: "name", label: "Name A–Z" },
  { value: "newest", label: "Newest" },
  { value: "size", label: "Largest" },
  { value: "rating", label: "Top rated" },
];

function Spinner() {
  return (
    <span className="inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-current/30 border-t-current" />
  );
}

/** Hero banner for the most recently added game (first item of the "newest" sort). */
function Featured() {
  const newest = useGames("", "newest", null);
  const first = newest.data?.pages[0]?.items[0];
  const detail = useGame(first?.id ?? NaN);
  if (!first) return null;
  const g = detail.data;
  const bg = g?.background_url ? rawgThumb(g.background_url, 1280) : cachedImage(first.cover_url);
  const hasBg = !!g?.background_url;
  const genres = (g?.genres?.length ? g.genres : first.genres).slice(0, 3);
  const counts = `${first.release_count} ${first.release_count === 1 ? "version" : "versions"} · ${
    first.release_count > 1 ? "up to " : ""
  }${formatBytes(first.max_size)}`;
  const info = genres.length > 0 ? `${genres.join(" · ")} — ${counts}` : counts;
  return (
    <section
      aria-label="Featured"
      className="synth-sky relative min-h-[250px] overflow-hidden rounded-[18px] border border-neon-pink/35 shadow-[0_0_40px_rgba(255,46,154,0.18)]"
    >
      {bg ? (
        <img
          src={bg}
          alt=""
          aria-hidden
          className={`absolute inset-0 h-full w-full object-cover ${hasBg ? "" : "scale-110 blur-2xl saturate-150"}`}
        />
      ) : (
        <>
          <div aria-hidden className="synth-sun absolute right-[9%] top-[34px] h-[230px] w-[230px] rounded-full" />
          <div aria-hidden className="synth-grid absolute inset-x-0 bottom-0 h-[70px]" />
        </>
      )}
      <div
        aria-hidden
        className="absolute inset-0 bg-[linear-gradient(90deg,rgba(7,6,15,0.92)_0%,rgba(7,6,15,0.7)_38%,rgba(7,6,15,0)_68%)]"
      />
      <div className="relative flex max-w-[560px] flex-col gap-3 px-9 py-[34px]">
        <span className="text-xs font-bold tracking-[3px] text-neon-cyan [text-shadow:0_0_12px_rgba(34,228,255,0.7)]">
          RECENTLY ADDED
        </span>
        <h2 className="font-exo m-0 line-clamp-2 text-[46px] font-black leading-[1.02] text-white [text-shadow:0_0_24px_rgba(255,46,154,0.55)]">
          {first.title}
        </h2>
        <p className="m-0 text-[15px] text-soft">{info}</p>
        <div className="mt-2 flex flex-wrap gap-3">
          <Link to={`/game/${first.id}`} className={btnClass("primary", "lg")}>
            View game
          </Link>
          <Link
            to={`/game/${first.id}`}
            className={btnClass("ghost", "lg", "!border-white/30 !bg-white/10 !text-white")}
          >
            <Icon d={ICONS.download} size={16} />
            Download
          </Link>
        </div>
      </div>
    </section>
  );
}

export default function Store() {
  const [params, setParams] = useSearchParams();
  const q = params.get("q") ?? "";
  const sortParam = params.get("sort");
  const sort: GameSort = sortParam === "newest" || sortParam === "size" || sortParam === "rating" ? sortParam : "name";

  const [input, setInput] = useState(q);
  useEffect(() => setInput(q), [q]);
  useEffect(() => {
    const t = setTimeout(() => {
      if (input.trim() === q) return;
      setParams(
        (p) => {
          const n = new URLSearchParams(p);
          if (input.trim()) n.set("q", input.trim());
          else n.delete("q");
          return n;
        },
        { replace: true },
      );
    }, 250);
    return () => clearTimeout(t);
  }, [input, q, setParams]);

  const setSort = (s: GameSort) =>
    setParams(
      (p) => {
        const n = new URLSearchParams(p);
        if (s === "name") n.delete("sort");
        else n.set("sort", s);
        return n;
      },
      { replace: true },
    );

  const genre = params.get("genre") || null;
  const setGenre = (g: string) =>
    setParams(
      (p) => {
        const n = new URLSearchParams(p);
        if (g) n.set("genre", g);
        else n.delete("genre");
        return n;
      },
      { replace: true },
    );
  const genres = useGenres();
  const enrich = useEnrichStore((s) => s.progress);

  const status = useCatalogStatus();
  const baseUrl = useSettings().data?.server_base_url ?? "";
  const sync = useSyncCatalog();
  const progress = useSyncStore((s) => s.progress);
  const syncing = sync.isPending || !!status.data?.syncing;
  const games = useGames(q, sort, genre);
  const { fetchNextPage, hasNextPage, isFetchingNextPage } = games;

  const items = useMemo(() => games.data?.pages.flatMap((p) => p.items) ?? [], [games.data]);
  const total = games.data?.pages[0]?.total ?? 0;

  const sentinel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting && hasNextPage && !isFetchingNextPage) fetchNextPage();
      },
      { rootMargin: "600px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [fetchNextPage, hasNextPage, isFetchingNextPage, items.length]);

  const [dismissedAt, setDismissedAt] = useState<number | null>(null);
  const lastErr = status.data?.last_sync_error ?? null;
  const showBanner = !!lastErr && dismissedAt !== (status.data?.last_sync_attempt_at ?? 0) && !neverSyncedRaw(status.data);
  const neverSynced = status.data != null && status.data.last_sync_at == null && status.data.games === 0;
  const pct = progress && progress.total > 0 ? Math.min(100, (progress.done / progress.total) * 100) : null;

  return (
    <div className="flex flex-col gap-[26px] px-10 pb-12 pt-[30px]">
      <header className="flex flex-wrap items-center gap-3.5">
        <div className="mr-3">
          <PageTitle>Store</PageTitle>
        </div>
        <label className="relative block min-w-[240px] flex-1">
          <Icon d={ICONS.search} size={18} className="absolute left-3.5 top-[13px] text-muted" />
          <input
            id="store-search"
            type="search"
            aria-label="Search games"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={
              status.data && status.data.games > 0
                ? `Search ${status.data.games.toLocaleString()} games…`
                : "Search games…"
            }
            className="h-11 w-full rounded-[10px] border border-line-strong/75 bg-panel pl-[42px] pr-3.5 text-[15px] text-ink outline-none transition focus:border-neon-cyan"
          />
        </label>
        <Button variant="cyan" onClick={() => sync.mutate()} disabled={syncing}>
          {syncing ? <Spinner /> : <Icon d={ICONS.refresh} size={16} />}
          Refresh catalogue
        </Button>
      </header>

      {showBanner && (
        <div className="-mt-2 flex flex-wrap items-center gap-3 rounded-[10px] border border-gold/40 bg-gold/10 px-4 py-2 text-sm text-gold">
          <span className="min-w-0 flex-1 break-words">
            Couldn't reach the game server — showing the saved catalogue. {lastErr}
          </span>
          <Button variant="ghost" onClick={() => sync.mutate()} disabled={syncing}>
            Try again
          </Button>
          <button
            onClick={() => setDismissedAt(status.data?.last_sync_attempt_at ?? 0)}
            aria-label="Dismiss"
            className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-gold/70 hover:text-gold"
          >
            ✕
          </button>
        </div>
      )}

      <div className="-mt-2.5 flex flex-wrap items-center justify-between gap-3">
        <p className="m-0 text-sm text-muted">
          {status.data ? (
            status.data.last_sync_at != null ? (
              <>
                <strong className="font-semibold text-ink">{status.data.games.toLocaleString()}</strong> games ·{" "}
                <strong className="font-semibold text-ink">{status.data.releases.toLocaleString()}</strong> releases
                · last synced {formatRelativeTime(status.data.last_sync_at)}
              </>
            ) : (
              "Never synced"
            )
          ) : (
            " "
          )}
        </p>
        {enrich && enrich.total > 0 && (
          <div className="flex items-center gap-2.5 text-[13px] text-muted">
            <span>Fetching game info</span>
            <ProgressBar pct={(enrich.done / enrich.total) * 100} height={4} className="w-[140px]" />
            <span className="font-mono text-ink">
              {enrich.done.toLocaleString()} / {enrich.total.toLocaleString()}
            </span>
          </div>
        )}
      </div>

      {syncing && (
        <div className="-mt-2">
          <ProgressBar pct={pct ?? 33} height={4} className={pct == null ? "animate-pulse" : ""} />
          <p className="mt-1 text-xs text-muted">{progress?.stage ?? "Starting sync…"}</p>
        </div>
      )}
      {sync.error && !syncing && (
        <p className="m-0 text-sm text-pink-light">Sync failed: {String(sync.error)}</p>
      )}

      {!q && !genre && items.length > 0 && <Featured />}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="group" aria-label="Genre" className="flex flex-wrap gap-2">
          {[{ v: "", l: "All genres" }, ...(genre && !(genres.data ?? []).includes(genre) ? [{ v: genre, l: genre }] : []), ...(genres.data ?? []).map((g) => ({ v: g, l: g }))].map((g) => {
            const on = (genre ?? "") === g.v;
            return (
              <button
                key={g.v}
                type="button"
                aria-pressed={on}
                onClick={() => setGenre(g.v)}
                className={`min-h-10 cursor-pointer rounded-full border px-4 text-sm font-semibold transition ${
                  on
                    ? "border-neon-pink bg-neon-pink/15 text-white shadow-[0_0_16px_rgba(255,46,154,0.35)]"
                    : "border-neon-purple/30 bg-panel text-muted hover:border-neon-cyan/60 hover:text-white"
                }`}
              >
                {g.l}
              </button>
            );
          })}
        </div>
        <label className="relative block">
          <select
            aria-label="Sort by"
            value={sort}
            onChange={(e) => setSort(e.target.value as GameSort)}
            className={`${selectCls} !h-10 !w-auto bg-panel`}
          >
            {SORTS.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
          <ChevronDown className="right-3.5 top-[13px]" />
        </label>
      </div>

      {games.error ? (
        <p className="mt-16 text-center text-pink-light">{String(games.error)}</p>
      ) : games.isLoading ? (
        <p className="mt-16 text-center text-muted">Loading…</p>
      ) : items.length === 0 ? (
        q ? (
          <p className="mt-16 text-center text-muted">No games match '{q}'</p>
        ) : neverSynced ? (
          <div className="mt-16 flex flex-col items-center gap-4 text-center">
            <p className="font-exo m-0 text-2xl font-extrabold text-ink">Your catalogue is empty</p>
            {lastErr && (
              <p className="max-w-md text-sm text-muted">
                Couldn't reach the game server{baseUrl ? ` at ${baseUrl}` : ""}. It must be reachable on the ISP
                network — check your connection, then try again. <span className="text-pink-light">{lastErr}</span>
              </p>
            )}
            <Button variant="primary" size="lg" onClick={() => sync.mutate()} disabled={syncing}>
              {syncing && <Spinner />}
              Sync catalogue
            </Button>
          </div>
        ) : (
          <p className="mt-16 text-center text-muted">No games found</p>
        )
      ) : (
        <>
          {q && <p className="m-0 text-sm text-muted">{total.toLocaleString()} results</p>}
          <div className="grid grid-cols-[repeat(auto-fill,minmax(168px,1fr))] gap-x-5 gap-y-[26px]">
            {items.map((g) => (
              <GameCard key={g.id} game={g} />
            ))}
          </div>
          <div ref={sentinel} className="h-10" />
          {isFetchingNextPage && <p className="pb-4 text-center text-xs text-muted">Loading more…</p>}
        </>
      )}
    </div>
  );
}

function neverSyncedRaw(s: { last_sync_at: number | null; games: number } | undefined) {
  return !!s && s.last_sync_at == null && s.games === 0;
}
