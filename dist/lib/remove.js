import * as p from '@clack/prompts';
const defaultUI = { select: (options) => p.select(options), isCancel: p.isCancel };
export async function runRemove(adapters, toolName, profileName, ui = defaultUI) {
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
            throw new Error('No saved profiles to remove.');
        const choice = await ui.select({ message: 'Choose a CLI tool', options: choices });
        if (ui.isCancel(choice))
            throw new Error('Cancelled.');
        adapter = adapters.find(({ name }) => name === choice);
    }
    const profiles = await adapter.listProfiles();
    if (!profiles.length)
        throw new Error(`No ${adapter.name} profiles saved.`);
    const active = await adapter.getCurrentProfile();
    let selected = profileName;
    if (!selected) {
        const choice = await ui.select({
            message: `Select ${adapter.name} profile to remove`,
            options: profiles.map((name) => ({ value: name, label: name === active ? `${name} (active)` : name })),
        });
        if (ui.isCancel(choice))
            throw new Error('Cancelled.');
        selected = choice;
    }
    if (!profiles.includes(selected))
        throw new Error(`Unknown profile "${selected}". Available: ${profiles.join(', ')}.`);
    await adapter.removeProfile(selected);
    p.log.success(`Removed ${adapter.name} profile "${selected}". Native CLI credentials were not erased.`);
}
