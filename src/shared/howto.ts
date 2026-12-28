/**
 * What stands in "How to use Screen Snap": one page for each thing people want to do, in plain words. The names of buttons are the ones on the screen (a test holds
 * them against the app), and the pictures are made by the app itself (tools/howto).
 * {record}, {shot} and {pause} become the shortcuts as the person has set them.
 */

/** Where "Show me in the app" goes. `mark`: what is pointed out there (a CSS selector). */
export interface ShowMe {
  in: 'panel' | 'editor'
  tab?: 'record' | 'shot'
  /** The part of the settings. */
  settings?: string
  /** The tool of the editor. */
  tool?: 'ai' | 'comments' | 'shapes' | 'zoom' | 'background' | 'media' | 'music' | 'titles' | 'transcript' | 'cut' | 'crop'
  mark: string
}

export interface Step {
  do: string
  more?: string
}

export interface Part {
  title?: string
  /** The name of its picture (src/renderer/howto); a wide one stands over the steps, a tall one next to them. The numbers on it are those of the steps. */
  picture?: string
  steps?: Step[]
  /** Questions and answers, or shortcuts and what they do. */
  list?: Array<[string, string]>
  tip?: string
  show?: ShowMe
}

export interface Page {
  id: string
  group: '' | 'Record' | 'Edit' | 'Finish' | 'Help'
  /** In the list on the left. */
  name: string
  title: string
  lead: string
  parts: Part[]
  /** Other words people look for. */
  also?: string
}

/** "What do you want to do?" on the first page: the question, the page, and which part of it. */
export const WANTS: Array<[string, string, number?]> = [
  ['Zoom in on something', 'zoom'],
  ['Take out “um” and “uh”', 'ums'],
  ['Get rid of the TV or a fan', 'ums', 1],
  ['Cut out a mistake', 'cut'],
  ['Hide something private', 'hide'],
  ['Put captions on the video', 'captions'],
  ['Use my own colours and fonts', 'titles', 3],
  ['Make it for TikTok or Reels', 'upright']
]

