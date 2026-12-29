import { powerSaveBlocker } from 'electron'

/**
 * Windows switches the screen off, and puts the computer to sleep, when nobody touches the mouse or the keyboard for a while. Somebody who records a talk or a meeting
 * doesn't touch them, and from then on there is nothing to record. So as long as the app is at work for the person, that waits.
 */
type How = 'screen' | 'computer'
const KIND = { screen: 'prevent-display-sleep', computer: 'prevent-app-suspension' } as const
const held = new Map<string, { how: How; id: number }>()

/** `screen`: the screen stays on (and with it the computer); `computer`: only the computer; null: it needn't any more. */
export function stayAwake(why: string, how: How | null): void {
  const now = held.get(why)
  if ((now?.how ?? null) === how) return
  const next = how && { how, id: powerSaveBlocker.start(KIND[how]) }
  if (now) powerSaveBlocker.stop(now.id)
  if (next) held.set(why, next)
  else held.delete(why)
}

/** Stays awake until this is done. */
export async function awakeFor<T>(why: string, run: () => Promise<T>): Promise<T> {
  stayAwake(why, 'computer')
  try {
    return await run()
  } finally {
    stayAwake(why, null)
  }
}
