import { test } from 'node:test';
import assert from 'node:assert/strict';
import { firstCliErrorLine } from '../adapters/base.js';
import type { ToolAdapter } from '../adapters/base.js';
import { looksLikeExpiredCredential, runSwitch, type SwitchUI } from './switch.js';

function mockAdapter(name: string, profiles: string[], active: string | undefined) {
  const calls: string[] = [];
  const adapter = {
    name,
    detect: () => true,
    hasAuthentication: async () => true,
    login: async () => { calls.push('login'); },
    saveProfile: async (profile: string) => { calls.push(`save:${profile}`); },
    activateProfile: async (profile: string) => { calls.push(`activate:${profile}`); },
    getCurrentIdentity: async () => undefined,
    getCredentialDiagnostic: async () => ({}),
    verify: async (): Promise<{ ok: boolean; identity?: string; message: string }> => { calls.push('verify'); return { ok: true, identity: `${name}-identity`, message: 'verified' }; },
    getVersion: async () => '1.0.0',
    listProfiles: async () => profiles,
    getCurrentProfile: async () => active,
    removeProfile: async () => {},
  } satisfies ToolAdapter;
  return { adapter, calls };
}

function fakeUI(choices: string[], confirmations: boolean[] = []) {
  const selectedMenus: { message: string; options: { value: string; label?: string }[] }[] = [];
  const confirmMessages: string[] = [];
  const spinnerCalls: string[] = [];
  const ui: SwitchUI = {
    select: async ({ message, options }) => {
      selectedMenus.push({ message, options });
      const choice = choices.shift();
      if (!choice) throw new Error('No test choice available.');
      return choice;
    },
    isCancel: (value) => typeof value === 'symbol',
    confirm: async ({ message }) => { confirmMessages.push(message); return confirmations.shift() ?? false; },
    spinner: () => ({
      start: (message) => { spinnerCalls.push(`start:${message}`); },
      stop: (message, code) => { spinnerCalls.push(`stop:${code ?? 0}:${message}`); },
      message: () => {},
    }),
  };
  return { ui, selectedMenus, confirmMessages, spinnerCalls };
}

test('top-level switch prompts for a tool and active-marked profile, then verifies under a spinner', async () => {
  const supabase = mockAdapter('supabase', ['main', 'work'], 'work');
  const vercel = mockAdapter('vercel', ['personal'], 'personal');
  const { ui, selectedMenus, spinnerCalls } = fakeUI(['supabase', 'main']);

  await runSwitch([supabase.adapter, vercel.adapter], undefined, undefined, false, ui);

  assert.deepEqual(selectedMenus.map((menu) => menu.message), ['Choose a CLI tool to switch', 'Select supabase profile']);
  assert.deepEqual(selectedMenus[0]?.options.map((option) => option.label), ['supabase (active: work)', 'vercel (active: personal)']);
  assert.deepEqual(selectedMenus[1]?.options.map((option) => option.label), ['main', 'work (active)']);
  assert.deepEqual(supabase.calls, ['activate:main', 'verify']);
  assert.deepEqual(spinnerCalls, [
    'start:Switching supabase to main and verifying session...',
    'stop:0:Switched supabase to "main" — verified active session (supabase-identity).',
  ]);
  assert.deepEqual(vercel.calls, []);
});

test('tool-only switch prompts for a profile and direct tool/profile switch skips prompts', async () => {
  const supabase = mockAdapter('supabase', ['main', 'work'], 'work');
  const { ui, selectedMenus, spinnerCalls } = fakeUI(['main']);
  await runSwitch([supabase.adapter], 'supabase', undefined, false, ui);
  assert.deepEqual(selectedMenus.map((menu) => menu.message), ['Select supabase profile']);
  assert.deepEqual(supabase.calls, ['activate:main', 'verify']);
  assert.equal(spinnerCalls[0], 'start:Switching supabase to main and verifying session...');

  const direct = mockAdapter('supabase', ['main', 'work'], 'work');
  const noPrompt = fakeUI([]);
  await runSwitch([direct.adapter], 'supabase', 'main', false, noPrompt.ui);
  assert.deepEqual(noPrompt.selectedMenus, []);
  assert.deepEqual(direct.calls, ['activate:main', 'verify']);
});

test('--auto switches to the other saved profile through the same spinner and verification path', async () => {
  const supabase = mockAdapter('supabase', ['main', 'work'], 'main');
  const { ui, selectedMenus, spinnerCalls } = fakeUI([]);
  await runSwitch([supabase.adapter], 'supabase', undefined, true, ui);
  assert.deepEqual(selectedMenus, []);
  assert.deepEqual(supabase.calls, ['activate:work', 'verify']);
  assert.equal(spinnerCalls[0], 'start:Switching supabase to work and verifying session...');
  assert.match(spinnerCalls[1] ?? '', /Switched supabase to "work" — verified active session/);
});

