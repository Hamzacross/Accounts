export declare function readWindowsCredentials(targets: string[]): {
    target: string;
    secret: string;
} | undefined;
export declare function readWindowsCredential(target: string): string | undefined;
export declare function writeWindowsCredential(target: string, username: string, secret: string): void;
export declare function deleteWindowsCredential(target: string): void;
