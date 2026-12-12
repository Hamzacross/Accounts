import { ProfileStore } from '../lib/store.js';
export interface VerificationResult {
    ok: boolean;
    identity?: string;
    message: string;
}
export interface CredentialDiagnostic {
    source?: string;
    maskedToken?: string;
    warning?: string;
}
export interface ToolAdapter {
    readonly name: string;
    detect(): boolean;
    hasAuthentication(): Promise<boolean>;
    detectedProfilePrompt?(profileName: string): string;
    unprofiledAuthHint?(): string;
    saveDetectedProfile?(profileName: string): Promise<void>;
    login(): Promise<void>;
    loginProfile?(profileName: string): Promise<void>;
    reauthenticateProfile?(profileName: string): Promise<void>;
    saveProfile(profileName: string): Promise<void>;
    activateProfile(profileName: string): Promise<void>;
    switchHint?(profileName: string): string;
    getCurrentIdentity(): Promise<string | undefined>;
    getCredentialDiagnostic(): Promise<CredentialDiagnostic>;
    verify(): Promise<VerificationResult>;
    getVersion(): Promise<string | undefined>;
    listProfiles(): Promise<string[]>;
    getCurrentProfile(): Promise<string | undefined>;
    removeProfile(profileName: string): Promise<void>;
}
export declare function maskSecret(secret: string): string;
export declare function firstCliErrorLine(stderr: string, stdout: string, fallback: string): string;
export declare function spawnCli(executable: string, args: string[], options?: any): import("child_process").SpawnSyncReturns<string>;
export declare abstract class FileStateAdapter implements ToolAdapter {
    abstract readonly name: string;
    protected abstract readonly executable: string;
    protected abstract readonly loginArgs: string[];
    protected abstract statePath(): string;
    protected readonly store: ProfileStore;
    detect(): boolean;
    hasAuthentication(): Promise<boolean>;
    login(): Promise<void>;
    saveProfile(profileName: string): Promise<void>;
    activateProfile(profileName: string): Promise<void>;
    listProfiles(): Promise<string[]>;
    getCurrentProfile(): Promise<string | undefined>;
    removeProfile(profileName: string): Promise<void>;
    getCurrentIdentity(): Promise<string | undefined>;
    getVersion(): Promise<string | undefined>;
    getCredentialDiagnostic(): Promise<CredentialDiagnostic>;
    verify(): Promise<VerificationResult>;
    protected exportState(): Promise<Buffer | undefined>;
    protected importState(state: Buffer): Promise<void>;
    protected backupCredential(source: string, state: Buffer): Promise<string>;
    protected homePath(...parts: string[]): string;
}
