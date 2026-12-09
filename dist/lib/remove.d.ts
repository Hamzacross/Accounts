import type { ToolAdapter } from '../adapters/base.js';
type SelectOptions = {
    message: string;
    options: {
        value: string;
        label?: string;
        hint?: string;
    }[];
};
export interface RemoveUI {
    select(options: SelectOptions): Promise<string | symbol>;
    isCancel(value: unknown): boolean;
}
export declare function runRemove(adapters: ToolAdapter[], toolName?: string, profileName?: string, ui?: RemoveUI): Promise<void>;
export {};
