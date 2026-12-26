---
name: start
description: Start a feature with the crew. Makes a worktree and branch per repository, then runs the team up to the first approval.
argument-hint: "<what you want, or a feature number>"
disable-model-invocation: true
---
The owner wants to start this feature:

$ARGUMENTS

1. Run `crew status`. If this feature already has a unit, say so and continue as `/crew:go` does.
2. Work out which repositories in `crew.config.json` it touches, by reading their code. Ask the owner only if it is not clear.
3. Make the units. For new work: `crew start "<three to five English words>" --repo <A,B>`. For a feature number that exists: `crew start <number> --repo <A>`. If the feature already has its own worktree, add `--adopt <folder>`. Its documents may be on a branch that has not merged; then use `--from <branch>`.
4. Read `${CLAUDE_PLUGIN_ROOT}/skills/go/SKILL.md` and follow it for these units. Give the analyst the owner's words above in full.
