function credentialBackend(tool, source) {
    if (!source || source === 'not found')
        return 'not found';
    if (/Windows Credential Manager/i.test(source))
        return 'Windows Credential Manager';
    if (/macOS Keychain/i.test(source))
        return 'macOS Keychain';
    if (/Linux Secret Service|keyutils/i.test(source))
        return 'Linux Secret Service';
    if (/^(SUPABASE_ACCESS_TOKEN|CLOUDFLARE_API_TOKEN|CLOUDFLARE_AUTH_PROFILE|CLOUDFLARE_API_KEY \+ CLOUDFLARE_EMAIL)$/.test(source))
        return 'environment variable';
    if (tool === 'vercel' || /auth\.json$/i.test(source))
        return 'auth.json';
    if (tool === 'cloudflare' || /Cloudflare CLI profile/i.test(source))
        return 'Cloudflare CLI profile';
    if (tool === 'aws' || /AWS named profile/i.test(source))
        return 'AWS named profile';
    return 'Supabase token file';
}
export async function renderStatus(adapters, write = console.log) {
    write('Accounts status');
    for (const adapter of adapters) {
        const installed = adapter.detect();
        const version = installed ? await adapter.getVersion() : undefined;
        const toolTitle = `${adapter.name[0].toUpperCase()}${adapter.name.slice(1)}`;
        write(`\n${toolTitle}${installed ? version ? ` (v${version.replace(/^v/i, '')})` : ' (installed)' : ' (not installed)'}`);
        if (!installed)
            continue;
        const profiles = await adapter.listProfiles();
        const active = await adapter.getCurrentProfile();
        if (profiles.length) {
            write('├─ Profiles');
            profiles.forEach((name, index) => {
                const isLast = index === profiles.length - 1;
                const branch = isLast ? '└─' : '├─';
                const marker = name === active ? '●' : '○';
                const label = name === active ? `${name} (active)` : name;
                const color = name === active ? (value) => `\u001b[32m${value}\u001b[0m` : (value) => `\u001b[2m${value}\u001b[0m`;
                write(`${isLast ? '   ' : '│  '}${branch} ${color(`${marker} ${label}`)}`);
            });
        }
        else if (installed && await adapter.hasAuthentication()) {
            const hint = adapter.unprofiledAuthHint?.() ?? 'Run "accounts detect" to save this session.';
            write(`└─ Signed in; no saved profiles. ${hint}`);
        }
        else {
            write(`└─ ${installed ? 'Not signed in' : 'CLI not found on PATH'}; run "accounts new ${adapter.name}" to add a profile.`);
        }
        const diagnostic = await adapter.getCredentialDiagnostic();
        write(`   Credential storage: ${credentialBackend(adapter.name, diagnostic.source)}`);
    }
    write('\nRun "accounts switch" to change active profile or "accounts new" to add one.');
}
