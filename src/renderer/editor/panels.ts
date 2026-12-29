import { BackgroundChoice } from '../cutout/choice.ts'
import type { CameraBackground } from '../../shared/cutout.ts'
import { cleanLook, clipLength, DISSOLVE, MAX_FREEZE, MIN_FREEZE, isFloating, isFullBox, isNeutralLook, LOOK_PRESETS, LOOK_RANGE, lookPresetId, MAX_SPEED, MIN_SPEED, moveClip, RECORDING_PC, voiceMedia, windowCorner, type CleanSound, type Fade, type Clip, type ClipShape, type Corner, type Look, type Overlay, type Sound, type TextOverlay, type TitleCard } from '../../shared/project.ts'
import { BACKDROPS, PAD_RANGE, RADIUS_RANGE } from '../../shared/backdrop.ts'
import { hasKeys } from '../../shared/key-labels.ts'
import { autoCount, type ZoomLevel } from '../../shared/auto-zoom.ts'
import { usualBackdrop, zoomLevel, type Actions } from './actions.ts'
import type { AskAi } from './ask-ai.ts'
import { openBrandKit } from './brand.ts'
import { CARD_STYLES, SYSTEM_FONTS } from './defaults.ts'
import { WordList } from './word-list.ts'
import { audibleMedia, clock, hasCaptions, mediaOfPiece, spokenLines } from '../../shared/transcript.ts'
import { LANGUAGES, languageName } from '../../shared/whisper.ts'
import { button, foldSection, h, number, range, section, select, toggle } from './dom.ts'
import { luminance } from './draw.ts'
import { levelEditor } from './level.ts'
import { overlayLabel } from './timeline.ts'
import { fmtTime, type Store, type Tool } from './store.ts'

const PRESET_COLORS = ['#ffffff', '#111827', '#fde047', '#ef4444', '#3b82f6', '#22c55e']

const TOOLS: Array<{ id: Tool; label: string; icon: string }> = [
  { id: 'ai', label: 'Ask AI', icon: 'M10 4l1.8 4.7L16.5 10.5l-4.7 1.8L10 17l-1.8-4.7L3.5 10.5l4.7-1.8zM18 14l.9 2.1L21 17l-2.1.9L18 20l-.9-2.1L15 17l2.1-.9z' },
  { id: 'comments', label: 'Comments', icon: 'M4 5h16v11H9l-5 4z' },
  { id: 'shapes', label: 'Shapes', icon: 'M4 4h9v9H4zM11 11h9v9h-9z' },
  { id: 'zoom', label: 'Zoom', icon: 'M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM15.5 15.5L21 21M10.5 7.5v6M7.5 10.5h6' },
  { id: 'background', label: 'Background', icon: 'M3 4h18v16H3zM7 8h10v8H7z' },
  { id: 'media', label: 'Media', icon: 'M3 6h18v12H3zM10 9v6l5-3z' },
  { id: 'music', label: 'Audio', icon: 'M9 18V6l10-2v12M9 18a3 3 0 1 1-3-3 3 3 0 0 1 3 3zM19 16a3 3 0 1 1-3-3 3 3 0 0 1 3 3z' },
  { id: 'titles', label: 'Titles', icon: 'M5 6h14M12 6v13M9 19h6' },
  { id: 'transcript', label: 'Transcript', icon: 'M5 4h14v16H5zM8 9h8M8 13h8M8 17h5' },
  { id: 'cut', label: 'Cut', icon: 'M6 6l12 12M6 18L18 6M6 6a2.5 2.5 0 1 0 0 .01M6 18a2.5 2.5 0 1 0 0 .01' },
  { id: 'crop', label: 'Crop', icon: 'M7 3v14h14M3 7h14v14' }
]

function icon(path: string): SVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  p.setAttribute('d', path)
  svg.append(p)
  return svg
}

/** The title of the panel next to the tools, with the cross that closes it. */
export const drawerHead = (title: string, store: Store): HTMLElement =>
  h('div', { class: 'drawer-head' },
    h('h2', { class: 'drawer-title', text: title }),
    h('button', { type: 'button', class: 'drawer-close', 'aria-label': 'Close this panel', title: 'Close this panel (or click the tool again)', text: '✕', onClick: () => {
      const { tool } = store
      store.setDrawer(false)
      document.getElementById(`tool-${tool}`)?.focus()
    } }))

/** The tool rail and its drawer on the left, and the settings of whatever is selected on the right. */
export class Panels {
  private sig = ''

  constructor(
    private readonly store: Store,
    private readonly actions: Actions,
    private readonly els: { rail: HTMLElement; drawer: HTMLElement; props: HTMLElement },
    private readonly crop: { fit: () => void; select: HTMLSelectElement },
    private readonly askAi: AskAi
  ) {
    for (const t of TOOLS) {
      const b = h('button', { type: 'button', class: 'rail-btn', id: `tool-${t.id}`, 'aria-pressed': 'false', title: t.label, 'aria-controls': 'drawer', onClick: (e: MouseEvent) => {
        // clicking the tool that is open closes its panel (the second half of a double-click doesn't count)
        if (e.detail > 1) return
        if (store.drawerOpen && store.tool === t.id) store.setDrawer(false)
        else store.setTool(t.id)
      } }, icon(t.icon), h('span', { text: t.label }))
      els.rail.append(b)
      if (t.id === 'ai') els.rail.append(h('div', { class: 'rail-line', 'aria-hidden': 'true' }))
    }
    store.on((what) => {
      if (what === 'playhead' && store.tool === 'transcript') this.markLine()
      if (what === 'tool' && store.tool === 'transcript') void actions.refreshSpeech()
      if (what === 'tool') this.renderRail()
      if (what === 'tool' || what === 'media' || what === 'brand') this.renderDrawer()
      if (what === 'selection' || what === 'media' || what === 'brand') this.renderProps(true)
      if (what === 'project') {
        this.renderDrawer()
        this.renderProps(false)
      }
    })
    actions.onJob = () => this.paintJob()
    actions.onCleaning = () => this.paintNoise()
    this.renderRail()
    this.renderDrawer()
    this.renderProps(true)
  }

  private renderRail(): void {
    for (const t of TOOLS) this.els.rail.querySelector(`#tool-${t.id}`)?.setAttribute('aria-pressed', String(this.store.drawerOpen && this.store.tool === t.id))
  }

  // ---------- drawer ----------

  private tile(id: string, label: string, preview: HTMLElement | string, onClick: () => void, short?: string): HTMLElement {
    // the label on the tile is the short form; the full name shows when the pointer rests on it
    return h('button', { type: 'button', class: 'tile', id, title: label, 'aria-label': label, onClick }, typeof preview === 'string' ? h('span', { class: 'tile-prev', text: preview }) : preview, h('span', { class: 'tile-label', text: short ?? label.split(' ')[0] }))
  }

