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
type Credential = {
    token: string;
    source: string;
    kind: 'env' | 'file' | 'keyring';
    path?: string;
    service?: string;
    account?: string;
    nativeTarget?: string;
};
export declare class SupabaseAdapter extends FileStateAdapter {
    readonly name = "supabase";
    protected readonly executable = "supabase";
    protected readonly loginArgs: string[];
    protected statePath(): string;
    private filePaths;
    private displayPath;
    protected keyring(): Promise<KeyringModule | undefined>;
    private readKeyring;
    private keyringCredential;
    private keyringLabel;
    protected readWindowsKeyring(): Promise<Credential | undefined>;
    private findCredential;
    hasAuthentication(): Promise<boolean>;
    saveProfile(profileName: string): Promise<void>;
    protected exportState(): Promise<Buffer | undefined>;
    getCredentialDiagnostic(): Promise<CredentialDiagnostic>;
    protected importState(state: Buffer): Promise<void>;
    private decodeToken;
    private writeFileToken;
    private writeKeyring;
    verify(): Promise<VerificationResult>;
    getCurrentIdentity(): Promise<string | undefined>;
}
export {};
