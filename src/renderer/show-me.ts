/** Points something out: it comes into view, and a red frame beats round it for a few seconds. Used by "Show me in the app". */
export async function showMe(selector: string): Promise<void> {
  // several places ("a, b"): the first one that is there; a panel can take a moment to open, so the others get their turn a little later
  const places = selector.split(',')
  const find = (n = places.length): HTMLElement | undefined => places.slice(0, n).flatMap((s) => [...document.querySelectorAll<HTMLElement>(s)]).find((e) => e.getClientRects().length > 0)
  for (let i = 0; i < 20 && !find(i < 8 ? 1 : undefined); i++) await new Promise((r) => setTimeout(r, 100))
  const el = find()
  if (!el) return
  el.scrollIntoView({ block: 'center', inline: 'nearest' })
  document.getElementById('show-me')?.remove()
  const frame = document.createElement('div')
  frame.id = 'show-me'
  frame.setAttribute('aria-hidden', 'true')
  frame.style.cssText = 'position:fixed;z-index:99999;pointer-events:none;border:3px solid #ef4444;border-radius:12px;box-shadow:0 0 0 6px rgba(239,68,68,.25)'
  document.body.append(frame)
  frame.animate([{ transform: 'scale(1)', opacity: 1 }, { transform: 'scale(1.06)', opacity: 0.55 }, { transform: 'scale(1)', opacity: 1 }], { duration: 900, iterations: 5 })
  const until = Date.now() + 4500
  const follow = (): void => {
    const r = find()?.getBoundingClientRect()
    if (!r || Date.now() > until || !frame.isConnected) return frame.remove()
    Object.assign(frame.style, { left: `${r.left - 7}px`, top: `${r.top - 7}px`, width: `${r.width + 14}px`, height: `${r.height + 14}px` })
    requestAnimationFrame(follow)
  }
  follow()
  if (el instanceof HTMLButtonElement || el instanceof HTMLInputElement) el.focus({ preventScroll: true })
}
