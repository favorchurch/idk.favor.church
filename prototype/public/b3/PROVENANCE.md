# B3 component: provenance

`pet.js` and `art.js` are Astra's B3 companion, copied **unmodified** from the `b3-pet` repository
at commit `ad0b298a412a330d52017b94daf1cdc049b00c07` (`site/pet.js`, `site/art.js`).

| File | SHA-256 |
| --- | --- |
| `pet.js` | `0d1605e525f4719e216645dac3ca3426aa957bc0bb3e71bfcd19750793c6e1a0` |
| `art.js` | `2a1eb3ab2eac66d4eb5e3ab9d3cb4d55afa96db7046bc8277b9144b5f60e4015` |

They are served as same-origin ES modules and are not bundled, so they stay byte-identical to the
source. Do not edit them here. To change B3, change `b3-pet` and copy the new commit in.

The source of this copy was the git bundle Astra handed over. The same commit is now at
the B3 source repository (private, published 2026-12-09). Replace this copy with a pinned dependency on
that repository when the production frontend is built.
