import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ToolAdapter } from '../adapters/base.js';
import { runRemove, type RemoveUI } from './remove.js';

function fakeAdapter(name: string, profiles: string[], active: string | undefined) {
  const removed: string[] = [];
  const adapter = {
    name,
    detect: () => true,
    hasAuthentication: async () => true,
    login: async () => {},
    saveProfile: async () => {},
    activateProfile: async () => {},
    getCurrentIdentity: async () => undefined,
    getCredentialDiagnostic: async () => ({}),
    verify: async () => ({ ok: true, message: 'ok' }),
    getVersion: async () => '1.0.0',
    listProfiles: async () => profiles,
    getCurrentProfile: async () => active,
    removeProfile: async (profile: string) => { removed.push(profile); },
  } satisfies ToolAdapter;
  return { adapter, removed };
}
function fakeUI(choices: string[]) {
  const menus: { message: string; options: { value: string; label?: string }[] }[] = [];
  const ui: RemoveUI = {
    select: async ({ message, options }) => { menus.push({ message, options }); return choices.shift() ?? Symbol('cancel'); },
    isCancel: (value) => typeof value === 'symbol',
  };
  return { ui, menus };
}

test('remove prompts for tool and profile, showing active profile', async () => {
  const supabase = fakeAdapter('supabase', ['work', 'personal'], 'work');
  const vercel = fakeAdapter('vercel', ['main'], 'main');
  const { ui, menus } = fakeUI(['supabase', 'work']);
  await runRemove([supabase.adapter, vercel.adapter], undefined, undefined, ui);
  assert.deepEqual(menus.map(({ message }) => message), ['Choose a CLI tool', 'Select supabase profile to remove']);
  assert.deepEqual(menus[1]?.options.map(({ label }) => label), ['work (active)', 'personal']);
  assert.deepEqual(supabase.removed, ['work']);
  assert.deepEqual(vercel.removed, []);
});

test('remove tool-only prompts for profile and direct invocation skips selection', async () => {
  const supabase = fakeAdapter('supabase', ['work', 'personal'], 'work');
  const { ui, menus } = fakeUI(['personal']);
  await runRemove([supabase.adapter], 'supabase', undefined, ui);
  assert.equal(menus.length, 1);
  assert.deepEqual(supabase.removed, ['personal']);

  const direct = fakeAdapter('supabase', ['work'], 'work');
  const directUI = fakeUI([]);
  await runRemove([direct.adapter], 'supabase', 'work', directUI.ui);
  assert.deepEqual(directUI.menus, []);
  assert.deepEqual(direct.removed, ['work']);
});
