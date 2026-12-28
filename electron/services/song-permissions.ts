import { sanitizeUniqueId } from '../../shared/sanitize.js';
import {
  DEFAULT_SONG_PERMISSION_SETTINGS,
  ROLE_LABELS,
  SONG_ACTION_LABELS,
  type GiftUnlockEffect,
  type GiftUnlockRule,
  type SongAction,
  type SongPermissionSettings,
  type ViewerIdentity,
  type ViewerRole
} from '../../shared/song-permissions.js';
import { dataRoot } from './paths.js';
import { readJson, writeJsonAtomic } from './store.js';
import path from 'node:path';

export interface PermissionDecision {
  allowed: boolean;
  reason: string;
  code: 'OK' | 'HOST' | 'BLACKLISTED' | 'GIFT_GRANT' | 'WHITELIST' | 'ROLE_DENIED' | 'UNKNOWN_IDENTITY' | 'DISABLED';
  roles: ViewerRole[];
}

export interface GiftGrant {
  uniqueId: string;
  effect: GiftUnlockEffect;
  ruleId: string;
  remainingUses: number;
  expiresAt: number;
}

export interface GiftEventInput {
  eventId: string;
  uniqueId: string;
  giftName: string;
  giftId?: string;
  singleDiamonds: number;
  count: number;
  comboEnd?: boolean;
}

export interface PermissionAuditEntry {
  at: number;
  uniqueId: string;
  nickname: string;
  action: SongAction;
  allowed: boolean;
  reason: string;
  code: PermissionDecision['code'];
}

export interface ParsedConfiguredCommand {
  action: SongAction;
  alias: string;
  argument: string;
}

function normalizeId(raw: string): string {
  return sanitizeUniqueId(raw ?? '').toLowerCase();
}

function cloneDefaults(): SongPermissionSettings {
  return JSON.parse(JSON.stringify(DEFAULT_SONG_PERMISSION_SETTINGS)) as SongPermissionSettings;
}

function permissionsFile(): string {
  return path.join(dataRoot(), 'song-permissions.json');
}

export class SongPermissionEngine {
  private cfg: SongPermissionSettings = cloneDefaults();
  private grants: GiftGrant[] = [];
  private seenGiftEvents = new Set<string>();
  private giftCooldowns = new Map<string, number>();
  private commandCooldowns = new Map<string, number>();
  private voteSkipUsers = new Set<string>();
  private voteSongId: string | null = null;
  private auditLog: PermissionAuditEntry[] = [];
  private loaded = false;

  load(): void {
    if (this.loaded) return;
    this.loaded = true;
    const res = readJson<SongPermissionSettings>(
      permissionsFile(),
      cloneDefaults,
      (v) => typeof v === 'object' && v !== null && 'actionRoles' in (v as Record<string, unknown>)
    );
    const defaults = cloneDefaults();
    this.cfg = {
      ...defaults,
      ...res.value,
      actionRoles: { ...defaults.actionRoles, ...(res.value.actionRoles ?? {}) },
      queuePolicy: { ...defaults.queuePolicy, ...(res.value.queuePolicy ?? {}) },
      commands: Array.isArray(res.value.commands) && res.value.commands.length ? res.value.commands : defaults.commands,
      giftUnlockRules: Array.isArray(res.value.giftUnlockRules) ? res.value.giftUnlockRules : [],
      whitelist: Array.isArray(res.value.whitelist) ? res.value.whitelist.map(normalizeId).filter(Boolean) : [],
      blacklist: Array.isArray(res.value.blacklist) ? res.value.blacklist.map(normalizeId).filter(Boolean) : []
    };
  }

  getSettings(): SongPermissionSettings {
    this.load();
    return JSON.parse(JSON.stringify(this.cfg)) as SongPermissionSettings;
  }

  updateSettings(patch: Partial<SongPermissionSettings>): SongPermissionSettings {
    this.load();
    this.cfg = {
      ...this.cfg,
      ...patch,
      actionRoles: patch.actionRoles ? { ...this.cfg.actionRoles, ...patch.actionRoles } : this.cfg.actionRoles,
      queuePolicy: patch.queuePolicy ? { ...this.cfg.queuePolicy, ...patch.queuePolicy } : this.cfg.queuePolicy,
      whitelist: patch.whitelist ? Array.from(new Set(patch.whitelist.map(normalizeId).filter(Boolean))) : this.cfg.whitelist,
      blacklist: patch.blacklist ? Array.from(new Set(patch.blacklist.map(normalizeId).filter(Boolean))) : this.cfg.blacklist
    };
    writeJsonAtomic(permissionsFile(), this.cfg);
    return this.getSettings();
  }

