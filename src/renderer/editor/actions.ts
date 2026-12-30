import type { CameraBackground } from '../../shared/cutout.ts'
import {
  activeClips, addAudioTrack, addCameraClip, addClip, addSound, addVideoTrack, clipEnd, deleteClip, detachSound, duplicateClip, duplicateSound, freezeFrame, insertClipPushing, newId, patchTrack,
  isFloating, removeTrack, setClipSpeed, setSoundSpeed, splitAt, splitSound, trackById, type CleanSound, type Clip, type Overlay, type Project, type Sound, type Track
} from '../../shared/project.ts'
import { BACKDROPS, cleanBackdrop, NEW_BACKDROP, type Backdrop } from '../../shared/backdrop.ts'
import { withKeys, withoutKeys } from '../../shared/key-labels.ts'
import { autoCount, remakeAutoZooms, removeAutoZooms, ZOOM_LEVELS, type ZoomLevel } from '../../shared/auto-zoom.ts'
import { dropTranscript, putTranscript, setSegmentText, toSrt, toText, toVtt, transcriptLines, withCaptions, withoutCaptions, withoutSilent } from '../../shared/transcript.ts'
import type { MediaInfo } from '../../shared/types.ts'
import { CARD_STYLES, newCardClip, newClipFrom, newOverlay, newPipClip, type NewKind } from './defaults.ts'
import { openFold } from './dom.ts'
import type { Store } from './store.ts'

const api = window.editor

const CLEAN_KEY = 'screen-snap-clean-sound'
const BACKDROP_KEY = 'screen-snap-backdrop'
/** The background for every new recording, or null (remembered on this computer). */
export function usualBackdrop(): Backdrop | null {
  try {
    return cleanBackdrop(JSON.parse(localStorage.getItem(BACKDROP_KEY) ?? 'null'))
  } catch {
    return null
  }
}

const LEVEL_KEY = 'screen-snap-zoom-level'
/** How close the automatic zooms go (remembered for the next recording). */
export function zoomLevel(): ZoomLevel {
  const v = localStorage.getItem(LEVEL_KEY)
  return v && v in ZOOM_LEVELS ? (v as ZoomLevel) : 'normal'
}

/** Things the person can do, shared by the buttons, the menus and the keyboard. */
export class Actions {
  /** Called when something was added at a time, so the time line can bring it into view. */
  onReveal: (t: number) => void = () => undefined
  /** Called when a message for the person is worth showing on the stage. */
  onNote: (text: string) => void = () => undefined

  constructor(private readonly store: Store) {}

  addOverlay(kind: NewKind): void {
    const o = newOverlay(kind, this.store)
    this.store.edit((p) => ({ ...p, overlays: [...p.overlays, o] }), { select: { kind: 'overlay', id: o.id } })
    this.store.seek(Math.max(o.start + 0.05, this.store.playhead))
    this.onReveal(o.start)
  }

  /** Makes the zooms (again), as the video is now: for where Z was pressed after a click, or with `every` for every click. */
  makeAutoZooms(level: ZoomLevel = zoomLevel(), every?: boolean): void {
    localStorage.setItem(LEVEL_KEY, level)
    this.store.edit((p) => remakeAutoZooms(every === undefined || !p.clicks ? p : { ...p, clicks: { ...p.clicks, every } }, level))
    if (!autoCount(this.store.project)) this.onNote('There is no good place for a zoom in this video.')
  }

  clearAutoZooms(): void {
    this.store.edit((p) => (autoCount(p) ? removeAutoZooms(p) : null))
  }

  showKeys(on: boolean, where: 'bottom' | 'top' = 'bottom'): void {
    this.store.edit((p) => (on ? withKeys(p, this.store.aspect, where) : withoutKeys(p)))
  }

  /** Changes the background; null takes it away. When it is used for new recordings too, that one follows. */
  setBackdrop(patch: Partial<Backdrop> | null, merge?: string): void {
    this.store.edit((p) => {
      if (!patch) return p.backdrop ? { ...p, backdrop: undefined } : null
      const next = cleanBackdrop({ ...NEW_BACKDROP, colors: BACKDROPS[0].colors, ...p.backdrop, ...patch })
      return next && { ...p, backdrop: next }
    }, { merge })
    if (usualBackdrop() && patch) this.useBackdropAlways(true)
  }

