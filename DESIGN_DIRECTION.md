# ForensicIQ landing: design direction

Approved by default (owner unavailable; recommended options taken).

## 1. Domain metaphor
**Scattered evidence becomes one sealed, traceable chain.** A receipt, a bank
statement, a chat note and an IP address start as loose fragments on a desk. A
single thread of ink-blue links the ones that share an identifier (a *lead*, not a
verdict), and the set closes with a hash seal. Every hero beat and transition
serves this. Honesty rule: the thread connects, it never accuses; unknown times
stay visibly "unknown" in the artwork.

## 2. Three adjectives
Precise, calm, trustworthy.

## 3. Palette (materials: paper, ink, evidence tape, cotton thread)
| Token | Hex | Use |
| --- | --- | --- |
| `--paper` | `#F6F2EA` | page ground (tinted off-white) |
| `--paper-2` | `#EDE7DA` | raised surface, cards |
| `--ink` | `#1C2330` | text, not pure black |
| `--ink-soft` | `#4A5366` | secondary text |
| `--accent` | `#2A44D4` | the ONE accent: thread, CTAs, focus |
| `--ok` | `#1F7A4D` | success only |
| `--warn` | `#B7791F` | warning only |
Shadows are tinted `rgba(28,35,48,.12)`, never grey.

Contrast, computed (AA needs 4.5:1 text, 3:1 large/UI): ink on paper 14.11;
ink-soft on paper 6.91 (on paper-2 6.27); accent on paper 6.54; white on accent
7.30; ok on paper 4.76; warn on paper 3.26 (large text and icons only, never
body copy).

## 4. Type
Display **Fraunces** (variable, soft serif with character: reads like a ledger
and a case file). Text **DM Sans** (clean, slightly warm). Not Manrope/Inter.
Display is big and tight (-0.03em), 1.02 line height; text 1.55.

## 5. Hero archetype
**(c) real-time canvas object that morphs with scroll**, in 2D canvas (no
Three.js, so no extra weight): fragment cards drift, scroll pulls matching ones
together, the thread draws between shared identifiers, a seal stamps at the end.
Secondary moments: (1) word-by-word statement reveal; (2) pinned horizontal
track of capability cards. Restraint: nothing else.

## 6. Motion signature
Easing `expo.out` for entrances, `power3.inOut` for scrubbed moves. Durations
0.9 s in, 0.5 s out, 0.08 s stagger. Lenis `lerp` 0.09 driven by `gsap.ticker`;
ScrollTrigger `scrub` 0.7. **Signature interaction:** move the pointer over the
hero and the loose fragments lean toward it; scrolling pulls two of them into the
thread, and the seal stamps with a single soft press.

## 7. Reference notes
Techniques taken (not copied): Apple-style scroll-driven staging (progress maps
to one canvas state), editorial big-serif hero spacing (Godly/Awwwards sites),
Aceternity-style animated beam re-skinned as the ink thread, Magic UI
word-reveal. Live reference browsing was not possible unattended.

## 8. Media plan
See `docs/GENERATION_PROMPTS.md`. The page is complete without any media;
videos only enrich the closing section and the two auth pages, each with a CSS
fallback when a file is missing or reduced motion is on.
