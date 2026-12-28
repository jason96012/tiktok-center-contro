import fs from 'node:fs';
import { EventEmitter } from 'node:events';
import type { AppSettings, OverlayKind } from '../../shared/types.js';
import { createDefaultSettings, SETTINGS_SCHEMA_VERSION } from '../../shared/defaults.js';
import { sanitizeNickname, sanitizeUniqueId, sanitizeText } from '../../shared/sanitize.js';
import { settingsFile } from './paths.js';
import { deepMerge, readJson, writeJsonAtomic } from './store.js';
import { logger } from './logger.js';

/**
 * 設定服務：所有變更都會正規化 → 立即原子寫入 → 通知訂閱者。
 * 前端永遠不會拿到含密鑰的內容（密鑰只在 vault）。
 */

const clamp = (value: number, min: number, max: number, fallback: number): number => {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
};

class SettingsService extends EventEmitter {
  private value: AppSettings = createDefaultSettings();
  private writeTimer: NodeJS.Timeout | null = null;
  private dirty = false;
  recovered = false;

  load(): AppSettings {
    // 若舊版設定檔存在，先確認版本後合併預設值（升級不丟資料）
    const result = readJson<AppSettings>(
      settingsFile(),
      () => createDefaultSettings(),
      (v) => typeof v === 'object' && v !== null && 'version' in (v as object)
    );
    const defaults = createDefaultSettings();
    this.value = this.normalize(deepMerge(defaults, result.value));
    this.recovered = result.recovered;
    if (result.recovered) {
      logger.warn('settings', '設定檔已自動修復（可能是上次不正常關機造成）');
    }
    // 上次寫入若中途終止，從已驗證的設定重新完成原子替換。
    this.dirty ||= fs.existsSync(`${settingsFile()}.tmp`);
    this.persistNow();
    return this.value;
  }

