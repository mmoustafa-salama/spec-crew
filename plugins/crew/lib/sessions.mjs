import fs from 'node:fs';
import path from 'node:path';
import { writeFileAtomic } from './util.mjs';

/** Sessions that lead the crew. Their git and pull request commands are guarded like an agent's. */
const file = (root, id) => path.join(root, '.crew', 'sessions', String(id).replace(/[^\w-]/g, ''));
export const markCrewSession = (root, id) => { if (id) writeFileAtomic(file(root, id), new Date().toISOString()); };
export const isCrewSession = (root, id) => !!root && !!id && fs.existsSync(file(root, id));
