# Golden baselines — why each value is what it is

Updating a baseline requires `npm run test:browser -- --update --update-reason="..."`;
the runner refuses without a reason and appends a line to `UPDATE_LOG.md`.
Ink numbers below were measured from the PNGs (ghost-inclusive ink mask;
old values from commit `e5c716e`, the pre-layout-system baselines).

- **mid-word-glow** — Correct now: bounds are the safe-area content box
  (900×1280 at y=220–1500) and the block is ink-centred. Moved: centreX
  err +2.0 → −0.5 px, centreY 938.0 → 807.5 (content ink centre by design).
- **fade-in** — Same verse/geometry as mid-word-glow at fade-in; correct
  for the same reason. Moved: centreX err +2.0 → −0.5 px, centreY 938.0 → 807.5.
- **gap-between-words** — Same geometry change inside a word gap; correct
  for the same reason. Moved: centreX err +1.5 → −0.5 px, centreY 938.5 → 808.5.
- **word-rule-override** — The old baseline encoded a bug: the resolved-style
  path never set `textAlign='right'`, shifting the red verse +124.5 px and
  clipping it at the right edge (xmax 1025). New value is correct: red/gold
  block centreX err +124.5 → −1.0 px, xmax 1025 → 887. The old baseline was
  worse; the fix landed, nothing was reverted to match it.
- **single-word-ayah** (new in the layout commit) — Guards the measured
  complaint frame (36:1): ink centreX err −1.0 px, ink width 604 px
  (55.9% of frame), centreY 807.5. No old baseline existed.
- **longest-verse-282** (new) — Guards "longest verse fits": ink width
  851 px ≤ 900 px content, centreX err −0.5 px, centreY 808.5, no clipping.
- **marker-at-line-end** (new) — Guards the ayah ornament riding the last
  word at a line end: ink centreX err −0.5 px, centreY 808.5.