  private renderDrawer(): void {
    const s = this.store
    const a = this.actions
    const d = this.els.drawer
    const heading = (t: string): HTMLElement => drawerHead(t, s)
    const tip = (t: string): HTMLElement => h('p', { class: 'tip', text: t })
    if (s.tool === 'ai') {
      // it draws itself, and stays in place so what is being typed is never lost
      if (d.firstElementChild !== this.askAi.root) d.replaceChildren(this.askAi.root)
      return
    }
    const kids: HTMLElement[] = []
    switch (s.tool) {
      case 'comments':
        kids.push(
          heading('Comments & callouts'),
          button('+ Add a comment', () => a.addOverlay('bubble'), 'primary wide', { id: 'add-comment' }),
          h('div', { class: 'tiles' },
            this.tile('add-bubble', 'Speech bubble', h('span', { class: 'prev-bubble', text: 'Bubble' }), () => a.addOverlay('bubble')),
            this.tile('add-note', 'Sticky note', h('span', { class: 'prev-note', text: 'Note' }), () => a.addOverlay('note')),
            this.tile('add-text', 'Plain text', h('span', { class: 'prev-text', text: 'Text' }), () => a.addOverlay('text'))
          ),
          tip('A comment appears on the video from where the playhead is. Drag it on the video to move it, and use the timeline to change when it is shown.')
        )
        if (s.project.keys?.at.length) {
          const on = hasKeys(s.project)
          const top = s.project.overlays.some((o) => o.keys && 'y' in o && o.y < 0.5)
          kids.push(
            h('h2', { class: 'drawer-sub', text: 'Shortcuts you pressed' }),
            toggle('Show them in the video', on, (v) => a.showKeys(v), 'keys-on')
          )
          if (on) kids.push(
            section('Where', select([['bottom', 'At the bottom'], ['top', 'At the top']], top ? 'top' : 'bottom', (v) => a.showKeys(true, v as 'bottom' | 'top'), 'keys-where')),
            tip('Each one is a piece on the timeline: move it, change its words or delete it.')
          )
        }
        break
      case 'shapes':
        kids.push(
          heading('Shapes'),
          h('div', { class: 'tiles' },
            this.tile('add-arrow', 'Arrow', h('span', { class: 'prev-arrow', text: '➜' }), () => a.addOverlay('arrow')),
            this.tile('add-box', 'Highlight box', h('span', { class: 'prev-box' }), () => a.addOverlay('box'), 'Box'),
            this.tile('add-step', 'Numbered step', h('span', { class: 'prev-step', text: '1' }), () => a.addOverlay('step'), 'Step')
          ),
          h('h2', { class: 'drawer-sub', text: 'Handy for screen recordings' }),
          h('div', { class: 'wide-list' },
            button('◎  Spotlight a spot', () => a.addOverlay('spotlight'), 'ghost wide', { id: 'add-spotlight' }),
            button('▦  Blur or hide something', () => a.addOverlay('blur'), 'ghost wide', { id: 'add-blur' }),
            button('⌕  Zoom in on an area', () => a.addOverlay('zoom'), 'ghost wide', { id: 'add-zoom' })
          ),
          tip('Spotlight darkens everything except one area. Blur hides private details. Zoom glides in on part of the screen, then back out.')
        )
        break
      case 'background': {
        const b = s.project.backdrop
        // dragging a slider changes the edit all the time: the panel then stays as it is, or the slider would be gone from under the mouse
        const sig = JSON.stringify([b?.colors, b?.shadow, !!usualBackdrop()])
        if (b && d.dataset.backdrop === sig && d.querySelector('#backdrop-pad')) {
          for (const [id, v] of [['backdrop-pad', b.pad], ['backdrop-radius', b.radius]] as const) {
            const el = d.querySelector<HTMLInputElement>(`#${id}`)!
            if (document.activeElement !== el) el.value = String(v)
          }
          return
        }
        d.dataset.backdrop = sig
        const same = (c: [string, string]): boolean => !!b && b.colors.every((x, i) => x.toLowerCase() === c[i].toLowerCase())
        kids.push(
          heading('Background'),
          tip('A coloured background round your video, with round corners. The recording itself stays as sharp as it is.'),
          h('div', { class: 'backdrops', role: 'group', 'aria-label': 'Background' },
            h('button', { type: 'button', class: `backdrop-pick none${b ? '' : ' on'}`, id: 'backdrop-none', title: 'No background', 'aria-pressed': String(!b), onClick: () => a.setBackdrop(null) }, h('span', { text: 'None' })),
            ...BACKDROPS.map((x) => h('button', {
              type: 'button', class: `backdrop-pick${same(x.colors) ? ' on' : ''}`, id: `backdrop-${x.id}`, title: x.name, 'aria-label': x.name, 'aria-pressed': String(same(x.colors)),
              style: `background:linear-gradient(135deg, ${x.colors[0]}, ${x.colors[1]})`, onClick: () => a.setBackdrop({ colors: x.colors })
            })))
        )
        if (!b) break
        const color = (i: 0 | 1, title: string): HTMLElement => {
          const el = h('input', { type: 'color', class: 'swatch-custom', id: `backdrop-color-${i + 1}`, value: b.colors[i], title, 'aria-label': title })
          // (while a colour is being picked the panel stays too: only `change` draws it anew)
          el.addEventListener('change', () => a.setBackdrop({ colors: (i ? [b.colors[0], el.value] : [el.value, b.colors[1]]) as [string, string] }))
          return el
        }
        kids.push(
          section('Your own colours', h('div', { class: 'swatches' }, color(0, 'Colour at the top left'), color(1, 'Colour at the bottom right'))),
          section('Space around the video', range(b.pad, PAD_RANGE[0], PAD_RANGE[1], 0.005, (v) => a.setBackdrop({ pad: v }, 'backdrop-pad'), (v) => `${Math.round(v * 100)}%`, 'backdrop-pad')),
          section('Round corners', range(b.radius, RADIUS_RANGE[0], RADIUS_RANGE[1], 1, (v) => a.setBackdrop({ radius: v }, 'backdrop-radius'), (v) => (v ? String(v) : 'Off'), 'backdrop-radius')),
          toggle('Shadow', b.shadow, (on) => a.setBackdrop({ shadow: on }), 'backdrop-shadow'),
          toggle('Use for new recordings too', !!usualBackdrop(), (on) => a.useBackdropAlways(on), 'backdrop-always')
        )
        break
      }
      case 'zoom': {
        const clicks = s.project.clicks
        const n = autoCount(s.project)
        kids.push(heading('Zoom'), button('+ Zoom in on an area', () => a.addOverlay('zoom'), 'primary wide', { id: 'zoom-add' }))
        const spots = clicks?.spots?.length ?? 0
        const presses = clicks?.at.filter((k) => !k.up).length ?? 0
        kids.push(h('h2', { class: 'drawer-sub', text: 'Click and press Z' }))
        if (n || spots) {
          kids.push(
            h('p', { class: 'tip', id: 'auto-zoom-count', text: `${n === 1 ? 'One zoom' : `${n || 'No'} zooms`} ${clicks?.every ? 'from your clicks' : 'where you clicked and pressed Z'}.` }),
            section('How close', select([['gentle', 'A little'], ['normal', 'Closer'], ['close', 'Very close']], zoomLevel(), (v) => a.makeAutoZooms(v as ZoomLevel), 'auto-zoom-level')),
            button(n ? '↻  Make them again' : '⌕  Put them back', () => a.makeAutoZooms(undefined, spots ? false : undefined), 'ghost wide', { id: 'auto-zoom-make' })
          )
          if (n) kids.push(button('Remove them all', () => a.clearAutoZooms(), 'ghost wide', { id: 'auto-zoom-clear' }))
          kids.push(tip('Each one is a piece on the timeline: drag it, stretch it, or click it to change it. Ones you changed stay when the others are made again.'))
        } else kids.push(h('p', { class: 'tip', id: 'auto-zoom-none', text: 'While you record, click a spot and press Z straight away: the video zooms in right there. It never zooms in by itself.' }))
        if (!clicks || !presses) break
        if (!clicks.every || !n) kids.push(button(`Zoom in at every click (${presses})`, () => a.makeAutoZooms(undefined, true), 'ghost wide', { id: 'auto-zoom-clicks' }))
        kids.push(toggle('Show a ring at every click', clicks.ring, (on) => a.setClicks({ ring: on }), 'click-ring'))
        if (clicks.ring) kids.push(this.swatches(clicks.color, (c) => a.setClicks({ color: c }, 'ring-color'), { id: 'click-ring-color' }))
        break
      }
      case 'media': {
        const added = [...s.media.values()].filter((m) => m.kind !== 'audio' && m.id !== 'recording' && m.id !== 'camera')
        kids.push(
          heading('Media'),
          button('+ Add videos, pictures or audio', () => void a.addAny(), 'primary wide', { id: 'add-media' }),
          tip('Choose as many files as you like. Videos and pictures go into the video at the playhead, one after another; audio files go under it as sounds.'),
          button('⇥  Insert at the playhead and push the rest later', () => void a.addAny(undefined, true), 'ghost wide', { id: 'insert-media', title: 'Opens room for it on every track, so nothing is covered' }),
          button('▣  Add as picture-in-picture', () => void a.addPip(), 'ghost wide', { id: 'add-pip' }),
          tip('Shows it in a small window over the video instead — handy for a logo or a second view.')
        )
        if (s.media.has('camera')) {
          const onTimeline = s.project.clips.some((c) => c.media === 'camera')
          kids.push(
            h('h2', { class: 'drawer-sub', text: 'Your face camera' }),
            onTimeline
              ? tip('It was recorded with the screen and has a row of its own in the timeline (Face cam). Click it on the video or in the timeline to move, trim, split, speed up, fade or delete it on its own.')
              : button('Put my face camera back', () => a.addCamera(), 'ghost wide', { id: 'show-camera' })
          )
          if (onTimeline && this.offerBackground) kids.push(this.backgroundSection('media'))
        }
        if (added.length) {
          kids.push(
            h('h2', { class: 'drawer-sub', text: 'Added so far' }),
            h('div', { class: 'wide-list' }, ...added.map((m) => button(`${m.name}`, () => void a.addClips([m]), 'ghost wide small', { title: 'Add it again at the playhead' })))
          )
        }
        break
      }
      case 'music':
        kids.push(
          heading('Audio'),
          ...this.noiseSection('noise', voiceMedia(s.project)),
          button('+ Add audio files', () => void a.addMusic(), 'primary wide', { id: 'add-music' }),
          tip('Choose one or many songs, voice-overs or sounds you have the right to use. Each one sits on its own bar under the video: drag it to move it, drag its ends to trim it, and use Split and Duplicate like on any other piece.'),
          ...(s.project.sounds.length
            ? [
                h('h2', { class: 'drawer-sub', text: 'In this video' }),
                h('div', { class: 'wide-list' },
                  ...s.project.sounds.map((m) =>
                    button(m.name, () => { s.select({ kind: 'sound', id: m.id }); s.seek(m.start) }, `ghost wide small${s.selection?.kind === 'sound' && s.selection.id === m.id ? ' on' : ''}`, { title: 'Select it' })))
              ]
            : []),
          tip('To work with the sound of a video or of your recording on its own, click that piece on the timeline and choose “Separate the sound”.')
        )
        break
      case 'titles':
        kids.push(
          heading('Title cards'),
          tip('A title card is a full-screen page with your words on it, for the start or end of the video, or to introduce a part. It goes in at the playhead.'),
          h('div', { class: 'tiles' }, ...CARD_STYLES.map((c) => this.tile(`add-title-${c.id}`, c.label, h('span', { class: `prev-card ${c.id}`, text: 'Title' }), () => a.addTitle(c.id), c.id === 'brand' ? 'Brand' : undefined)))
        )
        break
      case 'transcript':
        kids.push(...this.transcriptDrawer())
        break
      case 'cut':
        kids.push(
          heading('Cut'),
          tip('Move the playhead to where you want to cut, then press Split. Click a piece and press Delete to take it out — what is after it moves up to close the gap. Drag the ends of a piece to trim it.'),
          button('✂  Split at the playhead  (S)', () => a.split(), 'primary wide', { id: 'cut-split' }),
          button('❄  Freeze frame here', () => void a.freeze(), 'ghost wide', { id: 'cut-freeze', title: 'Hold the picture at the playhead for a few seconds (set how long in the settings of a piece)' }),
          button('Delete the selected piece  (Del)', () => a.deleteSelected(), 'ghost wide', { id: 'cut-delete' })
        )
        break
      case 'crop':
        kids.push(heading('Crop'), tip('Drag the box on the video to choose the part to keep. Everything else is cut off from the whole video.'))
        kids.push(h('div', { class: 'psec' }, h('h3', { text: 'Shape' }), this.cropControls()))
        break
    }
    d.replaceChildren(...kids)
  }

