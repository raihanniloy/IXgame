import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { useSyncStore, type SyncProgress } from "./syncStore";
import { useDownloadStore, type DownloadProgress } from "./downloadStore";
import { useEnrichStore, type EnrichProgress } from "./enrichStore";
import type { PlayStatus } from "./personality";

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
  last_sync_error: string | null;
  last_sync_attempt_at: number | null;
}
export interface GameCard {
  id: number;
  title: string;
  cover_url: string | null;
  release_count: number;
  max_size: number;
  latest_mtime: number | null;
  repackers: string[];
  rating: number | null;
  genres: string[];
}
export interface GamePage {
  total: number;
  items: GameCard[];
}
export type GameSort = "name" | "newest" | "size" | "rating";
export type { SyncProgress } from "./syncStore";

export const GAMES_PAGE_SIZE = 60;

export const syncCatalog = (): Promise<SyncReport> => invoke("sync_catalog");
export const catalogStatus = (): Promise<CatalogStatus> => invoke("catalog_status");
export const listGames = (
  query: string | null,
  sort: GameSort,
  limit: number,
  offset: number,
  genre: string | null = null,
): Promise<GamePage> => invoke("list_games", { query, sort, limit, offset, genre });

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

export const useGames = (query: string, sort: GameSort, genre: string | null = null) =>
  useInfiniteQuery({
    queryKey: ["games", query, sort, genre],
    initialPageParam: 0,
    queryFn: ({ pageParam }) =>
      listGames(query || null, sort, GAMES_PAGE_SIZE, pageParam, genre),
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
export type MetadataSource = "steam" | "rawg";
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
  meta_source: MetadataSource | null;
  meta_url: string | null;
  releases: Release[];
}

export const getGame = (id: number): Promise<GameDetail> => invoke("get_game", { id });
export const useGame = (id: number) =>
  useQuery({ queryKey: ["game", id], queryFn: () => getGame(id), enabled: Number.isFinite(id) });

// ---- Game metadata (Steam / RAWG) ----
export interface EnrichStatus {
  source: MetadataSource;
  has_key: boolean;
  running: boolean;
  pending: number;
  matched: number;
  not_found: number;
  manual: number;
  error: number;
  total: number;
  last_error: string | null;
}
export interface MetadataCandidate {
  id: number;
  name: string;
  released: string | null;
  background_image: string | null;
  rating: number | null;
}

export const enrichStatus = (): Promise<EnrichStatus> => invoke("enrich_status");
export const enrichNow = (): Promise<void> => invoke("enrich_now");
export const retryEnrichment = (v: { includeNotFound: boolean; all?: boolean }): Promise<void> =>
  invoke("retry_enrichment", { includeNotFound: v.includeNotFound, all: v.all ?? false });
export const searchMetadata = (query: string): Promise<MetadataCandidate[]> =>
  invoke("search_metadata", { query });
export const setMetadataMatch = (gameId: number, sourceId: number | null): Promise<void> =>
  invoke("set_metadata_match", { gameId, sourceId });
export const listGenres = (): Promise<string[]> => invoke("list_genres");

export const useEnrichStatus = () =>
  useQuery({ queryKey: ["enrichStatus"], queryFn: enrichStatus });
export const useGenres = () => useQuery({ queryKey: ["genres"], queryFn: listGenres });
export const useSearchMetadata = () => useMutation({ mutationFn: searchMetadata });

export const useSetMetadataMatch = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { gameId: number; sourceId: number | null }) =>
      setMetadataMatch(v.gameId, v.sourceId),
    onSuccess: (_d, v) => {
      qc.invalidateQueries({ queryKey: ["game", v.gameId] });
      qc.invalidateQueries({ queryKey: ["games"] });
      qc.invalidateQueries({ queryKey: ["genres"] });
      qc.invalidateQueries({ queryKey: ["enrichStatus"] });
    },
  });
};

export const useRetryEnrichment = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: retryEnrichment,
    onSettled: () => qc.invalidateQueries({ queryKey: ["enrichStatus"] }),
  });
};

