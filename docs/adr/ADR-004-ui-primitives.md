# ADR-004, UI primitives: Radix plus class-variance-authority, painted by the existing tokens

- **Status:** Accepted. Phase A (this record, the CSS split) and Phase B (the first three control swaps) have landed on `refactor/ui-primitives`.
- **Date:** 2027-01-02
- **Supersedes nothing.** Discharges the repo rule in `docs/plan-mobile.md:432`.
- **Related:** `DESIGN.md` (status: final, the token source of truth), ADR-002 (platform-free core), ADR-003 (mobile shell).

## Context

### The rule this ADR answers

`docs/plan-mobile.md:432` says: "Do not add a UI or state library unless the audit
shows a real need; record it in an ADR first." This is that record, and it is
written before the dependency lands, not after.

### What the audit shows

The studio's controls are hand-rolled in `src/styles/primitives.css` and
`src/styles/studio.css` and rendered from `src/components/studioControls.tsx`,
`src/components/CropModal.tsx` and `src/render/Inspector.tsx`. They carry the
look; they do not carry the behaviour a keyboard or a screen reader needs. The
gaps are specific and repeat across controls:

| Control | What exists today | What is missing |
| --- | --- | --- |
| Segmented control (`.segmented`, `role="group"`) | `aria-pressed` on each button | One tab stop for the group and arrow-key movement between options. Every option is in the tab order, so a two-to-four option control costs four tab stops. |
| Inspector group tabs (`role="tablist"`, `role="tab"`, `aria-selected`) | Roles and `aria-selected` | Roving `tabindex`, `aria-controls`, arrow/Home/End handling, and a `role="tabpanel"` target. A `tablist` without those is announced as tabs but does not behave like them. |
| Crop modal (`role="dialog"`, `aria-modal="true"`, Escape) | Escape closes it | Focus is not moved into the dialog on open and not restored on close, and Tab can leave the dialog for the page behind it. |
| Select | Native `<select>` inside `.select-wrap` | Nothing: this one is correct, and the pass must keep it correct rather than replace it for looks. |
| Switch, range, colour wheel | Real inputs and a custom HSV wheel with its own key handling | The wheel's pattern is good and is the model for the rest; the switch and range still depend on each call site wiring labels and descriptions. |

That is the need: **accessibility and keyboard semantics, not appearance.** The
visual language is not the problem and is not what this decision changes.

### Why a library rather than fixing each control in place

The gaps are structural rather than per-control: focus trapping and restoration,
roving focus, typeahead, portal and layering, `aria-activedescendant`, collision
handling. Each one is a small amount of behaviour with a large amount of
edge-case surface, and hand-rolling them per control is how the current gaps
appeared. Radix ships those behaviours as unstyled primitives with the ARIA
wiring already tested; class-variance-authority composes variant class names
without shipping any CSS.

## Decision

### 1. Add Radix primitives and class-variance-authority

- `@radix-ui/react-*` primitives for the controls that have behaviour to own:
  `Switch`, `Select` (only if the native select is replaced at all, see below),
  `ToggleGroup` (segmented), `Slider` (range), `Tabs` (inspector groups),
  `Dialog` (crop modal).
- `class-variance-authority` for variant composition on the controls that keep
  custom markup (`Button`, `Badge`, `Notice`).
- Radix is unstyled. It brings behaviour and ARIA, not a look. Every pixel still
  comes from the sheet and from `DESIGN.md`.

### 2. `DESIGN.md` stays the token source of truth

`DESIGN.md` is final. This decision does not touch it and does not add a palette.

The shadcn-style variable names that Radix/cva-based components conventionally
read are added as **aliases derived from the existing tokens**, in the same
`src/styles/tokens.css` block as the tokens themselves:

```css
--background: var(--paper);
--foreground: var(--ink);
--border: var(--rule);
--ring: var(--accent);
--radius: var(--r-md);
```

Rules that hold after the aliases land:

- No new palette value enters the repo. An alias is a second name for a token
  that already exists and is already contrast-checked in `DESIGN.md`.
- `DESIGN.md:118` still holds: exactly one accent, green; gold survives only as
  the default caption glow inside the exported video, which is a style control,
  not chrome. `--ring` aliases that one accent; it does not introduce a second.
- `DESIGN.md:158` still holds: no glassmorphism, no gradient chrome. Radix brings
  no styles, so there is nothing to inherit.
- `DESIGN.md:162` still holds: no noise overlays, no animated grain, no
  decorative orbs or blobs.
- A component reads `var(--…)`; it never hardcodes a palette value. That rule is
  unchanged, and the aliases are themselves `var()` references.

### 3. The canvas is out of scope, and the motifs stay

