import { contextBridge, ipcRenderer } from 'electron'
import type { ShotApi } from '../shared/api.ts'

const shot: ShotApi = {
  load: () => ipcRenderer.invoke('shot:load'),
  aiStatus: () => ipcRenderer.invoke('ai:status'),
  aiAsk: (req) => ipcRenderer.invoke('ai:ask-shot', req),
  makePicture: (req) => ipcRenderer.invoke('ai:make-picture', req),
  aiCancel: () => ipcRenderer.invoke('ai:cancel'),
  aiOpenSettings: () => ipcRenderer.invoke('ai:open-settings'),
  aiReport: () => ipcRenderer.invoke('ai:report'),
  onAiChanged: (cb) => {
    const listener = (): void => cb()
    ipcRenderer.on('ai:changed', listener)
    return () => ipcRenderer.removeListener('ai:changed', listener)
  },
  bytes: () => ipcRenderer.invoke('shot:bytes'),
  save: (req) => ipcRenderer.invoke('shot:save', req),
  copy: (req) => ipcRenderer.invoke('shot:copy', req),
  discard: (edited) => ipcRenderer.invoke('shot:discard', edited),
  setDirty: (dirty) => ipcRenderer.send('shot:dirty', dirty)
}

contextBridge.exposeInMainWorld('shot', shot)
