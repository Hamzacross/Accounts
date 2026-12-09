import { promises as fs } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

export class ProfileStore {
  readonly root = process.env.ACCOUNTS_HOME || join(homedir(), '.accounts');
  private profilePath(tool: string, name: string): string { return join(this.root, 'profiles', tool, validateProfileName(name), 'state'); }
  private metadataPath(tool: string): string { return join(this.root, 'profiles', tool, 'profiles.json'); }
  async save(tool: string, name: string, state: Buffer): Promise<void> {
    name = validateProfileName(name);
    const dir = join(this.root, 'profiles', tool, name);
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    await fs.writeFile(this.profilePath(tool, name), state, { mode: 0o600 });
    await this.updateNames(tool, name, true);
  }
  async backup(tool: string, source: string, state: Buffer): Promise<string> {
    const dir = join(this.root, 'backups', tool);
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    const safeSource = source.replace(/[^a-zA-Z0-9_.-]+/g, '_').slice(-48) || 'credential';
    const filename = `${new Date().toISOString().replace(/[:.]/g, '-')}-${safeSource}-${randomUUID().slice(0, 8)}.backup`;
    const target = join(dir, filename);
    await fs.writeFile(target, state, { flag: 'wx', mode: 0o600 });
    return target;
  }
  async read(tool: string, name: string): Promise<Buffer | undefined> {
    try { return await fs.readFile(this.profilePath(tool, name)); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw error; }
  }
  async list(tool: string): Promise<string[]> {
    try { return JSON.parse(await fs.readFile(this.metadataPath(tool), 'utf8')) as string[]; }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []; throw error; }
  }
  async remove(tool: string, name: string): Promise<void> {
    name = validateProfileName(name);
    await fs.rm(join(this.root, 'profiles', tool, name), { recursive: true, force: true });
    await this.updateNames(tool, name, false);
  }
  async getActive(tool: string): Promise<string | undefined> { return (await this.readConfig()).active?.[tool]; }
  async setActive(tool: string, name: string | undefined): Promise<void> {
    const config = await this.readConfig(); config.detected ??= []; config.active ??= {};
    if (!config.detected.includes(tool)) config.detected.push(tool);
    if (name) config.active[tool] = name; else delete config.active[tool];
    await this.writeConfig(config);
  }
  async setDetected(tools: string[]): Promise<void> { const config = await this.readConfig(); config.detected = tools; await this.writeConfig(config); }
  async getDetected(): Promise<string[]> { return (await this.readConfig()).detected ?? []; }
  async hasConfig(): Promise<boolean> {
    try { await fs.access(join(this.root, 'config.json')); return true; }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false; throw error; }
  }
  private async updateNames(tool: string, name: string, add: boolean): Promise<void> {
    const names = new Set(await this.list(tool)); if (add) names.add(name); else names.delete(name);
    const file = this.metadataPath(tool); await fs.mkdir(join(file, '..'), { recursive: true, mode: 0o700 });
    await fs.writeFile(file, JSON.stringify([...names].sort(), null, 2), { mode: 0o600 });
  }
  private async readConfig(): Promise<{ detected?: string[]; active?: Record<string, string> }> {
    try { return JSON.parse(await fs.readFile(join(this.root, 'config.json'), 'utf8')); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {}; throw error; }
  }
  private async writeConfig(config: object): Promise<void> {
    await fs.mkdir(this.root, { recursive: true, mode: 0o700 });
    await fs.writeFile(join(this.root, 'config.json'), JSON.stringify(config, null, 2), { mode: 0o600 });
  }
}
export function validateProfileName(name: string): string {
  const trimmed = name.trim();
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(trimmed)) throw new Error('Profile name must be 1-64 characters: letters, numbers, dot, underscore, or hyphen.');
  return trimmed;
}