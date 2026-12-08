import { create } from "zustand";

export interface SyncProgress {
  stage: string;
  done: number;
  total: number;
}

interface SyncState {
  progress: SyncProgress | null;
  setProgress: (p: SyncProgress | null) => void;
}

export const useSyncStore = create<SyncState>((set) => ({
  progress: null,
  setProgress: (progress) => set({ progress }),
}));
