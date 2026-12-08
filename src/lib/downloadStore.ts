import { create } from "zustand";

export interface DownloadProgress {
  id: number;
  bytes_done: number;
  bytes_total: number;
  speed_bps: number;
  eta_secs: number | null;
  files_done: number;
  file_count: number;
  current_files: string[];
}

interface DownloadState {
  progress: Record<number, DownloadProgress>;
  setProgress: (p: DownloadProgress) => void;
  drop: (id: number) => void;
}

export const useDownloadStore = create<DownloadState>((set) => ({
  progress: {},
  setProgress: (p) => set((s) => ({ progress: { ...s.progress, [p.id]: p } })),
  drop: (id) =>
    set((s) => {
      if (!(id in s.progress)) return s;
      const { [id]: _, ...rest } = s.progress;
      return { progress: rest };
    }),
}));
