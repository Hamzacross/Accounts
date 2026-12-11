import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AwsAdapter } from './aws.js';

const KEYS = ['AWS_CONFIG_FILE', 'AWS_SHARED_CREDENTIALS_FILE', 'AWS_PROFILE', 'ACCOUNTS_HOME'] as const;

test('AWS adapter discovers native named profiles from config and credentials without reading secrets into output', async () => {
  const previous = Object.fromEntries(KEYS.map((key) => [key, process.env[key]])) as Record<typeof KEYS[number], string | undefined>;
  const root = await mkdtemp(join(tmpdir(), 'accounts-aws-test-'));
  const accountsRoot = join(root, 'accounts');
  process.env.AWS_CONFIG_FILE = join(root, 'config');
  process.env.AWS_SHARED_CREDENTIALS_FILE = join(root, 'credentials');
  process.env.ACCOUNTS_HOME = accountsRoot;
  delete process.env.AWS_PROFILE;
  try {
    await writeFile(process.env.AWS_CONFIG_FILE, '[default]\nregion=us-east-1\n[profile work]\nregion=us-west-2\n[sso-session company]\nsso_start_url=https://example.invalid\n[services deployment]\n', 'utf8');
    await writeFile(process.env.AWS_SHARED_CREDENTIALS_FILE, '[personal]\naws_access_key_id=never-print-this\naws_secret_access_key=never-print-this-either\n', 'utf8');
    const adapter = new AwsAdapter();
    assert.deepEqual(await adapter.listProfiles(), ['default', 'personal', 'work']);
    await adapter.activateProfile('work');
    assert.equal(await adapter.getCurrentProfile(), 'work');
    assert.match((await adapter.getCredentialDiagnostic()).warning ?? '', /AWS_PROFILE=work/);
    assert.equal(JSON.stringify(await adapter.getCredentialDiagnostic()).includes('never-print-this'), false);
    process.env.AWS_PROFILE = 'personal';
    assert.equal(await adapter.getCurrentProfile(), 'personal');
    await assert.rejects(adapter.activateProfile('missing'), /was not found/);
    assert.equal((await readFile(join(accountsRoot, 'config.json'), 'utf8')).includes('work'), true);
  } finally {
    await rm(root, { recursive: true, force: true });
    for (const key of KEYS) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
});
