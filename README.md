# Warmachine Battle Trainer — Learn MkIV

A standalone 2-player web app for learning **Warmachine MkIV** (4th edition)
with **Mk3 Battlegroup Boxes** and **Legacy armies**, using 3D models ripped
from *Warmachine Tactics*. This app is separate from the HexMachine campaign
manager (<https://bearfighter.github.io/warmachine-campaign-map/>).

## Play

1. Player 1 creates a battle (pick armies), deploys, taps **Export code** and
   sends the code to Player 2.
2. Player 2 pastes it into **Import code**, deploys and plays their turn, then
   exports back. Repeat until a warcaster falls.

The trainer automates movement limits, focus allocation/power-up, activation
tracking and attack/damage rolls with published MkIV cards. Spells, feats,
power attacks, abilities and AoE blasts are card-reference only.
Rules sources: [`docs/rules/warmachine-mkiv/README.md`](docs/rules/warmachine-mkiv/README.md).

## Login

GitHub Pages is static hosting, so the username/password gate is browser-side
only (SHA-256 hashes in `src/loginConfig.ts`) — a keep-out sign, not real
server auth. Default credentials are documented in that file; change them
before sharing the link. Closing the tab logs you out.

## Develop

```powershell
npm install
npm run dev
npm run build   # outputs dist/, deployed to GitHub Pages by .github/workflows/pages.yml
```

Models/textures in `public/battle/models/` and stats in `src/battle/roster.json`
were generated from the campaign repo (`Warmachine Tactics/tools/` there):
`harvest_academy_stats.py` → `prep_battle_models.py` → `generate_battle_data.py`.
Missing heroes use labeled proxy models; missing textures render flat (see docs).