  // ---------- background noise ----------

  /** Taking the noise out from behind a voice: one switch, and once it is on what more there is to choose. */
  private noiseSection(id: string, media: string[]): HTMLElement[] {
    if (!media.length) return []
    const s = this.store
    const a = this.actions
    const clean = s.project.clean ?? {}
    const busy = !!a.cleaning && media.includes(a.cleaning.media)
    const on = media.every((m) => clean[m])
    const how = media.map((m) => clean[m]).find(Boolean) ?? a.cleanHow
    const lever = toggle('Remove background noise', on || busy, (v) => void a.setClean(media, v ? a.cleanHow : null, true), `${id}-on`)
    lever.querySelector('input')!.disabled = !!a.cleaning
    const out: HTMLElement[] = [lever]
    if (busy) {
      out.push(h('div', { class: 'tr-job' },
        h('div', { class: 'tr-job-row' }, h('span', { class: 'noise-label', text: this.noiseText() }), button('Stop', () => a.stopCleaning(), 'ghost small', { id: `${id}-stop` })),
        h('div', { class: 'tr-progress' }, h('i', { class: 'noise-bar', style: `width:${a.cleaning!.percent}%` }))))
    } else if (on) {
      const others = toggle('Also a TV or people further away', how.others, (v) => void a.setClean(media, { ...how, others: v }), `${id}-others`)
      out.push(
        h('div', { class: 'noise-row' }, h('span', { class: 'muted', text: 'How much' }), select([['normal', 'Normal'], ['strong', 'Strong']], how.level, (v) => void a.setClean(media, { ...how, level: v as CleanSound['level'] }), `${id}-level`)),
        others,
        button(s.bare ? 'Now without: hear it cleaned' : 'Hear it without', () => {
          s.bare = !s.bare
          s.emit('media')
        }, `ghost wide small${s.bare ? ' on' : ''}`, { id: `${id}-compare`, title: 'Switches between the cleaned sound and the sound as it was recorded, also while it plays' })
      )
    }
    out.push(h('p', { class: 'tip', text: on ? 'Your recording itself has not changed. Switch this off and the sound is as it was.' : 'Takes away what is behind your voice: a fan, hum, typing, a TV. Your recording itself is not changed.' }))
    return [h('div', { class: 'psec noise', id: `${id}-section` }, ...out)]
  }

  private noiseText(): string {
    return `Cleaning the sound… ${this.actions.cleaning?.percent ?? 0}%`
  }

  /** Moves the bar (and its words) without drawing the panels again. */
  private paintNoise(): void {
    for (const e of document.querySelectorAll<HTMLElement>('.noise-bar')) e.style.width = `${this.actions.cleaning?.percent ?? 100}%`
    for (const e of document.querySelectorAll<HTMLElement>('.noise-label')) e.textContent = this.noiseText()
  }

  // ---------- transcript ----------

  private words: WordList | null = null

  /** What a sound file is called in the Transcript tool. */
  private speechName(media: string): string {
    if (media === 'recording-mic') return 'Microphone'
    if (media === 'recording-pc') return 'Computer sound'
    if (media === 'recording') return 'Recording sound'
    if (media === 'camera') return 'Microphone'
    return this.store.media.get(media)?.name ?? media
  }

  /** In the settings of a piece (or sound) that has speech: a way into the Transcript tool for it (folded away to start with). */
  /** What is behind the person: next to the camera's other settings, and under Media. */
  private readonly backgrounds = {
    props: new BackgroundChoice(window.editor, (v, url, done) => this.actions.chooseBackground(v, url, done), { none: '' }),
    media: new BackgroundChoice(window.editor, (v, url, done) => this.actions.chooseBackground(v, url, done), { none: '' })
  }
  private readonly maskNotes = [h('p', { class: 'tip', id: 'bg-ready' }), h('p', { class: 'tip' })]

  /** The choice is there when it is offered, and for a project that has another background already. */
  offerBackground = false

  private backgroundSection(where: 'props' | 'media'): HTMLElement {
    const el = h('div', { class: 'psec', id: `background-${where}` }, h('h3', { text: 'Background behind you' }), this.backgrounds[where].el, this.maskNotes[where === 'props' ? 0 : 1])
    return el
  }

  /** Shows what is chosen now; gives where its picture is loaded from. */
  async showBackground(v: CameraBackground): Promise<string> {
    const [url] = await Promise.all([this.backgrounds.props.set(v), this.backgrounds.media.set(v)])
    return url
  }

