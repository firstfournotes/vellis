# Vellis

English | [日本語](./README.ja.md)

Vellis is a desktop file viewer for Markdown, HTML, images, 3D models, video, audio, and PDF — and you can edit Markdown, code and plain text right where you read them.

AI tools now work with a wide range of files. Vellis brings those files into one place for you to browse and inspect, whether you're preparing inputs, reviewing outputs, or simply opening files yourself.

## Features

### What it opens

- **Markdown** — GitHub Flavored Markdown, so tables, task lists, footnotes, strikethrough and `> [!NOTE]`-style alert callouts all render as they do on GitHub. Code blocks are syntax-highlighted by Shiki. Alerts can be hidden or folded from View ▸ Alerts (`⌥⌘A` hides or shows them all) — the file itself is never changed.
- **Diagrams** — fenced blocks tagged `mermaid` render as diagrams. Mermaid is loaded on first use, so documents without diagrams never pay for it.
- **HTML** — `.html` / `.htm` open rendered rather than as source, inside a sandboxed iframe. Scripts never run, which makes self-contained AI-generated reports safe to read in place. Clicking a link to another local file opens it in Vellis, a web link opens in your browser, and nothing opens without a click.
- **Images** — the default is fit-to-window (never upscaled past actual size) with a toggle for actual size. SVG opens here too, with a further toggle between the rendered image and its XML source.
- **3D models** — STL (ASCII and binary), 3MF, OBJ and PLY open as an interactive scene you can rotate, pan and zoom. PLY files without faces — point clouds from 3D scanners — are drawn as points with their stored colors.
- **Video** — plays inline with Vellis's own control bar (frame number and frame stepping for `.mp4` / `.mov`), streamed a range at a time as you seek rather than read whole before it starts. See [Supported formats](#supported-formats) for containers and codecs.
- **Audio** — `.wav`, `.mp3` and `.m4a` play inline, with the waveform of the audio drawn above the transport: a stereo file is split into two lanes, left on top and right below, so you can see which channel a sound is in. Files of around two hours are handled.
- **Audio spectrum** — video and audio files also show the spectrum of the sound at the playback position, up to 16 kHz, on a logarithmic frequency axis. Hum, background noise and a muffled microphone are visible at a glance. View ▸ Show Audio Spectrum turns it on or off.
- **Code and plain text** — code files such as `.ts`, `.rs`, `.py`, `.json`, `.yaml` and `.sh` are syntax-colored the same way as code blocks in Markdown.
- **PDF** — opens in the WebView's built-in PDF viewer, so scrolling, zooming, text selection and copying work as they do in Safari. A file that turns out not to be a PDF shows a placeholder offering to open it in the default application instead.

### Supported formats

| Category | Extensions | How it opens |
|---|---|---|
| Markdown | `.md` `.markdown` `.mdx` | Rendered — GFM, Shiki, alerts, Mermaid |
| HTML | `.html` `.htm` | Rendered in a sandboxed iframe |
| Images | `.png` `.jpg` `.jpeg` `.gif` `.webp` `.avif` `.bmp` `.ico` | Image viewer, fit-to-window or actual size |
| SVG | `.svg` | Image viewer, with a toggle to the XML source |
| 3D models | `.stl` `.3mf` `.obj` `.ply` | Interactive scene, mouse or SpaceMouse |
| Video | `.mp4` `.mov` `.webm` | Inline playback with waveform and spectrum |
| Video (other containers) | `.mkv` `.avi` | Placeholder offering the default application |
| Audio | `.wav` `.mp3` `.m4a` | Inline playback with a stereo waveform and spectrum |
| PDF | `.pdf` | Built-in PDF viewer, inline |
| Code and plain text | any other extension | Syntax-colored where the language is known, editable in place |
| Other binaries | archives, `.flac`, `.ogg`, fonts, TIFF, HEIC, … | Listed in the tree, not opened |

