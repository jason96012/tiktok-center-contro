import React, { useEffect, useState } from 'react';
import { apiGet, apiPost } from '../lib/api.js';
import { Button, Card, Toggle } from '../components/ui.js';

interface UpdateState {
  currentVersion: string;
  latestVersion: string | null;
  channel: 'stable' | 'beta';
  autoCheck: boolean;
  autoDownload: boolean;
  phase: string;
  percent: number;
  releaseNotes: string;
  lastCheckedAt: number | null;
  errorMessage?: string;
  restartBlockedReason?: string;
  codeSigningConfigured: boolean;
}

const PHASE_LABEL: Record<string, string> = {
  idle: '待機中',
  checking: '檢查更新中…',
  available: '發現新版本',
  downloading: '背景下載中…',
  downloaded: '已下載，待重新啟動',
  up_to_date: '已是最新版本',
  error: '檢查更新失敗'
};

export default function UpdatesPage(): JSX.Element {
  const [state, setState] = useState<UpdateState | null>(null);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const load = () => {
    void apiGet<{ ok: boolean; state: UpdateState }>('/api/updater')
      .then((res) => setState(res.state))
      .catch((err) => setMsg(`無法讀取更新狀態：${err instanceof Error ? err.message : String(err)}`));
  };

  useEffect(() => {
    load();
    const timer = window.setInterval(load, 1500);
    return () => window.clearInterval(timer);
  }, []);

  const check = () => {
    setBusy(true);
    setMsg('');
    void apiPost<{ ok: boolean; state: UpdateState }>('/api/updater/check')
      .then((res) => setState(res.state))
      .catch((err) => setMsg(`檢查更新失敗：${err instanceof Error ? err.message : String(err)}`))
      .finally(() => setBusy(false));
  };

  const configure = (patch: Partial<Pick<UpdateState, 'channel' | 'autoCheck' | 'autoDownload'>>) => {
    void apiPost<{ ok: boolean; state: UpdateState }>('/api/updater/configure', patch)
      .then((res) => setState(res.state))
      .catch((err) => setMsg(`儲存更新設定失敗：${err instanceof Error ? err.message : String(err)}`));
  };

  const restartCheck = () => {
    void apiPost<{ ok: boolean; allowed: boolean; reason?: string; state: UpdateState }>('/api/updater/restart-check')
      .then((res) => {
        setState(res.state);
        setMsg(res.allowed ? '目前未在直播或播放中，可安全重新啟動安裝。' : (res.reason ?? '目前禁止重新啟動'));
      })
      .catch((err) => setMsg(`檢查失敗：${err instanceof Error ? err.message : String(err)}`));
  };

  const applyUpdate = async (action: 'download' | 'install'): Promise<void> => {
    setBusy(true);
    setMsg('');
    try {
      const result = await apiPost<{ state: UpdateState; reason?: string }>(`/api/updater/${action}`, {});
      setState(result.state);
      if (result.reason) setMsg(result.reason);
    } catch (error) {
      setMsg(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold">軟體更新</h1>
        <p className="text-xs text-muted">更新來源：GitHub Releases（jason96012/tiktok-center-contro），支援 stable／beta 獨立通道與直播安全鎖。</p>
      </div>

      {state && (
        <Card className="space-y-4 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div>目前版本：<strong>v{state.currentVersion}</strong></div>
              <div>最新版本：<strong>{state.latestVersion ? `v${state.latestVersion}` : '尚未檢查'}</strong></div>
              <div className="text-xs text-muted">狀態：{PHASE_LABEL[state.phase] ?? state.phase}{state.phase === 'downloading' ? ` ${Math.floor(state.percent)}%` : ''}</div>
            </div>
            <div className="flex gap-2">
              <Button disabled={busy} onClick={check}>{busy ? '檢查中…' : '立即檢查更新'}</Button>
              {state.codeSigningConfigured && state.phase === 'available' &&
                <Button disabled={busy} onClick={() => void applyUpdate('download')}>下載更新</Button>}
              {state.phase === 'downloaded' &&
                <Button disabled={busy} onClick={() => void applyUpdate('install')}>重新啟動並安裝</Button>}
              <Button variant="ghost" onClick={restartCheck}>檢查是否可重啟安裝</Button>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1">
              <span className="text-xs text-muted">更新通道</span>
              <select
                value={state.channel}
                onChange={(e) => configure({ channel: e.target.value as 'stable' | 'beta' })}
                className="w-full rounded border border-line bg-bg px-3 py-1.5"
              >
                <option value="stable">正式版（stable）</option>
                <option value="beta">測試版（beta）</option>
              </select>
            </label>
          </div>

          <Toggle label="每 30 分鐘自動檢查更新" checked={state.autoCheck} onChange={(v) => configure({ autoCheck: v })} />
          <Toggle label="發現新版本時背景下載" checked={state.autoDownload} onChange={(v) => configure({ autoDownload: v })} />

          {!state.codeSigningConfigured && (
            <div className="rounded border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200">
              尚未設定正式 Windows EV/OV 程式碼簽章憑證。目前僅建立 Draft Release，未經簽章與確認不得宣稱為正式安全發布版。
            </div>
          )}

          {state.errorMessage && <div className="text-xs text-red-400">錯誤：{state.errorMessage}</div>}
          {msg && <div className="text-xs text-emerald-300">{msg}</div>}
          {state.releaseNotes && (
            <div className="rounded border border-line bg-bg p-3 text-xs whitespace-pre-wrap">{state.releaseNotes}</div>
          )}
        </Card>
      )}
    </div>
  );
}
