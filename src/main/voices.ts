import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'
import { Voices } from '../shared/sounds/voices.ts'

let known: Voices | null = null
/** The networks that tell one voice from another (resources/voices.bin); read when they are first needed. */
export const voices = (): Voices => (known ??= new Voices(readFileSync(join(app.getAppPath(), 'resources', 'voices.bin'))))
