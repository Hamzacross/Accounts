import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ProfileStore } from '../lib/store.js';
import { VercelAdapter } from './vercel.js';

const ENV_KEYS = ['APPDATA', 'LOCALAPPDATA', 'USERPROFILE', 'HOME', 'XDG_DATA_HOME', 'XDG_CONFIG_HOME', 'ACCOUNTS_HOME'] as const;

async function withVercelFixture(run: (adapter: VercelAdapter, directories: string[], root: string) => Promise<void>): Promise<void> {
  const previous = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]])) as Record<typeof ENV_KEYS[number], string | undefined>;
  const root = await mkdtemp(join(tmpdir(), 'accounts-vercel-test-'));
  process.env.HOME = root;
  process.env.USERPROFILE = root;
  process.env.APPDATA = join(root, 'Roaming');
  process.env.LOCALAPPDATA = join(root, 'Local');
  process.env.XDG_DATA_HOME = join(root, 'xdg-data');
  process.env.XDG_CONFIG_HOME = join(root, 'xdg-config');
  process.env.ACCOUNTS_HOME = join(root, 'accounts');
  const directories = process.platform === 'win32'
    ? [join(process.env.APPDATA!, 'com.vercel.cli', 'Data'), join(process.env.LOCALAPPDATA!, 'com.vercel.cli', 'Data')]
    : [join(process.env.XDG_DATA_HOME!, 'com.vercel.cli'), join(process.env.XDG_CONFIG_HOME!, 'com.vercel.cli')];
  class TestVercelAdapter extends VercelAdapter {
    protected async findKeyringCredential(): Promise<undefined> { return undefined; }
  }
  try {
    await run(new TestVercelAdapter(), directories, root);
  } finally {
    for (const key of ENV_KEYS) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
    await rm(root, { recursive: true, force: true });
  }
}

const jsonBytes = (value: unknown) => Buffer.from(JSON.stringify(value), 'utf8');

async function storedVercelAuth(profileName: string): Promise<{ token: string; refreshToken?: string; userId?: string }> {
  const state = await new ProfileStore().read('vercel', profileName);
  const snapshot = JSON.parse(state!.toString('utf8')) as { auth: string };
  return JSON.parse(Buffer.from(snapshot.auth, 'base64').toString('utf8')) as { token: string; refreshToken?: string; userId?: string };
}

test('Vercel discovers the newest valid auth file and captures/restores auth plus config to all existing data dirs', async () => {
  await withVercelFixture(async (adapter, directories, root) => {
    const [older, active] = directories as [string, string];
    await Promise.all(directories.map((directory) => mkdir(directory, { recursive: true })));
    const olderAuth = join(older, 'auth.json');
    const activeAuth = join(active, 'auth.json');
    const olderConfig = join(older, 'config.json');
    const activeConfig = join(active, 'config.json');
    await writeFile(olderAuth, jsonBytes({ token: 'fixture-older-token' }));
    await writeFile(activeAuth, jsonBytes({ token: 'fixture-live-token', user: 'fixture-user' }));
    await writeFile(olderConfig, jsonBytes({ team: 'fixture-old-team' }));
    await writeFile(activeConfig, jsonBytes({ team: 'fixture-live-team' }));
    const oldTime = new Date('2024-01-01T00:00:00Z');
    const newTime = new Date('2025-01-01T00:00:00Z');
    await utimes(olderAuth, oldTime, oldTime);
    await utimes(activeAuth, newTime, newTime);
    await utimes(olderConfig, oldTime, oldTime);
    await utimes(activeConfig, newTime, newTime);

    const diagnostic = await adapter.getCredentialDiagnostic();
    assert.equal(diagnostic.source, activeAuth);
    assert.equal(diagnostic.maskedToken, '••••oken');
    assert.equal(JSON.stringify(diagnostic).includes('fixture-live-token'), false);

    await adapter.saveProfile('work');
    await writeFile(activeAuth, jsonBytes({ token: 'fixture-other-token', user: 'other' }));
    await writeFile(activeConfig, jsonBytes({ team: 'fixture-other-team' }));
    await adapter.activateProfile('work');

    for (const directory of directories) {
      const restoredAuth = JSON.parse(await readFile(join(directory, 'auth.json'), 'utf8')) as { token: string; user: string };
      const restoredConfig = JSON.parse(await readFile(join(directory, 'config.json'), 'utf8')) as { team: string };
      assert.equal(restoredAuth.token, 'fixture-live-token');
      assert.equal(restoredAuth.user, 'fixture-user');
      assert.equal(restoredConfig.team, 'fixture-live-team');
    }
    assert.equal(await adapter.getCurrentProfile(), 'work');
    const backupFiles = await readdir(join(root, 'accounts', 'backups', 'vercel'));
    assert.ok(backupFiles.length >= 2);
  });
});

