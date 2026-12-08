import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { useSyncStore, type SyncProgress } from "./syncStore";
import { useDownloadStore, type DownloadProgress } from "./downloadStore";

export interface DbInfo {
  path: string;
  schema_version: number;
}

export const getSettings = (): Promise<Record<string, string>> => invoke("get_settings");
export const setSetting = (key: string, value: string): Promise<void> =>
  invoke("set_setting", { key, value });
export const dbInfo = (): Promise<DbInfo> => invoke("db_info");

export const useSettings = () => useQuery({ queryKey: ["settings"], queryFn: getSettings });
export const useDbInfo = () => useQuery({ queryKey: ["db_info"], queryFn: dbInfo });

export const useSaveSettings = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (changes: Record<string, string>) => {
      for (const [k, v] of Object.entries(changes)) await setSetting(k, v);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["settings"] }),
  });
};

// ---- Catalogue ----
export interface SyncReport {
  buckets: number;
  releases_seen: number;
  releases_added: number;
  releases_updated: number;
  releases_removed: number;
  games_total: number;
  duration_ms: number;
  used_fallback: boolean;
}
export interface CatalogStatus {
  last_sync_at: number | null;
  games: number;
  releases: number;
  syncing: boolean;
}
export interface GameCard {
  id: number;
  title: string;
  cover_url: string | null;
  release_count: number;
  max_size: number;
  latest_mtime: number | null;
  repackers: string[];
}
export interface GamePage {
  total: number;
  items: GameCard[];
}
export type GameSort = "name" | "newest" | "size";
export type { SyncProgress } from "./syncStore";

export const GAMES_PAGE_SIZE = 60;

export const syncCatalog = (): Promise<SyncReport> => invoke("sync_catalog");
export const catalogStatus = (): Promise<CatalogStatus> => invoke("catalog_status");
export const listGames = (
  query: string | null,
  sort: GameSort,
  limit: number,
  offset: number,
): Promise<GamePage> => invoke("list_games", { query, sort, limit, offset });

export const useCatalogStatus = () =>
  useQuery({ queryKey: ["catalog_status"], queryFn: catalogStatus });

export const useSyncCatalog = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: syncCatalog,
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ["catalog_status"] });
      qc.invalidateQueries({ queryKey: ["games"] });
    },
  });
};

export const useGames = (query: string, sort: GameSort) =>
  useInfiniteQuery({
    queryKey: ["games", query, sort],
    initialPageParam: 0,
    queryFn: ({ pageParam }) => listGames(query || null, sort, GAMES_PAGE_SIZE, pageParam),
    getNextPageParam: (last, pages) => {
      const loaded = pages.reduce((n, p) => n + p.items.length, 0);
      return last.items.length > 0 && loaded < last.total ? loaded : undefined;
    },
  });

// ---- Game detail ----
export type FileKind = "part" | "archive" | "update" | "image" | "other";
export interface FileEntry {
  id: number;
  name: string;
  size: number;
  kind: FileKind;
  part_no: number | null;
  url: string;
}
export interface Release {
  id: number;
  folder_name: string;
  edition: string | null;
  repacker: string | null;
  source_tag: string | null;
  total_size: number;
  file_count: number;
  mtime: number | null;
  cover_url: string | null;
  folder_url: string;
  files: FileEntry[];
}
export interface GameDetail {
  id: number;
  title: string;
  cover_url: string | null;
  background_url: string | null;
  description: string | null;
  genres: string[];
  released: string | null;
  rating: number | null;
  metacritic: number | null;
  screenshots: string[];
  enrich_status: string;
  releases: Release[];
}

export const getGame = (id: number): Promise<GameDetail> => invoke("get_game", { id });
export const useGame = (id: number) =>
  useQuery({ queryKey: ["game", id], queryFn: () => getGame(id), enabled: Number.isFinite(id) });

