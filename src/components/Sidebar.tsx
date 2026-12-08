import { NavLink } from "react-router-dom";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useDownloads, useEnrichStatus } from "../lib/api";

const links = [
  { to: "/", label: "Store" },
  { to: "/downloads", label: "Downloads" },
  { to: "/settings", label: "Settings" },
];

export default function Sidebar() {
  const downloads = useDownloads();
  const rawg = useEnrichStatus().data?.source === "rawg";
  const running = (downloads.data ?? []).filter(
    (d) => d.status === "active" || d.status === "queued",
  ).length;
  return (
    <aside className="fixed inset-y-0 left-0 flex w-56 flex-col border-r border-line bg-sidebar">
      <div className="px-5 py-6 text-xl font-bold tracking-tight">
        <span className="text-accent">IX</span>game
      </div>
      <nav className="flex flex-col gap-1 px-3">
        {links.map((l) => (
          <NavLink
            key={l.to}
            to={l.to}
            end={l.to === "/"}
            className={({ isActive }) =>
              `rounded-md border-l-2 px-3 py-2 text-sm font-medium transition-colors ${
                isActive
                  ? "border-accent bg-white/10 text-white"
                  : "border-transparent text-zinc-400 hover:bg-white/5 hover:text-zinc-200"
              }`
            }
          >
            <span className="flex items-center justify-between">
              {l.label}
              {l.to === "/downloads" && running > 0 && (
                <span className="rounded-full bg-accent px-1.5 text-[11px] font-semibold leading-5 text-white">
                  {running}
                </span>
              )}
            </span>
          </NavLink>
        ))}
      </nav>
      <div className="mt-auto px-5 py-4 text-[11px] text-zinc-600">
        <button
          onClick={() => openUrl(rawg ? "https://rawg.io" : "https://store.steampowered.com").catch(() => {})}
          className="hover:text-zinc-400 hover:underline"
        >
          Game data from {rawg ? "RAWG" : "Steam"}
        </button>
      </div>
    </aside>
  );
}
