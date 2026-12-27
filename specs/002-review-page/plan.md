# Implementation Plan: A review page on this computer

**Spec**: [spec.md](spec.md) | **Date**: 2026-12-27

## Design in short

- **Data** (`lib/ui/data.mjs`): turns the crew's files into JSON for the page. It calls `nextStep`, `gateStatus`, `readEvidence` and `describe`, the same functions the commands use, and writes nothing.
- **Server** (`lib/ui/server.mjs`): Node's own `http` on `127.0.0.1`. Four static files, three read routes (`/api/board`, `/api/unit`, `/api/log`) and `POST /api/fetch`.
- **Page** (`lib/ui/static/`): one HTML file, one stylesheet and two scripts. It asks for JSON every few seconds while the tab is visible and redraws only when the answer changed.
- **Markdown** (`static/md.js`): a small reader that returns data, not markup. The page builds elements from it with `textContent`.
- **Command** (`crew ui`) and **skill** (`/crew:ui`): start the server and open the browser.

## Decisions

| # | Decision | Why | Rejected |
| --- | --- | --- | --- |
| 1 | The page only reads | An approval is evidence because a hook saw the owner type it. A button would be a second way in that an agent with a shell could call | Approve buttons, even behind a token |
| 2 | Token in the link, swapped for an HttpOnly, SameSite=Strict cookie | Other programs and other sites on this computer cannot read the board; the token leaves the address bar at once | No access control because it is "only local" |
| 3 | The Host header must be `127.0.0.1` or `localhost` on this port | Stops a site that points its own name at 127.0.0.1 | Trusting the loopback address alone |
| 4 | Our own Markdown reader, rendered with `textContent` | Documents are written by agents. No markup of theirs may reach the page, and no package may be added | A Markdown package; `innerHTML` with a cleaner |
| 5 | A strict content policy: only the page's own scripts and styles | A second wall behind decision 4 | Inline scripts and styles |
| 6 | Poll every few seconds, compare the JSON | The data is files and git, small and quick to read. No file watchers, no open connections | Server-sent events, file watching |
| 7 | `git fetch` is the one thing the page can start, by POST with an origin check | Without it a merged pull request never shows. It changes no file the crew judges by | Fetching on every read; no fetch at all |
| 8 | Log names must match `<word>.log` inside the unit's own log folder | The name comes from the browser | Passing a path |
| 9 | System fonts | The page must load nothing from the network | The fonts of the design |
| 10 | Agents cannot start the page | It is for the owner; an agent has no use for a server | Leaving it open to every role |

## What the page leaves out of the design

The design showed where the time went in a stuck review. The crew records when a verdict or a check was written, not how long the work took, so that panel is not built.

## Constitution Check

| Principle | Result |
| --- | --- |
| I. Spec Kit stays as it is | Pass. The page reads the same files |
| II. Evidence, not claims | Pass. The page records nothing (decision 1) |
| III. People decide, hooks enforce | Pass. Approvals are still typed; tests prove every write is refused |
| IV. Leave other work alone | Pass. Nothing runs unless the owner starts it |
| V. Small | Pass under 1.1.0: optional, this computer only, read-only, no package |
| VI. Tested for real | Pass. The tests start the real server on real git repositories and ask over HTTP. The look was checked in a real browser at desktop and phone width |

## Risks

- **Another user on the same computer** can reach the port but not the token. A shared machine is still not the place for it.
- **`git fetch` runs in the request**, so a slow remote makes Refresh slow. It is a button, not part of the polling.
- **The Markdown reader is small.** Nested quotes, footnotes and HTML in documents show as plain text. That is the safe failure.
