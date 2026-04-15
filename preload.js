const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  mountS3: (options) => ipcRenderer.invoke('mount-s3', options),
  unmountS3: (mountPath) => ipcRenderer.invoke('unmount-s3', mountPath),
  saveRcloneConfig: (config) => ipcRenderer.invoke('save-rclone-config', config),
  loadRcloneConfig: () => ipcRenderer.invoke('load-rclone-config'),
  saveAppState: (state) => ipcRenderer.invoke('save-app-state', state),
  loadAppState: () => ipcRenderer.invoke('load-app-state')
});