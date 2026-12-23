import { promises as fs } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { validateProfileName } from './store.js';
export class PackageStore {
    root = process.env.ACCOUNTS_HOME || join(homedir(), '.accounts');
    filePath = join(this.root, 'packages.json');
    validateMapping(mapping) {
        const clean = {};
        for (const [tool, profile] of Object.entries(mapping)) {
            if (!/^[a-z][a-z0-9-]*$/.test(tool))
                throw new Error(`Invalid tool name "${tool}" in package.`);
            clean[tool] = validateProfileName(profile);
        }
        return clean;
    }
    async readAll() {
        try {
            const parsed = JSON.parse(await fs.readFile(this.filePath, 'utf8'));
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
                return {};
            const packages = {};
            for (const [name, value] of Object.entries(parsed)) {
                try {
                    if (!value || typeof value !== 'object' || Array.isArray(value))
                        continue;
                    packages[validateProfileName(name)] = this.validateMapping(value);
                }
                catch { /* Ignore malformed package entries individually. */ }
            }
            return packages;
        }
        catch (error) {
            if (error.code === 'ENOENT')
                return {};
            if (error instanceof SyntaxError)
                throw new Error(`Package file is corrupted: ${this.filePath}`);
            throw error;
        }
    }
    async writeAll(packages) {
        await fs.mkdir(this.root, { recursive: true, mode: 0o700 });
        await fs.writeFile(this.filePath, JSON.stringify(packages, null, 2), { mode: 0o600 });
    }
    async list() {
        return Object.keys(await this.readAll()).sort((a, b) => a.localeCompare(b));
    }
    async get(name) {
        const validName = validateProfileName(name);
        return (await this.readAll())[validName];
    }
    async save(name, mapping) {
        const validName = validateProfileName(name);
        const clean = this.validateMapping(mapping);
        if (!Object.keys(clean).length)
            throw new Error('A package must include at least one tool profile.');
        const packages = await this.readAll();
        packages[validName] = clean;
        await this.writeAll(packages);
    }
    async remove(name) {
        const validName = validateProfileName(name);
        const packages = await this.readAll();
        delete packages[validName];
        await this.writeAll(packages);
    }
}
