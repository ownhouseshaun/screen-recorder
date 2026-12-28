import { resolve } from 'node:path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'

const pages = ['index', 'overlay', 'editor', 'shot', 'audio', 'countdown', 'bar', 'selfview', 'howto'] as const
const preloads = ['index', 'overlay', 'editor', 'shot', 'audio', 'howto'] as const

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    // What the app is registered as with Google and Microsoft, for sharing (see docs/SHARING-SETUP.md). Without them sharing isn't offered.
    define: {
      __SHARE_APPS__: JSON.stringify({
        ...(process.env.SHARE_GOOGLE_ID ? { google: { id: process.env.SHARE_GOOGLE_ID, secret: process.env.SHARE_GOOGLE_SECRET || undefined } } : {}),
        ...(process.env.SHARE_MICROSOFT_ID ? { microsoft: { id: process.env.SHARE_MICROSOFT_ID } } : {})
      })
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: {
        input: Object.fromEntries(preloads.map((p) => [p, resolve(__dirname, `src/preload/${p}.ts`)]))
      }
    }
  },
  renderer: {
    build: {
      rollupOptions: {
        input: Object.fromEntries(pages.map((p) => [p, resolve(__dirname, `src/renderer/${p}.html`)]))
      }
    }
  }
})
