import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { promises as fs } from 'node:fs';
import { FileStateAdapter, firstCliErrorLine, maskSecret, spawnCli, type CredentialDiagnostic, type VerificationResult } from './base.js';
import { readWindowsCredentials, writeWindowsCredential } from './windows-credential.js';

type KeyringEntry = { getPassword(): string | null; setPassword(password: string): void };
type KeyringCredential = { account: string; password: string };
type KeyringModule = {
  Entry: new (service: string, account: string) => KeyringEntry;
  findCredentials?: (service: string, target?: string) => KeyringCredential[];
};
type KeyringPair = { service: string; account: string; nativeTarget: string };
type Credential = { token: string; source: string; kind: 'env' | 'file' | 'keyring'; path?: string; service?: string; account?: string; nativeTarget?: string };
const KEYRING_PAIRS: KeyringPair[] = [
  { service: 'Supabase CLI', account: 'access-token', nativeTarget: 'Supabase CLI:access-token' },
  { service: 'Supabase CLI:access-token', account: '', nativeTarget: 'Supabase CLI:access-token' },
  { service: 'Supabase CLI:access-token', account: 'access-token', nativeTarget: 'Supabase CLI:access-token' },
  { service: 'supabase', account: 'access-token', nativeTarget: 'supabase:access-token' },
  // Compatibility with earlier CLI builds/entries.
  { service: 'Supabase CLI', account: 'supabase', nativeTarget: 'Supabase CLI:supabase' },
];

export class SupabaseAdapter extends FileStateAdapter {
  readonly name = 'supabase';
  protected readonly executable = 'supabase';
  protected readonly loginArgs = ['login'];
  protected statePath(): string { return this.filePaths()[0]!; }