  /** 不自行推定未知身分：TikTok 未提供的欄位一律不賦予特權角色，並標記 UNKNOWN */
  resolveRoles(identity: ViewerIdentity): ViewerRole[] {
    this.load();
    const id = normalizeId(identity.uniqueId);
    const roles: ViewerRole[] = [];
    if (this.cfg.blacklist.includes(id)) {
      roles.push('BLACKLIST');
      return roles;
    }
    if (identity.isHost) roles.push('HOST');
    if (identity.isModerator === true) roles.push('MODERATOR');
    if (identity.isVip === true) roles.push('VIP');
    if (identity.isSubscriber === true) roles.push('SUBSCRIBER');
    if (identity.isFanClub === true && (identity.fanClubLevel ?? 0) >= this.cfg.minFanClubLevel) roles.push('FAN_CLUB');
    if (identity.isFollower === true) roles.push('FOLLOWER');
    if (id && this.cfg.whitelist.includes(id)) roles.push('WHITELIST');

    const hasKnownSignal =
      identity.isHost === true ||
      identity.isModerator !== undefined ||
      identity.isVip !== undefined ||
      identity.isSubscriber !== undefined ||
      identity.isFanClub !== undefined ||
      identity.isFollower !== undefined;

    if (!hasKnownSignal) roles.push('UNKNOWN');
    return roles;
  }

  private effectMatchesAction(effect: GiftUnlockEffect, action: SongAction): boolean {
    if (effect === 'unlock_request' && action === 'request') return true;
    if (effect === 'unlock_skip' && action === 'skip') return true;
    if (effect === 'priority_own' && action === 'priority') return true;
    if (effect === 'insert_now' && action === 'insert_now') return true;
    return false;
  }

  private consumeGiftGrant(uniqueId: string, action: SongAction, now: number): GiftGrant | null {
    this.grants = this.grants.filter((g) => g.expiresAt > now && g.remainingUses > 0);
    const id = normalizeId(uniqueId);
    const found = this.grants.find((g) => g.uniqueId === id && this.effectMatchesAction(g.effect, action));
    if (!found) return null;
    found.remainingUses -= 1;
    return found;
  }

  /** 後端唯一權威權限檢查 */
  checkPermission(identity: ViewerIdentity, action: SongAction, opts?: { consumeGrant?: boolean; now?: number; recordAudit?: boolean }): PermissionDecision {
    this.load();
    const now = opts?.now ?? Date.now();
    const id = normalizeId(identity.uniqueId);
    const roles = this.resolveRoles(identity);

    let decision: PermissionDecision;

    if (identity.isHost) {
      decision = { allowed: true, code: 'HOST', reason: '主播本機操作擁有最高權限', roles };
    } else if (roles.includes('BLACKLIST')) {
      decision = { allowed: false, code: 'BLACKLISTED', reason: '你目前位於黑名單中，無法執行此操作', roles };
    } else if (!this.cfg.enabled) {
      decision = { allowed: false, code: 'DISABLED', reason: '點歌權限系統目前已停用', roles };
    } else if (this.cfg.whitelist.includes(id)) {
      decision = { allowed: true, code: 'WHITELIST', reason: '位於指定帳號白名單，允許執行', roles };
    } else {
      const allowedRoles = this.cfg.actionRoles[action] ?? [];
      if (allowedRoles.includes('ALL') || roles.some((r) => r !== 'UNKNOWN' && allowedRoles.includes(r))) {
        decision = { allowed: true, code: 'OK', reason: '符合身分權限條件', roles };
      } else {
        const hasGrant = opts?.consumeGrant
          ? Boolean(this.consumeGiftGrant(id, action, now))
          : this.grants.some((g) => g.uniqueId === id && g.expiresAt > now && g.remainingUses > 0 && this.effectMatchesAction(g.effect, action));
        if (hasGrant) {
          decision = { allowed: true, code: 'GIFT_GRANT', reason: '已使用送禮解鎖的點歌權限', roles };
        } else if (roles.includes('UNKNOWN')) {
          decision = {
            allowed: false,
            code: 'UNKNOWN_IDENTITY',
            reason: `無法確認你的身分（UNKNOWN），「${SONG_ACTION_LABELS[action]}」需具備：${allowedRoles.map((r) => ROLE_LABELS[r]).join('／')}`,
            roles
          };
        } else {
          decision = {
            allowed: false,
            code: 'ROLE_DENIED',
            reason: `權限不足：「${SONG_ACTION_LABELS[action]}」僅限 ${allowedRoles.map((r) => ROLE_LABELS[r]).join('／')}`,
            roles
          };
        }
      }
    }

    if (opts?.recordAudit !== false) {
      this.auditLog.push({
        at: now,
        uniqueId: id || 'unknown',
        nickname: identity.nickname || id || '未知觀眾',
        action,
        allowed: decision.allowed,
        reason: decision.reason,
        code: decision.code
      });
      if (this.auditLog.length > 500) this.auditLog = this.auditLog.slice(-500);
    }

    return decision;
  }

