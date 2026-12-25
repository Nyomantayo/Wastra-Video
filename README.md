<p align="center">
  <img src="docs/images/banner.webp" alt="Wastra Video, a 360 and flat video editor that runs on your own PC" width="100%">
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

Open `.insv` files straight from an Insta360 camera, then cut, add titles, music, and voice-over. Export a 360° video for YouTube, or reframe it into a flat video for YouTube, Reels, and TikTok. Everything is processed on your own PC, with no account and no uploads.

> **Language:** the interface and the [illustrated user guide](docs/Panduan-Wastra-Video.pdf) are currently in Indonesian.

<p align="center">
  <img src="docs/images/editor.webp" alt="The editor: media on the left, preview in the middle, settings on the right, and the timeline below" width="100%">
</p>

## What you can make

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

### Cut video by deleting words

Speech is transcribed word by word. Delete a word and the video is cut with it. Pauses and filler words such as "um" or the Indonesian "anu" can be removed in one go.

<p align="center">
  <img src="docs/images/edit-by-text.webp" alt="A transcript with pauses, a filler word, and a phrase marked for removal" width="100%">
</p>

### One look across every clip

Pick a ready-made look, or build your own with color wheels, curves, and LUT files.

<p align="center">
  <img src="docs/images/colors.webp" alt="Six looks: Original, Tropical, Cinematic, Old film, Teal and Orange, Dusk" width="100%">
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

The editor works without these. Install the ones you need from a terminal in the app folder. Each command only has to be run once:

| For | Command | Download |
|---|---|---|
| Automatic captions and cutting by text | `npm run setup-whisper` | 635 MB |
| AI voice-over from a script | `npm run setup-tts` | about 200 MB |
| Object tracking, face blurring, and auto edit | `npm run setup-vision` | about 200 MB |

The last two also need 64-bit [Python](https://www.python.org/downloads/) 3.10 or newer.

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

- **Without an NVIDIA card**, the processor encodes the final video, so exports take longer. AMD and Intel graphics have not been tested.
- **Without OpenCL**, videos cannot be exported. Updating the graphics driver usually fixes this.
- **Disk space fills up quickly.** One minute of 8K footage from an X5 is about 1.2 GB, and the 8K export is roughly the same size. The app always keeps 5 GB free. If your system drive is small, click the free-space figure at the top right of the home page to move everything to another drive.
- **With every optional feature installed**, the app itself takes about 1.5 GB.

### Supported files

| Type | Formats |
|---|---|
| 360° video | `.insv` |
| Video | `.mp4` `.mov` `.mkv` `.webm` `.avi` `.m4v` |
| Images | `.jpg` `.png` `.webp` `.bmp` |
| Audio | `.mp3` `.wav` `.m4a` `.aac` `.ogg` `.opus` `.flac` |

`.insv` support has been tested with the Insta360 X5 at 8K 30 fps. Other Insta360 cameras have not been tested.

## Features

| | |
|---|---|
| **360° camera** | Automatic horizon leveling and shake removal from the camera's own sensors (rotation, rolling shutter, walking sway), keyframes, ready-made moves, tiny planet |
| **Edit by text** | Cut pauses, filler words, or whole sentences by deleting their text |
| **Smart tools** | Object tracking, face blurring, color correction, and auto edit |
| **Text** | 52 font families, animated titles, text pinned to a spot in 360°, automatic captions in 5 styles, SRT files |
| **Audio** | Voice recording, AI voice-over, music that dips under speech, 22 sound effects, noise reduction, YouTube-standard loudness |
| **Color** | Ready-made looks, single-color adjustment, color wheels, curves, `.cube` LUTs, scopes |
| **Effects and transitions** | Six effects and 16 transitions, with no visible seam in 360° exports |
| **Motion** | Move, scale, and rotate text, images, and picture-in-picture clips |
| **Green screen** | Remove a green or blue background from overlaid clips |
| **Nadir patch** | Hide your hand, selfie stick, or tripod with your logo |
| **YouTube** | Thumbnail, title, description, chapters, and a checklist before exporting |
| **Storage** | Keep projects, media, and exports on any drive, and move them later from inside the app |
| **Quick convert** | `.insv` to 360° MP4, 360° ProRes, or flat MP4 for other apps |
| **AI agents** | Claude and other agents can edit the same project through [MCP](docs/AI-AGENT.md) |

## The name and the logo

<img src="assets/brand/logo.png" alt="Wastra Video logo: three overlapping strips of cloth forming a play button" width="150" align="right">

*Wastra* is an Indonesian word for traditional cloth, from the Sanskrit *vastra*. Cloth is made by crossing threads until they hold together as one piece. Editing does the same with footage.

- **Three strips of cloth** stand for picture, sound, and story. Each one lies over one neighbor and under the other, so they only hold together as a whole.
- **No beginning and no end.** You can follow the cloth around forever, the way you can keep turning in a 360° video.
- **The space in the middle** is a play button: what appears once everything is woven together.
- **Deep red to gold** recalls the red that Indonesian weavers traditionally made from morinda root, and the gold thread of *songket*.

## Privacy and security

- Footage, speech recognition, AI voices, and object tracking are processed on your PC. The internet is only used during installation.
- Original footage is never changed or deleted. Deleted projects move to the `trash` folder in your storage location, which is `workspace/` by default.
- If you ask an **AI agent** to edit, it looks at some frames of your video. Those frames are sent to the AI service you use.
- The editor can only be opened from the PC it runs on. It has no password, so do not expose it to a network or the internet.

## Terms of use

**Code.** Released under the [MIT License](LICENSE). You may use, change, and share it, including commercially, as long as you include the license text. The software is provided as is, without warranty. Keep a backup of important footage.

**The Indonesian AI voice is for non-commercial use only.** It is licensed under [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/). For ads or monetized videos, record your own voice.

**People in your videos.** Ask for permission before publishing footage that shows other people. Automatic face blurring can miss faces that are small, far away, or turned sideways, so always check the result.

**Music, fonts, and LUTs you add** keep their own licenses. The built-in fonts and sound effects can be used in any video, including monetized ones.

**Trademarks.** Insta360, YouTube, TikTok, Instagram, CapCut, DaVinci Resolve, and Claude belong to their respective owners. Wastra Video is an independent project. It is not made, sponsored, or endorsed by any of them.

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
