export declare class ProfileStore {
    readonly root: string;
    private profilePath;
    private metadataPath;
    save(tool: string, name: string, state: Buffer): Promise<void>;
    backup(tool: string, source: string, state: Buffer): Promise<string>;
    read(tool: string, name: string): Promise<Buffer | undefined>;
    list(tool: string): Promise<string[]>;
    remove(tool: string, name: string): Promise<void>;
    getActive(tool: string): Promise<string | undefined>;
    setActive(tool: string, name: string | undefined): Promise<void>;
    setDetected(tools: string[]): Promise<void>;
    getDetected(): Promise<string[]>;
    hasConfig(): Promise<boolean>;
    private updateNames;
    private readConfig;
    private writeConfig;
}
export declare function validateProfileName(name: string): string;
