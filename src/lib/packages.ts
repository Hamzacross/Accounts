import { promises as fs } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { validateProfileName } from './store.js';

export type PackageProfiles = Record<string, string>;
type PackageFile = Record<string, PackageProfiles>;

export class PackageStore {
  readonly root = process.env.ACCOUNTS_HOME || join(homedir(), '.accounts');
  private readonly filePath = join(this.root, 'packages.json');

  private validateMapping(mapping: PackageProfiles): PackageProfiles {
    const clean: PackageProfiles = {};
    for (const [tool, profile] of Object.entries(mapping)) {
      if (!/^[a-z][a-z0-9-]*$/.test(tool)) throw new Error(`Invalid tool name "${tool}" in package.`);
      clean[tool] = validateProfileName(profile);
    }
    return clean;
  }

  private async readAll(): Promise<PackageFile> {
    try {
      const parsed: unknown = JSON.parse(await fs.readFile(this.filePath, 'utf8'));
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
      const packages: PackageFile = {};
      for (const [name, value] of Object.entries(parsed as Record<string, unknown>)) {
        try {
          if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
          packages[validateProfileName(name)] = this.validateMapping(value as PackageProfiles);
        } catch { /* Ignore malformed package entries individually. */ }
      }
      return packages;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
      if (error instanceof SyntaxError) throw new Error(`Package file is corrupted: ${this.filePath}`);
      throw error;
    }
  }

  private async writeAll(packages: PackageFile): Promise<void> {
    await fs.mkdir(this.root, { recursive: true, mode: 0o700 });
    await fs.writeFile(this.filePath, JSON.stringify(packages, null, 2), { mode: 0o600 });
  }

  async list(): Promise<string[]> {
    return Object.keys(await this.readAll()).sort((a, b) => a.localeCompare(b));
  }

  async get(name: string): Promise<PackageProfiles | undefined> {
    const validName = validateProfileName(name);
    return (await this.readAll())[validName];
  }

  async save(name: string, mapping: PackageProfiles): Promise<void> {
    const validName = validateProfileName(name);
    const clean = this.validateMapping(mapping);
    if (!Object.keys(clean).length) throw new Error('A package must include at least one tool profile.');
    const packages = await this.readAll();
    packages[validName] = clean;
    await this.writeAll(packages);
  }

  async remove(name: string): Promise<void> {
    const validName = validateProfileName(name);
    const packages = await this.readAll();
    delete packages[validName];
    await this.writeAll(packages);
  }
}
