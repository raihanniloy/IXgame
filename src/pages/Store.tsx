import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import GameCard from "../components/GameCard";
import {
  useCatalogStatus,
  useGames,
  useGenres,
  useSettings,
  useSyncCatalog,
  type GameSort,
} from "../lib/api";
import { formatRelativeTime } from "../lib/format";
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
    <span className="inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/30 border-t-white" />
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
    <div className="p-8">
      <header className="flex flex-wrap items-center gap-3">
        <h1 className="mr-2 text-2xl font-semibold">Store</h1>
        <input
          id="store-search"
          type="search"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Search games"
          className="w-full max-w-md flex-1 rounded-md border border-line bg-panel px-3 py-2 text-sm outline-none focus:border-accent"
        />
        <select
          value={sort}
          onChange={(e) => setSort(e.target.value as GameSort)}
          className="rounded-md border border-line bg-panel px-3 py-2 text-sm outline-none focus:border-accent"
        >
          {SORTS.map((s) => (
            <option key={s.value} value={s.value}>
              {s.label}
            </option>
          ))}
        </select>
        <select
          value={genre ?? ""}
          onChange={(e) => setGenre(e.target.value)}
          className="rounded-md border border-line bg-panel px-3 py-2 text-sm outline-none focus:border-accent"
        >
          <option value="">All genres</option>
          {genre && !(genres.data ?? []).includes(genre) && <option value={genre}>{genre}</option>}
          {(genres.data ?? []).map((g) => (
            <option key={g} value={g}>
              {g}
            </option>
          ))}
        </select>
        <button
          onClick={() => sync.mutate()}
          disabled={syncing}
          className="flex items-center gap-2 rounded-md bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
        >
          {syncing && <Spinner />}
          Refresh catalogue
        </button>
      </header>

      {showBanner && (
        <div className="mt-3 flex flex-wrap items-center gap-3 rounded-md border border-amber-500/40 bg-amber-500/10 px-4 py-2 text-sm text-amber-200">
          <span className="min-w-0 flex-1 break-words">
            Couldn't reach the game server — showing the saved catalogue. {lastErr}
          </span>
          <button
            onClick={() => sync.mutate()}
            disabled={syncing}
            className="rounded-md border border-amber-500/40 px-3 py-1 hover:bg-amber-500/20 disabled:opacity-50"
          >
            Try again
          </button>
          <button
            onClick={() => setDismissedAt(status.data?.last_sync_attempt_at ?? 0)}
            aria-label="Dismiss"
            className="text-amber-300/70 hover:text-amber-100"
          >
            ✕
          </button>
        </div>
      )}

      <p className="mt-3 text-xs text-zinc-500">
        {status.data
          ? status.data.last_sync_at != null
            ? `${status.data.games.toLocaleString()} games · ${status.data.releases.toLocaleString()} releases · last synced ${formatRelativeTime(status.data.last_sync_at)}`
            : "Never synced"
          : " "}
      </p>

      {enrich && enrich.total > 0 && (
        <p className="mt-1 text-xs text-zinc-500">
          Fetching game info… {enrich.done.toLocaleString()} / {enrich.total.toLocaleString()}
        </p>
      )}

      {syncing && (
        <div className="mt-3">
          <div className="h-1 overflow-hidden rounded bg-white/10">
            <div
              className={`h-full bg-accent transition-all ${pct == null ? "w-1/3 animate-pulse" : ""}`}
              style={pct != null ? { width: `${pct}%` } : undefined}
            />
          </div>
          <p className="mt-1 text-xs text-zinc-400">{progress?.stage ?? "Starting sync…"}</p>
        </div>
      )}
      {sync.error && !syncing && (
        <p className="mt-3 text-sm text-red-400">Sync failed: {String(sync.error)}</p>
      )}

      {games.error ? (
        <p className="mt-16 text-center text-red-400">{String(games.error)}</p>
      ) : games.isLoading ? (
        <p className="mt-16 text-center text-zinc-500">Loading…</p>
      ) : items.length === 0 ? (
        q ? (
          <p className="mt-16 text-center text-zinc-500">No games match '{q}'</p>
        ) : neverSynced ? (
          <div className="mt-24 flex flex-col items-center gap-4 text-center">
            <p className="text-lg text-zinc-400">Your catalogue is empty</p>
            {lastErr && (
              <p className="max-w-md text-sm text-zinc-500">
                Couldn't reach the game server{baseUrl ? ` at ${baseUrl}` : ""}. It must be reachable on the ISP
                network — check your connection, then try again. <span className="text-red-400">{lastErr}</span>
              </p>
            )}
            <button
              onClick={() => sync.mutate()}
              disabled={syncing}
              className="flex items-center gap-2 rounded-md bg-accent px-6 py-3 font-medium text-white hover:bg-accent-hover disabled:opacity-60"
            >
              {syncing && <Spinner />}
              Sync catalogue
            </button>
          </div>
        ) : (
          <p className="mt-16 text-center text-zinc-500">No games found</p>
        )
      ) : (
        <>
          <p className="mt-4 text-xs text-zinc-500">
            {q ? `${total.toLocaleString()} results` : ""}
          </p>
          <div className="mt-2 grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-5">
            {items.map((g) => (
              <GameCard key={g.id} game={g} />
            ))}
          </div>
          <div ref={sentinel} className="h-10" />
          {isFetchingNextPage && <p className="pb-4 text-center text-xs text-zinc-500">Loading more…</p>}
        </>
      )}
    </div>
  );
}

function neverSyncedRaw(s: { last_sync_at: number | null; games: number } | undefined) {
  return !!s && s.last_sync_at == null && s.games === 0;
}
