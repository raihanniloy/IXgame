import { useState } from "react";
import PlayStatusEditor, { PlayStatusChip } from "./PlayStatusEditor";
import { Icon } from "./ui";
import type { UserGame } from "../lib/api";

/** "Track" control: shows the current play status and opens the editor. */
export default function TrackButton({
  gameId,
  title,
  entry,
}: {
  gameId: number;
  title: string;
  entry: UserGame | null | undefined;
}) {
  const [open, setOpen] = useState(false);
  const status = entry?.play_status ?? null;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex min-h-[52px] cursor-pointer items-center justify-center gap-2.5 whitespace-nowrap rounded-xl border border-line-strong bg-transparent px-5 text-[15px] font-bold text-soft transition hover:border-neon-purple hover:text-white"
      >
        <Icon d={["M4 20h4L19 9l-4-4L4 16z", "M13.5 6.5l4 4"]} size={18} stroke={2} />
        {status ? (
          <>
            <PlayStatusChip status={status} />
            {entry?.score != null && <span className="font-extrabold text-gold">★ {entry.score}</span>}
          </>
        ) : (
          "Track"
        )}
      </button>
      {open && <PlayStatusEditor gameId={gameId} title={title} entry={entry} onClose={() => setOpen(false)} />}
    </>
  );
}