  useBackdropAlways(on: boolean): void {
    const b = this.store.project.backdrop
    if (on && b) localStorage.setItem(BACKDROP_KEY, JSON.stringify(b))
    else if (!on) localStorage.removeItem(BACKDROP_KEY)
  }

  setClicks(patch: { ring?: boolean; color?: string }, merge?: string): void {
    this.store.edit((p) => (p.clicks ? { ...p, clicks: { ...p.clicks, ...patch } } : null), { merge })
  }

  private register(list: MediaInfo[]): void {
    for (const m of list) this.store.media.set(m.id, m)
    if (list.length) this.store.emit('media')
  }

  /**
   * Asks for videos or pictures and puts them on the timeline at the playhead: on the track that has room (so a sequence
   * builds up on one row), or on a new track in front. With `push`, everything after the playhead moves later to make room.
   */
  async addClips(list?: MediaInfo[], push = false): Promise<void> {
    const picked = list ?? (await api.pickMedia('clip'))
    if (!picked.length) return
    this.register(picked)
    const s = this.store
    let at = s.playhead
    for (const m of picked) {
      const clip = newClipFrom(s, m)
      let placed: Clip | undefined
      s.edit(
        (p) => {
          const e = push ? insertClipPushing(p, clip, at) : addClip(p, clip, at)
          placed = e.project.clips.find((c) => c.id === e.select)
          return e.project
        },
        { select: { kind: 'clip', id: clip.id } }
      )
      if (placed) at = clipEnd(placed)
    }
    this.onReveal(s.playhead)
  }

  /** A video or picture in a small window over the video (on a track of its own). */
  async addPip(): Promise<void> {
    const picked = await api.pickMedia('clip')
    const m = picked[0]
    if (!m) return
    this.register([m])
    const s = this.store
    const clip = newPipClip(s, m)
    s.edit(
      (p) => {
        const r = addVideoTrack(p)
        return { ...r.project, clips: [...r.project.clips, { ...clip, track: r.track.id, start: s.playhead }] }
      },
      { select: { kind: 'clip', id: clip.id } }
    )
    this.onReveal(s.playhead)
  }

  /** Puts audio files under the video, each as a sound of its own (as many as are chosen). */
  async addMusic(list?: MediaInfo[]): Promise<void> {
    const picked = (list ?? (await api.pickMedia('music'))).filter((m) => m.kind === 'audio' || m.kind === 'video')
    if (!picked.length) return
    this.register(picked)
    const s = this.store
    const total = s.duration
    const hasVoice = s.project.clips.some((c) => c.kind !== 'image' && c.hasAudio) 
    let last: Sound | null = null
    for (const m of picked) {
      const short = m.duration > 0 && m.duration < total
      const base: Omit<Sound, 'track'> = {
        id: newId('s'), origin: 'music', media: m.id, name: m.name, duration: m.duration, offset: 0, start: 0, speed: 1,
        length: Math.max(0.5, short ? total : Math.min(total, m.duration)), volume: 0.4, fadeIn: 1, fadeOut: 2, loop: short, duck: hasVoice
      }
      s.edit(
        (p) => {
          const r = addSound(p, base)
          last = r.sound
          return r.project
        },
        { select: { kind: 'sound', id: base.id } }
      )
    }
    if (last) this.onReveal((last as Sound).start)
  }

  /** One picker for everything: videos and pictures go onto the timeline, audio files go under it. */
  async addAny(list?: MediaInfo[], push = false): Promise<void> {
    const picked = list ?? (await api.pickMedia('any'))
    if (!picked.length) return
    const audio = picked.filter((m) => m.kind === 'audio')
    const visual = picked.filter((m) => m.kind !== 'audio')
    if (visual.length) await this.addClips(visual, push)
    if (audio.length) await this.addMusic(audio)
  }

  removeSound(id: string): void {
    this.store.edit((p) => ({ ...p, sounds: p.sounds.filter((x) => x.id !== id) }), { select: null })
  }

  /** Takes the sound off the selected piece of video so it can be moved, cut, turned down or saved on its own. */
  detach(id: string): void {
    const s = this.store
    const r = detachSound(s.project, id)
    if (!r) return this.onNote('That piece has no sound to separate.')
    s.edit(() => r.project, { select: { kind: 'sound', id: r.sound.id } })
  }

