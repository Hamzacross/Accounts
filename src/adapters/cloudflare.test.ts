import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CloudflareAdapter, parseWranglerProfiles } from './cloudflare.js';

test('default-session detection explains named Cloudflare profile creation without exposing implementation details', () => {
  const prompt = new CloudflareAdapter().detectedProfilePrompt('main');
  assert.match(prompt, /Cloudflare session/);
  assert.match(prompt, /Create profile "main"/);
  assert.doesNotMatch(prompt, /wrangler/i);
});

test('bundled Cloudflare CLI is executable through the adapter', async () => {
  const adapter = new CloudflareAdapter();
  assert.equal(adapter.detect(), true);
  assert.match(await adapter.getVersion() ?? '', /^4\./);
  assert.deepEqual(await adapter.listProfiles(), []);
});

test('Wrangler profile parser extracts names and ignores headings, bindings, and paths', () => {
  const output = `Wrangler authentication profiles\n\nProfiles\n  ● work  /projects/work\n  ○ client-a  /projects/client-a\n  default\n`;
  assert.deepEqual(parseWranglerProfiles(output), ['client-a', 'default', 'work']);
});

test('Wrangler profile parser handles the real no-profiles response without inventing a profile', () => {
  const output = ` ⛅️ wrangler 4.173.1\n────────────────────\n▲ [WARNING] auth list is experimental\n\nNo profiles found. Run wrangler login to get started.`;
  assert.deepEqual(parseWranglerProfiles(output), []);
});

test('Wrangler profile parser strips ANSI codes and rejects unsafe names', () => {
  const output = '\u001b[32m  ✔ valid_name\u001b[0m\n  ../outside\n  no profiles found';
  assert.deepEqual(parseWranglerProfiles(output), ['valid_name']);
});
