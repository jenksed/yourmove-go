declare global {
  interface Window {
    yourmoveDesktop?: {
      recentApplications(): Promise<{ id: number; posting: string }[]>;
      setDraftDirty(dirty: boolean): void;
    };
  }
}

export const yourmoveDesktop = window.yourmoveDesktop;
