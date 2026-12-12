import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ToolAdapter } from '../adapters/base.js';
import { renderStatus } from './status.js';

function adapter(name: string, profiles: string[], active: string | undefined, source: string, installed = true) {
  return {
    name,
    detect: () => installed,
    hasAuthentication: async () => true,
    unprofiledAuthHint: name === 'cloudflare' ? () => 'Run "accounts detect" to create a named Cloudflare profile.' : undefined,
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

test('uninstalled tools only show the not-installed label', async () => {
  const lines: string[] = [];
  await renderStatus([adapter('aws', [], undefined, 'not found', false) as ToolAdapter], (line) => lines.push(line));
  const output = lines.join('\n');
  assert.match(output, /Aws \(not installed\)/);
  assert.doesNotMatch(output, /CLI not found on PATH|accounts new aws|Credential storage: not found/);
});

test('Cloudflare status uses accurate named-profile setup guidance', async () => {
  const lines: string[] = [];
  await renderStatus([adapter('cloudflare', [], undefined, 'Cloudflare CLI profile store') as ToolAdapter], (line) => lines.push(line));
  const output = lines.join('\n');
  assert.match(output, /Signed in; no saved profiles\. Run "accounts detect" to create a named Cloudflare profile\./);
  assert.doesNotMatch(output, /Wrangler/i);
});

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
  assert.match(output, /Credential storage: Cloudflare CLI profile/);
  assert.match(output, /Credential storage: AWS named profile/);
  assert.match(output, /Run "accounts switch" to change active profile or "accounts new" to add one/);
  assert.equal(output.includes('/path/to/auth.json'), false);
});
