import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { ProfileStore } from '../lib/store.js';
import { firstCliErrorLine, spawnCli, type CredentialDiagnostic, type ToolAdapter, type VerificationResult } from './base.js';

const PROFILE_NAME = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;

export function parseWranglerProfiles(output: string): string[] {
  const lines = output.replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, '').split(/\r?\n/);
  const profiles = new Set<string>();
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || /^(profiles?|directories|bindings?|name|wrangler\b|authentication\b|no\b|─+|┌|└|├|┬|┴|┼)/i.test(trimmed) || /wrangler login|run .*get started/i.test(trimmed)) continue;
    const candidate = trimmed.replace(/^[*✓✔●○•\s]+/, '').split(/\s{2,}|\s+→\s+|\s+->\s+/)[0]?.trim();
    if (candidate && PROFILE_NAME.test(candidate) && !/^(active|default profile|none)$/i.test(candidate)) profiles.add(candidate);
  }
  return [...profiles].sort((a, b) => a.localeCompare(b));
}

export class CloudflareAdapter implements ToolAdapter {
  readonly name = 'cloudflare';
  private readonly executable = 'wrangler';
  private readonly require = createRequire(import.meta.url);
  private readonly store = new ProfileStore();

  private run(args: string[], options: any = {}): any {
    try {
      const packagePath = this.require.resolve('wrangler/package.json');
      const cliPath = join(dirname(packagePath), 'bin', 'wrangler.js');
      return spawnSync(process.execPath, [cliPath, ...args], options);
    } catch {
      return spawnCli(this.executable, args, options);
    }
  }
  detect(): boolean { return this.run(['--version'], { stdio: 'ignore' }).status === 0; }
  async hasAuthentication(): Promise<boolean> { return (await this.listProfiles()).length > 0 || (await this.verify()).ok; }
  async login(): Promise<void> {
    const result = this.run(['login'], { stdio: 'inherit' });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error(`Cloudflare login exited with code ${result.status ?? 'unknown'}`);
  }
  async loginProfile(profileName: string): Promise<void> { await this.reauthenticateProfile(profileName); }
  async reauthenticateProfile(profileName: string): Promise<void> {
    const result = this.run(['auth', 'create', profileName], { stdio: 'inherit' });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error(`Could not create Cloudflare profile "${profileName}" (exit code ${result.status ?? 'unknown'}). Update the Cloudflare CLI if profile management is unsupported.`);
  }
  detectedProfilePrompt(profileName: string): string {
    return `An active Cloudflare session was detected, but it is not a named profile. Create profile "${profileName}" now? This starts Cloudflare authorization.`;
  }
  unprofiledAuthHint(): string { return 'Run "accounts detect" to create a named Cloudflare profile.'; }
  async saveDetectedProfile(profileName: string): Promise<void> {
    if (process.env.CLOUDFLARE_API_TOKEN || (process.env.CLOUDFLARE_API_KEY && process.env.CLOUDFLARE_EMAIL)) {
      throw new Error('Cloudflare API environment credentials override named profiles. Unset them before creating a profile.');
    }
    await this.loginProfile(profileName);
    await this.saveProfile(profileName);
  }
  private parseProfiles(output: string): string[] { return parseWranglerProfiles(output); }
  async listProfiles(): Promise<string[]> {
    const result = this.run(['auth', 'list'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    const nativeProfiles = result.status === 0 ? this.parseProfiles(result.stdout || '') : [];
    const saved = await this.store.list(this.name);
    return [...new Set([...nativeProfiles, ...saved])].sort((a, b) => a.localeCompare(b));
  }
  async saveProfile(profileName: string): Promise<void> {
    if (!(await this.listProfiles()).includes(profileName)) throw new Error(`Cloudflare profile "${profileName}" was not found. Create it with "accounts new cloudflare".`);
    if (process.env.CLOUDFLARE_API_TOKEN || (process.env.CLOUDFLARE_API_KEY && process.env.CLOUDFLARE_EMAIL)) throw new Error('Cloudflare API environment credentials override named profiles. Unset them before saving a profile.');
    await this.store.save(this.name, profileName, Buffer.alloc(0));
    await this.activateProfile(profileName);
  }
  async activateProfile(profileName: string): Promise<void> {
    if (!(await this.listProfiles()).includes(profileName)) throw new Error(`Cloudflare profile "${profileName}" was not found. Create it with "accounts new cloudflare".`);
    if (process.env.CLOUDFLARE_API_TOKEN) throw new Error('CLOUDFLARE_API_TOKEN overrides Cloudflare profiles. Unset it before switching.');
    const result = this.run(['auth', 'activate', profileName], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error(firstCliErrorLine(result.stderr || '', result.stdout || '', `Cloudflare profile activation failed with code ${result.status ?? 'unknown'}`));
    await this.store.setActive(this.name, profileName);
  }
  switchHint(profileName: string): string { return `Cloudflare profile "${profileName}" is active for the current directory and its descendants.`; }
  async getCurrentProfile(): Promise<string | undefined> {
    const active = await this.store.getActive(this.name);
    return active && (await this.listProfiles()).includes(active) ? active : undefined;
  }
  async removeProfile(profileName: string): Promise<void> {
    const result = this.run(['auth', 'delete', profileName], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error(firstCliErrorLine(result.stderr || '', result.stdout || '', `Cloudflare profile removal failed with code ${result.status ?? 'unknown'}`));
    await this.store.remove(this.name, profileName);
    if (await this.store.getActive(this.name) === profileName) await this.store.setActive(this.name, undefined);
  }
  async getCurrentIdentity(): Promise<string | undefined> {
    const result = this.run(['whoami'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return result.status === 0 ? result.stdout.trim().split(/\r?\n/).filter(Boolean).at(-1) : undefined;
  }
  async getCredentialDiagnostic(): Promise<CredentialDiagnostic> {
    const active = await this.getCurrentProfile();
    if (process.env.CLOUDFLARE_API_TOKEN) return { source: 'CLOUDFLARE_API_TOKEN', warning: 'CLOUDFLARE_API_TOKEN overrides Cloudflare profiles.' };
    if (process.env.CLOUDFLARE_API_KEY && process.env.CLOUDFLARE_EMAIL) return { source: 'CLOUDFLARE_API_KEY + CLOUDFLARE_EMAIL', warning: 'Cloudflare API key environment variables override named profiles.' };
    return { source: active ? `Cloudflare CLI profile (${active})` : 'Cloudflare CLI profile store' };
  }
  async verify(): Promise<VerificationResult> {
    const result = this.run(['whoami'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    if (result.error) return { ok: false, message: result.error.message };
    if (result.status === 0) {
      const identity = (result.stdout || '').trim().split(/\r?\n/).filter(Boolean).at(-1);
      return { ok: true, identity, message: identity ? `Authenticated with Cloudflare as ${identity}` : 'Cloudflare authentication check succeeded.' };
    }
    return { ok: false, message: firstCliErrorLine(result.stderr || '', result.stdout || '', `Cloudflare authentication check failed with code ${result.status ?? 'unknown'}`) };
  }
  async getVersion(): Promise<string | undefined> {
    const result = this.run(['--version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return result.status === 0 ? result.stdout.trim().split(/\r?\n/)[0] : undefined;
  }
}
