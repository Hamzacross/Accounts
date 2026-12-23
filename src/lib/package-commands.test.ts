import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ToolAdapter } from '../adapters/base.js';
import { PackageStore } from './packages.js';
import { runPackageEdit, runPackageList, runPackageNew, runPackageRemove, runPackageSwitch, type PackageUI } from './package-commands.js';

function fakeAdapter(name: string, profiles: string[], active: string | undefined) {
  return {
    name,
    detect: () => true,
    hasAuthentication: async () => profiles.length > 0,
    login: async () => {},
    saveProfile: async () => {},
    activateProfile: async () => {},
    getCurrentIdentity: async () => undefined,
    getCredentialDiagnostic: async () => ({}),
    verify: async () => ({ ok: true, message: 'ok' }),
    getVersion: async () => '1.0.0',
    listProfiles: async () => profiles,
    getCurrentProfile: async () => active,
    removeProfile: async () => {},
  } satisfies ToolAdapter;
}

function fakeUI(input: { text?: string[]; select?: string[]; multiselect?: string[][] }) {
  const texts: { message: string }[] = [];
  const selects: { message: string; options: { value: string; label?: string }[]; initialValue?: string }[] = [];
  const multiselects: { message: string; options: { value: string; label?: string }[]; initialValues?: string[] }[] = [];
  const textAnswers = [...(input.text ?? [])];
  const selectAnswers = [...(input.select ?? [])];
  const multiAnswers = [...(input.multiselect ?? [])];
  const ui: PackageUI = {
    text: async (options) => { texts.push({ message: options.message }); return textAnswers.shift() ?? Symbol('cancel'); },
    select: async (options) => { selects.push({ message: options.message, options: options.options, ...(options.initialValue ? { initialValue: options.initialValue } : {}) }); return selectAnswers.shift() ?? Symbol('cancel'); },
    multiselect: async (options) => { multiselects.push({ message: options.message, options: options.options, ...(options.initialValues ? { initialValues: options.initialValues } : {}) }); return multiAnswers.shift() ?? Symbol('cancel'); },
    isCancel: (value) => typeof value === 'symbol',
  };
  return { ui, texts, selects, multiselects };
}

async function withPackageStore(run: (store: PackageStore) => Promise<void>): Promise<void> {
  const previous = process.env.ACCOUNTS_HOME;
  const root = await mkdtemp(join(tmpdir(), 'accounts-package-command-test-'));
  process.env.ACCOUNTS_HOME = root;
  try { await run(new PackageStore()); }
  finally {
    if (previous === undefined) delete process.env.ACCOUNTS_HOME;
    else process.env.ACCOUNTS_HOME = previous;
    await rm(root, { recursive: true, force: true });
  }
}

test('package new asks for tools and profiles, then saves the package', async () => {
  await withPackageStore(async (store) => {
    const supabase = fakeAdapter('supabase', ['work', 'personal'], 'work');
    const vercel = fakeAdapter('vercel', ['Main'], 'Main');
    const cloudflare = fakeAdapter('cloudflare', [], undefined);
    const { ui, multiselects, selects } = fakeUI({ multiselect: [['supabase', 'vercel']], select: ['work'] });
    await runPackageNew([supabase, vercel, cloudflare], store, 'work', ui);
    assert.deepEqual(await store.get('work'), { supabase: 'work', vercel: 'Main' });
    assert.equal(multiselects[0]?.message, 'Select tools for package "work"');
    assert.deepEqual(multiselects[0]?.options.map((option) => option.value), ['supabase', 'vercel']);
    assert.equal(selects.length, 1);
    assert.equal(selects[0]?.message, 'Select supabase profile for package "work"');
    assert.deepEqual(selects[0]?.options.map((option) => option.label), ['work (active)', 'personal']);
  });
});

