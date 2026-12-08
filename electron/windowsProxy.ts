import { execFile } from 'node:child_process';
import * as fs from 'node:fs/promises';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const INTERNET_SETTINGS_KEY =
  'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings';

interface ProxyBackup {
  hadAutoConfigURL: boolean;
  autoConfigURL: string;
  hadProxyEnable: boolean;
  proxyEnable: string;
  hadProxyServer: boolean;
  proxyServer: string;
  hadProxyOverride: boolean;
  proxyOverride: string;
}

async function setRegValue(name: string, type: 'REG_SZ' | 'REG_DWORD', value: string): Promise<void> {
  await execFileAsync(
    'reg.exe',
    ['add', INTERNET_SETTINGS_KEY, '/v', name, '/t', type, '/d', value, '/f'],
    { windowsHide: true }
  );
}

async function deleteRegValue(name: string): Promise<void> {
  try {
    await execFileAsync('reg.exe', ['delete', INTERNET_SETTINGS_KEY, '/v', name, '/f'], {
      windowsHide: true,
    });
  } catch {
    // ignore if absent
  }
}

async function refreshWinInet(): Promise<void> {
  const script = `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class WinInetHelper {
  [DllImport("wininet.dll", SetLastError = true)]
  public static extern bool InternetSetOption(IntPtr hInternet, int dwOption, IntPtr lpBuffer, int dwBufferLength);
}
"@
[WinInetHelper]::InternetSetOption([IntPtr]::Zero, 39, [IntPtr]::Zero, 0) | Out-Null
[WinInetHelper]::InternetSetOption([IntPtr]::Zero, 37, [IntPtr]::Zero, 0) | Out-Null
`;
  try {
    await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { windowsHide: true }
    );
  } catch {
    // Non-fatal
  }
}

/**
 * Restore Windows WinINet proxy settings if a legacy `proxy-backup.json` file exists.
 */
export async function restoreSystemProxy(backupFilePath: string): Promise<boolean> {
  let raw: string;
  try {
    raw = await fs.readFile(backupFilePath, 'utf-8');
  } catch {
    return false;
  }

  try {
    const backup = JSON.parse(raw) as ProxyBackup;
    if (backup.hadAutoConfigURL && backup.autoConfigURL) {
      await setRegValue('AutoConfigURL', 'REG_SZ', backup.autoConfigURL);
    } else {
      await deleteRegValue('AutoConfigURL');
    }

    if (backup.hadProxyEnable) {
      await setRegValue('ProxyEnable', 'REG_DWORD', backup.proxyEnable || '0');
    } else {
      await setRegValue('ProxyEnable', 'REG_DWORD', '0');
    }

    if (backup.hadProxyServer && backup.proxyServer) {
      await setRegValue('ProxyServer', 'REG_SZ', backup.proxyServer);
    } else {
      await deleteRegValue('ProxyServer');
    }

    if (backup.hadProxyOverride && backup.proxyOverride) {
      await setRegValue('ProxyOverride', 'REG_SZ', backup.proxyOverride);
    } else {
      await deleteRegValue('ProxyOverride');
    }

    await refreshWinInet();
  } finally {
    await fs.unlink(backupFilePath).catch(() => {});
  }
  return true;
}
