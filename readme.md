# InlineReader

InlineReader is a small **RSVP-style** word rendering control (**core engine + reference demo**).

It presents text one token at a time at a fixed cadence. The goal is to isolate and experiment with **timing, buffering/backpressure, forward/rewind navigation, byte-accurate progress, and canvas rendering**. It is **not** a finished reader application.

The project is meant to be embedded, modified, or used as a reference.

## Scope

InlineReader focuses on **presentation mechanics** and **efficient local-file streaming**.

Intentionally out of scope:
- content extraction (web/article parsing), libraries, sync, accounts
- EPUB/PDF ingestion pipelines
- “page” layout, highlighting systems, themes, or UI frameworks (demo-only territory)
- “speed-reading tricks” that rely on flicker/animation illusions at high WPM

## Characteristics

- Word-by-word RSVP presentation
- Optional ORP alignment (**demo**)
- Canvas-based rendering (**demo**)
- Deterministic engine timing (**core**)
- Forward + reverse playback (demo wires rewind controls)
- Streaming local-file ingestion with bounded queues (no full-file reads)
- Byte-accurate progress (`playedBytes / totalBytes`)
- Minimal dependencies

## Repo layout

- `src/core/` — engine-only (timing, buffering semantics, token sources, emitted render facts)
- `src/demo/` — demo-only (canvas renderer, DOM controls, config loading, decorators)
- `demo/` — static demo page + CSS
- `samples/texts/` — optional sample texts + provenance notes (if present)
- `dist/` — generated build output

## Running the demo

### Requirements
- **Node.js 18+** (includes `npm`)
- A local static web server:
  - macOS/Linux: `python3`
  - Windows: `py`

### Install + build
From the repo root (the folder containing `package.json`):

```bash
npm ci        # or: npm install
npm run clean
npm run build
```

### Serve
Serve the repo root over HTTP (needed for ES modules):

macOS/Linux:
```bash
python3 -m http.server 8000
```

Windows:
```bash
py -m http.server 8000
```

Open:
- http://localhost:8000/demo/index.html

> Don’t double-click `demo/index.html` from the filesystem. Browsers will block module imports without a server.

### Using the demo
- Click **Load File** and choose a `.txt` file (UTF-8 recommended).
- The demo shows:
  - a **read-only Progress** indicator (percent) driven by byte metadata
  - a separate **Seek** control (scrubbable) that jumps on token boundaries
- Optional sample texts (if included) live under `samples/texts/` (select via file picker).

## Demo config (optional)

The demo optionally loads `demo/core.config.json` (if present) to override defaults.

Recommended repo practice:
- commit: `demo/core.config.example.json`
- ignore: `demo/core.config.json` (local overrides)

### Keys

#### `speed.*`
- `speed.default` *(number)* — initial playback speed (WPM).
- `speed.minWpm` *(number)* — lower clamp for the speed slider.
- `speed.maxWpm` *(number)* — upper clamp for the speed slider.

#### `buffer.*`
- `buffer.secondsAhead` *(number)* — forward prebuffer target (seconds of tokens).
- `buffer.historySeconds` *(number)* — rewind history window (seconds).

#### `file.*`
- `file.chunkBytes` *(integer)* — streaming read chunk size in bytes.
- `file.maxQueueTokens` *(integer)* — upper bound for queued tokens (backpressure on producers).
- `file.resumeQueueTokens` *(integer)* — queue depth to resume production after backpressure.

#### `decorators.duplicateRuns.*` (optional)
A transient overlay to mitigate RSVP repetition blindness for **consecutive duplicate runs**. It activates only during runs (and an optional 1-frame post-run carry), then disappears.

- `keyMode` *(string enum)* — how “same word” is detected:
  - `"raw"`: exact token match
  - `"edgePunct"`: strip leading/trailing punctuation
  - `"edgePunctLower"`: edgePunct + lowercase
- `superscriptMode` *(string enum)* — when to draw the `^n` overlay:
  - `"off"`: never
  - `"runs"`: only during duplicate runs (and the 1-frame post-run carry)
  - `"alwaysAboveWpm"`: only during duplicate runs **and only** when WPM ≥ `superscriptMinWpm`
- `superscriptMinWpm` *(number, >= 0)* — threshold used only when `superscriptMode="alwaysAboveWpm"`.
- `lookaheadTokens` *(integer, >= 0)* — how many upcoming tokens to scan to detect runs early (so `^1` can appear immediately).
- `showAfterWord` *(boolean)* — on the **last duplicate frame**, show the first non-duplicate token on the right.
- `rewindContext` *(boolean)* — while press-and-hold rewinding, show subdued left/right neighbor words for navigation (superscripts remain reserved for true duplicate runs).

### Example

```json
{
  "speed": { "default": 300, "minWpm": 30, "maxWpm": 520 },
  "buffer": { "secondsAhead": 60, "historySeconds": 60 },
  "file": { "chunkBytes": 4096, "maxQueueTokens": 80, "resumeQueueTokens": 10 },
  "decorators": {
    "duplicateRuns": {
      "keyMode": "edgePunct",
      "superscriptMode": "runs",
      "superscriptMinWpm": 380,
      "lookaheadTokens": 32,
      "showAfterWord": true,
      "rewindContext": true
    }
  }
}
```

See `demo/core.config.example.json` for an example.

## Core facts and guarantees (compact)

Core is engine-only: it emits minimal render facts/state and performs no UI work.

- **Determinism:** With the same token stream, config, and control inputs (`play/pause/rewind/setSpeed/tick`), Core produces the same emitted states. Core does not read wall-clock time; time advances via `tick(dtMs)`.
- **Progress:** `playedBytes` is an absolute byte cursor that increases on forward consumption and decreases on rewind. `totalBytes` is the source size (when known). `progressRatio = playedBytes / totalBytes` in `[0, 1]` and can reach `1.0` at end-of-stream.
- **Buffering:** Streaming token sources are supported without loading full files into memory. Bounded queues apply backpressure using `maxQueueTokens` / `resumeQueueTokens`.
- **Rewind:** Rewind operates on played tokens and updates `playedBytes` accordingly. Trimming rewind history does not affect `playedBytes` or `progressRatio`.
- **Boundary:** Core emits facts; Demo (or other consumers) own rendering, interaction, and presentation choices.

## License

MIT. See `LICENSE`.

## Status

Foundational code. Interfaces and names may change. The goal is to remain small, fast, and easy to embed.
