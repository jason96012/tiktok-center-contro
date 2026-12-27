import { EventEmitter } from 'node:events';
import type OBSWebSocketType from 'obs-websocket-js';
import { logger } from './logger.js';
import { vault } from './vault.js';
import type { ConnectionState, ObsSettings, OverlayKind } from '../../shared/types.js';

/**
 * OBS WebSocket 整合
 * - 透過官方 WebSocket 介面（v5 協議）在使用者授權下自動建立瀏覽器來源
 * - 若 OBS 未開啟 / 密碼錯誤 / 版本過舊，一律回傳可讀的中文錯誤代碼
 * - TikTok LIVE Studio 沒有對外自動化介面，因此改為「一鍵複製來源網址 + 圖文引導」，
 *   不假裝可以自動設定
 */

type OBS = OBSWebSocketType;

const OVERLAY_TITLES: Record<OverlayKind, string> = {
  entry: '進場動畫',
  gift: '送禮特效',
  nowplaying: '目前播放歌曲',
  queue: '待播歌單',
  comments: '即時留言',
  notifications: '直播通知'
};

export class ObsService extends EventEmitter {
  private client: OBS | null = null;
  private state: ConnectionState = 'idle';
  private detail = '尚未連線 OBS';
  private settings: ObsSettings | null = null;
  private overlayUrls: Partial<Record<OverlayKind, string>> = {};

  status(): { state: ConnectionState; detail: string; sceneName: string } {
    return { state: this.state, detail: this.detail, sceneName: this.settings?.sceneName ?? '' };
  }

  setOverlayUrls(urls: Partial<Record<OverlayKind, string>>): void {
    this.overlayUrls = urls;
  }

  private setState(state: ConnectionState, detail: string): void {
    this.state = state;
    this.detail = detail;
    this.emit('status', this.status());
    logger.info('obs', `${state}：${detail}`);
  }

  async connect(settings: ObsSettings): Promise<{ ok: boolean; code?: string; message: string }> {
    this.settings = settings;
    if (!settings.enabled) {
      this.setState('idle', 'OBS 整合已關閉');
      return { ok: true, message: 'OBS 整合已關閉' };
    }
    this.setState('connecting', `正在連線 OBS（${settings.host}:${settings.port}）`);
    try {
      const mod = (await import('obs-websocket-js')) as unknown as { default: new () => OBS };
      const client = new mod.default();
      const password = vault.get('obsPassword');
      await client.connect(`ws://${settings.host}:${settings.port}`, password || undefined, { rpcVersion: 1 });
      this.client = client;
      client.on('ConnectionClosed', () => {
        if (this.state === 'connected') {
          this.setState('disconnected', 'OBS 連線中斷，請確認 OBS 仍在執行');
        }
      });
      client.on('ConnectionError', (err: unknown) => {
        logger.warn('obs', `連線錯誤：${String((err as Error)?.message ?? err)}`);
      });
      const version = (await client.call('GetVersion')) as { obsVersion?: string; obsWebSocketVersion?: string };
      const major = Number((version.obsVersion ?? '0').split('.')[0] ?? 0);
      if (major > 0 && major < 28) {
        await this.disconnect();
        this.setState('error', 'E_OBS_VERSION_OLD');
        return { ok: false, code: 'E_OBS_VERSION_OLD', message: 'OBS 版本太舊（需要 28 以上）' };
      }
      this.setState('connected', `已連線 OBS ${version.obsVersion ?? ''}（WebSocket ${version.obsWebSocketVersion ?? ''}）`);
      return { ok: true, message: 'OBS 連線成功' };
    } catch (err) {
      const text = String((err as Error)?.message ?? err).toLowerCase();
      if (text.includes('authentication') || text.includes('password')) {
        this.setState('error', 'E_OBS_AUTH_FAILED');
        return { ok: false, code: 'E_OBS_AUTH_FAILED', message: 'OBS 密碼不正確' };
      }
      this.setState('error', 'E_OBS_NOT_RUNNING');
      return { ok: false, code: 'E_OBS_NOT_RUNNING', message: '找不到 OBS，或 WebSocket 未啟用' };
    }
  }

