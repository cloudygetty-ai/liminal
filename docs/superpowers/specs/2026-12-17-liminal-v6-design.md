# LIMINAL v6 — Design

## Intent & why

LIMINAL (`cloudygetty-ai/liminal`) is a single-file PWA hidden-door detector:
camera-based Sobel/Hough/GLCM pixel analysis, a magnetometer sweep, acoustic
FFT "hollow knock" detection, and an on-device TensorFlow.js MobileNet pass
with Grad-CAM visualization. v5.1 shipped the MobileNet/Grad-CAM work. This
pass (v6) fixes two real bugs found while reading the code, then builds out
detection signals, scoring, and UX on top of a now-correct baseline, in one
combined change (approach A from the prior discussion — a single v6 pass
rather than phased releases).

The existing "Claude Vision AI" panel (calls `api.anthropic.com` directly
from the browser, no key, no backend) is explicitly **out of scope** — the
user chose to leave it broken/deferred for now.

## Goals
- Fix the untrained custom TF.js model so it stops injecting noise into
  the blended probability score.
- Restore working PWA install/widget by supplying the 13 missing assets
  the manifest and adaptive card already reference.
- Add detection signal(s) that are actually deliverable inside browser/PWA
  constraints (no native LiDAR/barometer web APIs exist).
- Improve how signals combine into the final score, with some notion of
  confidence.
- Improve the results screen's legibility and shareability.

## Non-goals
- Fixing or wiring up the Claude Vision AI call (explicitly deferred).
- True 3D rendering (three.js etc.) — a 2D/SVG side-view diagram instead.
- LiDAR depth or barometric-pressure signals — no stable web API exposes
  either on iOS/Android browsers today; listed as a stretch/future item,
  not built now.
- A build pipeline / bundler. `vercel.json` has empty build/install
  commands and `outputDirectory: "."` — stays a static deploy.

## Anti-goals (would make this a failure even if "done")
- Shipping a "smarter scoring" change that still blends in an untrained
  or unvalidated signal — i.e. repeating the same mistake with a new
  model.
- A results screen redesign that regresses the existing scan-history /
  session-mode / widget-sync behavior.
- Missing assets replaced with placeholder/lorem-ipsum art that still
  doesn't match what the manifest promises (sizes, maskable purpose).

## Constraints
- Single static site, no build step; new code can be split into separate
  `<script src>` files (no bundler needed) but must keep working via
  plain static hosting.
- No backend/serverless function introduced in this pass (that's the
  AI-vision track, deferred).
- iOS Safari + Android Chrome PWA capability baseline — no experimental
  APIs that are Chrome-only-behind-a-flag.
- Must keep existing IndexedDB scan-history schema working (or migrate
  it cleanly) — `scanDB` already stores real user scan history.

## Approaches considered
- **A — One v6 pass covering all four areas together** (chosen). Single
  reviewable release; higher upfront design cost but the areas are
  genuinely intertwined (the scoring fix changes what the UX displays,
  new signals feed the same blend the scoring fix touches).
- **B — Phased delivery**, bug-fixes first, then scoring, then signals,
  then UX, each shipped independently. Safer increments, but the user
  picked A.
- **C — Pick one or two items, defer the rest.** Rejected — user wants
  all four areas addressed now.

## What's being built (the builder's scope)

### 1. Scoring fix (replaces the untrained/ungrounded ML contribution)
Corrected understanding (post builder-check): the `tf.sequential` dense
head (`mlEngine.customModel`, built in `_buildCustomHead()`) is
constructed but never called — dead code, to be deleted. The actual
25%-weighted number comes from a separate hand-tuned heuristic in
`mlEngine.infer()` that sums specific MobileNet embedding-dimension
ranges, with a comment admitting the ranges were "identified by running
MobileNet on the tutorial video frames" — ungrounded, not validated.

There are also, today, **two separate probability calculations**, not
one blend, which this fix must reconcile:
- `buildResults()` (pixel/Hough/GLCM only) produces `results.probability`
  — the number used everywhere: findings list, zone scoring, scan
  history (`scanDB.save`), session-mode summaries, and the share card.
- An ad-hoc ring-only blend in the capture handler
  (`pixPct*0.4 + mlPct*0.25 + pixPct*0.35` — note pixPct appears twice,
  effectively 75/25 pixel/ML) that only ever updates the results-screen
  ring widget and touches nothing else. A second overwrite re-blends
  with the (deferred/broken) AI score if it ever resolves.

**Decision: the fix feeds into `results.probability` itself**, so
history, zones, session summaries, and the share card all reflect it —
not just the ring. This is the larger-surface option; touches
`buildResults()` directly, not just the capture-handler ring update.

Replace the ungrounded heuristic with a **few-shot nearest-neighbor
signal**: embed the MobileNet feature vector for the captured frame,
compare (cosine distance) against a small bank of reference embeddings
built from the user's own confirmed scans (see §2). Until the bank has
enough entries, this signal contributes 0 weight (don't fake confidence
from nothing) and `results.probability` falls back to pixel + Hough/GLCM
only. Document the exact blend-weight schedule in code comments so it's
auditable, and delete the dead `customModel`/`_buildCustomHead` code.

