# Shared

The desktop and phone apps share their protocol and portrait artwork. [PROTOCOL.md](PROTOCOL.md) is the protocol between them; `protocol.js` (names, pairing codes, encodings) and `sync.js` (state as patches) are plain JavaScript with no dependencies, so `desktop/` imports them as they are and `mobile/` bundles them. `vectors.json` holds the handshake worked through with fixed keys, which both sides test their crypto against (`make-vectors.mjs` wrote it; `npm test` checks it still matches). `ask-steps.json` holds questions with steps written in a run, "(1) … (2) …", and what each app must show for them: the two apps each have their own copy of that code (`desktop/ui/common.js`, `mobile/src/ui/md.ts`), and both are tested against this file.

## Felt portraits

[`portraits/`](portraits/) contains six finished portraits and a pair of PNGs for each of eight customizable bodies. The mask takes the chosen color, and the second layer adds wool texture and shading. Both renderers position the eyes, mouth, cheeks, accessories and props in the same 100 × 100 coordinate system.

The apps select a portrait from the saved appearance, so a rename or a clone keeps the same face. Only the existing avatar settings travel between devices. When changing a preset, keep `desktop/ui/avatar.js` and `mobile/src/ui/avatar.ts` in sync.
