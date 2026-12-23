import type { ToolAdapter } from '../adapters/base.js';
import type { PackageProfiles, PackageStore } from './packages.js';
type SelectOption = {
    value: string;
    label?: string;
    hint?: string;
};
export interface PackageUI {
    text(options: {
        message: string;
        placeholder?: string;
        validate?: (value: string) => string | undefined;
    }): Promise<string | symbol>;
    select(options: {
        message: string;
        options: SelectOption[];
        initialValue?: string;
    }): Promise<string | symbol>;
    multiselect(options: {
        message: string;
        options: SelectOption[];
        initialValues?: string[];
    }): Promise<string[] | symbol>;
    isCancel(value: unknown): boolean;
}
export declare function formatPackageMapping(adapters: ToolAdapter[], mapping: PackageProfiles): string;
export declare function runPackageNew(adapters: ToolAdapter[], store: PackageStore, name?: string, ui?: PackageUI): Promise<void>;
export declare function runPackageEdit(adapters: ToolAdapter[], store: PackageStore, name?: string, ui?: PackageUI): Promise<void>;
export declare function runPackageList(adapters: ToolAdapter[], store: PackageStore, write?: (line: string) => void): Promise<void>;
export declare function runPackageRemove(store: PackageStore, name?: string, ui?: PackageUI): Promise<void>;
export type PackageProfileSwitcher = (adapter: ToolAdapter, profileName: string) => Promise<boolean>;
export declare function runPackageSwitch(adapters: ToolAdapter[], store: PackageStore, packageName?: string, ui?: PackageUI, switchProfile?: PackageProfileSwitcher): Promise<void>;
export {};