  /** 送禮解鎖處理（含去重、連擊結束檢查、單次/總鑽石、冷卻時間） */
  recordGiftEvent(event: GiftEventInput, now = Date.now()): GiftGrant[] {
    this.load();
    if (!this.cfg.giftUnlockEnabled) return [];
    if (!event.eventId || this.seenGiftEvents.has(event.eventId)) return [];
    this.seenGiftEvents.add(event.eventId);
    if (this.seenGiftEvents.size > 2000) {
      const oldest = Array.from(this.seenGiftEvents).slice(0, 500);
      for (const k of oldest) this.seenGiftEvents.delete(k);
    }

    const id = normalizeId(event.uniqueId);
    if (!id || this.cfg.blacklist.includes(id)) return [];

    const totalDiamonds = Math.max(0, event.singleDiamonds * Math.max(1, event.count));
    const created: GiftGrant[] = [];

    for (const rule of this.cfg.giftUnlockRules) {
      if (!rule.enabled) continue;
      if (rule.requireComboEnd && !event.comboEnd) continue;
      if (rule.giftId && rule.giftId !== event.giftId) continue;
      if (rule.giftName && rule.giftName.toLowerCase() !== event.giftName.toLowerCase()) continue;
      if (event.singleDiamonds < rule.minSingleDiamonds) continue;
      if (totalDiamonds < rule.minTotalDiamonds) continue;
      if (event.count < rule.minCount) continue;

      const cdKey = `${id}:${rule.id}`;
      const last = this.giftCooldowns.get(cdKey) ?? 0;
      if (rule.cooldownSec > 0 && now - last < rule.cooldownSec * 1000) continue;

      const grant: GiftGrant = {
        uniqueId: id,
        effect: rule.effect,
        ruleId: rule.id,
        remainingUses: Math.max(1, rule.maxUses),
        expiresAt: now + Math.max(10, rule.durationSec) * 1000
      };
      this.grants.push(grant);
      this.giftCooldowns.set(cdKey, now);
      created.push(grant);
    }
    return created;
  }

  /** 投票跳歌：綁定當前歌曲 ID，同一觀眾只能投一次，切歌自動重置 */
  castVoteSkip(uniqueId: string, songId?: string): { ok: boolean; votes: number; threshold: number; reached: boolean; reason: string } {
    this.load();
    if (songId !== undefined && songId !== this.voteSongId) {
      this.voteSkipUsers.clear();
      this.voteSongId = songId;
    }
    const id = normalizeId(uniqueId);
    const threshold = Math.max(1, this.cfg.queuePolicy.voteSkipThreshold);
    if (this.voteSkipUsers.has(id)) {
      return {
        ok: false,
        votes: this.voteSkipUsers.size,
        threshold,
        reached: this.voteSkipUsers.size >= threshold,
        reason: '你已經投過跳歌票了'
      };
    }
    this.voteSkipUsers.add(id);
    const votes = this.voteSkipUsers.size;
    return {
      ok: true,
      votes,
      threshold,
      reached: votes >= threshold,
      reason: votes >= threshold ? `投票跳歌已達門檻（${votes}/${threshold}），準備切歌` : `已投票跳歌（${votes}/${threshold}）`
    };
  }

  resetVotes(): void {
    this.voteSkipUsers.clear();
    this.voteSongId = null;
  }

  getVoteCount(): number {
    return this.voteSkipUsers.size;
  }

  /** 依設定解析中英文留言指令並檢查冷卻 */
  parseConfiguredCommand(comment: string): ParsedConfiguredCommand | null {
    this.load();
    const trimmed = comment.trim();
    if (!trimmed) return null;
    for (const cmd of this.cfg.commands) {
      if (!cmd.enabled) continue;
      for (const alias of cmd.aliases) {
        const cleanAlias = alias.trim();
        if (!cleanAlias) continue;
        const lower = trimmed.toLowerCase();
        const lowerAlias = cleanAlias.toLowerCase();
        if (lower === lowerAlias || lower.startsWith(`${lowerAlias} `) || lower.startsWith(`${lowerAlias}　`)) {
          return {
            action: cmd.action,
            alias: cleanAlias,
            argument: trimmed.slice(cleanAlias.length).trim()
          };
        }
      }
    }
    return null;
  }

  checkCommandCooldown(uniqueId: string, action: SongAction, now = Date.now()): { ok: boolean; waitSec: number } {
    this.load();
    const cmd = this.cfg.commands.find((c) => c.action === action);
    const cdSec = cmd?.cooldownSec ?? 0;
    if (cdSec <= 0) return { ok: true, waitSec: 0 };
    const key = `${normalizeId(uniqueId)}:${action}`;
    const last = this.commandCooldowns.get(key) ?? 0;
    const elapsed = now - last;
    if (elapsed < cdSec * 1000) {
      return { ok: false, waitSec: Math.ceil((cdSec * 1000 - elapsed) / 1000) };
    }
    this.commandCooldowns.set(key, now);
    return { ok: true, waitSec: 0 };
  }

  getAuditLog(limit = 100): PermissionAuditEntry[] {
    return this.auditLog.slice(-limit).reverse();
  }

  resetRuntimeState(preserveAudit = false): void {
    this.grants = [];
    this.seenGiftEvents.clear();
    this.giftCooldowns.clear();
    this.commandCooldowns.clear();
    this.voteSkipUsers.clear();
    if (!preserveAudit) this.auditLog = [];
  }
}

export const songPermissions = new SongPermissionEngine();
