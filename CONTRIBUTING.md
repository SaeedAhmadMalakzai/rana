# Contributing

Thank you for wanting to make this better. Corrections to the records matter as much as code.

## Ways to help

- **Report a wrong figure, place or record.** Open an issue with the page link, what is shown, what it should be, and the public source that says so. A correction without a source cannot be applied.
- **Suggest a public source.** It has to be published openly by its owner, with terms that allow reuse.
- **Review Dari and Pashto text.** Native speakers are very welcome.
- **Fix a bug or add a feature.** For anything larger than a small fix, open an issue first so the work is not wasted.

## Rules that are not open for change

- **Public records only.** The public site shows what a named public source published. Nothing invented reaches it. The demo data (`seed:demo`) is for tests and local work and refuses to run in production.
- **No personal data.** No names, phone numbers, photos or addresses of people who received aid, in data, tests, fixtures or screenshots. Sample people and organisations use invented names and `.example` addresses.
- **The gap is never padded.** Gap = Need − Delivered − Promised. Risk and displacement are context and are not added to it.
- **History is kept.** Audit and history rows are never edited or deleted by application code.

## Setting up

Follow "Run it on your computer" in the [README](README.md).

## Before you open a pull request

```bash
pnpm typecheck
pnpm test
```

- Add or update a test for any change in behaviour.
- Keep the change small and about one thing. No unrelated reformatting.
- A database change is a new numbered file in `apps/api/migrations/`. Files that have already been applied are never edited.
- An API change is written into `docs/API_CONTRACT.md` in the same pull request.
- The website keeps its current design. For anything visual, add screenshots at 1440 px and 390 px wide.
- Never commit a `.env` file, anything under `data/0*`, uploads, or a database dump.

## Commit messages

`type: what changed`, for example `fix: count a household once per item`. Types: feat, fix, refactor, docs, test, chore, perf, ci.

## Licence of contributions

By contributing you agree that your work is released under the [MIT licence](LICENSE) of this repository.
