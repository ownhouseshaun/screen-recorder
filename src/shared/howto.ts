/**
 * What stands in "How to use Screen Snap". Every page has tasks ("lessons"): a row of pictures of the app in which a mouse shows what to do, and in which people do
 * it themselves. The words are here; the pictures, with the places to click, are made by the app itself (tools/howto) and stand in howto-pictures.ts. A test holds
 * the names of buttons against the app, and every step against its picture.
 * {record}, {shot} and {pause} become the shortcuts as the person has set them.
 */
import { OFFERED } from './cutout.ts'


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

/**
 * What is done in a step. click: on the place; move: a thing is dragged to another place; box: a frame is drawn; sweep: dragged from here to there (an end, or
 * over words); key: a key is pressed.
 */
export type Act = 'click' | 'move' | 'box' | 'sweep' | 'key'

export interface Step {
  do: string
  more?: string
  /** What people are asked when they try it themselves. Left out where there is nothing to do: one looks, and it goes on by itself (or was the last). */
  turn?: string
  act?: Act
  /** For act 'key': the key, as it is written on it. */
  key?: string
  /** Before the next picture: 3-2-1, or a sentence about what the app is doing. */
  wait?: string
}

export interface Lesson {
  /** Also the name of its pictures. */
  id: string
  title: string
  steps: Step[]
  /** What people read when they have done it. */
  won: string
  tip?: string
  /** The sound before and after can be heard. */
  hear?: 'ums' | 'noise'
  show: ShowMe
}

/** Questions and answers, or shortcuts and what they do. */
export interface List {
  title?: string
  rows: Array<[string, string, ShowMe?]>
  keys?: true
  /** What can be asked: a name, and how somebody would say it. The names also stand at the top of the page. */
  asks?: true
  tip?: string
}

export interface Page {
  id: string
  group: '' | 'Record' | 'Edit' | 'Finish' | 'Help'
  /** In the list on the left, and over the page. */
  name: string
  lead: string
  lessons: Lesson[]
  lists?: List[]
  /** Long texts that can be opened under it. */
  texts?: Array<{ id: 'privacy' | 'licences' | 'gpl'; title: string }>
  /** Other words people look for. */
  also?: string
}

/** The three pictures on the first page: what they say, where they lead, and which picture (lesson, step). */
export const FIRST: Array<{ do: string; more: string; page: string; picture: [string, number] }> = [
  { do: 'Record', more: 'Press the red button, or {record}.', page: 'record', picture: ['record', 2] },
  { do: 'Edit', more: 'Cut what you don’t need, and take out the “ums”.', page: 'ums', picture: ['ums', 3] },
  { do: 'Save', more: 'One press, and the video is ready to send.', page: 'save', picture: ['save', 2] }
]

/** "What do you want to do?" on the first page: the wish, the page, and which of its lessons. */
export const WANTS: Array<[string, string, string?]> = [
  ['Zoom in on something', 'zoom'],
  ['Take out “um” and “uh”', 'ums'],
  ['Get rid of the TV or a fan', 'noise'],
  ['Cut out a mistake', 'cut'],
  ['Hide something private', 'hide'],
  ['Put captions on the video', 'captions'],
  ['Show my face', 'sound', 'camera'],
  ...(OFFERED ? [['Hide the room behind me', 'sound', 'room'] as [string, string, string]] : []),
  ['Make it for TikTok or Reels', 'upright'],
  ['Let the AI do the work', 'ai'],
  ['Make a new picture', 'ai', 'ai-picture']
]

const TRANSCRIPT: ShowMe = { in: 'editor', tool: 'transcript', mark: '#tool-transcript' }

