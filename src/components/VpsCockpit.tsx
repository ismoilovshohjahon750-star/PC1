import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  ArrowUp,
  Check,
  CheckCircle2,
  Cloud,
  Copy,
  Cpu,
  ExternalLink,
  FileCode,
  FilePlus,
  FolderOpen,
  FolderPlus,
  Globe,
  HardDrive,
  KeyRound,
  Loader2,
  Play,
  RefreshCw,
  Save,
  Server,
  SlidersHorizontal,
  Square,
  Terminal,
  Trash2,
  Zap,
} from 'lucide-react';
import { copyTextCrossBrowser } from '../utils/clipboard.ts';
import { authFetch } from '../utils/siteAuthClient.ts';

type TunnelMode = 'quick' | 'token' | 'direct';

interface VpsStats {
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

interface TunnelStatus {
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

interface FsItem {
  name: string;
  path: string;
  type: 'file' | 'dir';
  size: number;
}

export function VpsCockpit() {
  const [activeTab, setActiveTab] = useState<'overview' | 'terminal' | 'files' | 'tunnel'>('overview');
  const [stats, setStats] = useState<VpsStats | null>(null);
  const [tunnel, setTunnel] = useState<TunnelStatus | null>(null);
  const [tunnelBusy, setTunnelBusy] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  // Tunnel form configuration state
  const [tunnelMode, setTunnelMode] = useState<TunnelMode>('quick');
  const [tunnelPort, setTunnelPort] = useState<string>('3000');
  const [tunnelToken, setTunnelToken] = useState<string>('');
  const [showTunnelToken, setShowTunnelToken] = useState(false);
  const [customDomain, setCustomDomain] = useState<string>('');
  const [tunnelConfigSynced, setTunnelConfigSynced] = useState(false);
  const [tunnelNotice, setTunnelNotice] = useState<{ ok: boolean; text: string } | null>(null);

  // Terminal state
  const [cmdInput, setCmdInput] = useState('');
  const [terminalCwd, setTerminalCwd] = useState('~');
  const [cmdHistory, setCmdHistory] = useState<string[]>([]);
  const [historyIdx, setHistoryIdx] = useState<number>(-1);
  const [terminalLogs, setTerminalLogs] = useState<
    Array<{ id: string; type: 'cmd' | 'out' | 'err'; text: string }>
  >([
    {
      id: 't-0',
      type: 'out',
      text: 'Linux VPS Bash Terminali tayyor. Buyruq kiriting yoki yuqoridagi tezkor tugmalardan foydalaning.',
    },
  ]);
  const [cmdRunning, setCmdRunning] = useState(false);
  const termEndRef = useRef<HTMLDivElement | null>(null);

  // Files state
  const [currentDir, setCurrentDir] = useState<string>('');
  const [parentDir, setParentDir] = useState<string | null>(null);
  const [dirFiles, setDirFiles] = useState<FsItem[]>([]);
  const [filesLoading, setFilesLoading] = useState(false);
  const [filesError, setFilesError] = useState<string | null>(null);
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [fileContent, setFileContent] = useState<string>('');
  const [fileSaving, setFileSaving] = useState(false);
  const [fileNotice, setFileNotice] = useState<string | null>(null);
  const [newEntryName, setNewEntryName] = useState('');
  const [newEntryType, setNewEntryType] = useState<'file' | 'dir' | null>(null);

  const syncFormFromTunnel = useCallback(
    (data: TunnelStatus, force = false) => {
      if (force || !tunnelConfigSynced) {
        setTunnelMode(data.mode || 'quick');
        setTunnelPort(String(data.port || 3000));
        setCustomDomain(data.customDomain || '');
        setTunnelConfigSynced(true);
      }
    },
    [tunnelConfigSynced],
  );

  const fetchVpsData = useCallback(async () => {
    try {
      const [stRes, tunRes] = await Promise.all([
        authFetch('/api/vps/stats'),
        authFetch('/api/vps/tunnel'),
      ]);
      if (stRes.ok) {
        setStats(await stRes.json());
      }
      if (tunRes.ok) {
        const tunData = (await tunRes.json()) as TunnelStatus;
        setTunnel(tunData);
        syncFormFromTunnel(tunData);
      }
    } catch {
      // ignore transient poll errors
    }
  }, [syncFormFromTunnel]);

  useEffect(() => {
    void fetchVpsData();
    const timer = setInterval(fetchVpsData, tunnel?.starting ? 1500 : 5000);
    return () => clearInterval(timer);
  }, [fetchVpsData, tunnel?.starting]);

  const parsedPort = () => {
    const n = Number(tunnelPort);
    if (!Number.isFinite(n) || n < 1 || n > 65535) return 3000;
    return Math.trunc(n);
  };

  const saveTunnelSettings = async () => {
    if (tunnelBusy) return;
    setTunnelBusy(true);
    setTunnelNotice(null);
    try {
      const res = await authFetch('/api/vps/tunnel/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: tunnelMode,
          port: parsedPort(),
          ...(tunnelToken.trim() ? { token: tunnelToken.trim() } : {}),
          customDomain: customDomain.trim(),
        }),
      });
      const data = (await res.json()) as TunnelStatus & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'Sozlamalarni saqlab bo‘lmadi.');
      }
      setTunnel(data);
      syncFormFromTunnel(data, true);
      setTunnelToken('');
      setTunnelNotice({ ok: true, text: 'Tunnel sozlamalari saqlandi.' });
    } catch (err) {
      setTunnelNotice({ ok: false, text: (err as Error).message });
    } finally {
      setTunnelBusy(false);
    }
  };

  const clearSavedToken = async () => {
    if (tunnelBusy) return;
    setTunnelBusy(true);
    setTunnelNotice(null);
    try {
      const res = await authFetch('/api/vps/tunnel/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clearToken: true }),
      });
      if (res.ok) {
        const data = (await res.json()) as TunnelStatus;
        setTunnel(data);
        setTunnelToken('');
        setTunnelNotice({ ok: true, text: 'Saqlangan Cloudflare token o‘chirildi.' });
      }
    } finally {
      setTunnelBusy(false);
    }
  };

  const startTunnel = async () => {
    if (tunnelBusy) return;
    setTunnelBusy(true);
    setTunnelNotice(null);
    try {
      const res = await authFetch('/api/vps/tunnel/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: tunnelMode,
          port: parsedPort(),
          ...(tunnelToken.trim() ? { token: tunnelToken.trim() } : {}),
          customDomain: customDomain.trim(),
        }),
      });
      const data = (await res.json()) as TunnelStatus & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'Tunnelni ishga tushirib bo‘lmadi.');
      }
      setTunnel(data);
      syncFormFromTunnel(data, true);
      setTunnelToken('');
      if (data.error) {
        setTunnelNotice({ ok: false, text: data.error });
      } else if (data.running) {
        setTunnelNotice({ ok: true, text: 'Tunnel muvaffaqiyatli ishga tushirildi.' });
      }
    } catch (err) {
      setTunnelNotice({ ok: false, text: (err as Error).message });
    } finally {
      setTunnelBusy(false);
    }
  };

  const stopTunnel = async () => {
    if (tunnelBusy) return;
    setTunnelBusy(true);
    setTunnelNotice(null);
    try {
      const res = await authFetch('/api/vps/tunnel/stop', { method: 'POST' });
      if (res.ok) {
        const data = (await res.json()) as TunnelStatus;
        setTunnel(data);
        setTunnelNotice({ ok: true, text: 'Tunnel to‘xtatildi.' });
      }
    } finally {
      setTunnelBusy(false);
    }
  };

  const clearLogs = async () => {
    const res = await authFetch('/api/vps/tunnel/logs/clear', { method: 'POST' });
    if (res.ok) {
      setTunnel(await res.json());
    }
  };

  const copyTunnelUrl = () => {
    const url = tunnel?.tunnelUrl || tunnel?.directUrl;
    if (!url) return;
    void copyTextCrossBrowser(url).then((ok) => {
      if (ok) {
        setCopiedUrl(true);
        setTimeout(() => setCopiedUrl(false), 2000);
      }
    });
  };

  const runTerminalCommand = async (overrideCmd?: string) => {
    const clean = (overrideCmd ?? cmdInput).trim();
    if (!clean || cmdRunning) return;
    if (!overrideCmd) setCmdInput('');
    setCmdHistory((prev) => [clean, ...prev.slice(0, 49)]);
    setHistoryIdx(-1);
    setCmdRunning(true);

    const cmdId = `c-${Date.now()}`;
    setTerminalLogs((prev) => [...prev, { id: cmdId, type: 'cmd', text: `${terminalCwd} $ ${clean}` }]);

    try {
      const res = await authFetch('/api/vps/exec', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          command: clean,
          cwd: terminalCwd === '~' ? undefined : terminalCwd,
        }),
      });
      const data = (await res.json()) as {
        cwd?: string;
        stdout?: string;
        stderr?: string;
        exitCode?: number;
        error?: string;
      };
      if (data.cwd) setTerminalCwd(data.cwd);
      if (data.error) {
        setTerminalLogs((prev) => [...prev, { id: `e-${Date.now()}`, type: 'err', text: data.error! }]);
      } else {
        if (data.stdout) {
          setTerminalLogs((prev) => [...prev, { id: `o-${Date.now()}`, type: 'out', text: data.stdout! }]);
        }
        if (data.stderr) {
          setTerminalLogs((prev) => [...prev, { id: `er-${Date.now()}`, type: 'err', text: data.stderr! }]);
        }
        if (!data.stdout && !data.stderr && data.exitCode !== 0) {
          setTerminalLogs((prev) => [
            ...prev,
            { id: `ec-${Date.now()}`, type: 'err', text: `Chiqish kodi: ${data.exitCode}` },
          ]);
        }
      }
    } catch (err) {
      setTerminalLogs((prev) => [...prev, { id: `err-${Date.now()}`, type: 'err', text: (err as Error).message }]);
    } finally {
      setCmdRunning(false);
      setTimeout(() => {
        termEndRef.current?.scrollIntoView({ behavior: 'smooth' });
      }, 50);
    }
  };

  const loadDirectory = useCallback(async (dirPath?: string) => {
    setFilesLoading(true);
    setFilesError(null);
    try {
      const qs = dirPath ? `?path=${encodeURIComponent(dirPath)}` : '';
      const res = await authFetch(`/api/vps/fs/list${qs}`);
      const data = (await res.json()) as {
        path?: string;
        parentPath?: string | null;
        entries?: FsItem[];
        error?: string;
      };
      if (!res.ok || data.error) {
        throw new Error(data.error || 'Papkani o‘qib bo‘lmadi.');
      }
      setDirFiles(Array.isArray(data.entries) ? data.entries : []);
      if (data.path) setCurrentDir(data.path);
      setParentDir(data.parentPath ?? null);
    } catch (err) {
      setFilesError((err as Error).message);
    } finally {
      setFilesLoading(false);
    }
  }, []);

  useEffect(() => {
    if (activeTab === 'files' && !currentDir) {
      void loadDirectory();
    }
  }, [activeTab, currentDir, loadDirectory]);

  const openFile = async (filePath: string) => {
    setFilesError(null);
    setFileNotice(null);
    try {
      const res = await authFetch(`/api/vps/fs/read?path=${encodeURIComponent(filePath)}`);
      const data = (await res.json()) as { path?: string; content?: string; error?: string };
      if (!res.ok || data.error) {
        throw new Error(data.error || 'Faylni ochib bo‘lmadi.');
      }
      setSelectedFile(data.path || filePath);
      setFileContent(data.content ?? '');
    } catch (err) {
      setFilesError((err as Error).message);
    }
  };

  const saveFile = async () => {
    if (!selectedFile || fileSaving) return;
    setFileSaving(true);
    setFileNotice(null);
    setFilesError(null);
    try {
      const res = await authFetch('/api/vps/fs/write', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: selectedFile, content: fileContent }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || data.error) {
        throw new Error(data.error || 'Saqlashda xatolik.');
      }
      setFileNotice('Saqlandi');
      setTimeout(() => setFileNotice(null), 2000);
      void loadDirectory(currentDir);
    } catch (err) {
      setFilesError((err as Error).message);
    } finally {
      setFileSaving(false);
    }
  };

  const createEntry = async () => {
    const name = newEntryName.trim();
    if (!name || !newEntryType || !currentDir) return;
    const fullPath = `${currentDir.replace(/\/+$/, '')}/${name}`;
    setFilesError(null);
    try {
      if (newEntryType === 'dir') {
        const res = await authFetch('/api/vps/fs/mkdir', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: fullPath }),
        });
        if (!res.ok) throw new Error('Papka yaratilmadi.');
      } else {
        const res = await authFetch('/api/vps/fs/write', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: fullPath, content: '' }),
        });
        if (!res.ok) throw new Error('Fayl yaratilmadi.');
        setSelectedFile(fullPath);
        setFileContent('');
      }
      setNewEntryName('');
      setNewEntryType(null);
      await loadDirectory(currentDir);
    } catch (err) {
      setFilesError((err as Error).message);
    }
  };

  const deleteEntry = async (targetPath: string) => {
    setFilesError(null);
    try {
      const res = await authFetch(`/api/vps/fs/delete?path=${encodeURIComponent(targetPath)}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || 'O‘chirib bo‘lmadi.');
      }
      if (selectedFile === targetPath) {
        setSelectedFile(null);
        setFileContent('');
      }
      await loadDirectory(currentDir);
    } catch (err) {
      setFilesError((err as Error).message);
    }
  };

  const formatUptime = (sec: number) => {
    const d = Math.floor(sec / (3600 * 24));
    const h = Math.floor((sec % (3600 * 24)) / 3600);
    const m = Math.floor((sec % 3600) / 60);
    return `${d > 0 ? `${d}k ` : ''}${h}s ${m}d`;
  };

  const formatBytes = (bytes: number) => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  const tunnelModeLabel = (mode: TunnelMode) => {
    if (mode === 'token') return 'Cloudflare Token Tunnel';
    if (mode === 'direct') return 'Direct Server URL';
    return 'Quick Tunnel (trycloudflare.com)';
  };

  const activePublicUrl = tunnel?.tunnelUrl || null;

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-[#070B14] text-slate-100 overflow-hidden">
      {/* Clean Single-Row Cockpit Toolbar */}
      <div className="min-h-12 px-3 sm:px-5 py-2 bg-[#0C1222] border-b border-white/10 flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-cyan-500/15 border border-cyan-400/30 flex items-center justify-center text-cyan-300 shrink-0">
            <Server className="w-4 h-4" strokeWidth={1.75} />
          </div>
          <div className="min-w-0">
            <div className="text-xs font-semibold text-white truncate">
              {stats?.hostname || 'cloud-vps-node'}
            </div>
            <div className="text-[11px] text-slate-400 font-mono-tabular truncate">
              {stats?.platform || 'Linux Cloud Node'}
            </div>
          </div>
        </div>

        {/* Tunnel Quick Status + Segmented Navigation */}
        <div className="flex items-center gap-2.5 flex-wrap sm:flex-nowrap">
          <button
            type="button"
            onClick={() => setActiveTab('tunnel')}
            className={`hidden md:inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              tunnel?.running
                ? 'bg-emerald-500/10 border-emerald-400/30 text-emerald-200 hover:bg-emerald-500/20'
                : tunnel?.starting
                  ? 'bg-amber-500/10 border-amber-400/30 text-amber-200'
                  : 'bg-white/[0.04] border-white/10 text-slate-400 hover:text-slate-200'
            }`}
          >
            <Cloud className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
            <span>
              Tunnel:{' '}
              {tunnel?.starting
                ? 'Ulanmoqda...'
                : tunnel?.running
                  ? 'Faol'
                  : 'To‘xtatilgan'}
            </span>
          </button>

          <nav
            aria-label="VPS Cockpit Navigation"
            className="flex items-center gap-1 bg-[#070B14] p-1 rounded-lg border border-white/10"
          >
            {(
              [
                { id: 'overview', label: 'Umumiy' },
                { id: 'terminal', label: 'Terminal' },
                { id: 'files', label: 'Fayllar' },
                { id: 'tunnel', label: 'Tunnel' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  activeTab === tab.id
                    ? 'bg-cyan-500/20 text-cyan-100 border border-cyan-400/35'
                    : 'text-slate-400 hover:text-white border border-transparent'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </nav>
        </div>
      </div>

      {/* Main Content Area */}
      <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5 win10-scroll">
        {activeTab === 'overview' && (
          <div className="space-y-5 max-w-5xl mx-auto">
            {/* 4-Column Server Telemetry Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
              <div className="rounded-xl bg-[#0D1528] border border-white/10 p-4 space-y-2">
                <div className="flex items-center justify-between text-slate-400 text-xs">
                  <span>Protsessor (CPU)</span>
                  <Cpu className="w-4 h-4 text-cyan-400" strokeWidth={1.75} />
                </div>
                <div className="text-xl font-semibold text-white font-mono-tabular">
                  {stats?.cpuCores ?? '—'} vCPU
                </div>
                <div className="text-[11px] text-slate-400 truncate">
                  {stats?.cpuModel || 'Yuklanmoqda...'}
                </div>
              </div>

              <div className="rounded-xl bg-[#0D1528] border border-white/10 p-4 space-y-2">
                <div className="flex items-center justify-between text-slate-400 text-xs">
                  <span>Operativ xotira (RAM)</span>
                  <Activity className="w-4 h-4 text-emerald-400" strokeWidth={1.75} />
                </div>
                <div className="text-xl font-semibold text-white font-mono-tabular">
                  {stats ? `${stats.usedMemoryPercent}%` : '—'}
                </div>
                <div className="space-y-1">
                  <div className="w-full bg-[#070B14] rounded-sm h-1.5 overflow-hidden">
                    <div
                      className="bg-emerald-400 h-full transition-all duration-300"
                      style={{ width: `${stats?.usedMemoryPercent ?? 0}%` }}
                    />
                  </div>
                  <div className="text-[11px] text-slate-400 font-mono-tabular">
                    {stats
                      ? `${stats.totalMemoryMb - stats.freeMemoryMb} / ${stats.totalMemoryMb} MB`
                      : '...'}
                  </div>
                </div>
              </div>

              <div className="rounded-xl bg-[#0D1528] border border-white/10 p-4 space-y-2">
                <div className="flex items-center justify-between text-slate-400 text-xs">
                  <span>Disk bo‘sh joyi</span>
                  <HardDrive className="w-4 h-4 text-amber-400" strokeWidth={1.75} />
                </div>
                <div className="text-xl font-semibold text-white font-mono-tabular">
                  {stats?.freeDiskGb !== undefined ? `${stats.freeDiskGb} GB` : '—'}
                </div>
                <div className="text-[11px] text-slate-400">Tizim xotirasi</div>
              </div>

              <div className="rounded-xl bg-[#0D1528] border border-white/10 p-4 space-y-2">
                <div className="flex items-center justify-between text-slate-400 text-xs">
                  <span>Ishlash vaqti (Uptime)</span>
                  <Zap className="w-4 h-4 text-violet-400" strokeWidth={1.75} />
                </div>
                <div className="text-xl font-semibold text-white font-mono-tabular">
                  {stats ? formatUptime(stats.uptimeSeconds) : '—'}
                </div>
                <div className="text-[11px] text-slate-400 font-mono-tabular">
                  Yuklama: {stats?.loadAverage?.[0]?.toFixed(2) ?? '0.00'}
                </div>
              </div>
            </div>

            {/* Quick Tunnel Summary Card */}
            <div className="rounded-xl bg-[#0D1528] border border-white/10 p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="space-y-1.5 max-w-2xl">
                  <div className="flex items-center gap-2 text-sm font-semibold text-white">
                    <Cloud className="w-4 h-4 text-cyan-400" strokeWidth={1.75} />
                    <span>Public Tunnel Holati</span>
                    <span className="text-slate-500">·</span>
                    <span
                      className={`text-xs font-medium ${
                        tunnel?.running
                          ? 'text-emerald-300'
                          : tunnel?.starting
                            ? 'text-amber-300'
                            : 'text-slate-400'
                      }`}
                    >
                      {tunnel?.starting
                        ? 'Ishga tushirilmoqda'
                        : tunnel?.running
                          ? 'Faol'
                          : 'To‘xtatilgan'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-400 leading-relaxed">
                    Lokal port ({tunnel?.port || 3000}) uchun tashqi xavfsiz HTTPS havola yarating. Rejim, port yoki Cloudflare tokenni sozlash uchun «Tunnel sozlash» tugmasini bosing.
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setActiveTab('tunnel')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/15 text-xs font-medium text-slate-100 cursor-pointer transition-colors whitespace-nowrap"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" strokeWidth={1.75} />
                    <span>Tunnel sozlash</span>
                  </button>

                  {tunnel?.running ? (
                    <button
                      type="button"
                      disabled={tunnelBusy}
                      onClick={() => void stopTunnel()}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/40 text-xs font-semibold text-rose-100 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                    >
                      {tunnelBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Square className="w-3.5 h-3.5" />}
                      <span>To‘xtatish</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={tunnelBusy}
                      onClick={() => void startTunnel()}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-xs font-semibold text-slate-950 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                    >
                      {tunnelBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                      <span>Ishga tushirish</span>
                    </button>
                  )}
                </div>
              </div>

              {activePublicUrl && (
                <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-lg bg-[#070B14] border border-cyan-400/25">
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="text-[11px] text-cyan-300 font-medium">
                      Faol havola ({tunnel ? tunnelModeLabel(tunnel.mode) : 'HTTPS'})
                    </div>
                    <a
                      href={activePublicUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="text-xs font-mono-tabular text-white hover:text-cyan-200 underline truncate block"
                    >
                      {activePublicUrl}
                    </a>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={copyTunnelUrl}
                      className="px-3 py-1.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.15] border border-white/15 text-xs text-white inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      {copiedUrl ? <Check className="w-3.5 h-3.5 text-emerald-300" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedUrl ? 'Nusxalandi' : 'Nusxalash'}</span>
                    </button>
                    <a
                      href={activePublicUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="px-3 py-1.5 rounded-lg bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-400/35 text-xs text-cyan-100 inline-flex items-center gap-1.5"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Ochish</span>
                    </a>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {activeTab === 'terminal' && (
          <div className="max-w-5xl mx-auto rounded-xl bg-[#0A0F1C] border border-white/15 flex flex-col h-[560px] max-h-[calc(100dvh-160px)] font-mono-tabular text-xs overflow-hidden">
            <div className="px-4 py-2.5 bg-[#0D1528] border-b border-white/10 flex flex-wrap items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 text-slate-200">
                <Terminal className="w-4 h-4 text-cyan-400" strokeWidth={1.75} />
                <span className="font-semibold font-sans">Bash Terminal</span>
                <span className="text-slate-500">·</span>
                <span className="text-[11px] text-slate-400 truncate max-w-[260px]">{terminalCwd}</span>
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
                {['pwd', 'ls -la', 'node -v', 'df -h'].map((quick) => (
                  <button
                    key={quick}
                    type="button"
                    disabled={cmdRunning}
                    onClick={() => void runTerminalCommand(quick)}
                    className="px-2 py-1 rounded bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-[11px] text-slate-300 cursor-pointer"
                  >
                    {quick}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setTerminalLogs([])}
                  className="px-2 py-1 text-[11px] text-slate-400 hover:text-white cursor-pointer"
                >
                  Tozalash
                </button>
              </div>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-2 win10-scroll">
              {terminalLogs.map((log) => (
                <div key={log.id} className="whitespace-pre-wrap break-words leading-relaxed">
                  {log.type === 'cmd' ? (
                    <span className="text-cyan-300 font-semibold">{log.text}</span>
                  ) : log.type === 'err' ? (
                    <span className="text-rose-400">{log.text}</span>
                  ) : (
                    <span className="text-slate-200">{log.text}</span>
                  )}
                </div>
              ))}
              <div ref={termEndRef} />
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void runTerminalCommand();
              }}
              className="px-3.5 py-2.5 bg-[#0D1528] border-t border-white/10 flex items-center gap-2 shrink-0"
            >
              <span className="text-cyan-400 font-semibold shrink-0">$</span>
              <input
                type="text"
                value={cmdInput}
                onChange={(e) => setCmdInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowUp' && cmdHistory.length > 0) {
                    e.preventDefault();
                    const nextIdx = Math.min(historyIdx + 1, cmdHistory.length - 1);
                    setHistoryIdx(nextIdx);
                    setCmdInput(cmdHistory[nextIdx] || '');
                  } else if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    if (historyIdx <= 0) {
                      setHistoryIdx(-1);
                      setCmdInput('');
                    } else {
                      const nextIdx = historyIdx - 1;
                      setHistoryIdx(nextIdx);
                      setCmdInput(cmdHistory[nextIdx] || '');
                    }
                  }
                }}
                placeholder="Bash buyrug‘ini kiriting (masalan: ls -la, npm run build, ss -tulpn)..."
                className="flex-1 bg-transparent text-white focus:outline-none placeholder:text-slate-500"
              />
              <button
                type="submit"
                disabled={cmdRunning || !cmdInput.trim()}
                className="px-3.5 py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-sans font-semibold text-xs cursor-pointer disabled:opacity-40 whitespace-nowrap"
              >
                {cmdRunning ? 'Bajarilmoqda...' : 'Yuborish'}
              </button>
            </form>
          </div>
        )}

        {activeTab === 'files' && (
          <div className="max-w-5xl mx-auto grid grid-cols-1 md:grid-cols-3 gap-3.5 h-[560px] max-h-[calc(100dvh-160px)]">
            {/* File Explorer Sidebar */}
            <div className="rounded-xl bg-[#0D1528] border border-white/10 flex flex-col overflow-hidden">
              <div className="px-3.5 py-2.5 bg-[#0A101D] border-b border-white/10 flex items-center justify-between gap-2 text-xs shrink-0">
                <span className="font-mono-tabular text-slate-200 truncate" title={currentDir}>
                  {currentDir || 'Yuklanmoqda...'}
                </span>
                <div className="flex items-center gap-1 shrink-0">
                  {parentDir && (
                    <button
                      type="button"
                      onClick={() => void loadDirectory(parentDir)}
                      title="Yuqori papkaga chiqish"
                      aria-label="Yuqori papkaga chiqish"
                      className="p-1.5 rounded hover:bg-white/10 text-slate-300 hover:text-white cursor-pointer"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setNewEntryType((p) => (p === 'file' ? null : 'file'))}
                    title="Yangi fayl"
                    aria-label="Yangi fayl"
                    className="p-1.5 rounded hover:bg-white/10 text-slate-300 hover:text-white cursor-pointer"
                  >
                    <FilePlus className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setNewEntryType((p) => (p === 'dir' ? null : 'dir'))}
                    title="Yangi papka"
                    aria-label="Yangi papka"
                    className="p-1.5 rounded hover:bg-white/10 text-slate-300 hover:text-white cursor-pointer"
                  >
                    <FolderPlus className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void loadDirectory(currentDir || undefined)}
                    title="Yangilash"
                    aria-label="Yangilash"
                    className="p-1.5 rounded hover:bg-white/10 text-slate-300 hover:text-white cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${filesLoading ? 'animate-spin' : ''}`} />
                  </button>
                </div>
              </div>

              {newEntryType && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void createEntry();
                  }}
                  className="p-2 border-b border-white/10 bg-[#070B14] flex items-center gap-1.5"
                >
                  <input
                    type="text"
                    value={newEntryName}
                    onChange={(e) => setNewEntryName(e.target.value)}
                    placeholder={newEntryType === 'dir' ? 'Papka nomi...' : 'Fayl nomi...'}
                    autoFocus
                    className="flex-1 min-w-0 px-2.5 py-1 rounded bg-[#0D1528] border border-white/15 text-xs text-white focus:outline-none focus:border-cyan-400/60"
                  />
                  <button
                    type="submit"
                    className="px-2.5 py-1 rounded bg-cyan-500 text-slate-950 font-semibold text-[11px] cursor-pointer"
                  >
                    Yaratish
                  </button>
                </form>
              )}

              {filesError && (
                <div className="px-3 py-2 bg-rose-500/15 border-b border-rose-400/30 text-[11px] text-rose-200">
                  {filesError}
                </div>
              )}

              <div className="flex-1 min-h-0 overflow-y-auto p-2 space-y-0.5 win10-scroll text-xs">
                {dirFiles.length === 0 && !filesLoading ? (
                  <div className="py-8 text-center text-slate-500">Papka bo‘sh</div>
                ) : (
                  dirFiles.map((item) => (
                    <div
                      key={item.path}
                      className={`group flex items-center justify-between gap-1 rounded-lg px-2 py-1.5 transition-colors ${
                        selectedFile === item.path
                          ? 'bg-cyan-500/20 text-white'
                          : 'hover:bg-white/[0.05] text-slate-300'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          if (item.type === 'dir') {
                            void loadDirectory(item.path);
                          } else {
                            void openFile(item.path);
                          }
                        }}
                        className="flex-1 min-w-0 flex items-center gap-2 text-left cursor-pointer"
                      >
                        {item.type === 'dir' ? (
                          <FolderOpen className="w-4 h-4 text-amber-400 shrink-0" />
                        ) : (
                          <FileCode className="w-4 h-4 text-cyan-400 shrink-0" />
                        )}
                        <span className="truncate">{item.name}</span>
                      </button>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {item.type === 'file' && (
                          <span className="text-[10px] text-slate-500 font-mono-tabular">
                            {formatBytes(item.size)}
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => void deleteEntry(item.path)}
                          title="O‘chirish"
                          aria-label={`${item.name} ni o‘chirish`}
                          className="p-1 rounded opacity-0 group-hover:opacity-100 hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 cursor-pointer transition-opacity"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* File Content Editor */}
            <div className="md:col-span-2 rounded-xl bg-[#0D1528] border border-white/10 flex flex-col overflow-hidden">
              <div className="px-4 py-2.5 bg-[#0A101D] border-b border-white/10 flex items-center justify-between gap-2 text-xs shrink-0">
                <span className="font-mono-tabular text-cyan-300 truncate">
                  {selectedFile || 'Fayl tanlanmagan'}
                </span>
                {selectedFile && (
                  <div className="flex items-center gap-2 shrink-0">
                    {fileNotice && <span className="text-[11px] text-emerald-300">{fileNotice}</span>}
                    <button
                      type="button"
                      disabled={fileSaving}
                      onClick={() => void saveFile()}
                      className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-xs cursor-pointer disabled:opacity-50"
                    >
                      <Save className="w-3.5 h-3.5" />
                      <span>{fileSaving ? 'Saqlanmoqda...' : 'Saqlash'}</span>
                    </button>
                  </div>
                )}
              </div>
              <div className="flex-1 min-h-0 flex flex-col">
                {selectedFile ? (
                  <textarea
                    value={fileContent}
                    onChange={(e) => setFileContent(e.target.value)}
                    spellCheck={false}
                    className="flex-1 w-full bg-[#070B14] text-slate-100 p-4 font-mono-tabular text-xs leading-relaxed focus:outline-none resize-none win10-scroll"
                  />
                ) : (
                  <div className="flex-1 flex flex-col items-center justify-center text-slate-500 text-xs p-6 text-center gap-1">
                    <span>Tahrirlash uchun chap ro‘yxatdan biror faylni tanlang</span>
                    <span className="text-[11px] text-slate-600">yoki yuqoridagi tugma orqali yangi fayl yarating.</span>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {activeTab === 'tunnel' && (
          <div className="max-w-4xl mx-auto space-y-4">
            {/* Live Tunnel Status + Active Public URL */}
            <div className="rounded-xl bg-[#0D1528] border border-white/10 p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-xl bg-cyan-500/15 border border-cyan-400/30 flex items-center justify-center text-cyan-300 shrink-0">
                    <Globe className="w-5 h-5" strokeWidth={1.75} />
                  </div>
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-semibold text-white">Tunnel Sozlamalari va Boshqaruv</h3>
                      <span className="text-slate-500">·</span>
                      {tunnel?.starting ? (
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-300">
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          <span>Ulanmoqda</span>
                        </span>
                      ) : tunnel?.running ? (
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-300">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Faol (Port {tunnel.port})</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-400">
                          <AlertCircle className="w-3.5 h-3.5" />
                          <span>To‘xtatilgan</span>
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-400">
                      Rejim: {tunnel ? tunnelModeLabel(tunnel.mode) : 'Quick Tunnel'} · Maqsad port:{' '}
                      <span className="font-mono-tabular text-slate-200">{tunnel?.port || 3000}</span>
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {tunnel?.running || tunnel?.starting ? (
                    <button
                      type="button"
                      disabled={tunnelBusy}
                      onClick={() => void stopTunnel()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/40 text-xs font-semibold text-rose-100 cursor-pointer disabled:opacity-50"
                    >
                      <Square className="w-3.5 h-3.5" />
                      <span>To‘xtatish</span>
                    </button>
                  ) : null}
                  <button
                    type="button"
                    disabled={tunnelBusy}
                    onClick={() => void startTunnel()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-xs font-semibold text-slate-950 cursor-pointer disabled:opacity-50"
                  >
                    {tunnelBusy ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : tunnel?.running ? (
                      <RefreshCw className="w-3.5 h-3.5" />
                    ) : (
                      <Play className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {tunnelBusy
                        ? 'Bajarilmoqda...'
                        : tunnel?.running
                          ? 'Qayta ishga tushirish'
                          : 'Tunnelni ishga tushirish'}
                    </span>
                  </button>
                </div>
              </div>

              {tunnelNotice && (
                <div
                  className={`p-3 rounded-lg border text-xs flex items-start gap-2 ${
                    tunnelNotice.ok
                      ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-100'
                      : 'bg-amber-500/15 border-amber-400/35 text-amber-100'
                  }`}
                >
                  {tunnelNotice.ok ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-300 shrink-0 mt-0.5" />
                  ) : (
                    <AlertCircle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
                  )}
                  <span>{tunnelNotice.text}</span>
                </div>
              )}

              {tunnel?.error && !tunnelNotice && (
                <div className="p-3 rounded-lg border bg-amber-500/15 border-amber-400/35 text-amber-100 text-xs flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
                  <span>{tunnel.error}</span>
                </div>
              )}

              {activePublicUrl && (
                <div className="p-3.5 rounded-lg bg-[#070B14] border border-cyan-400/25 flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="text-[11px] text-cyan-300 font-medium">
                      {tunnel?.fallbackActive && tunnel.mode !== 'direct'
                        ? 'Zaxira / To‘g‘ridan-to‘g‘ri Public URL'
                        : 'Faol Public HTTPS URL'}
                    </div>
                    <div className="text-xs font-mono-tabular text-white truncate">{activePublicUrl}</div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={copyTunnelUrl}
                      className="px-3 py-1.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.15] border border-white/15 text-xs text-white inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      {copiedUrl ? <Check className="w-3.5 h-3.5 text-emerald-300" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedUrl ? 'Nusxalandi' : 'Nusxalash'}</span>
                    </button>
                    <a
                      href={activePublicUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="px-3 py-1.5 rounded-lg bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-400/35 text-xs text-cyan-100 inline-flex items-center gap-1.5"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Ochish</span>
                    </a>
                  </div>
                </div>
              )}
            </div>

            {/* Tunnel Configuration Form */}
            <div className="rounded-xl bg-[#0D1528] border border-white/10 p-5 space-y-4">
              <div className="space-y-2">
                <label className="block text-xs font-medium text-slate-200">Tunnel Rejimi</label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {(
                    [
                      {
                        id: 'quick',
                        title: 'Quick Tunnel',
                        desc: 'Bepul va tezkor trycloudflare.com havolasi',
                      },
                      {
                        id: 'token',
                        title: 'Cloudflare Token',
                        desc: 'Zero Trust token orqali doimiy shaxsiy domen',
                      },
                      {
                        id: 'direct',
                        title: 'Direct Server URL',
                        desc: 'Joriy serverning to‘g‘ridan-to‘g‘ri HTTPS manzili',
                      },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setTunnelMode(opt.id)}
                      className={`text-left p-3 rounded-lg border transition-colors cursor-pointer ${
                        tunnelMode === opt.id
                          ? 'bg-cyan-500/15 border-cyan-400/50 text-white'
                          : 'bg-[#070B14] border-white/10 text-slate-300 hover:border-white/25'
                      }`}
                    >
                      <div className="text-xs font-semibold">{opt.title}</div>
                      <div className="text-[11px] text-slate-400 mt-0.5 leading-snug">{opt.desc}</div>
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label htmlFor="tunnel-port" className="block text-xs font-medium text-slate-200">
                    Lokal Port (Target Port)
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      id="tunnel-port"
                      type="number"
                      min={1}
                      max={65535}
                      value={tunnelPort}
                      onChange={(e) => setTunnelPort(e.target.value)}
                      className="w-28 px-3 py-2 rounded-lg bg-[#070B14] border border-white/15 text-xs font-mono-tabular text-white focus:outline-none focus:border-cyan-400/70"
                    />
                    <div className="flex items-center gap-1">
                      {['3000', '5173', '8080', '8000'].map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setTunnelPort(preset)}
                          className={`px-2 py-1.5 rounded border text-[11px] font-mono-tabular cursor-pointer ${
                            tunnelPort === preset
                              ? 'bg-cyan-500/20 border-cyan-400/45 text-cyan-200'
                              : 'bg-[#070B14] border-white/10 text-slate-400 hover:text-white'
                          }`}
                        >
                          {preset}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {tunnelMode === 'token' && (
                  <div className="space-y-1.5">
                    <label htmlFor="tunnel-domain" className="block text-xs font-medium text-slate-200">
                      Doimiy Domen URL (ixtiyoriy)
                    </label>
                    <input
                      id="tunnel-domain"
                      type="text"
                      value={customDomain}
                      onChange={(e) => setCustomDomain(e.target.value)}
                      placeholder="https://vps.sizningdomeningiz.uz"
                      className="w-full px-3 py-2 rounded-lg bg-[#070B14] border border-white/15 text-xs font-mono-tabular text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-400/70"
                    />
                  </div>
                )}
              </div>

              {tunnelMode === 'token' && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="tunnel-token" className="block text-xs font-medium text-slate-200">
                      Cloudflare Tunnel Token
                    </label>
                    {tunnel?.hasToken && (
                      <div className="flex items-center gap-2 text-[11px]">
                        <span className="text-emerald-300 font-mono-tabular">
                          Saqlangan: {tunnel.tokenPreview}
                        </span>
                        <button
                          type="button"
                          onClick={() => void clearSavedToken()}
                          className="text-rose-300 hover:text-rose-200 underline cursor-pointer"
                        >
                          O‘chirish
                        </button>
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="relative flex-1">
                      <KeyRound className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="tunnel-token"
                        type={showTunnelToken ? 'text' : 'password'}
                        value={tunnelToken}
                        onChange={(e) => setTunnelToken(e.target.value)}
                        placeholder={
                          tunnel?.hasToken
                            ? 'Yangi token kiritilsa, avvalgisi yangilanadi...'
                            : 'eyJhIjoi...'
                        }
                        className="w-full pl-9 pr-20 py-2 rounded-lg bg-[#070B14] border border-white/15 text-xs font-mono-tabular text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-400/70"
                      />
                      <button
                        type="button"
                        onClick={() => setShowTunnelToken((p) => !p)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px] text-slate-400 hover:text-white cursor-pointer"
                      >
                        {showTunnelToken ? 'Yashirish' : 'Ko‘rish'}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-white/10">
                <button
                  type="button"
                  disabled={tunnelBusy}
                  onClick={() => void saveTunnelSettings()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white/[0.07] hover:bg-white/[0.14] border border-white/15 text-xs font-medium text-white cursor-pointer disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>Sozlamalarni saqlash</span>
                </button>
              </div>
            </div>

            {/* Diagnostics & Logs */}
            <div className="rounded-xl bg-[#0D1528] border border-white/10 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-semibold text-white">Tunnel Loglari va Diagnostika</div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void fetchVpsData()}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-[11px] text-slate-300 cursor-pointer"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>Yangilash</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void clearLogs()}
                    className="px-2.5 py-1 rounded bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-[11px] text-slate-300 cursor-pointer"
                  >
                    Tozalash
                  </button>
                </div>
              </div>
              <div className="rounded-lg bg-[#070B14] border border-white/10 p-3.5 max-h-56 overflow-y-auto space-y-1 font-mono-tabular text-[11px] text-slate-300 win10-scroll">
                {tunnel?.logs && tunnel.logs.length > 0 ? (
                  tunnel.logs.map((lg, idx) => (
                    <div key={idx} className="break-all leading-relaxed">
                      {lg}
                    </div>
                  ))
                ) : (
                  <div className="text-slate-500">Hozircha loglar yo‘q. Tunnelni ishga tushiring.</div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
