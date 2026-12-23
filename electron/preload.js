// Exposes the one segmentation call to the page. The page has no Node access.

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('bgTool', {
  segment: (pngBytes, width, height) => ipcRenderer.invoke('segment', pngBytes, width, height),
  onStatus: (callback) => {
    ipcRenderer.on('model-status', (_event, text) => callback(text));
  },
});
