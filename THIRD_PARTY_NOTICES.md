# Third-party software and data

Screen Snap includes, or downloads, the following. Each is used under its own licence, reproduced in full below the table where the licence asks for it.

| Component | What it is used for | Licence |
| --- | --- | --- |
| [FFmpeg](https://ffmpeg.org) (via ffmpeg-static) | recording, editing and saving video and sound | LGPL / GPL (see the FFmpeg project) |
| [Electron](https://www.electronjs.org) | the app shell | MIT |
| [Anthropic TypeScript SDK](https://github.com/anthropics/anthropic-sdk-typescript) (`@anthropic-ai/sdk` 1.25.0) | talking to Anthropic when the optional Ask AI helper is set to use it | Apache-2.0 (full text in the package's `LICENSE` file, included in the app) |
| [whisper.cpp](https://github.com/ggml-org/whisper.cpp) | the speech-recognition program of the Transcript tool (built from release v1.9.6 by this project's build) | MIT, Copyright (c) 2023-2026 The ggml authors |
| [Whisper](https://github.com/openai/whisper) "small" model, as converted and compressed for whisper.cpp | the speech model the Transcript tool downloads the first time it is used | MIT, Copyright (c) 2022 OpenAI |

The test sample `test/fixtures/jfk.wav` is an excerpt of a 1961 speech by President John F. Kennedy and is in the public domain.

## MIT licence (whisper.cpp, Whisper)

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