The preview canvas, `renderFrame`, the exported video and everything drawn into
it are **not** part of this pass. It is a chrome pass.

The three motifs in `DESIGN.md:89-110` stay:

1. the ayah rosette,
2. the ruled frame,
3. the recitation ribbon.

A "modern" pass that drops them is not a modernisation of this product; it is a
generic three-panel editor with the product's marks sanded off. The motifs are
the swap test (`DESIGN.md`, Overview): remove the rosette, the mushaf face and
the ribbon and there is nothing left that says this is a Qur'an video tool. So
the pass may restyle the chrome around them, and may not remove them, hide them
below their stated sizes, or replace them with generic icons.

### 4. Migration order, and the guard that makes it safe

Each step lands on its own commit, and each step ends with the same guard.

**Step 0 (Phase A, this branch).** `src/index.css` split into modules with no
visual or behavioural change. Prerequisite, not part of the pass: a 2,674-line
sheet cannot be restyled in steps you can review. Evidence in "Phase A record"
below.

**Step 1.** Add the alias tokens and the dependency. Nothing consumes them yet.

**Step 2.** Swap leaf controls, one per commit, in this order: Button → Field and
Input → Switch → Segmented → Range → Dialog (crop modal) → Inspector tabs →
Select last, because the native select is the one control that is already
correct. A swap keeps the existing class names where the sheet can still paint
the primitive, and moves paint into a primitive-owned class where the DOM
changes.

**Step 3.** The keyboard and focus pass: focus trap and restoration on the crop
modal, roving focus and arrow keys in the segmented control and the inspector
tabs, and a browser test that walks those paths with the keyboard.

**Step 4.** Delete the hand-rolled control CSS that no longer has a consumer.

**The guard.** The 7 golden shots (`npm run test:browser`) must read
`changed=0 (0.000%), maxDiff=0` after **every** step. Those shots render through
`renderFrame` into the canvas: they are the video. If a step moves them, it
changed the video rather than the chrome around it, and the step is wrong.
Steps 2-4 additionally compare computed styles of the swapped controls against
the pre-swap build, so a control that renders identically in the golden shots
but loses a focus ring is still caught.

### 5. What this pass will not do

- No new accent, no second accent, no gold in the UI.
- No animation on Qur'anic text. `DESIGN.md:222` holds; the landing's verse-shine
  sweep stays deleted.
- No spinner where a product-shaped skeleton belongs (`DESIGN.md:223`). Loading
  states keep the caption-shaped skeleton.
- No change to `renderFrame`, to the exported video, or to any design token
  value. A token may gain an alias; it may not change its value.
- No Tailwind and no utility framework. cva composes class names; it does not
  replace the sheet, and the sheet stays the thing that paints the UI.

## Consequences

- New dependencies: the Radix packages that are actually used (tree-shaken to
  the primitives imported) plus `class-variance-authority` (about 1 KB). Step 1
  records the measured bundle delta in this ADR.
- The split of responsibility is: primitives own behaviour and ARIA, the sheet
  owns the look, `DESIGN.md` owns the values. Two files to look at for one
  control instead of one, in exchange for a smaller sheet and behaviour that is
  tested upstream.
- Radix renders portals for `Dialog` and `Select`. The sheet must target that
  DOM, and the golden shots do not cover a portal, so Step 2 adds a computed-style
  check for the modal and the select popup.
- Risk: a swap can change the DOM enough to lose a style the sheet applied by
  position rather than by class. That is what the per-step guard and the
  computed-style comparison exist for.

## Alternatives considered

- **Keep hand-rolling and fix accessibility in place.** Rejected: the gaps are
  the same five behaviours in every control, and fixing them per control is what
  produced the current state.
- **Headless UI.** Rejected: no slider or select of comparable completeness, and
  it would still leave the focus-management work to write.
- **Tailwind plus shadcn components copied in.** Rejected: it forks the palette
  into utility classes and makes `DESIGN.md` a document about a stylesheet that
  no longer exists. The token source of truth is the point.
- **MUI, Chakra or Ant.** Rejected: they bring their own look and their own
  palette, which is a second design system in the repo.

## Phase A record (this branch)

`src/index.css` is now five modules imported in one entry:

| File | Lines | Contents |
| --- | --- | --- |
| `src/styles/tokens.css` | 133 | font faces, `:root` tokens, dark theme |
| `src/styles/base.css` | 88 | reset and element defaults |
| `src/styles/primitives.css` | 15 | barrel; imports the nine primitive parts in order |
| `src/styles/primitives/*.css` | 33-125 | motifs, utilities, badge, button, field, range, switch, segmented, notice |
| `src/styles/landing.css` | 317 | landing page |
| `src/styles/studio.css` | 17 | barrel; imports the ten studio parts in order |
| `src/styles/studio/*.css` | 32-295 | shell, layout, stage, transport, modal, chrome, responsive, motion, inspector, annotation |