test('package new prompts for a name and rejects duplicates', async () => {
  await withPackageStore(async (store) => {
    const supabase = fakeAdapter('supabase', ['work'], 'work');
    const { ui, texts } = fakeUI({ text: ['client'], multiselect: [['supabase']] });
    await runPackageNew([supabase], store, undefined, ui);
    assert.equal(texts[0]?.message, 'Name this package');
    assert.deepEqual(await store.get('client'), { supabase: 'work' });
    await assert.rejects(runPackageNew([supabase], store, 'client', fakeUI({}).ui), /already exists/);
  });
});

test('package edit preselects the existing tools and profiles', async () => {
  await withPackageStore(async (store) => {
    await store.save('work', { supabase: 'personal', vercel: 'Main' });
    const supabase = fakeAdapter('supabase', ['work', 'personal'], 'work');
    const vercel = fakeAdapter('vercel', ['Main'], 'Main');
    const { ui, multiselects, selects } = fakeUI({ multiselect: [['supabase', 'vercel']], select: ['work'] });
    await runPackageEdit([supabase, vercel], store, 'work', ui);
    assert.deepEqual(multiselects[0]?.initialValues, ['supabase', 'vercel']);
    assert.equal(selects[0]?.message, 'Select supabase profile for package "work"');
    assert.equal(selects[0]?.initialValue, 'personal');
    assert.deepEqual(await store.get('work'), { supabase: 'work', vercel: 'Main' });
  });
});

test('package list shows mappings and flags profiles that no longer exist', async () => {
  await withPackageStore(async (store) => {
    await store.save('work', { supabase: 'work', vercel: 'Main' });
    await store.save('broken', { supabase: 'gone' });
    const lines: string[] = [];
    await runPackageList([
      fakeAdapter('supabase', ['work', 'personal'], 'work'),
      fakeAdapter('vercel', ['Main'], 'Main'),
    ], store, (line) => lines.push(line));
    assert.deepEqual(lines, ['broken: supabase=gone (missing)', 'work: supabase=work, vercel=Main']);
  });
});

test('package remove prompts for a package when the name is omitted', async () => {
  await withPackageStore(async (store) => {
    await store.save('work', { supabase: 'work' });
    const { ui, selects } = fakeUI({ select: ['work'] });
    await runPackageRemove(store, undefined, ui);
    assert.equal(selects[0]?.message, 'Select package to remove');
    assert.equal(await store.get('work'), undefined);
  });
});

test('package switch switches every selected tool and profile in adapter order', async () => {
  await withPackageStore(async (store) => {
    await store.save('work', { cloudflare: 'main', supabase: 'personal', vercel: 'Main' });
    const calls: string[] = [];
    const adapters = [
      fakeAdapter('supabase', ['work', 'personal'], 'work'),
      fakeAdapter('vercel', ['Main'], 'Main'),
      fakeAdapter('cloudflare', ['main'], 'main'),
    ];
    await runPackageSwitch(adapters, store, 'work', fakeUI({}).ui, async (adapter, profile) => { calls.push(`${adapter.name}:${profile}`); return true; });
    assert.deepEqual(calls, ['supabase:personal', 'vercel:Main', 'cloudflare:main']);
  });
});

test('package switch validates every profile before changing any tool', async () => {
  await withPackageStore(async (store) => {
    await store.save('work', { supabase: 'work', vercel: 'Gone' });
    let calls = 0;
    await assert.rejects(
      runPackageSwitch([fakeAdapter('supabase', ['work'], 'work'), fakeAdapter('vercel', ['Main'], 'Main')], store, 'work', fakeUI({}).ui, async () => { calls += 1; return true; }),
      /references missing vercel profile "Gone"/,
    );
    assert.equal(calls, 0);
  });
});

test('package switch prompts for a package when the name is omitted and reports failures', async () => {
  await withPackageStore(async (store) => {
    await store.save('work', { supabase: 'work' });
    const { ui, selects } = fakeUI({ select: ['work'] });
    const previousExitCode = process.exitCode;
    try {
      await runPackageSwitch([fakeAdapter('supabase', ['work'], 'work')], store, undefined, ui, async () => false);
      assert.equal(selects[0]?.message, 'Select package to switch');
      assert.equal(process.exitCode, 1);
    } finally { process.exitCode = previousExitCode; }
  });
});