  normalize(input: AppSettings): AppSettings {
    const d = createDefaultSettings();
    const s = deepMerge(d, input);

    if (s.version < 2) {
      s.effects.member.voice = s.tts.welcomeEnabled !== false;
      s.effects.vip_member.voice = s.tts.welcomeEnabled !== false;
      s.effects.gift.voice = s.tts.giftThanksEnabled !== false;
    }
    s.version = SETTINGS_SCHEMA_VERSION;
    s.theme = s.theme === 'light' ? 'light' : 'dark';
    s.aspect = s.aspect === 'landscape' ? 'landscape' : 'portrait';
    s.simpleMode = Boolean(s.simpleMode);
    s.reduceMotion = Boolean(s.reduceMotion);

    // TikTok
    s.tiktok.eventDiagnostics = s.tiktok.eventDiagnostics === true;
    s.tiktok.username = sanitizeUniqueId(s.tiktok.username);
    s.tiktok.adapter = s.tiktok.adapter === 'simulator' ? 'simulator' : 'connector';

    // YouTube
    s.youtube.regionCode = /^[A-Z]{2}$/.test(s.youtube.regionCode) ? s.youtube.regionCode : 'TW';
    s.youtube.maxPerUser = clamp(s.youtube.maxPerUser, 0, 99, 3);
    s.youtube.maxDurationSec = clamp(s.youtube.maxDurationSec, 30, 7200, 600);
    s.youtube.cooldownSec = clamp(s.youtube.cooldownSec, 0, 3600, 30);
    s.youtube.musicVolume = clamp(s.youtube.musicVolume, 0, 100, 70);
    s.youtube.searchSource = s.youtube.searchSource === 'manual' ? 'manual' : 'auto';
    s.youtube.searchCacheTtlHours = clamp(s.youtube.searchCacheTtlHours, 0, 168, 12);
    s.youtube.blacklistKeywords = (s.youtube.blacklistKeywords ?? [])
      .map((w) => sanitizeText(w, 40))
      .filter(Boolean)
      .slice(0, 200);

    // TTS
    s.tts.rate = clamp(s.tts.rate, 0.5, 2, 1);
    s.tts.pitch = clamp(s.tts.pitch, -20, 20, 0);
    s.tts.volume = clamp(s.tts.volume, 0, 100, 85);
    s.tts.maxCommentLength = clamp(s.tts.maxCommentLength, 10, 300, 80);
    s.tts.dedupeWindowSec = clamp(s.tts.dedupeWindowSec, 0, 600, 20);
    s.tts.minGiftDiamonds = clamp(s.tts.minGiftDiamonds, 0, 100000, 1);
    s.tts.welcomeTemplate = sanitizeText(s.tts.welcomeTemplate, 120) || d.tts.welcomeTemplate;
    s.tts.giftTemplate = sanitizeText(s.tts.giftTemplate, 120) || d.tts.giftTemplate;
    s.tts.followTemplate = sanitizeText(s.tts.followTemplate, 120) || d.tts.followTemplate;
    const engines = ['edge', 'google', 'azure', 'windows', 'webspeech'] as const;
    s.tts.fallbackChain = (Array.isArray(s.tts.fallbackChain) ? s.tts.fallbackChain : d.tts.fallbackChain).filter(
      (e): e is (typeof engines)[number] => engines.includes(e as (typeof engines)[number])
    );
    if (!engines.includes(s.tts.engine)) s.tts.engine = 'edge';

    // 音訊
    for (const key of ['musicEnabled', 'voiceEnabled', 'effectEnabled'] as const) s.audio[key] = s.audio[key] !== false;
    for (const key of ['musicMuted', 'voiceMuted', 'effectMuted'] as const) s.audio[key] = s.audio[key] === true;
    for (const key of ['masterVolume', 'musicVolume', 'voiceVolume', 'effectVolume', 'duckPercent'] as const) {
      s.audio[key] = clamp(s.audio[key], 0, 100, d.audio[key]);
    }
    s.youtube.fallbackAssetIds = Array.isArray(s.youtube.fallbackAssetIds)
      ? [...new Set(s.youtube.fallbackAssetIds.filter((id) => typeof id === 'string' && /^[\w.-]{1,100}$/.test(id)))].slice(0, 50)
      : [];
    s.audio.outputDeviceId = sanitizeText(s.audio.outputDeviceId, 256);
    s.audio.fadeMs = clamp(s.audio.fadeMs, 0, 3000, 450);

    // OBS
    s.obs.host = sanitizeText(s.obs.host, 60) || '127.0.0.1';
    s.obs.port = clamp(s.obs.port, 1, 65535, 4455);
    s.obs.sceneName = sanitizeText(s.obs.sceneName, 60) || d.obs.sceneName;

    // 圖層
    const kinds: OverlayKind[] = ['entry', 'gift', 'nowplaying', 'queue', 'comments', 'notifications'];
    for (const kind of kinds) {
      const o = s.overlays[kind] ?? d.overlays[kind];
      o.x = clamp(o.x, 0, 3840, d.overlays[kind].x);
      o.y = clamp(o.y, 0, 3840, d.overlays[kind].y);
      o.w = clamp(o.w, 80, 3840, d.overlays[kind].w);
      o.h = clamp(o.h, 60, 3840, d.overlays[kind].h);
      o.fontScale = clamp(o.fontScale, 50, 200, 100);
      if (!['dark', 'light', 'neon'].includes(o.theme)) o.theme = 'dark';
      o.musicColor = typeof o.musicColor === 'string' && /^#[\da-f]{6}$/i.test(o.musicColor) ? o.musicColor : undefined;
      if (!['sans', 'serif', 'mono'].includes(o.musicFont ?? '')) o.musicFont = undefined;
      if (typeof o.queueCount === 'number') o.queueCount = clamp(o.queueCount, 0, 15, 6);
      s.overlays[kind] = o;
    }

    for (const key of ['member', 'vip_member', 'gift'] as const) {
      const profile = s.effects?.[key] ?? d.effects[key];
      s.effects ??= d.effects;
      s.effects[key] = {
        animation: profile.animation !== false,
        sound: profile.sound !== false,
        voice: profile.voice !== false,
        soundAsset: sanitizeText(profile.soundAsset, 60) || 'builtin',
        volume: clamp(profile.volume, 0, 100, d.effects[key].volume),
        maxSeconds: clamp(profile.maxSeconds, 0.5, 30, 5)
      };
    }
    // 動畫規則
    s.animations = (s.animations ?? [])
      .slice(0, 100)
      .map((rule) => ({
        ...rule,
        id: sanitizeText(rule.id, 40) || `rule-${Math.random().toString(36).slice(2, 8)}`,
        name: sanitizeText(rule.name, 40) || '未命名動畫',
        matchViewer: sanitizeUniqueId(rule.matchViewer ?? ''),
        matchGift: sanitizeText(rule.matchGift ?? '', 40),
        minGiftCount: clamp(rule.minGiftCount, 0, 10000, 1),
        scale: clamp(rule.scale, 10, 150, 100),
        durationSec: clamp(rule.durationSec, 0.5, 60, 4),
        volume: clamp(rule.volume, 0, 100, 70),
        cooldownSec: clamp(rule.cooldownSec, 0, 3600, 10),
        priority: clamp(rule.priority, 0, 100, 50),
        assetId: sanitizeText(rule.assetId, 60),
        soundAsset: sanitizeText(rule.soundAsset, 60)
      }));

    s.vipViewers = (s.vipViewers ?? []).map(sanitizeUniqueId).filter(Boolean).slice(0, 1000);
    s.adminViewers = (s.adminViewers ?? []).map(sanitizeUniqueId).filter(Boolean).slice(0, 100);
    s.blacklistViewers = (s.blacklistViewers ?? []).map(sanitizeUniqueId).filter(Boolean).slice(0, 1000);
    s.profanityWords = (s.profanityWords ?? []).map((w) => sanitizeText(w, 20)).filter(Boolean).slice(0, 500);

    return s;
  }

