# Rana logo

Chosen on 3 Dec 2026. Rana (رڼا) is Pashto for "light". The site shows where disaster struck, who needs
help, and how much of that need any recorded aid has reached.

## What the logo means

- **Symbol.** Rays of light open out from the lower-left corner. Each ray is a bar of a different length,
  so the symbol is also a small chart.
- **The gap.** The lowest ray is lit only part of the way. The rest of it is an open orange outline: the
  part of the need that no recorded aid has reached. This matches the site's colours: cobalt `#2E5BFF` for
  what arrived, orange `#FF5A1F` for what is missing.
- **Wordmark.** "Rana" is set in Libre Franklin Bold and رڼا in Noto Kufi Arabic Bold. The ring under ڼ is
  in the same orange. Pashto has that letter and Dari does not.
- **Motion (web).** When a page opens, the rays rise from the corner 70 ms apart, 560 ms each. Then the
  orange outline draws in over 420 ms. It plays once and never when the visitor has turned motion off. The
  code is in `apps/web/src/components/Mark.tsx`, and the keyframes are under "Rana motion" in
  `apps/web/src/app/globals.css`.

## Colours

| Use | Light ground | Dark ground (`#11161C`) |
| --- | --- | --- |
| Rays | `#2E5BFF` | `#8FA5FF` |
| Gap outline, ring under ڼ | `#FF5A1F` | `#FF7A4D` |
| Wordmark | `#11161C` | `#FFFFFF` |

## Files

| File | What it is |
| --- | --- |
| `rana-symbol.svg`, `rana-symbol-dark.svg` | The symbol, for 20 px and up |
| `rana-symbol-small.svg` | Two rays and thicker lines, for under 20 px (tab icon) |
| `rana-wordmark.svg`, `rana-wordmark-dark.svg` | "Rana" and رڼا as outlines |
| `rana-lockup.svg`, `rana-lockup-dark.svg` | Symbol and wordmark together |
| `rana-lockup-1200.png`, `rana-lockup-dark-1200.png` | The same, 1200 px wide |
| `rana-app-icon.svg`, `rana-app-icon-1024.png` | App icon |

All of the text is drawn as outlines, so رڼا looks the same on every phone, with or without a Pashto font.

## Fonts

Libre Franklin and Noto Kufi Arabic are both under the SIL Open Font License 1.1, which allows use in a
logo. `lat-lf700.svg` and `ps-kufi.svg` hold the glyph outlines, made with HarfBuzz `hb-view` from those
two fonts.

## Rebuilding

The geometry is in `rana.py` (`FULL` and `SMALL`: ray angles, lengths and the gap). After changing it,
run this from this folder:

```sh
python3 build_brand.py . ../../../apps/web/src/components/brand/rana-paths.ts ../../../apps/web/public/icon.svg
```

This rewrites the SVGs here, the path data the web app draws from (`rana-paths.ts`, do not edit it by
hand), and the site's tab icon. The PNGs (lockups, the 1024 px app icon and `apps/web/public/apple-touch-icon.png`
at 180 px) were rendered from the SVGs in a browser. Render them again after a change.

## Not renamed yet

The API (emails, CSV file names, descriptions) still says ReliefLedger.
