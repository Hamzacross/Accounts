import { type CredentialDiagnostic, type ToolAdapter, type VerificationResult } from './base.js';
export declare class AwsAdapter implements ToolAdapter {
    readonly name = "aws";
    private readonly executable;
    private readonly store;
    detect(): boolean;
    hasAuthentication(): Promise<boolean>;
    login(): Promise<void>;
    loginProfile(profileName: string): Promise<void>;
    reauthenticateProfile(profileName: string): Promise<void>;
    private configPath;
    private credentialsPath;
    private profileNames;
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
