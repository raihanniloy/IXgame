import { useSetFavorite } from "../lib/api";

export function HeartIcon({ filled, size = 18 }: { filled: boolean; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={filled ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="shrink-0"
    >
      <path d="M12 21s-8-5.2-9.5-10A5 5 0 0 1 12 6.5 5 5 0 0 1 21.5 11C20 15.8 12 21 12 21z" />
    </svg>
  );
}

/** Heart toggle. `variant="overlay"` is the small round version used on cover art. */
export default function FavoriteButton({
  gameId,
  favorite,
  variant = "button",
  className = "",
}: {
  gameId: number;
  favorite: boolean;
  variant?: "button" | "overlay";
  className?: string;
}) {
  const set = useSetFavorite();
  const toggle = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!set.isPending) set.mutate({ gameId, value: !favorite });
  };
  const label = favorite ? "Remove from favorites" : "Add to favorites";
  if (variant === "overlay")
    return (
      <button
        type="button"
        onClick={toggle}
        aria-label={label}
        aria-pressed={favorite}
        title={label}
        className={`inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-full border bg-app/75 backdrop-blur-sm transition ${
          favorite
            ? "border-neon-pink/70 text-neon-pink opacity-100 shadow-[0_0_14px_rgba(255,46,154,0.5)]"
            : "border-white/25 text-white opacity-0 hover:text-neon-pink focus-visible:opacity-100 group-hover/card:opacity-100"
        } ${className}`}
      >
        <HeartIcon filled={favorite} size={17} />
      </button>
    );
  return (
    <button
      type="button"
      onClick={toggle}
      aria-pressed={favorite}
      disabled={set.isPending}
      className={`inline-flex min-h-[52px] cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-xl border px-5 text-[15px] font-bold transition disabled:cursor-not-allowed disabled:opacity-60 ${
        favorite
          ? "border-neon-pink/60 bg-neon-pink/15 text-pink-light shadow-[0_0_18px_rgba(255,46,154,0.3)]"
          : "border-line-strong bg-transparent text-soft hover:border-neon-pink/60 hover:text-white"
      } ${className}`}
    >
      <HeartIcon filled={favorite} />
      {favorite ? "Favorited" : "Favorite"}
    </button>
  );
}
