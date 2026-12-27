# spec-crew Constitution

## Core Principles

### I. Spec Kit Stays as It Is
The tool runs Spec Kit's own skills, templates and folders. It MUST NOT fork them, replace them or need its own format for specs, plans or tasks. A repository MUST still work with plain Spec Kit after the tool is removed.

### II. Evidence, Not Claims
A gate opens on something the tool observed: a command a person typed, a reviewer's own report, an exit code. It MUST NOT open because an agent says so. Evidence names the commit or document it is about, and lapses when that changes.

### III. People Decide, Hooks Enforce
The owner approves the spec, the plan and the merge. A rule that matters MUST be enforced in code; a prompt alone is not enforcement.

### IV. Leave Other Work Alone
Sessions and repositories that do not use the tool MUST NOT notice it. It works in its own worktrees and never moves a shared checkout.

### V. Small
No runtime dependencies, no hosted service, no database. A new agent, command or hook needs a problem that the existing ones cannot solve.

A page that shows the crew's files MAY exist when it is optional, answers on this computer only (the loopback address, with an access token), and only reads. It MUST NOT approve, record evidence or write to a worktree, and the tool MUST work the same when the page is never started.

### VI. Tested for Real
Every rule has a test that goes through the real hook process or CLI, against real git repositories.

## Governance

Changes to this file are made by pull request with a version bump and a reason, and are approved by the owner.

**Version**: 1.1.0 | **Status**: Proposed, waits for the owner | **Drafted**: 2026-12-26 | **Amended**: 2026-12-27

### Amendments

- **1.1.0** (2026-12-27): principle V said "no server". It now allows an optional, read-only page on this computer. Decided by the owner, so that a long plan or a stuck review can be read in a browser; see [`specs/002-review-page`](../../specs/002-review-page/spec.md).
