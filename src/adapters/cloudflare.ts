import { ProfileStore } from '../lib/store.js';
import { firstCliErrorLine, spawnCli, type CredentialDiagnostic, type ToolAdapter, type VerificationResult } from './base.js';

const PROFILE_NAME = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;

export function parseWranglerProfiles(output: string): string[] {
  const lines = output.replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, '').split(/\r?\n/);
  const profiles = new Set<string>();
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || /^(profiles?|directories|bindings?|name|wrangler\b|authentication\b|no\b|─+|┌|└|├|┬|┴|┼)/i.test(trimmed)) continue;
    const candidate = trimmed.replace(/^[*✓✔●○•\s]+/, '').split(/\s{2,}|\s+→\s+|\s+->\s+/)[0]?.trim();
    if (candidate && PROFILE_NAME.test(candidate) && !/^(active|default profile|none)$/i.test(candidate)) profiles.add(candidate);
  }
  return [...profiles].sort((a, b) => a.localeCompare(b));
}

export class CloudflareAdapter implements ToolAdapter {
  readonly name = 'cloudflare';
  private readonly executable = 'wrangler';
  private readonly store = new ProfileStore();

  detect(): boolean { return spawnCli(this.executable, ['--version'], { stdio: 'ignore' }).status === 0; }
  async hasAuthentication(): Promise<boolean> { return (await this.listProfiles()).length > 0 || (await this.verify()).ok; }
  async login(): Promise<void> {
    const result = spawnCli(this.executable, ['login'], { stdio: 'inherit' });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error(`wrangler login exited with code ${result.status ?? 'unknown'}`);
  }
  async loginProfile(profileName: string): Promise<void> { await this.reauthenticateProfile(profileName); }
  async reauthenticateProfile(profileName: string): Promise<void> {
    const result = spawnCli(this.executable, ['auth', 'create', profileName], { stdio: 'inherit' });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error(`wrangler auth create ${profileName} exited with code ${result.status ?? 'unknown'}. Update Wrangler if auth profiles are unsupported.`);
  }
  private parseProfiles(output: string): string[] { return parseWranglerProfiles(output); }
  async listProfiles(): Promise<string[]> {
    const result = spawnCli(this.executable, ['auth', 'list'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    const nativeProfiles = result.status === 0 ? this.parseProfiles(result.stdout || '') : [];
    const saved = await this.store.list(this.name);
    return [...new Set([...nativeProfiles, ...saved])].sort((a, b) => a.localeCompare(b));
  }
  async saveProfile(profileName: string): Promise<void> {
    if (!(await this.listProfiles()).includes(profileName)) throw new Error(`Wrangler profile "${profileName}" was not found. Create it with "wrangler auth create ${profileName}".`);
    await this.store.save(this.name, profileName, Buffer.alloc(0));
    await this.store.setActive(this.name, profileName);
  }
  async activateProfile(profileName: string): Promise<void> {
    if (!(await this.listProfiles()).includes(profileName)) throw new Error(`Wrangler profile "${profileName}" was not found. Create it with "wrangler auth create ${profileName}".`);
    if (process.env.CLOUDFLARE_API_TOKEN) throw new Error('CLOUDFLARE_API_TOKEN overrides Wrangler profiles. Unset it before switching.');
    const result = spawnCli(this.executable, ['auth', 'activate', profileName], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error(firstCliErrorLine(result.stderr || '', result.stdout || '', `wrangler auth activate failed with code ${result.status ?? 'unknown'}`));
    await this.store.setActive(this.name, profileName);
  }
  switchHint(profileName: string): string { return `Wrangler profile "${profileName}" is bound to the current directory and its descendants.`; }
  async getCurrentProfile(): Promise<string | undefined> {
    const active = await this.store.getActive(this.name);
    return active && (await this.listProfiles()).includes(active) ? active : undefined;
  }
  async removeProfile(profileName: string): Promise<void> {
    const result = spawnCli(this.executable, ['auth', 'delete', profileName], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error(firstCliErrorLine(result.stderr || '', result.stdout || '', `wrangler auth delete failed with code ${result.status ?? 'unknown'}`));
    await this.store.remove(this.name, profileName);
    if (await this.store.getActive(this.name) === profileName) await this.store.setActive(this.name, undefined);
  }
  async getCurrentIdentity(): Promise<string | undefined> {
    const result = spawnCli(this.executable, ['whoami'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return result.status === 0 ? result.stdout.trim().split(/\r?\n/).filter(Boolean).at(-1) : undefined;
  }
  async getCredentialDiagnostic(): Promise<CredentialDiagnostic> {
    const active = await this.getCurrentProfile();
    const warning = process.env.CLOUDFLARE_API_TOKEN ? 'CLOUDFLARE_API_TOKEN overrides Wrangler named profiles.' : undefined;
    return { source: active ? `Wrangler native profile (${active})` : 'Wrangler native profile store', warning };
  }
  async verify(): Promise<VerificationResult> {
    const result = spawnCli(this.executable, ['whoami'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    if (result.error) return { ok: false, message: result.error.message };
    if (result.status === 0) {
      const identity = (result.stdout || '').trim().split(/\r?\n/).filter(Boolean).at(-1);
      return { ok: true, identity, message: identity ? `Authenticated with Cloudflare as ${identity}` : 'wrangler whoami succeeded.' };
    }
    return { ok: false, message: firstCliErrorLine(result.stderr || '', result.stdout || '', `wrangler whoami exited with ${result.status ?? 'unknown'}`) };
  }
  async getVersion(): Promise<string | undefined> {
    const result = spawnCli(this.executable, ['--version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return result.status === 0 ? result.stdout.trim().split(/\r?\n/)[0] : undefined;
  }
}
