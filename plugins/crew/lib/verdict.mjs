import fs from 'node:fs';
import { CrewError } from './util.mjs';
import { gateHash } from './spec.mjs';
import { updateEvidence } from './evidence.mjs';
import { dirtyFiles, head } from './next.mjs';
import { oneUnit } from './units.mjs';

export const VERDICT_ROLES = ['critic', 'reviewer', 'tester', 'security'];
const SEVERITIES = ['blocker', 'major', 'minor'];

export function parseVerdict(text) {
  const blocks = [...(text ?? '').matchAll(/```crew-verdict\s*\n([\s\S]*?)\n\s*```/g)];
  if (!blocks.length) return null;
  try { return JSON.parse(blocks.at(-1)[1]); } catch (e) { throw new CrewError(`The crew-verdict block is not valid JSON: ${e.message}`); }
}

/** The agent may hand its report back through a tool, so its own transcript is the second place to look. */
export function verdictFrom(event) {
  const direct = parseVerdict(event.last_assistant_message);
  if (direct) return direct;
  let lines = [];
  try { lines = fs.readFileSync(event.agent_transcript_path, 'utf8').trim().split('\n'); } catch { return null; }
  for (const line of lines.reverse()) {
    let entry;
    try { entry = JSON.parse(line); } catch { continue; }
    if (entry.type === 'user' && typeof entry.message?.content === 'string') return null;
    if (entry.type !== 'assistant' || !Array.isArray(entry.message?.content)) continue;
    for (const part of entry.message.content.toReversed()) {
      const texts = part.type === 'text' ? [part.text] : part.type === 'tool_use' && part.name === 'SubagentHandback' ? Object.values(part.input ?? {}).filter((v) => typeof v === 'string') : [];
      for (const t of texts) { const v = parseVerdict(t); if (v) return v; }
    }
  }
  return null;
}

/** Checks a verdict against what is really in the worktree, then records it. */
export function recordVerdict(units, role, v) {
  if (!v) throw new CrewError('End your report with a ```crew-verdict block, as your instructions show');
  const unit = oneUnit(units, v.unit);
  const gates = role === 'critic' ? ['spec', 'plan'] : ['code'];
  if (!gates.includes(v.gate)) throw new CrewError(`"gate" must be ${gates.join(' or ')} for the ${role}`);
  if (!['pass', 'changes'].includes(v.verdict)) throw new CrewError('"verdict" must be "pass" or "changes"');
  if (!Array.isArray(v.findings)) throw new CrewError('"findings" must be a list; use [] when there are none');
  for (const f of v.findings) if (!SEVERITIES.includes(f?.severity) || !f.what) throw new CrewError(`Every finding needs "severity" (${SEVERITIES.join(', ')}) and "what"`);
  const serious = v.findings.filter((f) => f.severity !== 'minor').length;
  if (v.verdict === 'changes' && !v.findings.length) throw new CrewError('"changes" needs at least one finding, so the next agent knows what to do');

  let target;
  if (v.gate === 'code') {
    target = head(unit);
    if (!v.commit || v.commit.length < 7 || !target.startsWith(v.commit)) throw new CrewError(`You reviewed ${v.commit || 'no commit'}, but ${unit.key} is at ${target}. Review that commit.`);
    if (dirtyFiles(unit).length) throw new CrewError(`${unit.key} has uncommitted files, so this review does not match its commit. Remove what you created: ${dirtyFiles(unit).join(', ')}`);
  } else {
    target = gateHash(unit.dir, v.gate);
    if (!target || !v.hash || v.hash.length < 10 || !target.startsWith(v.hash)) throw new CrewError(`You judged ${v.gate} ${v.hash || 'without a hash'}, but it is now ${target?.slice(0, 10)}. Read it again.`);
  }
  const verdict = serious ? 'changes' : v.verdict;
  updateEvidence(unit, (e) => e.verdicts.push({ role, gate: v.gate, target, verdict, findings: v.findings, summary: v.summary ?? '', at: new Date().toISOString() }));
  return { unit, verdict };
}
