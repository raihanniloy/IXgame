import { useMemo } from "react";
import { NavLink } from "react-router-dom";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useCatalogStatus, useDiskFree, useDownloads, useEnrichStatus, useSettings, useUserGames } from "../lib/api";
import { formatBytes } from "../lib/format";
import { ProgressBar } from "./ui";
import { computePersonality, JACK_OF_ALL } from "../lib/personality";
import logo from "../assets/logo.png";

const stroke = {
  width: 20,
  height: 20,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.8,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
};

const links = [
  {
    to: "/",
    label: "Store",
    icon: (
      <svg {...stroke}>
        <rect x="3" y="3" width="7" height="7" rx="1.5" />
        <rect x="14" y="3" width="7" height="7" rx="1.5" />
        <rect x="3" y="14" width="7" height="7" rx="1.5" />
        <rect x="14" y="14" width="7" height="7" rx="1.5" />
      </svg>
    ),
  },
  {
    to: "/library",
    label: "Library",
    icon: (
      <svg {...stroke}>
        <path d="M4 4v16" />
        <path d="M9 4v16" />
        <path d="M14.5 5.5l4-1 2.5 15-4 1z" />
      </svg>
    ),
  },
  {
    to: "/played",
    label: "My Played",
    icon: (
      <svg {...stroke}>
        <rect x="2.5" y="7" width="19" height="11" rx="5" />
        <path d="M7.5 10v5M5 12.5h5" />
        <path d="M16 11.5h.01M18.5 13.5h.01" />
      </svg>
    ),
  },
  {
    to: "/downloads",
    label: "Downloads",
    icon: (
      <svg {...stroke}>
        <path d="M12 3v12" />
        <path d="M7 10l5 5 5-5" />
        <path d="M4 20h16" />
      </svg>
    ),
  },
  {
    to: "/settings",
    label: "Settings",
    icon: (
      <svg {...stroke}>
        <path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12" />
        <circle cx="16" cy="6" r="2" />
        <circle cx="10" cy="12" r="2" />
        <circle cx="18" cy="18" r="2" />
      </svg>
    ),
  },
];

function hostOf(url: string): string {
  if (!url) return "—";
  try {
    return new URL(url).host;
  } catch {
    return url.replace(/^https?:\/\//, "").split("/")[0];
  }
}

// Disk bar is shown relative to a nominal 512 GB (free space only; total is unknown).
const DISK_REF = 512 * 1024 ** 3;

export default function Sidebar() {
  const downloads = useDownloads();
  const rawg = useEnrichStatus().data?.source === "rawg";
  const status = useCatalogStatus().data;
  const baseUrl = useSettings().data?.server_base_url ?? "";
  const free = useDiskFree().data ?? null;
  const running = (downloads.data ?? []).filter(
    (d) => d.status === "active" || d.status === "queued",
  ).length;
  const offline = !!status?.last_sync_error;
  const played = useUserGames("played").data;
  const personality = useMemo(() => {
    const p = computePersonality(
      (played ?? []).map((i) => ({
        title: i.game.title,
        genres: i.game.genres,
        play_status: i.entry.play_status!,
        score: i.entry.score,
      })),
    );
    return p.primary ? { ...(p.isJack ? JACK_OF_ALL : p.primary), title: p.title } : null;
  }, [played]);
  return (
    <aside className="fixed inset-y-0 left-0 flex w-64 flex-col gap-6 border-r border-line bg-[linear-gradient(180deg,rgba(20,14,44,0.9)_0%,rgba(7,6,15,0.95)_100%)] px-4 pb-6 pt-[18px]">
      <img src={logo} alt="IXgame" className="block h-auto w-full max-w-[212px]" draggable={false} />
      <nav aria-label="Main" className="flex flex-col gap-1.5">
        {links.map((l) => (
          <NavLink
            key={l.to}
            to={l.to}
            end={l.to === "/"}
            className={({ isActive }) =>
              `flex min-h-[46px] items-center gap-3 rounded-[10px] border px-3.5 text-[15px] no-underline transition-colors ${
                isActive
                  ? "border-neon-pink/55 bg-neon-pink/15 font-semibold text-white shadow-[0_0_22px_rgba(255,46,154,0.25),inset_0_0_14px_rgba(255,46,154,0.12)] [&>svg]:text-neon-pink"
                  : "border-transparent font-medium text-muted hover:bg-neon-purple/10 hover:text-white"
              }`
            }
          >
            {l.icon}
            {l.label}
            {l.to === "/downloads" && running > 0 && (
              <span
                aria-label={`${running} active or queued`}
                className="ml-auto h-[22px] min-w-[22px] rounded-full bg-neon-cyan px-[7px] text-center text-xs font-bold leading-[22px] text-app"
              >
                {running}
              </span>
            )}
          </NavLink>
        ))}
      </nav>
      {personality && (
        <NavLink
          to="/played"
          title={personality.tagline}
          className="flex items-center gap-2.5 rounded-xl border px-3.5 py-2.5 text-[13px] font-semibold text-white no-underline transition hover:brightness-125"
          style={{
            borderColor: `${personality.color}66`,
            background: `${personality.color}14`,
            boxShadow: `0 0 16px ${personality.color}26`,
          }}
        >
          <span className="text-xl" aria-hidden>
            {personality.emoji}
          </span>
          <span className="min-w-0 truncate">{personality.title}</span>
        </NavLink>
      )}
      <div className="mt-auto flex flex-col gap-2.5 rounded-xl border border-line bg-panel p-3.5">
        <div className="flex items-center gap-2 text-[13px] font-semibold">
          <span
            className={`h-2 w-2 rounded-full ${
              offline
                ? "bg-neon-pink shadow-[0_0_10px_#ff2e9a]"
                : "bg-neon-cyan shadow-[0_0_10px_#22e4ff]"
            }`}
          />
          {offline ? "Server offline" : "Server online"}
        </div>
        <div className="truncate font-mono text-xs text-muted" title={baseUrl}>
          {hostOf(baseUrl)}
        </div>
        {free != null && (
          <>
            <ProgressBar pct={(free / DISK_REF) * 100} height={4} />
            <div className="text-xs text-muted">{formatBytes(free)} free on disk</div>
          </>
        )}
      </div>
      <button
        onClick={() => openUrl(rawg ? "https://rawg.io" : "https://store.steampowered.com").catch(() => {})}
        className="m-0 cursor-pointer self-start text-left text-xs text-faint hover:text-muted hover:underline"
      >
        Game data from {rawg ? "RAWG" : "Steam"}
      </button>
    </aside>
  );
}
