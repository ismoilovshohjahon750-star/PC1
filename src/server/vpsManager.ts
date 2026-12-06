import { exec, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import dotenv from 'dotenv';

const execAsync = promisify(exec);
const ENV_PATH = path.resolve(process.cwd(), '.env');

export type TunnelMode = 'quick' | 'token' | 'direct';

export interface VpsSystemStats {
  hostname: string;
  platform: string;
  uptimeSeconds: number;
  cpuModel: string;
  cpuCores: number;
  totalMemoryMb: number;
  freeMemoryMb: number;
  usedMemoryPercent: number;
  loadAverage: number[];
  freeDiskGb?: number;
}

export interface TunnelConfig {
  mode: TunnelMode;
  port: number;
  customDomain: string;
  hasToken: boolean;
  tokenPreview: string;
}

export interface TunnelStatus {
  running: boolean;
  starting: boolean;
  mode: TunnelMode;
  port: number;
  tunnelUrl: string | null;
  directUrl: string | null;
  fallbackActive: boolean;
  hasToken: boolean;
  tokenPreview: string;
  customDomain: string;
  cloudflaredInstalled: boolean;
  error: string | null;
  logs: string[];
}

let activeTunnelProcess: ChildProcess | null = null;
let currentTunnelUrl: string | null = null;
let tunnelLogs: string[] = [];
let tunnelStarting = false;
let tunnelLastError: string | null = null;
let tunnelFallbackActive = false;

let currentMode: TunnelMode =
  (process.env.TUNNEL_MODE as TunnelMode) === 'token'
    ? 'token'
    : (process.env.TUNNEL_MODE as TunnelMode) === 'direct'
      ? 'direct'
      : 'quick';
let currentPort: number = clampPort(Number(process.env.TUNNEL_PORT || 3000));
let currentCustomDomain: string = (process.env.TUNNEL_CUSTOM_DOMAIN || '').trim();
let currentToken: string = (process.env.CLOUDFLARE_TUNNEL_TOKEN || '').trim();
let lastOriginHint: string | null = null;

function clampPort(raw: number): number {
  if (!Number.isFinite(raw)) return 3000;
  const n = Math.trunc(raw);
  if (n < 1 || n > 65535) return 3000;
  return n;
}

function maskToken(token: string): string {
  if (!token) return '';
  if (token.length <= 10) return '••••••••';
  return `${token.slice(0, 6)}••••••${token.slice(-4)}`;
}

function sanitizeCustomDomain(raw?: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed.replace(/\/+$/, '');
  return `https://${trimmed.replace(/\/+$/, '')}`;
}

function resolveDirectAppUrl(originHint?: string | null): string | null {
  if (originHint && /^https?:\/\//i.test(originHint)) {
    lastOriginHint = originHint.replace(/\/+$/, '');
  }
  const envUrl = (process.env.APP_URL || '').trim();
  if (envUrl && !envUrl.includes('MY_APP_URL') && /^https?:\/\//i.test(envUrl)) {
    return envUrl.replace(/\/+$/, '');
  }
  if (lastOriginHint) {
    return lastOriginHint;
  }
  return `http://localhost:${currentPort}`;
}

function pushLog(line: string): void {
  const clean = line.trim();
  if (!clean) return;
  tunnelLogs.push(`[${new Date().toLocaleTimeString('en-GB', { hour12: false })}] ${clean}`);
  if (tunnelLogs.length > 120) {
    tunnelLogs = tunnelLogs.slice(-120);
  }
}

function findCloudflaredBinary(): string | null {
  const tmpBin = '/tmp/cloudflared';
  if (fs.existsSync(tmpBin)) return tmpBin;
  const commonPaths = ['/usr/local/bin/cloudflared', '/usr/bin/cloudflared'];
  for (const p of commonPaths) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

async function ensureCloudflaredBinary(): Promise<string | null> {
  const existing = findCloudflaredBinary();
  if (existing) return existing;

  try {
    const { stdout } = await execAsync('command -v cloudflared', { timeout: 3000 });
    const found = stdout.trim();
    if (found) return found;
  } catch {
    // not in PATH
  }

  const arch = os.arch() === 'arm64' ? 'arm64' : 'amd64';
  const url = `https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-${arch}`;
  const target = '/tmp/cloudflared';

  pushLog(`cloudflared topilmadi, yuklab olinmoqda (${arch})...`);
  try {
    await execAsync(`curl -fsSL --connect-timeout 10 --max-time 35 -o ${target} "${url}" && chmod +x ${target}`, {
      timeout: 40000,
    });
    if (fs.existsSync(target) && fs.statSync(target).size > 1000000) {
      pushLog('cloudflared muvaffaqiyatli yuklandi.');
      return target;
    }
  } catch (err) {
    pushLog(`cloudflared yuklab bo‘lmadi: ${(err as Error).message}`);
  }
  return null;
}

function persistTunnelEnv(): void {
  try {
    let lines: string[] = [];
    if (fs.existsSync(ENV_PATH)) {
      lines = fs.readFileSync(ENV_PATH, 'utf8').split(/\r?\n/).filter(Boolean);
    }
    const updates = new Map<string, string>([
      ['TUNNEL_MODE', currentMode],
      ['TUNNEL_PORT', String(currentPort)],
      ['TUNNEL_CUSTOM_DOMAIN', currentCustomDomain],
    ]);
    if (currentToken) {
      updates.set('CLOUDFLARE_TUNNEL_TOKEN', currentToken);
    }

    const handled = new Set<string>();
    const nextLines = lines
      .map((line) => {
        const eqIdx = line.indexOf('=');
        if (eqIdx <= 0) return line;
        const key = line.slice(0, eqIdx).trim();
        if (updates.has(key)) {
          handled.add(key);
          return `${key}="${updates.get(key)}"`;
        }
        return line;
      })
      .filter((line) => {
        if (!currentToken && line.startsWith('CLOUDFLARE_TUNNEL_TOKEN=')) {
          return false;
        }
        return true;
      });

    for (const [k, v] of updates.entries()) {
      if (!handled.has(k) && (v || k !== 'TUNNEL_CUSTOM_DOMAIN')) {
        nextLines.push(`${k}="${v}"`);
      }
    }

    fs.writeFileSync(ENV_PATH, nextLines.join('\n') + '\n', 'utf8');
    dotenv.config({ path: ENV_PATH, override: true });
  } catch {
    // Non-fatal in read-only or ephemeral containers
  }
}

export function getVpsSystemStats(): VpsSystemStats {
  const cpus = os.cpus();
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const usedMem = totalMem - freeMem;

  let freeDisk = 50;
  try {
    const stat = fs.statfsSync(process.cwd());
    freeDisk = Number(((stat.bavail * stat.bsize) / (1024 * 1024 * 1024)).toFixed(1));
  } catch {
    // ignore
  }

  return {
    hostname: os.hostname() || 'vps-cloud-node-01',
    platform: `${os.type()} ${os.release()} (${os.arch()})`,
    uptimeSeconds: Math.round(os.uptime()),
    cpuModel: cpus[0]?.model?.trim() || 'Intel Xeon Cloud vCPU',
    cpuCores: cpus.length || 2,
    totalMemoryMb: Math.round(totalMem / (1024 * 1024)),
    freeMemoryMb: Math.round(freeMem / (1024 * 1024)),
    usedMemoryPercent: Math.round((usedMem / totalMem) * 100),
    loadAverage: os.loadavg(),
    freeDiskGb: freeDisk,
  };
}

export function getTunnelStatus(originHint?: string | null): TunnelStatus {
  const directUrl = resolveDirectAppUrl(originHint);
  const processAlive = Boolean(activeTunnelProcess && activeTunnelProcess.exitCode === null);
  const running =
    currentMode === 'direct'
      ? Boolean(tunnelFallbackActive && currentTunnelUrl)
      : Boolean(processAlive && currentTunnelUrl) || Boolean(tunnelFallbackActive && currentTunnelUrl);

  return {
    running,
    starting: tunnelStarting,
    mode: currentMode,
    port: currentPort,
    tunnelUrl: currentTunnelUrl,
    directUrl,
    fallbackActive: tunnelFallbackActive,
    hasToken: Boolean(currentToken),
    tokenPreview: maskToken(currentToken),
    customDomain: currentCustomDomain,
    cloudflaredInstalled: Boolean(findCloudflaredBinary()),
    error: tunnelLastError,
    logs: tunnelLogs.slice(-60),
  };
}

export function updateTunnelConfig(input: {
  mode?: TunnelMode;
  port?: number;
  token?: string;
  clearToken?: boolean;
  customDomain?: string;
}): TunnelConfig {
  if (input.mode === 'quick' || input.mode === 'token' || input.mode === 'direct') {
    currentMode = input.mode;
  }
  if (input.port !== undefined) {
    currentPort = clampPort(Number(input.port));
  }
  if (input.clearToken) {
    currentToken = '';
    delete process.env.CLOUDFLARE_TUNNEL_TOKEN;
  } else if (typeof input.token === 'string' && input.token.trim()) {
    currentToken = input.token.trim();
  }
  if (input.customDomain !== undefined) {
    currentCustomDomain = sanitizeCustomDomain(input.customDomain);
  }
  persistTunnelEnv();
  pushLog(`Tunnel sozlamalari yangilandi: rejim=${currentMode}, port=${currentPort}`);
  return {
    mode: currentMode,
    port: currentPort,
    customDomain: currentCustomDomain,
    hasToken: Boolean(currentToken),
    tokenPreview: maskToken(currentToken),
  };
}

export function clearTunnelLogs(): void {
  tunnelLogs = [];
  tunnelLastError = null;
}

export function stopCloudflareTunnel(): void {
  if (activeTunnelProcess) {
    try {
      activeTunnelProcess.kill('SIGTERM');
    } catch {
      // ignore
    }
    activeTunnelProcess = null;
  }
  currentTunnelUrl = null;
  tunnelStarting = false;
  tunnelFallbackActive = false;
  tunnelLastError = null;
  pushLog('Tunnel to‘xtatildi.');
}

export async function startCloudflareTunnel(options?: {
  port?: number;
  mode?: TunnelMode;
  token?: string;
  customDomain?: string;
  originHint?: string | null;
}): Promise<TunnelStatus> {
  if (options) {
    updateTunnelConfig({
      mode: options.mode,
      port: options.port,
      token: options.token,
      customDomain: options.customDomain,
    });
  }

  const directUrl = resolveDirectAppUrl(options?.originHint);

  if (activeTunnelProcess) {
    try {
      activeTunnelProcess.kill('SIGTERM');
    } catch {
      // ignore
    }
    activeTunnelProcess = null;
  }
  currentTunnelUrl = null;
  tunnelFallbackActive = false;
  tunnelLastError = null;
  tunnelStarting = true;

  if (currentMode === 'direct') {
    currentTunnelUrl = directUrl;
    tunnelFallbackActive = true;
    tunnelStarting = false;
    pushLog(`To‘g‘ridan-to‘g‘ri server havolasi faollashtirildi: ${currentTunnelUrl}`);
    return getTunnelStatus(options?.originHint);
  }

  if (currentMode === 'token' && !currentToken) {
    tunnelStarting = false;
    tunnelLastError = 'Cloudflare Token rejimi uchun Tunnel Token kiritilishi shart.';
    pushLog(`Xatolik: ${tunnelLastError}`);
    return getTunnelStatus(options?.originHint);
  }

  pushLog(
    currentMode === 'token'
      ? `Cloudflare Named Tunnel ishga tushirilmoqda (port ${currentPort})...`
      : `Cloudflare Quick Tunnel (trycloudflare.com) ishga tushirilmoqda (port ${currentPort})...`,
  );

  try {
    const bin = await ensureCloudflaredBinary();
    if (!bin) {
      tunnelStarting = false;
      tunnelLastError =
        'cloudflared binar faylini yuklab bo‘lmadi (tarmoq cheklovi). To‘g‘ridan-to‘g‘ri server havolasiga o‘tildi.';
      currentTunnelUrl = directUrl;
      tunnelFallbackActive = true;
      pushLog(tunnelLastError);
      return getTunnelStatus(options?.originHint);
    }

    const args =
      currentMode === 'token'
        ? ['tunnel', '--no-autoupdate', 'run', '--token', currentToken]
        : ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${currentPort}`];

    const child = spawn(bin, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    activeTunnelProcess = child;

    let tokenConnected = false;

    child.on('error', (err) => {
      tunnelLastError = err.message;
      pushLog(`cloudflared ishga tushmadi: ${err.message}`);
      if (activeTunnelProcess === child) {
        activeTunnelProcess = null;
        tunnelStarting = false;
      }
    });

    const handleData = (buf: Buffer) => {
      const text = buf.toString();
      const lines = text.split(/\r?\n/);
      for (const line of lines) {
        if (!line.trim()) continue;
        // Never leak token in logs
        const safeLine = currentToken ? line.replaceAll(currentToken, '***TOKEN***') : line;
        pushLog(safeLine);

        if (currentMode === 'quick') {
          const match = line.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
          if (match && match[0]) {
            currentTunnelUrl = match[0];
            tunnelStarting = false;
            tunnelFallbackActive = false;
            tunnelLastError = null;
            pushLog(`CLOUDFLARE TUNNEL FAOL: ${currentTunnelUrl}`);
          }
        } else if (
          /Registered tunnel connection/i.test(line) ||
          /Connection .* registered/i.test(line)
        ) {
          tokenConnected = true;
          currentTunnelUrl = currentCustomDomain || directUrl || 'Cloudflare Zero Trust Tunnel Faol';
          tunnelStarting = false;
          tunnelFallbackActive = false;
          tunnelLastError = null;
          pushLog(`CLOUDFLARE NAMED TUNNEL FAOL: ${currentTunnelUrl}`);
        }
      }
    };

    child.stdout?.on('data', handleData);
    child.stderr?.on('data', handleData);

    child.on('close', (code) => {
      pushLog(`cloudflared jarayoni yopildi (kod ${code ?? 'null'})`);
      if (activeTunnelProcess === child) {
        activeTunnelProcess = null;
        tunnelStarting = false;
        if (!currentTunnelUrl && !tunnelLastError) {
          tunnelLastError = `cloudflared jarayoni yopildi (kod ${code ?? 'unknown'}).`;
        }
      }
    });

    // Wait up to 10 seconds for tunnel URL / registration
    for (let i = 0; i < 40; i += 1) {
      if (currentTunnelUrl || tokenConnected || activeTunnelProcess === null) break;
      await new Promise((r) => setTimeout(r, 250));
    }

    if (!currentTunnelUrl) {
      if (activeTunnelProcess === child && child.exitCode === null) {
        // Still connecting in background; keep starting=true or provide status
        if (currentMode === 'token' && currentCustomDomain) {
          currentTunnelUrl = currentCustomDomain;
          tunnelStarting = false;
        } else {
          tunnelLastError =
            'Cloudflare tunnel javobi kutilmoqda yoki bloklandi. Hozircha to‘g‘ridan-to‘g‘ri URL faollashtirildi.';
          currentTunnelUrl = directUrl;
          tunnelFallbackActive = true;
          tunnelStarting = false;
        }
      } else {
        tunnelLastError =
          tunnelLastError ||
          'Cloudflare tunnel ulana olmadi. To‘g‘ridan-to‘g‘ri server havolasi faollashtirildi.';
        currentTunnelUrl = directUrl;
        tunnelFallbackActive = true;
        tunnelStarting = false;
      }
    }
  } catch (err) {
    tunnelLastError = (err as Error).message;
    currentTunnelUrl = directUrl;
    tunnelFallbackActive = true;
    tunnelStarting = false;
    pushLog(`Tunnel xatoligi: ${tunnelLastError}`);
  }

  return getTunnelStatus(options?.originHint);
}
