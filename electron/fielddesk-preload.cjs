const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("yourmoveDesktop", {
  readWorkablePrompts: () => ipcRenderer.invoke("fielddesk:read-workable-prompts"),
  readPosting: (selection) => ipcRenderer.invoke("fielddesk:read-posting", selection === true),
  setWorkspaceView: (mode) => ipcRenderer.invoke("fielddesk:workspace-view", mode),
  onShowEmployer: (callback) => {
    const listener = () => callback();
    ipcRenderer.on("fielddesk:show-employer", listener);
    return () => ipcRenderer.removeListener("fielddesk:show-employer", listener);
  },
  recentApplications: () => ipcRenderer.invoke("fielddesk:recent-applications"),
  setDraftDirty: (dirty) => ipcRenderer.send("fielddesk:draft-dirty", dirty === true),
});

window.addEventListener("DOMContentLoaded", () => {
  const root = document.documentElement;
  const reportAppearance = () => ipcRenderer.send("fielddesk:appearance", root.dataset.theme || "");
  new MutationObserver(reportAppearance).observe(root, { attributes: true, attributeFilter: ["data-theme"] });
  reportAppearance();
});
