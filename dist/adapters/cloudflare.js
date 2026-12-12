import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { ProfileStore } from '../lib/store.js';
import { firstCliErrorLine, spawnCli } from './base.js';
const PROFILE_NAME = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
const DEFAULT_ALIAS = 'cloudflare-default-profile-v1';
const NAMED_PROFILE = 'cloudflare-named-profile-v1';
export function parseCloudflareProfiles(output) {
    try {
        const value = JSON.parse(output);
        const profiles = Array.isArray(value)
            ? value
            : value && typeof value === 'object' && 'profiles' in value && Array.isArray(value.profiles)
                ? value.profiles
                : [];
        return [...new Set(profiles.flatMap((entry) => {
                if (!entry || typeof entry !== 'object' || !('name' in entry))
                    return [];
                const name = entry.name;
                return typeof name === 'string' && name !== 'default' && PROFILE_NAME.test(name) ? [name] : [];
            }))].sort((a, b) => a.localeCompare(b));
    }
    catch {
        return [];
    }
}
export class CloudflareAdapter {
    name = 'cloudflare';
    executable = 'cf';
    require = createRequire(import.meta.url);
    store = new ProfileStore();
    run(args, options = {}) {
        try {
            const packagePath = this.require.resolve('cf/package.json');
            const cliPath = join(dirname(packagePath), 'bin', 'cf');
            return spawnSync(process.execPath, [cliPath, ...args], options);
        }
        catch {
            return spawnCli(this.executable, args, options);
        }
    }
    detect() { return this.run(['--version'], { stdio: 'ignore' }).status === 0; }
    async nativeProfiles() {
        const result = this.run(['auth', 'list'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
        return result.status === 0 ? parseCloudflareProfiles(result.stdout || '') : [];
    }
    async identity() {
        const result = this.run(['auth', 'whoami'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
        if (result.status !== 0)
            return undefined;
        try {
            const value = JSON.parse(result.stdout);
            return value && typeof value === 'object' ? value : undefined;
        }
        catch {
            return undefined;
        }
    }
    async hasAuthentication() { return (await this.nativeProfiles()).length > 0 || Boolean((await this.identity())?.authenticated); }
    async login() {
        const result = this.run(['auth', 'login'], { stdio: 'inherit' });
        if (result.error)
            throw result.error;
        if (result.status !== 0)
            throw new Error(`Cloudflare login exited with code ${result.status ?? 'unknown'}`);
    }
    async loginProfile(profileName) { await this.reauthenticateProfile(profileName); }
    async reauthenticateProfile(profileName) {
        const result = this.run(['auth', 'create', profileName], { stdio: 'inherit' });
        if (result.error)
            throw result.error;
        if (result.status !== 0)
            throw new Error(`Could not create Cloudflare profile "${profileName}" (exit code ${result.status ?? 'unknown'}).`);
    }
    detectedProfilePrompt(profileName) {
        return `An active Cloudflare sign-in was detected. Add it as the "${profileName}" profile?`;
    }
    unprofiledAuthHint() { return 'Run "accounts detect" to add your Cloudflare sign-in as a named profile.'; }
    async saveDetectedProfile(profileName) {
        if (process.env.CLOUDFLARE_API_TOKEN)
            throw new Error('CLOUDFLARE_API_TOKEN overrides Cloudflare profiles. Unset it before saving a profile.');
        const current = await this.identity();
        const named = await this.nativeProfiles();
        if (current?.authenticated && current.profile?.name === 'default' && !named.includes(profileName)) {
            await this.store.save(this.name, profileName, Buffer.from(DEFAULT_ALIAS));
            await this.store.setActive(this.name, profileName);
            return;
        }
        await this.loginProfile(profileName);
        await this.saveProfile(profileName);
    }
    async listProfiles() {
        return [...new Set([...await this.nativeProfiles(), ...await this.store.list(this.name)])].sort((a, b) => a.localeCompare(b));
    }
    async saveProfile(profileName) {
        if (process.env.CLOUDFLARE_API_TOKEN)
            throw new Error('CLOUDFLARE_API_TOKEN overrides Cloudflare profiles. Unset it before saving a profile.');
        const named = await this.nativeProfiles();
        if (named.includes(profileName)) {
            await this.store.save(this.name, profileName, Buffer.from(NAMED_PROFILE));
            await this.activateProfile(profileName);
            return;
        }
        const current = await this.identity();
        if (profileName === 'main' && current?.authenticated && current.profile?.name === 'default') {
            await this.store.save(this.name, profileName, Buffer.from(DEFAULT_ALIAS));
            await this.store.setActive(this.name, profileName);
            return;
        }
        throw new Error(`Cloudflare profile "${profileName}" was not found. Create it with "accounts new cloudflare".`);
    }
    async activateProfile(profileName) {
        if (process.env.CLOUDFLARE_API_TOKEN)
            throw new Error('CLOUDFLARE_API_TOKEN overrides Cloudflare profiles. Unset it before switching.');
        const named = await this.nativeProfiles();
        const savedState = await this.store.read(this.name, profileName);
        const useDefault = profileName === 'main' && savedState?.toString() === DEFAULT_ALIAS;
        if (!named.includes(profileName) && !useDefault)
            throw new Error(`Cloudflare profile "${profileName}" was not found. Create it with "accounts new cloudflare".`);
        const envProfile = process.env.CLOUDFLARE_AUTH_PROFILE;
        if (envProfile && envProfile !== profileName && !(useDefault && envProfile === 'default'))
            throw new Error(`CLOUDFLARE_AUTH_PROFILE=${envProfile} overrides the selected profile. Clear it or set it to ${profileName}.`);
        if (useDefault) {
            const current = await this.identity();
            if (current?.profile?.name !== 'default') {
                const result = this.run(['auth', 'deactivate'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
                if (result.error)
                    throw result.error;
                if (result.status !== 0)
                    throw new Error(firstCliErrorLine(result.stderr || '', result.stdout || '', `Could not restore the default Cloudflare profile (exit code ${result.status ?? 'unknown'}).`));
            }
            await this.store.setActive(this.name, profileName);
            return;
        }
        const result = this.run(['auth', 'activate', profileName], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
        if (result.error)
            throw result.error;
        if (result.status !== 0)
            throw new Error(firstCliErrorLine(result.stderr || '', result.stdout || '', `Cloudflare profile activation failed with code ${result.status ?? 'unknown'}`));
        await this.store.setActive(this.name, profileName);
    }
    switchHint(profileName) { return `Cloudflare profile "${profileName}" is active for the current directory and its descendants.`; }
    async getCurrentProfile() {
        const envProfile = process.env.CLOUDFLARE_AUTH_PROFILE;
        if (envProfile === 'default' && (await this.store.read(this.name, 'main'))?.toString() === DEFAULT_ALIAS)
            return 'main';
        if (envProfile && (await this.listProfiles()).includes(envProfile))
            return envProfile;
        const active = await this.store.getActive(this.name);
        if (active && (await this.listProfiles()).includes(active))
            return active;
        const current = await this.identity();
        if (current?.authenticated && current.profile?.name === 'default' && (await this.store.read(this.name, 'main'))?.toString() === DEFAULT_ALIAS)
            return 'main';
        return current?.authenticated && current.profile?.name && (await this.listProfiles()).includes(current.profile.name) ? current.profile.name : undefined;
    }
    async removeProfile(profileName) {
        const savedState = await this.store.read(this.name, profileName);
        if (savedState?.toString() === DEFAULT_ALIAS) {
            await this.store.remove(this.name, profileName);
            if (await this.store.getActive(this.name) === profileName)
                await this.store.setActive(this.name, undefined);
            return;
        }
        const result = this.run(['auth', 'delete', profileName], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
        if (result.error)
            throw result.error;
        if (result.status !== 0)
            throw new Error(firstCliErrorLine(result.stderr || '', result.stdout || '', `Cloudflare profile removal failed with code ${result.status ?? 'unknown'}`));
        await this.store.remove(this.name, profileName);
        if (await this.store.getActive(this.name) === profileName)
            await this.store.setActive(this.name, undefined);
    }
    async getCurrentIdentity() { return (await this.identity())?.profile?.name; }
    async getCredentialDiagnostic() {
        if (process.env.CLOUDFLARE_API_TOKEN)
            return { source: 'CLOUDFLARE_API_TOKEN', warning: 'CLOUDFLARE_API_TOKEN overrides Cloudflare profiles.' };
        const active = await this.getCurrentProfile();
        if (process.env.CLOUDFLARE_AUTH_PROFILE)
            return { source: 'CLOUDFLARE_AUTH_PROFILE', warning: 'CLOUDFLARE_AUTH_PROFILE overrides directory profile selection.' };
        return { source: active ? `Cloudflare CLI profile (${active})` : 'Cloudflare CLI profile store' };
    }
    async verify() {
        const result = this.run(['auth', 'whoami'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
        if (result.error)
            return { ok: false, message: result.error.message };
        if (result.status !== 0)
            return { ok: false, message: firstCliErrorLine(result.stderr || '', result.stdout || '', `Cloudflare authentication check failed with code ${result.status ?? 'unknown'}`) };
        try {
            const status = JSON.parse(result.stdout);
            if (status.authenticated !== true)
                return { ok: false, message: 'Cloudflare CLI reports no authenticated session.' };
            const identity = status.profile?.name;
            return { ok: true, identity, message: identity ? `Authenticated Cloudflare profile "${identity}".` : 'Cloudflare authentication verified.' };
        }
        catch {
            return { ok: false, message: 'Cloudflare CLI returned invalid authentication status.' };
        }
    }
    async getVersion() {
        const result = this.run(['--version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
        return result.status === 0 ? result.stdout.trim().split(/\r?\n/)[0] : undefined;
    }
}
