// Reads the foreground window without native Node addons:
// - Windows: one long-lived PowerShell process calling Win32 GetForegroundWindow / GetWindowText /
//   GetWindowThreadProcessId through Add-Type, answering one line per request on stdin.
// - macOS: AppleScript through osascript (needs Accessibility permission for window titles).
// - Linux: xdotool when it is installed.

import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import readline from 'node:readline';

export interface ActiveWindowInfo {
  processName: string;
  windowTitle: string;
  pid: number;
}

export interface ActiveWindowReader {
  readonly supported: boolean;
  get(): Promise<ActiveWindowInfo | null>;
  dispose(): void;
}

const WINDOWS_SCRIPT = String.raw`
$ErrorActionPreference = 'SilentlyContinue'
$ProgressPreference = 'SilentlyContinue'
Add-Type -TypeDefinition @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class MeetPulseWin32 {
  [DllImport("user32.dll")]
  public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  public static extern int GetWindowTextLength(IntPtr hWnd);
  [DllImport("user32.dll")]
  public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
}
"@
function ConvertTo-MeetPulseB64([string]$value) {
  if ($null -eq $value) { $value = '' }
  return [Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes($value))
}
while ($true) {
  $request = [Console]::In.ReadLine()
  if ($null -eq $request -or $request -eq 'exit') { break }
  try {
    $handle = [MeetPulseWin32]::GetForegroundWindow()
    if ($handle -eq [IntPtr]::Zero) {
      [Console]::Out.WriteLine('NONE')
    } else {
      $length = [MeetPulseWin32]::GetWindowTextLength($handle)
      $builder = New-Object System.Text.StringBuilder ([Math]::Max($length + 1, 2))
      [void][MeetPulseWin32]::GetWindowText($handle, $builder, $builder.Capacity)
      $procId = [uint32]0
      [void][MeetPulseWin32]::GetWindowThreadProcessId($handle, [ref]$procId)
      $name = ''
      $proc = Get-Process -Id $procId -ErrorAction SilentlyContinue
      if ($proc) { $name = $proc.ProcessName }
      [Console]::Out.WriteLine('OK|' + $procId + '|' + (ConvertTo-MeetPulseB64 $name) + '|' + (ConvertTo-MeetPulseB64 $builder.ToString()))
    }
  } catch {
    [Console]::Out.WriteLine('ERR|' + (ConvertTo-MeetPulseB64 $_.Exception.Message))
  }
  [Console]::Out.Flush()
}
`;

function decodeB64(value: string | undefined): string {
  return value ? Buffer.from(value, 'base64').toString('utf8') : '';
}

function parseWindowsLine(line: string | null): ActiveWindowInfo | null {
  if (!line) return null;
  if (line === 'NONE') return { processName: '', windowTitle: '', pid: 0 };
  const parts = line.split('|');
  if (parts[0] !== 'OK' || parts.length < 4) return null;
  return { pid: Number(parts[1]) || 0, processName: decodeB64(parts[2]), windowTitle: decodeB64(parts[3]) };
}

interface PowerShellWorker {
  proc: ChildProcessWithoutNullStreams;
  /** Requests waiting for an answer from this particular process, oldest first. */
  waiters: Array<(line: string | null) => void>;
  warm: boolean;
}

class WindowsReader implements ActiveWindowReader {
  readonly supported = true;
  private worker: PowerShellWorker | null = null;
  private consecutiveTimeouts = 0;

