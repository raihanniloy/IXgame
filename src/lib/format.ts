import { convertFileSrc } from "@tauri-apps/api/core";

export const cachedImage = (url: string | null | undefined) =>
  url ? convertFileSrc(url, "ixgimg") : null;

export function formatBytes(bytes: number): string {
  if (!bytes || bytes < 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  let v = bytes;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return i === 0 ? `${v} B` : `${v.toFixed(1)} ${units[i]}`;
}

export function formatRelativeTime(ms: number, now: number = Date.now()): string {
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 45) return "just now";
  const units: [number, string][] = [
    [60, "minute"],
    [3600, "hour"],
    [86400, "day"],
    [86400 * 30, "month"],
    [86400 * 365, "year"],
  ];
  // pick largest unit that fits
  let label = "minute";
  let div = 60;
  for (const [secs, name] of units) {
    if (s >= secs) {
      div = secs;
      label = name;
    }
  }
  const n = Math.max(1, Math.floor(s / div));
  return `${n} ${label}${n === 1 ? "" : "s"} ago`;
}

export function formatSpeed(bps: number): string {
  return `${formatBytes(bps)}/s`;
}

export function formatDuration(secs: number): string {
  const s = Math.max(0, Math.round(secs));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h}h ${String(m).padStart(2, "0")}m`;
  if (m > 0) return `${m}m ${String(s % 60).padStart(2, "0")}s`;
  return `${s}s`;
}

/** Convert a RAWG media URL to a resized variant; other URLs are returned untouched. */
export function rawgThumb(url: string, width: number): string {
  const prefix = "https://media.rawg.io/media/";
  if (!url.startsWith(prefix)) return url;
  const path = url.slice(prefix.length);
  if (path.startsWith("resize/")) return url;
  return `${prefix}resize/${width}/-/${path}`;
}
