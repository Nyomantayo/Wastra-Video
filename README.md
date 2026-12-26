<p align="center">
  <img src="docs/images/banner.webp" alt="Wastra Video, a video editor for flat and 360 footage that runs on your own PC" width="100%">
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Windows-10%20%7C%2011-1b2023?style=flat-square" alt="Windows 10 and 11">
  <img src="https://img.shields.io/badge/Node.js-22.18%2B-b93d26?style=flat-square" alt="Node.js 22.18 or newer">
  <img src="https://img.shields.io/badge/FFmpeg-8%2B%20full-b93d26?style=flat-square" alt="FFmpeg 8 or newer, full build">
  <img src="https://img.shields.io/badge/License-MIT-f2b632?style=flat-square" alt="MIT License">
  <a href="https://github.com/Nyomantayo/Wastra-Video/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/Nyomantayo/Wastra-Video/ci.yml?branch=main&style=flat-square&label=CI" alt="Status of the automated checks on main"></a>
</p>

<p align="center">
  <a href="#getting-started">Getting started</a> ·
  <a href="#features">Features</a> ·
  <a href="#system-requirements">Requirements</a> ·
  <a href="docs/AI-AGENT.md">AI agents</a> ·
  <a href="#terms-of-use">Terms</a>
</p>

A free video editor for YouTube, Reels, and TikTok that also understands 360° footage. Cut on a multi-track timeline, grade colors, add animated titles, captions, music, and voice-over, then export in the format you need. Open `.insv` files straight from an Insta360 camera and turn them into a 360° video or reframe them into a flat one.

Everything is processed on your own PC, with no account, no watermark, and no uploads.

> **Language:** the interface and the [illustrated user guide](docs/Panduan-Wastra-Video.pdf) are currently in Indonesian.

<p align="center">
  <img src="docs/images/editor.webp" alt="The editor: media on the left, preview in the middle, settings on the right, and the timeline below" width="100%">
</p>

## What you can make

### Titles that are ready to use

Pick from 74 animated titles, lower thirds, stickers, and end screens, or start from one of eight sample projects such as a village promotion, a travel vlog, or a recipe. Eight motifs come from Indonesian textiles, including *kawung*, *parang*, and *songket*. Every word, color, and font can be changed.

<p align="center">
  <img src="docs/images/titles.webp" alt="Six titles on forest footage: a bold opener, stacked color blocks, a sunset, a bar chart, a band with a cloud motif from Cirebon, and an invitation with a songket pattern" width="100%">
</p>

### Thumbnails without another app

The app suggests the sharpest moments of your video. Add a title, cut a person or object out so it stands in front of the text, and check how it looks on a phone before saving.

<p align="center">
  <img src="docs/images/thumbnail.webp" alt="The thumbnail window with a large title and a preview at phone size" width="100%">
</p>

### One look across every clip

Pick a ready-made look, or build your own with color wheels, curves, masks, and LUT files. Match one clip to another, or grade a group of clips at once.

<p align="center">
  <img src="docs/images/colors.webp" alt="Six looks: Original, Tropical, Cinematic, Old film, Teal and Orange, Dusk" width="100%">
</p>

### Cut video by deleting words

Speech is transcribed word by word. Delete a word and the video is cut with it. Pauses and filler words such as "um" or the Indonesian "anu" can be removed in one go.

<p align="center">
  <img src="docs/images/edit-by-text.webp" alt="A transcript with pauses, a filler word, and a phrase marked for removal" width="100%">
</p>

### A channel logo that stays put

In a 360° video, a logo can be pinned to one direction. When viewers look away, it stays behind, like a sign standing in the scene. On a walk that bends, the front can turn with the path, so viewers always start out facing the way ahead. **Coba 360** ("Try 360") plays the video while you drag to look around, just as viewers will.

<p align="center">
  <img src="docs/images/logo-stays-put.webp" alt="Animation: the view turns right while the logo stays in place and leaves the screen" width="100%">
</p>

### Flat video from a single 360° recording

Record once and choose the camera angle later. Set a direction at a few points in time, and the camera moves smoothly between them.

<p align="center">
  <img src="docs/images/reframe.webp" alt="One recording seen from above, then toward a car, then toward a gate" width="100%">
</p>

## Getting started

**1. Install Node.js and FFmpeg.** Open Terminal on Windows and run:

```
winget install OpenJS.NodeJS.LTS
winget install Gyan.FFmpeg
```

**2. Get Wastra Video.** Choose **Code > Download ZIP** on this page and extract it, or clone it:

```
git clone https://github.com/Nyomantayo/Wastra-Video.git
```

**3. Double-click `start.bat`.** The first run installs the remaining packages and needs an internet connection. The editor then opens in its own window.

Keep the black console window open while you edit. It runs the app.

### Optional features

The editor works without these. Open **Komputer & fitur** ("Computer and features") on the home page and press **Pasang** next to the ones you need. The same page checks your FFmpeg and graphics card. Everything is installed inside the app folder.

