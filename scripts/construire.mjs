// Construit dist/ (JavaScript ESM + types) depuis src/.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
const racine = path.resolve(import.meta.dirname, '..');
fs.rmSync(path.join(racine, 'dist'), { recursive: true, force: true });
execFileSync(process.execPath, [path.join(racine, 'node_modules/typescript/bin/tsc'), '-p', 'tsconfig.build.json'], { cwd: racine, stdio: 'inherit' });
console.log('dist/ construit');
