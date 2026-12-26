import fs from 'node:fs';
import { findRoot, loadConfig } from '../lib/config.mjs';
import { decide, roleOf } from '../lib/guard.mjs';
import { updateEvidence } from '../lib/evidence.mjs';
import { nextStep } from '../lib/next.mjs';
import { isCrewSession, markCrewSession } from '../lib/sessions.mjs';
import { recordApproval } from '../lib/spec.mjs';
import { listUnits, matchUnits, oneUnit } from '../lib/units.mjs';
import { CrewError } from '../lib/util.mjs';
import { VERDICT_ROLES, recordVerdict, verdictFrom } from '../lib/verdict.mjs';

const say = (o) => process.stdout.write(JSON.stringify(o));

function preToolUse(e) {
  let d;
  try { d = decide(e); } catch (err) {
    // A broken gate must not open for the crew, and must not stop other work either.
    if (!roleOf(e) && !isCrewSession(findRoot(e.cwd ?? process.cwd()), e.session_id)) return;
    d = { deny: `spec-crew could not check this, so it is refused: ${err.message}` };
  }
  if (d) say({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: d.deny } });
}

const moreRounds = (unit) => updateEvidence(unit, (x) => { x.roundsFrom = new Date().toISOString(); });

/** /crew:approve <spec|plan> [unit]. With no unit, the only one waiting for that gate is meant. */
function approve(config, args) {
  const [gate, ref] = args.trim().split(/\s+/);
  const units = listUnits(config);
  const waiting = matchUnits(units, ref).filter((u) => nextStep(config, u, units).step === `approve-${gate}`);
  if (!ref && waiting.length > 1) throw new CrewError(`Several units wait for this. Name one: ${waiting.map((u) => u.key).join(', ')}`);
  const unit = waiting.length === 1 ? waiting[0] : oneUnit(units, ref);
  const s = nextStep(config, unit, units);
  if (s.step !== `approve-${gate}`) throw new CrewError(`${unit.key} does not wait for approval of the ${gate || 'spec or plan'}. Next: ${s.text}`);
  const r = recordApproval(unit.worktree, unit.dir, gate);
  moreRounds(unit);
  return `spec-crew recorded: ${r.by} approved the ${gate} of ${unit.key} (${r.hash.slice(0, 10)})${r.committed ? '' : '. crew.json could not be committed; commit it'}.`;
}

/** Runs only for commands a person typed; the model cannot start these. */
function expansion(e) {
  if (e.expansion_type !== 'slash_command' || !/^crew:(approve|go|start)$/.test(e.command_name ?? '')) return;
  const context = (text) => say({ hookSpecificOutput: { hookEventName: 'UserPromptExpansion', additionalContext: text } });
  try {
    const root = findRoot(e.cwd);
    if (!root) throw new CrewError('There is no crew.config.json in this folder or above it');
    const config = loadConfig(root);
    markCrewSession(root, e.session_id);
    if (e.command_name === 'crew:approve') return context(approve(config, e.command_args ?? ''));
    if (e.command_name === 'crew:go') {
      const ref = (e.command_args ?? '').trim().split(/\s+/)[0];
      const units = listUnits(config);
      // Only for a unit the owner named: it would otherwise take back an approval that waits for them elsewhere.
      if (ref) for (const u of matchUnits(units, ref)) if (nextStep(config, u, units).step === 'stuck') moreRounds(u);
    }
  } catch (err) {
    say({ decision: 'block', reason: `spec-crew: ${err.message}` });
  }
}

function subagentStop(e) {
  const role = roleOf(e);
  if (!VERDICT_ROLES.includes(role)) return;
  try {
    const root = findRoot(e.cwd);
    if (!root) return;
    recordVerdict(listUnits(loadConfig(root)), role, verdictFrom(e));
  } catch (err) {
    // One more try for the agent; if that fails too, nothing is recorded and the review stays open.
    if (!e.stop_hook_active) say({ decision: 'block', reason: `spec-crew did not record your verdict: ${err.message}` });
  }
}

const event = JSON.parse(fs.readFileSync(0, 'utf8'));
({ PreToolUse: preToolUse, UserPromptExpansion: expansion, SubagentStop: subagentStop })[event.hook_event_name]?.(event);
