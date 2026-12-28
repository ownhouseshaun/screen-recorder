# Third-party software and data

Screen Snap includes, or downloads, the following. Each is used under its own licence, reproduced in full below the table where the licence asks for it.

| Component | What it is used for | Licence |
| --- | --- | --- |
| [FFmpeg](https://ffmpeg.org) 6.0, a program of its own next to the app (in the folder `ffmpeg`) | recording, editing and saving video and sound | GPL 3 (full text in `ffmpeg.LICENSE` next to it). It is used unchanged. Its source code: [ffmpeg.org/releases/ffmpeg-6.0.tar.xz](https://ffmpeg.org/releases/ffmpeg-6.0.tar.xz), and that of the libraries built into it: `ffmpeg.README` next to it lists them, and who made this build |
| [Electron](https://www.electronjs.org) | the app shell | MIT |
| [Anthropic TypeScript SDK](https://github.com/anthropics/anthropic-sdk-typescript) (`@anthropic-ai/sdk` 1.25.0) | talking to Anthropic when the optional Ask AI helper is set to use it | Apache-2.0 (full text in the package's `LICENSE` file, included in the app) |
| [whisper.cpp](https://github.com/ggml-org/whisper.cpp) | the speech-recognition program of the Transcript tool (built from release v1.9.6 by this project's build) | MIT, Copyright (c) 2023-2026 The ggml authors |
| [Whisper](https://github.com/openai/whisper) "small" model, as converted and compressed for whisper.cpp | the speech model the Transcript tool downloads the first time it is used | MIT, Copyright (c) 2022 OpenAI |
| [CMU Pronouncing Dictionary](https://github.com/cmusphinx/cmudict) (`resources/words-en.gz`, shortened, with some quick ways of saying small words added) | how English words are said, to find exactly where they begin and end | BSD-style, Copyright (C) 1993-2015 Carnegie Mellon University (below) |
| RNNoise model "beguiling-drafter" from [rnnoise-models](https://github.com/GregorR/rnnoise-models) (`resources/noise.rnnn`) | taking background noise out, with FFmpeg's own filter | not subject to copyright, says its maker |

The small networks in `src/shared/sounds/weights.ts` and `um-weights.ts` (see `tools/word-borders`) and in `resources/voices.bin` (see `tools/one-voice`) were made by this project. They learned from the [AMI Meeting Corpus](https://groups.inf.ed.ac.uk/ami/corpus/) (CC BY 4.0), [LibriSpeech](https://www.openslr.org/12) by Vassil Panayotov and others (CC BY 4.0) and [DisfluencySpeech](https://huggingface.co/datasets/amaai-lab/DisfluencySpeech) (Apache-2.0), with the [Montreal Forced Aligner](https://montreal-forced-aligner.readthedocs.io) (MIT; its English model CC BY 4.0) and the voice encoder of [Resemblyzer](https://github.com/resemble-ai/Resemblyzer) (Apache-2.0) as teachers. None of that speech, and neither of those programs, is in the app, except for one sentence: the example voice in “How to use Screen Snap” (`src/renderer/howto/*.mp3`) is a recording from DisfluencySpeech (Apache-2.0), changed by Screen Snap itself to show what it does.

The test sample `test/fixtures/jfk.wav` is an excerpt of a 1961 speech by President John F. Kennedy and is in the public domain. It is also the television that can be heard in the example of “Remove the TV and noise”.

## MIT licence (whisper.cpp, Whisper)

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## Licence of the CMU Pronouncing Dictionary

Copyright (C) 1993-2015 Carnegie Mellon University. All rights reserved.

Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer. The contents of this file are deemed to be source code.

2. Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution.

This work was supported in part by funding from the Defense Advanced Research Projects Agency, the Office of Naval Research and the National Science Foundation of the United States of America, and by member companies of the Carnegie Mellon Sphinx Speech Consortium. We acknowledge the contributions of many volunteers to the expansion and improvement of this dictionary.

THIS SOFTWARE IS PROVIDED BY CARNEGIE MELLON UNIVERSITY ``AS IS'' AND ANY EXPRESSED OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL CARNEGIE MELLON UNIVERSITY NOR ITS EMPLOYEES BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
