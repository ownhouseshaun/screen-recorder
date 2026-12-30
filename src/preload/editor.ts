import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import type { EditorApi } from '../shared/api.ts'
import type { ShowMe } from '../shared/howto.ts'

const editor: EditorApi = {
  ownPictures: (also) => ipcRenderer.invoke('backgrounds:list', also),
  addPicture: (jpeg) => ipcRenderer.invoke('backgrounds:add', jpeg),
  removePicture: (id) => ipcRenderer.invoke('backgrounds:remove', id),
  canFindPerson: () => ipcRenderer.invoke('person:there'),
  findPerson: (who, rgb, w, h, how) => ipcRenderer.invoke('person:find', who, rgb, w, h, how.first, how.careful),
  personDone: (who) => ipcRenderer.send('person:done', who),
  setBackground: (look) => ipcRenderer.invoke('editor:background', look),
  onMasks: (cb) => void ipcRenderer.on('editor:masks', (_e, part: number) => cb(part)),
  onStage: (cb) => void ipcRenderer.on('editor:stage', (_e, text) => cb(text)),
  openHowTo: (page) => ipcRenderer.invoke('howto:open', page),
  onShowMe: (cb) => void ipcRenderer.on('show-me', (_e, to: ShowMe) => cb(to)),
  load: () => ipcRenderer.invoke('editor:load'),
  reveal: () => ipcRenderer.invoke('editor:reveal'),
  makeProxy: () => ipcRenderer.invoke('editor:proxy'),
  pickMedia: (kind) => ipcRenderer.invoke('editor:pick-media', kind),
  addMedia: (paths, kind) => ipcRenderer.invoke('editor:add-media', paths, kind),
  saveAsset: (spec) => ipcRenderer.invoke('editor:save-asset', spec),
  transcribeStatus: () => ipcRenderer.invoke('editor:transcribe-status'),
  transcribe: (spec) => ipcRenderer.invoke('editor:transcribe', spec),
  cancelTranscribe: () => ipcRenderer.invoke('editor:transcribe-cancel'),
  aiStatus: () => ipcRenderer.invoke('ai:status'),
  aiAsk: (req) => ipcRenderer.invoke('ai:ask-video', req),
  makePicture: (req) => ipcRenderer.invoke('editor:make-picture', req),
  aiCancel: async () => {
    await Promise.all([ipcRenderer.invoke('ai:cancel'), ipcRenderer.invoke('editor:look-stop')])
  },
  lookChanges: (spec) => ipcRenderer.invoke('editor:look-changes', spec),
  lookEdge: (spec) => ipcRenderer.invoke('editor:look-edge', spec),
  lookPicture: (spec) => ipcRenderer.invoke('editor:look-picture', spec),
  shareStatus: () => ipcRenderer.invoke('share:status'),
  share: (service, path) => ipcRenderer.invoke('share:start', service, path),
  cancelShare: () => ipcRenderer.invoke('share:cancel'),
  onShareProgress: (cb) => {
    const listener = (_e: unknown, p: Parameters<typeof cb>[0]): void => cb(p)
    ipcRenderer.on('share:progress', listener)
    return () => ipcRenderer.removeListener('share:progress', listener)
  },
  undoShare: (link, how) => ipcRenderer.invoke('share:undo', link, how),
  disconnectShare: (service) => ipcRenderer.invoke('share:disconnect', service),
  openShared: (url) => ipcRenderer.invoke('share:open', url),
  copyLink: (url) => ipcRenderer.invoke('share:copy', url),
  aiGuide: (req) => ipcRenderer.invoke('ai:ask-guide', req),
  saveGuide: (req) => ipcRenderer.invoke('editor:save-guide', req),
  aiOpenSettings: () => ipcRenderer.invoke('ai:open-settings'),
  aiReport: () => ipcRenderer.invoke('ai:report'),
  onAiChanged: (cb) => {
    const listener = (): void => cb()
    ipcRenderer.on('ai:changed', listener)
    return () => ipcRenderer.removeListener('ai:changed', listener)
  },
  silentWords: (req) => ipcRenderer.invoke('editor:silent-words', req),
  cleanSound: (req) => ipcRenderer.invoke('editor:clean-sound', req),
  cancelClean: () => ipcRenderer.invoke('editor:clean-cancel'),
  onCleanProgress: (cb) => {
    const listener = (_: unknown, percent: number): void => cb(percent)
    ipcRenderer.on('editor:clean-progress', listener)
    return () => ipcRenderer.removeListener('editor:clean-progress', listener)
  },
  onTranscribeProgress: (cb) => {
    const listener = (_e: IpcRendererEvent, p: { phase: 'model' | 'audio' | 'speech'; percent: number }): void => cb(p)
    ipcRenderer.on('editor:transcribe-progress', listener)
    return () => ipcRenderer.removeListener('editor:transcribe-progress', listener)
  },
  saveText: (spec) => ipcRenderer.invoke('editor:save-text', spec),
  onFlush: (cb) => ipcRenderer.on('editor:flush', () => void cb().finally(() => ipcRenderer.invoke('editor:flushed'))),
  saveProject: (req) => ipcRenderer.invoke('editor:save-project', req),
  grabFrame: (spec) => ipcRenderer.invoke('editor:grab-frame', spec),
  pathFor: (file) => webUtils.getPathForFile(file),
  waveform: (id, buckets) => ipcRenderer.invoke('editor:waveform', id, buckets),
  strip: (id, count) => ipcRenderer.invoke('editor:strip', id, count),
  saveBrand: (brand) => ipcRenderer.invoke('editor:save-brand', brand),
  pickFont: () => ipcRenderer.invoke('editor:pick-font'),
  fontData: (file) => ipcRenderer.invoke('editor:font-data', file),
  save: (req) => ipcRenderer.invoke('editor:save', req),
  cancelExport: () => ipcRenderer.invoke('editor:cancel'),
  discard: () => ipcRenderer.invoke('editor:discard'),
  previewFinal: (req) => ipcRenderer.invoke('editor:preview-final', req),
  finish: () => ipcRenderer.invoke('editor:finish'),
  revealPath: (path) => ipcRenderer.invoke('editor:reveal-path', path),
  onBelowScreen: (cb) => {
    const listener = (_e: IpcRendererEvent, px: number): void => cb(px)
    ipcRenderer.on('editor:below-screen', listener)
    return () => ipcRenderer.removeListener('editor:below-screen', listener)
  },
  onProgress: (cb) => {
    const listener = (_e: IpcRendererEvent, f: number): void => cb(f)
    ipcRenderer.on('editor:progress', listener)
    return () => ipcRenderer.removeListener('editor:progress', listener)
  }
}

contextBridge.exposeInMainWorld('editor', editor)
