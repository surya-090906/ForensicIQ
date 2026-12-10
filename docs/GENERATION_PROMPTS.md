# Media generation prompts

Palette repeated in every prompt: paper `#F6F2EA`, ink `#1C2330`, accent `#2A44D4`.
All clips: 16:9, 1920x1080, 24 fps, 8 s, no audio, slow steady camera, bright
premium daylight grade, **no text, letters, numbers, logos, watermarks or faces**.
The app overlays its own translatable text. Every file is optional: the app falls
back to a CSS gradient when one is missing.

| Use | Clips | Save as |
| --- | --- | --- |
| Landing closing section | 1 x 8 s seamless loop | `apps/web/public/media/landing-3.mp4` |
| Landing story (optional) | 2 x 8 s | `landing-1.mp4`, `landing-2.mp4` |
| Sign-in background | 1 x 8 s seamless loop | `signin-1.mp4` |
| Sign-up background | 1 x 8 s seamless loop | `signup-1.mp4` |

## landing-1 (problem)
Top-down view of a wooden desk in soft daylight, loose paper receipts, a bank
statement and small sticky notes scattered, a coil of ink-blue (#2A44D4) cotton
thread resting nearby. Camera glides slowly forward. Palette paper #F6F2EA, ink
#1C2330, accent #2A44D4. No text or numbers on any paper (blank lines only).

## landing-2 (transformation)
Same desk. A single ink-blue (#2A44D4) thread pulls taut between three blank
paper pieces, drawing straight lines like an evidence board. Slow push-in.
Same palette, same light. No text.

## landing-3 (resolved, seamless loop)
The papers now neatly aligned under a clear glass sheet, thread forming one calm
triangle, a small round blue wax seal beside them. Very slow drift, first frame
equals last frame. Same palette. No text.

## signin-1 (trustworthy and quiet)
Soft out-of-focus paper texture with a slow drifting line of blue (#2A44D4)
thread across the left third, the centre kept bright and quiet (#F6F2EA).
Seamless loop. No text.

## signup-1 (welcoming)
Warm daylight over a clean desk, a few blank folders being slowly arranged into a
neat row by unseen motion, the right half bright and quiet for a form. Palette as
above. Seamless loop. No text.

After files are added the app uses them as-is (mp4). Optional later: transcode
to `.webm` and add a `.jpg` poster per clip with ffmpeg.