export const PAGES: Page[] = [
  {
    id: 'start', group: '', name: 'Start here', title: 'Your first video in three steps',
    lead: 'You can’t break anything: your recording itself is never changed, and Undo brings every edit back.',
    parts: [{ steps: [
      { do: 'Record', more: 'Press the red button, or {record}. Choose the whole screen, a part of it, or one window.' },
      { do: 'Edit', more: 'Press Stop and the editor opens. Cut what you don’t need and take out the “ums”.' },
      { do: 'Save', more: 'Press Save. The video plays everywhere and is ready to send.' }
    ] }],
    also: 'begin first new welcome help'
  },
  {
    id: 'record', group: 'Record', name: 'Record your screen', title: 'Record your screen',
    lead: 'Press the red button, do what you want to show, and press Stop.',
    parts: [
      {
        picture: 'record',
        steps: [
          { do: 'Choose what to record', more: 'Whole screen, Select region (drag a frame round the part you want), or One window (click the window you want).' },
          { do: 'Choose the sound', more: 'Microphone for your voice, Computer sound for what plays on the computer, or both. Red means it is on.' },
          { do: 'Press the red button', more: 'Or press {record} in any program. It counts down and then it records.' }
        ],
        show: { in: 'panel', tab: 'record', mark: '#record' }
      },
      {
        title: 'While it records', picture: 'bar',
        steps: [
          { do: 'Pause, and go on', more: 'Also with {pause}. What happens during the pause is not in the video.' },
          { do: 'Stop', more: 'Also with {record}. The editor opens with your video.' }
        ],
        tip: 'This little bar and Screen Snap itself are not in your video.'
      }
    ],
    also: 'start stop pause region window area countdown capture'
  },
  {
    id: 'zoom', group: 'Record', name: 'Click and zoom', title: 'Zoom in where you click',
    lead: 'Click a spot while you record and press Z. The video zooms in right there. It never zooms in by itself.',
    parts: [
      {
        picture: 'zoom',
        steps: [
          { do: 'While you record: click the spot, then press Z straight away', more: 'Within two seconds. The bar says “Zoom ✓”, and no “z” is typed anywhere.' },
          { do: 'In the editor, every zoom is a bar under the video', more: 'Drag it to another moment, drag its ends to make it longer or shorter, or select it and press Delete.' }
        ],
        tip: 'Nothing happens? In Settings, under Video, “Zoom in when I click and press Z” has to be on.',
        show: { in: 'panel', settings: 'g-video', mark: '#auto-zoom' }
      },
      {
        title: 'Forgot to press Z?', picture: 'zoom-add',
        steps: [
          { do: 'Open Zoom and press “+ Zoom in on an area”', more: 'Go to the right moment in the video first.' },
          { do: 'Drag the box over what you want to see big', more: 'The video glides in, stays there, and glides back out.' }
        ],
        show: { in: 'editor', tool: 'zoom', mark: '#zoom-add' }
      }
    ],
    also: 'z key magnify close-up click ring closer shortcuts'
  },
  {
    id: 'sound', group: 'Record', name: 'Sound and camera', title: 'Your voice, the computer’s sound and your face',
    lead: 'Check it once before an important recording. That takes ten seconds.',
    parts: [
      {
        title: 'Test the sound', picture: 'sound',
        steps: [
          { do: 'Open Settings, Audio, and press Test', more: 'Talk the way you will when you record.' },
          { do: 'Watch the bar move', more: 'It doesn’t move? Choose another microphone from the list.' },
          { do: 'Too soft or too loud?', more: 'Drag the slider.' }
        ],
        show: { in: 'panel', settings: 'g-audio', mark: '#test-audio' }
      },
      {
        title: 'Show your face',
        steps: [
          { do: 'Press Camera on the start screen', more: 'You see yourself, so you know that it works.' },
          { do: 'Record as always', more: 'Your face is recorded next to the screen. In the editor you drag it to where you want it, make it smaller or bigger, or take it out again.' }
        ],
        show: { in: 'panel', tab: 'record', mark: '#pill-camera' }
      }
    ],
    also: 'microphone mic volume headset webcam face audio level test loud soft'
  },
  {
    id: 'shots', group: 'Record', name: 'Screenshots', title: 'Take a screenshot and draw on it',
    lead: 'For when a picture says enough.',
    parts: [{
      picture: 'shot',
      steps: [
        { do: 'Press {shot} in any program', more: 'Or open Screenshot on the start screen. Drag a frame round what you want.' },
        { do: 'Draw on it', more: 'Pen, Highlighter, Arrow and Text. Crop cuts off what you don’t need.' },
        { do: 'Press Copy or Save', more: 'After Copy you can paste it straight into an e-mail or a chat.' }
      ],
      tip: 'With a delay of 3 or 5 seconds you have time to open a menu first.',
      show: { in: 'panel', tab: 'shot', mark: '#shoot' }
    }],
    also: 'picture image snip print screen copy clipboard arrow highlight'
  },
  {
    id: 'cut', group: 'Edit', name: 'Cut and arrange', title: 'Cut out a mistake',
    lead: 'Cut before it, cut after it, and delete what is in between.',
    parts: [
      {
        picture: 'cut',
        steps: [
          { do: 'Click on the times to go to where the mistake begins', more: 'The white line shows where you are. The arrow keys go one picture at a time.' },
          { do: 'Press “Split here”', more: 'Or the S key. Do the same where the mistake ends.' },
          { do: 'Click the piece in between and press Delete', more: 'The rest moves up, so no gap is left.' }
        ],
        show: { in: 'editor', mark: '#split' }
      },
      {
        title: 'More you can do with a piece',
        list: [
          ['Make it shorter', 'Drag its left or right end.'],
          ['Move it', 'Drag it to another place on the timeline.'],
          ['Hold the picture still', 'Press “Freeze frame”: the picture at the white line stays for a few seconds.'],
          ['Faster or slower', 'Click the piece and drag Speed on the right.'],
          ['Add a video or a picture', 'Press “+ Add videos or pictures”, or drag the file into the window.'],
          ['Cut off the edges of the picture', 'Open Crop and drag the frame.']
        ],
        tip: 'Something went wrong? Undo brings it back, as far as you like.'
      }
    ],
    also: 'trim split delete remove freeze speed crop move undo timeline add video picture'
  },
  {
    id: 'words', group: 'Edit', name: 'Cut by words', title: 'Cut the video by its words',
    lead: 'The app writes down what you say. Take a word out of the text and it is out of the video.',
    parts: [{
      picture: 'words',
      steps: [
        { do: 'Open Transcript and press Transcribe', more: 'It is written down on your own computer; nothing is sent away. The first time it downloads what it needs (190 MB).' },
        { do: 'Click a word, or drag over several', more: 'With “Hear” you listen to them first.' },
        { do: 'Press Delete', more: 'The app asks whether they should go from the audio too. Yes: that bit of the video is gone. No: only the text changes.' }
      ],
      tip: 'A name written wrong? Press “Fix spelling” and change it. The video stays as it is.',
      show: { in: 'editor', tool: 'transcript', mark: '#tool-transcript' }
    }],
    also: 'transcript transcribe text speech words delete spelling language'
  },
  {
    id: 'ums', group: 'Edit', name: 'Take out “ums” and noise', title: 'Take out the “ums” and the noise',
    lead: 'So you sound as if you had practised it ten times.',
    parts: [
      {
        title: 'The “ums”', picture: 'ums',
        steps: [
          { do: 'Open Transcript and press Transcribe', more: 'The “ums” that are found are yellow.' },
          { do: 'Press “Take out … ‘ums’”', more: 'They go from the sound and the picture, all at once. Undo brings them back.' },
          { do: 'Still hear one?', more: 'Click it in the list and press Delete. When you talk fast, the app can miss one.' }
        ],
        tip: '“Shorten the long pauses” does the same for silences. A pause in which you click something is left alone.',
        show: { in: 'editor', tool: 'transcript', mark: '#tool-transcript' }
      },
      {
        title: 'A TV, a fan, typing', picture: 'noise',
        steps: [
          { do: 'Open Audio and switch on “Remove background noise”', more: 'Your voice stays, the rest goes: also a TV that is as loud as you.' },
          { do: 'Press “Hear it without” to compare', more: 'Your recording itself is not changed. Switch it off and everything is as it was.' },
          { do: 'Is somebody missing?', more: 'If a second person should be heard, switch “Also a TV or people further away” off.' }
        ],
        tip: 'If the TV talks at the same moment as you, you may still hear it softly. For an important recording it is best to turn it off.',
        show: { in: 'editor', tool: 'music', mark: '#noise-on' }
      }
    ],
    also: 'um uh uhm erm filler noise tv television background fan hum pause silence clean voice'
  },
  {
    id: 'captions', group: 'Edit', name: 'Captions and subtitles', title: 'Captions and subtitles',
    lead: 'Many people watch without sound. With captions they still get what you say.',
    parts: [{
      picture: 'captions',
      steps: [
        { do: 'Open Transcript and press Transcribe', more: 'Read it through and correct names with “Fix spelling”.' },
        { do: 'Press “Add as captions”', more: 'Each line stands on the picture while you say it. Click one to move it or change how it looks.' },
        { do: 'Or save them as a file', more: '“Save as…” makes subtitles (.srt) for YouTube, or plain text.' }
      ],
      show: { in: 'editor', tool: 'transcript', mark: '#tool-transcript' }
    }],
    also: 'subtitle srt vtt text caption youtube'
  },
  {
    id: 'comments', group: 'Edit', name: 'Comments and shapes', title: 'Point something out',
    lead: 'With a comment, an arrow, a box, or a number for each step.',
    parts: [{
      picture: 'comments',
      steps: [
        { do: 'Go to the right moment and open Comments or Shapes', more: 'Comments has a speech bubble, a note and plain text. Shapes has an arrow, a box and numbered steps.' },
        { do: 'Drag it to its place on the video', more: 'With the corners you make it bigger or smaller. On the right you change the words and the colour.' },
        { do: 'Say how long it stays', more: 'It is a bar under the video: drag its ends.' }
      ],
      tip: '“Spotlight a spot” under Shapes makes everything dark but one place. Nobody can miss it.',
      show: { in: 'editor', tool: 'comments', mark: '#add-comment' }
    }],
    also: 'arrow box highlight note bubble text number step spotlight callout annotate'
  },
  {
    id: 'hide', group: 'Edit', name: 'Hide something private', title: 'Hide something private',
    lead: 'An address, a password, a name: make it unreadable before you send the video.',
    parts: [{
      picture: 'hide',
      steps: [
        { do: 'Go to where it comes into view, open Shapes and press “Blur or hide something”', more: 'A box appears on the video.' },
        { do: 'Drag the box over what nobody may see', more: 'On the right you choose blur, pixels or black. Black is the safest.' },
        { do: 'Make it last long enough', more: 'Go to the moment it is out of sight and press “End here”.' }
      ],
      tip: 'Watch the whole video before you send it, and look only at that spot.',
      show: { in: 'editor', tool: 'shapes', mark: '#add-blur' }
    }],
    also: 'blur pixel black password address censor redact secret privacy'
  },
  {
    id: 'titles', group: 'Edit', name: 'Titles, music, background', title: 'Titles, music, background and your colours',
    lead: 'The finishing touch.',
    parts: [
      {
        title: 'A title', picture: 'titles',
        steps: [
          { do: 'Go to the beginning, or wherever you want it', more: 'The title goes in at the white line.' },
          { do: 'Open Titles and choose a look', more: 'On the right you type your own words.' }
        ],
        show: { in: 'editor', tool: 'titles', mark: '#tool-titles' }
      },
      {
        title: 'Music',
        steps: [
          { do: 'Open Audio and press “+ Add audio files”', more: 'It gets a bar of its own under the video. Use only music that you may use.' },
          { do: 'Click that bar and switch on “Quieter while someone speaks”', more: 'So the music never drowns you out.' }
        ],
        show: { in: 'editor', tool: 'music', mark: '#add-music' }
      },
      {
        title: 'A background',
        steps: [{ do: 'Open Background and choose a colour', more: 'Your video gets a frame with round corners and a shadow. You can have it for every new recording too.' }],
        show: { in: 'editor', tool: 'background', mark: '#tool-background' }
      },
      {
        title: 'Your own colours and fonts',
        steps: [{ do: 'Press “Your brand colours & fonts…” at the bottom right', more: 'Set them once, and they are offered wherever you choose a colour or write something.' }],
        show: { in: 'editor', mark: '#open-brand' }
      }
    ],
    also: 'title card intro music song sound background gradient brand colour color font logo'
  },
  {
    id: 'ai', group: 'Edit', name: 'Ask AI', title: 'Tell it what you want',
    lead: 'Type what should change, and look at the plan before anything happens. It is off until you turn it on.',
    parts: [{
      picture: 'ai',
      steps: [
        { do: 'Type what you want', more: 'For example: “Cut the long pauses and add a title.” Examples shows more.' },
        { do: 'Look at the plan', more: 'Take the tick away from anything you don’t want.' },
        { do: 'Press Apply', more: 'Nothing changes before that, and Undo brings it all back.' }
      ],
      tip: 'It needs an account of your own with an AI service. In Settings, under AI, it says how to get one and exactly what leaves your computer. Everything else in Screen Snap works without it.',
      show: { in: 'panel', settings: 'g-ai', mark: '#ai-on' }
    }],
    also: 'artificial intelligence key anthropic helper automatic plan'
  },
  {
    id: 'save', group: 'Finish', name: 'Save your video', title: 'Save your video',
    lead: 'One press, and you have a file that plays everywhere.',
    parts: [
      {
        picture: 'save',
        steps: [
          { do: 'Want to see it first? Press “Preview final video”', more: 'You see it exactly as it will be.' },
          { do: 'Give it a name', more: 'And leave the format on MP4: that plays on every computer, phone and website.' },
          { do: 'Press Save', more: 'Then “Show in folder” takes you to the file, ready to send.' }
        ],
        show: { in: 'editor', mark: '#save' }
      },
      {
        title: 'Open it again later',
        steps: [{ do: 'Choose it from “Saved projects” on the start screen', more: 'Every cut, comment and sound is still there, and you can still change it.' }],
        tip: 'Closed the editor without saving? Your recording is not gone: it stands at the top of the start screen under “Waiting for review”.',
        show: { in: 'panel', tab: 'record', mark: '#projects, #pending' }
      }
    ],
    also: 'export mp4 gif format share send file folder project reopen'
  },
  {
    id: 'upright', group: 'Finish', name: 'Upright version', title: 'A tall copy for TikTok, Reels and Shorts',
    lead: 'The picture follows your clicks, so people see what matters on a phone.',
    parts: [{
      picture: 'upright',
      steps: [
        { do: 'Press “Upright version” at the top of the editor', more: 'Your own video stays as it is.' },
        { do: 'Press “Watch it first”', more: 'You choose whether the picture follows your clicks and whether there are captions.' },
        { do: 'Press “Save the upright video”' }
      ],
      show: { in: 'editor', mark: '#make-upright' }
    }],
    also: 'vertical portrait tall phone tiktok reels shorts instagram youtube'
  },
  {
    id: 'guide', group: 'Finish', name: 'Step-by-step guide', title: 'Make a written guide from a recording',
    lead: 'A picture and a sentence for every click, ready to print or send.',
    parts: [{
      picture: 'guide',
      steps: [
        { do: 'Record what you do, and click slowly', more: 'Every click becomes a step.' },
        { do: 'Press “Make a guide” at the top of the editor', more: 'The words are already there. Change them, put steps in another order, or take one out.' },
        { do: 'Save it as PDF, Word or a web page' }
      ],
      show: { in: 'editor', mark: '#make-guide' }
    }],
    also: 'manual instruction document pdf word steps tutorial sop'
  },
  {
    id: 'keys', group: 'Help', name: 'All shortcuts', title: 'All shortcuts',
    lead: 'You never need them, but they save time.',
    parts: [
      {
        title: 'In any program',
        list: [['{record}', 'Start or stop recording'], ['{pause}', 'Pause, or go on'], ['{shot}', 'Take a screenshot'], ['Click, then Z', 'Zoom in there (while you record)']],
        tip: 'You can change the first three in Settings, under Shortcuts.',
        show: { in: 'panel', settings: 'g-keys', mark: '#key-record' }
      },
      {
        title: 'In the editor',
        list: [
          ['Space', 'Play or stop'],
          ['← and →', 'One picture back or on; with Shift a second'],
          ['S', 'Split the piece at the white line'],
          ['Delete', 'Delete what is selected; the rest moves up'],
          ['Ctrl + D', 'Make a copy of it'],
          ['Ctrl + Z', 'Undo'],
          ['Ctrl + Y', 'Redo'],
          ['+ and −', 'See the timeline closer, or more of it'],
          ['Esc', 'Select nothing']
        ]
      }
    ],
    also: 'keyboard key hotkey shortcut'
  },
  {
    id: 'trouble', group: 'Help', name: 'Something isn’t working', title: 'Something isn’t working',
    lead: 'The things people run into most.',
    parts: [{
      list: [
        ['I can’t hear my voice', 'Microphone on the start screen has to be red. Then press Test in Settings, under Audio: if the bar doesn’t move, choose another microphone there.'],
        ['I can’t hear the computer', 'Computer sound on the start screen has to be red before you record.'],
        ['Where is my video?', 'On the start screen, “Show” next to “Last saved” takes you to it. In Settings, under Saving, you see and change the folder.'],
        ['I closed the editor before I saved', 'Nothing is lost: press “Review & save” at the top of the start screen, or choose it from “Saved projects”.'],
        ['The text says something else than I did', 'Under Transcript, “What to transcribe”, choose the language you speak and press Redo. Single words you correct with “Fix spelling”.'],
        ['It didn’t zoom in', 'Press Z within two seconds after the click, before any other key. You can always add the zoom afterwards: see “Click and zoom”.'],
        ['The shortcut does nothing', 'Another program may be using it. Choose another one in Settings, under Shortcuts.'],
        ['The video doesn’t play somewhere', 'Save it once more with the format MP4.'],
        ['Am I on the newest version?', 'In Settings, under Updates, press “Check now”. Screen Snap also looks by itself.']
      ]
    }],
    also: 'problem error help broken sound lost update version fix'
  }
]