Video and audio decoding is the system WebView's, so H.264, HEVC and ProRes play, AV1 needs an M3-generation Mac or newer, and WebM has to be VP8/Opus — VP9 does not decode. `.flac` and `.ogg` are deliberately left out rather than opened and silently failing, because WebKit's support for them varies by version. Video and audio on an ssh remote play in the same player: only the parts that are needed are read, and playback stops with `Buffering…` when the connection cannot keep up. The waveform and the audio spectrum are drawn there too, read after whatever playback needs: up to 50 MB (the audio of an `.mp4` or `.mov`, the whole file otherwise) on their own, and above that when you press `Load waveform (180 MB)`. On a remote, a WebM without a seek index is read whole before it starts, and `.mkv` and `.avi` show the placeholder without the opener. A file with an unlisted extension is read as text; the reader has the final say and refuses anything that is not UTF-8 or is larger than 50 MB.

### Editing

Nothing is written unless you save, and the parts of a file you did not touch are saved exactly as they were — same bytes, line endings and BOM.

- **Markdown in the rendered view** — a Markdown file can be edited as soon as it opens: type straight into headings, lists, quotes, tables and code blocks. There is no separate source pane.
- **Formatting** — the Format menu, keyboard shortcuts and the right-click menu: Bold (`⌘B`), Italic (`⌘I`), Strikethrough, Inline Code, Link (`⌘K`), headings (`⌥⌘1`–`⌥⌘6`), lists, quotes, code blocks, tables, images and footnotes. Markdown shortcuts work as you type (`## ` makes a heading, `- ` a list). View ▸ Show Formatting Toolbar adds a toolbar, and selecting text shows a small bar with the common styles.
- **Tables** — a handle at the start of each row and column inserts, duplicates, deletes and aligns; the `+` on the bottom and right edges adds a row or a column.
- **Raw Source** — View ▸ Raw Source (`⌥⌘U`) switches to the Markdown source and back, keeping the cursor, the selection and unsaved edits.
- **Code and plain text** — edited with syntax colors that follow your theme.
- **Input methods** — Japanese and other input methods work while you type; formatting waits until the text is committed.
- **Saving** — `⌘S`, or File ▸ Save As… (`⇧⌘S`) to save to a new file. There is no autosave. Before writing, Vellis checks that the file on disk has not changed, and the file is written by an atomic replace.
- **Changes from other apps** — if another app changes a file you are editing, changes that do not overlap your edits are merged in. Where they overlap, a bar lets you keep your edits, use the file on disk, show the differences, or **Merge…** — choose My Edits, On Disk or both for each overlap.
- **Unsaved changes** — closing a window, opening another file and Reload File ask first.
- **Limits** — Markdown files larger than 2 MiB, and files opened over SSH, open read-only. Vellis never deletes, renames or moves a file.

### Copying source Markdown

The **Copy Markdown** button in the toolbar puts the document's **original source** on the clipboard, not the rendered appearance — so pasting into an AI chat keeps the formatting intact.

`⌘C` on a selection copies what you see: the visible text of the selected range only, never widened to the whole paragraph.

### Devices and remotes

- **SpaceMouse** — a 3Dconnexion 6DoF device drives the 3D camera in place of the mouse. It works with or without the vendor driver installed (the official `3DconnexionClient` framework when 3DxWare is present, raw HID otherwise) and follows window focus. Nothing is bundled and no device is required.
- **SSH remotes** — a root can live on another machine: `vellis ssh://user@host/path`, including `~/.ssh/config` host aliases. Authentication falls back from `ssh-agent` to `IdentityFile` (unencrypted keys only), hosts are verified against `~/.ssh/known_hosts` (trust on first use), and remote files are polled every 2 seconds for changes.

### Finding your way around

- **Dashboard** — the start screen (`⇧⌘H`): bookmarks for the folders and files you use most, your recent folders, and the most recently changed files in them.
- **Tabs** — files under the same root open as native macOS window tabs (`⌘T`, or `⌘`-click in the tree).
- **Find** — `⌘F` in the open file, `⌥⌘F` to find and replace, and Find in Folder (`⇧⌘F`) across every text file under the root, with Match Case, Whole Word and regular-expression toggles. It works on SSH roots too.
- **Go to Path** — `⇧⌘G`, type a path and press Return. Hidden paths such as `.claude/settings.json` open too.
- **Recent Files** — a section under the Explorer (`⇧⌘R`) lists the files you opened under the current root.
- **Exclude lists** — Vellis ▸ Settings… (`⌘,`) opens `~/.config/vellis/settings.json`, where `files.exclude` and `search.exclude` take the same glob patterns as VS Code.