### 2. Confirm-scan UI & schema (new scope, surfaced by builder-check)
No confirm/label UI exists today. `scanDB` (IndexedDB, schema v2,
already holding real user history) stores only `probability`, a
findings count, a JPEG thumbnail, and two raw metrics — no embedding,
no label field.

**Decision: confirmation happens retroactively from scan history**
(not immediately after a scan) — add a "confirm: door found / normal
wall" action to each history entry. Since the embedding isn't captured
at scan time under this choice, it must be re-derived from the stored
JPEG thumbnail at confirm-time (re-run MobileNet inference on the
thumbnail) — builder's call whether to *also* opportunistically store
the embedding at scan time to avoid the re-derivation cost, as long as
re-derivation still works for scans already in history before this
ships. `scanDB` bumps to schema v3 (adds `label` and, if stored
up-front, `embedding` fields) with a proper `onupgradeneeded` migration
that preserves existing v2 rows (no label, confirmable retroactively
from their stored thumbnail).

### 2. Missing PWA assets
Generate the 13 missing files the manifest/adaptive-card/service-worker
reference: `icon-72/96/128/144/152/192/384/512.png` (incl. maskable
safe-zone padding for 192/512), `screenshot-home.png` and
`screenshot-results.png` (390×844, captured from the running app),
`widget-data.json` (sensible default/last-scan placeholder data),
`widget-screenshot.png` and `widget-bg.png` (1000×400). Icons derive from
`liminal-logo.svg`. Screenshots are real captures of the app's home and
results screens, not mockups.

### 3. New detection signal: raking-light sweep mode
**Correction (post builder-check):** multi-frame burst capture with
median stacking already exists and works today (`frameAccumulator`,
the `#frame-btns` UI, feeding `analyzePixels` and the confidence-margin
calc) — not net-new scope. The actual new signal this pass:

- **Raking-light sweep mode**: guided mode where the user sweeps a
  flashlight/torch across the surface while the camera holds a burst
  (reusing the existing `frameAccumulator`); the app diffs frames for
  shadow-edge consistency (a real seam casts a moving shadow that tracks
  the light angle; paint/texture noise doesn't). Builds on the
  how-to-use guide's existing step 3 instructions, which already
  describe raking light manually — this automates/scores it.
- LiDAR/barometric signals explicitly deferred (see Non-goals).

### 4. New directional signal (for the swing diagram, §5) + scoring/confidence presentation
- `symmetryBreak` currently discards the *sign* of the left/right edge-
  density difference (`Math.abs(lD - rD)`), keeping only magnitude.
  **Decision: add a signed variant** that preserves which side (left/
  right) has denser edges, to drive the swing diagram's hinge-side
  guess. This is genuinely new scope the original spec didn't account
  for — a real pixel-derived heuristic, not a guess dressed up as data.
- Blend weights become visible/auditable (which signals fired, which
  didn't, current weight of each, including the new signed-symmetry and
  raking-light signals) rather than a single opaque number — ties
  directly into fix #1 so the "0-weight until bank populated" behavior
  is visible to the user instead of silently swallowed.

### 5. UX / results polish
- 2D/SVG side-view door-swing diagram (not 3D) showing a predicted hinge
  side and swing arc, driven by the new signed-symmetry signal (§4) —
  **not** by `doorLocation`/`openingMechanism`, which turned out to only
  ever exist in the deferred/broken AI-vision response schema, with no
  structured equivalent in the pixel pipeline. When confidence in the
  signed signal is low, the diagram shows a generic/unlocated swing
  rather than overclaiming a side.
- **Correction:** the shareable scan-report flow (`shareCard`,
  `navigator.share` + canvas composite + download fallback) already
  exists and works today — not net-new scope. Only addition: the
  raking-light before/after frame compare view on the results screen.

## Left to the builder
- Exact cosine-distance threshold(s) and minimum bank size before the
  few-shot signal gets nonzero weight.
- Whether the MobileNet embedding is stored at scan time (avoids
  re-derivation cost at confirm time) or only computed when a history
  entry is confirmed — either way, confirming an existing pre-v6 (v2
  schema) history entry must still work by re-deriving from its stored
  thumbnail.
- Exact confidence threshold on the new signed-symmetry signal below
  which the swing diagram falls back to a generic/unlocated arc instead
  of claiming a hinge side.
- Raking-light burst frame count/interval and the diff heuristic for
  "shadow tracks the light angle" vs. noise.
- Visual design of the weight-breakdown UI, the swing-diagram SVG, and
  the raking-light before/after compare view (follow the existing
  gold/black Cinzel aesthetic already in the file).
- Whether `index.html`'s inline `<script>` blocks get split into
  separate files (`ml.js`, `detection.js`, `ui.js`) for this pass given
  its size growth, or stay inline — builder's call, must stay
  build-step-free either way.
