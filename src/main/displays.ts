import { execFile } from 'node:child_process'
import type { Rect } from '../shared/types.ts'

export interface DxgiOutput {
  adapter: number
  output: number
  name: string
  left: number
  top: number
  right: number
  bottom: number
}

let cached: Promise<DxgiOutput[]> | null = null

export function invalidateDxgiOutputs(): void {
  cached = null
}

export function dxgiOutputs(helper: string | null): Promise<DxgiOutput[]> {
  if (!cached) cached = probe(helper)
  return cached
}

// FFmpeg's ddagrab addresses monitors by (adapter, output) index, which Electron doesn't expose. The Windows helper goes through them in
// the same order FFmpeg does and reports each one's desktop rectangle, so it can be matched to an Electron display.
async function probe(helper: string | null): Promise<DxgiOutput[]> {
  if (!helper) return []
  return new Promise((resolve) => {
    execFile(helper, ['displays'], { windowsHide: true, timeout: 15000 }, (err, stdout) => resolve(err ? [] : parseDxgiOutputs(String(stdout))))
  })
}

export function parseDxgiOutputs(stdout: string): DxgiOutput[] {
  const line = stdout.trim().split(/\r?\n/).pop() ?? ''
  try {
    const parsed = JSON.parse(line)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

/** Finds the DXGI output whose desktop rectangle matches a display's physical bounds. */
export function matchOutput(outputs: DxgiOutput[], physicalBounds: Rect): DxgiOutput | null {
  const ranked = rankOutputs(outputs, physicalBounds)
  return ranked.length > 0 && ranked[0].score <= 16 ? ranked[0].output : null
}

/**
 * Returns all DXGI outputs sorted by how well their desktop rectangle matches the given bounds.
 * The best match comes first. Used to build a fallback chain of ddagrab attempts so that hybrid-GPU
 * machines (where the best-matched adapter/output fails DDA) still find a working combination.
 */
export function rankOutputs(outputs: DxgiOutput[], physicalBounds: Rect): Array<{ output: DxgiOutput; score: number }> {
  return outputs
    .map((o) => ({
      output: o,
      score:
        Math.abs(o.left - physicalBounds.x) +
        Math.abs(o.top - physicalBounds.y) +
        Math.abs(o.right - o.left - physicalBounds.width) +
        Math.abs(o.bottom - o.top - physicalBounds.height),
    }))
    .sort((a, b) => a.score - b.score)
}
