import * as p from '@clack/prompts';
import type { ToolAdapter } from '../adapters/base.js';

type SelectOptions = { message: string; options: { value: string; label?: string; hint?: string }[] };
export interface SwitchUI {
  select(options: SelectOptions): Promise<string | symbol>;
  isCancel(value: unknown): boolean;
  spinner(): ReturnType<typeof p.spinner>;
}
const defaultUI: SwitchUI = { select: (options) => p.select(options), isCancel: p.isCancel, spinner: p.spinner };

export async function runSwitch(
  adapters: ToolAdapter[],
  toolName?: string,
  profileName?: string,
  auto = false,
  ui: SwitchUI = defaultUI,
): Promise<void> {
  let adapter: ToolAdapter;
  if (toolName) {
    const match = adapters.find((candidate) => candidate.name === toolName);
    if (!match) throw new Error(`Unsupported tool "${toolName}". Supported tools: ${adapters.map(({ name }) => name).join(', ')}.`);
    adapter = match;
  } else {
    const choices: { value: string; label: string }[] = [];
    for (const candidate of adapters) {
      const profiles = await candidate.listProfiles();
      if (!profiles.length) continue;
      const active = await candidate.getCurrentProfile();
      choices.push({ value: candidate.name, label: `${candidate.name} (active: ${active ?? 'none'})` });
    }
    if (!choices.length) throw new Error('No saved profiles found. Save one with "accounts detect <tool>" or "accounts <tool> login" first.');
    const choice = await ui.select({ message: 'Choose a CLI tool to switch', options: choices });
    if (ui.isCancel(choice)) throw new Error('Cancelled.');
    adapter = adapters.find((candidate) => candidate.name === (choice as string))!;
  }

  const profiles = await adapter.listProfiles();
  if (!profiles.length) throw new Error(`No ${adapter.name} profiles saved. Run "accounts detect ${adapter.name}" or "accounts ${adapter.name} login" first.`);
  const current = await adapter.getCurrentProfile();
  let selected = profileName;
  if (auto) {
    if (profiles.length !== 2) throw new Error('--auto requires exactly two saved profiles.');
    selected = profiles.find((name) => name !== current);
  } else if (!selected) {
    const choice = await ui.select({
      message: `Select ${adapter.name} profile`,
      options: profiles.map((name) => ({ value: name, label: name === current ? `${name} (active)` : name })),
    });
    if (ui.isCancel(choice)) throw new Error('Cancelled.');
    selected = choice as string;
  }
  if (!profiles.includes(selected!)) throw new Error(`Unknown profile "${selected}". Available: ${profiles.join(', ')}.`);

  const spinner = ui.spinner();
  spinner.start(`Switching ${adapter.name} to ${selected} and verifying session...`);
  try {
    await adapter.activateProfile(selected!);
    const verification = await adapter.verify();
    if (verification.ok) {
      const identity = verification.identity ? ` (${verification.identity})` : '';
      spinner.stop(`Switched ${adapter.name} to "${selected}" — verified active session${identity}.`);
    } else {
      spinner.stop(`Activated "${selected}", but verification failed: ${verification.message}`, 2);
      process.exitCode = 1;
    }
  } catch (error) {
    spinner.stop(`Failed to switch ${adapter.name} to "${selected}": ${(error as Error).message}`, 2);
    process.exitCode = 1;
  }
}
