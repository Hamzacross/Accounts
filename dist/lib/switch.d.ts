import * as p from '@clack/prompts';
import type { ToolAdapter } from '../adapters/base.js';
type SelectOptions = {
    message: string;
    options: {
        value: string;
        label?: string;
        hint?: string;
    }[];
};
export interface SwitchUI {
    select(options: SelectOptions): Promise<string | symbol>;
    isCancel(value: unknown): boolean;
    spinner(): ReturnType<typeof p.spinner>;
}
export declare function runSwitch(adapters: ToolAdapter[], toolName?: string, profileName?: string, auto?: boolean, ui?: SwitchUI): Promise<void>;
export {};
