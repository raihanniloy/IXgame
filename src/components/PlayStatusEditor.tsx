import { useState } from "react";
import { Button, ChevronDown, Field, InfoNote, Modal, inputCls, selectCls } from "./ui";
import {
  useRemovePlayEntry,
  useSetPlayEntry,
  type PlayStatus,
  type UserGame,
} from "../lib/api";

export const PLAY_STATUSES: { value: PlayStatus; label: string; color: string }[] = [
  { value: "playing", label: "Playing", color: "#22e4ff" },
  { value: "completed", label: "Completed", color: "#3dffc5" },
  { value: "on_hold", label: "On Hold", color: "#ffd166" },
  { value: "dropped", label: "Dropped", color: "#ff6fb8" },
  { value: "plan_to_play", label: "Plan to Play", color: "#c99bff" },
];

export const statusMeta = (s: PlayStatus) => PLAY_STATUSES.find((x) => x.value === s)!;

export function PlayStatusChip({ status, className = "" }: { status: PlayStatus; className?: string }) {
  const m = statusMeta(status);
  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-1 text-xs font-bold ${className}`}
      style={{ color: m.color, borderColor: `${m.color}80`, background: `${m.color}1a` }}
    >
      <span className="h-1.5 w-1.5 rounded-full" style={{ background: m.color, boxShadow: `0 0 8px ${m.color}` }} />
      {m.label}
    </span>
  );
}

/** Modal to create / edit / remove a game's play-tracking entry. */
export default function PlayStatusEditor({
  gameId,
  title,
  entry,
  onClose,
}: {
  gameId: number;
  title: string;
  entry: UserGame | null | undefined;
  onClose: () => void;
}) {
  const [status, setStatus] = useState<PlayStatus>(entry?.play_status ?? "playing");
  const [score, setScore] = useState(entry?.score != null ? String(entry.score) : "");
  const [hours, setHours] = useState(entry?.hours != null ? String(entry.hours) : "");
  const [started, setStarted] = useState(entry?.started_at ?? "");
  const [finished, setFinished] = useState(entry?.finished_at ?? "");
  const [notes, setNotes] = useState(entry?.notes ?? "");
  const save = useSetPlayEntry();
  const remove = useRemovePlayEntry();
  const busy = save.isPending || remove.isPending;
  const hoursNum = hours.trim() === "" ? null : Number(hours);
  const hoursBad = hoursNum != null && (!Number.isFinite(hoursNum) || hoursNum < 0);
  const err = save.error ?? remove.error;

  const onSave = () => {
    if (hoursBad) return;
    save.mutate(
      {
        game_id: gameId,
        play_status: status,
        score: score ? Number(score) : null,
        hours: hoursNum,
        notes: notes.trim() || null,
        started_at: started || null,
        finished_at: finished || null,
      },
      { onSuccess: onClose },
    );
  };

  return (
    <Modal
      title="Track game"
      subtitle={title}
      onClose={onClose}
      labelId="play-editor-title"
      footer={
        <>
          {entry?.play_status && (
            <Button
              variant="danger"
              disabled={busy}
              onClick={() => remove.mutate({ gameId }, { onSuccess: onClose })}
              className="mr-auto"
            >
              Remove from list
            </Button>
          )}
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" onClick={onSave} disabled={busy || hoursBad}>
            {save.isPending ? "Saving…" : "Save"}
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-4">
        <Field label="Status" htmlFor="pe-status">
          <div className="relative">
            <select
              id="pe-status"
              className={selectCls}
              value={status}
              onChange={(e) => setStatus(e.target.value as PlayStatus)}
            >
              {PLAY_STATUSES.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
            <ChevronDown className="right-3.5 top-4" />
          </div>
        </Field>
        <Field label="Score" htmlFor="pe-score">
          <div className="relative">
            <select id="pe-score" className={selectCls} value={score} onChange={(e) => setScore(e.target.value)}>
              <option value="">No score</option>
              {Array.from({ length: 10 }, (_, i) => 10 - i).map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
            <ChevronDown className="right-3.5 top-4" />
          </div>
        </Field>
        <Field label="Hours played" htmlFor="pe-hours">
          <input
            id="pe-hours"
            type="number"
            min={0}
            step="0.5"
            className={inputCls}
            value={hours}
            onChange={(e) => setHours(e.target.value)}
            placeholder="0"
          />
        </Field>
        <div />
        <Field label="Started" htmlFor="pe-start">
          <input
            id="pe-start"
            type="date"
            className={inputCls}
            value={started}
            onChange={(e) => setStarted(e.target.value)}
          />
        </Field>
        <Field label="Finished" htmlFor="pe-finish">
          <input
            id="pe-finish"
            type="date"
            className={inputCls}
            value={finished}
            onChange={(e) => setFinished(e.target.value)}
          />
        </Field>
      </div>
      <Field label="Notes" htmlFor="pe-notes">
        <textarea
          id="pe-notes"
          rows={3}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          className="w-full resize-y rounded-[10px] border border-line-strong/75 bg-field px-3.5 py-3 text-sm text-ink outline-none transition focus:border-neon-cyan"
        />
      </Field>
      {err && <InfoNote tone="danger">{String(err)}</InfoNote>}
    </Modal>
  );
}
