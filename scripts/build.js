#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const compiler = resolve(root, 'node_modules', 'typescript', 'bin', 'tsc');
const output = resolve(root, 'dist', 'index.js');
if (existsSync(compiler)) {
  const result = spawnSync(process.execPath, [compiler, '-p', resolve(root, 'tsconfig.json')], { cwd: root, stdio: 'inherit' });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} else if (existsSync(output) && readFileSync(output, 'utf8').startsWith('#!/usr/bin/env node')) {
  // npm global installs from Git prepare the source checkout before devDependencies are linked.
  // Keep a verified, committed dist build so that those installs do not require a global tsc.
  console.log('TypeScript compiler unavailable in Git install preparation; using the committed dist build.');
} else {
  console.error('TypeScript is not installed and dist/index.js is missing. Run npm install before building.');
  process.exitCode = 1;
}
