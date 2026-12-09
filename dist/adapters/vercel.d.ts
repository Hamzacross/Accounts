import { FileStateAdapter, type CredentialDiagnostic } from './base.js';
export declare class VercelAdapter extends FileStateAdapter {
    readonly name = "vercel";
    protected readonly executable = "vercel";
    protected readonly loginArgs: string[];
    protected statePath(): string;
    private paths;
    protected exportState(): Promise<Buffer | undefined>;
    protected importState(state: Buffer): Promise<void>;
    getCredentialDiagnostic(): Promise<CredentialDiagnostic>;
    getCurrentIdentity(): Promise<string | undefined>;
}
