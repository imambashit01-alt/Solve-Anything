# Solve Anything for NetAcad

**Solve Anything** is an AI quiz assistant for Cisco NetAcad. It reads the question on screen — text, options and figures — asks your own AI provider, and answers the page for you: single choice, multiple choice, matching, fill-in-the-blank, and dropdown/Checkpoint rows. Optionally it submits and moves on to the next question by itself. The same build also keeps the classic offline answer-key mode that reuses the data the course page already loads.

[![Release](https://img.shields.io/github/v/release/imambashit01-alt/Solve-Anything?style=flat-square&color=000000)](https://github.com/imambashit01-alt/Solve-Anything/releases/latest)
[![Website](https://img.shields.io/badge/docs-github.io-000000?style=flat-square)](https://imambashit01-alt.github.io/Solve-Anything/)
[![Version](https://img.shields.io/badge/version-2.4.5-000000?style=flat-square)](./CHANGELOG.md)
[![Manifest](https://img.shields.io/badge/manifest-v3-000000?style=flat-square)](https://developer.chrome.com/docs/extensions/develop/migrate)
[![Platform](https://img.shields.io/badge/platform-Chromium-000000?style=flat-square)](#requirements)
[![License](https://img.shields.io/badge/license-MIT-000000?style=flat-square)](./LICENSE)

> Bring your own key. The extension has no backend, no account and no telemetry — everything is sent directly from your browser to the AI provider you configure.

---

## Features

- **Reads what a human sees.** Page text is scraped through iframes and shadow DOM; figures and diagrams are downloaded as images and sent alongside the question.
- **Handles every common question type** — see the table below.
- **Multi-answer is a first-class case.** Options are clicked with a full pointer-event sequence, re-resolved after each re-render, and committed with a focus change, so `choose two/three/four` works without clicking the question first.
- **Picture answers.** When the choices are images instead of text — devices, topologies, screenshots — each option is cropped out of the screenshot, labelled `A`, `B`, `C…`, sent to the model in order, and clicked by the letter the model returns.
- **Dropdowns that only exist after a click.** Placeholder rows such as *“Please select an option”* are opened, their option list harvested, closed again, and then filled with the matching option.
- **Auto next / auto submit.** Solve the page, then continue through `Next`/`Continue`, or press `Submit` and keep working on the next question.
- **Chat about the question.** A second pane asks the model about what is on screen — “why is this TCP and not UDP?”, “what does this topology show?” — with the question text, the options and the screenshot as context. Answers stay in a scrollable transcript with a clear button.
- **No flicker.** The panel stays visible while the screenshot is taken; its rectangle is painted out of the captured image instead of hiding the UI.
- **Minimal, movable panel.** Retro-modern black UI with warm accent lighting, an equalizer thinking animation and a draggable header. The position is remembered and defaults below the question tabs.
- **Works on legacy and current components.** Both old (`mcq-view`, `multi-select-view`) and newer renderers, including plain-DOM quizzes outside shadow roots.

## Supported question types

| Type | What is automated |
|---|---|
| Single choice | Click the radio / option |
| Multiple choice (choose 2–4) | Click every correct checkbox with a verified pointer sequence |
| Matching | Pick category, then its option |
| Fill in the blank | Type into text inputs, textareas and content-editable fields |
| Native dropdowns | Select the matching `<option>` per row |
| Custom comboboxes | Open the listbox, choose the option, verify the label changed |
| Checkpoint dropdowns | Open the *“Please select an option”* trigger, harvest options, choose one per row |
| Image-only options | Crop each picture choice, label it A/B/C…, answer by letter |

## How this differs from key-only NetAcad solvers

| | **Solve Anything** | Classic key-based solvers (e.g. [NetAcad Solver](https://github.com/ingui-n/netacad-solver)) |
|---|---|---|
| Source of the answer | Your AI model reads the question text **and a screenshot**, then answers | The answer key that the course page already loaded |
| Missing or wrong key entry | Still answered by the model | Nothing to click |
| Figures, diagrams, exhibits | Sent as images to a vision model | Not interpreted |
| Setup | Bring your own API key (Gemini has a free tier) | No key needed |
| Install | Release zip / CRX from GitHub | Chrome, Firefox and Edge add-on stores |
| Source | MIT, no bundler, no third-party code | Published as source, no license file |

The two approaches are complementary: this project keeps the offline answer-key path as a fallback and adds an independent AI path on top.

## Requirements

- A Chromium browser: Chrome, Brave, Edge, or any Chromium 110+ build.
- An API key for one supported provider (Gemini has a free tier).
- The quiz page opened normally in that browser. Nothing is installed system-wide.

## Download

Every version is published as a GitHub release: **<https://github.com/imambashit01-alt/Solve-Anything/releases/latest>**

| Asset | Purpose |
|---|---|
| `Solve-Anything-<version>-source.zip` | Unpacked source — recommended, install with **Load unpacked** |
| `Solve-Anything-<version>.crx` | Signed CRX3 package for drag-and-drop installation |
| `Solve-Anything-latest.crx` | Stable alias that always points at the newest build |
| `latest.json` | Version manifest: version, links, SHA-256, extension ID |
| `SHA256SUMS.txt` | Checksums of the CRX and source zip |

```bash
# always the newest build, no HTML page involved
https://github.com/imambashit01-alt/Solve-Anything/releases/latest/download/Solve-Anything-latest.crx
```

> Some Chromium builds reject CRX files that did not come from the Web Store (`CRX_REQUIRED_PROOF_MISSING`). If that happens, use the source zip and **Load unpacked** — it is the same code.
>
> Release packages are signed with a private key that is not published, so the extension ID (`cpioomcfpdehlhlhnjcfehpmpcdmhmhe`) stays the same across versions.

## Installation

Load the extension as an unpacked extension:

1. Download or clone this repository.
2. Open your browser's extensions page:
   - Chrome: `chrome://extensions`
   - Brave: `brave://extensions`
   - Edge: `edge://extensions`
3. Enable **Developer mode**.
4. Click **Load unpacked** and select the repository folder.
5. Pin **Solve Anything** to the toolbar and open a NetAcad quiz.

> The folder path must not contain files or directories starting with `_`; Chromium rejects those names in unpacked extensions.

After updating the files, press **Reload** on the extension card **and** refresh the quiz tab — content scripts are only injected on page load.

## Usage

| Shortcut | Action |
|---|---|
| `S` | Solve the question currently on screen |
| `A` | Solve every question on the page |
| `Alt` + `S` | Hide / show the panel |
| `Enter` (in chat) | Send the message; `Shift` + `Enter` adds a line |
| Drag header | Move the panel; the position is saved |

Typical flow:

1. Open the quiz and press `S`.
2. The panel shows the recognised question count, the chosen answers, and a status line such as `3 jawaban dipilih` or `4/4 isian diisi`.
3. With **auto next** enabled, the extension clicks `Next`/`Continue` and repeats. With **auto submit** enabled, it presses `Submit`, confirms the dialog if one appears, waits for the next question and continues.

Auto submit and auto next are **off by default** and can be toggled in **SETTINGS**.

## Configuration

Open the panel's **Settings** (gear icon) and fill in:

| Field | Meaning |
|---|---|
| provider | Preset for your AI endpoint |
| model | Model name; filled automatically per preset |
| base url | Override the endpoint (OpenAI-compatible presets) |
| api key | Your key — stored locally, never sent anywhere else |
| auto next | Continue to the next question automatically |
| auto submit | Press Submit after answering |

| Preset | API type | Default model / endpoint |
|---|---|---|
| **Gemini** | native Google API | `gemini-2.5-flash` |
| **OpenRouter** | OpenAI-compatible | `google/gemini-2.5-flash` · `https://openrouter.ai/api/v1` |
| **FreeLLM API** | OpenAI-compatible | `https://freellmapi.com/v1` |
| **OpenCode** | OpenAI-compatible | `https://opencode.ai/zen/v1` |
| **Custom** | OpenAI-compatible | e.g. `http://localhost:11434/v1` |

Getting a key:

- **Gemini** — create one at <https://aistudio.google.com/apikey>.
- **OpenRouter** — create one at <https://openrouter.ai/keys>.
- **Local models** — run Ollama or LM Studio, choose **Custom**, and point the base URL at its OpenAI-compatible server. Use a vision-capable model if the quiz contains figures.

The key is stored in `chrome.storage.local` under `nc-ai-settings`. It is **not** part of this repository and is never transmitted anywhere except to the provider you selected. To wipe it:

```js
chrome.storage.local.remove("nc-ai-settings")
```

## How it works

1. `keys.js` forwards `S` / `A` / `Alt+S` from inside the quiz iframe to the top frame.
2. `ai.js` waits for the question component, locates the active root across iframes and shadow DOM, and scrapes the stem, options, labels, blanks and dropdown rows.
3. Figures are fetched and the tab is captured. The panel rectangle is masked out of the screenshot, so nothing is hidden and no layout shifts occur.
4. The prompt, screenshot and figures are sent to the configured endpoint.
5. The model answers with strict JSON:
   ```json
   { "answers": [{ "question": "…", "select": ["exact option text"] }] }
   ```
   Matching uses `pairs`, fill-in and dropdowns use `fill`.
6. Answers are applied and verified — checkboxes are re-read after each click, dropdown labels are checked for the placeholder.
7. If enabled, the extension submits, confirms, and repeats for the next question.

## Limitations

- Built against NetAcad's renderers; a future redesign can break selectors. The status line reports misses as `N gagal` so failures stay visible.
- Drag-and-drop interactions that require a real gesture may not respond to synthetic events; use the legacy answer-key solver as a fallback.
- Option text returned by the model must match the page exactly (case and punctuation are normalised, wording is not).
- Images are only as useful as the model's vision support.
- Auto submit really presses **Submit**. Enable it only when that is what you want.

## Privacy and security

- **No backend, no analytics, no accounts.** The only outbound requests are to the AI endpoint you configure, plus NetAcad's own assets.
- **What leaves your browser:** the visible page text of the active question and a screenshot of the tab, at the moment you press `S` or `A`. Avoid using it on pages containing sensitive data.
- **Your key stays local.** It lives in browser extension storage and is read by `background.js` when a request is made.
- **The repository contains no credentials.** No `.env`, no tokens, no stored settings. `chrome.storage` data never leaves your profile.
- **Untrusted text is never rendered as HTML.** The panel markup is a static constant parsed inside an inert `<template>`; question text, AI replies, option labels and status lines are written with `textContent`. `test/static-markup.test.js` and harness test `t16` fail if that invariant changes.
- **Broad host permissions** (`<all_urls>`) are required for `captureVisibleTab` and for calling arbitrary AI endpoints. There is no remote code execution; all logic ships in the package.

## Troubleshooting

| Symptom | Fix |
|---|---|
| `API key belum diisi` | Open Settings, paste the key, press **Save** |
| `screenshot gagal` | Keep the quiz tab focused and visible |
| `JSON AI tidak valid` | Use a stronger model, or Gemini `gemini-2.5-flash` |
| `0 jawaban dipilih` | The model's option text does not match the page; check the answer box and retry |
| Answers appear checked but Submit stays disabled | Enable auto submit so the question is re-primed before submitting |
| Nothing happens on `S` | Reload the extension card, then refresh the quiz tab |
| Panel covers the question tabs | Drag the panel by its header; the position is remembered |

## Project structure

| File | Responsibility |
|---|---|
| `manifest.json` | MV3 manifest, permissions and content-script registration |
| `background.js` | Screenshot capture, image download, provider requests |
| `ai.js` | Scraping, prompt building, JSON parsing, answering and verification |
| `ui.js` | Panel UI, thinking animation, settings, shortcuts |
| `keys.js` | Forwards shortcuts out of quiz iframes |
| `content.js` | Legacy answer-key solver |
| `intercept.js`, `catcher.js` | Hook XHR/fetch to capture `components.json` |
| `CHANGELOG.md` | Version history |

## Development

- Pure ES2020, no build step and no dependencies. Edit a file, hit **Reload** in the extensions page, refresh the quiz.
- Run `node --check <file>` on any script before reloading.
- Behaviour is covered by a local regression harness (multi-select re-render, delayed first question, Checkpoint dropdowns, auto submit, panel drag) that is not shipped with the extension.

## FAQ

**What is Solve Anything for NetAcad?**
A free, open-source browser extension that answers NetAcad quizzes with your own AI provider. It reads the visible question — text, options and figures — sends it to the provider you configured, and clicks the correct answers on the page.

**Does it need an API key?**
Yes, for the AI mode. Bring your own key from Gemini, OpenRouter, OpenCode or any OpenAI-compatible endpoint. Gemini offers a free tier, and local models work through a custom base URL. A key is stored only in your browser.

**Which question types are supported?**
Single choice, multiple choice (choose two/three/four), matching, fill-in-the-blank, native dropdowns, custom comboboxes, and Checkpoint rows that show *“Please select an option”*.

**Is it free?**
The extension is MIT-licensed and free. You only pay your AI provider, and many providers have a free tier.

**Does it submit automatically?**
Only if you turn on **auto submit** in Settings; it is off by default. Auto next is also opt-in.

**Why is it not on the Chrome Web Store?**
It needs a user-supplied API key and broad permissions to capture the tab and reach any AI endpoint, which is a poor fit for store review. It ships as a signed CRX and as an unpacked zip on the releases page.

**Is it affiliated with Cisco or NetAcad?**
No. It is an independent project, not endorsed by or connected to Cisco, NetAcad, or any other extension.

**Does it copy another NetAcad solver?**
No. The codebase is an independent implementation under the MIT license. It shares no source with other extensions, contains no bundled third-party code, and the network tap, AI pipeline and UI were written for this project.

## Independence and licensing

- **Original code.** Everything in this repository is written for Solve Anything and released under the [MIT license](./LICENSE). There is no vendored or minified third-party code, no bundler output and no remote code loading.
- **No affiliation.** Cisco, NetAcad and other product names are trademarks of their respective owners and are used only to describe compatibility. This project is not endorsed by or connected to them.
- **Comparisons are descriptive.** Any mention of another extension describes publicly documented behaviour and does not imply derivation or endorsement.

## Disclaimer

This project is provided for **educational and accessibility purposes**. Automating graded assessments may violate your institution's academic-integrity policy or Cisco's terms of service. You are responsible for how you use it. The authors accept no liability for account actions taken by a platform.

## License

[MIT](./LICENSE)
