# Tasks: A team of agents for Spec Kit features

## Phase 1: Foundations

- [X] T001 Check what hooks receive for typed commands, model calls and agents in Claude Code 2.1.312
- [X] T002 Plugin and marketplace manifests, `bin/crew`
- [X] T003 Config loading and validation in `lib/config.mjs`

## Phase 2: Gates and evidence

- [X] T004 Document hashes, approvals and task parsing in `lib/spec.mjs`
- [X] T005 Units and worktrees in `lib/units.mjs`
- [X] T006 Evidence and the next step in `lib/evidence.mjs` and `lib/next.mjs`
- [X] T007 Guard and shell reader in `lib/guard.mjs` and `lib/shell.mjs`
- [X] T008 Verdicts, checks and shipping in `lib/verdict.mjs`, `lib/checks.mjs` and `lib/ship.mjs`
- [X] T009 Hook entry point in `hooks/hook.mjs`

## Phase 3: The team

- [X] T010 Seven agents in `agents/`
- [X] T011 Four commands in `skills/`

## Phase 4: Proof

- [X] T012 Tests of the whole flow in `test/flow.test.mjs` and `test/evidence.test.mjs`
- [X] T013 Tests of the guard in `test/guard.test.mjs`
- [X] T014 Example config, and a real one checked with `crew doctor` against real repositories
- [X] T015 README
- [ ] T016 Owner reviews the spec, plan and constitution
- [ ] T017 Run one small feature with real agents, from `/crew:start` to the pull request, and record time and token use

## Phase 5: Review of the first version

- [X] T021 Independent review of the code and the instructions, each finding reproduced
- [X] T022 State machine: disputed findings, checks between phases, plans without tasks, conflicts with the base, squash and rebase merges in `lib/next.mjs`
- [X] T023 Approvals and evidence: plan tied to the spec, deferrals tied to the task, checks that change files in `lib/spec.mjs`, `lib/evidence.mjs` and `lib/checks.mjs`
- [X] T024 Guard: owner-only deferral, shared checkouts, Monitor, and commands wrongly refused or let through in `lib/guard.mjs` and `lib/shell.mjs`
- [X] T025 Example settings: a port per feature for the end-to-end tests

## Phase 6: Next version

- [ ] T018 Units in repositories without Spec Kit, such as documentation and infrastructure, that follow another unit's spec
- [ ] T019 Bring pull request comments and pipeline failures back to the builder
- [ ] T020 A lighter path for small fixes: a short spec, one approval
