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
    confirm(options: {
        message: string;
        initialValue?: boolean;
        active?: string;
        inactive?: string;
    }): Promise<boolean | symbol>;
    spinner(): ReturnType<typeof p.spinner>;
}
export declare function runSwitch(adapters: ToolAdapter[], toolName?: string, profileName?: string, auto?: boolean, ui?: SwitchUI): Promise<boolean>;
export declare function looksLikeExpiredCredential(message: string): boolean;
export {};
