#!/usr/bin/env node
import { Command } from 'commander';
import * as p from '@clack/prompts';
import { SupabaseAdapter } from './adapters/supabase.js';
import { VercelAdapter } from './adapters/vercel.js';
import { CloudflareAdapter } from './adapters/cloudflare.js';
import { AwsAdapter } from './adapters/aws.js';
import { ProfileStore, validateProfileName } from './lib/store.js';
import { runSwitch } from './lib/switch.js';
import { runRemove } from './lib/remove.js';
import { renderStatus } from './lib/status.js';
import { PackageStore } from './lib/packages.js';
import { runPackageEdit, runPackageList, runPackageNew, runPackageRemove, runPackageSwitch } from './lib/package-commands.js';
const adapters = [new SupabaseAdapter(), new VercelAdapter(), new CloudflareAdapter(), new AwsAdapter()];
const byName = new Map(adapters.map((adapter) => [adapter.name, adapter]));
const store = new ProfileStore();
const packageStore = new PackageStore();
const program = new Command();
program.name('accounts').description('Manage accounts for developer command-line tools').version('1.0.4-dev.0');
program.action(async () => {
    if (!(await store.hasConfig()))
        await initialize();
    else
        await showStatus();
});
async function initialize(selectedTool) {
    const targets = selectedTool ? [adapterFor(selectedTool)] : adapters;
    const found = targets.filter((adapter) => adapter.detect());
    const foundNames = new Set(found.map((adapter) => adapter.name));
    const detected = selectedTool
        ? [...new Set([...(await store.getDetected()).filter((name) => name !== selectedTool), ...foundNames])]
        : [...foundNames];
    await store.setDetected(detected);
    p.log.success(found.length ? `Detected CLIs: ${found.map((adapter) => adapter.name).join(', ')}` : (selectedTool ? `${selectedTool} CLI was not found on PATH.` : 'No supported CLIs found on PATH.'));
    for (const adapter of found) {
        const profiles = await adapter.listProfiles();
        if (profiles.length) {
            if (adapter.saveDetectedProfile && profiles.includes('main') && !(await adapter.getCurrentProfile())) {
                await adapter.saveProfile('main');
                p.log.success(`Activated existing ${adapter.name} profile "main".`);
            }
            continue;
        }
        if (!(await adapter.hasAuthentication())) {
            console.log(`${adapter.name} is installed but not logged in. Run "accounts ${adapter.name} login" or "accounts new ${adapter.name}".`);
            continue;
        }
        const answer = await p.confirm({
            message: adapter.detectedProfilePrompt?.('main') ?? `Detected an active ${adapter.name} session. Save it as the 'main' profile?`,
            initialValue: true,
        });
        if (p.isCancel(answer) || !answer)
            continue;
        if (adapter.saveDetectedProfile)
            await adapter.saveDetectedProfile('main');
        else
            await adapter.saveProfile('main');
        p.log.success(`Saved and activated ${adapter.name} profile "main".`);
    }
}
async function showStatus() { await renderStatus(adapters); }
function adapterFor(name) {
    const adapter = byName.get(name);
    if (!adapter)
        throw new Error(`Unsupported tool "${name}". Supported tools: ${[...byName.keys()].join(', ')}.`);
    return adapter;
}
async function promptProfileName(toolName) {
    const answer = await p.text({ message: `Name this ${toolName} profile`, placeholder: 'personal or work', validate(value) { try {
            validateProfileName(value);
        }
        catch (error) {
            return error.message;
        } } });
    if (p.isCancel(answer))
        throw new Error('Cancelled.');
    return validateProfileName(answer);
}
async function createProfile(adapter) {
    const name = await promptProfileName(adapter.name);
    if ((await adapter.listProfiles()).includes(name))
        throw new Error(`${adapter.name} profile "${name}" already exists. Choose another name or remove it first.`);
    if (!adapter.detect())
        throw new Error(`${adapter.name} CLI was not found on PATH.`);
    console.log(`Starting ${adapter.name} login. Complete its prompts, then the session will be saved as "${name}".`);
    if (adapter.loginProfile)
        await adapter.loginProfile(name);
    else
        await adapter.login();
    await adapter.saveProfile(name);
    const result = await adapter.verify();
    if (result.ok)
        p.log.success(`Saved and activated ${adapter.name} profile "${name}".`);
    else {
        console.warn(`Saved ${adapter.name} profile "${name}", but verification failed: ${result.message}`);
        process.exitCode = 1;
    }
}
async function promptAdapter() {
    const choice = await p.select({ message: 'Choose a CLI account type', options: adapters.map((adapter) => ({ value: adapter.name, label: adapter.name })) });
    if (p.isCancel(choice))
        throw new Error('Cancelled.');
    return adapterFor(choice);
}
program.command('init [tool]').description('Scan PATH for supported CLIs; optionally limit to one tool').action(async (tool) => initialize(tool));
program.command('detect [tool]').alias('scan').description('Detect CLIs and offer to save active sessions; optionally limit to one tool').action(async (tool) => initialize(tool));
program.command('new [tool]').description('Create a profile: choose a supported CLI, name it, then log in or configure it').action(async (tool) => {
    const adapter = tool ? adapterFor(tool) : await promptAdapter();
    await createProfile(adapter);
});
program.command('doctor').description('Diagnose CLI availability and credential backends safely').action(async () => {
    let failed = false;
    for (const adapter of adapters) {
        const installed = adapter.detect();
        const version = installed ? await adapter.getVersion() : undefined;
        const credential = await adapter.getCredentialDiagnostic();
        console.log(`${adapter.name}: ${installed ? `installed${version ? ` (${version})` : ''}` : 'not found on PATH'}`);
        if (!installed)
            failed = true;
        console.log(`  Credential: ${credential.source ?? 'not found'}${credential.maskedToken ? ` [${credential.maskedToken}]` : ''}`);
        if (credential.warning)
            console.warn(`  Warning: ${credential.warning}`);
        if (installed) {
            const result = await adapter.verify();
            console.log(`  Verification: ${result.ok ? 'OK' : 'FAILED'} — ${result.message}`);
            if (!result.ok)
                failed = true;
        }
    }
    if (failed)
        process.exitCode = 1;
});
program.command('status').alias('list').description('Show installed tools, saved profiles, and credential backends').action(async () => showStatus());
program.command('remove [tool] [profile]').description('Remove a saved profile; choose a tool/profile interactively when omitted').action(async (tool, profile) => runRemove(adapters, tool, profile));
program.command('switch [tool] [profile]').description('Switch a saved account profile; choose a tool/profile interactively when omitted').option('--auto', 'Toggle between exactly two saved profiles').action(async (tool, profile, options = {}) => { await runSwitch(adapters, tool, profile, Boolean(options.auto)); });
const packageCommand = program.command('package').description('Manage packages that switch profiles across tools together').action(async () => runPackageList(adapters, packageStore));
packageCommand.command('new [name]').description('Create a package by selecting tools and profiles').action(async (name) => runPackageNew(adapters, packageStore, name));
packageCommand.command('list').description('List saved packages and their profiles').action(async () => runPackageList(adapters, packageStore));
packageCommand.command('remove [name]').description('Remove a saved package without touching profiles or credentials').action(async (name) => runPackageRemove(packageStore, name));
packageCommand.command('edit [name]').description('Edit the tools and profiles in a saved package').action(async (name) => runPackageEdit(adapters, packageStore, name));
packageCommand.command('switch [name]').description('Switch every profile in a saved package').action(async (name) => runPackageSwitch(adapters, packageStore, name));
for (const adapter of adapters) {
    const tool = program.command(adapter.name).description(`Manage ${adapter.name} accounts`);
    tool.command('login').description('Log in through the native CLI and save the session as a profile').action(async () => createProfile(adapter));
    tool.command('switch [profile]').description('Switch account profile').option('--auto', 'Toggle between exactly two saved profiles').action(async (profile, options) => { await runSwitch([adapter], adapter.name, profile, Boolean(options.auto)); });
    tool.command('verify').description('Verify the active native CLI identity without changing credentials').action(async () => {
        if (!adapter.detect())
            throw new Error(`${adapter.name} CLI was not found on PATH.`);
        const result = await adapter.verify();
        if (result.ok)
            p.log.success(result.identity ? `Verified ${adapter.name} identity: ${result.identity}` : result.message);
        else {
            p.log.error(result.message);
            process.exitCode = 1;
        }
    });
    tool.command('remove [profile]').description('Remove a saved profile; choose interactively when omitted').action(async (profile) => runRemove([adapter], adapter.name, profile));
    tool.command('logout').description('Remove the currently active saved profile').action(async () => {
        const active = await adapter.getCurrentProfile();
        if (!active)
            throw new Error(`No active saved ${adapter.name} profile.`);
        await adapter.removeProfile(active);
        p.log.success(`Removed active profile "${active}" from accounts. Native CLI credentials were not erased.`);
    });
}
program.addHelpCommand('help [command...]', 'Show help for a command');
function commandReference(parent, prefix) {
    return parent.commands.flatMap((child) => {
        if (child.name() === 'help')
            return [];
        const args = child.registeredArguments.map((arg) => arg.required ? `<${arg.name()}>` : `[${arg.name()}]`).join(' ');
        const options = child.options.map((option) => option.flags).join(' ');
        const usage = [child.name(), args, options].filter(Boolean).join(' ');
        const line = `  ${prefix} ${usage} — ${child.description() || 'No description'}`;
        return [line, ...commandReference(child, `${prefix} ${child.name()}`)];
    });
}
program.addHelpText('after', `\nCommand reference:\n  accounts — show profile and login status\n${commandReference(program, 'accounts').join('\n')}\n\nUse "accounts help <command>" for command-specific options.`);
program.showHelpAfterError();
try {
    await program.parseAsync(process.argv);
}
catch (error) {
    p.log.error(error.message);
    process.exitCode = 1;
}