  get(): AppSettings {
    return this.value;
  }

  /** 深層合併更新（介面可只傳有變動的欄位） */
  patch(partial: unknown): AppSettings {
    const merged = deepMerge(this.value, partial);
    const legacy = (partial as { tts?: Partial<AppSettings['tts']> } | null)?.tts;
    if (typeof legacy?.welcomeEnabled === 'boolean') {
      merged.effects.member.voice = legacy.welcomeEnabled;
      merged.effects.vip_member.voice = legacy.welcomeEnabled;
    }
    if (typeof legacy?.giftThanksEnabled === 'boolean') merged.effects.gift.voice = legacy.giftThanksEnabled;
    this.value = this.normalize(merged);
    this.dirty = true;
    this.schedulePersist();
    this.emit('changed', this.value);
    return this.value;
  }

  replace(next: AppSettings): AppSettings {
    this.value = this.normalize(next);
    this.dirty = true;
    this.schedulePersist();
    this.emit('changed', this.value);
    return this.value;
  }

  /** 自動儲存：300ms 內的連續變更合併成一次寫入 */
  private schedulePersist(): void {
    if (this.writeTimer) clearTimeout(this.writeTimer);
    this.writeTimer = setTimeout(() => {
      this.writeTimer = null;
      this.persistNow();
    }, 300);
  }

  persistNow(): boolean {
    if (!this.dirty && fs.existsSync(settingsFile())) return true;
    const ok = writeJsonAtomic(settingsFile(), this.value);
    if (ok) this.dirty = false;
    return ok;
  }

  isVip(uniqueId: string): boolean {
    return this.value.vipViewers.includes(sanitizeUniqueId(uniqueId));
  }

  isAdmin(uniqueId: string): boolean {
    return this.value.adminViewers.includes(sanitizeUniqueId(uniqueId));
  }

  isBlacklisted(uniqueId: string): boolean {
    return this.value.blacklistViewers.includes(sanitizeUniqueId(uniqueId));
  }

  addVip(uniqueId: string): AppSettings {
    const id = sanitizeUniqueId(uniqueId);
    if (!id) return this.value;
    return this.patch({ vipViewers: Array.from(new Set([...this.value.vipViewers, id])) });
  }

  removeVip(uniqueId: string): AppSettings {
    const id = sanitizeUniqueId(uniqueId);
    return this.patch({ vipViewers: this.value.vipViewers.filter((v) => v !== id) });
  }

  onChanged(handler: (s: AppSettings) => void): () => void {
    this.on('changed', handler);
    return () => this.off('changed', handler);
  }
}

export const settings = new SettingsService();

/** 供 wizard / 圖層編輯器使用：改名時保持群組 */
export function renameOverlayNickname(input: string): string {
  return sanitizeNickname(input);
}
