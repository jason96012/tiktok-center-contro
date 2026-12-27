import React, { useState } from 'react';
import { apiGet, apiPost, isDesktop } from '../lib/api.js';
import { useStore } from '../lib/store.js';
import { Button, Card, cx, PageHeader, Stat, Steps, Tag } from '../components/ui.js';
import type { DiagnosticsReport } from '@shared/types.js';

export default function DiagnosticsPage(): JSX.Element {
  const { toast, watchdog, status } = useStore();
  const [report, setReport] = useState<DiagnosticsReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [repairActions, setRepairActions] = useState<string[]>([]);

  const run = async (): Promise<void> => {
    setBusy(true);
    try {
      const data = await apiGet<{ ok: boolean; report: DiagnosticsReport }>('/api/diagnostics');
      setReport(data.report);
      toast({
        kind: data.report.summary.fail > 0 ? 'error' : data.report.summary.warn > 0 ? 'warn' : 'ok',
        title: `檢查完成：${data.report.summary.pass} 項正常、${data.report.summary.warn} 項提醒、${data.report.summary.fail} 項需處理`
      });
    } finally {
      setBusy(false);
    }
  };

  const repair = async (): Promise<void> => {
    setBusy(true);
    try {
      const data = await apiPost<{ actions: string[]; report: DiagnosticsReport }>('/api/diagnostics/repair');
      setRepairActions(data.actions);
      setReport(data.report);
      toast({ kind: 'ok', title: '一鍵修復完成', detail: data.actions.join('、') });
    } finally {
      setBusy(false);
    }
  };

  const exportReport = async (): Promise<void> => {
    const data = await apiPost<{ text: string }>('/api/diagnostics/report');
    if (isDesktop()) {
      await window.tla?.saveTextFile({ defaultName: 'diagnostics.txt', content: data.text });
      toast({ kind: 'ok', title: '診斷報告已儲存（敏感資料已自動遮蔽）' });
    } else {
      await navigator.clipboard.writeText(data.text).catch(() => undefined);
      toast({ kind: 'ok', title: '報告已複製到剪貼簿（敏感資料已遮蔽）' });
    }
  };

  return (
    <div>
      <PageHeader
        title="診斷與修復中心"
        description="一鍵檢查所有環節，用白話文告訴你哪裡有問題、該怎麼做。不需要看任何技術日誌。"
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" onClick={() => void run()} disabled={busy}>
              {busy ? '檢查中…' : '開始一鍵檢查'}
            </Button>
            <Button onClick={() => void repair()} disabled={busy}>
              一鍵修復
            </Button>
            <Button onClick={() => void exportReport()}>匯出診斷報告</Button>
          </div>
        }
      />

      <div className="mb-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="上次檢查" value={report ? new Date(report.generatedAt).toLocaleTimeString('zh-TW', { hour12: false }) : '尚未檢查'} />
        <Stat label="通過" value={report?.summary.pass ?? 0} tone="ok" />
        <Stat label="提醒" value={report?.summary.warn ?? 0} tone="warn" />
        <Stat label="需處理" value={report?.summary.fail ?? 0} tone="error" />
      </div>

      <Card title="檢查結果" description="每一項都附上「你可以這樣做」的具體步驟">
        {!report ? (
          <div className="space-y-2">
            <p className="text-[13px] text-slate-400">按上方「開始一鍵檢查」，系統會檢查：資料夾權限、設定檔、本機服務、網路、YouTube、語音、OBS、素材、佇列、記憶體、自動修復監控。</p>
            <div className="flex flex-wrap gap-1.5">
              <Tag tone="muted">TikTok 狀態：{status?.tiktok.detail}</Tag>
              <Tag tone="muted">自動修復已執行 {watchdog?.ticks ?? 0} 次</Tag>
              <Tag tone="muted">記憶體 {watchdog?.memoryMb ?? 0} MB</Tag>
            </div>
          </div>
        ) : (
          <ul className="divide-line">
            {report.checks.map((check) => (
              <li key={check.id} className="flex flex-wrap items-start gap-3 py-3">
                <span
                  className={cx(
                    'mt-0.5 flex h-6 w-14 shrink-0 items-center justify-center rounded-md text-[11px] font-semibold',
                    check.status === 'pass' && 'bg-mint/15 text-mint',
                    check.status === 'warn' && 'bg-amber/15 text-amber',
                    check.status === 'fail' && 'bg-coral/15 text-coral',
                    check.status === 'skipped' && 'bg-white/10 text-slate-400'
                  )}
                >
                  {check.status === 'pass' ? '正常' : check.status === 'warn' ? '提醒' : check.status === 'fail' ? '需處理' : '略過'}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-[13.5px] font-medium text-slate-100">{check.title}</p>
                  <p className="mt-0.5 text-[12.5px] leading-relaxed text-slate-400">{check.detail}</p>
                  {check.fix && (
                    <p className="mt-1 rounded-lg bg-white/[0.04] px-2.5 py-1.5 text-[12px] leading-relaxed text-brand-200">建議：{check.fix}</p>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {repairActions.length > 0 && (
        <Card title="剛剛自動做了這些事" className="mt-6">
          <Steps steps={repairActions} />
        </Card>
      )}

      <Card title="自動修復監控（Watchdog）" className="mt-6" description="系統每 15 秒自動檢查一次，不需要你操作">
        <div className="grid gap-3 sm:grid-cols-3">
          <Stat label="已執行檢查" value={watchdog?.ticks ?? 0} hint="次" />
          <Stat label="卡住動畫" value={watchdog?.stuckAnimations ?? 0} tone={(watchdog?.stuckAnimations ?? 0) > 0 ? 'warn' : 'ok'} />
          <Stat label="逾時語音" value={watchdog?.staleVoices ?? 0} tone={(watchdog?.staleVoices ?? 0) > 0 ? 'warn' : 'ok'} />
        </div>
        {watchdog?.actions?.length ? (
          <ul className="mt-3 space-y-1 text-[12px] text-slate-400">
            {watchdog.actions.slice(-8).reverse().map((action, index) => (
              <li key={index}>· {action}</li>
            ))}
          </ul>
        ) : (
          <p className="mt-3 text-[12px] text-slate-500">目前沒有需要自動修復的狀況。</p>
        )}
      </Card>

      <Card title="常見問題快速修復" className="mt-6">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="panel-tight p-3.5">
            <p className="text-[13px] font-medium text-slate-200">觀眾聽不到語音</p>
            <Steps steps={['確認 OBS 有「桌面音效」擷取來源', '到「音訊控制中心」執行測試精靈', '確認沒有同時開兩個直播軟體']} />
          </div>
          <div className="panel-tight p-3.5">
            <p className="text-[13px] font-medium text-slate-200">點歌沒有反應</p>
            <Steps steps={['確認 TikTok 已連線（首頁狀態列）', '沒有金鑰時，請觀眾貼 YouTube 網址', '檢查「每人可點播數量」是否已達上限']} />
          </div>
          <div className="panel-tight p-3.5">
            <p className="text-[13px] font-medium text-slate-200">動畫沒有出現</p>
            <Steps steps={['確認圖層網址已加入 OBS 或 LIVE Studio', '按「重新整理 OBS 圖層」', '檢查該規則是否已啟用、冷卻時間是否太長']} />
          </div>
          <div className="panel-tight p-3.5">
            <p className="text-[13px] font-medium text-slate-200">程式卡住或很慢</p>
            <Steps steps={['按上方「一鍵修復」', '關閉不使用的模組（例如沒用 OBS 就關閉 OBS 整合）', '長時間開播建議每隔數小時重啟一次']} />
          </div>
        </div>
      </Card>
    </div>
  );
}
