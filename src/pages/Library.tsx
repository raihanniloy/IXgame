import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import GameCard from "../components/GameCard";
import { ICONS, Icon, PageTitle, btnClass } from "../components/ui";
import { useUserGames } from "../lib/api";

type Chip = "all" | "favorites" | "downloaded";
const CHIPS: { value: Chip; label: string }[] = [
  { value: "all", label: "All" },
  { value: "favorites", label: "Favorites" },
  { value: "downloaded", label: "Downloaded" },
];

export default function Library() {
  const library = useUserGames("library");
  const [chip, setChip] = useState<Chip>("all");
  const [q, setQ] = useState("");

  const all = library.data ?? [];
  const items = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return all
      .filter((i) => (chip === "favorites" ? i.entry.favorite : chip === "downloaded" ? i.downloaded : true))
      .filter((i) => !needle || i.game.title.toLowerCase().includes(needle))
      .sort((a, b) => a.game.title.localeCompare(b.game.title));
  }, [all, chip, q]);

  return (
    <div className="flex flex-col gap-[26px] px-10 pb-12 pt-[30px]">
      <header className="flex flex-wrap items-center gap-3.5">
        <div className="mr-3">
          <PageTitle>Library</PageTitle>
        </div>
        <label className="relative block min-w-[240px] flex-1">
          <Icon d={ICONS.search} size={18} className="absolute left-3.5 top-[13px] text-muted" />
          <input
            type="search"
            aria-label="Search library"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search your library…"
            className="h-11 w-full rounded-[10px] border border-line-strong/75 bg-panel pl-[42px] pr-3.5 text-[15px] text-ink outline-none transition focus:border-neon-cyan"
          />
        </label>
      </header>

      <div role="group" aria-label="Filter" className="flex flex-wrap gap-2">
        {CHIPS.map((c) => {
          const on = chip === c.value;
          return (
            <button
              key={c.value}
              type="button"
              aria-pressed={on}
              onClick={() => setChip(c.value)}
              className={`min-h-10 cursor-pointer rounded-full border px-4 text-sm font-semibold transition ${
                on
                  ? "border-neon-pink bg-neon-pink/15 text-white shadow-[0_0_16px_rgba(255,46,154,0.35)]"
                  : "border-neon-purple/30 bg-panel text-muted hover:border-neon-cyan/60 hover:text-white"
              }`}
            >
              {c.label}
            </button>
          );
        })}
      </div>

      {library.error ? (
        <p className="mt-16 text-center text-pink-light">{String(library.error)}</p>
      ) : library.isLoading ? (
        <p className="mt-16 text-center text-muted">Loading…</p>
      ) : items.length === 0 ? (
        <div className="mt-16 flex flex-col items-center gap-4 text-center">
          {all.length === 0 ? (
            <>
              <p className="font-exo m-0 text-2xl font-extrabold text-ink">Your library is empty</p>
              <p className="m-0 max-w-md text-sm text-muted">
                Add games from the store with the Library button, or download one and it will show up here
                automatically.
              </p>
              <Link to="/" className={btnClass("primary", "lg")}>
                Browse the store
              </Link>
            </>
          ) : (
            <p className="m-0 text-muted">No games match this filter</p>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(168px,1fr))] gap-x-5 gap-y-[26px]">
          {items.map((i) => (
            <GameCard key={i.game.id} game={i.game} />
          ))}
        </div>
      )}
    </div>
  );
}
