# RTL browser walkthrough evidence (PR #786)

Real Chromium (sandboxed image build via Playwright) against the local app
(Vite + isolated creation API fixture), seeded through the app's own
API/CLI with a 600s timeline (20 clips × 30s). Script: `rtl-walkthrough.mjs`.
Note: sandboxed Chromium has no localhost route, so its requests were
fulfilled from the Node driver process against the same local servers via
Playwright request interception; rendering/interaction are real browser.

Verified (see `results.json`, screenshots 01–08, `rtl-walkthrough.mp4` 60s):
- Language switched en-US → ar-EG through Settings UI; shell `lang=ar-EG dir=rtl`.
- Timeline viewport `dir=ltr` (computed ltr), scrollWidth 24271, clientWidth 1368.
- Scrolled to later half: scrollLeft 14887, ruler labels 06:08–06:20.
- Ctrl-wheel pointer zoom 40→~230 px/s: time under cursor 386.760s → 386.753s (Δ0.007s).
- Zoomed back out to scrollLeft 14887 / ruler 06:08 (exact return).
- Dragged "segment 13" left past "segment 12" midpoint; clip order changed
  …11,13,12,14… (landing verified in DOM order and screenshot 08).
- No page errors.
