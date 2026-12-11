import { homedir } from 'node:os';
import { join } from 'node:path';
import { promises as fs } from 'node:fs';
import { ProfileStore } from '../lib/store.js';
import { firstCliErrorLine, spawnCli } from './base.js';
export class AwsAdapter {
    name = 'aws';
    executable = 'aws';
    store = new ProfileStore();
    detect() { return spawnCli(this.executable, ['--version'], { stdio: 'ignore' }).status === 0; }
    async hasAuthentication() { return (await this.listProfiles()).length > 0; }
    async login() { throw new Error('AWS credentials use native named profiles. Configure one with "aws configure --profile <name>" or "aws configure sso --profile <name>", then run "accounts detect aws".'); }
    async loginProfile(profileName) {
        const result = spawnCli(this.executable, ['configure', '--profile', profileName], { stdio: 'inherit' });
        if (result.error)
            throw result.error;
        if (result.status !== 0)
            throw new Error(`aws configure --profile ${profileName} exited with code ${result.status ?? 'unknown'}`);
    }
    async reauthenticateProfile(profileName) {
        const result = spawnCli(this.executable, ['sso', 'login', '--profile', profileName], { stdio: 'inherit' });
        if (result.error)
            throw result.error;
        if (result.status !== 0)
            throw new Error(`aws sso login --profile ${profileName} exited with code ${result.status ?? 'unknown'}. For static credentials, run "aws configure --profile ${profileName}".`);
    }
    configPath() { return process.env.AWS_CONFIG_FILE || join(homedir(), '.aws', 'config'); }
    credentialsPath() { return process.env.AWS_SHARED_CREDENTIALS_FILE || join(homedir(), '.aws', 'credentials'); }
    async profileNames(path, config) {
        let data;
        try {
            data = await fs.readFile(path, 'utf8');
        }
        catch (error) {
            if (error.code === 'ENOENT')
                return [];
            throw error;
        }
        const names = [];
        for (const line of data.split(/\r?\n/)) {
            const section = /^\s*\[([^\]]+)\]\s*(?:[#;].*)?$/.exec(line)?.[1]?.trim();
            if (!section)
                continue;
            const match = config ? /^(?:profile\s+)?(.+)$/i.exec(section) : /^(.+)$/i.exec(section);
            const name = match?.[1]?.trim();
            if (!name || /^(sso-session|services)(?:\s|$)/i.test(name))
                continue;
            if (/^(sso-session|services)\s+/i.test(section))
                continue;
            names.push(name);
        }
        return names;
    }
    async listProfiles() {
        const names = new Set([...(await this.profileNames(this.configPath(), true)), ...(await this.profileNames(this.credentialsPath(), false))]);
        return [...names].sort((a, b) => a.localeCompare(b));
    }
    async saveProfile(profileName) {
        if (!(await this.listProfiles()).includes(profileName))
            throw new Error(`AWS profile "${profileName}" is not configured. Run "aws configure --profile ${profileName}" first.`);
        if (process.env.AWS_PROFILE && process.env.AWS_PROFILE !== profileName)
            throw new Error(`AWS_PROFILE=${process.env.AWS_PROFILE} overrides the selected profile. Set AWS_PROFILE=${profileName} in this shell before saving it.`);
        await this.store.setActive(this.name, profileName);
    }
    async activateProfile(profileName) {
        if (!(await this.listProfiles()).includes(profileName))
            throw new Error(`AWS profile "${profileName}" was not found in the AWS config or credentials file.`);
        if (process.env.AWS_PROFILE && process.env.AWS_PROFILE !== profileName)
            throw new Error(`AWS_PROFILE=${process.env.AWS_PROFILE} overrides the selected profile. Set AWS_PROFILE=${profileName} in this shell before switching.`);
        if (process.env.AWS_ACCESS_KEY_ID || process.env.AWS_SECRET_ACCESS_KEY || process.env.AWS_SESSION_TOKEN)
            throw new Error('AWS credential environment variables override named profiles. Unset them before switching.');
        await this.store.setActive(this.name, profileName);
    }
    switchHint(profileName) { return `Use AWS_PROFILE=${profileName} with AWS commands; child processes cannot change the current shell environment.`; }
    async getCurrentProfile() {
        const selected = process.env.AWS_PROFILE || await this.store.getActive(this.name);
        if (selected && (await this.listProfiles()).includes(selected))
            return selected;
        return (await this.listProfiles()).includes('default') ? 'default' : undefined;
    }
    async removeProfile(profileName) {
        if (await this.store.getActive(this.name) === profileName)
            await this.store.setActive(this.name, undefined);
        throw new Error(`AWS profile "${profileName}" remains in the native AWS files. Remove or edit it with the AWS CLI; accounts never deletes AWS credentials.`);
    }
    async getCurrentIdentity() {
        const profile = await this.getCurrentProfile();
        if (!profile)
            return undefined;
        const result = spawnCli(this.executable, ['sts', 'get-caller-identity', '--profile', profile, '--output', 'json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
        if (result.status !== 0)
            return undefined;
        try {
            const value = JSON.parse(result.stdout);
            return value.Account;
        }
        catch {
            return undefined;
        }
    }
    async getCredentialDiagnostic() {
        const profile = await this.getCurrentProfile();
        const source = profile ? `AWS named profile (${profile})` : 'not found';
        const warning = process.env.AWS_ACCESS_KEY_ID || process.env.AWS_SECRET_ACCESS_KEY
            ? 'AWS credential environment variables override profile credentials for child CLI processes.'
            : `Run AWS_PROFILE=${profile ?? '<name>'} with AWS commands to use the selected native profile.`;
        return { source, warning };
    }
    async verify() {
        const profile = await this.getCurrentProfile();
        if (!profile)
            return { ok: false, message: 'No AWS profile found. Configure one with "aws configure --profile <name>".' };
        if (process.env.AWS_ACCESS_KEY_ID || process.env.AWS_SECRET_ACCESS_KEY || process.env.AWS_SESSION_TOKEN)
            return { ok: false, message: 'AWS credential environment variables override the named profile. Unset them before verification.' };
        const result = spawnCli(this.executable, ['sts', 'get-caller-identity', '--profile', profile, '--output', 'json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
        if (result.error)
            return { ok: false, message: result.error.message };
        if (result.status !== 0)
            return { ok: false, message: firstCliErrorLine(result.stderr || '', result.stdout || '', `aws sts get-caller-identity failed for profile "${profile}"`) };
        try {
            const value = JSON.parse(result.stdout);
            return { ok: true, identity: value.Account, message: value.Account ? `Authenticated to AWS account ${value.Account}` : 'AWS STS identity check succeeded.' };
        }
        catch {
            return { ok: false, message: 'AWS STS returned invalid JSON.' };
        }
    }
    async getVersion() {
        const result = spawnCli(this.executable, ['--version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
        return result.status === 0 ? result.stdout.trim().split(/\r?\n/)[0] : undefined;
    }
}
