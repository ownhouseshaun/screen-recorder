/// <reference types="vite/client" />
import type { Api, AudioBridgeApi, EditorApi, HowToApi, OverlayApi, ShotApi } from '../shared/api.ts'

declare global {
  interface Window {
    api: Api
    editor: EditorApi
    howto: HowToApi
    shot: ShotApi
    overlay: OverlayApi
    audioBridge: AudioBridgeApi
  }
}