Every CSS file is now under the ~300-line guideline in `docs/plan-mobile.md:325`
(the largest are `studio/responsive.css` at 295 and `studio/inspector.css` at
294). The two barrels exist so the five modules named in the entry keep their
identity while their parts stay reviewable.

The entry imports `tokens`, `base`, `primitives`, `landing`, `studio` in that
order. It is not alphabetical on purpose: the single sheet had the landing block
before the responsive block, the inspector and the annotation editor, and the
landing rules must stay ahead of those media queries.

Evidence that the split changed nothing:

- The 7 golden shots: `changed=0 (0.000%)`, `maxDiff=0`, `meanDiff=0.0000` on
  all seven.
- Computed styles, which is the load-bearing evidence. The parity baseline was
  taken on this branch and then re-run against a clean worktree of `main`
  (`d1044d9`): 16 renders (8 viewports × 2 themes), 444 elements each, every
  longhand property, 7,104 element-style comparisons, 0 differing, digest
  `a29805fa5e89c764` on both trees. A pre-split run of the same fixture in the
  same session agreed (`1255064a8fe3c55b` before and after), which is the number
  the first report quoted.
- Source order: both trees parse to 358 rules with an identical multiset. The
  37-rule landing block moved from position 181 to 93 (0-based; the expanded
  tree this parses, not the build), the one deliberate relocation described
  above.
- Built bundle, stated precisely because an earlier version of this record
  overstated it:
  - **Phase A.1 against its parent is byte-identical, in both build modes**:
    `dist/assets/index-BMqXphM8.css` (37,142 bytes) and
    `dist-static/assets/index-BxR7woy9.css` (37,144 bytes). The static build is
    2 bytes larger because the font URL is rewritten to `/fonts/…` instead of
    `../fonts/…`.
  - **This branch against `main` is not byte-identical.** `main` emits
    `dist/assets/index-Ch7wX7q4.css`, the branch `dist/assets/index-BMqXphM8.css`;
    both are 37,142 bytes in the default build, and the hashes differ. Parsed
    into top-level blocks, both have 292 with an identical multiset, and the
    first divergence is block 96, where `main` has `.app` and the branch has
    `.landing`: the landing block (37 blocks, at 184 in `main`, 96 in the branch)
    moved ahead of the studio chrome. Of the 88
    blocks it crossed, only three share both a class token and a property with
    it, and all three are ancestor-disjoint (`.eyebrow .rosette` and
    `.fact .rosette` against `.stage-foot .rosette`; `.reel__ribbon
    span.is-active` against `.ribbon__seg.is-active`). The cascade is reordered
    and non-colliding, and the computed-style comparison above is what proves
    the result is identical.

The computed-style comparison is committed as a gate:
`npm run test:gate:css-parity` reads 444 elements at 8 viewports x 2 themes
(7,104 element-style comparisons, every longhand property) against
`tests/gate/css-parity-baseline.json`, runs in CI on the Playwright browser the
golden job already installs, and needs an explicit `--update-reason` to rewrite
its baseline. Proved able to go red by mutation: changing `--r-sm` from 6px to
7px in `tokens.css` fails all 16 renders.

Splitting `studio.css` and `primitives.css` into ordered parts moved nothing:
both trees expand to the same 358 rules in the same order, and the built bundle
is byte-identical to the previous commit in both modes (`index-BMqXphM8.css`,
37,142 bytes default; `index-BxR7woy9.css`, 37,144 bytes static).

### What the parity gate cannot see

- Interactive states. The fixture renders the default state only: an open crop
  modal (the markup in the fixture is a static copy, not the dialog the app
  mounts), open menus, hover, `:focus-visible`, `:active` and disabled states are
  not exercised.
- Pseudo-element content. Only computed styles are read, so `::before` and
  `::after` boxes are never laid out or measured.
- Print styles. No `@media print` pass.
- Media queries outside the eight sampled viewports: other widths between the
  breakpoints and other heights are not sampled, and `prefers-reduced-motion` is
  not exercised because the runner turns animation and transition off outright.
- Anything the app builds at runtime beyond the captured fixture, including the
  canvas.


## Phase B record (this branch)

Three controls moved onto Radix, behind the same class names, so the chrome does
not move:

