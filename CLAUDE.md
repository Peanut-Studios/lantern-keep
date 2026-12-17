# Game repo rules

This repo is one small game made from the studio web template (`MiBingy/web-game-template`). Read `GAME.md` first: it is the design and the scope.

## Scope (jam rules)
- One core mechanic, one screen. z lifted the size limit for this game (see `GAME.md`): a run is 10 waves.
- Cut features before cutting polish. If it is not in `GAME.md`, it is out of scope.

## Stack and layout
- Plain JavaScript ES modules, HTML and CSS. No bundler, no framework, no build step: `game/` is the web build.
- `game/index.html` the page, `game/css/style.css` the interface, `game/js/` code, `game/assets/` sprites and fonts, `tests/` the playtest, `tools/` scripts.
- Keep the rules pure and runnable in Node (`data.js`, `logic.js`: no DOM). Drawing lives in `scene3d.js`, the page in `index.html` and `main.js`. Split `main.js` (for example a `ui.js`) once it grows past ~300 lines.
- `window.__pw` exposes the game for the browser smoke test. Keep it working.

## Look (this game: toy-like low-poly 3D, NOT pixel art)
- z asked for each game to have its own style. This repo is now "Stack Up" (v3, 2026-12-17; the repo and itch slug keep the name lantern-keep): a bright, toy-like low-poly 3D diorama rendered with three.js (`game/vendor/three`) from Kenney's CC0 Tower Defense Kit models (`game/assets/models`). No pixel art. Weapons and saucers must face their targets (model forward is -z; see `scene3d.js`).
- The interface is crisp HTML and CSS: chunky cream panels with thick ink outlines, sky and grass colors, Fredoka for headings and buttons, Nunito for text, toasts, tooltips, modals, small animations. The quality bar is still the Relic Road artifact.
- Colors: the `:root` variables in `style.css`, plus the scene colors in `scene3d.js`.
- Every asset not made in this repo gets a line in `CREDITS.md` with its source and license. No asset without a known license.

## Done means
- `tools/verify.sh` passes: syntax check, the playtest (rules and bot runs), the web build (under 10 MB) and the browser smoke test, where the bot plays a whole run by clicking the real interface with no script errors.
- Look at the screenshots in `build/screens/` before calling a visual change done.
- The playtest bot (`game/js/bot.js`) still plays the real mechanic. When the mechanic changes, update the bot and keep (or add) checks. Never delete a check to get green.
- `itch/cover.png` (630x500) is up to date: run `node tools/cover.mjs` after art changes. itch.io has no cover API, so tell the person to upload it by hand.
- Work on a `claude/*` branch and push it. A green build of the branch ships it: `automerge.yml` merges its PR, or opens one itself (or merges the branch straight into main) when none is open, and `main` auto-ships to itch.io. Open a PR when your session can; it is fine if it cannot. Never ask the person to click or merge. To keep a branch from shipping, open it as a draft PR or label its PR `hold`.

## Git
- Small commits with plain messages. PR description: what changed, how it was verified (paste the playtest output).

## Starting a new game from this template
- The template ships a tiny sample game, "Slime Smack". Everything marked `SAMPLE` is meant to be replaced: `data.js`, `logic.js`, `bot.js`, the play parts of `scene.js`, `index.html` and `main.js`, the checks in `tests/`, and `tools/cover.html`.
- Keep the frame: top bar, stage panel, modal, tooltip, toasts, `style.css` base styles, `window.__pw`, `serve.mjs`, `verify.sh`, `ship.sh`, the workflows.
- Pick sprites from `art_sources/atlas` (`tools/atlas_sheet.py` makes a contact sheet), list them in `tools/import_art.py`, and credit them.
- Pocket Warband (`MiBingy/pocket-warband`) is the full reference game: shop, synergies, battle scene with projectiles and bosses, modals.