  noBackground(): void {
    this.backgrounds.props.cannotShow()
    this.backgrounds.media.cannotShow()
  }

  /** It is being worked out for the finished video, quietly (0–1). */
  masksReady(part: number): void {
    for (const n of this.maskNotes) n.textContent = part < 1 ? `Getting it ready for the finished video: ${Math.round(part * 100)} %. You can go on with your work.` : ''
  }

  private transcribeSection(media: string): HTMLElement {
    const a = this.actions
    const done = !!this.store.project.transcripts?.[media]
    const busy = a.job?.media === media
    return foldSection('piece-tr', 'Transcript', busy ? 'Working…' : done ? 'Done' : 'Not yet', false,
      button(done ? 'Open the transcript' : 'Transcribe this sound', () => {
        this.store.setTool('transcript')
        if (!done) void a.transcribe(media)
      }, done ? 'ghost small' : 'primary small', { id: 'prop-transcribe', disabled: busy, title: 'Write down the words spoken in this sound (on this computer)' }),
      h('span', { class: 'tip', text: 'Opens the Transcript tool. Works for any piece or sound that has speech.' })).root
  }

  /** Moves the progress bar (and its words) without redrawing the whole panel. */
  private paintJob(): void {
    const j = this.actions.job
    const bar = this.els.drawer.querySelector<HTMLElement>('#tr-bar i')
    const label = this.els.drawer.querySelector<HTMLElement>('#tr-job-label')
    if (!j || !bar || !label) return
    bar.style.width = `${j.percent}%`
    label.textContent = this.jobText()
  }

  private jobText(): string {
    const j = this.actions.job
    if (!j) return ''
    const mb = Math.round((this.actions.speech?.modelBytes ?? 190e6) / 1e6)
    return j.phase === 'model' ? `Downloading the speech model (${mb} MB, only this once)… ${j.percent}%` : j.phase === 'audio' ? 'Getting the sound ready…' : `Listening… ${j.percent}%`
  }

  /** The line being spoken at the playhead is marked, and kept in view while playing. */
  private markLine(): void {
    const t = this.store.playhead
    let now: string | null = null
    if (!this.words) return
    for (const l of this.words.lines) if (t >= l.start - 0.02 && t < l.end) now = l.id
    for (const [id, el] of this.words.rows) {
      const on = id === now
      if (el.classList.contains('now') !== on) {
        el.classList.toggle('now', on)
        if (on && this.store.playing && !el.contains(document.activeElement)) el.scrollIntoView({ block: 'nearest' })
      }
    }
  }

  private transcriptDrawer(): HTMLElement[] {
    const s = this.store
    const a = this.actions
    const p = s.project
    const sp = a.speech
    const job = a.job
    const lines = spokenLines(p)
    const mb = sp ? Math.round(sp.modelBytes / 1e6) : 190
    // what is being done right now: always in sight, whatever is folded away
    const working = !job ? [] : [
      h('div', { class: 'tr-job', id: 'tr-job' },
        h('div', { class: 'tr-job-row' }, h('span', { id: 'tr-job-label', text: this.jobText() }), button('Stop', () => a.cancelTranscribe(), 'ghost small', { id: 'tr-stop' })),
        h('div', { class: 'tr-progress', id: 'tr-bar' }, h('i', { style: `width:${job.percent}%` })))
    ]

    // the speech model: one download, then kept on this computer
    const about = !sp ? 'Checking…' : !sp.engine ? 'This copy of Screen Snap doesn’t include speech recognition.'
      : sp.model ? `${sp.modelName}, ${mb} MB. It is on this computer, so transcribing works without the internet.`
        : sp.former ? `Screen Snap now has a better speech model: it also hears the “ums”, and knows exactly when each word is said. It downloads by itself when you press Transcribe: ${mb} MB, only this once. After that it works without the internet, as before.`
          : `When you press Transcribe, the speech model downloads by itself: ${mb} MB, only this once. After that it works without the internet.`

    // what has sound, and a button for each
    const sources = audibleMedia(p)
    const have = (m: string): boolean => !!p.transcripts?.[m]
    const rows = sources.map(({ media }) => {
      const info = s.media.get(media)
      const running = job?.media === media
      return h('div', { class: 'src', id: `tr-src-${media}`, 'data-media': media },
        h('div', { class: 'n' }, h('b', { text: this.speechName(media) }), h('span', { text: `${info?.duration ? `${clock(info.duration)} · ` : ''}${have(media) ? `${p.transcripts![media].segments.length} lines ✓${languageName(p.transcripts![media].language) ? ` · ${languageName(p.transcripts![media].language)}` : ''}` : 'not transcribed yet'}` })),
        ...(have(media) && !running ? [button('✕', () => a.removeTranscript(media), 'ghost small', { title: 'Delete this transcript', 'aria-label': `Delete the transcript of ${this.speechName(media)}`, 'data-act': 'delete' })] : []),
        button(running ? 'Working…' : have(media) ? 'Redo' : 'Transcribe', () => void a.transcribe(media), have(media) ? 'ghost small' : 'primary small', { 'data-act': 'transcribe', disabled: !!job || (sp ? !sp.engine : true) }))
    })
    const lang = select(LANGUAGES, a.transcribeLanguage, (v) => { a.transcribeLanguage = v }, 'tr-language')
    const what = [
      ...(rows.length ? rows : [h('p', { class: 'tip', text: 'This video has no sound, so there are no words to write down. Record with the microphone or the computer sound on, or add a sound under Audio.' })]),
      h('div', { class: 'tr-lang' }, h('span', { class: 'muted', text: 'Language' }), lang)
    ]

    // the words, as they fall in the finished video
    this.words ??= new WordList(s, (text) => a.onNote(text), (media) => void a.transcribe(media))
    const wordsShown = this.words.render(() => this.renderDrawer())
    const head = [drawerHead('Transcript', this.store), h('p', { class: 'tip', text: 'Turns the words in your video into text, on this computer. Nothing is uploaded.' }), ...working]
    // Nothing written down yet: just the button to do it. (Nothing to fold here: what was folded away with the last video would hide the one thing to press.)
    if (!lines.length) {
      return [...head, h('div', { class: 'psec', id: 'tr-sources-section' }, h('h3', { text: 'What to transcribe' }), ...what, ...(sp && !sp.model && !job ? [h('p', { class: 'tip', id: 'tr-model-note', text: about })] : []))]
    }
    const model = foldSection('tr-model', 'Speech model', !sp ? 'Checking…' : !sp.engine ? 'Not in this build' : sp.model ? 'Ready' : 'Downloads by itself', false, h('p', { class: 'tip', id: 'tr-model-note', text: about }))
    const sourcesFold = foldSection('tr-sources', 'What to transcribe', `${sources.length} with sound`, false, ...what)
    const caps = hasCaptions(p)
    const save = select([['', 'Save as…'], ['txt', 'Text (.txt)'], ['srt', 'Subtitles (.srt)'], ['vtt', 'Subtitles (.vtt)']], '', (v) => {
      if (v) void a.saveTranscript(v as 'txt' | 'srt' | 'vtt')
      save.value = ''
    }, 'tr-save')
    const linesFold = foldSection('tr-lines', 'Transcript', `${lines.length} line${lines.length === 1 ? '' : 's'}`, true,
      ...wordsShown,
      h('div', { class: 'tr-actions' },
        button(caps ? 'Update captions' : 'Add as captions', () => a.addCaptions(), 'primary small', { id: 'tr-captions', disabled: !lines.length, title: 'Put the words on the picture as captions (comments you can still move and change)' }),
        ...(caps ? [button('Remove captions', () => a.removeCaptions(), 'ghost small', { id: 'tr-captions-off' })] : []),
        save))
    save.disabled = !lines.length
    requestAnimationFrame(() => this.markLine())
    return [...head, model.root, sourcesFold.root, linesFold.root]
  }

