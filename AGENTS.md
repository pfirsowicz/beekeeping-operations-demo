# Maintaining HiveLedger

For any authorised maintainer, human or AI. Ordinary maintenance (understand, change, test, open a pull request) needs only this repository, not chat history or another tool's help.

This guide does not change who owns the project. The owner's external engineering standards and release approval requirements still apply and take precedence over it.

## Where truth lives
- Behaviour: the code and `test/`; summary in [README](README.md).
- Release, deployment state and outstanding findings: [RELEASE_STATUS.md](RELEASE_STATUS.md).

## Layout
- `docs/` is the GitHub Pages web root: everything in it, Markdown included, is published.
- `docs/domain.js` and `docs/seed.js` are shared by the browser and the SQLite API.
- `src/server.js` serves an explicit file list. Add a new browser file to `STATIC_FILES`, and new JavaScript to `npm run check`.

## Verify a change
Node.js 22.13+. Run `npm ci`, `npm run check`, `npm test`, `npm run audit:public`, `npm run test:browser`.
Browser checks expect Chrome at `/usr/bin/google-chrome` (Windows: the default install path), otherwise set `CHROME_EXECUTABLE`. Port 31861 must be free.
The local server reads `PORT` (default 3000) and `DEMO_DB_PATH` (default in memory).

**Pull requests do not trigger CI.** Since 7 November 2026 it runs only on pushes to `master`, on Node 24. Run the checks on the exact candidate and record the results in the PR.

## Boundaries
- Synthetic data only: no real records, credentials or production references.
- Merging, releasing, and changing CI or permissions need the owner's approval.
- A merge to `master` runs CI and redeploys GitHub Pages, so treat merging as deploying.
- If you cannot read the external standards that apply to a merge or release, stop at the pull request.

## Hand over
In the PR, record the candidate commit, checks run and not run, and open items.