| For | Download | Command instead of the button |
|---|---|---|
| Automatic captions and cutting by text | 650 MB | `npm run setup-whisper` |
| AI voice-over in Indonesian and English, 10 voices | 430 MB | `npm run setup-voices` |
| Background removal without a green screen | 270 MB | `npm run setup-matte` |
| Caption translation between Indonesian and English | 1.4 GB | `npm run setup-translate` |
| Object tracking and face blurring | 190 MB | `npm run setup-vision` |
| Smoother slow motion | 12 MB | `npm run setup-slowmo` |
| Exporting without a usable graphics card | 120 MB | `npm run setup-opencl` |
| FFmpeg, if you skipped step 1 | 110 MB | `npm run setup-ffmpeg` |

## System requirements

| | Minimum | Recommended | Test machine |
|---|---|---|---|
| **Good for** | Full HD and 4K | 360° up to 8K | 360° up to 8K |
| **System** | Windows 10 64-bit | Windows 11 | Windows 11 Pro |
| **Processor** | 4 cores | 6 cores or more | Ryzen 5 7500F |
| **RAM** | 8 GB | 16 GB | 16 GB |
| **Graphics** | OpenCL support, 4 GB VRAM | NVIDIA GTX 10 series or newer, 6 GB VRAM | RTX 5060 Ti 16 GB |
| **Free space** | 15 GB | 100 GB on an SSD | SSD |

Only the **test machine** has actually been tested. The other two columns are estimates based on these measurements, taken while exporting a 9-second clip from an Insta360 X5:

| Export | Time | RAM | VRAM |
|---|---|---|---|
| 360° video, 8K | 25 s | 2.9 GB | 2.8 GB |
| 360° video, 4K | 11 s | 2.4 GB | 2.2 GB |
| Flat video, Full HD | 7 s | 2.2 GB | 2.2 GB |

RAM figures do not include Windows or the editor window.

- **Without an NVIDIA card**, the app tries the AMD or Intel encoder and falls back to the processor. AMD and Intel graphics have not been tested.
- **Without OpenCL**, update the graphics driver first. If that does not help, install the optional processor version. The result is the same, but exports take much longer.
- **Disk space fills up quickly.** One minute of 8K footage from an X5 is about 1.2 GB, and the 8K export is roughly the same size. The app always keeps 5 GB free. If your system drive is small, click the free-space figure at the top right of the home page to move everything to another drive.
- **With every optional feature installed**, the app itself takes about 5 GB.

### Supported files

| Type | Formats |
|---|---|
| 360° video | `.insv` |
| Video | `.mp4` `.mov` `.mkv` `.webm` `.avi` `.m4v` |
| Images | `.jpg` `.png` `.webp` `.bmp`, and animated `.gif` `.webp` `.apng` |
| Audio | `.mp3` `.wav` `.m4a` `.aac` `.ogg` `.opus` `.flac` |
| Color, captions, and routes | `.cube`, `.srt`, `.gpx`, `.kml` |
| Projects from other editors | `.fcpxml`, `.edl` |

`.insv` support has been tested with the Insta360 X5 at 8K 30 fps. Other Insta360 cameras have not been tested.

## Features

**Editing**

| | |
|---|---|
| **Timeline** | Seven tracks, multi-select, ripple edits, J and L cuts, markers, copy and paste of settings, and a choice between Premiere-style and simple shortcuts |
| **Edit by text** | Cut pauses, filler words, or whole sentences by deleting their text |
| **Titles and shapes** | 74 templates, 46 shapes, 52 font families, letter-by-letter animation, keyframes, blend modes, animated GIF and WebP pictures |
| **Captions** | Made automatically from speech, 11 styles with word highlighting, translation, SRT in and out |
| **Transitions** | 32 types, without a visible seam in 360° exports |
| **Speed** | Speed curves, reverse, freeze frames, and smooth slow motion |
| **Stabilizer** | Smooths or locks flat footage, corrects lens curvature and perspective |
| **Backgrounds** | Green screen, or remove the background without one; put text behind a person |

**Color and sound**

| | |
|---|---|
| **Color** | Ready-made looks, color wheels, curves, single-color adjustment, masks that follow a subject, clip matching, `.cube` LUTs, scopes, and 10-bit export |
| **Camera log** | S-Log3, C-Log3, V-Log, Apple Log, D-Log, and an approximation for Insta360 I-Log |
| **Audio** | Waveforms, volume points, equalizer, compressor, noise reduction, pitch, music that dips under speech, sync with an external recorder, and YouTube-standard loudness |
| **Voice** | Record in the app, or have a script read by an AI voice |

**360° footage**

| | |
|---|---|
| **Camera** | Automatic horizon leveling and shake removal from the camera's own sensors, keyframes, ready-made moves, tiny planet |
| **Pinned items** | Text and logos that stay at one spot in the scene, and a nadir patch to hide the tripod |
| **Virtual tours** | Link 360° photos with arrows and information points, then put the result on any website or open it without internet |
| **Google Street View** | 360° photos and videos with the position data that Google Maps needs |
| **Quick convert** | `.insv` to 360° MP4, 360° ProRes, or flat MP4 for other apps |

