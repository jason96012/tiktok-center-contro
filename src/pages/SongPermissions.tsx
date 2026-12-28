import React, { useEffect, useState } from 'react';
import {
  DEFAULT_SONG_PERMISSION_SETTINGS,
  ROLE_LABELS,
  SONG_ACTION_LABELS,
  type SongAction,
  type SongPermissionSettings,
  type ViewerRole
} from '../../shared/song-permissions.js';
import { apiGet, apiPost } from '../lib/api.js';
import { Button, Card, Toggle, cx } from '../components/ui.js';

const ALL_ROLES: ViewerRole[] = ['ALL', 'FOLLOWER', 'FAN_CLUB', 'SUBSCRIBER', 'VIP', 'MODERATOR', 'HOST'];
const ALL_ACTIONS = Object.keys(SONG_ACTION_LABELS) as SongAction[];

type TabKey = 'basic' | 'matrix' | 'commands' | 'gifts' | 'queue' | 'lists' | 'audit' | 'sim';

interface SimLog {
  at: string;
  actor: string;
  action: string;
  allowed: boolean;
  reason: string;
}

const TABS: Array<{ key: TabKey; label: string }> = [
  { key: 'basic', label: '1. 基本設定' },
  { key: 'matrix', label: '2. 身分權限矩陣' },
  { key: 'commands', label: '3. 留言指令' },
  { key: 'gifts', label: '4. 送禮解鎖' },
  { key: 'queue', label: '5. 佇列與過濾' },
  { key: 'lists', label: '6. 白／黑名單' },
  { key: 'audit', label: '7. 紀錄與拒絕原因' },
  { key: 'sim', label: '8. 模擬測試' }
];

