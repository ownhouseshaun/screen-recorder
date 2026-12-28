import { contextBridge, ipcRenderer } from 'electron'
import type { HowToApi } from '../shared/api.ts'

const howto: HowToApi = {
  load: () => ipcRenderer.invoke('howto:load'),
  show: (page, part) => ipcRenderer.invoke('howto:show', page, part),
  onPage: (cb) => void ipcRenderer.on('howto:page', (_e, page: string) => cb(page))
}

contextBridge.exposeInMainWorld('howto', howto)
