import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SupabaseAdapter } from './supabase.js';

test('Supabase diagnostics detect and mask an environment token override', async () => {
  const previous = process.env.SUPABASE_ACCESS_TOKEN;
  process.env.SUPABASE_ACCESS_TOKEN = 'this-is-a-sensitive-test-token';
  try {
    const diagnostic = await new SupabaseAdapter().getCredentialDiagnostic();
    assert.equal(diagnostic.source, 'SUPABASE_ACCESS_TOKEN');
    assert.equal(diagnostic.maskedToken, '••••oken');
    assert.match(diagnostic.warning ?? '', /overrides stored credentials/);
    assert.equal(JSON.stringify(diagnostic).includes(process.env.SUPABASE_ACCESS_TOKEN), false);
  } finally {
    if (previous === undefined) delete process.env.SUPABASE_ACCESS_TOKEN;
    else process.env.SUPABASE_ACCESS_TOKEN = previous;
  }
});

test('Supabase credential discovery supports Go keyring service/account combinations', async () => {
  const token = `fixture_${'a'.repeat(40)}`;
  let storedToken = token;
  const previousEnvToken = process.env.SUPABASE_ACCESS_TOKEN;
  const previousAccountsHome = process.env.ACCOUNTS_HOME;
  const root = await mkdtemp(join(tmpdir(), 'accounts-supabase-keyring-'));
  delete process.env.SUPABASE_ACCESS_TOKEN;
  process.env.ACCOUNTS_HOME = root;
  class MockEntry {
    constructor(readonly service: string, readonly account: string) {}
    getPassword(): string | null { return this.service === 'Supabase CLI:access-token' && this.account === '' ? storedToken : null; }
    setPassword(password: string): void { storedToken = password; }
  }
  class MockAdapter extends SupabaseAdapter {
    protected async keyring(): Promise<any> { return { Entry: MockEntry, findCredentials: () => [] }; }
  }
  try {
    const adapter = new MockAdapter();
    const diagnostic = await adapter.getCredentialDiagnostic();
    assert.match(diagnostic.source ?? '', /Supabase CLI:access-token\)$/);
    assert.equal(diagnostic.maskedToken, '••••aaaa');
    await adapter.saveProfile('work');
    assert.deepEqual(await adapter.listProfiles(), ['work']);
    if (process.platform !== 'win32') {
      storedToken = 'fixture_' + 'b'.repeat(40);
      await adapter.activateProfile('work');
      assert.equal(storedToken, token);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
    if (previousEnvToken === undefined) delete process.env.SUPABASE_ACCESS_TOKEN;
    else process.env.SUPABASE_ACCESS_TOKEN = previousEnvToken;
    if (previousAccountsHome === undefined) delete process.env.ACCOUNTS_HOME;
    else process.env.ACCOUNTS_HOME = previousAccountsHome;
  }
});

test('Supabase token-file fallback is saved and restored at the discovered path', async () => {
  const token = `fixture_${'c'.repeat(40)}`;
  const previousEnv = {
    accessToken: process.env.SUPABASE_ACCESS_TOKEN,
    supabaseHome: process.env.SUPABASE_HOME,
    accountsHome: process.env.ACCOUNTS_HOME,
  };
  const tokenHome = await mkdtemp(join(tmpdir(), 'accounts-supabase-file-'));
  const profileHome = await mkdtemp(join(tmpdir(), 'accounts-profile-file-'));
  const tokenPath = join(tokenHome, 'access-token');
  await writeFile(tokenPath, token, 'utf8');
  delete process.env.SUPABASE_ACCESS_TOKEN;
  process.env.SUPABASE_HOME = tokenHome;
  process.env.ACCOUNTS_HOME = profileHome;
  class EmptyEntry {
    getPassword(): string | null { return null; }
    setPassword(): void {}
  }
  class FileOnlyAdapter extends SupabaseAdapter {
    protected async keyring(): Promise<any> { return { Entry: EmptyEntry, findCredentials: () => [] }; }
    protected async readWindowsKeyring(): Promise<undefined> { return undefined; }
  }
  try {
    const adapter = new FileOnlyAdapter();
    assert.equal((await adapter.getCredentialDiagnostic()).source, tokenPath);
    await adapter.saveProfile('work');
    await writeFile(tokenPath, `fixture_${'d'.repeat(40)}`, 'utf8');
    await adapter.activateProfile('work');
    assert.equal(await readFile(tokenPath, 'utf8'), token);
    assert.equal((await readdir(join(profileHome, 'backups', 'supabase'))).length, 1);
  } finally {
    await rm(tokenHome, { recursive: true, force: true });
    await rm(profileHome, { recursive: true, force: true });
    if (previousEnv.accessToken === undefined) delete process.env.SUPABASE_ACCESS_TOKEN;
    else process.env.SUPABASE_ACCESS_TOKEN = previousEnv.accessToken;
    if (previousEnv.supabaseHome === undefined) delete process.env.SUPABASE_HOME;
    else process.env.SUPABASE_HOME = previousEnv.supabaseHome;
    if (previousEnv.accountsHome === undefined) delete process.env.ACCOUNTS_HOME;
    else process.env.ACCOUNTS_HOME = previousEnv.accountsHome;
  }
});
