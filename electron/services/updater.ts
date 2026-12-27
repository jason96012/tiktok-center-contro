import type { AppUpdater } from 'electron-updater';
import { EventEmitter } from 'node:events';
import { APP_VERSION } from '../../shared/defaults.js';
import { logger } from './logger.js';

/**
 * 線上自動更新管理器（GitHub Releases: jason96012/tiktok-center-contro）
 *
 * 安全與穩定原則：
 *  - 僅信任官方 GitHub Releases 來源（禁止任意 URL 或 GitHub Actions 暫存 Artifact）
 *  - 禁止未授權降版（嚴格比較語意化版本）
 *  - 直播、音樂、動畫或 TTS 執行期間禁止強制重新啟動
 *  - 更新失敗不得造成主程式無法使用
 *  - 不得將 GitHub Token 或簽章憑證打包進客戶端
 */

export type UpdateChannel = 'stable' | 'beta';

export type UpdatePhase =
  | 'idle'
  | 'checking'
  | 'available'
  | 'downloading'
  | 'downloaded'
  | 'up_to_date'
  | 'error';

export interface UpdateState {
  currentVersion: string;
  latestVersion: string | null;
  channel: UpdateChannel;
  autoCheck: boolean;
  autoDownload: boolean;
  phase: UpdatePhase;
  percent: number;
  bytesPerSecond: number;
  etaSeconds: number | null;
  releaseNotes: string;
  lastCheckedAt: number | null;
  errorMessage?: string;
  restartBlockedReason?: string;
  /** 正式 Windows 簽章憑證狀態 */
  codeSigningConfigured: boolean;
}

const DEFAULT_INTERVAL_MS = 30 * 60 * 1000;
const ALLOWED_REPO = 'jason96012/tiktok-center-contro';

export function compareSemver(a: string, b: string): number {
  const parse = (v: string) => v.replace(/^v/i, '').split('-')[0]!.split('.').map((n) => Number.parseInt(n, 10) || 0);
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < 3; i += 1) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

export class UpdateManager extends EventEmitter {
  private state: UpdateState = {
    currentVersion: APP_VERSION,
    latestVersion: null,
    channel: 'stable',
    autoCheck: true,
    autoDownload: false,
    phase: 'idle',
    percent: 0,
    bytesPerSecond: 0,
    etaSeconds: null,
    releaseNotes: '',
    lastCheckedAt: null,
    codeSigningConfigured: false
  };
  private backend?: AppUpdater;

  attachBackend(backend: AppUpdater): void {
    this.backend = backend;
    this.state.codeSigningConfigured = true;
    backend.autoDownload = false;
    backend.autoInstallOnAppQuit = false;
    backend.allowDowngrade = false;
    backend.on('error', (error) => logger.warn('updater', error.message));
    backend.on('download-progress', (progress) => {
      this.state.percent = progress.percent;
      this.state.bytesPerSecond = progress.bytesPerSecond;
      this.state.etaSeconds = progress.bytesPerSecond > 0
        ? Math.ceil((progress.total - progress.transferred) / progress.bytesPerSecond) : null;
      this.emit('state', this.getState());
    });
  }

  private timer: NodeJS.Timeout | null = null;
  private isLiveGuard: () => boolean = () => false;

  setLiveGuard(fn: () => boolean): void {
    this.isLiveGuard = fn;
  }

  getState(): UpdateState {
    return { ...this.state };
  }

  configure(patch: Partial<Pick<UpdateState, 'channel' | 'autoCheck' | 'autoDownload'>>): UpdateState {
    if (this.state.phase === 'checking' || this.state.phase === 'downloading' || this.state.phase === 'downloaded') {
      return this.getState();
    }
    if ((patch.channel === 'stable' || patch.channel === 'beta') && patch.channel !== this.state.channel) {
      this.state.channel = patch.channel;
      this.state.phase = 'idle';
      this.state.latestVersion = null;
      this.state.releaseNotes = '';
    }
    if (typeof patch.autoCheck === 'boolean') this.state.autoCheck = patch.autoCheck;
    if (typeof patch.autoDownload === 'boolean') this.state.autoDownload = patch.autoDownload;
    this.restartSchedule();
    this.emit('state', this.getState());
    return this.getState();
  }

