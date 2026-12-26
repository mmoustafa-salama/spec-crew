---
name: approve
description: Approve a spec or a plan. Only a person can run this.
argument-hint: "<spec|plan> [unit]"
disable-model-invocation: true
---
The owner typed `/crew:approve $ARGUMENTS`. A hook has already handled it. If your context holds a line that starts with "spec-crew recorded:", the approval is in place: confirm it in one sentence, then read `${CLAUDE_PLUGIN_ROOT}/skills/go/SKILL.md` and follow it for that unit.

If there is no such line, nothing was recorded. Say so, suggest checking that the plugin's hooks are on, and stop. You cannot record it yourself.
