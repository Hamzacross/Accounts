import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { promises as fs } from 'node:fs';
import { readWindowsCredentials, writeWindowsCredential } from './windows-credential.js';
import { FileStateAdapter, firstCliErrorLine, maskSecret, spawnCli } from './base.js';
const KEYRING_PAIRS = [
    { service: 'com.vercel.cli', account: 'vercel', target: 'com.vercel.cli' },
    { service: 'com.vercel.cli', account: 'token', target: 'com.vercel.cli:token' },
    { service: 'vercel', account: 'vercel', target: 'vercel' },
    { service: 'vercel', account: 'token', target: 'vercel:token' },
    { service: 'Vercel CLI', account: 'vercel', target: 'Vercel CLI:vercel' },
];
const WINDOWS_KEYRING_TARGETS = [...new Set(KEYRING_PAIRS.map(({ target }) => target))];
export class VercelAdapter extends FileStateAdapter {
    name = 'vercel';
    executable = 'vercel';
    loginArgs = ['login'];
    dataDirectories() {
        const home = homedir();
        const appData = process.env.APPDATA || join(home, 'AppData', 'Roaming');
        const localAppData = process.env.LOCALAPPDATA || join(home, 'AppData', 'Local');
        const userProfile = process.env.USERPROFILE || home;
        const dirs = process.platform === 'win32'
            ? [
                join(appData, 'com.vercel.cli', 'Data'),
                join(localAppData, 'com.vercel.cli', 'Data'),
                join(appData, 'com.vercel.cli'),
                join(localAppData, 'com.vercel.cli'),
                join(appData, 'xdg.data', 'com.vercel.cli'),
                join(userProfile, '.vercel'),
            ]
            : process.platform === 'darwin'
                ? [join(home, 'Library', 'Application Support', 'com.vercel.cli'), join(process.env.XDG_DATA_HOME || join(home, '.local', 'share'), 'com.vercel.cli'), join(process.env.XDG_CONFIG_HOME || join(home, '.config'), 'com.vercel.cli'), join(home, '.vercel')]
                : [
                    join(process.env.XDG_DATA_HOME || join(home, '.local', 'share'), 'com.vercel.cli'),
                    join(process.env.XDG_CONFIG_HOME || join(home, '.config'), 'com.vercel.cli'),
                    join(home, '.vercel'),
                ];
        return [...new Set(dirs)];
    }
    statePath() { return join(this.dataDirectories()[0], 'auth.json'); }
    async readToken(path) {
        try {
            const json = JSON.parse(await fs.readFile(path, 'utf8'));
            if (!json || typeof json !== 'object' || !('token' in json))
                return undefined;
            const token = json.token;
            return typeof token === 'string' && token.trim() ? token : undefined;
        }
        catch (error) {
            if (error.code === 'ENOENT')
                return undefined;
            if (error instanceof SyntaxError)
                return undefined;
            throw error;
        }
    }
    async fileLocations() {
        const found = [];
        for (const directory of this.dataDirectories()) {
            const authPath = join(directory, 'auth.json');
            const token = await this.readToken(authPath);
            if (!token)
                continue;
            const stat = await fs.stat(authPath);
            found.push({ directory, authPath, configPath: join(directory, 'config.json'), token, modified: stat.mtimeMs });
        }
        return found.sort((a, b) => b.modified - a.modified);
    }
    async keyring() {
        try {
            const mod = await import('@napi-rs/keyring');
            return typeof mod.Entry === 'function' ? mod : mod.default;
        }
        catch {
            return undefined;
        }
    }
    async findKeyringCredential() {
        if (process.platform === 'win32') {
            try {
                const credential = readWindowsCredentials(WINDOWS_KEYRING_TARGETS);
                if (credential) {
                    const pair = KEYRING_PAIRS.find(({ target }) => target === credential.target) ?? { target: credential.target, service: credential.target, account: '' };
                    return { token: credential.secret, pair, source: `Windows Credential Manager (${credential.target})` };
                }
            }
            catch { /* Try the portable keyring API next. */ }
        }
        const mod = await this.keyring();
        if (!mod)
            return undefined;
        for (const pair of KEYRING_PAIRS) {
            try {
                const token = new mod.Entry(pair.service, pair.account).getPassword();
                if (token)
                    return { token, pair, source: `${process.platform === 'darwin' ? 'macOS Keychain' : process.platform === 'win32' ? 'Windows Credential Manager' : 'Linux Secret Service'} (${pair.target})` };
            }
            catch { /* Try another identifier supported by Vercel CLI versions. */ }
        }
        if (mod.findCredentials) {
            for (const service of [...new Set(KEYRING_PAIRS.map(({ service }) => service))]) {
                try {
                    const credentials = mod.findCredentials(service);
                    const pair = KEYRING_PAIRS.find((candidate) => candidate.service === service && credentials.some(({ account, password }) => account === candidate.account && Boolean(password)));
                    if (pair) {
                        const found = credentials.find(({ account, password }) => account === pair.account && Boolean(password));
                        if (found)
                            return { token: found.password, pair, source: `${process.platform === 'darwin' ? 'macOS Keychain' : 'Linux Secret Service'} (${pair.target})` };
                    }
                }
                catch { /* Enumeration is unavailable on some keyring backends. */ }
            }
        }
        return undefined;
    }
    async readConfig(directory) {
        try {
            return await fs.readFile(join(directory, 'config.json'));
        }
        catch (error) {
            if (error.code === 'ENOENT')
                return undefined;
            throw error;
        }
    }
    async findConfigFile() {
        const configs = [];
        for (const directory of this.dataDirectories()) {
            const path = join(directory, 'config.json');
            try {
                configs.push({ path, modified: (await fs.stat(path)).mtimeMs });
            }
            catch (error) {
                if (error.code !== 'ENOENT')
                    throw error;
            }
        }
        configs.sort((a, b) => b.modified - a.modified);
        return configs[0] ? fs.readFile(configs[0].path) : undefined;
    }
    async exportState() {
        const location = (await this.fileLocations())[0];
        const keyring = await this.findKeyringCredential();
        if (!location) {
            if (!keyring)
                return undefined;
            const syntheticAuth = Buffer.from(JSON.stringify({ token: keyring.token }), 'utf8');
            const snapshot = { format: 'accounts-vercel-v1', auth: syntheticAuth.toString('base64'), keyring: { target: keyring.pair.target, service: keyring.pair.service, account: keyring.pair.account, token: keyring.token } };
            return Buffer.from(JSON.stringify(snapshot), 'utf8');
        }
        const auth = await fs.readFile(location.authPath);
        const config = await this.readConfig(location.directory) ?? await this.findConfigFile();
        const snapshot = {
            format: 'accounts-vercel-v1',
            auth: auth.toString('base64'),
            ...(config ? { config: config.toString('base64') } : {}),
            ...(keyring ? { keyring: { target: keyring.pair.target, service: keyring.pair.service, account: keyring.pair.account, token: keyring.token } } : {}),
        };
        return Buffer.from(JSON.stringify(snapshot), 'utf8');
    }
    async saveProfile(profileName) {
        const state = await this.exportState();
        if (!state)
            throw new Error('No valid Vercel auth.json token or keyring credential found. Log in with Vercel first.');
        await this.store.save(this.name, profileName, state);
        await this.store.setActive(this.name, profileName);
    }
    authIdentity(auth) {
        if (!auth)
            return undefined;
        try {
            const parsed = JSON.parse(auth.toString('utf8'));
            if (typeof parsed.userId === 'string' && parsed.userId)
                return `user:${parsed.userId}`;
            const email = typeof parsed.cachedUser?.email === 'string' ? parsed.cachedUser.email : typeof parsed.email === 'string' ? parsed.email : undefined;
            return email ? `email:${email}` : undefined;
        }
        catch {
            return undefined;
        }
    }
    async syncActiveProfileSnapshot() {
        const active = await this.store.getActive(this.name);
        if (!active)
            return;
        const stored = await this.store.read(this.name, active);
        if (!stored)
            return;
        let storedSnapshot;
        try {
            storedSnapshot = this.decodeProfile(stored);
        }
        catch {
            return;
        }
        const storedIdentity = this.authIdentity(Buffer.from(storedSnapshot.auth, 'base64'));
        if (!storedIdentity)
            return;
        const live = await this.exportState();
        if (!live || live.equals(stored))
            return;
        let liveSnapshot;
        try {
            liveSnapshot = this.decodeProfile(live);
        }
        catch {
            return;
        }
        const liveIdentity = this.authIdentity(Buffer.from(liveSnapshot.auth, 'base64'));
        if (!liveIdentity || liveIdentity !== storedIdentity)
            return;
        await this.store.save(this.name, active, live);
    }
    async activateProfile(profileName) {
        // Vercel CLI rotates access and refresh tokens in auth.json. Capture those
        // refreshed credentials before switching overwrites the active file.
        await this.syncActiveProfileSnapshot();
        await super.activateProfile(profileName);
    }
    decodeProfile(state) {
        try {
            const parsed = JSON.parse(state.toString('utf8'));
            if (parsed && typeof parsed === 'object' && parsed.format === 'accounts-vercel-v1') {
                const snapshot = parsed;
                const auth = Buffer.from(snapshot.auth, 'base64');
                if (!awaitableAuthToken(auth))
                    throw new Error('Profile contains no Vercel auth token.');
                if (snapshot.config)
                    Buffer.from(snapshot.config, 'base64');
                return snapshot;
            }
        }
        catch (error) {
            if (error.message === 'Profile contains no Vercel auth token.')
                throw error;
        }
        if (!awaitableAuthToken(state))
            throw new Error('Profile contains no Vercel auth token.');
        return { format: 'accounts-vercel-v1', auth: state.toString('base64') };
    }
    async importState(state) {
        const snapshot = this.decodeProfile(state);
        const auth = Buffer.from(snapshot.auth, 'base64');
        const authToken = await this.readTokenFromBuffer(auth);
        if (!authToken)
            throw new Error('Profile contains no Vercel auth token.');
        const config = snapshot.config ? Buffer.from(snapshot.config, 'base64') : undefined;
        const directories = this.dataDirectories();
        const existing = [];
        for (const directory of directories) {
            try {
                if ((await fs.stat(directory)).isDirectory())
                    existing.push(directory);
            }
            catch (error) {
                if (error.code !== 'ENOENT')
                    throw error;
            }
        }
        const active = (await this.fileLocations())[0]?.directory;
        const targets = [...new Set([...(active ? [active] : []), ...existing, directories[0]])];
        for (const directory of targets) {
            await fs.mkdir(directory, { recursive: true, mode: 0o700 });
            await this.writeCredentialFile(join(directory, 'auth.json'), auth);
            if (config)
                await this.writeCredentialFile(join(directory, 'config.json'), config);
        }
        if (snapshot.keyring)
            await this.writeKeyring(snapshot.keyring, authToken);
    }
    async readTokenFromBuffer(auth) {
        try {
            const json = JSON.parse(auth.toString('utf8'));
            if (!json || typeof json !== 'object' || !('token' in json))
                return undefined;
            const token = json.token;
            return typeof token === 'string' && token.trim() ? token : undefined;
        }
        catch {
            return undefined;
        }
    }
    async writeCredentialFile(path, value) {
        try {
            const previous = await fs.readFile(path);
            if (previous.length && !previous.equals(value))
                await this.backupCredential(path, previous);
        }
        catch (error) {
            if (error.code !== 'ENOENT')
                throw error;
        }
        await fs.mkdir(dirname(path), { recursive: true, mode: 0o700 });
        const temporary = `${path}.${process.pid}.${Date.now()}.tmp`;
        await fs.writeFile(temporary, value, { mode: 0o600, flag: 'wx' });
        try {
            await fs.rename(temporary, path);
        }
        catch (error) {
            await fs.rm(temporary, { force: true });
            throw error;
        }
    }
    async writeKeyring(entry, token) {
        if (process.platform === 'win32') {
            try {
                const previous = readWindowsCredentials([entry.target])?.secret;
                if (previous && previous !== token)
                    await this.backupCredential(`Windows Credential Manager (${entry.target})`, Buffer.from(previous));
                writeWindowsCredential(entry.target, entry.account || 'vercel', token);
                return;
            }
            catch (error) {
                throw new Error(`Could not write Vercel Credential Manager entry (${entry.target}): ${error.message}`);
            }
        }
        const mod = await this.keyring();
        if (!mod || !entry.service || !entry.account)
            throw new Error('The Vercel keyring entry cannot be restored on this platform.');
        try {
            const key = new mod.Entry(entry.service, entry.account);
            const previous = key.getPassword();
            if (previous && previous !== token)
                await this.backupCredential(`${entry.service}:${entry.account}`, Buffer.from(previous));
            key.setPassword(token);
        }
        catch (error) {
            throw new Error(`Could not restore Vercel keyring entry (${entry.target}): ${error.message}`);
        }
    }
    async getCredentialDiagnostic() {
        const file = (await this.fileLocations())[0];
        if (file)
            return { source: file.authPath, maskedToken: maskSecret(file.token) };
        const keyring = await this.findKeyringCredential();
        return keyring ? { source: keyring.source, maskedToken: maskSecret(keyring.token) } : { source: 'not found' };
    }
    async verify() {
        const out = spawnCli(this.executable, ['whoami'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
        if (out.error)
            return { ok: false, message: out.error.message };
        if (out.status === 0) {
            // A successful whoami may have refreshed an expired access token.
            await this.syncActiveProfileSnapshot();
            const identity = (out.stdout || '').trim() || undefined;
            return { ok: true, identity, message: identity ? `Authenticated as ${identity}` : 'vercel whoami succeeded.' };
        }
        let message = firstCliErrorLine(out.stderr || '', out.stdout || '', `vercel whoami exited with ${out.status ?? 'unknown'}`);
        const secret = (await this.fileLocations())[0]?.token ?? (await this.findKeyringCredential())?.token;
        if (secret)
            message = message.split(secret).join(maskSecret(secret));
        return { ok: false, message };
    }
    async getCurrentIdentity() {
        const out = spawnCli(this.executable, ['whoami'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
        return out.status === 0 ? out.stdout.trim() || undefined : undefined;
    }
}
function awaitableAuthToken(buffer) {
    try {
        const value = JSON.parse(buffer.toString('utf8'));
        return Boolean(value && typeof value === 'object' && 'token' in value && typeof value.token === 'string' && value.token.trim());
    }
    catch {
        return false;
    }
}
