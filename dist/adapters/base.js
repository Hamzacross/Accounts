import { spawnSync } from 'node:child_process';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { ProfileStore } from '../lib/store.js';
export function maskSecret(secret) { return secret.length <= 4 ? '••••' : `••••${secret.slice(-4)}`; }
export function firstCliErrorLine(stderr, stdout, fallback) {
    const output = `${stderr}\n${stdout}`.replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, '');
    const lines = output.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    const meaningful = lines.filter((line) => !/^Vercel CLI \d/i.test(line));
    return meaningful.find((line) => /logged out|not logged in|unauthori[sz]ed|invalid|expired|revoked|authentication|login required|token|forbidden|\b40[13]\b/i.test(line)) || meaningful[0] || lines[0] || fallback;
}
export function spawnCli(executable, args, options = {}) {
    if (process.platform !== 'win32')
        return spawnSync(executable, args, options);
    // Native CLIs installed by npm commonly resolve to .cmd shims on Windows.
    // Invoke cmd.exe explicitly without Node's deprecated shell:true argument handling.
    // Callers pass only fixed, adapter-defined executables and arguments.
    const command = [executable, ...args].join(' ');
    return spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', command], options);
}
export class FileStateAdapter {
    store = new ProfileStore();
    detect() {
        const result = spawnSync(process.platform === 'win32' ? 'where.exe' : 'which', [this.executable], { stdio: 'ignore' });
        return result.status === 0;
    }
    async hasAuthentication() { return Boolean((await this.exportState())?.length); }
    async login() {
        const result = spawnCli(this.executable, this.loginArgs, { stdio: 'inherit' });
        if (result.error)
            throw result.error;
        if (result.status !== 0)
            throw new Error(`${this.executable} login exited with code ${result.status ?? 'unknown'}`);
    }
    async saveProfile(profileName) {
        const state = await this.exportState();
        if (!state?.length)
            throw new Error(`No authentication state found for ${this.name}. Login first.`);
        await this.store.save(this.name, profileName, state);
        await this.store.setActive(this.name, profileName);
    }
    async activateProfile(profileName) {
        const state = await this.store.read(this.name, profileName);
        if (!state)
            throw new Error(`Profile "${profileName}" does not exist for ${this.name}.`);
        await this.importState(state);
        await this.store.setActive(this.name, profileName);
    }
    async listProfiles() { return this.store.list(this.name); }
    async getCurrentProfile() { return this.store.getActive(this.name); }
    async removeProfile(profileName) {
        await this.store.remove(this.name, profileName);
        if (await this.store.getActive(this.name) === profileName)
            await this.store.setActive(this.name, undefined);
    }
    async getCurrentIdentity() { return undefined; }
    async getVersion() {
        const result = spawnCli(this.executable, ['--version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
        return result.status === 0 ? result.stdout.trim().split(/\r?\n/)[0] : undefined;
    }
    async getCredentialDiagnostic() {
        const state = await this.exportState();
        return state ? { source: this.statePath(), maskedToken: maskSecret(state.toString('utf8').trim()) } : {};
    }
    async verify() {
        const identity = await this.getCurrentIdentity();
        return identity ? { ok: true, identity, message: `Authenticated as ${identity}` } : { ok: false, message: 'Identity check failed.' };
    }
    async exportState() {
        const fs = await import('node:fs/promises');
        try {
            return await fs.readFile(this.statePath());
        }
        catch (error) {
            if (error.code === 'ENOENT')
                return undefined;
            throw error;
        }
    }
    async importState(state) {
        const fs = await import('node:fs/promises');
        const target = this.statePath();
        try {
            const previous = await fs.readFile(target);
            await this.backupCredential(target, previous);
        }
        catch (error) {
            if (error.code !== 'ENOENT')
                throw error;
        }
        await fs.mkdir(dirname(target), { recursive: true, mode: 0o700 });
        await fs.writeFile(target, state, { mode: 0o600 });
    }
    async backupCredential(source, state) { return this.store.backup(this.name, source, state); }
    homePath(...parts) { return join(homedir(), ...parts); }
}