| Control | Before | After |
| --- | --- | --- |
| Crop aspect segmented control (`CropModal.tsx`) | `role="group"`, `aria-pressed` per button, every option a tab stop, no arrow keys | `ToggleGroup` (`role="radiogroup"`), one tab stop, arrows move focus **and** check, `aria-checked` |
| Inspector group tabs (`Inspector.tsx`) | `role="tablist"`/`role="tab"`/`aria-selected`, no `aria-controls`, no panel role, no arrow/Home/End | `Tabs` with `aria-controls`, `role="tabpanel"` and `aria-labelledby`, roving focus, arrows, Home/End |
| Crop modal (`CropModal.tsx`) | `role="dialog"` + `aria-modal` + a window Escape listener; no focus in, no trap, no restore | `Dialog`: focus moves in on open, Tab is trapped, Escape closes, focus returns to the opener |

What the swap needed beyond the primitives:

- **Aliases** in `@layer aliases` in `tokens.css`: `--background`, `--foreground`,
  `--border`, `--ring`, `--radius`, all `var()` references to existing tokens.
  No new palette value.
- **`cn()`** (`src/lib/cn.ts`) and a **`cva` Button** (`src/components/ui/button.tsx`)
  used where the duplication was actually in the way: the modal's two footer
  buttons. It emits `btn btn--primary` / `btn btn--secondary`, so nothing moves.
- **`aria-checked` in the sheet.** Radix's single-select `ToggleGroup` renders
  `role="radio"` and `aria-checked`, not `aria-pressed`, so
  `.segmented button[aria-pressed='true']` also matches `[aria-checked='true']`.
  Without that the checked option would have painted as unchecked.
- **Home/End on the tablist.** Radix moves focus with the arrows but does not
  handle Home/End, so the tablist handles those two keys itself.
- **Explicit focus restore.** Radix's own restore did not fire when the dialog is
  unmounted by its parent rather than closed by Radix, so the modal captures
  `document.activeElement` during render and focuses it again on unmount.
- **Outside-click dismissal stays off.** Radix would make a backdrop click close
  the dialog; the modal never did that, so `onPointerDownOutside` prevents it.
- **Focus guards out of the flex flow.** Radix inserts two focus-guard spans
  inside the dialog content, which would have added two flex gaps to `.modal`;
  one rule in `modal.css` takes them out of flow.

Evidence, all in a real browser with the keyboard alone
(`npm run test:gate:a11y-keyboard`, 18 checks, fixture `tests/a11y.html` mounting
the real components and the real sheet):

```
Tab -> #open-crop   Tab -> tab "Text" (selected, tabindex=0, the only tab stop)
ArrowRight -> tab "Effects" (selected)
aria-controls=...-content-effects role=tabpanel aria-labelledby=...-trigger-effects
End -> tab "Animation"    Home -> tab "Text"
Tab -> tabpanel
Enter (on #open-crop) -> radio "9:16" (focus entered the dialog)
Tab x10 -> always inside the dialog (trapped)
ArrowRight -> radio "1:1" focused and checked
Tab -> Cancel (left the group in one press)
Escape -> dialog removed, focus back on #open-crop
```

The guard held: the 7 golden shots are still `changed=0 (0.000%)`, `maxDiff=0`,
and the computed-style parity digest is `428a383d43f63a10`, the same value the
baseline produces on `main` `f3a4433`. That baseline is now generated with custom
properties excluded from the hash: a custom property is an input, not a painted
value, so adding an alias must not read as a style change. Anything an alias
paints still shows up in the longhand that uses it.

Cost, measured with `npm run build` (default mode, `dist/`) on a clean worktree
of `main` `f3a4433` and on this branch at `45ab2ad`, sizes from `stat` and
`gzip -c | wc -c`:

| Build (`npm run build`) | main `f3a4433` | branch `45ab2ad` | delta |
| --- | --- | --- | --- |
| JavaScript | `index-D87YzKTR.js`, 471,768 B, gzip 140,119 B | `index-JigLtxSb.js`, 550,806 B, gzip 165,642 B | +79,038 B raw, +25,523 B gzip |
| CSS | `index-BMqXphM8.css`, 37,142 B, gzip 7,900 B | `index-8AKGndfD.css`, 37,421 B, gzip 7,965 B | +279 B raw, +65 B gzip |

The JavaScript delta is Radix's focus management, portals, dismissable layers
and roving focus, which is the behaviour this ADR set out to stop hand-rolling:
the branch bundle contains those primitives and `main`'s does not. If the number
needs to come down, the lever is importing the primitives individually rather
than through the package index, which is a follow-up with its own measurement.

One more gap to name: **the crop modal and the inspector tabs have no pixel
comparison.** The golden shots do not render them, and the parity fixture covers
their CSS but not the DOM the primitives render. Their behaviour is covered by
`tests/gate/a11y-keyboard.mjs`; their pixels are not covered anywhere, so a
padding or radius regression inside those two controls would pass every gate.
