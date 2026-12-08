import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import CoverImage from "../components/CoverImage";
import PlayStatusEditor, { PLAY_STATUSES, PlayStatusChip } from "../components/PlayStatusEditor";
import { Icon, PageTitle, Panel, ProgressBar, StatTile, btnClass } from "../components/ui";
import { useUserGames, type PlayStatus, type UserGameItem } from "../lib/api";
import { cachedImage } from "../lib/format";
import { JACK_OF_ALL, computePersonality } from "../lib/personality";

type Tab = "all" | PlayStatus;
type SortKey = "title" | "score" | "hours" | "updated";

const SORTS: { key: SortKey; label: string }[] = [
  { key: "title", label: "Title" },
  { key: "score", label: "Score" },
  { key: "hours", label: "Hours" },
  { key: "updated", label: "Updated" },
];

function PersonalityCard({ items }: { items: UserGameItem[] }) {
  const p = useMemo(
    () =>
      computePersonality(
        items.map((i) => ({
          title: i.game.title,
          genres: i.game.genres,
          play_status: i.entry.play_status!,
          score: i.entry.score,
        })),
      ),
    [items],
  );
  const shown = p.isJack ? JACK_OF_ALL : p.primary;
  if (!shown) {
    return (
      <Panel className="flex items-center gap-5">
        <span className="text-5xl" aria-hidden>
          🎮
        </span>
        <div>
          <div className="text-xs font-bold tracking-[3px] text-neon-cyan">YOUR GAMER PERSONALITY</div>
          <h2 className="font-exo m-0 text-3xl font-black text-ink">Newcomer</h2>
          <p className="m-0 mt-1 text-sm text-muted">
            Mark games as Playing, Completed, On Hold or Dropped to reveal your gamer type.
          </p>
        </div>
      </Panel>
    );
  }
  const color = shown.color;
  return (
    <section
      className="relative overflow-hidden rounded-2xl border p-7"
      style={{
        borderColor: `${color}80`,
        background: `linear-gradient(135deg, ${color}26, rgba(16,13,34,0.9) 45%)`,
        boxShadow: `0 0 40px ${color}33`,
      }}
    >
      <div className="flex flex-wrap items-center gap-7">
        <div
          className="flex h-[120px] w-[120px] shrink-0 items-center justify-center rounded-full border text-[64px]"
          style={{ borderColor: `${color}80`, background: `${color}1f`, boxShadow: `0 0 36px ${color}66` }}
          aria-hidden
        >
          {shown.emoji}
        </div>
        <div className="flex min-w-0 flex-[1_1_260px] flex-col gap-1.5">
          <span className="text-xs font-bold tracking-[3px]" style={{ color }}>
            YOUR GAMER PERSONALITY
          </span>
          <h2
            className="font-exo m-0 text-[44px] font-black leading-[1.02] text-white"
            style={{ textShadow: `0 0 26px ${color}99` }}
          >
            {p.title}
          </h2>
          {p.subtitle && !p.isJack && <p className="m-0 text-base font-semibold text-soft">{p.subtitle}</p>}
          <p className="m-0 text-sm text-muted">{shown.tagline}</p>
          <p className="m-0 mt-1 text-xs text-faint">
            Based on {p.gamesCounted} {p.gamesCounted === 1 ? "game" : "games"}
          </p>
        </div>
        <ul className="m-0 flex min-w-[260px] flex-[1_1_300px] list-none flex-col gap-2.5 p-0">
          {p.breakdown.slice(0, 5).map((b) => (
            <li key={b.archetype.id} className="flex items-center gap-3 text-[13px]">
              <span className="w-[140px] shrink-0 truncate text-soft">
                <span aria-hidden>{b.archetype.emoji}</span> {b.archetype.name}
              </span>
              <ProgressBar
                className="flex-1"
                height={7}
                stripes={[{ pct: b.share * 100, color: b.archetype.color }]}
              />
              <span className="w-10 shrink-0 text-right font-mono text-muted">{Math.round(b.share * 100)}%</span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function fmtHours(h: number): string {
  return Number.isInteger(h) ? String(h) : h.toFixed(1);
}

export default function Played() {
  const played = useUserGames("played");
  const [tab, setTab] = useState<Tab>("all");
  const [sort, setSort] = useState<SortKey>("updated");
  const [dir, setDir] = useState<1 | -1>(-1);
  const [editing, setEditing] = useState<UserGameItem | null>(null);

  const all = useMemo(() => (played.data ?? []).filter((i) => i.entry.play_status), [played.data]);

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: all.length };
    for (const i of all) c[i.entry.play_status!] = (c[i.entry.play_status!] ?? 0) + 1;
    return c;
  }, [all]);

  const stats = useMemo(() => {
    const scores = all.map((i) => i.entry.score).filter((s): s is number => s != null);
    return {
      mean: scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : null,
      hours: all.reduce((a, i) => a + (i.entry.hours ?? 0), 0),
    };
  }, [all]);

  const rows = useMemo(() => {
    const list = tab === "all" ? [...all] : all.filter((i) => i.entry.play_status === tab);
    const val = (i: UserGameItem): string | number | null =>
      sort === "title"
        ? i.game.title.toLowerCase()
        : sort === "score"
          ? i.entry.score
          : sort === "hours"
            ? i.entry.hours
            : i.entry.updated_at;
    list.sort((a, b) => {
      const x = val(a);
      const y = val(b);
      if (x == null && y == null) return 0;
      if (x == null) return 1; // missing values always last
      if (y == null) return -1;
      return (x < y ? -1 : x > y ? 1 : 0) * dir;
    });
    return list;
  }, [all, tab, sort, dir]);

  const onSort = (k: SortKey) => {
    if (k === sort) setDir((d) => (d === 1 ? -1 : 1));
    else {
      setSort(k);
      setDir(k === "title" ? 1 : -1);
    }
  };

  const tabs: { value: Tab; label: string }[] = [
    { value: "all", label: "All" },
    ...PLAY_STATUSES.map((s) => ({ value: s.value as Tab, label: s.label })),
  ];

  return (
    <div className="flex flex-col gap-[26px] px-10 pb-12 pt-[30px]">
      <PageTitle>My Played Games</PageTitle>

      {played.error ? (
        <p className="mt-16 text-center text-pink-light">{String(played.error)}</p>
      ) : played.isLoading ? (
        <p className="mt-16 text-center text-muted">Loading…</p>
      ) : all.length === 0 ? (
        <div className="mt-10 flex flex-col items-center gap-4 text-center">
          <p className="font-exo m-0 text-2xl font-extrabold text-ink">Nothing tracked yet</p>
          <p className="m-0 max-w-md text-sm text-muted">
            Open any game and press Track to set a status, score and hours. Your list and gamer personality will
            show up here.
          </p>
          <Link to="/" className={btnClass("primary", "lg")}>
            Browse the store
          </Link>
        </div>
      ) : (
        <>
          <PersonalityCard items={all} />

          <div className="flex flex-wrap gap-3.5">
            <StatTile label="Total" value={all.length} tone="cyan" />
            {PLAY_STATUSES.map((s) => (
              <StatTile key={s.value} label={s.label} value={counts[s.value] ?? 0} />
            ))}
            <StatTile label="Mean score" value={stats.mean != null ? stats.mean.toFixed(2) : "—"} tone="gold" />
            <StatTile label="Total hours" value={fmtHours(stats.hours)} tone="violet" />
          </div>

          <div role="tablist" aria-label="Status" className="flex flex-wrap gap-2">
            {tabs.map((t) => {
              const on = tab === t.value;
              return (
                <button
                  key={t.value}
                  type="button"
                  role="tab"
                  aria-selected={on}
                  onClick={() => setTab(t.value)}
                  className={`min-h-10 cursor-pointer rounded-full border px-4 text-sm font-semibold transition ${
                    on
                      ? "border-neon-pink bg-neon-pink/15 text-white shadow-[0_0_16px_rgba(255,46,154,0.35)]"
                      : "border-neon-purple/30 bg-panel text-muted hover:border-neon-cyan/60 hover:text-white"
                  }`}
                >
                  {t.label} <span className="ml-1 text-xs opacity-70">{counts[t.value] ?? 0}</span>
                </button>
              );
            })}
          </div>

          <div className="overflow-x-auto rounded-2xl border border-line bg-panel">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b border-line text-left text-[11px] font-bold uppercase tracking-[1.5px] text-muted">
                  <th className="w-12 px-4 py-3">#</th>
                  <th className="w-16 py-3" aria-label="Cover" />
                  {SORTS.slice(0, 1).map((s) => (
                    <SortHead key={s.key} s={s} sort={sort} dir={dir} onSort={onSort} />
                  ))}
                  <th className="px-3 py-3">Status</th>
                  {SORTS.slice(1, 3).map((s) => (
                    <SortHead key={s.key} s={s} sort={sort} dir={dir} onSort={onSort} />
                  ))}
                  <th className="px-3 py-3">Started</th>
                  <th className="px-3 py-3">Finished</th>
                  <SortHead s={SORTS[3]} sort={sort} dir={dir} onSort={onSort} />
                  <th className="w-14 px-3 py-3" aria-label="Edit" />
                </tr>
              </thead>
              <tbody>
                {rows.map((i, idx) => (
                  <tr key={i.game.id} className="border-b border-line/60 last:border-0 hover:bg-neon-purple/5">
                    <td className="px-4 py-2.5 font-mono text-muted">{idx + 1}</td>
                    <td className="py-2.5">
                      <div className="w-10">
                        <CoverImage
                          src={cachedImage(i.game.cover_url)}
                          title={i.game.title}
                          textClass="text-xs"
                          className="!rounded-md"
                        />
                      </div>
                    </td>
                    <td className="max-w-[320px] px-3 py-2.5">
                      <Link
                        to={`/game/${i.game.id}`}
                        className="block truncate font-semibold text-ink no-underline hover:text-neon-cyan"
                        title={i.game.title}
                      >
                        {i.game.title}
                      </Link>
                    </td>
                    <td className="px-3 py-2.5">
                      <PlayStatusChip status={i.entry.play_status!} />
                    </td>
                    <td className="px-3 py-2.5 font-bold text-gold">
                      {i.entry.score != null ? `★ ${i.entry.score}` : <span className="text-faint">—</span>}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-soft">
                      {i.entry.hours != null ? fmtHours(i.entry.hours) : <span className="text-faint">—</span>}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-muted">{i.entry.started_at ?? "—"}</td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-muted">{i.entry.finished_at ?? "—"}</td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-muted">
                      {new Date(i.entry.updated_at).toLocaleDateString()}
                    </td>
                    <td className="px-3 py-2.5">
                      <button
                        type="button"
                        onClick={() => setEditing(i)}
                        aria-label={`Edit ${i.game.title}`}
                        className="inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-[10px] text-muted transition hover:bg-white/5 hover:text-neon-cyan"
                      >
                        <Icon d={["M4 20h4L19 9l-4-4L4 16z", "M13.5 6.5l4 4"]} size={17} />
                      </button>
                    </td>
                  </tr>
                ))}
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={10} className="px-4 py-10 text-center text-muted">
                      No games with this status
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}

      {editing && (
        <PlayStatusEditor
          gameId={editing.game.id}
          title={editing.game.title}
          entry={editing.entry}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

function SortHead({
  s,
  sort,
  dir,
  onSort,
}: {
  s: { key: SortKey; label: string };
  sort: SortKey;
  dir: 1 | -1;
  onSort: (k: SortKey) => void;
}) {
  const on = sort === s.key;
  return (
    <th className="px-3 py-3" aria-sort={on ? (dir === 1 ? "ascending" : "descending") : "none"}>
      <button
        type="button"
        onClick={() => onSort(s.key)}
        className={`inline-flex cursor-pointer items-center gap-1 text-[11px] font-bold uppercase tracking-[1.5px] hover:text-white ${
          on ? "text-neon-cyan" : "text-muted"
        }`}
      >
        {s.label}
        {on && <span aria-hidden>{dir === 1 ? "▲" : "▼"}</span>}
      </button>
    </th>
  );
}
