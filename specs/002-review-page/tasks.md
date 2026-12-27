# Tasks: A review page on this computer

## Phase 1: Design

- [X] T001 Draw the board, the plan reading screen and the stuck review screen, to decide whether a page is worth building
- [X] T002 Amend principle V in `.specify/memory/constitution.md` (1.1.0)

## Phase 2: Server and data

- [X] T003 Read-only data for the board, one unit and a log in `plugins/crew/lib/ui/data.mjs`
- [X] T004 Server with token, cookie, Host check and content policy in `plugins/crew/lib/ui/server.mjs`
- [X] T005 `crew ui [--port] [--no-open]` in `plugins/crew/lib/cli.mjs`, refused for agents in `plugins/crew/lib/guard.mjs`

## Phase 3: Page

- [X] T006 Markdown reader that returns data in `plugins/crew/lib/ui/static/md.js`
- [X] T007 Board and unit page in `plugins/crew/lib/ui/static/app.js`, `app.css` and `index.html`
- [X] T008 Phone width, keyboard focus kept across redraws, arrow keys on the tabs

## Phase 4: Proof

- [X] T009 Tests in `test/ui.test.mjs`: access, read routes, refused writes, log names, unchanged files, Markdown reader
- [X] T010 Every screen opened in a real browser at 1360 and 390 pixels wide, with units in seven different states
- [X] T011 `/crew:ui` skill in `plugins/crew/skills/ui/SKILL.md`, README section
- [ ] T012 Owner review: use the page on a real feature and say what is missing
