# Game design

- **Title:** Lantern Keep
- **One-line pitch:** Night falls on your keep, and your towers can only shoot what your lanterns light.
- **Core mechanic (the one verb):** place. Place lanterns to light the road, and towers to shoot inside that light. A tower ignores any monster standing in the dark.
- **Loop:** 10 nights on one winding road. Between nights (dusk) you build with gold. Each night a wave walks the road to the keep. Kills pay gold, each dawn pays a bonus. Night 10 brings the Bone King. About 2 to 3 minutes.
- **Win / lose / score:** the keep has 20 hearts; a monster that reaches the gate takes 1 (the boss takes 5). Survive night 10 to win. Score = monsters slain + 25 per night survived + 10 per heart left on a win. Best score is saved.
- **Controls:** pick a build card (or keys 1-3), click a free tile on the map. Click a built piece to upgrade or sell it. BEGIN NIGHT button (Space). x1/x2 speed (F). Esc cancels.
- **Screen:** top bar (night x/10, gold, hearts, best). The 320x180 map with the road, the keep on the right and a darkness layer cut by lights. Under it: the build bar (Lantern, Archer, Mage cards and the BEGIN NIGHT button). Right panel: the selected piece (stats, upgrade, sell), the coming night's monsters, how to play. Modals: title, victory, defeat.
- **Pieces:**
  - Lantern: lights a circle (radius grows with level). Does not attack.
  - Archer: fast single arrows at the lit monster furthest along the road.
  - Mage: slow orbs that burst and hit every monster near the target.
  - Every piece and the keep's brazier give off a small glow of their own.
- **Monsters:** goblin (basic), wolf (fast), skeleton (tough), shade (runs twice as fast in the dark), Bone King (boss, night 10, drawn at 2x).
- **Art:** Pixel Art Atlas sprites (see `tools/import_art.py`): lantern, archer, mage, goblin, wolf, skeleton, shade, Bone King, coin, heart, moon, grass, trees. The road, keep walls and the night are painted in code. Sprites face what they shoot or where they walk.
- **Juice:** flickering pixel light pools, glowing eyes for monsters in the dark, arrows and orbs with trails, white hit flash, sparks, floating gold, screen shake when the keep is hit, night and dawn banners.
- **Out of scope:** more maps, more tower types, saving mid-run, sound (maybe later), lantern fuel.
- **Playtest bot:** greedy builder. Lanterns go where they light the most unlit road near the keep side; towers go where they cover the most lit road; it upgrades when it has spare gold, and starts each night once it has spent. Checks: rules (light gating, build costs, upgrades, sell, leaks cost hearts, boss), the bot wins most seeds, a bot that never builds lanterns does clearly worse (the mechanic matters), the idle player loses, a run lasts 1 to 4 minutes.
