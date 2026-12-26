declare global {
  interface Window {
    yourmoveDesktop?: {
      readPosting(selection: boolean): Promise<{ title: string; company: string; description: string } | null>;
      setWorkspaceView(mode: "preparation" | "employer" | "posting"): Promise<boolean>;
      onShowEmployer(callback: () => void): () => void;
      recentApplications(): Promise<{ id: number; posting: string }[]>;
      setDraftDirty(dirty: boolean): void;
    };
  }
}

export const yourmoveDesktop = window.yourmoveDesktop;
