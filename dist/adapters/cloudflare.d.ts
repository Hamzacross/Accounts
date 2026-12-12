import { type CredentialDiagnostic, type ToolAdapter, type VerificationResult } from './base.js';
export declare function parseCloudflareProfiles(output: string): string[];
export declare class CloudflareAdapter implements ToolAdapter {
    readonly name = "cloudflare";
    private readonly executable;
    private readonly require;
    private readonly store;
    private run;
    detect(): boolean;
    private nativeProfiles;
    private identity;
    hasAuthentication(): Promise<boolean>;
    login(): Promise<void>;
    loginProfile(profileName: string): Promise<void>;
    reauthenticateProfile(profileName: string): Promise<void>;
    detectedProfilePrompt(profileName: string): string;
    unprofiledAuthHint(): string;
    saveDetectedProfile(profileName: string): Promise<void>;
    listProfiles(): Promise<string[]>;
    saveProfile(profileName: string): Promise<void>;
    activateProfile(profileName: string): Promise<void>;
    switchHint(profileName: string): string;
    getCurrentProfile(): Promise<string | undefined>;
    removeProfile(profileName: string): Promise<void>;
    getCurrentIdentity(): Promise<string | undefined>;
    getCredentialDiagnostic(): Promise<CredentialDiagnostic>;
    verify(): Promise<VerificationResult>;
    getVersion(): Promise<string | undefined>;
}
