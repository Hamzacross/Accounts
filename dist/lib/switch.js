import * as p from '@clack/prompts';
const defaultUI = { select: (options) => p.select(options), isCancel: p.isCancel, confirm: (options) => p.confirm(options), spinner: p.spinner };
export async function runSwitch(adapters, toolName, profileName, auto = false, ui = defaultUI) {
    let adapter;
    if (toolName) {
        const match = adapters.find((candidate) => candidate.name === toolName);
        if (!match)
            throw new Error(`Unsupported tool "${toolName}". Supported tools: ${adapters.map(({ name }) => name).join(', ')}.`);
        adapter = match;
    }
    else {
        const choices = [];
        for (const candidate of adapters) {
            const profiles = await candidate.listProfiles();
            if (!profiles.length)
                continue;
            const active = await candidate.getCurrentProfile();
            choices.push({ value: candidate.name, label: `${candidate.name} (active: ${active ?? 'none'})` });
        }
        if (!choices.length)
            throw new Error('No saved profiles found. Save one with "accounts detect <tool>" or "accounts <tool> login" first.');
        const choice = await ui.select({ message: 'Choose a CLI tool to switch', options: choices });
        if (ui.isCancel(choice))
            throw new Error('Cancelled.');
        adapter = adapters.find((candidate) => candidate.name === choice);
    }
    const profiles = await adapter.listProfiles();
    if (!profiles.length)
        throw new Error(`No ${adapter.name} profiles saved. Run "accounts detect ${adapter.name}" or "accounts ${adapter.name} login" first.`);
    const current = await adapter.getCurrentProfile();
    let selected = profileName;
    if (auto) {
        if (profiles.length !== 2)
            throw new Error('--auto requires exactly two saved profiles.');
        selected = profiles.find((name) => name !== current);
    }
    else if (!selected) {
        const choice = await ui.select({
            message: `Select ${adapter.name} profile`,
            options: profiles.map((name) => ({ value: name, label: name === current ? `${name} (active)` : name })),
        });
        if (ui.isCancel(choice))
            throw new Error('Cancelled.');
        selected = choice;
    }
    if (!profiles.includes(selected))
        throw new Error(`Unknown profile "${selected}". Available: ${profiles.join(', ')}.`);
    const spinner = ui.spinner();
    spinner.start(`Switching ${adapter.name} to ${selected} and verifying session...`);
    try {
        await adapter.activateProfile(selected);
        const verification = await adapter.verify();
        if (verification.ok) {
            const identity = verification.identity ? ` (${verification.identity})` : '';
            const hint = adapter.switchHint ? ` ${adapter.switchHint(selected)}` : '';
            spinner.stop(`Switched ${adapter.name} to "${selected}" — verified active session${identity}.${hint}`);
            return true;
        }
        else {
            spinner.stop(`Switched to "${selected}", but verification failed: ${verification.message}`, 2);
            if (!looksLikeExpiredCredential(verification.message)) {
                process.exitCode = 1;
                return false;
            }
            const refresh = await ui.confirm({
                message: `Saved token for '${selected}' appears expired or invalid. Re-authenticate '${selected}' now?`,
                initialValue: true,
                active: 'Y',
                inactive: 'n',
            });
            if (ui.isCancel(refresh) || !refresh) {
                process.exitCode = 1;
                return false;
            }
            const refreshSpinner = ui.spinner();
            refreshSpinner.start(`Re-authenticating ${adapter.name} profile "${selected}"...`);
            try {
                if (adapter.reauthenticateProfile)
                    await adapter.reauthenticateProfile(selected);
                else
                    await adapter.login();
                await adapter.saveProfile(selected);
                const retried = await adapter.verify();
                if (!retried.ok) {
                    refreshSpinner.stop(`Re-authentication completed, but verification failed: ${retried.message}`, 2);
                    process.exitCode = 1;
                    return false;
                }
                const identity = retried.identity ? ` (${retried.identity})` : '';
                refreshSpinner.stop(`Re-authenticated ${adapter.name} profile "${selected}" — verified active session${identity}.`);
                return true;
            }
            catch (error) {
                refreshSpinner.stop(`Re-authentication failed for "${selected}": ${error.message}`, 2);
                process.exitCode = 1;
                return false;
            }
        }
    }
    catch (error) {
        spinner.stop(`Failed to switch ${adapter.name} to "${selected}": ${error.message}`, 2);
        process.exitCode = 1;
        return false;
    }
}
export function looksLikeExpiredCredential(message) {
    return /logged out|not logged in|unauthori[sz]ed|invalid (?:access )?token|token (?:is not valid|not valid)|(?:specified|provided) token is not valid|invalidclienttokenid|expiredtoken|token (?:has )?(?:expired|revoked|invalid)|expired token|revoked token|invalid jwt|jwt expired|sso session expired|authentication required|login required|session expired/i.test(message);
}
