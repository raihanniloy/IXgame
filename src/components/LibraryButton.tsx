import { Icon } from "./ui";
import { useSetLibrary } from "../lib/api";

export default function LibraryButton({
  gameId,
  inLibrary,
  className = "",
}: {
  gameId: number;
  inLibrary: boolean;
  className?: string;
}) {
  const set = useSetLibrary();
  return (
    <button
      type="button"
      aria-pressed={inLibrary}
      disabled={set.isPending}
      onClick={() => set.mutate({ gameId, value: !inLibrary })}
      className={`inline-flex min-h-[52px] cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-xl border px-5 text-[15px] font-bold transition disabled:cursor-not-allowed disabled:opacity-60 ${
        inLibrary
          ? "border-neon-cyan/65 bg-neon-cyan/10 text-neon-cyan shadow-glow-cyan hover:bg-neon-cyan/20"
          : "border-line-strong bg-transparent text-soft hover:border-neon-cyan/70 hover:text-white"
      } ${className}`}
    >
      {inLibrary ? (
        <Icon d={["M5 12.5l4.5 4.5L19 7.5"]} size={18} stroke={2.4} />
      ) : (
        <Icon d={["M12 5v14M5 12h14"]} size={18} stroke={2.4} />
      )}
      {inLibrary ? "In Library" : "Library"}
    </button>
  );
}
