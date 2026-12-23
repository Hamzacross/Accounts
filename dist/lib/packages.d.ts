export type PackageProfiles = Record<string, string>;
export declare class PackageStore {
    readonly root: string;
    private readonly filePath;
    private validateMapping;
    private readAll;
    private writeAll;
    list(): Promise<string[]>;
    get(name: string): Promise<PackageProfiles | undefined>;
    save(name: string, mapping: PackageProfiles): Promise<void>;
    remove(name: string): Promise<void>;
}
