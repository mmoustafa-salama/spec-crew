# Feature Specification: A review page on this computer

**Feature Branch**: `main`

**Created**: 2026-12-27

**Status**: Built, waits for the owner's review

**Input**: "Can we add a UI to the plugin that runs locally?"

**Decisions (owner, 2026-12-27)**:

- The page is a review board. It reads; approvals stay typed in Claude Code, so the gates are as strong as before.
- The "no server" rule is amended, not broken: constitution 1.1.0 allows an optional, read-only page on this computer.
- The design was drawn first (three screens: the board, reading a plan, a stuck review) and then built.

## Why

The owner approves a spec, a plan and a merge. Each approval means reading: a plan with tables, a task list, several rounds of findings and answers. A terminal shows these as raw Markdown and JSON, one unit at a time. The crew already records everything the owner needs; the page shows it in one place.

## User Scenarios

### User Story 1: see what waits for me (P1)

1. **Given** units in several repositories, **when** the owner opens the page, **then** the units that wait for the owner come first, each with what is asked and the exact command to type.
2. **Given** a unit that waits for a merge, **when** the owner looks at it, **then** the link to the pull request is one click away.
3. **Given** the crew moves on while the page is open, **when** a few seconds pass, **then** the page shows the new state without a reload.

### User Story 2: read before approving (P1)

1. **Given** a spec or plan that waits for approval, **when** the owner opens the unit, **then** the documents show as formatted text, with which files the approval covers and their version.
2. **Given** a critic that still asks for changes, **when** the owner is asked to approve, **then** the page says so next to the command, with the findings one click away.
3. **Given** a document that changed after it was approved, **when** the owner opens the unit, **then** it is marked as changed.

### User Story 3: settle a stuck review (P2)

1. **Given** a review that stopped after the allowed rounds, **when** the owner opens the unit, **then** every round shows in order: the verdict, the findings with their place in the code, and the writer's answer.
2. **Given** a failed check, **when** the owner opens its log, **then** the end of the log shows in the page.

### User Story 4: nothing new to trust (P1)

1. **Given** the page is running, **when** anything but a browser holding this start's link asks, **then** it is refused.
2. **Given** any request, **when** it is not a read, **then** it is refused, except the one that fetches from the remotes.
3. **Given** the page was never started, **when** the crew works, **then** nothing is different.

## Requirements

- **FR-001** `crew ui` serves the page on `127.0.0.1` only, on a port the owner can choose.
- **FR-002** Each start makes a new access token. The browser gets a cookie for it; the token does not stay in the address bar.
- **FR-003** A request whose Host header is not this computer and this port is refused.
- **FR-004** The page has no route that approves, records a verdict or a check, ticks a task, or writes to a worktree. The only thing it can start is `git fetch`.
- **FR-005** What the page shows is worked out by the same code as `crew next`, so the two cannot disagree.
- **FR-006** Text written by agents (documents, findings, answers, logs) is shown as text. It can never run in the browser.
- **FR-007** The page loads nothing from the network: no fonts, scripts or pictures from elsewhere.
- **FR-008** The page works at phone width and with a keyboard alone.
- **FR-009** No package is added. The page is plain HTML, CSS and JavaScript served by Node.

## Out of scope

- Approving, asking for changes or starting the crew from the page
- More than one workspace in one page
- Showing how long each step took: the crew does not record it
- A dark theme

## Success Criteria

- **SC-001** The owner can tell from the first screen what waits for them and what to type.
- **SC-002** Reading a plan and its findings needs no terminal.
- **SC-003** The crew's files are byte for byte the same after any number of page reads.