  /** Puts the camera recording back on the timeline (on a track of its own, lined up with the screen recording). */
  addCamera(): void {
    const s = this.store
    const m = s.media.get('camera')
    if (!m) return
    s.edit((p) => {
      const r = addCameraClip(p, { media: m.id, name: 'Face camera', duration: m.duration, width: m.width, height: m.height, hasAudio: m.hasAudio }, s.cameraOffset, s.aspect)
      return r ? r.project : null
    })
  }

  /** What is behind the person in the picture of the camera. */
  /** Something was chosen, or the slider is being moved (then `done` is false): the player shows it at once. */
  chooseBackground: (v: CameraBackground, url: string, done: boolean) => void = (v, _url, done) => done && this.setCameraBackground(v)

  setCameraBackground(v: CameraBackground): void {
    this.store.edit((p) => ({ ...p, cameraBackground: v.kind === 'none' ? undefined : v }))
  }

  /** The camera's microphone is the voice (the screen recording keeps only its computer sound) — or the screen's microphone is, and the camera goes silent. */
  setCameraVoice(id: string, on: boolean): void {
    const s = this.store
    const camHasAudio = !!s.media.get('camera')?.hasAudio
    s.edit((p) => ({
      ...p,
      clips: p.clips.map((c) => {
        if (c.id === id) return { ...c, hasAudio: on && camHasAudio }
        if (c.kind === 'recording') return { ...c, audioSource: on ? (p.recTracks.pc ? ('pc' as const) : ('none' as const)) : ('mix' as const) }
        return c
      })
    }))
  }

  /** Saves one piece (the video without sound, or just the sound) as its own file. */
  async saveAsset(what: 'video' | 'audio', id: string): Promise<void> {
    const s = this.store
    let spec: { media: string; from: number; to: number; what: 'video' | 'audio'; name: string } | null = null
    const c = s.project.clips.find((x) => x.id === id)
    if (c && c.kind !== 'image') spec = { media: c.media, from: c.in, to: c.out, what, name: c.name }
    const snd = s.project.sounds.find((x) => x.id === id)
    if (snd) spec = { media: snd.media, from: snd.offset, to: snd.offset + Math.min(snd.length * snd.speed, Math.max(0.1, snd.duration - snd.offset)), what: 'audio', name: snd.name }
    if (!spec) return this.onNote('Choose something with sound or video first.')
    if (what === 'video' && spec.media === 'camera' && (s.project.cameraBackground?.kind ?? 'none') !== 'none') this.onNote('Your background is put behind you first. That can take a moment.')
    const r = await api.saveAsset(spec)
    if (r.error) this.onNote(r.error)
    else if (r.path) this.onNote(`Saved: ${r.path}`)
  }

  addTitle(styleId: string): void {
    const style = CARD_STYLES.find((c) => c.id === styleId) ?? CARD_STYLES[0]
    const clip = newCardClip(this.store, style)
    this.store.edit((p) => addClip(p, clip, this.store.playhead).project, { select: { kind: 'clip', id: clip.id } })
    this.onReveal(this.store.playhead)
  }

  // ---------- tracks ----------

  newVideoTrack(): void {
    this.store.edit((p) => addVideoTrack(p).project)
  }

  newAudioTrack(): void {
    this.store.edit((p) => addAudioTrack(p).project)
  }

  setTrack(id: string, patch: Partial<Pick<Track, 'name' | 'muted' | 'hidden' | 'locked'>>): void {
    this.store.edit((p) => patchTrack(p, id, patch), { merge: `track:${id}:${Object.keys(patch)[0]}` })
  }

  deleteTrack(id: string): void {
    const next = removeTrack(this.store.project, id)
    if (!next) return this.onNote('Only an empty track can be removed (one of each kind always stays).')
    this.store.edit(() => next)
  }

  // ---------- cutting, copying, removing ----------

  split(): void {
    const s = this.store
    const t = s.snap(s.playhead)
    if (s.selection?.kind === 'sound') {
      const r = splitSound(s.project, s.selection.id, t)
      if (!r) return this.onNote('Move the playhead into the sound first — you can’t cut right at an edge.')
      s.edit(() => r.project, { select: { kind: 'sound', id: r.select } })
      return
    }
    const sel = s.selection?.kind === 'clip' ? s.selection.id : undefined
    const e = splitAt(s.project, t, sel)
    if (!e) return this.onNote('Move the playhead into a piece first — you can’t cut right at an edge.')
    s.edit(() => e.project, { select: e.select ? { kind: 'clip', id: e.select } : s.selection })
  }

