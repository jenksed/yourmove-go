declare global {
  interface Window {
    yourmoveDesktop?: {
      readPosting(selection: boolean): Promise<{ title: string; description: string } | null>;
      setPostingReview(visible: boolean): void;
      recentApplications(): Promise<{ id: number; posting: string }[]>;
      setDraftDirty(dirty: boolean): void;
    };
  }
}

export const yourmoveDesktop = window.yourmoveDesktop;