test('expired-token verification prompts once, relogs, replaces the saved profile, and verifies again', async () => {
  const supabase = mockAdapter('supabase', ['work'], 'work');
  const { ui, confirmMessages, spinnerCalls } = fakeUI([], [true]);
  const previousExitCode = process.exitCode;
  let attempts = 0;
  supabase.adapter.verify = async () => {
    supabase.calls.push('verify');
    attempts += 1;
    return attempts === 1
      ? { ok: false, message: '> Logged out.' }
      : { ok: true, identity: 'fresh-session', message: 'verified' };
  };
  try {
    await runSwitch([supabase.adapter], 'supabase', 'work', false, ui);
    assert.deepEqual(supabase.calls, ['activate:work', 'verify', 'login', 'save:work', 'verify']);
    assert.deepEqual(confirmMessages, ["Saved token for 'work' appears expired or invalid. Re-authenticate 'work' now?"]);
    assert.ok(spinnerCalls.includes('stop:2:Switched to "work", but verification failed: > Logged out.'));
    assert.match(spinnerCalls.at(-1) ?? '', /Re-authenticated supabase profile "work" — verified active session/);
    assert.equal(process.exitCode, previousExitCode);
  } finally { process.exitCode = previousExitCode; }
});

test('non-auth verification errors are shown verbatim without offering re-authentication', async () => {
  const vercel = mockAdapter('vercel', ['personal'], 'personal');
  const { ui, confirmMessages, spinnerCalls } = fakeUI([]);
  const previousExitCode = process.exitCode;
  vercel.adapter.verify = async () => ({ ok: false, message: 'request timed out' });
  try {
    await runSwitch([vercel.adapter], 'vercel', 'personal', false, ui);
    assert.deepEqual(confirmMessages, []);
    assert.ok(spinnerCalls.includes('stop:2:Switched to "personal", but verification failed: request timed out'));
    assert.equal(process.exitCode, 1);
  } finally { process.exitCode = previousExitCode; }
});

test('CLI error extraction skips the Vercel version banner and retains the actual logout message', () => {
  assert.equal(firstCliErrorLine('Vercel CLI 65.9.0 (Node.js 26.6.0)', '> Logged out.\n> Run vercel login.', 'fallback'), '> Logged out.');
});

test('expiration matcher recognizes invalid Vercel tokens and other auth failures but ignores unrelated errors', () => {
  assert.equal(looksLikeExpiredCredential('> Logged out.'), true);
  assert.equal(looksLikeExpiredCredential('Invalid JWT: token expired'), true);
  assert.equal(looksLikeExpiredCredential('The specified token is not valid. Use `vercel login` to generate a new token.'), true);
  assert.equal(looksLikeExpiredCredential('Could not connect to the service'), false);
});

test('invalid Vercel profile token prompts for re-authentication and refreshes that profile', async () => {
  const vercel = mockAdapter('vercel', ['M.Medhat', 'Main'], 'Main');
  const { ui, confirmMessages, spinnerCalls } = fakeUI([], [true]);
  const previousExitCode = process.exitCode;
  let attempts = 0;
  vercel.adapter.verify = async () => {
    vercel.calls.push('verify');
    attempts += 1;
    return attempts === 1
      ? { ok: false, message: 'The specified token is not valid. Use `vercel login` to generate a new token.' }
      : { ok: true, identity: 'refreshed-account', message: 'verified' };
  };
  try {
    await runSwitch([vercel.adapter], 'vercel', 'M.Medhat', false, ui);
    assert.deepEqual(vercel.calls, ['activate:M.Medhat', 'verify', 'login', 'save:M.Medhat', 'verify']);
    assert.deepEqual(confirmMessages, ["Saved token for 'M.Medhat' appears expired or invalid. Re-authenticate 'M.Medhat' now?"]);
    assert.match(spinnerCalls.at(-1) ?? '', /Re-authenticated vercel profile "M\.Medhat" — verified active session/);
    assert.equal(process.exitCode, previousExitCode);
  } finally { process.exitCode = previousExitCode; }
});

test('tool selection excludes tools with no saved profiles', async () => {
  const empty = mockAdapter('empty', [], undefined);
  const vercel = mockAdapter('vercel', ['main'], 'main');
  const { ui, selectedMenus } = fakeUI(['vercel', 'main']);
  await runSwitch([empty.adapter, vercel.adapter], undefined, undefined, false, ui);
  assert.deepEqual(selectedMenus[0]?.options.map((option) => option.value), ['vercel']);
});
