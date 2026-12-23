import * as p from '@clack/prompts';
import { validateProfileName } from './store.js';
import { runSwitch } from './switch.js';
const defaultUI = {
    text: (options) => p.text(options),
    select: (options) => p.select(options),
    multiselect: (options) => p.multiselect({ ...options, required: true }),
    isCancel: (value) => p.isCancel(value),
};
function orderedTools(adapters, mapping) {
    const known = adapters.map((adapter) => adapter.name);
    return [...known.filter((name) => name in mapping), ...Object.keys(mapping).filter((name) => !known.includes(name))];
}
export function formatPackageMapping(adapters, mapping) {
    return orderedTools(adapters, mapping).map((tool) => `${tool}=${mapping[tool]}`).join(', ');
}
async function promptPackageName(ui) {
    const answer = await ui.text({
        message: 'Name this package',
        placeholder: 'work or personal',
        validate(value) { try {
            validateProfileName(value);
        }
        catch (error) {
            return error.message;
        } },
    });
    if (ui.isCancel(answer))
        throw new Error('Cancelled.');
    return validateProfileName(String(answer));
}
async function resolvePackageName(store, name, ui, message) {
    if (name !== undefined) {
        const valid = validateProfileName(name);
        if (!(await store.get(valid)))
            throw new Error(`Package "${valid}" was not found.`);
        return valid;
    }
    const names = await store.list();
    if (!names.length)
        throw new Error('No packages saved. Create one with "accounts package new".');
    const choice = await ui.select({ message, options: names.map((value) => ({ value, label: value })) });
    if (ui.isCancel(choice))
        throw new Error('Cancelled.');
    const selected = String(choice);
    if (!names.includes(selected))
        throw new Error(`Unknown package "${selected}".`);
    return selected;
}
async function selectPackageProfiles(adapters, ui, packageName, existing) {
    const available = new Map();
    for (const adapter of adapters) {
        const profiles = await adapter.listProfiles();
        if (profiles.length)
            available.set(adapter, profiles);
    }
    const tools = [...available.keys()];
    if (!tools.length)
        throw new Error('No saved profiles found. Create profiles with "accounts new" first.');
    const initialTools = existing ? tools.map((adapter) => adapter.name).filter((name) => Boolean(existing[name])) : [];
    const selected = await ui.multiselect({
        message: `Select tools for package "${packageName}"`,
        options: tools.map((adapter) => ({ value: adapter.name, label: adapter.name, hint: (available.get(adapter) ?? []).join(', ') })),
        initialValues: initialTools,
    });
    if (ui.isCancel(selected))
        throw new Error('Cancelled.');
    const selectedTools = new Set(Array.isArray(selected) ? selected : []);
    const mapping = {};
    for (const adapter of tools) {
        if (!selectedTools.has(adapter.name))
            continue;
        const profiles = available.get(adapter);
        const active = await adapter.getCurrentProfile();
        if (profiles.length === 1) {
            mapping[adapter.name] = profiles[0];
            continue;
        }
        const current = existing?.[adapter.name];
        const preferred = current && profiles.includes(current) ? current : active && profiles.includes(active) ? active : undefined;
        const answer = await ui.select({
            message: `Select ${adapter.name} profile for package "${packageName}"`,
            options: profiles.map((name) => ({ value: name, label: name === active ? `${name} (active)` : name })),
            ...(preferred ? { initialValue: preferred } : {}),
        });
        if (ui.isCancel(answer))
            throw new Error('Cancelled.');
        const profile = String(answer);
        if (!profiles.includes(profile))
            throw new Error(`Unknown ${adapter.name} profile "${profile}".`);
        mapping[adapter.name] = profile;
    }
    if (!Object.keys(mapping).length)
        throw new Error('A package must include at least one tool profile.');
    return mapping;
}
export async function runPackageNew(adapters, store, name, ui = defaultUI) {
    const packageName = name === undefined ? await promptPackageName(ui) : validateProfileName(name);
    if (await store.get(packageName))
        throw new Error(`Package "${packageName}" already exists. Use "accounts package edit ${packageName}".`);
    const mapping = await selectPackageProfiles(adapters, ui, packageName);
    await store.save(packageName, mapping);
    p.log.success(`Created package "${packageName}": ${formatPackageMapping(adapters, mapping)}.`);
}
export async function runPackageEdit(adapters, store, name, ui = defaultUI) {
    const packageName = await resolvePackageName(store, name, ui, 'Select package to edit');
    const existing = (await store.get(packageName));
    const mapping = await selectPackageProfiles(adapters, ui, packageName, existing);
    await store.save(packageName, mapping);
    p.log.success(`Updated package "${packageName}": ${formatPackageMapping(adapters, mapping)}.`);
}
export async function runPackageList(adapters, store, write = console.log) {
    const names = await store.list();
    if (!names.length) {
        write('No packages saved. Create one with "accounts package new".');
        return;
    }
    const profileCache = new Map();
    for (const name of names) {
        const mapping = (await store.get(name)) ?? {};
        const parts = [];
        for (const tool of orderedTools(adapters, mapping)) {
            const profile = mapping[tool];
            let profiles = profileCache.get(tool);
            if (!profiles) {
                profiles = await adapters.find((adapter) => adapter.name === tool)?.listProfiles() ?? [];
                profileCache.set(tool, profiles);
            }
            parts.push(`${tool}=${profile}${profiles.includes(profile) ? '' : ' (missing)'}`);
        }
        write(`${name}: ${parts.join(', ')}`);
    }
}
export async function runPackageRemove(store, name, ui = defaultUI) {
    const packageName = await resolvePackageName(store, name, ui, 'Select package to remove');
    await store.remove(packageName);
    p.log.success(`Removed package "${packageName}". Saved profiles and native credentials were not changed.`);
}
export async function runPackageSwitch(adapters, store, packageName, ui = defaultUI, switchProfile = (adapter, profile) => runSwitch([adapter], adapter.name, profile, false)) {
    const name = await resolvePackageName(store, packageName, ui, 'Select package to switch');
    const mapping = (await store.get(name));
    const entries = [];
    for (const tool of orderedTools(adapters, mapping)) {
        const adapter = adapters.find((candidate) => candidate.name === tool);
        if (!adapter)
            throw new Error(`Package "${name}" references unsupported tool "${tool}".`);
        const profile = mapping[tool];
        const profiles = await adapter.listProfiles();
        if (!profiles.includes(profile))
            throw new Error(`Package "${name}" references missing ${tool} profile "${profile}". Update it with "accounts package edit ${name}".`);
        entries.push({ adapter, profile });
    }
    if (!entries.length)
        throw new Error(`Package "${name}" has no tools.`);
    let allOk = true;
    for (const { adapter, profile } of entries) {
        const ok = await switchProfile(adapter, profile);
        if (!ok)
            allOk = false;
    }
    if (!allOk) {
        process.exitCode = 1;
        return;
    }
    p.log.success(`Switched package "${name}": ${formatPackageMapping(adapters, mapping)}.`);
}