export const useCatalogEvents = () => {
  const qc = useQueryClient();
  useEffect(() => {
    let disposed = false;
    const unlisten: UnlistenFn[] = [];
    const track = (p: Promise<UnlistenFn>) =>
      p.then((fn) => (disposed ? fn() : unlisten.push(fn))).catch(() => {});
    track(
      listen<SyncProgress>("sync://progress", (e) => useSyncStore.getState().setProgress(e.payload)),
    );
    track(
      listen<SyncReport>("catalog://updated", () => {
        useSyncStore.getState().setProgress(null);
        qc.invalidateQueries({ queryKey: ["catalog_status"] });
        qc.invalidateQueries({ queryKey: ["games"] });
        qc.invalidateQueries({ queryKey: ["game"] });
      }),
    );
    return () => {
      disposed = true;
      unlisten.forEach((fn) => fn());
    };
  }, [qc]);
};

// ---- Downloads ----
export type DownloadStatus = "queued" | "active" | "paused" | "completed" | "failed" | "cancelled";
export interface DownloadInfo {
  id: number;
  release_id: number;
  game_id: number | null;
  title: string;
  folder_name: string;
  cover_url: string | null;
  dest_dir: string;
  status: DownloadStatus;
  bytes_total: number;
  bytes_done: number;
  file_count: number;
  files_done: number;
  created_at: number;
  finished_at: number | null;
  error: string | null;
}
export interface DownloadPlan {
  dest_dir: string;
  free_bytes: number | null;
  needed_bytes: number;
}

export const listDownloads = (): Promise<DownloadInfo[]> => invoke("list_downloads");
export const downloadPlan = (releaseId: number, destDir: string | null): Promise<DownloadPlan> =>
  invoke("download_plan", { releaseId, destDir });
export const startDownload = (releaseId: number, destDir: string | null): Promise<DownloadInfo> =>
  invoke("start_download", { releaseId, destDir });
export const openDownloadFolder = (id: number): Promise<void> => invoke("open_download_folder", { id });

export const useDownloads = () => useQuery({ queryKey: ["downloads"], queryFn: listDownloads });

export const useDownloadPlan = (releaseId: number, destDir: string | null, enabled: boolean) =>
  useQuery({
    queryKey: ["download_plan", releaseId, destDir],
    queryFn: () => downloadPlan(releaseId, destDir),
    enabled,
    gcTime: 0,
    retry: false,
  });

export const useStartDownload = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { releaseId: number; destDir: string | null }) =>
      startDownload(v.releaseId, v.destDir),
    onSettled: () => qc.invalidateQueries({ queryKey: ["downloads"] }),
  });
};

export const useDownloadAction = (kind: "pause" | "resume" | "remove") => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number): Promise<void> => invoke(`${kind}_download`, { id }),
    onSettled: () => qc.invalidateQueries({ queryKey: ["downloads"] }),
  });
};
export const usePauseDownload = () => useDownloadAction("pause");
export const useResumeDownload = () => useDownloadAction("resume");
export const useRemoveDownload = () => useDownloadAction("remove");

export const useCancelDownload = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: number; deleteFiles: boolean }): Promise<void> =>
      invoke("cancel_download", v),
    onSettled: () => qc.invalidateQueries({ queryKey: ["downloads"] }),
  });
};

export const useDownloadEvents = () => {
  const qc = useQueryClient();
  useEffect(() => {
    let disposed = false;
    const unlisten: UnlistenFn[] = [];
    const track = (p: Promise<UnlistenFn>) =>
      p.then((fn) => (disposed ? fn() : unlisten.push(fn))).catch(() => {});
    track(
      listen<DownloadProgress>("download://progress", (e) =>
        useDownloadStore.getState().setProgress(e.payload),
      ),
    );
    track(
      listen<{ id: number; status: DownloadStatus; error: string | null }>(
        "download://changed",
        (e) => {
          if (e.payload.status !== "active") useDownloadStore.getState().drop(e.payload.id);
          qc.invalidateQueries({ queryKey: ["downloads"] });
        },
      ),
    );
    return () => {
      disposed = true;
      unlisten.forEach((fn) => fn());
    };
  }, [qc]);
};
