import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ProfileStore, validateProfileName } from './store.js';

test('profile store saves, activates, reads, lists and removes profiles', async () => {
  const root = await mkdtemp(join(tmpdir(), 'accounts-test-'));
  const previous = process.env.ACCOUNTS_HOME; process.env.ACCOUNTS_HOME = root;
  try {
    const store = new ProfileStore(); const state = Buffer.from('credential');
    await store.save('example', 'personal', state); await store.setActive('example', 'personal');
    assert.deepEqual(await store.list('example'), ['personal']);
    assert.equal((await store.read('example', 'personal'))?.toString(), 'credential');
    assert.equal(await store.getActive('example'), 'personal');
    await store.remove('example', 'personal');
    assert.deepEqual(await store.list('example'), []);
  } finally { if (previous === undefined) delete process.env.ACCOUNTS_HOME; else process.env.ACCOUNTS_HOME = previous; await rm(root, { recursive: true, force: true }); }
});

test('credential backups are timestamped, private, and preserve bytes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'accounts-backup-test-'));
  const previous = process.env.ACCOUNTS_HOME; process.env.ACCOUNTS_HOME = root;
  try {
    const store = new ProfileStore(); const secret = Buffer.from('sensitive-token');
    const path = await store.backup('supabase', 'Windows Credential Manager (Supabase CLI)', secret);
    assert.match(path, /backups/);
    assert.equal(await readFile(path, 'utf8'), 'sensitive-token');
    assert.match(path, /\d{4}-\d{2}-\d{2}T/);
    if (process.platform !== 'win32') assert.equal((await stat(path)).mode & 0o777, 0o600);
  } finally { if (previous === undefined) delete process.env.ACCOUNTS_HOME; else process.env.ACCOUNTS_HOME = previous; await rm(root, { recursive: true, force: true }); }
});

test('profile names reject traversal and invalid characters', () => {
  assert.equal(validateProfileName('work-team'), 'work-team');
  assert.throws(() => validateProfileName('../outside'));
  assert.throws(() => validateProfileName(''));
});
