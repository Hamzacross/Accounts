import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { promises as fs } from 'node:fs';
import { FileStateAdapter, maskSecret, spawnCli } from './base.js';
export class VercelAdapter extends FileStateAdapter {
    name = 'vercel';
    executable = 'vercel';
    loginArgs = ['login'];
    statePath() { return this.paths()[0]; }
    paths() {
        const appData = process.env.APPDATA || join(homedir(), 'AppData', 'Roaming');
        const xdgData = process.env.XDG_DATA_HOME;
        const primary = process.platform === 'win32'
            ? join(process.env.XDG_DATA_HOME || join(appData, '..', 'Roaming', 'xdg.data'), 'com.vercel.cli', 'auth.json')
            : process.platform === 'darwin'
                ? join(homedir(), 'Library', 'Application Support', 'com.vercel.cli', 'auth.json')
                : join(xdgData || join(homedir(), '.local', 'share'), 'com.vercel.cli', 'auth.json');
        const legacy = process.platform === 'win32'
            ? [join(appData, 'Roaming', 'xdg.data', 'com.vercel.cli', 'auth.json'), join(appData, 'com.vercel.cli', 'Data', 'auth.json'), join(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'com.vercel.cli', 'Data', 'auth.json')]
            : [join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'com.vercel.cli', 'auth.json')];
        return [primary, ...legacy.filter((path) => path !== primary)];
    }
    async exportState() {
        for (const path of this.paths()) {
            try {
                return await fs.readFile(path);
            }
            catch (error) {
                if (error.code !== 'ENOENT')
                    throw error;
            }
        }
        return undefined;
    }
    async importState(state) {
        const paths = this.paths();
        const target = paths[0];
        for (const path of paths) {
            try {
                const previous = await fs.readFile(path);
                if (previous.length)
                    await this.backupCredential(path, previous);
            }
            catch (error) {
                if (error.code !== 'ENOENT')
                    throw error;
            }
        }
        await fs.mkdir(dirname(target), { recursive: true, mode: 0o700 });
        await fs.writeFile(target, state, { mode: 0o600 });
        for (const alternative of paths.slice(1))
            await fs.rm(alternative, { force: true });
    }
    async getCredentialDiagnostic() {
        const paths = this.paths();
        let state;
        let foundPath;
        for (const path of paths) {
            try {
                state = await fs.readFile(path);
                foundPath = path;
                break;
            }
            catch (error) {
                if (error.code !== 'ENOENT')
                    throw error;
            }
        }
        if (!state)
            return { source: 'not found' };
        let secret;
        try {
            const parsed = JSON.parse(state.toString());
            const visit = (value) => {
                if (!value || typeof value !== 'object')
                    return undefined;
                for (const [key, child] of Object.entries(value)) {
                    if (/^(token|authtoken|accesstoken|refreshtoken)$/i.test(key) && typeof child === 'string' && child)
                        return child;
                    const nested = visit(child);
                    if (nested)
                        return nested;
                }
                return undefined;
            };
            secret = visit(parsed);
        }
        catch { /* Report the file location, not unparseable contents. */ }
        return { source: foundPath, maskedToken: secret ? maskSecret(secret) : undefined };
    }
    async getCurrentIdentity() {
        const out = spawnCli(this.executable, ['whoami'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
        return out.status === 0 ? out.stdout.trim() || undefined : undefined;
    }
}
