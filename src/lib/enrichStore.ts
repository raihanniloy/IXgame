import { create } from "zustand";

export interface EnrichProgress {
  done: number;
  total: number;
  current: string | null;
}

interface EnrichState {
  progress: EnrichProgress | null;
  setProgress: (p: EnrichProgress | null) => void;
}

export const useEnrichStore = create<EnrichState>((set) => ({
  progress: null,
  setProgress: (progress) => set({ progress }),
}));