export const pageOf = (id: unknown): Page => PAGES.find((p) => p.id === id) ?? PAGES[0]

/** Which page is about a tool of the editor. */
export const PAGE_OF_TOOL: Record<NonNullable<ShowMe['tool']>, string> = {
  ai: 'ai', comments: 'comments', shapes: 'comments', zoom: 'zoom', background: 'titles', media: 'cut', music: 'ums', titles: 'titles', transcript: 'words', cut: 'cut', crop: 'cut'
}

export type Keys = Record<'record' | 'shot' | 'pause', string>
/** The shortcuts as the person has set them ("Alt + Shift + R"); one that is off is not promised. */
export const fill = (text: string, keys: Keys): string => text.replace(/\{(record|shot|pause)\}/g, (_, k: keyof Keys) => keys[k] || 'its shortcut')

const plain = (s: string): string => s.toLowerCase().normalize('NFD').replace(/[^a-z0-9 ]+/g, ' ')

export interface Found {
  page: Page
  part: number
  /** The sentence it was found in. */
  text: string
}

/** What is found for some words: every page once, the best first. All the words have to be there; the beginning of a word is enough. */
export function search(words: string, keys: Keys): Found[] {
  const want = plain(words).split(' ').filter(Boolean)
  if (!want.length) return []
  const has = (text: string): boolean => {
    const all = plain(text).split(' ')
    return want.every((w) => all.some((x) => x.startsWith(w)))
  }
  const out: Array<Found & { score: number }> = []
  for (const page of PAGES) {
    let best: (Found & { score: number }) | null = null
    const try_ = (part: number, text: string, score: number, where = text): void => {
      if ((!best || score > best.score) && has(where)) best = { page, part, text: fill(text, keys), score }
    }
    try_(0, page.lead, 10, `${page.name} ${page.title}`)
    page.parts.forEach((p, i) => {
      if (p.title) try_(i, p.steps?.[0]?.do ?? p.title, 9, p.title)
      for (const s of p.steps ?? []) try_(i, s.do, 7), try_(i, s.more ?? s.do, 5, `${s.do} ${s.more ?? ''}`)
      for (const [q, a] of p.list ?? []) try_(i, `${q}: ${a}`, 6, `${q} ${a}`)
      if (p.tip) try_(i, p.tip, 4)
    })
    try_(0, page.lead, 3, `${page.name} ${page.title} ${page.lead} ${page.also ?? ''}`)
    // (the words can stand far apart)
    const rest = page.parts.flatMap((p) => [p.title ?? '', p.tip ?? '', ...(p.steps ?? []).flatMap((s) => [s.do, s.more ?? '']), ...(p.list ?? []).flat()]).join(' ')
    try_(0, page.lead, 1, `${page.name} ${page.title} ${page.lead} ${page.also ?? ''} ${rest}`)
    if (best) out.push(best)
  }
  return out.sort((a, b) => b.score - a.score)
}
