const { contextBridge, ipcRenderer, webUtils } = require("electron");

contextBridge.exposeInMainWorld("echoframeDesktop", {
  isElectron: true,
  platform: process.platform,
  getInitialState: () => ipcRenderer.invoke("desktop:getInitialState"),
  openVideoWithAutoSub: () => ipcRenderer.invoke("desktop:openVideoWithAutoSub"),
  openVideoByPath: (videoPath) => ipcRenderer.invoke("desktop:openVideoByPath", videoPath),
  openSubtitleFile: () => ipcRenderer.invoke("desktop:openSubtitleFile"),
  saveSessionProgress: (payload) => ipcRenderer.invoke("desktop:saveSessionProgress", payload),
  clearLastSession: () => ipcRenderer.invoke("desktop:clearLastSession"),
  lookupOnlineWord: (word) => ipcRenderer.invoke("desktop:lookupOnlineWord", word),
  openExternal: (url) => ipcRenderer.invoke("desktop:openExternal", url),
  getPathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return file?.path || "";
    }
  },
  onMenuAction: (channel, handler) => {
    const allowed = new Set(["menu:open-video", "menu:open-subtitle", "menu:open-recent", "menu:reset-demo", "menu:recent-updated"]);
    if (!allowed.has(channel)) return () => {};
    const listener = (_event, payload) => handler(payload);
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
  }
});
