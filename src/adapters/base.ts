import { spawnSync } from 'node:child_process';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { ProfileStore } from '../lib/store.js';

export interface VerificationResult { ok: boolean; identity?: string; message: string }
export interface CredentialDiagnostic { source?: string; maskedToken?: string; warning?: string }
export interface ToolAdapter {
  readonly name: string;
  detect(): boolean;
  hasAuthentication(): Promise<boolean>;
  detectedProfilePrompt?(profileName: string): string;
  unprofiledAuthHint?(): string;
  saveDetectedProfile?(profileName: string): Promise<void>;
  login(): Promise<void>;
  loginProfile?(profileName: string): Promise<void>;
  reauthenticateProfile?(profileName: string): Promise<void>;
  saveProfile(profileName: string): Promise<void>;
  activateProfile(profileName: string): Promise<void>;
  switchHint?(profileName: string): string;
  getCurrentIdentity(): Promise<string | undefined>;
  getCredentialDiagnostic(): Promise<CredentialDiagnostic>;
  verify(): Promise<VerificationResult>;
  getVersion(): Promise<string | undefined>;
  listProfiles(): Promise<string[]>;
  getCurrentProfile(): Promise<string | undefined>;
  removeProfile(profileName: string): Promise<void>;
}
export function maskSecret(secret: string): string { return secret.length <= 4 ? '••••' : `••••${secret.slice(-4)}`; }
export function firstCliErrorLine(stderr: string, stdout: string, fallback: string): string {
  const output = `${stderr}\n${stdout}`.replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, '');
  const lines = output.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const meaningful = lines.filter((line) => !/^Vercel CLI \d/i.test(line));
  return meaningful.find((line) => /logged out|not logged in|unauthori[sz]ed|invalid|expired|revoked|authentication|login required|token|forbidden|\b40[13]\b/i.test(line)) || meaningful[0] || lines[0] || fallback;
}
export function spawnCli(executable: string, args: string[], options: any = {}) {
  if (process.platform !== 'win32') return spawnSync(executable, args, options);
  // Native CLIs installed by npm commonly resolve to .cmd shims on Windows.
  // Invoke cmd.exe explicitly without Node's deprecated shell:true argument handling.
  // Callers pass only fixed, adapter-defined executables and arguments.
  const command = [executable, ...args].join(' ');
  return spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', command], options);
}

export abstract class FileStateAdapter implements ToolAdapter {
  abstract readonly name: string;
  protected abstract readonly executable: string;
  protected abstract readonly loginArgs: string[];
  protected abstract statePath(): string;
  protected readonly store = new ProfileStore();
  detect(): boolean {
    const result = spawnSync(process.platform === 'win32' ? 'where.exe' : 'which', [this.executable], { stdio: 'ignore' });
    return result.status === 0;
  }
  async hasAuthentication(): Promise<boolean> { return Boolean((await this.exportState())?.length); }
  async login(): Promise<void> {
    const result = spawnCli(this.executable, this.loginArgs, { stdio: 'inherit' });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error(`${this.executable} login exited with code ${result.status ?? 'unknown'}`);
  }
  async saveProfile(profileName: string): Promise<void> {
    const state = await this.exportState();
    if (!state?.length) throw new Error(`No authentication state found for ${this.name}. Login first.`);
    await this.store.save(this.name, profileName, state); await this.store.setActive(this.name, profileName);
  }
  async activateProfile(profileName: string): Promise<void> {
    const state = await this.store.read(this.name, profileName);
    if (!state) throw new Error(`Profile "${profileName}" does not exist for ${this.name}.`);
    await this.importState(state); await this.store.setActive(this.name, profileName);
  }
  async listProfiles(): Promise<string[]> { return this.store.list(this.name); }
  async getCurrentProfile(): Promise<string | undefined> { return this.store.getActive(this.name); }
  async removeProfile(profileName: string): Promise<void> {
    await this.store.remove(this.name, profileName);
    if (await this.store.getActive(this.name) === profileName) await this.store.setActive(this.name, undefined);
  }
  async getCurrentIdentity(): Promise<string | undefined> { return undefined; }
  async getVersion(): Promise<string | undefined> {
    const result = spawnCli(this.executable, ['--version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return result.status === 0 ? result.stdout.trim().split(/\r?\n/)[0] : undefined;
  }
  async getCredentialDiagnostic(): Promise<CredentialDiagnostic> {
    const state = await this.exportState();
    return state ? { source: this.statePath(), maskedToken: maskSecret(state.toString('utf8').trim()) } : {};
  }
  async verify(): Promise<VerificationResult> {
    const identity = await this.getCurrentIdentity();
    return identity ? { ok: true, identity, message: `Authenticated as ${identity}` } : { ok: false, message: 'Identity check failed.' };
  }
  protected async exportState(): Promise<Buffer | undefined> {
    const fs = await import('node:fs/promises');
    try { return await fs.readFile(this.statePath()); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw error; }
  }
  protected async importState(state: Buffer): Promise<void> {
    const fs = await import('node:fs/promises'); const target = this.statePath();
    try { const previous = await fs.readFile(target); await this.backupCredential(target, previous); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    await fs.mkdir(dirname(target), { recursive: true, mode: 0o700 });
    await fs.writeFile(target, state, { mode: 0o600 });
  }
  protected async backupCredential(source: string, state: Buffer): Promise<string> { return this.store.backup(this.name, source, state); }
  protected homePath(...parts: string[]): string { return join(homedir(), ...parts); }
}
