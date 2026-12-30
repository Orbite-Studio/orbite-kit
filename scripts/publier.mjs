// Publie une version : tests, construction, paquet .tgz, étiquette vX.Y.Z et release GitHub avec le paquet joint.
// Usage : npm run publier   (version lue dans package.json ; dépôt propre, gh connecté au compte Orbite-Studio)
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
const racine = path.resolve(import.meta.dirname, '..');
const run = (cmd, args) => execFileSync(cmd, args, { cwd: racine, stdio: 'inherit', shell: process.platform === 'win32' });
const { version } = JSON.parse(fs.readFileSync(path.join(racine, 'package.json'), 'utf8'));
const tag = `v${version}`;
const sale = execFileSync('git', ['status', '--porcelain'], { cwd: racine, encoding: 'utf8' }).trim();
if (sale) { console.error('Dépôt pas propre : commiter avant de publier.'); process.exit(1); }
run('npm', ['test']);
run('npm', ['run', 'typecheck']);
run('npm', ['run', 'build']);
run('npm', ['pack']);
const tgz = `orbite-kit-${version}.tgz`;
run('git', ['tag', tag]);
run('git', ['push', 'origin', tag]);
run('gh', ['release', 'create', tag, tgz, '--title', `orbite-kit ${version}`, '--notes', `Dépendance : "orbite-kit": "https://github.com/Orbite-Studio/orbite-kit/releases/download/${tag}/${tgz}"`]);
console.log(`\nPublié. Dans un jeu :\n  "orbite-kit": "https://github.com/Orbite-Studio/orbite-kit/releases/download/${tag}/${tgz}"`);
