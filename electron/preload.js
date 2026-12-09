const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("echoframeDesktop", {
  isElectron: true,
  platform: process.platform,
  openVideoWithAutoSub: () => ipcRenderer.invoke("dialog:openVideoWithAutoSub"),
  openSubtitleFile: () => ipcRenderer.invoke("dialog:openSubtitleFile")
});
