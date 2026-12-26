const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("yourmoveDesktop", {
  recentApplications: () => ipcRenderer.invoke("fielddesk:recent-applications"),
  setDraftDirty: (dirty) => ipcRenderer.send("fielddesk:draft-dirty", dirty === true),
});
