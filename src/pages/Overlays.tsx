import React, { useState } from 'react';
import { useStore } from '../lib/store.js';
import { apiGet, apiPost } from '../lib/api.js';
import { Button, Card, CopyButton, cx, Field, PageHeader, Select, Slider, Steps, Tag, Toggle } from '../components/ui.js';
import type { OverlayKind } from '@shared/types.js';

const KIND_LABELS: Record<OverlayKind, string> = {
  entry: '進場動畫',
  gift: '送禮特效',
  nowplaying: '目前播放歌曲',
  queue: '待播歌單',
  comments: '即時留言',
  notifications: '直播通知'
};

export default function OverlaysPage(): JSX.Element {
  const { overlays, settings, status, patchSettings, toast } = useStore();
  const [selected, setSelected] = useState<OverlayKind>('entry');
  const [obsPassword, setObsPassword] = useState('');
  const current = settings?.overlays[selected];

  if (!settings || !current) return <div />;

  const patchOverlay = (kind: OverlayKind, patch: unknown): void => {
    void patchSettings({ overlays: { [kind]: { ...settings.overlays[kind], ...(patch as object) } } });
  };

  return (
    <div>
      <PageHeader
        title="直播圖層管理"
        description="每個圖層都是獨立的透明網頁。OBS 可以自動加入；TikTok LIVE Studio 需要貼上網址（有圖文教學）。支援 1080×1920 直式與 1920×1080 橫式。"
        actions={
          <div className="flex gap-2">
            <Button size="sm" onClick={() => void patchSettings({ aspect: settings.aspect === 'portrait' ? 'landscape' : 'portrait' })}>
              切換為{settings.aspect === 'portrait' ? '橫式 1920×1080' : '直式 1080×1920'}
            </Button>
            <Button size="sm" onClick={() => void apiPost('/api/obs/refresh')}>
              重新整理 OBS 圖層
            </Button>
          </div>
        }
      />

      <div className="grid gap-6 lg:grid-cols-3">
        <Card title="圖層清單" className="lg:col-span-1" description="點選可調整大小與位置">
          <ul className="space-y-1.5">
            {overlays.map((link) => (
              <li key={link.kind}>
                <button
                  type="button"
                  onClick={() => setSelected(link.kind)}
                  className={cx(
                    'w-full rounded-xl border px-3 py-2.5 text-left transition',
                    selected === link.kind ? 'border-brand-400/40 bg-brand-500/10' : 'border-white/[0.07] hover:bg-white/[0.04]'
                  )}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[13px] font-medium text-slate-100">{link.label}</span>
                    <span className={cx('text-[11px]', link.enabled ? 'text-mint' : 'text-slate-500')}>{link.enabled ? '啟用' : '關閉'}</span>
                  </div>
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    {link.width}×{link.height}
                  </p>
                </button>
              </li>
            ))}
          </ul>
        </Card>

        <Card
          title={`${KIND_LABELS[selected]} 設定`}
          className="lg:col-span-2"
          actions={<CopyButton value={overlays.find((o) => o.kind === selected)?.url ?? ''} label="複製這個圖層網址" />}
        >
          <div className="space-y-4">
            <div className="rounded-xl border border-white/[0.07] bg-white/[0.03] p-3">
              <p className="label mb-1">圖層網址（貼到 OBS 瀏覽器來源或 LIVE Studio）</p>
              <code className="block break-all font-mono text-[11px] leading-relaxed text-slate-400">
                {overlays.find((o) => o.kind === selected)?.url}
              </code>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="寬度（像素）">
                <input
                  className="input"
                  type="number"
                  value={current.w}
                  aria-label="寬度"
                  onChange={(e) => patchOverlay(selected, { w: Number(e.target.value) })}
                />
              </Field>
              <Field label="高度（像素）">
                <input
                  className="input"
                  type="number"
                  value={current.h}
                  aria-label="高度"
                  onChange={(e) => patchOverlay(selected, { h: Number(e.target.value) })}
                />
              </Field>
              <Field label="水平位置 X">
                <input className="input" type="number" value={current.x} aria-label="X 位置" onChange={(e) => patchOverlay(selected, { x: Number(e.target.value) })} />
              </Field>
              <Field label="垂直位置 Y">
                <input className="input" type="number" value={current.y} aria-label="Y 位置" onChange={(e) => patchOverlay(selected, { y: Number(e.target.value) })} />
              </Field>
            </div>

            {(selected === 'nowplaying' || selected === 'queue') && <>
              <Toggle label="透明背景" checked={Boolean(current.transparentMusic)} onChange={(value) => patchOverlay(selected, { transparentMusic: value })} />
              <Field label="文字色彩"><input type="color" value={current.musicColor ?? '#ffffff'} onChange={(event) => patchOverlay(selected, { musicColor: event.target.value })} /></Field>
              <Select label="字型" value={current.musicFont ?? 'sans'} onChange={(value) => patchOverlay(selected, { musicFont: value })}
                options={[{ value: 'sans', label: '無襯線' }, { value: 'serif', label: '襯線' }, { value: 'mono', label: '等寬' }]} />
              <Slider label="待播顯示數量" min={0} max={15} value={current.queueCount ?? (selected === 'queue' ? 6 : 3)} onChange={(value) => patchOverlay(selected, { queueCount: value })} />
            </>}
            <Slider label="字體大小" value={current.fontScale} min={50} max={200} onChange={(v) => patchOverlay(selected, { fontScale: v })} suffix="%" />
            <Select
              label="圖層風格"
              value={current.theme}
              onChange={(v) => patchOverlay(selected, { theme: v })}
              options={[
                { value: 'dark', label: '深色（適合大多數直播）' },
                { value: 'light', label: '淺色' },
                { value: 'neon', label: '霓虹（高對比）' }
              ]}
            />
            <Toggle label="顯示觀眾頭像" checked={current.showAvatar} onChange={(v) => patchOverlay(selected, { showAvatar: v })} />
            <Toggle label="啟用這個圖層" checked={current.enabled} onChange={(v) => patchOverlay(selected, { enabled: v })} />
          </div>
        </Card>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card
          title="OBS Studio 自動設定"
          description="需要 OBS 28 以上，並在 OBS 開啟「工具 → WebSocket 伺服器設定 → 啟用」"
          actions={
            <span className={cx('chip', status?.obs.health === 'ok' ? 'border-mint/30 bg-mint/10 text-mint' : 'border-amber/30 bg-amber/10 text-amber')}>
              {status?.obs.state === 'connected' ? '已連線' : '未連線'}
            </span>
          }
        >
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="主機">
                <input className="input" value={settings.obs.host} aria-label="OBS 主機" onChange={(e) => void patchSettings({ obs: { host: e.target.value } })} />
              </Field>
              <Field label="連接埠">
                <input
                  className="input"
                  type="number"
                  value={settings.obs.port}
                  aria-label="OBS 連接埠"
                  onChange={(e) => void patchSettings({ obs: { port: Number(e.target.value) } })}
                />
              </Field>
            </div>
            <Field label="WebSocket 密碼（在 OBS 的設定視窗複製）">
              <input
                className="input"
                type="password"
                value={obsPassword}
                placeholder="貼上密碼後按測試連線"
                aria-label="OBS 密碼"
                onChange={(e) => setObsPassword(e.target.value)}
              />
            </Field>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="primary"
                onClick={async () => {
                  const result = await apiPost<{ ok: boolean; message: string }>('/api/obs/test', { password: obsPassword });
                  toast({ kind: result.ok ? 'ok' : 'error', title: result.message, steps: result.ok ? undefined : ['請先開啟 OBS', '在 OBS 勾選「啟用 WebSocket 伺服器」', '密碼要與 OBS 顯示的完全一致'] });
                }}
              >
                測試連線
              </Button>
              <Button
                onClick={async () => {
                  const result = await apiPost<{ ok: boolean; message: string }>('/api/obs/sync');
                  toast({ kind: result.ok ? 'ok' : 'warn', title: result.message });
                }}
              >
                自動加入所有圖層
              </Button>
            </div>
            <p className="text-[11.5px] leading-relaxed text-slate-500">
              自動設定只會建立名稱以「TLA - 」開頭的瀏覽器來源，不會修改你原本的場景與來源。
            </p>
          </div>
        </Card>

        <LiveStudioCheck />

        <Card title="TikTok LIVE Studio 手動設定" description="官方工具沒有提供自動設定介面，以下 4 步完成">
          <Steps
            steps={[
              '在 LIVE Studio 點「新增來源 → 瀏覽器」',
              '把上面「圖層網址」複製並貼上',
              '寬度填 1080、高度填 1920（直式直播）',
              '重複以上步驟加入其他圖層（建議只加需要的）'
            ]}
          />
          <div className="mt-3 rounded-xl border border-white/[0.07] bg-white/[0.03] p-3 text-[12px] leading-relaxed text-slate-400">
            提醒：LIVE Studio 更新後位置可能略有不同，若找不到「瀏覽器」來源，請先更新 LIVE Studio 到最新版本。
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            {overlays.slice(0, 4).map((link) => (
              <CopyButton key={link.kind} value={link.url} label={`複製「${link.label}」`} />
            ))}
          </div>
        </Card>
      </div>
    </div>
  );
}

