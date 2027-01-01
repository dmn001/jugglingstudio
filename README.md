# Juggling Studio

[![CI](https://github.com/dmn001/jugglingstudio/actions/workflows/ci.yml/badge.svg)](https://github.com/dmn001/jugglingstudio/actions/workflows/ci.yml)
[![Coverage](https://codecov.io/gh/dmn001/jugglingstudio/graph/badge.svg)](https://codecov.io/gh/dmn001/jugglingstudio)
[![Website](https://img.shields.io/badge/website-jugglingstudio.com-0b6bcb)](https://jugglingstudio.com)
[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue)](LICENSE)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)
![Three.js](https://img.shields.io/badge/Three.js-000000?logo=threedotjs&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-646CFF?logo=vite&logoColor=white)

![Juggling Studio](public/og-banner.jpg)

**A 3D juggling simulator you can play with in your browser.**

Type a siteswap or a list of tricks and watch a 3D juggler do it. Slow it down, show the flight paths and siteswap numbers, or watch from the juggler's point of view. When you like what you see, save it as a video. It's a free, open-source hobby project, with no account needed.

**Website:** <https://jugglingstudio.com>

> **Best on a powerful PC with a large screen.** Juggling Studio is designed for desktop, not phones. A dedicated graphics card is recommended, especially for exporting video in 4K. See [Recommended setup](#recommended-setup).

---

## Example

<table>
<tr>
<td><img src=".github/demo.gif" width="330" height="540" alt="A 3D juggler going from a five-club cascade into backcrosses, a 360 turn and back to the cascade"></td>
<td>

Type this:

```text
5 clubs
5
5 backcrosses
3 up 360
5 normal throws
```

and it's juggled for you.

**[Play this routine](https://jugglingstudio.com/#r=5_clubs~5~5_backcrosses~3_up_360~5_normal_throws)**, then change it, film it from another angle, or export it as a video.

</td>
</tr>
</table>

![The app, with the routine script on the left and the juggler on the right](.github/screenshot.jpg)

---

## Features

### Create a routine

- **Type a siteswap:** asynchronous (`3`, `441`, `531`, `744`, `678912345`) or synchronous (`(6x,4)*`). The −2 and +2 buttons step it to the same pattern with two fewer or two more props.
- **Customise each throw:** give any throw its own style, spins and inside or outside path, e.g. `645 (6 inside single, 5 backcross)`. Click a throw under the siteswap, or right-click a prop.
- **Save your favourites:** the ☆ button keeps a pattern with its prop, style and throw settings, in your browser.
- **Describe it in plain English:** the built-in AI turns your description into a routine script. You can also copy the prompt into ChatGPT, Claude or Gemini and paste the script back in.
- **Write a routine script:** link patterns, throw styles and turns into one flowing performance, with automatic transitions, autocomplete and inline error highlighting.
- **Share it with a link:** the whole routine is in the link, so anyone who opens it can watch and edit it.
- **Start from a preset:** built-in patterns and routines are ready to play.
- **Browse the pattern catalogue:** 980 ready-made patterns, nearly all from Juggling Lab, including passing and multi-juggler patterns.

### Realistic juggling

- **Real physics and inverse kinematics:** props follow ballistic flight, and the arms move to meet them.
- **Adjustable skill:** five levels, from a beginner who soon drops, through an average juggler who reaches for a stray throw and recovers, to perfect. The variation is repeatable, so restarting or exporting shows the same run again.
- **Balls, clubs and rings:** modelled on real juggling props, with custom colours.
- **Throw styles:** backcrosses, overheads, Mills Mess, body throws (Alberts and Treblas), flats, showers and half-showers.
- **Turns:** 180°, 360°, 720° and two-stage 720°.

### Film and export

- **Venues:** gym, squash court, conference ballroom with live stage screens, beach, rooftop, lawn, park with a lake, and studio.
- **Cameras:** front, side, orbit, POV, drone, scripted cuts or automatic camera editing.
- **Sound:** spatial throw and catch audio, venue ambience, and optional music synced to the routine.
- **MP4 export:** up to 4K at 60 fps, landscape or vertical, with optional split-screen, trick lists, throw labels and flight paths.
- **Offline Android app:** can also be built as an APK (Android 10+), though a PC is recommended.

---

## Recommended setup

| | Recommended |
|---|---|
| **Screen** | A large desktop or laptop screen. It opens on phones and tablets, but the controls and performance are designed for a PC. |
| **Computer** | A powerful PC with a dedicated graphics card. It is developed on an RTX 4080, where it has been tested at up to 4K and 144 fps. |
| **Browser** | An up-to-date Chrome or Edge. Playback needs WebGL2, and export needs WebCodecs, which Firefox and Safari support less consistently. |

**Exporting video** is the most demanding part, and **4K** most of all. On a less powerful computer:

- Choose **1080p** as the export size. The standard export starts at 4K.
- Turn off **Full-resolution shadows**, and choose a smaller audience in the conference room.
- Lock the frame rate to 60 fps for smoother playback.

---

## Run locally

Requires **Node.js 22.12+**:

```bash
npm install
npm run dev
```

Open `http://localhost:5173/`.

```bash
npm test               # Run tests
npm run test:changed   # Only the tests that your changes can affect
npm run test:coverage  # Scoped coverage report
npm run build          # Production build
```

To build the offline Android APK, see [scripts/build_apk.py](scripts/build_apk.py).

---

## Documentation

- [routine_help.txt](routine_help.txt) — Routine script syntax, turns, cameras, and examples.

---

## Credits & disclaimer

Bug reports are welcome, but I may not reply or fix everything.

Performances are procedurally simulated rather than motion-captured, so unusual pattern combinations may occasionally show visual quirks.

- Built with [Three.js](https://github.com/mrdoob/three.js) (MIT) and [Mediabunny](https://github.com/Vanilagy/mediabunny) (MPL-2.0).
- Bundled pattern catalogue derived from [Juggling Lab](https://github.com/jkboyce/jugglinglab) (GPL-2.0).
- The code was written with the help of AI coding agents: Claude (Anthropic), Gemini (Google DeepMind), DeepSeek and Codex (OpenAI). The juggling itself isn't AI-generated: every throw is worked out with physics and drawn in 3D. The only AI in the app is the optional plain-English description, which generates a routine script for you.
- Full notices in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Contributions welcome — see [CONTRIBUTING.md](CONTRIBUTING.md), [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md), and [SECURITY.md](SECURITY.md).

---

## License

Copyright (C) 2026 **Dave Man**.

Licensed under **AGPL-3.0-or-later** ([LICENSE](LICENSE)). Bundled Juggling Lab pattern data and its build-time adapter remain under **GPL-2.0** ([THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)).
