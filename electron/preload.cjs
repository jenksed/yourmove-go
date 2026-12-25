const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("yourmoveBrowser", {
  command: (name, value) => ipcRenderer.send("toolbar:command", name, value),
  ready: () => ipcRenderer.send("toolbar:ready"),
  onState: (callback) => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on("toolbar:state", listener);
    return () => ipcRenderer.removeListener("toolbar:state", listener);
  },
});
