import { contextBridge, ipcRenderer } from 'electron';

/**
 * Preload：只暴露「必要且安全」的 API 給介面層。
 * renderer 沒有 Node 整合，所有系統操作都必須透過這裡的白名單頻道。
 */

contextBridge.exposeInMainWorld('tla', {
  platform: process.platform,
  isDesktop: true,
  openExternal: (url: string) => ipcRenderer.invoke('app:open-external', url),
  showItemInFolder: (target: string) => ipcRenderer.invoke('app:show-item', target),
  quit: () => ipcRenderer.invoke('app:quit'),
  getAppInfo: () => ipcRenderer.invoke('app:info'),
  setAutoLaunch: (enabled: boolean) => ipcRenderer.invoke('app:set-auto-launch', enabled),
  chooseFile: (kind: 'import-backup') => ipcRenderer.invoke('app:choose-file', kind),
  saveTextFile: (payload: { defaultName: string; content: string }) => ipcRenderer.invoke('app:save-text', payload),
  checkUpdates: () => ipcRenderer.invoke('app:check-updates'),
  restart: () => ipcRenderer.invoke('app:restart')
});
