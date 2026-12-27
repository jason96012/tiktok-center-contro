import React, { useState } from 'react';
import { useStore } from '../lib/store.js';
import { apiGet, apiPost } from '../lib/api.js';
import { Button, Card, PageHeader, Tag } from '../components/ui.js';

/**
 * 測試中心
 *
 * 設計原則（對應需求：不得因為按鈕可以點就判定通過）：
 *  - 每一項都顯示「證據」（位元組數、狀態碼、事件名稱…）
 *  - 狀態嚴格區分 REAL_PASS / SIM_PASS / FAIL / NOT_TESTED / BLOCKED
 *  - 模擬模式產生的結果一律標示 SIM_PASS，不會偽裝成真實通過
 */

type CheckStatus = 'REAL_PASS' | 'SIM_PASS' | 'FAIL' | 'NOT_TESTED' | 'BLOCKED';

interface Check {
  id: string;
  category: string;
  name: string;
  status: CheckStatus;
  detail: string;
  evidence?: Record<string, unknown>;
  fix?: string;
  durationMs?: number;
}

interface Report {
  ranAt: number;
  version: string;
  platform: string;
  checks: Check[];
  summary: Record<CheckStatus, number>;
  totalMs: number;
}

const STATUS_STYLE: Record<CheckStatus, { label: string; tone: string; help: string }> = {
  REAL_PASS: { label: '真實通過', tone: 'ok', help: '真實服務已實際驗證，有具體證據' },
  SIM_PASS: { label: '模擬通過', tone: 'warn', help: '只用模擬或故障注入驗證，不代表真實服務已驗證' },
  FAIL: { label: '失敗', tone: 'danger', help: '實測失敗，請依下方說明處理' },
  NOT_TESTED: { label: '未驗證', tone: 'muted', help: '此環境無法驗證（例如需要開播中的帳號或喇叭）' },
  BLOCKED: { label: '受阻', tone: 'muted', help: '缺少必要條件（金鑰、Windows 環境等）' }
};

const SOAK_OPTIONS = [
  { hours: 1, label: '1 小時穩定度' },
  { hours: 8, label: '8 小時穩定度' },
  { hours: 24, label: '24 小時穩定度' }
];

interface SoakStatus {
  running: boolean;
  hours: number;
  startedAt: number;
  endsAt: number;
  elapsedMs: number;
  remainingMs: number;
  progress: number;
  injectedEvents: number;
  recoveries: number;
  errors: number;
  cpuPercent: number;
  memoryMb: number;
  memoryGrowthMb: number;
  queues: { tts: number; songs: number; animations: number };
  isolated: boolean;
  note: string;
}

interface SoakReport {
  hours: number;
  verdict: 'SIM_PASS' | 'INTERRUPTED' | 'FAIL' | 'PASS' | 'WARN';
  injectedEvents: number;
  recoveries: number;
  errors: number;
  memoryStartMb: number;
  memoryEndMb: number;
  memoryGrowthMb: number;
  cpuAvg: number;
  cpuPeak: number;
  completed: boolean;
  conclusions: string[];
}

const fmtDuration = (ms: number): string => {
  if (!Number.isFinite(ms) || ms <= 0) return '0 分';
  const h = Math.floor(ms / 3600_000);
  const m = Math.round((ms % 3600_000) / 60000);
  return h > 0 ? `${h} 小時 ${m} 分` : `${m} 分`;
};

