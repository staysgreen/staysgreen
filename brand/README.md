# StaysGreen — Brand assets

Uptime monitoring and status pages. Source-available under the Elastic License
2.0; the official hosted edition is **StaysGreen Cloud** at
<https://staysgreen.com>.

This folder contains the public logo assets. The full brandbook (strategy,
pricing, launch plan, competitive audit and design guidelines) is maintained
in the private StaysGreen workspace and is not part of this repository.

## Files

```
brand/
  logo/
    wordmark.svg               "stays" ink + "green" green
    wordmark-inverse.svg       for dark surfaces
    logo-mark.svg              sg mark, light
    logo-mark-inverse.svg      sg mark, dark
    github/                    social preview + generator
    favicon/
      favicon.ico              16 / 32 / 48
      favicon-{16,24,32,48,64}.png
      apple-touch-icon.png     180
      icon-512.png
      generate.mjs             regenerates the set from logo-mark.svg
```

## Usage

| Context                                                        | Asset                                             |
| -------------------------------------------------------------- | ------------------------------------------------- |
| Favicon, app icon, avatar, header, docs, decks, website header | `logo-mark.svg` or `favicon/favicon.ico`          |
| README, signature, tight space                                 | `wordmark.svg` / `-inverse.svg`                   |
| Dark UI                                                        | the `-inverse` variants; green lifts to `#4ADE80` |

Clear space ≥ 0.5 × cap height. Minimum width 96px full, 64px compact, mark
only below 16px.

## Tokens

| Token        | Value                                          |
| ------------ | ---------------------------------------------- |
| Ink          | `#0B0F0E`                                      |
| Paper        | `#FAFAF7`                                      |
| Sand         | `#F4F4EF`                                      |
| Green        | `#16A34A`                                      |
| Green on ink | `#4ADE80`                                      |
| Amber        | `#F59E0B`                                      |
| Red          | `#EF4444`                                      |
| Type         | Inter — 600 for the wordmark, 400/500 for text |

## Trademark

The name and logo are trademarks of the licensor. See
[TRADEMARK.md](../TRADEMARK.md) before using them for a fork or a hosted
service.

## Rebuild

```bash
node brand/logo/favicon/generate.mjs
```

The generators need Playwright with Chromium. It is not a project dependency;
install it at the repo root (`pnpm add -D playwright`) or set
`PLAYWRIGHT_MODULE` to an existing installation before running them.