  // ---------- transcript: the speech in the video, written down ----------

  /** The language to listen for ('auto' = work it out). */
  transcribeLanguage = 'auto'
  /** What this build can do (the speech engine, the model); filled in when the Transcript tool is opened. */
  speech: { engine: boolean; model: boolean; former: boolean; modelBytes: number; modelName: string } | null = null
  /** The sound being listened to right now. */
  job: { media: string; phase: 'model' | 'audio' | 'speech'; percent: number } | null = null
  /** Called with every step of progress, so the bar can move without redrawing the panel. */
  onJob: () => void = () => undefined

  async refreshSpeech(): Promise<void> {
    const st = await api.transcribeStatus()
    if (JSON.stringify(st) === JSON.stringify(this.speech)) return
    this.speech = st
    this.store.emit('media')
  }

  /** Writes down the speech in one sound file; the first time, the speech model is downloaded first. */
  async transcribe(media: string): Promise<void> {
    if (this.job) return
    this.job = { media, phase: this.speech?.model ? 'audio' : 'model', percent: 0 }
    this.store.emit('media')
    const off = api.onTranscribeProgress((p) => {
      if (!this.job) return
      this.job = { ...this.job, phase: p.phase, percent: p.percent }
      this.onJob()
    })
    const r = await api.transcribe({ media, language: this.transcribeLanguage })
    off()
    this.job = null
    if (r.ok) {
      if (!r.segments.length) this.onNote('No speech was found in that sound.')
      openFold('tr-lines')
      // (when the TV is taken out of the sound, what it says is not in the transcript either)
      const silent = await this.silent(media, this.store.project.clean?.[media], r.segments)
      this.store.edit((p) => withoutSilent(putTranscript(p, { media, language: r.language, made: Date.now(), by: r.by, segments: r.segments }), media, silent))
    } else if (r.error !== 'Stopped.') this.onNote(r.error)
    await this.refreshSpeech()
    this.store.emit('media')
  }

  /** The words of a sound that can't be heard any more since the noise (and a TV) was taken out of it. */
  private async silent(media: string, how: CleanSound | undefined, segments = this.store.project.transcripts?.[media]?.segments ?? []): Promise<Array<[number, number]>> {
    const words = segments.flatMap((x) => (x.words ?? []).map((w): [number, number] => [w.a, w.b]))
    return how?.others && words.length ? api.silentWords({ media, how, words }) : []
  }

  /** The sound the noise is being taken out of right now, and how far that is. */
  cleaning: { media: string; percent: number } | null = null
  onCleaning: () => void = () => undefined
  /** How it was done the last time (remembered on this computer). */
  cleanHow: CleanSound = ((): CleanSound => {
    try {
      const j = JSON.parse(localStorage.getItem(CLEAN_KEY) ?? '{}') as Partial<CleanSound>
      return { level: j.level === 'strong' ? 'strong' : 'normal', others: j.others !== false }
    } catch {
      return { level: 'normal', others: true }
    }
  })()

  /** Takes the noise out from behind the voice in these sounds, or (null) puts everything back as it was recorded. */
  async setClean(media: string[], how: CleanSound | null, auto = false): Promise<void> {
    const s = this.store
    if (this.cleaning) return
    s.bare = false
    if (!how) return s.edit((p) => media.reduce<Project>((q, m) => withoutSilent(q, m, []), { ...p, clean: Object.fromEntries(Object.entries(p.clean ?? {}).filter(([m]) => !media.includes(m))) }))
    if (!auto) {
      this.cleanHow = how
      localStorage.setItem(CLEAN_KEY, JSON.stringify(how))
    }
    let others = 0
    let talk = false
    let hushed = 0
    for (const m of media) {
      this.cleaning = { media: m, percent: 0 }
      s.emit('media')
      const off = api.onCleanProgress((percent) => {
        if (this.cleaning) this.cleaning.percent = percent
        this.onCleaning()
      })
      // (where words are said is never closed off)
      const words = (s.project.transcripts?.[m]?.segments ?? []).flatMap((x) => (x.words ?? []).map((w): [number, number] => [w.a, w.b]))
      const r = await api.cleanSound({ media: m, how, auto, words })
      off()
      this.cleaning = null
      if (!r.ok) {
        if (r.error !== 'Stopped.') this.onNote(r.error)
        return s.emit('media')
      }
      s.media.set(r.info.id, r.info)
      others += r.others
      talk ||= how.others && !r.how.others
      const silent = await this.silent(m, r.how)
      hushed += silent.length
      s.edit((p) => withoutSilent({ ...p, clean: { ...p.clean, [m]: r.how } }, m, silent))
    }
    this.onNote(
      talk ? 'The background noise is taken out. There is a second voice, about as loud as yours, that talks a lot: that was left in. If it is a TV, switch “Also a TV or people further away” on.'
        : others >= 0.5 ? `The background noise is taken out, and ${others < 1.5 ? 'a second' : `${Math.round(others)} seconds`} of other voices behind you${hushed ? ' (their words are out of the transcript too)' : ''}. Should they be heard? Switch “Also a TV or people further away” off.`
          : 'The background noise is taken out. Your recording itself has not changed: switch it off and the sound is as it was.'
    )
  }