export const useEnrichNow = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: enrichNow,
    onSettled: () => qc.invalidateQueries({ queryKey: ["enrichStatus"] }),
  });
};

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
    track(
      listen<{ error: string }>("sync://failed", () => {
        useSyncStore.getState().setProgress(null);
        qc.invalidateQueries({ queryKey: ["catalog_status"] });
      }),
    );
    track(
      listen<EnrichProgress>("enrich://progress", (e) =>
        useEnrichStore.getState().setProgress(e.payload),
      ),
    );
    track(
      listen<{ game_ids: number[] }>("enrich://updated", (e) => {
        for (const id of e.payload.game_ids) qc.invalidateQueries({ queryKey: ["game", id] });
        qc.invalidateQueries({ queryKey: ["games"] });
        qc.invalidateQueries({ queryKey: ["genres"] });
        qc.invalidateQueries({ queryKey: ["enrichStatus"] });
      }),
    );
    track(
      listen<EnrichStatus>("enrich://finished", (e) => {
        useEnrichStore.getState().setProgress(null);
        qc.setQueryData(["enrichStatus"], e.payload);
        qc.invalidateQueries({ queryKey: ["games"] });
        qc.invalidateQueries({ queryKey: ["genres"] });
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

/** Free bytes on the volume of `path` (default: configured download folder). */
export const diskFree = (path: string | null = null): Promise<number | null> =>
  invoke("disk_free", { path });
export const useDiskFree = (path: string | null = null) =>
  useQuery({ queryKey: ["disk_free", path], queryFn: () => diskFree(path), refetchInterval: 30_000 });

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
          if (e.payload.status === "completed") {
            // A completed download may auto-add the game to the library.
            qc.invalidateQueries({ queryKey: ["user_games"] });
            qc.invalidateQueries({ queryKey: ["user_game"] });
          }
        },
      ),
    );
    return () => {
      disposed = true;
      unlisten.forEach((fn) => fn());
    };
  }, [qc]);
};

export const imageCacheInfo = (): Promise<{ bytes: number; files: number }> => invoke("image_cache_info");
export const appInfo = (): Promise<{ version: string; data_dir: string }> => invoke("app_info");
export const useImageCacheInfo = () => useQuery({ queryKey: ["image_cache"], queryFn: imageCacheInfo });
export const useAppInfo = () => useQuery({ queryKey: ["app_info"], queryFn: appInfo });
export const useClearImageCache = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => invoke<void>("clear_image_cache"),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["image_cache"] }),
  });
};

// ---- Library / favorites / play tracking ----
export type { PlayStatus } from "./personality";
export type UserGameFilter = "library" | "favorites" | "played";

export interface UserGame {
  game_id: number;
  in_library: boolean;
  favorite: boolean;
  play_status: PlayStatus | null;
  score: number | null;
  hours: number | null;
  notes: string | null;
  started_at: string | null;
  finished_at: string | null;
  added_at: number;
  updated_at: number;
}
export interface UserGameItem {
  game: GameCard;
  entry: UserGame;
  downloaded: boolean;
}
export interface PlayEntryInput {
  game_id: number;
  play_status: PlayStatus;
  score: number | null;
  hours: number | null;
  notes: string | null;
  started_at: string | null;
  finished_at: string | null;
}

export const getUserGame = (gameId: number): Promise<UserGame | null> =>
  invoke("get_user_game", { gameId });
export const listUserGames = (filter: UserGameFilter): Promise<UserGameItem[]> =>
  invoke("list_user_games", { filter });

export const useUserGame = (gameId: number) =>
  useQuery({
    queryKey: ["user_game", gameId],
    queryFn: () => getUserGame(gameId),
    enabled: Number.isFinite(gameId),
  });
export const useUserGames = (filter: UserGameFilter) =>
  useQuery({ queryKey: ["user_games", filter], queryFn: () => listUserGames(filter) });

/** Whether a game is favorited; all cards share one cached favorites query. */
export const useIsFavorite = (gameId: number): boolean =>
  useQuery({
    queryKey: ["user_games", "favorites"],
    queryFn: () => listUserGames("favorites"),
    select: (items) => items.some((i) => i.game.id === gameId),
  }).data ?? false;

function useUserGameMutation<V>(fn: (v: V) => Promise<unknown>, idOf: (v: V) => number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (_d, v) => {
      qc.invalidateQueries({ queryKey: ["user_game", idOf(v)] });
      qc.invalidateQueries({ queryKey: ["user_games"] });
    },
  });
}

export const useSetLibrary = () =>
  useUserGameMutation(
    (v: { gameId: number; value: boolean }): Promise<UserGame> => invoke("set_library", v),
    (v) => v.gameId,
  );
export const useSetFavorite = () =>
  useUserGameMutation(
    (v: { gameId: number; value: boolean }): Promise<UserGame> => invoke("set_favorite", v),
    (v) => v.gameId,
  );
export const useSetPlayEntry = () =>
  useUserGameMutation(
    (entry: PlayEntryInput): Promise<UserGame> => invoke("set_play_entry", { entry }),
    (entry) => entry.game_id,
  );
export const useRemovePlayEntry = () =>
  useUserGameMutation(
    (v: { gameId: number }): Promise<void> => invoke("remove_play_entry", v),
    (v) => v.gameId,
  );
