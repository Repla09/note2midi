# Contributing to Note2MIDI

Thanks for helping improve local, open music transcription.

## Development setup

1. Install Node.js 22.13 or newer and a recent Audiveris release.
2. Fork and clone the repository.
3. Run `npm install`.
4. Copy `.env.example` to `.env` and set `AUDIVERIS_COMMAND` if auto-detection does not find it.
5. Run `npm run dev`.

Before opening a pull request, run:

```bash
npm run check
```

If Audiveris is installed, also run:

```bash
AUDIVERIS_COMMAND=/path/to/audiveris npm run test:omr:live
```

## Pull requests

- Keep local OMR as the default path. New cloud integrations must remain optional and require explicit user action.
- Preserve MusicXML information unless there is a documented reason not to.
- Add focused tests for parser, validator, editor-model, MIDI, or AI-schema changes.
- Never commit API keys, `.env` files, credentials, private scores, or copyrighted fixtures without redistribution permission.
- Document new native/runtime requirements and dependency licenses.
- Keep AI corrections reviewable; do not introduce silent score mutation.

## Test fixtures

Prefer public-domain material or small scores authored specifically for the repository. Record the provenance in the test or pull-request description. The included live OMR fixture was generated from `tests/fixtures/two-page.musicxml`, which is original project test material.

## Reporting bugs

Include:

- operating system and architecture
- Node.js and Audiveris versions
- file type and page count
- whether the failure occurred during OMR, MusicXML parsing, validation, editing, playback, MIDI export, or optional AI review
- a sanitized error message

Do not include Gemini keys, tokens, private sheet music, or full paths that reveal sensitive information.

Contributions are accepted under the repository's AGPL-3.0-only license.