export default function SongPermissionsPage(): JSX.Element {
  const [cfg, setCfg] = useState<SongPermissionSettings>(() => structuredClone(DEFAULT_SONG_PERMISSION_SETTINGS));
  const [tab, setTab] = useState<TabKey>('basic');
  const [whiteInput, setWhiteInput] = useState('');
  const [blackInput, setBlackInput] = useState('');
  const [savedAt, setSavedAt] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [simRole, setSimRole] = useState<ViewerRole>('UNKNOWN');
  const [simAction, setSimAction] = useState<SongAction>('request');
  const [simLogs, setSimLogs] = useState<SimLog[]>([]);

  useEffect(() => {
    void apiGet<{ ok: boolean; settings: SongPermissionSettings; auditLog?: Array<{ at: number; nickname: string; action: SongAction; allowed: boolean; reason: string }> }>('/api/song-permissions')
      .then((res) => {
        if (res.settings) setCfg(res.settings);
        if (Array.isArray(res.auditLog)) {
          setSimLogs(res.auditLog.map((a) => ({
            at: new Date(a.at).toLocaleTimeString('zh-TW'),
            actor: a.nickname,
            action: SONG_ACTION_LABELS[a.action] ?? a.action,
            allowed: a.allowed,
            reason: a.reason
          })));
        }
      })
      .catch((err) => setErrorMsg(`讀取後端權限設定失敗：${err instanceof Error ? err.message : String(err)}`));
  }, []);

  const save = (next: SongPermissionSettings) => {
    setErrorMsg('');
    setCfg(next);
    void apiPost<{ ok: boolean; settings: SongPermissionSettings }>('/api/song-permissions', next)
      .then((res) => {
        if (res.settings) setCfg(res.settings);
        setSavedAt(new Date().toLocaleTimeString('zh-TW'));
      })
      .catch((err) => setErrorMsg(`儲存失敗：${err instanceof Error ? err.message : String(err)}`));
  };

  const toggleRole = (action: SongAction, role: ViewerRole) => {
    const current = cfg.actionRoles[action] ?? [];
    const next = current.includes(role) ? current.filter((r) => r !== role) : [...current, role];
    save({ ...cfg, actionRoles: { ...cfg.actionRoles, [action]: next } });
  };

  const runSimulation = () => {
    setErrorMsg('');
    const identity = {
      uniqueId: `sim_${simRole.toLowerCase()}`,
      nickname: ROLE_LABELS[simRole],
      isHost: simRole === 'HOST',
      isModerator: simRole === 'MODERATOR' ? true : undefined,
      isVip: simRole === 'VIP' ? true : undefined,
      isSubscriber: simRole === 'SUBSCRIBER' ? true : undefined,
      isFanClub: simRole === 'FAN_CLUB' ? true : undefined,
      fanClubLevel: simRole === 'FAN_CLUB' ? cfg.minFanClubLevel : undefined,
      isFollower: simRole === 'FOLLOWER' ? true : undefined
    };
    void apiPost<{ ok: boolean; decision: { allowed: boolean; reason: string } }>('/api/song-permissions/simulate', { identity, action: simAction })
      .then((res) => {
        setSimLogs((prev) => [
          { at: new Date().toLocaleTimeString('zh-TW'), actor: ROLE_LABELS[simRole], action: SONG_ACTION_LABELS[simAction], allowed: res.decision.allowed, reason: res.decision.reason },
          ...prev.slice(0, 49)
        ]);
      })
      .catch((err) => setErrorMsg(`模擬測試失敗：${err instanceof Error ? err.message : String(err)}`));
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold">點歌權限與規則</h1>
          <p className="text-xs text-muted">支援身分矩陣、中英文指令、送禮解鎖（預設關閉）、防濫用佇列與投票跳歌。所有規則由後端權威執行。</p>
        </div>
        {savedAt && <span className="text-xs text-emerald-400">已同步至後端 song-permissions.json（{savedAt}）</span>}
        {errorMsg && <span className="text-xs text-red-400">{errorMsg}</span>}
      </div>

      <div className="flex flex-wrap gap-2">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            className={cx(
              'rounded-lg px-3 py-1.5 text-sm transition',
              tab === t.key ? 'bg-accent text-white font-semibold' : 'bg-card text-muted hover:text-ink border border-line'
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'basic' && (
        <Card className="space-y-4">
          <Toggle
            label="啟用點歌權限與規則引擎"
            description="關閉後非主播操作一律拒絕，主播本機操作保留最高管理權限。"
            checked={cfg.enabled}
            onChange={(v) => save({ ...cfg, enabled: v })}
          />
          <label className="block space-y-1 text-sm">
            <span className="text-muted">最低粉絲團等級門檻</span>
            <input
              type="number"
              min={1}
              max={50}
              value={cfg.minFanClubLevel}
              onChange={(e) => save({ ...cfg, minFanClubLevel: Math.max(1, Number(e.target.value) || 1) })}
              className="w-32 rounded border border-line bg-bg px-3 py-1.5"
            />
          </label>
          <div className="rounded-lg border border-line bg-bg/60 p-3 text-xs text-muted">
            合規提醒：所有送禮點歌功能預設關閉，不得強制要求觀眾付費。TikTok 未提供的身分將標記為 UNKNOWN，不會自動推定為粉絲、管理員或會員。
          </div>
        </Card>
      )}

      {tab === 'matrix' && (
        <Card className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-line text-muted">
                <th className="py-2 pr-3">操作</th>
                {ALL_ROLES.map((r) => (
                  <th key={r} className="px-2 py-2 text-center whitespace-nowrap">{ROLE_LABELS[r]}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {ALL_ACTIONS.map((action) => (
                <tr key={action} className="border-b border-line/50">
                  <td className="py-2 pr-3 font-medium whitespace-nowrap">{SONG_ACTION_LABELS[action]}</td>
                  {ALL_ROLES.map((role) => {
                    const checked = (cfg.actionRoles[action] ?? []).includes(role);
                    return (
                      <td key={role} className="px-2 py-2 text-center">
                        <input type="checkbox" checked={checked} onChange={() => toggleRole(action, role)} aria-label={`${SONG_ACTION_LABELS[action]}-${ROLE_LABELS[role]}`} />
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {tab === 'commands' && (
        <Card className="space-y-3">
          {cfg.commands.map((cmd, idx) => (
            <div key={cmd.action} className="flex flex-wrap items-center justify-between gap-3 border-b border-line/50 pb-2 text-sm">
              <div className="flex items-center gap-3">
                <Toggle
                  label={cmd.label}
                  description={cmd.aliases.join(' / ')}
                  checked={cmd.enabled}
                  onChange={(v) => {
                    const next = [...cfg.commands];
                    next[idx] = { ...cmd, enabled: v };
                    save({ ...cfg, commands: next });
                  }}
                />
              </div>
              <label className="flex items-center gap-2 text-xs text-muted">
                冷卻（秒）
                <input
                  type="number"
                  min={0}
                  max={300}
                  value={cmd.cooldownSec}
                  onChange={(e) => {
                    const next = [...cfg.commands];
                    next[idx] = { ...cmd, cooldownSec: Math.max(0, Number(e.target.value) || 0) };
                    save({ ...cfg, commands: next });
                  }}
                  className="w-20 rounded border border-line bg-bg px-2 py-1 text-ink"
                />
              </label>
            </div>
          ))}
        </Card>
      )}

      {tab === 'gifts' && (
        <Card className="space-y-4">
          <Toggle
            label="啟用送禮解鎖點歌規則"
            description="預設關閉，由主播自行啟用。同一禮物事件不會重複發放權限。"
            checked={cfg.giftUnlockEnabled}
            onChange={(v) => save({ ...cfg, giftUnlockEnabled: v })}
          />
          <div className="text-xs text-muted">目前規則數：{cfg.giftUnlockRules.length} 條。可依禮物名稱/ID、單次與累積鑽石門檻、連擊結束條件設定解鎖一次點歌、跳歌、優先排隊或立即插播。</div>
        </Card>
      )}

      {tab === 'queue' && (
        <Card className="grid gap-4 sm:grid-cols-2 text-sm">
          <label className="space-y-1">
            <span className="text-muted">佇列排序模式</span>
            <select
              value={cfg.queuePolicy.mode}
              onChange={(e) => save({ ...cfg, queuePolicy: { ...cfg.queuePolicy, mode: e.target.value as SongPermissionSettings['queuePolicy']['mode'] } })}
              className="w-full rounded border border-line bg-bg px-3 py-1.5"
            >
              <option value="fifo">FIFO 先進先出</option>
              <option value="vip_first">VIP 優先（同級 FIFO）</option>
              <option value="gift_first">送禮優先（同級 FIFO）</option>
              <option value="fair_round_robin">公平輪播</option>
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-muted">每人點歌上限</span>
            <input
              type="number"
              min={1}
              max={20}
              value={cfg.queuePolicy.maxPerUser}
              onChange={(e) => save({ ...cfg, queuePolicy: { ...cfg.queuePolicy, maxPerUser: Math.max(1, Number(e.target.value) || 1) } })}
              className="w-full rounded border border-line bg-bg px-3 py-1.5"
            />
          </label>
          <label className="space-y-1">
            <span className="text-muted">投票跳歌門檻（每人限投一次）</span>
            <input
              type="number"
              min={1}
              max={50}
              value={cfg.queuePolicy.voteSkipThreshold}
              onChange={(e) => save({ ...cfg, queuePolicy: { ...cfg.queuePolicy, voteSkipThreshold: Math.max(1, Number(e.target.value) || 1) } })}
              className="w-full rounded border border-line bg-bg px-3 py-1.5"
            />
          </label>
          <label className="space-y-1">
            <span className="text-muted">最長歌曲秒數</span>
            <input
              type="number"
              min={30}
              max={1800}
              value={cfg.queuePolicy.maxDurationSec}
              onChange={(e) => save({ ...cfg, queuePolicy: { ...cfg.queuePolicy, maxDurationSec: Math.max(30, Number(e.target.value) || 420) } })}
              className="w-full rounded border border-line bg-bg px-3 py-1.5"
            />
          </label>
          <div className="sm:col-span-2">
            <Toggle label="VIP 豁免個人限制" checked={cfg.queuePolicy.vipExemptLimits} onChange={(v) => save({ ...cfg, queuePolicy: { ...cfg.queuePolicy, vipExemptLimits: v } })} />
          </div>
          <div className="sm:col-span-2">
            <Toggle label="點歌人工審核模式" checked={cfg.queuePolicy.requireApproval} onChange={(v) => save({ ...cfg, queuePolicy: { ...cfg.queuePolicy, requireApproval: v } })} />
          </div>
          <div className="sm:col-span-2">
            <Toggle label="無人點歌時播放備用歌單" checked={cfg.queuePolicy.fallbackPlaylistEnabled} onChange={(v) => save({ ...cfg, queuePolicy: { ...cfg.queuePolicy, fallbackPlaylistEnabled: v } })} />
          </div>
        </Card>
      )}

      {tab === 'lists' && (
        <div className="grid gap-4 sm:grid-cols-2">
          <Card className="space-y-3">
            <div className="font-medium">指定帳號白名單</div>
            <div className="flex gap-2">
              <input value={whiteInput} onChange={(e) => setWhiteInput(e.target.value)} placeholder="TikTok 帳號 ID" className="flex-1 rounded border border-line bg-bg px-3 py-1.5 text-sm" />
              <Button onClick={() => { if (!whiteInput.trim()) return; save({ ...cfg, whitelist: Array.from(new Set([...cfg.whitelist, whiteInput.trim().toLowerCase()])) }); setWhiteInput(''); }}>新增</Button>
            </div>
            <div className="space-y-1 text-xs">
              {cfg.whitelist.length === 0 ? <div className="text-muted">尚無白名單帳號</div> : cfg.whitelist.map((id) => (
                <div key={id} className="flex items-center justify-between rounded bg-bg px-2 py-1">
                  <span>@{id}</span>
                  <button type="button" className="text-red-400" onClick={() => save({ ...cfg, whitelist: cfg.whitelist.filter((x) => x !== id) })}>移除</button>
                </div>
              ))}
            </div>
          </Card>
          <Card className="space-y-3">
            <div className="font-medium">指定帳號黑名單（優先於一般授權）</div>
            <div className="flex gap-2">
              <input value={blackInput} onChange={(e) => setBlackInput(e.target.value)} placeholder="TikTok 帳號 ID" className="flex-1 rounded border border-line bg-bg px-3 py-1.5 text-sm" />
              <Button onClick={() => { if (!blackInput.trim()) return; save({ ...cfg, blacklist: Array.from(new Set([...cfg.blacklist, blackInput.trim().toLowerCase()])) }); setBlackInput(''); }}>新增</Button>
            </div>
            <div className="space-y-1 text-xs">
              {cfg.blacklist.length === 0 ? <div className="text-muted">尚無黑名單帳號</div> : cfg.blacklist.map((id) => (
                <div key={id} className="flex items-center justify-between rounded bg-bg px-2 py-1">
                  <span>@{id}</span>
                  <button type="button" className="text-red-400" onClick={() => save({ ...cfg, blacklist: cfg.blacklist.filter((x) => x !== id) })}>移除</button>
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}

      {tab === 'audit' && (
        <Card className="space-y-2 text-xs">
          {simLogs.length === 0 ? (
            <div className="text-muted">尚無權限判斷紀錄。可至「8. 模擬測試」產生測試紀錄。</div>
          ) : (
            simLogs.map((log, i) => (
              <div key={i} className="flex flex-wrap items-center justify-between gap-2 border-b border-line/50 py-1.5">
                <span>[{log.at}] {log.actor} → {log.action}</span>
                <span className={log.allowed ? 'text-emerald-400' : 'text-red-400'}>{log.allowed ? '允許' : '拒絕'}：{log.reason}</span>
              </div>
            ))
          )}
        </Card>
      )}

      {tab === 'sim' && (
        <Card className="space-y-3 text-sm">
          <div className="flex flex-wrap items-end gap-3">
            <label className="space-y-1">
              <span className="block text-xs text-muted">模擬身分</span>
              <select value={simRole} onChange={(e) => setSimRole(e.target.value as ViewerRole)} className="rounded border border-line bg-bg px-3 py-1.5">
                {(['UNKNOWN', 'FOLLOWER', 'FAN_CLUB', 'SUBSCRIBER', 'VIP', 'MODERATOR', 'HOST', 'BLACKLIST'] as ViewerRole[]).map((r) => (
                  <option key={r} value={r}>{ROLE_LABELS[r]}</option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="block text-xs text-muted">模擬操作</span>
              <select value={simAction} onChange={(e) => setSimAction(e.target.value as SongAction)} className="rounded border border-line bg-bg px-3 py-1.5">
                {ALL_ACTIONS.map((a) => (
                  <option key={a} value={a}>{SONG_ACTION_LABELS[a]}</option>
                ))}
              </select>
            </label>
            <Button onClick={runSimulation}>執行權限測試</Button>
          </div>
          {simLogs[0] && (
            <div className={cx('rounded border p-2 text-xs', simLogs[0].allowed ? 'border-emerald-500/40 text-emerald-300' : 'border-red-500/40 text-red-300')}>
              最新結果：{simLogs[0].allowed ? '允許' : '拒絕'} — {simLogs[0].reason}
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