  async disconnect(): Promise<void> {
    try {
      await this.client?.disconnect();
    } catch {
      /* noop */
    }
    this.client = null;
    this.setState('disconnected', '已中斷 OBS 連線');
  }

  async listScenes(): Promise<string[]> {
    if (!this.client) return [];
    try {
      const res = (await this.client.call('GetSceneList')) as unknown as { scenes?: Array<{ sceneName?: string }> };
      return (res.scenes ?? []).map((s) => String(s.sceneName ?? '')).filter(Boolean);
    } catch {
      return [];
    }
  }

  /** 自動建立/更新所有圖層來源（需要使用者已在 OBS 授權連線） */
  async syncOverlays(): Promise<{ ok: boolean; created: number; updated: number; code?: string; message: string }> {
    if (!this.client || this.state !== 'connected') {
      return { ok: false, created: 0, updated: 0, code: 'E_OBS_NOT_RUNNING', message: '請先連線 OBS' };
    }
    const sceneName = this.settings?.sceneName ?? '';
    let created = 0;
    let updated = 0;
    try {
      const scenes = await this.listScenes();
      if (sceneName && !scenes.includes(sceneName)) {
        await this.client.call('CreateScene', { sceneName });
        created += 1;
      }
      const targetScene = sceneName && scenes.includes(sceneName) ? sceneName : (scenes[0] ?? '');

      for (const [kind, url] of Object.entries(this.overlayUrls) as Array<[OverlayKind, string | undefined]>) {
        if (!url) continue;
        const inputName = `TLA - ${OVERLAY_TITLES[kind]}`;
        const inputs = (await this.client.call('GetInputList')) as unknown as {
          inputs?: Array<{ inputName?: string; inputKind?: string }>;
        };
        const existing = (inputs.inputs ?? []).find((i) => i.inputName === inputName);
        if (!existing) {
          await this.client.call('CreateInput', {
            sceneName: targetScene,
            inputName,
            inputKind: 'browser_source',
            inputSettings: {
              url,
              width: 1080,
              height: 1920,
              reroute_audio: false,
              fps_custom: false,
              shutdown: false,
              restart_when_active: false
            },
            sceneItemEnabled: true
          });
          created += 1;
        } else {
          await this.client.call('SetInputSettings', { inputName, inputSettings: { url }, overlay: true });
          updated += 1;
        }
      }
      this.setState('connected', `圖層已同步到 OBS 場景「${targetScene}」`);
      return { ok: true, created, updated, message: `已建立 ${created} 個、更新 ${updated} 個圖層` };
    } catch (err) {
      logger.warn('obs', `圖層同步失敗：${String((err as Error)?.message ?? err)}`);
      return { ok: false, created, updated, code: 'E_OBS_SCENE_MISSING', message: '圖層同步失敗，請確認 OBS 場景存在' };
    }
  }

  /** 重新整理瀏覽器來源（改了圖層樣式後立即生效） */
  async refreshOverlays(): Promise<boolean> {
    if (!this.client) return false;
    let ok = false;
    for (const kind of Object.keys(OVERLAY_TITLES) as OverlayKind[]) {
      const inputName = `TLA - ${OVERLAY_TITLES[kind]}`;
      try {
        await this.client.call('PressInputPropertiesButton', { inputName, propertyName: 'refreshnocache' });
        ok = true;
      } catch {
        /* 來源不存在時忽略 */
      }
    }
    return ok;
  }

  async testConnection(settings: ObsSettings, passwordOverride?: string): Promise<{ ok: boolean; code?: string; message: string }> {
    const previousPassword = vault.get('obsPassword');
    if (typeof passwordOverride === 'string') vault.set('obsPassword', passwordOverride);
    const wasConnected = this.state === 'connected';
    if (wasConnected) await this.disconnect();
    const result = await this.connect({ ...settings, enabled: true });
    if (!result.ok && typeof passwordOverride !== 'string') vault.set('obsPassword', previousPassword);
    return result;
  }
}

export const obs = new ObsService();
export { OVERLAY_TITLES };
