import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PackageStore } from './packages.js';

async function withPackageStore(run: (store: PackageStore, root: string) => Promise<void>): Promise<void> {
  const previous = process.env.ACCOUNTS_HOME;
  const root = await mkdtemp(join(tmpdir(), 'accounts-package-test-'));
  process.env.ACCOUNTS_HOME = root;
  try { await run(new PackageStore(), root); }
  finally {
    if (previous === undefined) delete process.env.ACCOUNTS_HOME;
    else process.env.ACCOUNTS_HOME = previous;
    await rm(root, { recursive: true, force: true });
  }
}

test('package store saves, lists, reads, updates, and removes packages', async () => {
  await withPackageStore(async (store, root) => {
    await store.save('work', { supabase: 'work', vercel: 'Main', cloudflare: 'main' });
    assert.deepEqual(await store.list(), ['work']);
    assert.deepEqual(await store.get('work'), { supabase: 'work', vercel: 'Main', cloudflare: 'main' });
    await store.save('work', { supabase: 'work', vercel: 'Main' });
    assert.deepEqual(await store.get('work'), { supabase: 'work', vercel: 'Main' });
    const raw = JSON.parse(await readFile(join(root, 'packages.json'), 'utf8')) as Record<string, unknown>;
    assert.deepEqual(raw, { work: { supabase: 'work', vercel: 'Main' } });
    await store.remove('work');
    assert.deepEqual(await store.list(), []);
    assert.equal(await store.get('work'), undefined);
  });
});

test('package store rejects invalid names and empty mappings', async () => {
  await withPackageStore(async (store) => {
    await assert.rejects(store.save('../escape', { supabase: 'work' }));
    await assert.rejects(store.save('work', {}));
    await assert.rejects(store.save('work', { supabase: '../escape' }));
    await store.save('work', { supabase: 'work' });
    await assert.rejects(store.get('../escape'));
  });
});
