import { FileStateAdapter, type CredentialDiagnostic, type VerificationResult } from './base.js';
type KeyringEntry = {
    getPassword(): string | null;
    setPassword(password: string): void;
};
type KeyringCredential = {
    account: string;
    password: string;
};
type KeyringModule = {
    Entry: new (service: string, account: string) => KeyringEntry;
    findCredentials?: (service: string, target?: string) => KeyringCredential[];
};
type KeyringPair = {
    service: string;
    account: string;
    target: string;
};
type KeyringLocation = {
    token: string;
    pair: KeyringPair;
    source: string;
};
type VercelProfile = {
    format: 'accounts-vercel-v1';
    auth: string;
    config?: string;
    keyring?: {
        target: string;
        service?: string;
        account?: string;
        token: string;
    };
};
export declare class VercelAdapter extends FileStateAdapter {
    readonly name = "vercel";
    protected readonly executable = "vercel";
    protected readonly loginArgs: string[];
    private dataDirectories;
    protected statePath(): string;
    private readToken;
    private fileLocations;
    protected keyring(): Promise<KeyringModule | undefined>;
    protected findKeyringCredential(): Promise<KeyringLocation | undefined>;
    private readConfig;
    private findConfigFile;
    protected exportState(): Promise<Buffer | undefined>;
    saveProfile(profileName: string): Promise<void>;
    private authIdentity;
    private syncActiveProfileSnapshot;
    activateProfile(profileName: string): Promise<void>;
    private decodeProfile;
    protected importState(state: Buffer): Promise<void>;
    private readTokenFromBuffer;
    private writeCredentialFile;
    protected writeKeyring(entry: NonNullable<VercelProfile['keyring']>, token: string): Promise<void>;
    getCredentialDiagnostic(): Promise<CredentialDiagnostic>;
    verify(): Promise<VerificationResult>;
    getCurrentIdentity(): Promise<string | undefined>;
}
export {};
