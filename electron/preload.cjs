const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("yourmoveBrowser", {
  command: (name, value) => ipcRenderer.send("toolbar:command", name, value),
  onFocusAddress: (callback) => ipcRenderer.on("toolbar:focus-address", callback),
  onRailHint: (callback) => ipcRenderer.on("rail:hint", (_event, hint) => callback(hint)),
  ready: () => ipcRenderer.send("toolbar:ready"),
  onState: (callback) => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on("toolbar:state", listener);
    return () => ipcRenderer.removeListener("toolbar:state", listener);
  },
});