export default function TestCenter(): JSX.Element {
  const { toast, status } = useStore();
  const [report, setReport] = useState<Report | null>(null);
  const [running, setRunning] = useState<string | null>(null);
  const [soakNote, setSoakNote] = useState('');
  const [soakStatus, setSoakStatus] = useState<SoakStatus | null>(null);
  const [soakReport, setSoakReport] = useState<SoakReport | null>(null);
  const [soakBusy, setSoakBusy] = useState(false);

  // 穩定度測試：真的背景工作（狀態由後端回報，不是前端假進度）
  React.useEffect(() => {
    let cancelled = false;
    const poll = async (): Promise<void> => {
      try {
        const data = await apiGet<{ status: SoakStatus }>('/api/soak/status');
        if (!cancelled) setSoakStatus(data.status);
      } catch {
        /* 連線中斷時略過，下一輪再試 */
      }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 3000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  const startSoak = async (hours: number): Promise<void> => {
    setSoakBusy(true);
    try {
      const data = await apiPost<{ ok: boolean; message: string; status: SoakStatus }>('/api/soak/start', { hours });
      setSoakStatus(data.status);
      setSoakNote(data.message);
      toast({ kind: data.ok ? 'ok' : 'warn', title: data.ok ? `已開始 ${hours} 小時穩定度測試` : '無法開始穩定度測試', detail: data.message });
    } catch (err) {
      toast({ kind: 'error', title: '無法開始穩定度測試', detail: String(err) });
    } finally {
      setSoakBusy(false);
    }
  };

  const stopSoak = async (): Promise<void> => {
    setSoakBusy(true);
    try {
      const data = await apiPost<{ report: SoakReport; markdown: string }>('/api/soak/stop', {});
      setSoakReport(data.report);
      setSoakNote(`已停止並產生報告：${data.report.verdict}`);
      const blob = new Blob([data.markdown], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `穩定度測試報告-${new Date().toISOString().slice(0, 10)}.md`;
      link.click();
      URL.revokeObjectURL(url);
      toast({ kind: data.report.verdict === 'SIM_PASS' ? 'ok' : 'warn', title: `穩定度測試結果：${data.report.verdict}`, detail: '報告已下載' });
    } catch (err) {
      toast({ kind: 'error', title: '停止失敗', detail: String(err) });
    } finally {
      setSoakBusy(false);
    }
  };

  const runAll = async (): Promise<void> => {
    setRunning('all');
    try {
      const data = await apiGet<{ report: Report }>('/api/selftest');
      setReport(data.report);
      toast({
        kind: data.report.summary.FAIL > 0 ? 'error' : 'ok',
        title: `測試完成：${data.report.summary.REAL_PASS} 項真實通過`,
        detail: data.report.summary.FAIL > 0 ? `有 ${data.report.summary.FAIL} 項失敗，請看下方說明` : '其餘項目請看「未驗證／受阻」的原因'
      });
    } catch (err) {
      toast({ kind: 'error', title: '無法執行測試', detail: String(err) });
    } finally {
      setRunning(null);
    }
  };

  const runOne = async (id: string): Promise<void> => {
    setRunning(id);
    try {
      const data = await apiPost<{ check: Check }>('/api/selftest/run', { id });
      setReport((prev) =>
        prev
          ? { ...prev, checks: prev.checks.map((c) => (c.id === id ? data.check : c)) }
          : { ranAt: Date.now(), version: '', platform: '', checks: [data.check], summary: { REAL_PASS: 0, SIM_PASS: 0, FAIL: 0, NOT_TESTED: 0, BLOCKED: 0 }, totalMs: 0 }
      );
      toast({
        kind: data.check.status === 'FAIL' ? 'error' : 'ok',
        title: `${data.check.name}：${STATUS_STYLE[data.check.status].label}`,
        detail: data.check.detail
      });
    } catch (err) {
      toast({ kind: 'error', title: '測試未完成', detail: String(err) });
    } finally {
      setRunning(null);
    }
  };

  const exportReport = async (): Promise<void> => {
    try {
      const data = await apiPost<{ text: string }>('/api/selftest/report', {});
      const blob = new Blob([data.text], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `測試報告-${new Date().toISOString().slice(0, 10)}.md`;
      link.click();
      URL.revokeObjectURL(url);
      toast({ kind: 'ok', title: '已匯出測試報告' });
    } catch (err) {
      toast({ kind: 'error', title: '匯出失敗', detail: String(err) });
    }
  };

  const shadow = report?.checks ?? [];

  return (
    <div>
      <PageHeader
        title="測試中心"
        description="按一個按鈕檢查所有功能。每一項都會顯示「證據」，並且嚴格區分真實通過與模擬通過。"
        actions={
          <>
            <Button onClick={() => void runAll()} loading={running === 'all'}>
              一鍵測試全部
            </Button>
            <Button variant="ghost" onClick={() => void exportReport()}>
              匯出測試報告
            </Button>
          </>
        }
      />

      {report ? (
        <div className="mb-5 grid gap-3 sm:grid-cols-5">
          {(Object.keys(STATUS_STYLE) as CheckStatus[]).map((key) => (
            <Card key={key} className="p-4">
              <p className="text-[12px] text-slate-400">{STATUS_STYLE[key].label}</p>
              <p className="mt-1 text-2xl font-semibold text-slate-100">{report.summary[key]}</p>
              <p className="mt-1 text-[11px] leading-relaxed text-slate-500">{STATUS_STYLE[key].help}</p>
            </Card>
          ))}
        </div>
      ) : (
        <Card className="mb-5 p-4 text-[13px] leading-relaxed text-slate-300">
          按「一鍵測試全部」開始。測試會實際合成語音、向 YouTube 取得影片資訊、檢查圖層網址、驗證權杖分級，
          大約需要 10～20 秒。
        </Card>
      )}

      <Card title="穩定度測試（真的會跑，不是只有提示）" description="長時間開播是否會漏記憶體或卡住；測試期間自動注入模擬事件，與正式直播隔離">
        <div className="flex flex-wrap gap-2">
          {SOAK_OPTIONS.map((option) => (
            <Button
              key={option.hours}
              variant="ghost"
              loading={soakBusy}
              disabled={Boolean(soakStatus?.running)}
              onClick={() => void startSoak(option.hours)}
            >
              {option.label}
            </Button>
          ))}
          {soakStatus?.running && (
            <Button variant="danger" loading={soakBusy} onClick={() => void stopSoak()}>
              停止並輸出報告
            </Button>
          )}
        </div>

        {soakStatus?.running ? (
          <div className="mt-3 rounded-xl border border-white/[0.07] bg-white/[0.03] p-3 text-[12.5px] leading-relaxed text-slate-300">
            <div className="flex items-center justify-between">
              <span>進行中：{soakStatus.hours} 小時測試</span>
              <span className="text-slate-400">剩餘 {fmtDuration(soakStatus.remainingMs)}</span>
            </div>
            <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-white/10">
              <div className="h-full rounded-full bg-brand-400" style={{ width: `${Math.round(soakStatus.progress * 100)}%` }} />
            </div>
            <div className="mt-2 grid gap-1 sm:grid-cols-2">
              <span>已跑 {fmtDuration(soakStatus.elapsedMs)}（{Math.round(soakStatus.progress * 100)}%）</span>
              <span>已注入模擬事件 {soakStatus.injectedEvents} 次</span>
              <span>記憶體 {soakStatus.memoryMb} MB（成長 {soakStatus.memoryGrowthMb} MB）</span>
              <span>CPU {soakStatus.cpuPercent}%</span>
              <span>佇列：語音 {soakStatus.queues.tts}、點歌 {soakStatus.queues.songs}、動畫 {soakStatus.queues.animations}</span>
              <span>異常恢復演練 {soakStatus.recoveries} 次、異常 {soakStatus.errors} 次</span>
            </div>
            <p className="mt-2 text-[11.5px] text-slate-500">{soakStatus.note}</p>
          </div>
        ) : (
          <p className="mt-3 text-[12px] leading-relaxed text-slate-400">
            按上面的按鈕就會真的開始背景測試：自動注入模擬事件、持續記錄 CPU／記憶體／佇列，並每分鐘做一次異常恢復演練，
            結束或按停止時自動產生繁體中文報告。
            {soakStatus?.note ? `（目前環境：${soakStatus.note}）` : ''}
          </p>
        )}

        {soakReport && (
          <div className="mt-3 rounded-xl border border-white/[0.07] bg-white/[0.03] p-3 text-[12.5px] leading-relaxed text-slate-300">
            <p className="font-medium text-slate-100">上一次結果：{soakReport.verdict}（{soakReport.hours} 小時）</p>
            <ul className="mt-1 space-y-0.5 text-slate-400">
              {soakReport.conclusions.map((line) => (
                <li key={line}>· {line}</li>
              ))}
            </ul>
          </div>
        )}
        {soakNote && !soakStatus?.running && (
          <p className="mt-2 rounded-lg bg-white/[0.04] px-3 py-2 text-[12px] text-amber-200">{soakNote}</p>
        )}
      </Card>

      <div className="mt-4 space-y-3">
        {shadow.map((check) => {
          const style = STATUS_STYLE[check.status];
          return (
            <Card key={check.id} className="p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Tag tone={style.tone as 'ok' | 'warn' | 'danger' | 'muted'}>{style.label}</Tag>
                    <span className="text-[13.5px] font-medium text-slate-100">{check.name}</span>
                    <Tag tone="muted">{check.category}</Tag>
                    {check.durationMs !== undefined && (
                      <span className="text-[11px] text-slate-500">{check.durationMs} ms</span>
                    )}
                  </div>
                  <p className="mt-1.5 text-[12.5px] leading-relaxed text-slate-300">{check.detail}</p>
                  {check.evidence && (
                    <details className="mt-2">
                      <summary className="cursor-pointer text-[11.5px] text-brand-300">查看證據</summary>
                      <pre className="mt-1 overflow-x-auto rounded-lg bg-black/30 p-2 text-[11px] text-slate-400">
                        {JSON.stringify(check.evidence, null, 2)}
                      </pre>
                    </details>
                  )}
                  {check.fix && <p className="mt-1.5 text-[12px] text-amber-200/90">下一步：{check.fix}</p>}
                </div>
                <Button variant="ghost" size="sm" loading={running === check.id} onClick={() => void runOne(check.id)}>
                  重新測試
                </Button>
              </div>
            </Card>
          );
        })}
      </div>

      {!report && (
        <Card className="mt-4" title="測試項目包含">
          <ul className="grid gap-1.5 text-[12.5px] text-slate-300 sm:grid-cols-2">
            <li>· TikTok 連線（真實／模擬會分開標示）</li>
            <li>· 免金鑰語音實際合成與播放</li>
            <li>· 語音佇列、優先權</li>
            <li>· 貼網址點歌（YouTube 官方 oEmbed）</li>
            <li>· 關鍵字搜尋（需金鑰，未設定顯示受阻）</li>
            <li>· YouTube 實際播放</li>
            <li>· 動畫規則與音效素材</li>
            <li>· 圖層網址與圖層連線</li>
            <li>· 音訊混音鏈（測試音）</li>
            <li>· 權杖分級（圖層不能操作管理功能）</li>
            <li>· 金鑰加密儲存與明文外洩掃描</li>
            <li>· 設定檔原子寫入、磁碟滿檔保護、備份</li>
            <li>· 網路斷線處理（故障注入）</li>
            <li>· 日誌輪替</li>
          </ul>
        </Card>
      )}
    </div>
  );
}