  /** The cleaned copies for a step of the AI helper: they are made (or found), and nothing in the video changes yet. What went wrong comes back as words. */
  async cleanedCopies(media: string[], how: CleanSound): Promise<Array<{ media: string; how: CleanSound; silent: Array<[number, number]> }> | string> {
    const s = this.store
    if (this.cleaning) return 'The noise is being taken out of another sound just now.'
    const out: Array<{ media: string; how: CleanSound; silent: Array<[number, number]> }> = []
    for (const m of media) {
      this.cleaning = { media: m, percent: 0 }
      s.emit('media')
      const off = api.onCleanProgress((percent) => {
        if (this.cleaning) this.cleaning.percent = percent
        this.onCleaning()
      })
      const words = (s.project.transcripts?.[m]?.segments ?? []).flatMap((x) => (x.words ?? []).map((w): [number, number] => [w.a, w.b]))
      const r = await api.cleanSound({ media: m, how, words }).catch(() => ({ ok: false as const, error: 'Something went wrong while the noise was taken out.' }))
      off()
      this.cleaning = null
      s.emit('media')
      if (!r.ok) return r.error
      s.media.set(r.info.id, r.info)
      out.push({ media: m, how: r.how, silent: await this.silent(m, r.how) })
    }
    return out
  }

  /** Puts files the person picked (or had made) among those of the video, without using them yet. */
  know(list: MediaInfo[]): void {
    this.register(list)
  }

  /** Sounds that were cleaned in an older version are cleaned again when their video is opened: it is done much better now. */
  async cleanAgain(list: Array<[string, CleanSound]>): Promise<void> {
    for (const [media, how] of list) await this.setClean([media], how, true)
  }

  /** A transcript from before this was done: what the TV says leaves it when the video is opened. */
  async hushTranscripts(): Promise<void> {
    for (const [media, how] of Object.entries(this.store.project.clean ?? {})) {
      const silent = await this.silent(media, how)
      const next = withoutSilent(this.store.project, media, silent)
      if (next !== this.store.project && this.store.project.clean?.[media] === how) this.store.edit((p) => withoutSilent(p, media, silent))
    }
  }

  stopCleaning(): void {
    void api.cancelClean()
  }

  cancelTranscribe(): void {
    void api.cancelTranscribe()
  }

  setLine(media: string, segment: string, text: string): void {
    this.store.edit((p) => setSegmentText(p, media, segment, text), { merge: `tx:${segment}` })
  }

  removeTranscript(media: string): void {
    this.store.edit((p) => dropTranscript(p, media))
  }

  addCaptions(): void {
    const s = this.store
    if (!transcriptLines(s.project).length) return this.onNote('There are no words to caption yet: transcribe a sound first.')
    s.edit((p) => withCaptions(p))
  }

  removeCaptions(): void {
    this.store.edit((p) => withoutCaptions(p))
  }

  /** Saves the words of the whole video as text or subtitles, asking where. */
  async saveTranscript(ext: 'txt' | 'srt' | 'vtt'): Promise<void> {
    const lines = transcriptLines(this.store.project)
    if (!lines.length) return this.onNote('There is nothing to save yet: transcribe a sound first.')
    const content = ext === 'srt' ? toSrt(lines) : ext === 'vtt' ? toVtt(lines) : toText(lines)
    const r = await api.saveText({ name: 'Transcript', ext, content })
    if (r.error) this.onNote(r.error)
    else if (r.path) this.onNote(`Saved ${r.path.split(/[\\/]/).pop()}`)
  }