  private cropControls(): HTMLElement {
    const s = this.store
    const sel = this.crop.select
    sel.hidden = false
    return h('div', { class: 'crop-controls' },
      sel,
      h('div', { class: 'crop-size-row' }, h('span', { class: 'muted', text: 'Size' }), h('span', { id: 'crop-size-label' })),
      button('Remove crop', () => {
        s.edit((p) => ({ ...p, crop: null }))
        s.setTool('comments')
      }, 'ghost wide', { id: 'crop-reset' })
    )
  }

  // ---------- properties ----------

  private swatches(current: string, pick: (c: string) => void, opts: { id?: string; none?: boolean } = {}): HTMLElement {
    const brand = this.store.brand.colors
    const all = [...PRESET_COLORS, ...brand.filter((c) => !PRESET_COLORS.includes(c))]
    const row = h('div', { class: 'swatches', id: opts.id })
    if (opts.none) row.append(h('button', { type: 'button', class: `swatch none${!current ? ' on' : ''}`, title: 'None', 'aria-label': 'No colour', onClick: () => pick('') }))
    for (const c of all) {
      row.append(h('button', {
        type: 'button', class: `swatch${c.toLowerCase() === current.toLowerCase() ? ' on' : ''}${brand.includes(c) ? ' brand' : ''}`, style: `background:${c}`,
        title: brand.includes(c) ? `${c} (your brand)` : c, 'aria-label': c, 'data-color': c, onClick: () => pick(c)
      }))
    }
    const custom = h('input', { type: 'color', class: 'swatch-custom', value: /^#[0-9a-f]{6}$/i.test(current) ? current : '#7c3aed', title: 'Any colour' })
    custom.addEventListener('input', () => pick(custom.value))
    row.append(custom)
    return row
  }

  private fontSelect(current: string, pick: (f: string) => void, id?: string): HTMLSelectElement {
    const options: Array<[string, string]> = [...this.store.brand.fonts.map((f): [string, string] => [f.name, `${f.name} (yours)`]), ...SYSTEM_FONTS]
    const el = select(options, current, pick, id)
    if (![...el.options].some((o) => o.value === current)) el.add(new Option(current, current), 0), (el.value = current)
    return el
  }

  private renderProps(force: boolean): void {
    const s = this.store
    const host = this.els.props
    const sel = s.selection
    const sig = sel ? `${sel.kind}:${sel.id}` : 'none'
    const editing = (host.contains(document.activeElement) && document.activeElement !== host) || !!host.querySelector('[data-busy]')
    if (!force && editing && sig === this.sig) {
      this.fillCropLabel()
      return
    }
    this.sig = sig
    this.fillCropLabel()
    const kids: HTMLElement[] = []
    const o = s.selectedOverlay
    const c = s.selectedClip
    if (o) kids.push(...this.overlayProps(o))
    else if (c) kids.push(...this.clipProps(c))
    else if (s.selectedSound) kids.push(...this.soundProps(s.selectedSound))
    else {
      kids.push(
        h('div', { class: 'psec empty' },
          h('h3', { text: 'Nothing selected' }),
          h('p', { class: 'muted', text: 'Click a comment on the video, or a piece on the timeline, to change it here.' }),
          h('p', { class: 'muted', text: `Length ${fmtTime(s.duration)} · ${s.project.clips.length} piece${s.project.clips.length === 1 ? '' : 's'}${s.project.overlays.length ? ` · ${s.project.overlays.length} on top` : ''}` })
        )
      )
    }
    kids.push(
      h('div', { class: 'psec brand-row' }, button('Your brand colours & fonts…', () => openBrandKit(s, () => this.renderProps(true)), 'ghost wide', { id: 'open-brand' }))
    )
    host.replaceChildren(...kids)
  }

  private fillCropLabel(): void {
    const l = document.getElementById('crop-size-label')
    const t = document.getElementById('crop-size')
    if (l && t) l.textContent = t.textContent
  }

  private timeFields(o: Overlay): HTMLElement {
    const s = this.store
    return section('Shown from → to',
      h('div', { class: 'time-row' },
        number(o.start, 0, s.duration, 0.1, (v) => s.patchOverlay(o.id, { start: Math.min(s.snap(v), o.end - 0.1) }), 'prop-from'),
        h('span', { text: '→' }),
        number(o.end, 0.1, s.duration, 0.1, (v) => s.patchOverlay(o.id, { end: Math.max(s.snap(v), o.start + 0.1) }), 'prop-to')),
      h('div', { class: 'time-row' },
        button('Start here', () => s.patchOverlay(o.id, { start: Math.min(s.snap(s.playhead), o.end - 0.1) }), 'ghost small'),
        button('End here', () => s.patchOverlay(o.id, { end: Math.max(s.snap(s.playhead), o.start + 0.1) }), 'ghost small'))
    )
  }

  private overlayProps(o: Overlay): HTMLElement[] {
    const s = this.store
    const patch = (p: Record<string, unknown>, merge?: string): void => s.patchOverlay(o.id, p, merge ?? `p:${o.id}:${Object.keys(p)[0]}`)
    const title = o.kind === 'bubble' ? 'Comment' : o.kind === 'note' ? 'Note' : overlayLabel(o).split(' ')[0] === 'Step' ? 'Step' : overlayLabel(o)
    const out: HTMLElement[] = [h('h2', { class: 'props-title', text: o.kind === 'text' ? 'Text' : title })]

    if (o.kind === 'bubble' || o.kind === 'note' || o.kind === 'text') {
      const t = o as TextOverlay
      const ta = h('textarea', { id: 'prop-text', rows: 3, value: t.text, spellcheck: 'true' })
      ta.addEventListener('input', () => patch({ text: ta.value }, `text:${o.id}`))
      out.push(section('Text', ta))
      if (o.kind === 'text') {
        out.push(
          section('Colour', this.swatches(t.color, (c) => patch({ color: c }), { id: 'prop-color' })),
          toggleSection(toggle('Dark box behind the words', !!t.bg, (on) => patch({ bg: on ? '#111827cc' : '' }), 'prop-bg'))
        )
      } else {
        const presets: Array<[string, string]> = [['#ffffff', '#111827'], ['#fde047', '#1f2937'], ['#111827', '#ffffff'], ['#ef4444', '#ffffff'], ['#3b82f6', '#ffffff'], ['#22c55e', '#052e16']]
        const row = h('div', { class: 'swatches', id: 'prop-style' })
        for (const [bg, fg] of [...presets, ...s.brand.colors.filter((c) => !presets.some(([p]) => p === c)).map((c): [string, string] => [c, luminance(c) > 0.55 ? '#111827' : '#ffffff'])]) {
          row.append(h('button', {
            type: 'button', class: `swatch${t.bg.toLowerCase() === bg.toLowerCase() ? ' on' : ''}${s.brand.colors.includes(bg) ? ' brand' : ''}`, style: `background:${bg}`,
            'data-color': bg, 'aria-label': `Style ${bg}`, onClick: () => patch({ bg, color: fg })
          }))
        }
        out.push(section('Style', row))
      }
      out.push(
        section('Text size', range(t.size, 14, 140, 1, (v) => patch({ size: v }, `size:${o.id}`), (v) => String(v), 'prop-size')),
        section('Font', this.fontSelect(t.font, (f) => patch({ font: f }), 'prop-font')),
        section('Align', select([['left', 'Left'], ['center', 'Centre']], t.align, (v) => patch({ align: v }), 'prop-align'))
      )
    } else if (o.kind === 'arrow') {
      out.push(section('Colour', this.swatches(o.color, (c) => patch({ color: c }), { id: 'prop-color' })), section('Thickness', range(o.width, 3, 24, 1, (v) => patch({ width: v }, `w:${o.id}`))))
    } else if (o.kind === 'box') {
      out.push(
        section('Colour', this.swatches(o.color, (c) => patch(o.fill ? { color: c, fill: c } : { color: c }), { id: 'prop-color' })),
        section('Thickness', range(o.width, 2, 20, 1, (v) => patch({ width: v }, `w:${o.id}`))),
        section('Rounded corners', range(o.radius, 0, 80, 1, (v) => patch({ radius: v }, `r:${o.id}`))),
        toggleSection(toggle('Tint the inside', !!o.fill, (on) => patch({ fill: on ? o.color : null })))
      )
    } else if (o.kind === 'step') {
      out.push(
        section('Number', number(o.n, 1, 99, 1, (v) => patch({ n: Math.round(v) }), 'prop-n')),
        section('Colour', this.swatches(o.color, (c) => patch({ color: c }), { id: 'prop-color' })),
        section('Size', range(o.size, 24, 100, 1, (v) => patch({ size: v }, `sz:${o.id}`)))
      )
    } else if (o.kind === 'spotlight') {
      out.push(
        section('Shape', select([['ellipse', 'Oval'], ['rect', 'Rectangle']], o.shape, (v) => patch({ shape: v }), 'prop-shape')),
        section('How dark the rest goes', range(o.dim, 0.2, 0.95, 0.05, (v) => patch({ dim: v }, `dim:${o.id}`), (v) => `${Math.round(v * 100)}%`))
      )
    } else if (o.kind === 'blur') {
      out.push(
        section('Hide with', select([['blur', 'Blur'], ['pixelate', 'Pixels']], o.mode, (v) => patch({ mode: v }), 'prop-mode')),
        section('Strength', range(o.strength, 1, 10, 1, (v) => patch({ strength: v, strong: undefined }, `st:${o.id}`))),
        h('p', { class: 'tip', text: 'Drag the box on the video over what you want to hide. It is hidden for the time shown below.' })
      )
    } else if (o.kind === 'zoom') {
      out.push(
        section('Glide time', range(o.ease, 0.2, 2, 0.1, (v) => patch({ ease: v }, `ease:${o.id}`), (v) => `${v.toFixed(1)} s`)),
        h('p', { class: 'tip', text: 'Drag the box on the video over the part to zoom in on. The video glides in, stays there, then glides back out.' })
      )
    }

    out.push(this.timeFields(o))
    if (o.kind !== 'blur' && o.kind !== 'zoom') out.push(toggleSection(toggle('Fade in and out', o.fade, (on) => patch({ fade: on }), 'prop-fade')))
    out.push(
      h('div', { class: 'psec actions' },
        button('Duplicate', () => this.actions.duplicate(), 'ghost', { id: 'prop-duplicate' }),
        button('Delete', () => this.actions.deleteSelected(), 'danger-ghost', { id: 'prop-delete' }))
    )
    return out
  }

  /** Freeze frame: hold the picture at the playhead for a few seconds (a section that folds away, closed to start with: the toolbar has the button too). */
  private freezeSection(): HTMLElement {
    const hold = (v: number): string => `${Number(v.toFixed(1))} s`
    const slider = range(this.actions.freezeHold, MIN_FREEZE, Math.min(MAX_FREEZE, 10), 0.5, (v) => { this.actions.freezeHold = v; fold.setSummary(hold(v)) }, hold, 'freeze-hold')
    const fold = foldSection(
      'freeze', 'Freeze frame', hold(this.actions.freezeHold), false,
      button('❄ Freeze frame here', () => void this.actions.freeze(), 'ghost freeze', { id: 'prop-freeze', title: 'Hold the picture at the playhead (S cuts, this holds)' }),
      h('span', { class: 'tip', text: 'holds the picture at the playhead for:' }),
      slider,
      h('p', { class: 'tip', text: 'Cuts the video at the playhead and adds a still picture of that exact moment. Everything after it moves later. Make the still longer or shorter by dragging its edge on the timeline.' })
    )
    return fold.root
  }

  /** Colour and brightness: a few ready-made looks and four sliders. The preview and the saved video use the same maths. */
  private lookSection(c: Clip): HTMLElement {
    const s = this.store
    const live = (): Clip => s.project.clips.find((x) => x.id === c.id) ?? c
    const cur = (): Look => cleanLook(live().look)
    const set = (look: Look, merge?: string): void => s.patchClip(c.id, { look: isNeutralLook(look) ? undefined : look }, merge ?? `lk:${c.id}`)
    /** What the title line says: the look's name, or Custom when it was adjusted by hand. */
    const summary = (): string => {
      const id = lookPresetId(live().look)
      return id ? (LOOK_PRESETS.find((q) => q.id === id)?.name ?? '') : 'Custom'
    }
    let setSummary: (text: string) => void = () => undefined
    const chips = h('div', { class: 'looks', id: 'look-presets' })
    for (const p of LOOK_PRESETS) {
      chips.append(h('button', { type: 'button', class: `look ${p.id}`, 'data-look': p.id, onClick: () => { set(p.look, `lkp:${c.id}:${Date.now()}`); refresh() } }, h('i'), p.name))
    }
    const rows: Array<{ key: keyof Look; label: string; fmt: (v: number) => string; step: number }> = [
      { key: 'brightness', label: 'Brightness', step: 0.01, fmt: (v) => `${v > 0.004 ? '+' : ''}${Math.round(v * 100)}` },
      { key: 'contrast', label: 'Contrast', step: 0.01, fmt: (v) => `${Math.round(v * 100)}%` },
      { key: 'saturation', label: 'Colour', step: 0.01, fmt: (v) => `${Math.round(v * 100)}%` },
      { key: 'warmth', label: 'Warmth', step: 0.05, fmt: (v) => (Math.abs(v) < 0.025 ? 'Neutral' : `${v > 0 ? 'Warmer' : 'Cooler'} ${Math.round(Math.abs(v) * 100)}`) }
    ]
    const inputs = new Map<keyof Look, { input: HTMLInputElement; out: HTMLElement; fmt: (v: number) => string }>()
    const sliders = rows.map((r) => {
      const [lo, hi] = LOOK_RANGE[r.key]
      const row = range(cur()[r.key], lo, hi, r.step, (v) => { set({ ...cur(), [r.key]: v }); refresh(false) }, r.fmt, `look-${r.key}`)
      inputs.set(r.key, { input: row.querySelector('input')!, out: row.querySelector('.range-val')!, fmt: r.fmt })
      return h('div', { class: 'look-row' }, h('span', { class: 'look-label', text: r.label }), row)
    })
    /** Brings the chips and the sliders in line with the piece (after a preset, a reset, or an undo). */
    const refresh = (sliders = true): void => {
      const id = lookPresetId(live().look)
      for (const b of chips.querySelectorAll<HTMLElement>('.look')) b.classList.toggle('on', b.dataset.look === id)
      setSummary(summary())
      if (!sliders) return
      for (const [key, x] of inputs) {
        x.input.value = String(cur()[key])
        x.out.textContent = x.fmt(cur()[key])
      }
    }
    refresh(false)
    const fold = foldSection('look', 'Look', summary(), false,
      chips,
      ...sliders,
      h('div', { class: 'look-foot' },
        h('span', { class: 'tip', text: 'Colour and brightness of this piece. What you see here is what gets saved.' }),
        button('Reset look', () => { s.patchClip(c.id, { look: undefined }, `lkp:${c.id}:${Date.now()}`); refresh() }, 'ghost small', { id: 'look-reset' })))
    setSummary = fold.setSummary
    return fold.root
  }

  /** Fade in or out: how long, and into what: black, white, a brand colour, or see-through (the track behind shows). */
  private fadeRow(label: string, current: () => Fade, pick: (f: Fade) => void, id: string): HTMLElement {
    const f = current()
    const colours: Array<[string, string]> = [['#000000', 'Black'], ['#ffffff', 'White'], [DISSOLVE, 'See-through (dissolve)'], ...this.store.brand.colors.map((c): [string, string] => [c, `Brand ${c}`])]
    const sel = select(colours, f.color, (v) => pick({ ...current(), color: v }), `${id}-colour`)
    if (![...sel.options].some((o) => o.value === f.color)) sel.add(new Option(f.color, f.color), 0), (sel.value = f.color)
    return section(label,
      range(f.dur, 0, 5, 0.1, (v) => pick({ ...current(), dur: Math.round(v * 10) / 10 }), (v) => (v < 0.05 ? 'None' : `${v.toFixed(1)} s`), `${id}-dur`),
      sel)
  }

  private clipProps(c: Clip): HTMLElement[] {
    const s = this.store
    const patch = (p: Partial<Clip>, merge?: string): void => s.patchClip(c.id, p, merge ?? `c:${c.id}:${Object.keys(p)[0]}`)
    const track = s.project.tracks.find((t) => t.id === c.track)
    /** The piece as it is now (the panel is not rebuilt while a control in it is being used, so `c` can be a step behind). */
    const live = (): Clip => s.project.clips.find((x) => x.id === c.id) ?? c
    const out: HTMLElement[] = [
      h('h2', { class: 'props-title', text: c.card ? 'Title card' : c.frozen ? 'Freeze frame' : c.kind === 'image' ? 'Picture' : c.kind === 'recording' ? 'Screen recording' : c.media === 'camera' ? 'Face camera' : 'Video' }),
      h('p', { class: 'muted file-name', text: `${c.name}${track ? ` · ${track.name}` : ''}` })
    ]
    if (c.media === 'camera' && this.offerBackground) out.push(this.backgroundSection('props'))
    if (c.card) out.push(...this.cardProps(c, c.card))
    if (c.kind === 'image') {
      out.push(section(c.frozen ? 'Hold for' : 'Shown for', number(clipLength(c), 0.5, c.frozen ? 30 : 600, 0.5, (v) => patch({ out: s.snap(v * c.speed) }), 'prop-length')))
    } else {
      out.push(
        section('Speed', range(c.speed, MIN_SPEED, MAX_SPEED, 0.05, (v) => this.actions.setSpeed(Math.round(v * 100) / 100), (v) => `${Number(v.toFixed(2))}×`, 'prop-speed')),
        h('div', { class: 'speed-presets' }, ...[0.5, 1, 1.5, 2, 3].map((v) => button(`${v}×`, () => this.actions.setSpeed(v), c.speed === v ? 'ghost small on' : 'ghost small', { 'data-speed': String(v) })))
      )
    }
    if (!c.card) out.push(this.lookSection(c))
    if (c.kind !== 'image' && c.hasAudio) {
      out.push(section('Volume', range(c.volume, 0, 2, 0.05, (v) => patch({ volume: v }, `vol:${c.id}`), (v) => `${Math.round(v * 100)}%`, 'prop-volume')))
      const mine = (): Clip | undefined => s.project.clips.find((x) => x.id === c.id)
      out.push(levelEditor(s, {
        title: 'Volume over time', low: 'silent', id: 'lvl-clip', line: () => mine()?.volEnv,
        span: () => ({ origin: mine()?.start ?? 0, length: mine() ? clipLength(mine()!) : 1 }),
        set: (env, merge) => s.patchClip(c.id, { volEnv: env }, merge)
      }))
    }
    if (c.kind === 'recording' && c.hasAudio) {
      const t = s.project.recTracks
      const camVoice = s.project.clips.some((x) => x.media === 'camera' && x.hasAudio)
      if (t.pc || t.mic) {
        const options: Array<[string, string]> = [['mix', 'Everything, as recorded']]
        if (t.pc && t.mic) options.push(['pc', 'Computer sound only'], ['mic', 'My microphone only'])
        else if (t.pc) options.push(['pc', 'Computer sound only'])
        else options.push(['mic', 'My microphone only'])
        options.push(['none', 'No sound from the recording'])
        out.push(section('Sound from the recording', select(options, c.audioSource ?? 'mix', (v) => patch({ audioSource: v as Clip['audioSource'] }), 'prop-audio-source')))
        out.push(h('p', { class: 'tip', text: camVoice && (c.audioSource ?? 'mix') !== 'mix'
          ? 'Your voice comes from the webcam’s microphone, so the microphone recorded with the screen is off. Pick “Everything” to use it again.'
          : 'The computer’s sound (a video you played) and your microphone were recorded as separate tracks, so you can keep just one — or use “Separate the sound” to work with it on its own.' }))
      }
    }
    if (c.kind !== 'image' && c.hasAudio) out.push(...this.noiseSection('prop-noise', voiceMedia({ ...s.project, clips: [c], sounds: [] })))
    // fade from / to a colour at the start and end of the piece
    out.push(
      this.fadeRow('Fade in from', () => s.project.clips.find((x) => x.id === c.id)!.fadeIn, (f) => patch({ fadeIn: f }, `fi:${c.id}`), 'prop-fade-in'),
      this.fadeRow('Fade out to', () => s.project.clips.find((x) => x.id === c.id)!.fadeOut, (f) => patch({ fadeOut: f }, `fo:${c.id}`), 'prop-fade-out')
    )
    // where it sits in the picture
    if (!c.card) {
      const full = isFullBox(c.box)
      const shapes: Array<[ClipShape, string, string]> = [['rect', 'Rectangle', '3px'], ['circle', 'Circle', '50%'], ['rounded', 'Rounded', '22%'], ['square', 'Square', '0']]
      const shapeRow = h('div', { class: 'shapes', id: 'prop-shape' })
      for (const [id, label, radius] of shapes) {
        shapeRow.append(h('button', { type: 'button', class: `shape${(c.shape ?? 'rect') === id ? ' on' : ''}`, 'data-shape': id, onClick: () => patchShape(id) }, h('i', { style: `border-radius:${radius}` }), label))
      }
      const patchShape = (id: ClipShape): void => {
        s.edit((p) => {
          const k = p.clips.find((x) => x.id === c.id)
          if (!k) return null
          const next = { ...k, shape: id }
          // a square window is as wide as the old one and keeps clear of the edges
          const w = Math.min(k.box.w, 0.6)
          const at = { ...next, box: { ...next.box, w } }
          const h = id === 'rect' ? 0 : w * s.aspect
          return { ...p, clips: p.clips.map((x) => (x.id === c.id ? { ...at, box: { ...at.box, x: Math.min(at.box.x, 1 - w), y: Math.min(at.box.y, Math.max(0, 1 - (id === 'rect' ? at.box.w * s.aspect * ((k.height || 9) / (k.width || 16)) : h))) } } : x)) }
        })
      }
      const corners: Array<[Corner, string]> = [['top-left', 'Top left'], ['top-right', 'Top right'], ['bottom-left', 'Bottom left'], ['bottom-right', 'Bottom right']]
      out.push(
        section('Size in the picture', select([['full', 'Whole picture'], ['small', 'Small window']], full ? 'full' : 'small', (v) => patch(v === 'full' ? { box: { x: 0, y: 0, w: 1 }, border: false } : { box: { x: 0.66, y: 0.06, w: 0.28 }, border: true }), 'prop-box-mode')),
        ...(full
          ? []
          : [
              section('Window shape', shapeRow),
              section('Window width', range(c.box.w, 0.08, 0.95, 0.01, (v) => patch({ box: { ...live().box, w: v, x: Math.min(live().box.x, 1 - v) } }, `bw:${c.id}`), (v) => `${Math.round(v * 100)}%`, 'prop-box-w')),
              section('Where', select([['', 'Move to a corner…'], ...corners], '', (v) => {
                if (v) patch({ box: { ...live().box, ...windowCorner(live(), s.aspect, v as Corner) } })
              }, 'prop-box-corner')),
              toggleSection(toggle('White frame', c.border, (on) => patch({ border: on }), 'prop-box-border')),
              h('p', { class: 'tip', text: isFloating(c) ? 'Drag the window on the video to move it, and its corner to resize it. It stays on top of the video, comments and zooms.' : 'Drag the window on the video to move it, and its corner to resize it.' })
            ])
      )
    }
    // when it starts: type it exactly, or drag the bar (a camera that runs a little late can be moved a hair earlier)
    out.push(
      section('Starts at', number(c.start, 0, 36000, 0.05, (v) => s.edit((p) => moveClip(p, c.id, c.track, Math.max(0, v))), 'prop-start')),
      levelEditor(s, {
        title: 'Show over time', low: 'hidden', id: 'lvl-clip-show', line: () => s.project.clips.find((x) => x.id === c.id)?.showEnv,
        span: () => { const k = s.project.clips.find((x) => x.id === c.id); return { origin: k?.start ?? 0, length: k ? clipLength(k) : 1 } },
        set: (env, merge) => s.patchClip(c.id, { showEnv: env }, merge),
        tip: 'Make this piece disappear for a while and come back — the camera, a small window or a whole video. Put the playhead where it should go, then click “＋ Dip here” or “Fade out from here”.'
      })
    )
    if (c.media === 'camera') {
      const camHasAudio = !!s.media.get('camera')?.hasAudio
      if (camHasAudio) {
        out.push(
          toggleSection(toggle('Use this camera’s microphone for my voice', c.hasAudio, (on) => this.actions.setCameraVoice(c.id, on), 'prop-cam-voice')),
          h('p', { class: 'tip good', text: c.hasAudio ? 'Your voice is taken from the webcam’s own recording, so it always matches your lips. The computer’s sound is kept.' : 'The camera is silent; your voice is the microphone recorded with the screen.' })
        )
      } else out.push(h('p', { class: 'tip', text: 'This camera recording has no sound of its own.' }))
    }
    if (c.kind !== 'image' && c.hasAudio) {
      const media = mediaOfPiece(s.project, c.id)
      if (media) out.push(this.transcribeSection(media))
      out.push(
        h('div', { class: 'psec actions' },
          button('Separate the sound', () => this.actions.detach(c.id), 'ghost', { id: 'prop-detach', title: 'Take the sound off this piece so you can move, cut, turn down or save it on its own' }))
      )
    }
    out.push(
      h('div', { class: 'psec actions' },
        button('Split at playhead', () => this.actions.split(), 'ghost', { id: 'prop-split' }),
        button('Duplicate', () => this.actions.duplicate(), 'ghost', { id: 'prop-clip-duplicate', title: 'Put a copy on the track above, ready to slide wherever you like' })),
      ...(c.kind !== 'image' && !c.card ? [this.freezeSection()] : []),
      h('div', { class: 'psec actions' },
        button('Delete', () => this.actions.deleteSelected(true), 'danger-ghost', { id: 'prop-delete', title: 'Remove it and close the gap on every track' }),
        button('Delete, leave a gap', () => this.actions.deleteSelected(false), 'danger-ghost', { id: 'prop-delete-gap', title: 'Remove it and leave an empty space where it was' }))
    )
    if (c.kind !== 'image' && !c.card) {
      out.push(
        h('div', { class: 'psec actions' },
          button('Save video only…', () => void this.actions.saveAsset('video', c.id), 'ghost', { id: 'prop-save-video', title: 'Save this piece as a picture-only file, with no sound' }),
          ...(c.hasAudio || c.kind === 'recording' ? [button('Save sound only…', () => void this.actions.saveAsset('audio', c.id), 'ghost', { id: 'prop-save-audio', title: 'Save just the sound of this piece as an audio file' })] : []))
      )
    }
    return out
  }

  private cardProps(c: Clip, card: TitleCard): HTMLElement[] {
    const s = this.store
    // (the card as it is now: the panel is not rebuilt while one types in it, so `card` can be behind, and what was typed in the other box would be lost)
    const live = (): TitleCard => s.project.clips.find((x) => x.id === c.id)?.card ?? card
    const patch = (p: Partial<TitleCard>, merge?: string): void => s.patchClip(c.id, { card: { ...live(), ...p } }, merge ?? `card:${c.id}:${Object.keys(p)[0]}`)
    const title = h('input', { type: 'text', id: 'prop-card-title', value: card.title, class: 'text' })
    title.addEventListener('input', () => patch({ title: title.value }, `ct:${c.id}`))
    const sub = h('input', { type: 'text', id: 'prop-card-sub', value: card.subtitle, class: 'text' })
    sub.addEventListener('input', () => patch({ subtitle: sub.value }, `cs:${c.id}`))
    return [
      section('Title', title),
      section('Line underneath', sub),
      section('Background', this.swatches(card.bg[0], (col) => patch({ bg: [col, col] }), { id: 'prop-card-bg' })),
      section('Words', this.swatches(card.color, (col) => patch({ color: col }), { id: 'prop-card-color' })),
      section('Font', this.fontSelect(card.font, (f) => patch({ font: f }), 'prop-card-font')),
      section('Align', select([['center', 'Centre'], ['left', 'Left']], card.align, (v) => patch({ align: v as TitleCard['align'] }))),
    ]
  }

  private soundProps(m: Sound): HTMLElement[] {
    const s = this.store
    const patch = (p: Partial<Sound>, merge?: string): void => s.patchSound(m.id, p, merge ?? `m:${m.id}:${Object.keys(p)[0]}`)
    const pct = (v: number): string => `${Math.round(v * 100)}%`
    const sec = (v: number): string => `${v.toFixed(1)} s`
    const mine = (): Sound | undefined => s.project.sounds.find((x) => x.id === m.id)
    return [
      h('h2', { class: 'props-title', text: m.origin === 'split' ? 'Sound from a video' : 'Music / audio' }),
      h('p', { class: 'muted file-name', text: m.name }),
      section('Speed', range(m.speed, MIN_SPEED, MAX_SPEED, 0.05, (v) => this.actions.setSpeed(Math.round(v * 100) / 100), (v) => `${Number(v.toFixed(2))}×`, 'prop-music-speed')),
      section('Volume', range(m.volume, 0, 2, 0.05, (v) => patch({ volume: v }), pct, 'prop-music-volume')),
      levelEditor(s, {
        title: 'Volume over time', low: 'silent', id: 'lvl-sound', line: () => mine()?.volEnv,
        span: () => ({ origin: mine()?.start ?? 0, length: mine()?.length ?? 1 }),
        set: (env, merge) => s.patchSound(m.id, { volEnv: env }, merge),
        tip: 'Drop the music while someone speaks, then bring it back: click “＋ Dip here” where the voice starts, or click the graph to place points yourself. Or turn on “Record while playing” and move the Level slider as the video plays.'
      }),
      ...this.noiseSection('prop-noise', m.media === RECORDING_PC ? [] : [m.media]),
      section('Fade in', range(m.fadeIn, 0, 8, 0.5, (v) => patch({ fadeIn: v }), sec, 'prop-music-fadein')),
      section('Fade out', range(m.fadeOut, 0, 8, 0.5, (v) => patch({ fadeOut: v }), sec, 'prop-music-fadeout')),
      toggleSection(toggle('Repeat to fill its length', m.loop, (on) => patch({ loop: on }), 'prop-music-loop')),
      toggleSection(toggle('Quieter while someone speaks', m.duck, (on) => patch({ duck: on }), 'prop-music-duck')),
      section('Starts at', number(m.start, 0, s.duration, 0.1, (v) => patch({ start: s.snap(v) }), 'prop-music-start')),
      section('Plays for', number(m.length, 0.1, 36000, 0.1, (v) => patch({ length: Math.max(0.1, s.snap(v)) }), 'prop-music-length')),
      section('Start inside the file at', number(m.offset, 0, Math.max(0, m.duration - 0.2), 0.5, (v) => patch({ offset: v }), 'prop-music-offset')),
      h('div', { class: 'psec actions' },
        button('Split at playhead', () => this.actions.split(), 'ghost', { id: 'prop-sound-split' }),
        button('Duplicate', () => this.actions.duplicate(), 'ghost', { id: 'prop-sound-duplicate' }),
        button('Remove', () => this.actions.removeSound(m.id), 'danger-ghost', { id: 'prop-music-remove' })),
      ...(mediaOfPiece(s.project, m.id) ? [this.transcribeSection(mediaOfPiece(s.project, m.id)!)] : []),
      h('div', { class: 'psec actions' }, button('Save this sound…', () => void this.actions.saveAsset('audio', m.id), 'ghost', { id: 'prop-sound-save' }))
    ]
  }
}

function toggleSection(t: HTMLElement): HTMLElement {
  return h('div', { class: 'psec' }, t)
}
