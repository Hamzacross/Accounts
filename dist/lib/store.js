import { promises as fs } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
export class ProfileStore {
    root = process.env.ACCOUNTS_HOME || join(homedir(), '.accounts');
    profilePath(tool, name) { return join(this.root, 'profiles', tool, validateProfileName(name), 'state'); }
    metadataPath(tool) { return join(this.root, 'profiles', tool, 'profiles.json'); }
    async save(tool, name, state) {
        name = validateProfileName(name);
        const dir = join(this.root, 'profiles', tool, name);
        await fs.mkdir(dir, { recursive: true, mode: 0o700 });
        await fs.writeFile(this.profilePath(tool, name), state, { mode: 0o600 });
        await this.updateNames(tool, name, true);
    }
    async backup(tool, source, state) {
        const dir = join(this.root, 'backups', tool);
        await fs.mkdir(dir, { recursive: true, mode: 0o700 });
        const safeSource = source.replace(/[^a-zA-Z0-9_.-]+/g, '_').slice(-48) || 'credential';
        const filename = `${new Date().toISOString().replace(/[:.]/g, '-')}-${safeSource}-${randomUUID().slice(0, 8)}.backup`;
        const target = join(dir, filename);
        await fs.writeFile(target, state, { flag: 'wx', mode: 0o600 });
        return target;
    }
    async read(tool, name) {
        try {
            return await fs.readFile(this.profilePath(tool, name));
        }
        catch (error) {
            if (error.code === 'ENOENT')
                return undefined;
            throw error;
        }
    }
    async list(tool) {
        try {
            return JSON.parse(await fs.readFile(this.metadataPath(tool), 'utf8'));
        }
        catch (error) {
            if (error.code === 'ENOENT')
                return [];
            throw error;
        }
    }
    async remove(tool, name) {
        name = validateProfileName(name);
        await fs.rm(join(this.root, 'profiles', tool, name), { recursive: true, force: true });
        await this.updateNames(tool, name, false);
    }
    async getActive(tool) { return (await this.readConfig()).active?.[tool]; }
    async setActive(tool, name) {
        const config = await this.readConfig();
        config.detected ??= [];
        config.active ??= {};
        if (!config.detected.includes(tool))
            config.detected.push(tool);
        if (name)
            config.active[tool] = name;
        else
            delete config.active[tool];
        await this.writeConfig(config);
    }
    async setDetected(tools) { const config = await this.readConfig(); config.detected = tools; await this.writeConfig(config); }
    async getDetected() { return (await this.readConfig()).detected ?? []; }
    async hasConfig() {
        try {
            await fs.access(join(this.root, 'config.json'));
            return true;
        }
        catch (error) {
            if (error.code === 'ENOENT')
                return false;
            throw error;
        }
    }
    async updateNames(tool, name, add) {
        const names = new Set(await this.list(tool));
        if (add)
            names.add(name);
        else
            names.delete(name);
        const file = this.metadataPath(tool);
        await fs.mkdir(join(file, '..'), { recursive: true, mode: 0o700 });
        await fs.writeFile(file, JSON.stringify([...names].sort(), null, 2), { mode: 0o600 });
    }
    async readConfig() {
        try {
            return JSON.parse(await fs.readFile(join(this.root, 'config.json'), 'utf8'));
        }
        catch (error) {
            if (error.code === 'ENOENT')
                return {};
            throw error;
        }
    }
    async writeConfig(config) {
        await fs.mkdir(this.root, { recursive: true, mode: 0o700 });
        await fs.writeFile(join(this.root, 'config.json'), JSON.stringify(config, null, 2), { mode: 0o600 });
    }
}
export function validateProfileName(name) {
    const trimmed = name.trim();
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(trimmed))
        throw new Error('Profile name must be 1-64 characters: letters, numbers, dot, underscore, or hyphen.');
    return trimmed;
}
