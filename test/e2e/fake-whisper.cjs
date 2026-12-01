#!/usr/bin/env node
'use strict'
// Stands in for whisper-cli in the tests that run from source: it takes the same arguments, checks the same files, prints progress the
// same way and writes the same JSON, with a few made-up sentences spread over the length of the sound.
const fs = require('node:fs')

const args = process.argv.slice(2)
const val = (flag) => {
  const i = args.indexOf(flag)
  return i >= 0 ? args[i + 1] : undefined
}
const model = val('-m')
const wav = val('-f')
const prefix = val('-of')
const lang = val('-l') || 'auto'
if (!model || !fs.existsSync(model)) {
  console.error('whisper_init_from_file: failed to load model')
  process.exit(1)
}
if (!wav || !fs.existsSync(wav) || !prefix) {
  console.error('error: no input file')
  process.exit(2)
}
const seconds = Math.max(1, (fs.statSync(wav).size - 44) / 32000) // 16 kHz, mono, 16-bit
const say = [' Hello and welcome to the demo.', ' [BLANK_AUDIO]', ' First, open the settings page.', ' Then press the save button.', ' (music)', ' That is all, thank you.']
const real = say.filter((t) => !/^ [[(]/.test(t))
const n = say.length
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
for (const pct of [10, 45, 80, 100]) {
  console.error(`whisper_print_progress_callback: progress = ${String(pct).padStart(3)}%`)
  sleep(120)
}
const transcription = say.map((text, i) => {
  const from = Math.round((seconds * 1000 * i) / n)
  const to = Math.round((seconds * 1000 * (i + 1)) / n)
  return { timestamps: { from: '00:00:00,000', to: '00:00:00,000' }, offsets: { from, to }, text }
})
fs.writeFileSync(`${prefix}.json`, JSON.stringify({ systeminfo: 'fake', model: { type: 'fake' }, params: { language: lang }, result: { language: lang === 'auto' ? 'en' : lang }, transcription }))
void real
