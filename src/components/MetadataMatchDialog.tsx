import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useEnrichStatus, useSearchMetadata, useSetMetadataMatch } from "../lib/api";
import { rawgThumb } from "../lib/format";
import { Button, Modal, inputCls } from "./ui";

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
    <Modal
      title="Find game info"
      labelId="mm-title"
      onClose={onClose}
      width="max-w-xl"
      subtitle={`Searching ${source === "rawg" ? "RAWG" : "Steam"} · ${title}`}
    >
      <form onSubmit={submit} className="flex gap-2.5">
        <input
          autoFocus
          aria-label="Search query"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className={inputCls}
        />
        <Button type="submit" variant="primary" disabled={search.isPending || !query.trim()}>
          {search.isPending ? "Searching…" : "Search"}
        </Button>
      </form>

      {err && (
        <p className="m-0 break-words text-xs text-pink-light">
          {err}
          {keyMissing && (
            <>
              {" "}
              <button
                onClick={() => {
                  onClose();
                  navigate("/settings");
                }}
                className="text-neon-cyan hover:underline"
              >
                Open settings
              </button>
            </>
          )}
        </p>
      )}

      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto">
        {search.data?.length === 0 && <p className="m-0 text-sm text-muted">No results.</p>}
        {search.data?.map((c) => (
          <div
            key={c.id}
            className="flex items-center gap-3 rounded-[10px] border border-line bg-field p-2"
          >
            <div className="h-12 w-20 shrink-0 overflow-hidden rounded-md bg-white/5">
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
              <div className="truncate text-sm font-semibold text-ink">{c.name}</div>
              <div className="text-xs text-muted">
                {c.released ? c.released.slice(0, 4) : "—"}
                {c.rating != null && c.rating > 0 && (
                  <span className="text-gold"> · ★ {c.rating.toFixed(1)}</span>
                )}
              </div>
            </div>
            <Button variant="cyan" onClick={() => choose(c.id)} disabled={setMatch.isPending}>
              Use this
            </Button>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap justify-between gap-3">
        <Button onClick={() => choose(null)} disabled={setMatch.isPending}>
          No match / clear info
        </Button>
        <Button onClick={onClose}>Cancel</Button>
      </div>
    </Modal>
  );
}
