import { Link } from "react-router-dom";
import type { GameCard as GameCardData } from "../lib/api";
import CoverImage from "./CoverImage";
import { cachedImage, formatBytes } from "../lib/format";

export default function GameCard({ game }: { game: GameCardData }) {
  return (
    <Link
      to={`/game/${game.id}`}
      className="group block transition duration-150 hover:-translate-y-1 hover:brightness-110"
    >
      <CoverImage src={cachedImage(game.cover_url)} title={game.title} />
      <h3 className="mt-2 line-clamp-2 text-sm font-medium text-zinc-100">{game.title}</h3>
      <p className="mt-0.5 text-xs text-zinc-500">
        {formatBytes(game.max_size)}
        {game.release_count > 1 && ` · ${game.release_count} versions`}
      </p>
      {(game.rating != null || game.genres.length > 0) && (
        <div className="mt-0.5 flex items-center justify-between gap-2 text-xs">
          <span className="truncate text-zinc-500">{game.genres[0] ?? ""}</span>
          {game.rating != null && (
            <span className="shrink-0 text-amber-300">★ {game.rating.toFixed(1)}</span>
          )}
        </div>
      )}
      {game.repackers.length > 0 && (
        <div className="mt-1 flex flex-wrap gap-1">
          {game.repackers.slice(0, 2).map((r) => (
            <span key={r} className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-zinc-400">
              {r}
            </span>
          ))}
        </div>
      )}
    </Link>
  );
}
