# Implementation Plan: A team of agents for Spec Kit features

**Spec**: [spec.md](spec.md) | **Date**: 2026-12-26

## Design in short

- **State machine** (`lib/next.mjs`): looks at files, git and evidence, and returns the one next step for a unit. It stores no "current step", so a session can stop anywhere and another can carry on.
- **Lead** (`skills/go`): a loop that asks for the next step and starts the agent it names.
- **Guard** (`lib/guard.mjs`): a PreToolUse hook that refuses edits and commands that a gate or a role does not allow.
- **Recorders**: a hook for typed approvals, a hook for finished reviewers, and `crew check` for exit codes.
- **Ship** (`lib/ship.mjs`): asks the state machine once more, then pushes.

## Decisions

| # | Decision | Why | Rejected |
| --- | --- | --- | --- |
| 1 | Approvals come from the `UserPromptExpansion` hook, for a skill with `disable-model-invocation` | It fires for a typed command, and the model cannot start such a skill. Tested on Claude Code 2.1.312 | A marker file written by a script, as ApexYard does: an agent can run the script |
| 2 | Verdicts come from the `SubagentStop` hook, which knows which agent finished | The builder cannot report a review that did not happen | An agent running `crew review pass` |
| 3 | An approval is tied to a hash of the documents, with checkboxes ignored | Progress is not a change of plan; any other edit is | A date or status field, which survives edits |
| 4 | Evidence is tied to a commit and kept in the worktree's git folder | It describes the commit, so it cannot be inside it | Committing it, which would change the commit |
| 5 | Gates apply per worktree | Quick fixes in ordinary sessions stay quick | A ticket for every edit, as ApexYard does |
| 6 | Quick checks, then reviews, then slow checks | A review that asks for changes should not cost a full integration run each time | All checks first |
| 7 | One general builder that reads the repository's own rules | Each repository's constitution and CLAUDE.md hold the differences | A named agent per technology |
| 8 | The tool prints a pull request link and does not open one | It keeps the way pull requests are made today | `az repos pr create` |
| 9 | If the guard itself fails, the crew is refused and other sessions pass | A broken gate must not open for the crew or stop other work | Failing open or closed for everyone |
| 10 | The plan's hash includes the spec | A plan approved for another spec proves nothing | Asking the owner to remember it |
| 11 | A disputed finding is answered with `crew answer` and judged again by the same role | Without it an unchanged commit keeps its old verdict and the unit never moves | Letting the lead overrule a reviewer |
| 12 | A unit counts as merged when merging its commit into the base would add nothing | It holds for merge commits, squash and rebase, and needs no call to the server | Commit ancestry alone |
| 13 | From a worktree, the config of its main checkout is used | A branch could otherwise weaken its own gates by editing its copy | Reading the nearest config file |

## Constitution Check

| Principle | Result |
| --- | --- |
| I. Spec Kit stays as it is | Pass. The skills are read from the repository; `crew.json` is the only extra file |
| II. Evidence, not claims | Pass. Decisions 1 to 4 |
| III. People decide, hooks enforce | Pass, with a limit: hooks run on the owner's machine. The merge needs a branch policy on the server |
| IV. Leave other work alone | Pass. Decisions 5 and 9 |
| V. Small | Pass. Seven agents, four commands, three hooks, no dependencies |
| VI. Tested for real | Partly. All rules are tested through the real hook and CLI; a full run with real agents is still open (T017) |

## Risks

- **Shell commands are read, not run in a sandbox.** An unusual command can slip past the guard. Shipping checks again, and the merge is the owner's.
- **Cost.** Each feature uses several agents and at least four reviews. `maxRounds` and `when` limit it; measure it on the first real feature.
- **Claude Code changes.** The hook fields are not a stable contract. The tests cover the tool's side only, so repeat T017 after a major update.
