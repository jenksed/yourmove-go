const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("yourmoveDesktop", {
  readPosting: (selection) => ipcRenderer.invoke("fielddesk:read-posting", selection === true),
  setPostingReview: (visible) => ipcRenderer.send("fielddesk:posting-review", visible === true),
  recentApplications: () => ipcRenderer.invoke("fielddesk:recent-applications"),
  setDraftDirty: (dirty) => ipcRenderer.send("fielddesk:draft-dirty", dirty === true),
});