  private filePaths(): string[] {
    const paths = [
      ...(process.env.SUPABASE_HOME ? [join(process.env.SUPABASE_HOME, 'access-token')] : []),
      join(homedir(), '.supabase', 'access-token'),
      ...(process.env.USERPROFILE ? [join(process.env.USERPROFILE, '.supabase', 'access-token')] : []),
      ...(process.platform === 'win32' ? [join(process.env.APPDATA || join(homedir(), 'AppData', 'Roaming'), 'supabase', 'access-token')] : []),
      join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'supabase', 'access-token'),
      join(homedir(), '.config', 'supabase', 'access-token'),
    ];
    return [...new Set(paths)];
  }
  private displayPath(path: string): string {
    const home = homedir();
    if (path.toLowerCase().startsWith(home.toLowerCase())) return `~${path.slice(home.length)}`;
    const userProfile = process.env.USERPROFILE;
    if (userProfile && path.toLowerCase().startsWith(userProfile.toLowerCase())) return `%USERPROFILE%${path.slice(userProfile.length)}`;
    return path;
  }
  protected async keyring(): Promise<KeyringModule | undefined> {
    try {
      const mod = await import('@napi-rs/keyring') as unknown as KeyringModule & { default?: KeyringModule };
      return typeof mod.Entry === 'function' ? mod : mod.default;
    } catch { return undefined; }
  }
  private async readKeyring(): Promise<{ credential?: Credential; available: boolean }> {
    const mod = await this.keyring(); if (!mod) return { available: false };
    let available = false;
    for (const pair of KEYRING_PAIRS) {
      try {
        const token = new mod.Entry(pair.service, pair.account).getPassword();
        available = true;
        if (token) return { credential: this.keyringCredential(token, pair), available };
      } catch { /* Try the other supported identifier; no secret is logged. */ }
    }
    if (mod.findCredentials) {
      for (const service of [...new Set(KEYRING_PAIRS.map((pair) => pair.service))]) {
        try {
          const credentials = mod.findCredentials(service);
          available = true;
          for (const pair of KEYRING_PAIRS.filter((candidate) => candidate.service === service)) {
            const match = credentials.find((credential) => credential.account === pair.account && credential.password);
            if (match) return { credential: this.keyringCredential(match.password, pair), available };
          }
        } catch { /* Enumeration is not supported by every credential backend. */ }
      }
    }
    return { available };
  }
  private keyringCredential(token: string, pair: KeyringPair): Credential {
    return { token, kind: 'keyring', service: pair.service, account: pair.account, nativeTarget: pair.nativeTarget, source: this.keyringLabel(pair.nativeTarget) };
  }
  private keyringLabel(target: string): string {
    const backend = process.platform === 'win32' ? 'Windows Credential Manager' : process.platform === 'darwin' ? 'macOS Keychain' : 'Linux Secret Service/keyutils';
    return `${backend} (${target})`;
  }
  protected async readWindowsKeyring(): Promise<Credential | undefined> {
    if (process.platform !== 'win32') return undefined;
    try {
      const result = readWindowsCredentials([...new Set(KEYRING_PAIRS.map((pair) => pair.nativeTarget))]);
      if (!result) return undefined;
      const pair = KEYRING_PAIRS.find((candidate) => candidate.nativeTarget === result.target);
      return pair ? this.keyringCredential(result.secret, pair) : undefined;
    } catch { /* If PowerShell/native access is unavailable, continue to token files. */ }
    return undefined;
  }
  private async findCredential(): Promise<Credential | undefined> {
    const envToken = process.env.SUPABASE_ACCESS_TOKEN?.trim();
    if (envToken) return { token: envToken, kind: 'env', source: 'SUPABASE_ACCESS_TOKEN' };
    const keyring = await this.readKeyring(); if (keyring.credential) return keyring.credential;
    const windowsKeyring = await this.readWindowsKeyring(); if (windowsKeyring) return windowsKeyring;
    for (const path of this.filePaths()) {
      try {
        const token = (await fs.readFile(path, 'utf8')).trim();
        if (token) return { token, kind: 'file', path, source: this.displayPath(path) };
      } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    }
    return undefined;
  }
  async hasAuthentication(): Promise<boolean> { return Boolean(await this.findCredential()); }
  async saveProfile(profileName: string): Promise<void> {
    if (process.env.SUPABASE_ACCESS_TOKEN?.trim()) console.warn('Warning: SUPABASE_ACCESS_TOKEN overrides Supabase CLI credentials; saved profiles will not control child commands until it is unset.');
    await super.saveProfile(profileName);
  }
  protected async exportState(): Promise<Buffer | undefined> {
    const credential = await this.findCredential();
    return credential ? Buffer.concat([Buffer.from('supabase-token-v1\0'), Buffer.from(credential.token)]) : undefined;
  }
  async getCredentialDiagnostic(): Promise<CredentialDiagnostic> {
    const credential = await this.findCredential();
    const warning = process.env.SUPABASE_ACCESS_TOKEN
      ? 'SUPABASE_ACCESS_TOKEN is set and overrides stored credentials for child CLI processes. Unset it before switching.'
      : undefined;
    return credential ? { source: credential.source, maskedToken: maskSecret(credential.token), warning } : { source: 'not found', warning };
  }
  protected async importState(state: Buffer): Promise<void> {
    if (process.env.SUPABASE_ACCESS_TOKEN?.trim()) {
      throw new Error('SUPABASE_ACCESS_TOKEN is set and overrides stored credentials. Unset it before switching so native Supabase commands use the selected account.');
    }
    const token = this.decodeToken(state);
    const current = await this.findCredential();
    if (current?.kind === 'keyring') {
      await this.backupCredential(current.source, Buffer.from(current.token));
      await this.writeKeyring(token, current.service!, current.account!, current.nativeTarget);
      return;
    }
    if (current?.kind === 'file') {
      await this.writeFileToken(token, current.path!);
      return;
    }
    const keyring = await this.readKeyring();
    if (process.platform === 'win32') {
      const preferred = KEYRING_PAIRS[0]!;
      try {
        writeWindowsCredential(preferred.nativeTarget, preferred.account, token);
        return;
      } catch {
        await this.writeFileToken(token, this.filePaths()[0]!);
        return;
      }
    }
    if (keyring.available) {
      await this.writeKeyring(token, KEYRING_PAIRS[0]!.service, KEYRING_PAIRS[0]!.account, KEYRING_PAIRS[0]!.nativeTarget);
      return;
    }
    await this.writeFileToken(token, this.filePaths()[0]!);
  }
  private decodeToken(state: Buffer): string {
    const marker = Buffer.from('supabase-token-v1\0');
    if (state.subarray(0, marker.length).equals(marker)) return state.subarray(marker.length).toString();
    // Profiles created by accounts 0.1.x stored either file\0<token> or vault\0<token>.
    const legacySeparator = state.indexOf(0);
    if (legacySeparator >= 0) {
      const tag = state.subarray(0, legacySeparator).toString();
      if (tag === 'file' || tag === 'vault') return state.subarray(legacySeparator + 1).toString();
    }
    return state.toString();
  }
  private async writeFileToken(token: string, path: string): Promise<void> {
    try { const old = await fs.readFile(path); if (old.length) await this.backupCredential(path, old); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    await fs.mkdir(dirname(path), { recursive: true, mode: 0o700 });
    await fs.writeFile(path, token, { mode: 0o600 });
  }
  private async writeKeyring(token: string, service: string, account: string, nativeTarget?: string): Promise<void> {
    if (process.platform === 'win32') {
      const target = nativeTarget || `${service}:${account}`;
      try { writeWindowsCredential(target, account || target.split(':').at(-1) || 'access-token', token); }
      catch (error) { throw new Error(`Could not write Supabase Credential Manager entry (${target}): ${(error as Error).message}`); }
      return;
    }
    const mod = await this.keyring();
    if (!mod) throw new Error('The @napi-rs/keyring backend is unavailable. Install dependencies again or use a Supabase token file backend.');
    const entry = new mod.Entry(service, account);
    try { const previous = entry.getPassword(); if (previous) await this.backupCredential(this.keyringLabel(`${service}:${account}`), Buffer.from(previous)); }
    catch (error) { throw new Error(`Could not read the current Supabase keyring entry before updating it: ${(error as Error).message}`); }
    try { entry.setPassword(token); }
    catch (error) { throw new Error(`Could not update Supabase keyring entry (${service}:${account}): ${(error as Error).message}`); }
  }
  async verify(): Promise<VerificationResult> {
    const result = spawnCli(this.executable, ['projects', 'list'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    if (result.error) return { ok: false, message: result.error.message };
    if (result.status === 0) return { ok: true, message: 'supabase projects list succeeded; stored credentials were accepted.' };
    let message = firstCliErrorLine(result.stderr || '', result.stdout || '', `supabase projects list exited with ${result.status}`);
    const secret = (await this.findCredential())?.token;
    if (secret) message = message.split(secret).join(maskSecret(secret));
    if (process.env.SUPABASE_ACCESS_TOKEN) message = message.split(process.env.SUPABASE_ACCESS_TOKEN).join(maskSecret(process.env.SUPABASE_ACCESS_TOKEN));
    return { ok: false, message };
  }
  async getCurrentIdentity(): Promise<string | undefined> {
    const result = spawnCli(this.executable, ['projects', 'list'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return result.status === 0 ? 'authenticated (projects list succeeded)' : undefined;
  }
}
