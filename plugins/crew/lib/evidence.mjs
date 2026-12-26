import path from 'node:path';
import { readJson, withLock, writeJson } from './util.mjs';

/**
 * Check runs and review verdicts, each tied to the commit or document hash it looked at.
 * They live in the worktree's git folder: they describe one commit, so they cannot be part of it.
 */
export const evidenceFile = (unit) => path.join(unit.gitDir, 'crew', 'evidence.json');
export const readEvidence = (unit) => ({ checks: [], verdicts: [], answers: [], shipped: null, roundsFrom: null, ...readJson(evidenceFile(unit), {}) });

export function updateEvidence(unit, change) {
  withLock(evidenceFile(unit), () => {
    const e = readEvidence(unit);
    change(e);
    e.checks = e.checks.slice(-200);
    e.verdicts = e.verdicts.slice(-100);
    writeJson(evidenceFile(unit), e);
  });
}

export const lastCheck = (e, commit, name) => e.checks.findLast((c) => c.commit === commit && c.name === name) ?? null;
/** `target` is a commit for code verdicts and a document hash for spec and plan verdicts. */
export const lastVerdict = (e, gate, role, target) => e.verdicts.findLast((v) => v.gate === gate && v.role === role && v.target === target) ?? null;

export const lastFindings = (e, gate, role) => e.verdicts.findLast((v) => v.gate === gate && v.role === role)?.findings ?? [];

/** The writer's reason for leaving a commit or document as it is, given after this verdict. The reviewer then looks again. */
export const answerTo = (e, v) => (v?.verdict === 'changes' ? e.answers.findLast((a) => a.gate === v.gate && a.target === v.target && a.at > v.at)?.text : null) ?? null;

/** Rounds of "changes" since this role last passed the work, or a person last approved something or gave it more rounds. */
export function rounds(e, gate, role) {
  const mine = e.verdicts.filter((v) => v.gate === gate && v.role === role && (!e.roundsFrom || v.at > e.roundsFrom));
  return mine.length - 1 - mine.findLastIndex((v) => v.verdict === 'pass');
}
