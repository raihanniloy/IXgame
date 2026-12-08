import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useEnrichStatus, useSearchMetadata, useSetMetadataMatch } from "../lib/api";
import { rawgThumb } from "../lib/format";

export default function MetadataMatchDialog({
  gameId,
  title,
  onClose,
}: {
  gameId: number;
  title: string;
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const [query, setQuery] = useState(title);
  const source = useEnrichStatus().data?.source ?? "steam";
  const search = useSearchMetadata();
  const setMatch = useSetMetadataMatch();

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (query.trim()) search.mutate(query.trim());
  };
  const choose = (sourceId: number | null) =>
    setMatch.mutate({ gameId, sourceId }, { onSuccess: onClose });

  const searchErr = search.error ? String(search.error) : null;
  const keyMissing = source === "rawg" && !!searchErr && /key/i.test(searchErr);
  const err = searchErr ?? (setMatch.error ? String(setMatch.error) : null);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-6"
      role="dialog"
      aria-modal="true"
      onClick={onClose}
    >
      <div
        className="flex max-h-full w-full max-w-xl flex-col rounded-lg border border-line bg-panel p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="text-lg font-semibold text-zinc-100">Find game info</h2>
        <p className="mt-1 text-xs text-zinc-500">
          Searching {source === "rawg" ? "RAWG" : "Steam"}
        </p>
        <p className="truncate text-xs text-zinc-600">{title}</p>

        <form onSubmit={submit} className="mt-4 flex gap-2">
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="w-full rounded-md border border-line bg-app px-3 py-2 text-sm outline-none focus:border-accent"
          />
          <button
            type="submit"
            disabled={search.isPending || !query.trim()}
            className="shrink-0 rounded-md bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50"
          >
            {search.isPending ? "Searching…" : "Search"}
          </button>
        </form>

        {err && (
          <p className="mt-3 break-words text-xs text-red-400">
            {err}
            {keyMissing && (
              <>
                {" "}
                <button
                  onClick={() => {
                    onClose();
                    navigate("/settings");
                  }}
                  className="text-accent hover:underline"
                >
                  Open settings
                </button>
              </>
            )}
          </p>
        )}

        <div className="mt-4 min-h-0 flex-1 space-y-2 overflow-y-auto">
          {search.data?.length === 0 && <p className="text-sm text-zinc-500">No results.</p>}
          {search.data?.map((c) => (
            <div
              key={c.id}
              className="flex items-center gap-3 rounded-md border border-line bg-app p-2"
            >
              <div className="h-12 w-20 shrink-0 overflow-hidden rounded bg-white/5">
                {c.background_image && (
                  <img
                    src={rawgThumb(c.background_image, 200)}
                    alt=""
                    loading="lazy"
                    className="h-full w-full object-cover"
                  />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm text-zinc-100">{c.name}</div>
                <div className="text-xs text-zinc-500">
                  {c.released ? c.released.slice(0, 4) : "—"}
                  {c.rating != null && c.rating > 0 && (
                    <span className="text-amber-300"> · ★ {c.rating.toFixed(1)}</span>
                  )}
                </div>
              </div>
              <button
                onClick={() => choose(c.id)}
                disabled={setMatch.isPending}
                className="shrink-0 rounded-md border border-line bg-white/5 px-3 py-1.5 text-sm text-zinc-200 hover:bg-white/10 disabled:opacity-50"
              >
                Use this
              </button>
            </div>
          ))}
        </div>

        <div className="mt-5 flex justify-between gap-3">
          <button
            onClick={() => choose(null)}
            disabled={setMatch.isPending}
            className="rounded-md border border-line bg-white/5 px-4 py-2 text-sm text-zinc-200 hover:bg-white/10 disabled:opacity-50"
          >
            No match / clear info
          </button>
          <button
            onClick={onClose}
            className="rounded-md border border-line bg-white/5 px-4 py-2 text-sm text-zinc-200 hover:bg-white/10"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