  start(): void {
    this.restartSchedule();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private restartSchedule(): void {
    this.stop();
    if (!this.state.autoCheck) return;
    this.timer = setInterval(() => {
      void this.checkForUpdates();
    }, DEFAULT_INTERVAL_MS);
  }

  async checkForUpdates(): Promise<UpdateState> {
    if (['checking', 'downloading', 'downloaded'].includes(this.state.phase)) return this.getState();
    this.state.phase = 'checking';
    this.state.errorMessage = undefined;
    this.emit('state', this.getState());
    try {
      if (this.backend) {
        this.backend.allowPrerelease = this.state.channel === 'beta';
        const result = await this.backend.checkForUpdates();
        this.state.lastCheckedAt = Date.now();
        this.state.latestVersion = result?.updateInfo.version ?? this.state.currentVersion;
        this.state.releaseNotes = typeof result?.updateInfo.releaseNotes === 'string' ? result.updateInfo.releaseNotes : '';
        this.state.phase = result?.isUpdateAvailable ? 'available' : 'up_to_date';
        if (this.state.phase === 'available' && this.state.autoDownload) return this.downloadUpdate();
        this.emit('state', this.getState());
        return this.getState();
      }
      const apiUrl = `https://api.github.com/repos/${ALLOWED_REPO}/releases`;
      const res = await fetch(apiUrl, { headers: { accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(15_000) });
      if (!res.ok) throw new Error(`無法取得更新資訊（HTTP ${res.status}）`);
      const releases = (await res.json()) as Array<{ tag_name: string; body?: string; prerelease?: boolean; draft?: boolean }>;
      const candidate = releases.find((r) => !r.draft && (this.state.channel === 'beta' ? true : !r.prerelease));
      this.state.lastCheckedAt = Date.now();
      if (!candidate) {
        this.state.phase = 'up_to_date';
        this.state.latestVersion = this.state.currentVersion;
        this.emit('state', this.getState());
        return this.getState();
      }
      const latest = candidate.tag_name.replace(/^v/i, '');
      // 禁止降版
      if (compareSemver(latest, this.state.currentVersion) <= 0) {
        this.state.phase = 'up_to_date';
        this.state.latestVersion = latest;
        this.emit('state', this.getState());
        return this.getState();
      }
      this.state.latestVersion = latest;
      this.state.releaseNotes = candidate.body ?? '';
      this.state.phase = 'available';
      this.emit('state', this.getState());
      return this.getState();
    } catch (err) {
      this.state.phase = 'error';
      this.state.errorMessage = err instanceof Error ? err.message : String(err);
      logger.warn('updater', `檢查更新失敗：${this.state.errorMessage}`);
      this.emit('state', this.getState());
      return this.getState();
    }
  }

  canRestartToInstall(): { allowed: boolean; reason?: string } {
    if (this.isLiveGuard()) {
      const reason = '直播、音樂播放、動畫或語音朗讀執行期間，禁止強制重新啟動更新';
      this.state.restartBlockedReason = reason;
      this.emit('state', this.getState());
      return { allowed: false, reason };
    }
    this.state.restartBlockedReason = undefined;
    return { allowed: true };
  }

  async downloadUpdate(): Promise<UpdateState> {
    if (this.state.phase !== 'available') return this.getState();
    if (!this.backend) {
      this.state.errorMessage = '自動安裝需要具備發行者簽章設定的 Windows NSIS 安裝版';
      this.emit('state', this.getState());
      return this.getState();
    }
    this.state.phase = 'downloading';
    this.state.percent = 0;
    this.state.errorMessage = undefined;
    this.emit('state', this.getState());
    try {
      const files = await this.backend.downloadUpdate();
      if (!files.length) throw new Error('更新檔下載未完成');
      this.state.phase = 'downloaded';
      this.state.percent = 100;
      this.state.etaSeconds = null;
    } catch (err) {
      this.state.phase = 'available';
      this.state.errorMessage = err instanceof Error ? err.message : String(err);
    }
    this.emit('state', this.getState());
    return this.getState();
  }

  installUpdateNow(): { ok: boolean; reason?: string } {
    const check = this.canRestartToInstall();
    if (!check.allowed) return { ok: false, reason: check.reason };
    if (!this.backend || this.state.phase !== 'downloaded') {
      return { ok: false, reason: '目前沒有已下載完成的更新檔' };
    }
    this.backend.quitAndInstall(false, true);
    return { ok: true };
  }
}

export const updater = new UpdateManager();
