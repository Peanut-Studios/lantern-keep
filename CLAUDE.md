# Game repo rules

This repo is one small game made from the studio web template (`MiBingy/web-game-template`). Read `GAME.md` first: it is the design and the scope.

## Scope (jam rules)
- One core mechanic, one screen. z lifted the size limit for this game (see `GAME.md`): a run is 15 waves (about 6 to 8 minutes; the player starts each wave).
- Cut features before cutting polish. If it is not in `GAME.md`, it is out of scope.

## Stack and layout
- Plain JavaScript ES modules, HTML and CSS. No bundler, no framework, no build step: `game/` is the web build.
- `game/index.html` the page, `game/css/style.css` the interface, `game/js/` code, `game/assets/` sprites and fonts, `tests/` the playtest, `tools/` scripts.
- Keep the rules pure and runnable in Node (`data.js`, `logic.js`: no DOM). Drawing lives in `scene3d.js`, the page in `index.html` and `main.js`. Split `main.js` (for example a `ui.js`) once it grows past ~300 lines.
- `window.__pw` exposes the game for the browser smoke test. Keep it working.

## Look (this game: a midnight monster casino in low-poly 3D, NOT pixel art)
- z asked for each game to have its own style. This repo is now "Dice Siege" (v4, 2026-12-18; the repo keeps the name lantern-keep; the itch page is mibingy.itch.io/dice-siege, set by the ITCH_GAME repo variable): a green felt dice table with gold trim in a dark purple room with neon accents, rendered with three.js (`game/vendor/three`). Dice are built in code (tier = material: ivory, jade, sapphire, ruby, amethyst, gold); monsters and props are Kenney's CC0 Graveyard Kit (`game/assets/models`). No pixel art. Monsters and shots must face where they go (model forward is -z; see `scene3d.js`).
- The interface is crisp HTML and CSS: deep purple and near-black with neon pink and teal glows, dark panels with gold borders, felt green modals, chip-shaped round buttons (dashed inner ring), Fredoka for headings and buttons, Nunito for text, toasts, tooltips, neon hand labels, modals, small animations. The quality bar is still the Relic Road artifact.
- Colors: the `:root` variables in `style.css`, plus the scene colors in `scene3d.js`.
- Every asset not made in this repo gets a line in `CREDITS.md` with its source and license. No asset without a known license.

## Done means
- `tools/verify.sh` passes: syntax check, the playtest (rules and bot runs), the web build (under 10 MB) and the browser smoke test, where the bot plays a whole run by clicking the real interface with no script errors.
- Look at the screenshots in `build/screens/` before calling a visual change done.
- The playtest bot (`game/js/bot.js`) still plays the real mechanic. When the mechanic changes, update the bot and keep (or add) checks. Never delete a check to get green.
- `itch/cover.png` (630x500) is up to date: run `node tools/cover.mjs` after art changes. itch.io has no cover API, so tell the person to upload it by hand.
- `itch/devlog/YYYY-MM-DD-short-name.md` tells players about an update. Add one in the same change whenever the game is public on itch.io and a player would notice what is new or fixed. Leave it out for internal, docs or store page work and before the game is public. The studio PC publishes it as an itch.io devlog by itself once that build is live, so never post by hand. The file starts with a `---` line, `title: ...`, `type: general` (`major` only for real new content, never for fixes) and another `---` line, then the text (same markup as the `page.json` description, plus `**bold**`). Keep it short and in plain words for players: what changed and what they had complained about. Only claim what this update contains and you have checked, and name known problems that are still open. One file per update; a posted file is never posted again.
- Work on a `claude/*` branch and push it. A green build of the branch ships it: `automerge.yml` merges its PR, or opens one itself (or merges the branch straight into main) when none is open, and `main` auto-ships to itch.io. Open a PR when your session can; it is fine if it cannot. Never ask the person to click or merge. To keep a branch from shipping, open it as a draft PR or label its PR `hold`.

## Git
- Small commits with plain messages. PR description: what changed, how it was verified (paste the playtest output).

## Starting a new game from this template
- This game replaced the template's sample game. `tools/check_sample.mjs` (the first step of `verify.sh`) fails the build if the sample's name or a `SAMPLE` marker comes back.
- Keep the frame: top bar, stage panel, modal, tooltip, toasts, `style.css` base styles, `window.__pw`, `serve.mjs`, `verify.sh`, `ship.sh`, the workflows.
- Pick sprites from `art_sources/atlas` (`tools/atlas_sheet.py` makes a contact sheet), list them in `tools/import_art.py`, and credit them.
- Pocket Warband (`MiBingy/pocket-warband`) is the full reference game: shop, synergies, battle scene with projectiles and bosses, modals.
