import { Link } from "react-router-dom";
import type { GameCard as GameCardData } from "../lib/api";
import CoverImage from "./CoverImage";
import { Pill } from "./ui";
import FavoriteButton from "./FavoriteButton";
import { useIsFavorite } from "../lib/api";
import { cachedImage, formatBytes } from "../lib/format";

export default function GameCard({ game }: { game: GameCardData }) {
  const favorite = useIsFavorite(game.id);
  return (
    <Link
      to={`/game/${game.id}`}
      className="game-card group/card flex min-w-0 flex-col gap-2.5 rounded-xl text-ink no-underline"
    >
      <CoverImage
        src={cachedImage(game.cover_url)}
        title={game.title}
        showInitials={false}
        className="cover"
      >
        <div aria-hidden="true" className="scanlines pointer-events-none absolute inset-0" />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[linear-gradient(0deg,rgba(7,6,15,0.92)_0%,rgba(7,6,15,0.15)_55%,rgba(7,6,15,0)_100%)]"
        />
        <FavoriteButton gameId={game.id} favorite={favorite} variant="overlay" className="absolute left-2.5 top-2.5" />
        {game.release_count > 1 && (
          <span className="absolute right-2.5 top-2.5 rounded-md border border-neon-cyan/60 bg-app/75 px-2 py-1 text-[11px] font-bold text-neon-cyan">
            {game.release_count} versions
          </span>
        )}
        <span className="font-exo absolute inset-x-3 bottom-3 line-clamp-3 text-[19px] font-extrabold leading-[1.08] text-white [text-shadow:0_2px_12px_rgba(0,0,0,0.6)]">
          {game.title}
        </span>
      </CoverImage>
      <div className="flex min-w-0 flex-col gap-1.5">
        <span className="truncate text-[15px] font-semibold leading-snug" title={game.title}>
          {game.title}
        </span>
        <div className="flex items-center gap-2 text-[13px] text-muted">
          <span className="shrink-0">{formatBytes(game.max_size)}</span>
          {game.repackers.length > 0 && (
            <Pill tone="purple" className="min-w-0 truncate">
              {game.repackers[0]}
            </Pill>
          )}
          {game.rating != null && (
            <span className="ml-auto shrink-0 font-semibold text-gold">★ {game.rating.toFixed(1)}</span>
          )}
        </div>
      </div>
    </Link>
  );
}
