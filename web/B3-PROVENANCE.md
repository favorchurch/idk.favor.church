# B3 component: provenance

`public/b3/pet.js` and `public/b3/art.js` are Astra's B3 companion, the same two files the gold
prototype serves from `prototype/public/b3/`, copied **unmodified**. They are served as same-origin
ES modules (`index.html` loads `/b3/pet.js`) and are not bundled, so they stay byte-identical to
the source. The production build copies them as they are; `tests/bundle.test.ts` fails if the built
`pet.js` differs by one byte.

| | |
| --- | --- |
| Repository | `favorchurch/b3-pet` (private) |
| Commit | `ad0b298a412a330d52017b94daf1cdc049b00c07` (committed 2026-12-09T08:08:46Z) |
| Source paths | `site/pet.js`, `site/art.js` |

| File | SHA-256 |
| --- | --- |
| `pet.js` | `0d1605e525f4719e216645dac3ca3426aa957bc0bb3e71bfcd19750793c6e1a0` |
| `art.js` | `2a1eb3ab2eac66d4eb5e3ab9d3cb4d55afa96db7046bc8277b9144b5f60e4015` |

**Verified 2026-12-10** by fetching both files from GitHub at that commit
(`gh api repos/favorchurch/b3-pet/contents/site/<file>?ref=ad0b298…` with the raw media type),
hashing them, and comparing byte for byte with `prototype/public/b3/` and this copy: identical.

Do not edit them here. To change B3, change `b3-pet` and copy the new commit in, updating this file.
Nothing of Astra's playground (`site/index.html`, `studio.js`, `style.css`) is used.

## How the host uses it

The wrapper is `src/components/B3.tsx` and the corner is `src/components/Dock.tsx`, both moved from
the prototype unchanged except that development-only capture parameters are gone. What reaches the
element is Astra's contract and nothing else: `play`, `react`, `reset`, and `applyActivity` with
`{ version, sequence, kind, expiresAt }`. Work comes from `src/services/activity.ts`:

- `article:{slug}`: polled from `GET /v1/b3/activity` every 5 s while the tab is visible, paused
  while it is hidden, stopped on a 401. The client drops repeated or older sequences, expired
  events and unknown kinds, and never trusts an expiry beyond 30 s (Astra's own cap).
- `conversation:{id}`: the steps of your own turn, from the turn's stream (`step` events).

The element's width is only ever 96 px, or `compactWidth(devicePixelRatio)` (48 px at 2x, 64 px at
3x), set by `src/app/b3size.ts`, so every sprite pixel is a whole number of device pixels.

## Other vendored assets

`public/fonts/` holds Favorvetica Bold and Favor Sans, copied from `prototype/public/fonts/`, whose
source is `favorchurch/rock-dashboards` `design/assets/fonts/`. They are proprietary to Favor Church,
for use inside Favor's own private repositories and sign-in-protected deployments only. Do not
publish or redistribute them.
