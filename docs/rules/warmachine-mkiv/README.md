# Warmachine MkIV — battle trainer rules sources

The 2-player learning trainer (`src/battle/`) implements only the
fundamentals below. Spells, feats, power attacks, special abilities and AoE
blast damage are shown on unit cards for reference and are **not** automated.
Where this trainer simplifies (movement measured centre-to-centre; fixed 8"
deployment zones), the UI says so.

This trainer is a standalone app, separate from the HexMachine campaign
manager. The data/model generation scripts it was built from live in the
campaign repo (`Warmachine Tactics/tools/` there) — see the Models section.

## Sources

| Topic | Source |
|---|---|
| Turn structure (Maintenance → Control → Activation), focus replenish/power-up/allocation, movement options (Advance/Run/Charge/Aim), charge rules, attack/damage rolls, distances | WARMACHINE MkIV Core Rules summary reproduced at <https://threemountaingames.com/warmachine-rules> (wording follows the official MkIV rulebook, Privateer Press / Steamforged) |
| Boosted rolls roll one extra die and drop the lowest | Same rules summary (Additional Dice and Boosted Rolls); cross-checked against multiple MkIV references |
| Deployment zone 8" | Standard MkIV deployment (trainer setting `DEPLOY_IN = 8` in `src/battle/engine.ts`); official scenarios vary — change there if your scenario differs |
| Table 48" × 48" | MkIV core rules ("typically 4' × 4'") |
| Unit stats, weapons, abilities, base sizes (all 41 roster units) | Warmachine Academy MkIV model pages, <https://warmachineacademy.miraheze.org> — harvested 2026-12-20 by `Warmachine Tactics/tools/harvest_academy_stats.py` into `src/battle/roster.json` (each unit records its Academy page title) |
| Mk3 Battlegroup Box contents | Retail box listings: Cygnar (Maddox/Firefly/Lancer/Ironclad), Khador (Kozlov/Juggernaut/Decimator), Cryx (Agathia/Deathripper/Slayer/Reaper), Protectorate (Malekus/Repenter/Revenger/Castigator), Retribution (Helynna/Chimera/Griffon/Manticore) — Firestorm Games / Abyss Game Store / Privateer Press box sheets |
| Legacy battlegroup presets | Built from the same published MkIV cards (Warmachine Academy Legacy faction pages) |

## Known substitutions (no published MkIV card found on Academy)

These are labeled in the app roster (`proxyNote`) — nothing here is invented stats:

- **Haley** and **Coleman Stryker (caster)** have no Academy pages → Cygnar legacy caster is
  **Lieutenant Allister Caine (Caine1)**; Maddox's proxy model is the Haley model.
- **Lord Kozlov** (Khador Mk3 box caster) has no Academy page → both Khador presets field
  **Kommandant Sorscha Kratikoff** (published card); the box contents are documented on the army card.
- **Castigator** has no Academy page and no model in the rip → box heavy slot uses the published
  **Avatar of Menoth** card with an Extreme Crusader proxy model, labeled in-app.

## Models

3D models and textures were ripped from *Warmachine Tactics* (see the campaign
repo's `Warmachine Tactics/README.md`) and prepared by that repo's
`Warmachine Tactics/tools/prep_battle_models.py` into `public/battle/models/` here
(GLBs copied as exported; textures resized to ≤1024px WebP). The GLBs carry empty
`pbrMetallicRoughness` (glTF default metalness = 1), so the tableview clamps
metalness/roughness and adds an environment map — without that they render black.
Units with no model in the rip (Maddox, Firefly, Agathia, Malekus, Castigator,
Helynna, Griffon, Caine) use renamed proxy models, labeled on their cards.
Chimera and Manticore have no textures in the rip and render with flat GLB materials.

Animation clips are **procedural** (idle bob/sway, attack lunge, tip-over on
destruction), not the game's skeletal animation. True clips were investigated
and blocked: cue4parse-mcp exports bind-pose-only PSAs for these UE4.6
AnimSequences; uModel exports real keys, but its ActorX PSA skeleton bind pose
disagrees with the CUE4Parse glTF skeleton by ~0.44 m median, so retargeting
scatters limbs. The known-working route is a Blender PSK/PSA pipeline
(uModel PSK mesh + PSA into Blender via io_scene_psk_psa, then export GLB with
actions) — exported PSAs and the manifest from the attempt are kept under
`Warmachine Tactics/tools/` (`prep_animations.py`, `logs/animation_manifest.json`).