export const PAGES: Page[] = [
  { id: 'start', group: '', name: 'Start here', lead: 'Your first video in three steps. You can’t break anything: Undo brings every edit back.', lessons: [], also: 'begin first new welcome help' },
  {
    id: 'record', group: 'Record', name: 'Record your screen', lead: 'Press the red button, show what you want to show, and press Stop.',
    lessons: [
      {
        id: 'record', title: 'The whole screen', won: 'Three clicks, and you have a recording.',
        steps: [
          { do: 'Switch on your microphone', more: 'Red means it is on. Computer sound records what plays on the computer.', turn: 'Click Microphone' },
          { do: 'Press the red button', more: 'Or press {record} in any program. It counts down, and then it records.', turn: 'Press the red button', wait: '3-2-1' },
          { do: 'Show what you want to show, then press Stop', more: 'The little bar is not in your video, and neither is Screen Snap itself.', turn: 'Press Stop' },
          { do: 'Done: the editor opens with your video', more: 'Now you can cut it, take out the “ums”, and save it.' }
        ],
        tip: 'Need a break? Press Pause on the little bar, or {pause}. What happens during the pause is not in the video.',
        show: { in: 'panel', tab: 'record', mark: '#record' }
      },
      {
        id: 'region', title: 'Only a part of it', won: 'Only what is in the frame gets recorded.',
        steps: [
          { do: 'Click Select region', more: 'For when only one corner of the screen matters.', turn: 'Click Select region' },
          { do: 'Press the red button', turn: 'Press the red button' },
          { do: 'Drag a frame round what you want', more: 'Hold the mouse button down while you drag, and let go at the end.', turn: 'Drag a frame round the picture of the house', act: 'box' },
          { do: 'Done: only this part gets recorded', more: 'As soon as you let go, it counts down and records.' }
        ],
        show: { in: 'panel', tab: 'record', mark: '[data-key="mode"] [data-value="region"]' }
      },
      {
        id: 'window', title: 'One window', won: 'One window, and nothing round it.',
        steps: [
          { do: 'Click One window', more: 'The rest of your screen stays private.', turn: 'Click One window' },
          { do: 'Press the red button', turn: 'Press the red button' },
          { do: 'Click the window you want', more: 'The window under the mouse lights up.', turn: 'Click the window with the notes' },
          { do: 'Done: only that window gets recorded' }
        ],
        show: { in: 'panel', tab: 'record', mark: '[data-key="mode"] [data-value="window"]' }
      }
    ],
    also: 'start stop pause region window area countdown capture microphone'
  },
  {
    id: 'zoom', group: 'Record', name: 'Click and zoom', lead: 'Click a spot and press Z: the video zooms in right there. It never zooms in by itself.',
    lessons: [
      {
        id: 'zoom', title: 'While you record', won: 'A click and a Z, and everybody sees what you mean.',
        steps: [
          { do: 'Click the spot you want to see big', more: 'While you are recording, in any program.', turn: 'Click the airport on the map' },
          { do: 'Press Z straight away', more: 'Within two seconds. No “z” is typed anywhere.', turn: 'Press the Z key', act: 'key', key: 'Z' },
          { do: 'The little bar says “Zoom ✓”', more: 'So you know that it worked. Just carry on.' },
          { do: 'Done: in the video it zooms in right there', more: 'It is a bar under the video: drag it, make it longer, or delete it.' }
        ],
        tip: 'Nothing happens? In Settings, under Video, “Zoom in when I click and press Z” has to be on.',
        show: { in: 'panel', settings: 'g-video', mark: '#auto-zoom' }
      },
      {
        id: 'zoom-add', title: 'Afterwards', won: 'So you can still zoom when you forgot to press Z.',
        steps: [
          { do: 'Open Zoom', more: 'Go to the right moment in the video first.', turn: 'Click Zoom' },
          { do: 'Press “+ Zoom in on an area”', turn: 'Press “+ Zoom in on an area”' },
          { do: 'Drag the box over what you want to see big', more: 'With its corners you make it bigger or smaller.', turn: 'Drag the box over the map', act: 'move' },
          { do: 'Done: the video glides in, stays there, and glides back out' }
        ],
        show: { in: 'editor', tool: 'zoom', mark: '#zoom-add' }
      }
    ],
    also: 'z key magnify close-up click ring closer shortcuts'
  },
  {
    id: 'sound', group: 'Record', name: 'Sound and camera', lead: 'Check it once before an important recording.',
    lessons: [
      {
        id: 'sound', title: 'Test the sound', won: 'Ten seconds, and you know that people will hear you.',
        steps: [
          { do: 'Open Settings', turn: 'Click Settings' },
          { do: 'Click Audio', turn: 'Click Audio' },
          { do: 'Press Test, and talk', more: 'Talk the way you will when you record.', turn: 'Press Test' },
          { do: 'Done: the bar moves while you talk', more: 'It doesn’t? Choose another microphone in the list. Too soft or too loud? Drag the slider.' }
        ],
        show: { in: 'panel', settings: 'g-audio', mark: '#test-audio' }
      },
      {
        id: 'camera', title: 'Show your face', won: 'Your face next to the screen, exactly where you want it.',
        steps: [
          { do: 'Press Camera', more: 'You see yourself, so you know that it works.', turn: 'Press Camera' },
          { do: 'Record as always', turn: 'Press the red button', wait: 'You record, and press Stop…' },
          { do: 'In the editor, drag your face to where you want it', more: 'With the corners you make it bigger or smaller.', turn: 'Drag the face to the other corner', act: 'move' },
          { do: 'Done: it stays there for the whole video', more: 'It has a bar of its own under the video, so you can also cut it or take it out.' }
        ],
        show: { in: 'panel', tab: 'record', mark: '#pill-camera' }
      },
      ...(OFFERED ? [{
        id: 'room', title: 'Hide the room behind you', won: 'Nobody sees your room, and you need no green screen.',
        steps: [
          { do: 'With the camera on, choose Picture', more: 'Or Blur: then your room is still there, but soft.', turn: 'Click Picture' },
          { do: 'Choose what is behind you', more: 'With “Your own picture” you use one of yours, like your office or your logo.', turn: 'Click the green picture' },
          { do: 'Done: you see it at once, and it is in your video', more: 'Changed your mind afterwards? In the editor, click your face: there is the same choice.' }
        ],
        tip: 'It works best with light on your face, and when you don’t sit right against the wall. All of it happens on your own computer.',
        show: { in: 'panel', tab: 'record', mark: '#pill-camera' }
      } satisfies Lesson] : [])
    ],
    also: 'microphone mic volume headset webcam face audio level test loud soft' + (OFFERED ? ' background blur virtual room green screen' : '')
  },
  {
    id: 'shots', group: 'Record', name: 'Screenshots', lead: 'For when a picture says enough.',
    lessons: [{
      id: 'shots', title: 'Take one and draw on it', won: 'Now you can paste it into an e-mail or a chat.',
      steps: [
        { do: 'Open Screenshot', more: 'Or press {shot} in any program: that does the first two steps at once.', turn: 'Click Screenshot' },
        { do: 'Press the button', turn: 'Press the button' },
        { do: 'Drag a frame round what you want', turn: 'Drag a frame round the house', act: 'box' },
        { do: 'Choose Arrow', more: 'There is also a pen, a highlighter and text.', turn: 'Click Arrow' },
        { do: 'Drag from where it starts to where it points', turn: 'Drag the arrow to the house', act: 'sweep' },
        { do: 'Press Copy', more: 'Or Save, if you want to keep it as a file.', turn: 'Press Copy' },
        { do: 'Done: paste it wherever you like', more: 'With Ctrl + V.' }
      ],
      tip: 'With a delay of 3 or 5 seconds you have time to open a menu first.',
      show: { in: 'panel', tab: 'shot', mark: '#shoot' }
    }],
    also: 'picture image snip print screen copy clipboard arrow highlight'
  },
  {
    id: 'settings', group: 'Record', name: 'Settings', lead: 'Set it up once the way you like it.',
    lessons: [{
      id: 'settings', title: 'Choose your own shortcut', won: 'From now on that key starts and stops a recording.',
      steps: [
        { do: 'Open Settings', turn: 'Click Settings' },
        { do: 'Click Shortcuts', turn: 'Click Shortcuts' },
        { do: 'Click the shortcut you want to change', turn: 'Click the shortcut for recording' },
        { do: 'Press the keys you want', more: 'One key such as F9, or several together.', turn: 'Press F9', act: 'key', key: 'F9' },
        { do: 'Done: it works straight away, in every program', more: 'Press Done to go back to the start window.' }
      ],
      show: { in: 'panel', settings: 'g-keys', mark: '#key-record' }
    }],
    lists: [{
      title: 'Where to find what',
      rows: [
        ['How sharp the video is', 'Video: resolution, how smooth it is, and the quality.', { in: 'panel', settings: 'g-video', mark: '#quality' }],
        ['The countdown', 'Recording: how many seconds before it starts.', { in: 'panel', settings: 'g-rec', mark: '#countdown' }],
        ['Which microphone', 'Audio: choose it, test it, and set how loud it is.', { in: 'panel', settings: 'g-audio', mark: '#mic' }],
        ['Where your videos go', 'Saving: see the folder, open it, or choose another one.', { in: 'panel', settings: 'g-saving', mark: '#choose-dir' }],
        ['Keep recordings to edit again', 'Saving: when it is on, they stand on the start screen under Saved projects.', { in: 'panel', settings: 'g-saving', mark: '#keep-projects' }],
        ['The AI helper', 'AI: off until you switch it on.', { in: 'panel', settings: 'g-ai', mark: '#ai-on' }],
        ['Updates', 'Updates: which version you have, and whether there is a newer one.', { in: 'panel', settings: 'g-updates', mark: '#update-check' }]
      ]
    }],
    also: 'preferences options quality resolution fps folder shortcut hotkey update version'
  },
  {
    id: 'cut', group: 'Edit', name: 'Cut and arrange', lead: 'Cut before the mistake, cut after it, and delete what is in between.',
    lessons: [
      {
        id: 'cut', title: 'Cut out a mistake', won: 'The mistake is gone, and nobody will ever know.',
        steps: [
          { do: 'Click on the times where the mistake begins', more: 'The white line shows where you are.', turn: 'Click on the times, at 0:07' },
          { do: 'Press “Split here”', more: 'Or the S key.', turn: 'Press “Split here”' },
          { do: 'Click where the mistake ends', turn: 'Click on the times, at 0:16' },
          { do: 'Press “Split here” again', turn: 'Press “Split here”' },
          { do: 'Click the piece in between', turn: 'Click the piece in the middle' },
          { do: 'Press Delete', more: 'The button, or the key on your keyboard.', turn: 'Press Delete' },
          { do: 'Done: the rest has moved up, so there is no gap', more: 'Changed your mind? Undo brings it back.' }
        ],
        show: { in: 'editor', mark: '#split' }
      },
      {
        id: 'trim', title: 'Make it shorter', won: 'It works at the beginning as well.',
        steps: [
          { do: 'Drag the end of the piece to where it should stop', more: 'Nothing is thrown away: drag it back and it is all there again.', turn: 'Drag the end to the left', act: 'sweep' },
          { do: 'Done: the video ends earlier' }
        ],
        show: { in: 'editor', mark: '#timeline .blk.clip' }
      }
    ],
    lists: [{
      title: 'More you can do',
      rows: [
        ['Hold the picture still', 'Press “Freeze frame”: the picture at the white line stays for a few seconds.', { in: 'editor', mark: '#freeze' }],
        ['Faster or slower', 'Click the piece and drag Speed on the right.', { in: 'editor', mark: '#timeline .blk.clip' }],
        ['Add a video or a picture', 'Press “+ Add videos or pictures”, or drag the file into the window.', { in: 'editor', mark: '#add-media-bar' }],
        ['Cut off the edges of the picture', 'Open Crop and drag the frame.', { in: 'editor', tool: 'crop', mark: '#tool-crop' }]
      ]
    }],
    also: 'trim split delete remove freeze speed crop move undo timeline add video picture'
  },
  {
    id: 'words', group: 'Edit', name: 'Cut by words', lead: 'The app writes down what you say. Take a word out of the text, and it is out of the video.',
    lessons: [{
      id: 'words', title: 'Take words out', won: 'Cutting a video is now as easy as changing a letter.',
      steps: [
        { do: 'Drag over the words you don’t want', more: 'Under Transcript, once you have pressed Transcribe. One word? Just click it.', turn: 'Drag over “more importantly”', act: 'sweep' },
        { do: 'Press Delete', more: 'With “Hear” you listen to them first.', turn: 'Press Delete' },
        { do: 'Say whether they go from the audio too', more: 'Yes: that bit of the video is gone. No: only the text changes.', turn: 'Press “Yes, from the audio too”' },
        { do: 'Done: the words are gone from the text and the video', more: 'Undo brings them back.' }
      ],
      tip: 'A name written wrong? Press “Fix spelling” and change it. The video stays as it is.',
      show: TRANSCRIPT
    }],
    also: 'transcript transcribe text speech words delete spelling language'
  },
  {
    id: 'ums', group: 'Edit', name: 'Take out the “ums”', lead: 'Three clicks, and they are gone from the sound and the picture.',
    lessons: [{
      id: 'ums', title: 'Take them out', won: 'Three clicks, and they are gone.', hear: 'ums',
      steps: [
        { do: 'Open Transcript', more: 'It is in the list on the left of the editor.', turn: 'Click Transcript' },
        { do: 'Press Transcribe', more: 'The app writes down what you said, on your own computer. The first time it downloads what it needs (190 MB).', turn: 'Press Transcribe', wait: 'The app listens to what you said…' },
        { do: 'Press “Take out 5 ‘ums’”', more: 'The ones it found are yellow in the text below.', turn: 'Press “Take out 5 ‘ums’”' },
        { do: 'Done: all five are gone', more: 'The video is a little shorter now. Undo brings them back.' }
      ],
      tip: 'Still hear one? Click it in the list and press Delete. When you talk fast, the app can miss one. The button below it, “Shorten”, does the same for long pauses.',
      show: TRANSCRIPT
    }],
    also: 'um uh uhm erm filler pause silence hesitation'
  },
  {
    id: 'noise', group: 'Edit', name: 'Remove the TV and noise', lead: 'Your voice stays, the rest goes: a fan, typing, and even a TV.',
    lessons: [{
      id: 'noise', title: 'Take the noise out', won: 'One switch, and it is quiet behind you.', hear: 'noise',
      steps: [
        { do: 'Open Audio', turn: 'Click Audio' },
        { do: 'Switch on “Remove background noise”', more: 'Your recording itself is not changed.', turn: 'Click the switch', wait: 'The app cleans the sound…' },
        { do: 'Press “Hear it without” to compare', more: 'Play the video and press it a few times.', turn: 'Press “Hear it without”' },
        { do: 'Done: you decide which is better', more: 'Switch it off, and everything is as it was.' }
      ],
      tip: 'Should a second person be heard as well? Switch “Also a TV or people further away” off. And if a TV talks at the same moment as you, you may still hear it softly: before an important recording it is best to turn it off.',
      show: { in: 'editor', tool: 'music', mark: '#noise-on' }
    }],
    also: 'noise tv television background fan hum clean voice typing keyboard hiss'
  },
  {
    id: 'captions', group: 'Edit', name: 'Captions and subtitles', lead: 'Many people watch without sound. With captions they still get what you say.',
    lessons: [{
      id: 'captions', title: 'Put them on the video', won: 'Now it also works without sound.',
      steps: [
        { do: 'Press “Add as captions”', more: 'Under Transcript, once you have pressed Transcribe and read it through.', turn: 'Press “Add as captions”' },
        { do: 'Done: every line is on the video while you say it', more: 'Click one to move it, or to change its size, its colours or its words.' }
      ],
      tip: 'For YouTube you can save them as a file of their own: choose subtitles (.srt) under “Save as…”.',
      show: TRANSCRIPT
    }],
    also: 'subtitle srt vtt text caption youtube'
  },
  {
    id: 'comments', group: 'Edit', name: 'Comments and shapes', lead: 'Point something out, so that nobody can miss it.',
    lessons: [
      {
        id: 'comments', title: 'Write something', won: 'It fades in, stays a few seconds, and fades out.',
        steps: [
          { do: 'Press “+ Add a comment”', more: 'Go to the right moment in the video first.', turn: 'Press “+ Add a comment”' },
          { do: 'Drag it to its place', more: 'With the corners you make it bigger or smaller.', turn: 'Drag the comment next to “12 min”', act: 'move' },
          { do: 'Click the words on the right and type your own', turn: 'Click the box with the words' },
          { do: 'Done: the bar under the video is how long it stays', more: 'Drag its ends to make that longer or shorter.' }
        ],
        show: { in: 'editor', tool: 'comments', mark: '#add-comment' }
      },
      {
        id: 'arrow', title: 'An arrow', won: 'A box and numbered steps work the same way.',
        steps: [
          { do: 'Open Shapes', turn: 'Click Shapes' },
          { do: 'Choose Arrow', turn: 'Click Arrow' },
          { do: 'Drag it to its place', more: 'With the dots at its ends you turn it and make it longer.', turn: 'Drag the arrow to its place', act: 'move' },
          { do: 'Done: everybody looks where you want' }
        ],
        tip: '“Spotlight a spot”, also under Shapes, makes everything dark but one place.',
        show: { in: 'editor', tool: 'shapes', mark: '#add-arrow' }
      }
    ],
    also: 'arrow box highlight note bubble text number step spotlight callout annotate'
  },
  {
    id: 'hide', group: 'Edit', name: 'Hide something private', lead: 'An address, a price, a name: make it unreadable before you send the video.',
    lessons: [{
      id: 'hide', title: 'Cover it up', won: 'Nobody can read it any more.',
      steps: [
        { do: 'Open Shapes', more: 'Go to the moment where it comes into view first.', turn: 'Click Shapes' },
        { do: 'Press “Blur or hide something”', turn: 'Press “Blur or hide something”' },
        { do: 'Drag the box over what nobody may see', more: 'With the corners you make it fit. On the right you choose Blur or Pixels.', turn: 'Drag the box over the price', act: 'move' },
        { do: 'Make it last long enough: drag its end', more: 'Until the moment it is out of sight.', turn: 'Drag the end to the right', act: 'sweep' },
        { do: 'Done: it is hidden for the whole video' }
      ],
      tip: 'Watch the whole video before you send it, and look only at that spot.',
      show: { in: 'editor', tool: 'shapes', mark: '#add-blur' }
    }],
    also: 'blur pixel password address price censor redact secret privacy'
  },
  {
    id: 'titles', group: 'Edit', name: 'Titles, music, background', lead: 'The finishing touch.',
    lessons: [
      {
        id: 'title', title: 'A title', won: 'It looks like a real film now.',
        steps: [
          { do: 'Open Titles', more: 'Go to the beginning first: the title goes in at the white line.', turn: 'Click Titles' },
          { do: 'Choose a look', turn: 'Click Gradient' },
          { do: 'Click the words on the right and type your own', turn: 'Click the box with the title' },
          { do: 'Done: the video begins with your title' }
        ],
        show: { in: 'editor', tool: 'titles', mark: '#tool-titles' }
      },
      {
        id: 'music', title: 'Music', won: 'The music never drowns you out.',
        steps: [
          { do: 'Open Audio', turn: 'Click Audio' },
          { do: 'Press “+ Add audio files”', more: 'Use only music that you may use.', turn: 'Press “+ Add audio files”', wait: 'You choose a song…' },
          { do: 'Click the bar of the song', more: 'It lies under the video. Drag its ends to make it shorter.', turn: 'Click the bar of the song' },
          { do: 'Done: here you set how loud it is', more: 'With “Quieter while someone speaks” it goes down by itself when you talk.' }
        ],
        show: { in: 'editor', tool: 'music', mark: '#add-music' }
      },
      {
        id: 'background', title: 'A background', won: 'Two clicks, and it looks finished.',
        steps: [
          { do: 'Open Background', turn: 'Click Background' },
          { do: 'Choose a colour', turn: 'Click the second colour' },
          { do: 'Done: your video has a frame, round corners and a shadow', more: 'You can have it for every new recording too.' }
        ],
        show: { in: 'editor', tool: 'background', mark: '#tool-background' }
      },
      {
        id: 'brand', title: 'Your own colours', won: 'Set them once, and they are there in every video.',
        steps: [
          { do: 'Press “Your brand colours & fonts…”', turn: 'Press “Your brand colours & fonts…”' },
          { do: 'Choose your colour and press “Add colour”', more: 'You can add a font of your own there too.', turn: 'Press “Add colour”' },
          { do: 'Press Save', turn: 'Press Save' },
          { do: 'Done: your colour is offered wherever you choose one' }
        ],
        show: { in: 'editor', mark: '#open-brand' }
      }
    ],
    also: 'title card intro music song sound background gradient brand colour color font logo'
  },
  {
    id: 'ai', group: 'Edit', name: 'Ask AI', lead: 'Say what you want in your own words, and it does the work for you. Whatever you can do by hand in the editor, you can ask for, and it can even make new pictures. You always see the plan first.',
    lessons: [{
      id: 'ai', title: 'Ask for anything', won: 'And one press on Undo takes it all back.',
      steps: [
        { do: 'Open Ask AI', turn: 'Click Ask AI' },
        { do: 'Click the box and type what you want', more: 'In your own words, and as many things as you like in one go.', turn: 'Click the box' },
        { do: 'Press Ask', more: 'Here it is asked for six things at once: a cut, a title, a comment, music, a picture that is held, and a background.', turn: 'Press Ask', wait: 'The AI makes a plan…' },
        { do: 'Look at the plan, and press Apply', more: 'Take the tick away from anything you don’t want. Nothing has changed yet.', turn: 'Press Apply' },
        { do: 'Done: all six are in your video' }
      ],
      tip: 'It needs an account of your own with an AI service. In Settings, under AI, it says how to get one and exactly what leaves your computer. Everything else in Screen Snap works without it.',
      show: { in: 'panel', settings: 'g-ai', mark: '#ai-on' }
    }, {
      id: 'ai-picture', title: 'Make a new picture', won: 'It is a normal piece now: move it, make it smaller or longer, or delete it.',
      steps: [
        { do: 'Click the box and describe the picture', more: 'Say what is in it, and where it should come in your video.', turn: 'Click the box' },
        { do: 'Press Ask', turn: 'Press Ask', wait: 'The AI makes a plan…' },
        { do: 'Press “Make the picture”', more: 'No picture is made before you press this, because the AI service charges your account for each one: usually a few cents.', turn: 'Press “Make the picture”', wait: 'The picture is being made…' },
        { do: 'Look at it, and press Apply', more: 'Not what you meant? Press “Make another one”.', turn: 'Press Apply' },
        { do: 'Done: your new picture is in the video' }
      ],
      tip: 'New pictures need an account with OpenAI or OpenRouter, because the AI of Anthropic makes none. If you use Anthropic for everything else, you can save a key for OpenAI as well: then OpenAI makes the pictures.',
      show: { in: 'editor', tool: 'ai', mark: '#ai-request, #ai-setup' }
    }],
    lists: [{
      title: 'What you can ask', asks: true, rows: [
        ['Make it shorter', 'Take out the long pauses and every ‘um’, and bring it down to two minutes'],
        ['Make it a tutorial', 'Turn this into a tutorial, with a title, numbered steps and zooms on what matters'],
        ['Make a new picture', 'Make a picture of a rocket taking off, and show it for three seconds at the start'],
        ['Point something out', 'Put an arrow to the Save button, a frame round the price and a spotlight on the total'],
        ['Hide what is private', 'Cover every email address, password and name, for as long as it can be seen'],
        ['Titles and captions', 'Add a title that says Quarterly demo, a closing card with our website, and captions'],
        ['Music and sound', 'Take the background noise out, put my song under it, and make it quieter when I speak'],
        ['Colours and background', 'Make it a little warmer, with a blue background and round corners'],
        ['Your face camera', 'Put me at the top left, a bit bigger, and hide me from 1:20 to 1:45'],
        ['Speed and freeze', 'Play the loading part four times as fast, and hold the last picture for three seconds'],
        ['Your own files', 'Put my logo in the top right corner, small, all the way through'],
        ['Cut by what was said', 'Cut the part where I talk about the price, and every time I say you know'],
        ['Change what is there', 'Make all my comments blue, take the second arrow away and move the title to the end'],
        ['For phones, or as a guide', 'Make an upright version for TikTok, or a written step-by-step guide'],
        ['Screenshots too', 'Blur the names, circle the error, cut off the bottom and write Fixed next to it']
      ],
      tip: 'Three things stay your own clicks: saving a video, sharing it, and deleting a recording. And it can’t compose music, speak in another voice, or change what was on your screen.'
    }],
    also: 'artificial intelligence key anthropic openai helper automatic plan picture image drawing generate create photo illustration'
  },
  {
    id: 'save', group: 'Finish', name: 'Save your video', lead: 'One press, and you have a file that plays everywhere.',
    lessons: [
      {
        id: 'save', title: 'Save it', won: 'It plays on every computer, phone and website.',
        steps: [
          { do: 'Give it a name', more: 'Leave the format on MP4: that plays everywhere.', turn: 'Click the box with the name' },
          { do: 'Press Save', turn: 'Press Save', wait: 'Saving…' },
          { do: 'Done: “Show in folder” takes you to the file', more: 'From there you can send it to anybody.' }
        ],
        tip: 'Want to see it first, exactly as it will be? Press “Preview final video” at the top.',
        show: { in: 'editor', mark: '#save' }
      },
      {
        id: 'again', title: 'Open it again later', won: 'So you can always change something later.',
        steps: [
          { do: 'Click Saved projects on the start screen', turn: 'Click Saved projects' },
          { do: 'Press Open next to your video', turn: 'Press Open' },
          { do: 'Done: every cut and comment is still there', more: 'And you can still change all of it.' }
        ],
        tip: 'Closed the editor without saving? Your recording is not gone: it stands at the top of the start screen, with “Review & save”.',
        show: { in: 'panel', tab: 'record', mark: '#projects, #pending, #record' }
      }
    ],
    also: 'export mp4 gif format share send file folder project reopen'
  },
  {
    id: 'upright', group: 'Finish', name: 'Upright version', lead: 'A tall copy for TikTok, Reels and Shorts, in which the picture follows your clicks.',
    lessons: [{
      id: 'upright', title: 'Make a tall copy', won: 'Your own video has not changed.',
      steps: [
        { do: 'Press “Upright version” at the top', turn: 'Press “Upright version”' },
        { do: 'Press “Watch it first”', more: 'You choose whether the picture follows your clicks, and whether there are captions.', turn: 'Press “Watch it first”', wait: 'The app makes a quick copy…' },
        { do: 'Press “Save the upright video”', turn: 'Press “Save the upright video”', wait: 'Saving…' },
        { do: 'Done: it is in the same folder as your other videos' }
      ],
      show: { in: 'editor', mark: '#make-upright' }
    }],
    also: 'vertical portrait tall phone tiktok reels shorts instagram youtube'
  },
  {
    id: 'guide', group: 'Finish', name: 'Step-by-step guide', lead: 'A picture and a sentence for every click you made, ready to print or send.',
    lessons: [{
      id: 'guide', title: 'Make one from a recording', won: 'A manual that made itself.',
      steps: [
        { do: 'Press “Make a guide” at the top', more: 'Every click in the recording becomes a step.', turn: 'Press “Make a guide”' },
        { do: 'Read the words, and change what you like', more: 'You can also move a step, or take one out.', turn: 'Click the words of step 1' },
        { do: 'Save it as PDF, Word or a web page', turn: 'Press PDF', wait: 'Saving…' },
        { do: 'Done: “Show in folder” takes you to it' }
      ],
      tip: 'Click slowly while you record, one thing at a time: then the pictures are the clearest.',
      show: { in: 'editor', mark: '#make-guide' }
    }],
    also: 'manual instruction document pdf word steps tutorial sop'
  },
  {
    id: 'keys', group: 'Help', name: 'All shortcuts', lead: 'You never need them, but they save time.', lessons: [],
    lists: [
      {
        title: 'In any program', keys: true,
        rows: [['{record}', 'Start or stop recording'], ['{pause}', 'Pause, or go on'], ['{shot}', 'Take a screenshot'], ['Click, then Z', 'Zoom in there (while you record)']],
        tip: 'You can change the first three in Settings, under Shortcuts.'
      },
      {
        title: 'In the editor', keys: true,
        rows: [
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
    id: 'trouble', group: 'Help', name: 'Something isn’t working', lead: 'The things people run into most.', lessons: [],
    lists: [{
      rows: [
        ['I can’t hear my voice', 'Microphone on the start screen has to be red. Then press Test in Settings, under Audio: if the bar doesn’t move, choose another microphone there.', { in: 'panel', settings: 'g-audio', mark: '#test-audio' }],
        ['I can’t hear the computer', 'Computer sound on the start screen has to be red before you record.', { in: 'panel', tab: 'record', mark: '#pill-system' }],
        ['Where is my video?', 'In Settings, under Saving, you see the folder: press Open. “Show” next to “Last saved” on the start screen takes you there too.', { in: 'panel', settings: 'g-saving', mark: '#open-dir' }],
        ['I closed the editor before I saved', 'Nothing is lost: press “Review & save” at the top of the start screen, or choose it under Saved projects.', { in: 'panel', tab: 'record', mark: '#pending, #projects, #record' }],
        ['The text says something else than I did', 'Under Transcript, “What to transcribe”, choose the language you speak and press Redo. Single words you correct with “Fix spelling”.', TRANSCRIPT],
        ['It didn’t zoom in', 'Press Z within two seconds after the click, before any other key. You can always add the zoom afterwards: see Click and zoom.', { in: 'panel', settings: 'g-video', mark: '#auto-zoom' }],
        ['The shortcut does nothing', 'Another program may be using it. Choose another one in Settings, under Shortcuts.', { in: 'panel', settings: 'g-keys', mark: '#key-record' }],
        ['The video doesn’t play somewhere', 'Save it once more with the format MP4.', { in: 'editor', mark: '#format' }],
        ['Am I on the newest version?', 'In Settings, under Updates, press “Check now”. Screen Snap also looks by itself.', { in: 'panel', settings: 'g-updates', mark: '#update-check' }],
        ['I want to remove Screen Snap', 'Save the videos you want to keep first. Videos and pictures you saved stay in your folders. Recordings you have not saved, and Saved projects, can be deleted together with the app.', { in: 'panel', tab: 'record', mark: '#pending, #projects, #record' }]
      ]
    }],
    also: 'problem error help broken sound lost update version fix'
  },
  {
    id: 'about', group: 'Help', name: 'Privacy and licences', lead: 'What you record stays on your own computer. Nobody else sees it.', lessons: [],
    lists: [{
      rows: [
        ['Your recordings', 'They are only on this computer, in the folder you choose. The makers of Screen Snap receive nothing: no videos, no usage data.', { in: 'panel', settings: 'g-saving', mark: '#open-dir' }],
        ['When it uses the internet', 'To fetch what it needs for transcripts (once), and to look for updates. Nothing about you or your recordings is sent.'],
        ['Ask AI', 'Off until you switch it on. Then it sends what you ask to the service you chose, and only when you press Ask.', { in: 'panel', settings: 'g-ai', mark: '#ai-on' }]
      ]
    }],
    texts: [{ id: 'privacy', title: 'The whole privacy policy' }, { id: 'licences', title: 'Programs and data by others that come with Screen Snap' }, { id: 'gpl', title: 'The licence of FFmpeg (GNU General Public License 3)' }],
    also: 'policy data gdpr personal collect licence license open source ffmpeg legal terms about version'
  }
]

export const pageOf = (id: unknown): Page => PAGES.find((p) => p.id === id) ?? PAGES[0]

/** Everything "Show me in the app" can be pressed for on a page, in the order it stands there; that number is all the window sends. */
export const showsOf = (page: Page): ShowMe[] => [...page.lessons.map((l) => l.show), ...(page.lists ?? []).flatMap((l) => l.rows.flatMap((r) => (r[2] ? [r[2]] : [])))]

/** Which page is about a tool of the editor. */
export const PAGE_OF_TOOL: Record<NonNullable<ShowMe['tool']>, string> = {
  ai: 'ai', comments: 'comments', shapes: 'comments', zoom: 'zoom', background: 'titles', media: 'cut', music: 'noise', titles: 'titles', transcript: 'ums', cut: 'cut', crop: 'cut'
}

export type Keys = Record<'record' | 'shot' | 'pause', string>
/** The shortcuts as the person has set them ("Alt + Shift + R"); one that is off is not promised. */
export const fill = (text: string, keys: Keys): string => text.replace(/\{(record|shot|pause)\}/g, (_, k: keyof Keys) => keys[k] || 'its shortcut')

const plain = (s: string): string => s.toLowerCase().normalize('NFD').replace(/[^a-z0-9 ]+/g, ' ')

export interface Found {
  page: Page
  /** The lesson it was found in. */
  lesson?: string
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
    const look = (score: number, text: string, where = text, lesson?: string): void => {
      if ((!best || score > best.score) && has(where)) best = { page, lesson, text: fill(text, keys), score }
    }
    look(10, page.lead, page.name)
    for (const l of page.lessons) {
      look(9, l.steps[0].do, l.title, l.id)
      for (const s of l.steps) look(7, s.do, s.do, l.id), look(5, s.more ?? s.do, `${s.do} ${s.more ?? ''}`, l.id)
      if (l.tip) look(4, l.tip, l.tip, l.id)
    }
    // (what can be asked of the AI touches everything: the page that is about it comes first)
    for (const list of page.lists ?? []) for (const [q, a] of list.rows) look(list.asks ? 2 : 8, `${q}: ${a}`, q), look(list.asks ? 1 : 6, `${q}: ${a}`, `${q} ${a}`)
    look(3, page.lead, `${page.name} ${page.lead} ${page.also ?? ''}`)
    // (the words can stand far apart)
    const rest = [...page.lessons.flatMap((l) => [l.title, l.tip ?? '', ...l.steps.flatMap((s) => [s.do, s.more ?? ''])]), ...(page.lists ?? []).flatMap((l) => l.rows.flatMap((r) => [r[0], r[1]]))].join(' ')
    look(1, page.lead, `${page.name} ${page.lead} ${page.also ?? ''} ${rest}`)
    if (best) out.push(best)
  }
  return out.sort((a, b) => b.score - a.score)
}