### Everything else

Live reload (the open file re-renders when it changes on disk and the tree follows), Reload File (`⌘R`) and Reload Folder, Light / Dark / System appearance and custom themes in `~/.config/vellis/themes/`, a full-width toggle for text, symbolic link markers in the tree, Finder's Open With, a resizable explorer pane, printing (`⌘P`), a Window menu of the open windows, a tree context menu (reveal in the Finder, open with, copy path, bookmarks), single-instance launch, and an update check that tells you about a new release without ever installing it.

## Installation

Prebuilt `.dmg` files for **macOS (Apple Silicon)** are published on the [GitHub Releases page](https://github.com/firstfournotes/vellis/releases). Release builds are signed and notarized with a Developer ID certificate.

1. Open the `.dmg` and drag `Vellis.app` into `/Applications`.
2. Launch it and choose **Vellis → Install 'vellis' Command in PATH** from the menu bar. A dialog reports the result.
3. Verify:

   ```bash
   vellis --version
   vellis .
   ```

Step 2 has a terminal equivalent, if you prefer:

```bash
/Applications/vellis.app/Contents/MacOS/vellis --install-cli
```

Either way a symlink to the app binary is created at `~/.local/bin/vellis`. If `~/.local/bin` is not on your `PATH`, add it:

```bash
echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.zshrc
```

To build for another platform, see [Building from source](#building-from-source). Only macOS on Apple Silicon is released and tested.

## Usage

### Launching

```bash
vellis                         # folder picker / recent-folder history
vellis .                       # open the current directory as root
vellis path/to/file.md         # open a file (its parent becomes the root)
vellis -r path/to/dir          # switch the running window's root
vellis -n file.md              # force a new window
vellis ssh://user@host/path    # open a remote root over SSH
```

Run `vellis --help` for the full flag list.

### Keyboard shortcuts

| Shortcut | Action |
|---|---|
| `⇧⌘H` | Dashboard |
| `⌘N` / `⌘T` | New window / new tab |
| `⌘O` | Open a file (the root switches to its parent folder) |
| `⇧⌘O` | Open a folder as the new root |
| `⇧⌘G` | Go to Path |
| `⇧⌘R` | Recent Files |
| `⌘F` / `⌥⌘F` | Find / find and replace in the open file |
| `⇧⌘F` | Find in Folder |
| `⌘S` / `⇧⌘S` | Save / Save As… |
| `⌘R` | Reload the open file from disk |
| `⌥⌘U` | Raw Source on or off |
| `⌘B` / `⌘I` / `⌘K` | Bold / italic / link |
| `⌥⌘1`–`⌥⌘6` / `⌥⌘0` | Heading level / body text |
| `⌥⌘A` | Hide or show all alerts |
| `⌘P` | Print |
| `⌘C` | Copy the selected text as you see it (Copy Markdown in the toolbar copies the whole source) |
| `⌘=` / `⌘-` / `⌘0` | Zoom in, out, back to actual size (the tree or the document, whichever is under the pointer) |

In a video or audio player: `Space` plays and pauses, `←` / `→` step 5 seconds (1 second with `Shift`), and Option+wheel over the waveform zooms its time axis.

### Using Vellis with Claude Code

A `/vellis` slash command can point the running Vellis window at your current directory. Create `~/.claude/commands/vellis.md`:

```markdown
---
description: Point Vellis at the current directory
allowed-tools: Bash(vellis:*)
---

Switch the running Vellis window's explorer root to the current directory.

!`vellis -r .`
```

Typing `/vellis` then runs `vellis -r .`, which retargets the running window — or starts Vellis if none is running.

The in-app UI, the CLI and the menu bar are all in English.

## Building from source

### Prerequisites

| Tool | Version | Used for |
|---|---|---|
| Rust | stable | compiling the Tauri backend |
| Node.js | v18+ | the SvelteKit frontend |
| pnpm | v9+ | package management |
| Platform SDK | — | Tauri's WebView/window layer |

Install Rust with [rustup](https://rustup.rs/), Node.js however you prefer ([fnm](https://github.com/Schniz/fnm), [nvm](https://github.com/nvm-sh/nvm) or a package manager), and pnpm via `corepack enable && corepack prepare pnpm@latest --activate`.

For the platform SDK: macOS needs the Xcode Command Line Tools (`xcode-select --install`); Linux needs WebKitGTK and friends; Windows needs WebView2 and the Microsoft C++ Build Tools. The [Tauri 2 prerequisites guide](https://v2.tauri.app/start/prerequisites/) covers all three in detail.

### Setup

```bash
git clone https://github.com/firstfournotes/vellis.git
cd vellis
pnpm install
```

The Rust crates are fetched on the first build, which takes a few minutes.

### Development

```bash
pnpm tauri dev     # Tauri dev mode with frontend hot reload
pnpm dev           # frontend only
```

In `pnpm tauri dev` the directory you launched from becomes the initial root.

### Building

```bash
pnpm tauri build --no-bundle   # binary only → src-tauri/target/release/vellis
pnpm tauri build               # full bundle (.app / .dmg)
```

A binary built from source supports the same `--install-cli`:

```bash
./src-tauri/target/release/vellis --install-cli
```

### Tests and checks

```bash
pnpm test                                        # frontend unit tests (vitest)
pnpm check                                       # svelte-check / TypeScript
cargo test --manifest-path src-tauri/Cargo.toml  # Rust tests
pnpm test:e2e                                    # end-to-end (tauri-webdriver; slow)
```

### Releasing

Releases are cut in the development repository: pushing a `v*` tag builds the `.dmg` in CI, signs and notarizes it with a Developer ID certificate, and publishes it to the [Releases page](https://github.com/firstfournotes/vellis/releases). Tagging is preceded by a manual pre-release checklist, because some regressions — CSP, Tauri capabilities, feature flags — only appear in a release build and never in the test suite.

## Architecture

- **Frontend** — SvelteKit (Svelte 5 runes) + TypeScript
- **Desktop shell** — Tauri 2 (Rust)
- **Markdown** — a unified pipeline (remark-parse → remark-gfm → alerts → source map → remark-rehype → rehype-raw → mermaid → Shiki → URI rewrite → rehype-sanitize → rehype-stringify) with custom plugins for source mapping and asset URI rewriting
- **Assets** — images, 3D models, video, audio and PDFs reach the WebView through a custom `vellis-asset://` protocol that answers HTTP range requests with `206` slices, so a large file streams instead of being read whole into memory
- **Waveforms** — an `.mp4` or `.mov` has its audio track extracted in Rust, a `.wav` is decimated to 8 kHz peaks by a streaming RIFF reader that never holds more than a few megabytes, and everything else is decoded in the WebView; the three routes converge on the same peak-and-envelope structures, so zooming, lane splitting and the seek geometry are one set of pure functions
- **3D** — three.js with STL, 3MF, OBJ and PLY loading, driving a camera state machine of plain functions that both mouse events and SpaceMouse axes map onto, so the viewer itself carries no per-input-source branching
- **Editing** — Markdown is edited in a ProseMirror view, and code and plain text in CodeMirror 6; saving rewrites only the changed ranges of the original source

## Contributing

Vellis is developed in a private repository. The public repository at [github.com/firstfournotes/vellis](https://github.com/firstfournotes/vellis) receives a source snapshot with every release, so its history is one commit per released version rather than the development history. The design documentation — architecture notes, the implementation guide, the feature-flag mechanism — is kept in that development repository and is not part of the snapshot.

Bug reports and feature requests are very welcome — please open an issue. **Pull requests are not accepted at the moment**: the public repository is a synchronisation target, so a change merged there would be overwritten by the next release. If you have a fix or a feature in mind, describe it in an issue (a patch or a diff in the issue body is perfectly fine) and it will be picked up upstream.

## License

Vellis is released under the MIT License — see [LICENSE](./LICENSE) for the full text.

Copyright (c) 2026 First Four Notes
