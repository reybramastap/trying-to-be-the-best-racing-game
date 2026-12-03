# Turbo Oval Racing

An original top-down racing game for the make.fun bounty
**“Make the best racing game”** (`best-racing-game-20261202-2000`).

## Play it

Open `game/index.html` in desktop Chrome (or run `node main.ts` first,
then open `out/index.html`). No server, no network, no install needed.

## Controls

- **↑ / W** — Accelerate
- **↓ / S** — Brake / Reverse
- **← → / A D** — Steer
- **Space** — Start / Restart
- **M** — Mute sound (or click the Sound button)

Mouse: click **START RACE** / **RACE AGAIN**.

## Rules

- 3 laps around the oval. The chequered **START / FINISH** line is at the
  top of the track.
- Checkpoints must be passed in order — cutting across the grass will not
  count a lap, and grass slows the car down a lot.
- HUD shows lap (1/3), total time, current lap time, best lap, and speed.
- Finish screen shows total time and best lap after lap 3.

## What is in the game

- Canvas 2D, single oval circuit: grey asphalt, white edges, sand border,
  yellow centre dashes, green grass, infield lake, trees, cones.
- Bright red car with yellow stripe, headlights and wheels — easy to spot
  in one screenshot.
- Optional WebAudio engine hum + countdown / checkpoint beeps (no audio files).
- Everything is local: no CDN, no web fonts, no external requests.

## Build / validate

```sh
node --version   # needs Node 22.18+
node --check game/game.js
node main.ts     # validates game/ and copies it to out/
```

## Files

- `game/index.html` — page + HUD + overlays
- `game/style.css` — styling
- `game/game.js` — all game logic (track, physics, laps, rendering, sound)
- `main.ts` — Node 22 validator / copier (`game/` → `out/`)
- `screenshots/` — how to capture the 3–4 required screenshots in Chrome
