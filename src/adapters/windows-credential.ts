import { spawnSync } from 'node:child_process';

const POWERSHELL = String.raw`
$ErrorActionPreference = 'Stop'
$payloadText = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadToEnd().Trim()))
$payload = ConvertFrom-Json -InputObject $payloadText
$nativeSource = @'
using System;
using System.Runtime.InteropServices;
[StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
public struct AccountsNativeCredential {
  public UInt32 Flags;
  public UInt32 Type;
  public IntPtr TargetName;
  public IntPtr Comment;
  public long LastWritten;
  public UInt32 CredentialBlobSize;
  public IntPtr CredentialBlob;
  public UInt32 Persist;
  public UInt32 AttributeCount;
  public IntPtr Attributes;
  public IntPtr TargetAlias;
  public IntPtr UserName;
}
public static class AccountsCredentialApi {
  [DllImport("advapi32.dll", EntryPoint = "CredReadW", CharSet = CharSet.Unicode, SetLastError = true)]
  public static extern bool CredRead(string target, UInt32 type, UInt32 flags, out IntPtr credential);
  [DllImport("advapi32.dll", EntryPoint = "CredWriteW", CharSet = CharSet.Unicode, SetLastError = true)]
  public static extern bool CredWrite(ref AccountsNativeCredential credential, UInt32 flags);
  [DllImport("advapi32.dll", EntryPoint = "CredDeleteW", CharSet = CharSet.Unicode, SetLastError = true)]
  public static extern bool CredDelete(string target, UInt32 type, UInt32 flags);
  [DllImport("advapi32.dll", EntryPoint = "CredFree", SetLastError = false)]
  public static extern void CredFree(IntPtr credential);
}
'@
Add-Type -TypeDefinition $nativeSource
switch ([string]$payload.operation) {
  'read' {
    $targets = ConvertFrom-Json -InputObject ([string]$payload.targets)
    foreach ($target in $targets) {
      $credentialPointer = [IntPtr]::Zero
      if (![AccountsCredentialApi]::CredRead([string]$target, 1, 0, [ref]$credentialPointer)) {
        $errorCode = [Runtime.InteropServices.Marshal]::GetLastWin32Error()
        if ($errorCode -eq 1168) { continue }
        [Console]::Error.Write("CredRead failed ($errorCode)")
        exit 1
      }
      try {
        $credential = [Runtime.InteropServices.Marshal]::PtrToStructure($credentialPointer, [type][AccountsNativeCredential])
        if ($credential.CredentialBlobSize -gt 0) {
          $secretBytes = New-Object byte[] $credential.CredentialBlobSize
          [Runtime.InteropServices.Marshal]::Copy($credential.CredentialBlob, $secretBytes, 0, $secretBytes.Length)
          $result = @{ target = [string]$target; secret = [Convert]::ToBase64String($secretBytes) } | ConvertTo-Json -Compress
          [Console]::Out.Write($result)
          exit 0
        }
      } finally { [AccountsCredentialApi]::CredFree($credentialPointer) }
    }
    exit 2
  }
  'write' {
    $secretBytes = [Convert]::FromBase64String([string]$payload.secret)
    if ($secretBytes.Length -gt 2560) { [Console]::Error.Write('Credential exceeds Windows generic credential size limit'); exit 1 }
    $targetPointer = [Runtime.InteropServices.Marshal]::StringToHGlobalUni([string]$payload.target)
    $userPointer = [Runtime.InteropServices.Marshal]::StringToHGlobalUni([string]$payload.username)
    $blobPointer = [Runtime.InteropServices.Marshal]::AllocHGlobal($secretBytes.Length)
    try {
      [Runtime.InteropServices.Marshal]::Copy($secretBytes, 0, $blobPointer, $secretBytes.Length)
      $credential = New-Object AccountsNativeCredential
      $credential.Flags = 0
      $credential.Type = 1
      $credential.TargetName = $targetPointer
      $credential.CredentialBlobSize = [UInt32]$secretBytes.Length
      $credential.CredentialBlob = $blobPointer
      $credential.Persist = 2
      $credential.UserName = $userPointer
      if (![AccountsCredentialApi]::CredWrite([ref]$credential, 0)) {
        $errorCode = [Runtime.InteropServices.Marshal]::GetLastWin32Error()
        [Console]::Error.Write("CredWrite failed ($errorCode)")
        exit 1
      }
    } finally {
      [Runtime.InteropServices.Marshal]::FreeHGlobal($targetPointer)
      [Runtime.InteropServices.Marshal]::FreeHGlobal($userPointer)
      [Runtime.InteropServices.Marshal]::FreeHGlobal($blobPointer)
    }
  }
  'delete' {
    if (![AccountsCredentialApi]::CredDelete([string]$payload.target, 1, 0)) {
      $errorCode = [Runtime.InteropServices.Marshal]::GetLastWin32Error()
      if ($errorCode -eq 1168) { exit 2 }
      [Console]::Error.Write("CredDelete failed ($errorCode)")
      exit 1
    }
  }
  default { [Console]::Error.Write('Unsupported operation'); exit 1 }
}
`;

function invokeCredentialApi(payload: Record<string, string>): { status: number | null; stdout: string; stderr: string; error?: Error } {
  const result = spawnSync('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', POWERSHELL], {
    input: Buffer.from(JSON.stringify(payload), 'utf8').toString('base64'),
    encoding: 'utf8',
    timeout: 15_000,
    maxBuffer: 1024 * 1024,
    windowsHide: true,
  });
  return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '', error: result.error };
}

export function readWindowsCredentials(targets: string[]): { target: string; secret: string } | undefined {
  const result = invokeCredentialApi({ operation: 'read', targets: JSON.stringify(targets) });
  if (result.error) throw result.error;
  if (result.status === 2) return undefined;
  if (result.status !== 0) throw new Error(result.stderr.trim().split(/\r?\n/)[0] || `Windows credential read exited with code ${result.status ?? 'unknown'}`);
  const value = JSON.parse(result.stdout) as { target: string; secret: string };
  return { target: value.target, secret: Buffer.from(value.secret, 'base64').toString('utf8') };
}

export function readWindowsCredential(target: string): string | undefined {
  return readWindowsCredentials([target])?.secret;
}

export function writeWindowsCredential(target: string, username: string, secret: string): void {
  const result = invokeCredentialApi({ operation: 'write', target, username, secret: Buffer.from(secret, 'utf8').toString('base64') });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stderr.trim().split(/\r?\n/)[0] || `Windows credential write exited with code ${result.status ?? 'unknown'}`);
}

export function deleteWindowsCredential(target: string): void {
  const result = invokeCredentialApi({ operation: 'delete', target });
  if (result.error) throw result.error;
  if (result.status !== 0 && result.status !== 2) throw new Error(result.stderr.trim().split(/\r?\n/)[0] || `Windows credential delete exited with code ${result.status ?? 'unknown'}`);
}
