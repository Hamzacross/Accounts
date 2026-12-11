import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ToolAdapter } from '../adapters/base.js';
import { renderStatus } from './status.js';

function adapter(name: string, profiles: string[], active: string | undefined, source: string) {
  return {
    name,
    detect: () => true,
    hasAuthentication: async () => true,
    login: async () => {},
    saveProfile: async () => {},
    activateProfile: async () => {},
    getCurrentIdentity: async () => undefined,
    getCredentialDiagnostic: async () => ({ source }),
    verify: async () => ({ ok: true, message: 'ok' }),
    getVersion: async () => 'v2.115.0',
    listProfiles: async () => profiles,
    getCurrentProfile: async () => active,
    removeProfile: async () => {},
  } satisfies ToolAdapter;
}

test('status shows versions, active/inactive profiles, normalized storage and footer hint', async () => {
  const lines: string[] = [];
  await renderStatus([
    adapter('supabase', ['work', 'personal'], 'work', 'Windows Credential Manager (Supabase CLI)') as ToolAdapter,
    adapter('vercel', ['main'], 'main', '/path/to/auth.json') as ToolAdapter,
    adapter('cloudflare', ['client'], 'client', 'Wrangler native profile (client)') as ToolAdapter,
    adapter('aws', ['work'], 'work', 'AWS named profile (work)') as ToolAdapter,
  ], (line) => lines.push(line));
  const output = lines.join('\n');
  assert.match(output, /Supabase \(v2\.115\.0\)/);
  assert.match(output, /● work \(active\)/);
  assert.match(output, /○ personal/);
  assert.match(output, /Credential storage: Windows Credential Manager/);
  assert.match(output, /Credential storage: auth\.json/);
  assert.match(output, /Credential storage: Wrangler native auth profile/);
  assert.match(output, /Credential storage: AWS named profile/);
  assert.match(output, /Run "accounts switch" to change active profile or "accounts new" to add one/);
  assert.equal(output.includes('/path/to/auth.json'), false);
});