/**
 * LIVE Studio 一鍵檢查
 * 全部依真實訊號判定（本機服務、圖層連線、音訊主機、權杖固定），
 * 需要人眼看的部分明確標成「需人工確認」，不會假裝通過。
 */
function LiveStudioCheck(): JSX.Element {
  const { toast } = useStore();
  const [busy, setBusy] = React.useState(false);
  const [result, setResult] = React.useState<{
    verdict: 'ready' | 'action_needed';
    items: Array<{ id: string; title: string; state: 'pass' | 'action' | 'manual'; detail: string; howTo?: string }>;
  } | null>(null);

  const run = async (): Promise<void> => {
    setBusy(true);
    try {
      const data = await apiGet<{
        verdict: 'ready' | 'action_needed';
        items: Array<{ id: string; title: string; state: 'pass' | 'action' | 'manual'; detail: string; howTo?: string }>;
      }>('/api/livestudio/check');
      setResult({ verdict: data.verdict, items: data.items });
      const actions = data.items.filter((item) => item.state === 'action').length;
      toast({
        kind: actions === 0 ? 'ok' : 'warn',
        title: actions === 0 ? 'LIVE Studio 檢查完成：可以開播' : `有 ${actions} 項要處理`,
        detail: actions === 0 ? '仍需人工看一眼畫面與聲音（清單中有標示）' : '請看下面每一項的「怎麼做」'
      });
    } catch (err) {
      toast({ kind: 'error', title: '檢查失敗', detail: String(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title="LIVE Studio 一鍵檢查" description="不用懂技術：按一下就知道哪裡還沒準備好">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary" loading={busy} onClick={() => void run()}>
          檢查我的 LIVE Studio 設定
        </Button>
        {result && (
          <Tag tone={result.verdict === 'ready' ? 'ok' : 'warn'}>
            {result.verdict === 'ready' ? '可以開播' : '還有項目要處理'}
          </Tag>
        )}
      </div>
      {result && (
        <ul className="mt-3 space-y-2">
          {result.items.map((item) => (
            <li key={item.id} className="rounded-xl border border-white/[0.07] bg-white/[0.03] px-3 py-2">
              <div className="flex flex-wrap items-center gap-2">
                <Tag tone={item.state === 'pass' ? 'ok' : item.state === 'action' ? 'warn' : 'muted'}>
                  {item.state === 'pass' ? '通過' : item.state === 'action' ? '要處理' : '需人工確認'}
                </Tag>
                <span className="text-[13px] font-medium text-slate-100">{item.title}</span>
              </div>
              <p className="mt-1 text-[12px] text-slate-400">{item.detail}</p>
              {item.howTo && <p className="mt-1 text-[12px] text-amber-200/90">怎麼做：{item.howTo}</p>}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
