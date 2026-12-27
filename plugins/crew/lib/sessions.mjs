import fs from 'node:fs';
import path from 'node:path';
import { writeFileAtomic } from './util.mjs';

/** Sessions that lead the crew. Their git and pull request commands are guarded like an agent's. */
/** Inside .git when the workspace is itself a repository, so that its checkout stays clean. */
export const sessionsDir = (root) => (fs.existsSync(path.join(root, '.git', 'HEAD')) ? path.join(root, '.git', 'crew', 'sessions') : path.join(root, '.crew', 'sessions'));
const file = (root, id) => path.join(sessionsDir(root), String(id).replace(/[^\w-]/g, ''));
export const markCrewSession = (root, id) => { if (id) writeFileAtomic(file(root, id), new Date().toISOString()); };
export const isCrewSession = (root, id) => !!root && !!id && fs.existsSync(file(root, id));
