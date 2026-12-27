export interface ObservedWritingPrompt {
  label: string;
  required: boolean;
  maxLength: number | null;
}

declare global {
  interface Window {
    yourmoveDesktop?: {
      readWorkablePrompts(): Promise<ObservedWritingPrompt[] | null>;
      readPosting(selection: boolean): Promise<{ title: string; company: string; description: string } | null>;
      setWorkspaceView(mode: "preparation" | "employer" | "posting"): Promise<boolean>;
      onShowEmployer(callback: () => void): () => void;
      recentApplications(): Promise<{ id: number; posting: string }[]>;
      setDraftDirty(dirty: boolean): void;
    };
  }
}

export const yourmoveDesktop = window.yourmoveDesktop;
