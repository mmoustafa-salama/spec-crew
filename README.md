# spec-crew

A team of Claude Code agents that takes a [Spec Kit](https://github.com/github/spec-kit) feature from idea to pull request. You approve three things: the spec, the plan and the merge. Hooks enforce the first two, and only you can merge.

```text
 you          /crew:start "what you want"
 analyst        writes the spec ─────► critic challenges it
 YOU          /crew:approve spec
 architect      plan, tasks, ADRs ───► critic challenges them
 YOU          /crew:approve plan
 builder        one phase, one commit, quick checks must pass; repeats until no task is open
 reviewer + tester + security          read and run the same commit
 crew           slow checks, push, pull request text
 YOU          merge in Azure DevOps
```

Work that a critic, a reviewer or a check turns down goes back to the agent that wrote it. After three rounds it comes to you. An agent that thinks a finding is wrong answers it with a reason, and the one who raised it looks again.

## Commands

| You type | What it does |
| --- | --- |
| `/crew:start <what you want>` | Makes a worktree and branch per repository and works up to the first approval |
| `/crew:go [unit]` | Carries on from wherever things are, in this session or a new one. Naming a unit that is stuck in review gives it more rounds |
| `/crew:approve spec\|plan [unit]` | Records your approval, then carries on |
| `/crew:status` | Shows every feature in every repository, with what waits for you first |

A *unit* is one feature in one repository, such as `Backend/063`. The same number in two repositories is the same feature.

## Set up a workspace

You need Node 22.5 or later, git, and repositories that already use Spec Kit with its Claude skills.

1. Put `crew.config.json` in the folder that holds your repositories. Start from [`examples/crew.config.json`](examples/crew.config.json).
2. Install the plugin for that folder only:

   ```bash
   cd /path/to/workspace
   claude plugin marketplace add /path/to/spec-crew --scope local
   claude plugin install crew@spec-crew --scope local
   ```

   To try it for one session without installing: `claude --plugin-dir /path/to/spec-crew/plugins/crew`
3. Run `/path/to/spec-crew/plugins/crew/bin/crew doctor` in that folder. Every line should say `ok`.

To remove it: `claude plugin uninstall crew@spec-crew --scope local`.

## Settings

| Key, per repository | Meaning |
| --- | --- |
| `base` | Branch that pull requests go to |
| `after` | Repositories that come first. The spec waits for their approved plan, and building waits for their merge |
| `checks` | Commands that must pass. `phase` checks run after each phase; `ship` checks run once, after the reviews. Every name must be different, a check may not change committed files, and `$CREW_FEATURE` holds the feature number, for example to pick a free port |
| `reviews` | Who reviews. `when` limits a role to changes that touch those files |
| `setup` | Commands for a new worktree. `$CREW_MAIN` is the shared checkout |
| `planPaths` | Files outside the feature folder that the architect may write, such as ADRs |
| `prUrl` | Link that opens a filled-in pull request page |
| `notes` | Facts every agent should know about the repository |

`maxRounds`, `branchPrefix` and `prFooter` apply to the whole workspace.

## What is recorded, and by whom

| Record | Who can make it | Tied to | Kept in |
| --- | --- | --- | --- |
| Approval | A person typing `/crew:approve`. The model cannot start that command | A hash of the documents, ignoring ticked boxes | `specs/<feature>/crew.json`, committed |
| Review verdict | The reviewer itself, read from its report by a hook | One commit or document hash | The worktree's git folder |
| Check result | `crew check`, from the real exit code | One commit | The worktree's git folder |

Change an approved document and its approval lapses. A changed spec opens the plan again as well, because the plan answers the spec. Add a commit and its checks and reviews start again.

## What the hooks refuse

- Code before the spec and plan are approved. This applies to everyone in a unit's worktree.
- An agent writing outside its role: reviewers write nothing, builders do not touch the plan, and nobody touches the approvals.
- An agent, or the session leading the crew, that pushes, opens or merges a pull request, switches branches, skips commit hooks or edits the shared checkouts.
- An agent that leaves a task for later or ships by itself. Which tasks wait is your decision.

Other Claude sessions keep working as before, outside the units' worktrees. A session in which you typed `/crew:start`, `/crew:go` or `/crew:approve` leads the crew until it ends, so do other work on those repositories in another one.

## Limits

- **The hooks stop mistakes and shortcuts, not an attacker.** An agent with a shell could still forge a local file. `crew ship` checks everything again before it pushes, but the control that cannot be bypassed is a branch policy on the server.
- Squash and rebase merges are recognised by content. If the base branch changes the same lines again before you next run the crew, that unit can keep saying it is not merged.
- Only Azure DevOps links and Spec Kit repositories are supported. Documentation, infrastructure and website repositories without Spec Kit are not units yet.
- One builder works on a unit at a time. Units in different repositories run in parallel.
- `crew.config.json` sits outside git when the workspace folder is not a repository, so keep a copy somewhere safe.

## Develop

```bash
npm test           # real git repositories and the real hook process, no Claude
npm run validate   # plugin and marketplace manifests
```

The design and its reasons are in [`specs/001-spec-crew`](specs/001-spec-crew/spec.md).

## License

[MIT](LICENSE). The files in `.specify/` and `.claude/skills/` come from [Spec Kit](https://github.com/github/spec-kit), which is also MIT licensed, copyright GitHub, Inc.