  /** How long the next freeze frame holds, in seconds (set in the piece's settings, used by every freeze button). */
  freezeHold = 2

  /**
   * Freezes the picture at the playhead for `hold` seconds: takes a still of that exact moment and puts it between the two halves
   * of the piece (everything after moves later). It is the selected piece when that is showing at the playhead, otherwise the
   * piece in front of the screen (not a small window) that is playing there.
   */
  async freeze(hold = this.freezeHold): Promise<void> {
    const s = this.store
    const p = s.project
    const t = s.snap(s.playhead)
    const usable = (c: Clip): boolean => {
      const tr = trackById(p, c.track)
      return c.kind !== 'image' && !c.card && t > c.start + 0.1 && t < clipEnd(c) - 0.1 && !!tr && !tr.locked && !tr.hidden
    }
    const showing = activeClips(p, t).filter(usable).reverse()
    const c = s.selectedClip && usable(s.selectedClip) ? s.selectedClip : (showing.find((k) => !isFloating(k)) ?? showing[0])
    if (!c) return this.onNote('Move the playhead onto the video first (not right at the start or end of a piece), then freeze.')
    const source = c.in + (t - c.start) * c.speed
    const got = await api.grabFrame({ media: c.kind === 'recording' ? 'recording' : c.media, time: source, crop: c.kind === 'recording' ? p.crop : null })
    if ('error' in got) return this.onNote(got.error)
    this.register([got])
    const e = freezeFrame(s.project, c.id, t, { media: got.id, name: got.name, width: got.width, height: got.height }, hold)
    if (!e) return this.onNote('That piece can’t be frozen here.')
    s.edit(() => e.project, { select: e.select ? { kind: 'clip', id: e.select } : s.selection })
    this.onReveal(t)
  }

  /** Deletes whatever is selected. A piece of video closes the gap on every track, unless `ripple` is off (then it leaves a gap). */
  deleteSelected(ripple = true): void {
    const s = this.store
    const sel = s.selection
    if (!sel) return this.onNote('Click a piece of the video, a comment or a sound first, then delete it.')
    if (sel.kind === 'clip') {
      const e = deleteClip(s.project, sel.id, ripple)
      if (!e) return this.onNote('That is the only piece of video, so it can’t be removed.')
      s.edit(() => e.project, { select: null })
    } else if (sel.kind === 'overlay') s.edit((p) => ({ ...p, overlays: p.overlays.filter((o) => o.id !== sel.id) }), { select: null })
    else if (sel.kind === 'sound') this.removeSound(sel.id)
  }

  duplicate(): void {
    const s = this.store
    if (s.selection?.kind === 'clip') {
      const e = duplicateClip(s.project, s.selection.id)
      if (e) s.edit(() => e.project, { select: e.select ? { kind: 'clip', id: e.select } : null })
      return
    }
    if (s.selection?.kind === 'sound') {
      const r = duplicateSound(s.project, s.selection.id)
      if (r) s.edit(() => r.project, { select: { kind: 'sound', id: r.select } })
      return
    }
    const o = s.selectedOverlay
    if (!o) return
    const len = o.end - o.start
    const start = Math.min(Math.max(0, s.duration - len), o.end + 0.1)
    const copy = { ...JSON.parse(JSON.stringify(o)), id: newId('o'), start, end: start + len } as Overlay
    if ('x' in copy && 'y' in copy && copy.kind !== 'step') {
      copy.x = Math.min(0.9, copy.x + 0.03)
      copy.y = Math.min(0.9, copy.y + 0.03)
    }
    s.edit((p) => ({ ...p, overlays: [...p.overlays, copy] }), { select: { kind: 'overlay', id: copy.id } })
    s.seek(copy.start + 0.05)
  }

  /** Plays the selected piece or sound faster or slower. */
  setSpeed(speed: number): void {
    const s = this.store
    const sel = s.selection
    if (sel?.kind === 'clip') s.edit((p) => setClipSpeed(p, sel.id, speed), { merge: `speed:${sel.id}` })
    else if (sel?.kind === 'sound') s.edit((p) => setSoundSpeed(p, sel.id, speed), { merge: `speed:${sel.id}` })
  }
}