test('Vercel captures rotated tokens from the active profile before switching away', async () => {
  await withVercelFixture(async (adapter, directories) => {
    const writeAllAuth = async (value: Record<string, unknown>) => {
      for (const directory of directories) {
        await mkdir(directory, { recursive: true });
        await writeFile(join(directory, 'auth.json'), jsonBytes(value));
      }
    };
    await writeAllAuth({ token: 'fixture-a-token', userId: 'fixture-user-a', refreshToken: 'fixture-a-refresh', expiresAt: 1 });
    await adapter.saveProfile('a');
    await writeAllAuth({ token: 'fixture-b-token', userId: 'fixture-user-b', refreshToken: 'fixture-b-refresh', expiresAt: 1 });
    await adapter.saveProfile('b');
    // Simulate Vercel CLI refreshing the active profile's expiring token.
    await writeAllAuth({ token: 'fixture-b-refreshed', userId: 'fixture-user-b', refreshToken: 'fixture-b-rotated', expiresAt: 9999999999 });
    await adapter.activateProfile('a');
    const savedB = await storedVercelAuth('b');
    assert.equal(savedB.token, 'fixture-b-refreshed');
    assert.equal(savedB.refreshToken, 'fixture-b-rotated');
    await adapter.activateProfile('b');
    const liveAuth = JSON.parse(await readFile(join(directories[0]!, 'auth.json'), 'utf8')) as { token: string; refreshToken: string };
    assert.equal(liveAuth.token, 'fixture-b-refreshed');
    assert.equal(liveAuth.refreshToken, 'fixture-b-rotated');
  });
});

test('Vercel does not save another account over the active profile snapshot', async () => {
  await withVercelFixture(async (adapter, directories) => {
    const [first] = directories as [string, string];
    await Promise.all(directories.map((directory) => mkdir(directory, { recursive: true })));
    const writeAllAuth = async (value: Record<string, unknown>) => {
      for (const directory of directories) await writeFile(join(directory, 'auth.json'), jsonBytes(value));
    };
    await writeAllAuth({ token: 'fixture-a-token', userId: 'fixture-user-a', refreshToken: 'fixture-a-refresh' });
    await adapter.saveProfile('a');
    await writeAllAuth({ token: 'fixture-b-token', userId: 'fixture-user-b', refreshToken: 'fixture-b-refresh' });
    await adapter.saveProfile('b');
    await writeAllAuth({ token: 'fixture-other-token', userId: 'fixture-other-user', refreshToken: 'fixture-other-refresh' });
    await adapter.activateProfile('a');
    const savedB = await storedVercelAuth('b');
    assert.equal(savedB.token, 'fixture-b-token');
    assert.equal(savedB.refreshToken, 'fixture-b-refresh');
    const liveAuth = JSON.parse(await readFile(join(first, 'auth.json'), 'utf8')) as { token: string };
    assert.equal(liveAuth.token, 'fixture-a-token');
  });
});

test('Vercel keyring credentials are discovered, backed up, and restored', async () => {
  await withVercelFixture(async (_adapter, directories) => {
    let keyringToken = 'fixture-keyring-token';
    class KeyringAdapter extends VercelAdapter {
      protected async findKeyringCredential(): Promise<any> {
        return { token: keyringToken, pair: { service: 'com.vercel.cli', account: 'vercel', target: 'com.vercel.cli' }, source: 'Linux Secret Service (com.vercel.cli)' };
      }
      protected async writeKeyring(_entry: any, token: string): Promise<void> { keyringToken = token; }
    }
    const adapter = new KeyringAdapter();
    const diagnostic = await adapter.getCredentialDiagnostic();
    assert.match(diagnostic.source ?? '', /com\.vercel\.cli/);
    assert.equal(diagnostic.maskedToken, '••••oken');
    await adapter.saveProfile('keyring');
    keyringToken = 'fixture-different-token';
    await adapter.activateProfile('keyring');
    assert.equal(keyringToken, 'fixture-keyring-token');
    const firstAuth = JSON.parse(await readFile(join(directories[0]!, 'auth.json'), 'utf8')) as { token: string };
    assert.equal(firstAuth.token, 'fixture-keyring-token');
  });
});

test('Vercel refuses to save malformed auth or an empty token', async () => {
  await withVercelFixture(async (adapter, directories) => {
    const directory = directories[0]!;
    await mkdir(directory, { recursive: true });
    await writeFile(join(directory, 'auth.json'), jsonBytes({ token: '   ' }));
    await assert.rejects(adapter.saveProfile('invalid'), /No valid Vercel auth\.json token or keyring credential found/);
    await writeFile(join(directory, 'auth.json'), '{invalid json');
    await assert.rejects(adapter.saveProfile('invalid'), /No valid Vercel auth\.json token or keyring credential found/);
  });
});