**From recording to upload**

| | |
|---|---|
| **Recorder** | Screen, window, webcam, and microphone, with a teleprompter and automatic zoom on clicks |
| **Travel tools** | Animated route maps, speed, and height from a GPX track, and QR codes for links, places, and Wi-Fi |
| **Export** | H.264, H.265, AV1, ProRes, GIF, WebP, audio, or stills; to a chosen file size; one file per chapter; and a queue that can be paused |
| **YouTube** | Thumbnail, title, description, chapters, and a checklist before exporting; turn a video into Shorts |
| **Safety net** | Automatic versions, undo, finding moved files, and packing a project with its footage into one file |
| **Storage** | Keep projects, media, and exports on any drive, and move them later from inside the app |
| **AI agents** | Claude and other agents can edit the same project through [MCP](docs/AI-AGENT.md). Claude Desktop connects by installing one file, [Wastra-Video.mcpb](Wastra-Video.mcpb) |

## The name and the logo

<img src="assets/brand/logo.png" alt="Wastra Video logo: three overlapping strips of cloth forming a play button" width="150" align="right">

*Wastra* is an Indonesian word for traditional cloth, from the Sanskrit *vastra*. Cloth is made by crossing threads until they hold together as one piece. Editing does the same with footage.

- **Three strips of cloth** stand for picture, sound, and story. Each one lies over one neighbor and under the other, so they only hold together as a whole.
- **No beginning and no end.** You can follow the cloth around forever, the way you can keep turning in a 360° video.
- **The space in the middle** is a play button: what appears once everything is woven together.
- **Deep red to gold** recalls the red that Indonesian weavers traditionally made from morinda root, and the gold thread of *songket*.

## Privacy and security

- Footage, speech recognition, translation, AI voices, background removal, and object tracking are processed on your PC. The internet is used to install features and, at most once a day, to ask GitHub whether there is a newer version. That request contains no information about you or your videos, and you can turn it off under **Komputer & fitur**.
- Original footage is never changed or deleted. Deleted projects move to the `trash` folder in your storage location, which is `workspace/` by default.
- If you ask an **AI agent** to edit, it looks at some frames of your video. Those frames are sent to the AI service you use.
- The editor can only be opened from the PC it runs on. It has no password, so do not expose it to a network or the internet.

## Terms of use

**Code.** Released under the [MIT License](LICENSE). You may use, change, and share it, including commercially, as long as you include the license text. The software is provided as is, without warranty. Keep a backup of important footage.

**AI voices.** The ten standard voices may be used in monetized videos, but you must tell viewers that the voice is made by AI, and the [license](https://huggingface.co/Supertone/supertonic-3/blob/main/LICENSE) rules out some uses, such as imitating a real person without permission. The optional Piper voice for Indonesian is for **non-commercial use only** ([CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/)).

**People in your videos.** Ask for permission before publishing footage that shows other people. Automatic face blurring can miss faces that are small, far away, or turned sideways, so always check the result.

**Music, fonts, and LUTs you add** keep their own licenses. The built-in fonts, titles, stickers, and sound effects can be used in any video, including monetized ones.

**Trademarks.** Insta360, YouTube, TikTok, Instagram, Google Maps, Premiere, CapCut, DaVinci Resolve, and Claude belong to their respective owners. Wastra Video is an independent project. It is not made, sponsored, or endorsed by any of them.

See [docs/THIRD-PARTY-LICENSES.md](docs/THIRD-PARTY-LICENSES.md) for every component and its license.

## Development

The server is written in TypeScript and run directly by Node, with no build step. The interface uses React and WebGL2. Rendering uses FFmpeg with custom OpenCL kernels.

```
shared/   project schema, camera math, and edit operations used by the server, UI, and MCP
server/   REST, MCP, import, and rendering (OpenCL kernels in server/kernel/)
web/      user interface
tests/    automated tests
docs/     user guide, API contract, and architecture (in Indonesian)
```

| Command | Purpose |
|---|---|
| `npm install`, then `npm run build` | Install packages and build the interface |
| `npm start` | Run the editor at `http://127.0.0.1:3600` |
| `npm run dev` and `npm run web` | Development mode for the server and the interface |
| `npm test` | Run all tests |
| `npm run typecheck` | Check types |

**Contributing.** Work on a branch and open a pull request. Every push runs the type check, the tests, and the build on [GitHub Actions](.github/workflows/ci.yml). Exporting video needs a graphics card, so please try that on your own PC. The rules that protect `main` are in [main.json](.github/rulesets/main.json), ready to import under Settings → Rules → Rulesets.

More details, in Indonesian: [architecture](docs/ARSITEKTUR.md), [API contract](docs/API.md), and [connecting an AI agent](docs/AI-AGENT.md).

Found a problem? Open an **issue** with the steps to reproduce it, your camera model, your graphics card, and the error message. Before sending a pull request, run `npm test` and `npm run typecheck`. Please do not attach footage of other people without their permission.