  private ensureWorker(): PowerShellWorker {
    const existing = this.worker;
    if (existing && existing.proc.exitCode === null && !existing.proc.killed) return existing;
    const encoded = Buffer.from(WINDOWS_SCRIPT, 'utf16le').toString('base64');
    const proc = spawn(
      'powershell.exe',
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] },
    );
    const worker: PowerShellWorker = { proc, waiters: [], warm: false };
    const lines = readline.createInterface({ input: proc.stdout });
    lines.on('line', (raw) => {
      const line = raw.trim();
      // Only protocol lines answer a request; anything else PowerShell prints is ignored.
      if (line !== 'NONE' && !line.startsWith('OK|') && !line.startsWith('ERR|')) return;
      worker.warm = true;
      const waiter = worker.waiters.shift();
      waiter?.(line);
    });
    proc.stderr.on('data', (chunk: Buffer) => {
      const message = chunk.toString().trim();
      // PowerShell serialises progress records to stderr as CLIXML; they are noise, not errors.
      if (message && !message.startsWith('#< CLIXML') && !message.startsWith('<Objs')) {
        console.warn('[active-window] powershell:', message.slice(0, 300));
      }
    });
    proc.stdin.on('error', () => {
      // The process died; pending requests are flushed by the exit handler.
    });
    proc.on('error', (error) => {
      console.error('[active-window] Could not start PowerShell:', error);
      this.handleExit(worker);
    });
    proc.on('exit', () => this.handleExit(worker));
    this.worker = worker;
    return worker;
  }

  private handleExit(worker: PowerShellWorker): void {
    if (this.worker === worker) this.worker = null;
    const pending = worker.waiters.splice(0);
    for (const waiter of pending) waiter(null);
  }

  get(): Promise<ActiveWindowInfo | null> {
    return new Promise((resolve) => {
      let worker: PowerShellWorker;
      try {
        worker = this.ensureWorker();
      } catch (error) {
        console.error('[active-window] PowerShell unavailable:', error);
        resolve(null);
        return;
      }
      let settled = false;
      // The first request also pays for compiling the Win32 bindings, so it gets a longer timeout.
      const timeoutMs = worker.warm ? 3000 : 10000;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        resolve(null);
        this.consecutiveTimeouts += 1;
        if (this.consecutiveTimeouts >= 4) {
          this.consecutiveTimeouts = 0;
          console.warn('[active-window] PowerShell stopped answering, restarting it.');
          worker.proc.kill();
        }
      }, timeoutMs);
      // The waiter stays queued even after a timeout so a late answer is consumed by it,
      // which keeps requests and answers aligned.
      worker.waiters.push((line) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.consecutiveTimeouts = 0;
        resolve(parseWindowsLine(line));
      });
      worker.proc.stdin.write('q\n');
    });
  }

  dispose(): void {
    const proc = this.worker?.proc;
    this.worker = null;
    if (!proc) return;
    try {
      proc.stdin.write('exit\n');
      proc.stdin.end();
    } catch {
      // Already closed.
    }
    setTimeout(() => {
      if (proc.exitCode === null) proc.kill();
    }, 1000);
  }
}

const MAC_SCRIPT_LINES = [
  'tell application "System Events"',
  'set frontProc to first application process whose frontmost is true',
  'set appName to name of frontProc',
  'set appPid to unix id of frontProc',
  'set winTitle to ""',
  'try',
  'set winTitle to name of window 1 of frontProc',
  'end try',
  'end tell',
  'return appName & "|||" & winTitle & "|||" & appPid',
];

class MacReader implements ActiveWindowReader {
  readonly supported = true;

  get(): Promise<ActiveWindowInfo | null> {
    const args = MAC_SCRIPT_LINES.flatMap((line) => ['-e', line]);
    return new Promise((resolve) => {
      execFile('osascript', args, { timeout: 3000 }, (error, stdout) => {
        if (error) {
          resolve(null);
          return;
        }
        const [processName = '', windowTitle = '', pid = '0'] = stdout.trim().split('|||');
        resolve({ processName, windowTitle, pid: Number(pid) || 0 });
      });
    });
  }

  dispose(): void {
    // Nothing persistent to clean up.
  }
}

class LinuxReader implements ActiveWindowReader {
  supported = true;

  private run(command: string, args: string[]): Promise<string | null> {
    return new Promise((resolve) => {
      execFile(command, args, { timeout: 2000 }, (error, stdout) => {
        if (error) {
          if ((error as NodeJS.ErrnoException).code === 'ENOENT') this.supported = false;
          resolve(null);
          return;
        }
        resolve(stdout.trim());
      });
    });
  }

  async get(): Promise<ActiveWindowInfo | null> {
    if (!this.supported) return null;
    const output = await this.run('xdotool', ['getactivewindow', 'getwindowpid', 'getwindowname']);
    if (!output) return null;
    const [pidLine = '0', ...titleLines] = output.split('\n');
    const pid = Number(pidLine.trim()) || 0;
    const processName = pid ? ((await this.run('ps', ['-p', String(pid), '-o', 'comm='])) ?? '') : '';
    return { pid, processName, windowTitle: titleLines.join(' ').trim() };
  }

  dispose(): void {
    // Nothing persistent to clean up.
  }
}

class UnsupportedReader implements ActiveWindowReader {
  readonly supported = false;
  async get(): Promise<ActiveWindowInfo | null> {
    return null;
  }
  dispose(): void {
    // Nothing to clean up.
  }
}

export function createActiveWindowReader(): ActiveWindowReader {
  switch (process.platform) {
    case 'win32':
      return new WindowsReader();
    case 'darwin':
      return new MacReader();
    case 'linux':
      return new LinuxReader();
    default:
      return new UnsupportedReader();
  }
}
