# Feature Specification: A team of agents for Spec Kit features

**Feature Branch**: `main` (first version)

**Created**: 2026-12-26

**Status**: Built, waits for the owner's review

**Input**: "I'd like to design and build a tool like ApexYard to manage the dev process and involve multiple agents that work as a team. I prefer to use the Spec Kit process to manage the specs."

**Decisions (owner, 2026-12-26)**:

- It is a Claude Code plugin with a small command-line tool. There is no server. (Changed on 2026-12-27 by [002](../002-review-page/spec.md): an optional, read-only page on this computer.)
- It can be reused: what is specific to a project lives in one config file.
- The owner approves the spec, the plan and the merge. Agents do the rest.
- The state of the work lives in the spec files. There is no copy in Azure Boards.

## User Scenarios

### User Story 1: from an idea to a pull request (P1)

The owner describes a feature. The team writes the spec and plan, builds, tests and reviews, and stops only for the owner's approvals.

1. **Given** a workspace with a config, **when** the owner starts a feature, **then** each repository it touches gets its own worktree and branch with the next free number.
2. **Given** a spec with open questions, **when** the team reaches them, **then** the owner is asked before anyone plans.
3. **Given** a spec or plan that is ready, **when** a critic has not looked at this version, **then** the critic goes first.
4. **Given** an approved plan, **when** the builder finishes a phase, **then** its tasks are ticked, it is one commit, and its checks pass before the next phase starts.
5. **Given** every check and review passed for the last commit, **when** the branch ships, **then** the owner gets a link and a pull request text that lists the evidence.

### User Story 2: gates that hold (P1)

1. **Given** a spec or plan that is not approved, **when** anyone writes code in the unit's worktree, **then** it is refused with the reason.
2. **Given** an approved document, **when** its text changes, **then** the approval lapses. Ticking a task does not count as a change.
3. **Given** any agent, **when** it tries to approve, record evidence, push or merge, **then** it is refused.
4. **Given** a review of an older commit, or with uncommitted files, **when** it is handed in, **then** it is not recorded.
5. **Given** an approved plan, **when** a changed spec is approved, **then** the plan needs the critic and the owner again.

### User Story 3: one view across repositories (P2)

1. **Given** units in several repositories, **when** the owner asks for the status, **then** each shows its gates, tasks and next step, and what waits for the owner comes first.
2. **Given** a Frontend unit whose Backend unit is not merged, **when** its next step would be to build, **then** it waits.
3. **Given** a new session, **when** the owner carries on, **then** the work resumes from the files alone.

### Edge cases

- A review that keeps failing goes to the owner after three rounds.
- A finding the writer thinks is wrong is answered with a reason, and the same critic or reviewer looks again. This counts as a round.
- A branch that no longer merges into its base goes back to the builder, also after it was pushed.
- A check that fails for a reason outside the code can be run again on the same commit. The pull request says how often it failed.
- A task that needs a person or a live environment can be deferred by the owner with a reason, which the pull request shows.
- A feature that already has a worktree can be adopted. The shared checkout cannot.
- The config can be committed inside a single repository. Its worktrees are made next to it, and a worktree's own copy of the config never counts: the main checkout's does.
- Spec Kit's skills or its older commands are both found, and features numbered by time work like numbered ones.
- With a broken config, the crew's agents are refused and other sessions carry on.

## Requirements

- **FR-001** Spec Kit's skills and templates are used as installed in each repository.
- **FR-002** Only a command typed by a person records an approval.
- **FR-003** An approval stores who, when, the commit and a hash of the documents it covers, and is committed with them.
- **FR-004** Check results come from commands the tool ran on a clean commit.
- **FR-005** Review verdicts come from the reviewing agent's own report and name the commit they are about.
- **FR-006** Shipping works every gate out again, however the code was written.
- **FR-007** Each role can write only the files that belong to it.
- **FR-008** Every checkbox in tasks.md counts as a task, whatever its ID. A plan without tasks is not finished.
- **FR-009** Sessions that do not use the crew keep their behaviour outside the units' worktrees.

## Out of scope for this version

- Units in repositories without Spec Kit (such as documentation, infrastructure or a website)
- Opening pull requests from the tool, following their comments, or watching the pipeline
- Several builders at once in one unit
- Hosts other than Azure DevOps, Azure Boards, unattended runs and a web page (the web page came later, with [002](../002-review-page/spec.md))

## Success Criteria

- **SC-001** The owner types three commands for a feature with no problems, and merges once per repository.
- **SC-002** No branch is pushed by the crew without two approvals, passing checks and passing reviews for exactly that commit.
- **SC-003** A feature can be picked up in a new session with no explanation.
