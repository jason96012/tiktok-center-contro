import React, { useState } from 'react';
import { useStore } from '../lib/store.js';
import { apiPost } from '../lib/api.js';
import { Button, Card, cx, EmptyState, formatTime, eventLabel, ProgressBar, Stat, StatusChip, Steps } from '../components/ui.js';

export default function HomePage(): JSX.Element {
  const { status, nowPlaying, queue, events, settings, startAssistant, stopAssistant, navigate, toast } = useStore();
  const [busy, setBusy] = useState(false);
  const running = status?.app.state === 'connected';
  const isSimulator = settings?.tiktok.adapter === 'simulator';

  const [startNotes, setStartNotes] = React.useState<Array<{ level: 'ok' | 'warn' | 'blocked'; text: string }>>([]);

  const handleToggle = async (): Promise<void> => {
    setBusy(true);
    try {
      if (running) await stopAssistant();
      else await startAssistant();
    } finally {
      setBusy(false);
    }
  };

  /** 一鍵啟動全部「已設定」的功能，並如實回報哪些功能還不能用的原因 */
  const startAll = async (): Promise<void> => {
    setBusy(true);
    try {
      const data = await apiPost<{
        ok: boolean;
        notes: Array<{ level: 'ok' | 'warn' | 'blocked'; text: string }>;
      }>('/api/start-all', {});
      const blocked = data.notes.filter((note) => note.level !== 'ok');
      toast({
        kind: blocked.length === 0 ? 'ok' : 'warn',
        title: blocked.length === 0 ? '全部已設定功能都已啟動' : `已啟動，有 ${blocked.length} 項需要處理`,
        detail: data.notes.map((note) => `${note.level === 'ok' ? '✓' : note.level === 'warn' ? '！' : '×'} ${note.text}`).join('\n')
      });
      setStartNotes(data.notes);
    } catch (err) {
      toast({ kind: 'error', title: '一鍵啟動失敗', detail: String(err) });
    } finally {
      setBusy(false);
    }
  };

  const simulate = async (type: string): Promise<void> => {
    try {
      const result = await apiPost<{ ok: boolean }>('/api/simulate', { type, comment: type === 'comment' ? '#晴天' : undefined });
      toast({ kind: result.ok ? 'ok' : 'warn', title: result.ok ? '已送出模擬事件' : '模擬事件已達速率限制' });
    } catch {
      toast({ kind: 'warn', title: '請停止正式直播助手，再切換至模擬模式' });
    }
  };

  return (
    <div className="space-y-6">
      {/* 主控制區 */}
      <section className="panel relative overflow-hidden p-7">
        <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-brand-400/50 to-transparent" />
        <div className="flex flex-wrap items-center justify-between gap-6">
          <div className="min-w-[280px] flex-1">
            <div className="flex items-center gap-2">
              <StatusChip health={status?.app.health ?? 'off'} label={running ? '直播助手執行中' : '直播助手已停止'} />
              {isSimulator && <span className="chip border-amber/30 bg-amber/10 text-amber">模擬直播模式</span>}
            </div>
            <h2 className="mt-3 text-[26px] font-bold leading-tight tracking-tight text-slate-50">
              {running ? '直播中，助手正在幫你處理一切' : '準備好了嗎？按下開始就開播'}
            </h2>
            <p className="mt-2 max-w-xl text-[13.5px] leading-relaxed text-slate-400">
              {running
                ? `已連線 ${settings?.tiktok.username ? '@' + settings.tiktok.username : '直播間'}，語音、點歌與特效會自動運作。`
                : '一個按鈕完成：連線 TikTok、開啟點歌、語音朗讀與動畫特效。不需要設定任何技術細節。'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleToggle()}
            disabled={busy}
            className={cx(
              'flex h-[132px] w-[240px] flex-col items-center justify-center gap-1 rounded-2xl text-lg font-bold transition active:scale-[0.985] disabled:opacity-60',
              running
                ? 'border border-coral/40 bg-coral/15 text-coral hover:bg-coral/25'
                : 'bg-gradient-to-br from-brand-400 to-brand-600 text-white shadow-glow hover:from-brand-300 hover:to-brand-500'
            )}
          >
            <span className="text-2xl">{running ? '■' : '▶'}</span>
            {running ? '停止直播助手' : '開始直播助手'}
            <span className="text-[11.5px] font-normal opacity-80">{running ? '直播結束後再按' : '一鍵開播'}</span>
          </button>
          <div className="flex w-[240px] flex-col gap-2">
            <Button variant="ghost" loading={busy} onClick={() => void startAll()}>
              一鍵啟動全部已設定功能
            </Button>
            <p className="text-[11.5px] leading-relaxed text-slate-500">
              不需要金鑰的功能會直接開好；需要金鑰的功能會告訴你缺什麼，其他功能照常運作。
            </p>
          </div>
        </div>

        {startNotes.length > 0 && (
          <ul className="mt-4 space-y-1 rounded-xl border border-white/[0.07] bg-white/[0.03] p-3 text-[12.5px]">
            {startNotes.map((note) => (
              <li key={note.text} className={note.level === 'ok' ? 'text-mint' : note.level === 'warn' ? 'text-amber-200' : 'text-slate-400'}>
                {note.level === 'ok' ? '✓' : note.level === 'warn' ? '！' : '×'} {note.text}
              </li>
            ))}
          </ul>
        )}

        <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Stat label="目前觀看人數" value={status?.tiktok.viewerCount ?? '尚未取得'} hint={status?.tiktok.detail} />
          <Stat label="待播歌單" value={queue.items.filter((i) => i.status === 'queued').length} hint="包含審核中" />
          <Stat
            label="今日可搜尋次數"
            value={`${Math.max(0, Math.round(((status?.youtube.quotaLimit ?? 10000) - (status?.youtube.quotaUsed ?? 0)) / 100))}`}
            hint={`配額 ${status?.youtube.quotaUsed ?? 0}/${status?.youtube.quotaLimit ?? 10000}`}
            tone={(status?.youtube.health ?? 'ok') === 'warn' ? 'warn' : 'default'}
          />
          <Stat label="語音佇列" value={status?.tts.queueLength ?? 0} hint={status?.tts.detail} />
        </div>
      </section>

      <div className="grid gap-6 lg:grid-cols-3">
        {/* 服務狀態 */}
        <Card
          title="服務狀態"
          description="每一項都可以獨立開關，不需要的功能可到系統設定關閉"
          actions={<Button size="sm" onClick={() => navigate('diagnostics')}>診斷與修復</Button>}
          className="lg:col-span-2"
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <ServiceRow
              title="TikTok 直播"
              detail={status?.tiktok.detail ?? ''}
              health={status?.tiktok.health ?? 'off'}
              onAction={() => navigate('settings')}
              actionLabel="設定帳號"
            />
            <ServiceRow
              title="YouTube 點歌"
              detail={status?.youtube.detail ?? ''}
              health={status?.youtube.health ?? 'off'}
              onAction={() => navigate('player')}
              actionLabel="檢查播放器"
            />
            <ServiceRow
              title="語音朗讀"
              detail={status?.tts.detail ?? ''}
              health={status?.tts.health ?? 'off'}
              onAction={() => navigate('voice')}
              actionLabel="調整語音"
            />
            <ServiceRow
              title="OBS 連線"
              detail={status?.obs.detail ?? ''}
              health={status?.obs.health ?? 'off'}
              onAction={() => navigate('overlays')}
              actionLabel="設定圖層"
            />
            <ServiceRow
              title="直播圖層"
              detail={status?.overlays.detail ?? ''}
              health={status?.overlays.health ?? 'off'}
              onAction={() => navigate('overlays')}
              actionLabel="管理圖層"
            />
            <ServiceRow
              title="音訊輸出"
              detail={status?.audio.detail ?? ''}
              health={status?.audio.health ?? 'off'}
              onAction={() => navigate('audio')}
              actionLabel="音訊測試"
            />
          </div>
        </Card>

        {/* 快速測試 */}
        <Card title="快速測試" description="不用真的開播也能測試所有效果">
          <div className="space-y-2">
            <Button className="w-full justify-start" onClick={() => void apiPost('/api/tts/test', { text: '你好，我是直播助手的語音測試' })}>
              ♬ 試聽語音朗讀
            </Button>
            <Button className="w-full justify-start" onClick={() => void apiPost('/api/animation/trigger', { trigger: 'member' })}>
              ✦ 播放進場動畫
            </Button>
            <Button className="w-full justify-start" onClick={() => void apiPost('/api/animation/trigger', { trigger: 'gift' })}>
              ✧ 播放送禮特效
            </Button>
            <div className="my-2 h-px bg-white/[0.06]" />
            <p className="text-[11.5px] text-slate-500">模擬觀眾事件（只在模擬模式或測試時使用）</p>
            <div className="grid grid-cols-2 gap-2">
              <Button size="sm" onClick={() => void simulate('comment')}>模擬留言</Button>
              <Button size="sm" onClick={() => void simulate('gift')}>模擬送禮</Button>
              <Button size="sm" onClick={() => void simulate('member')}>模擬進場</Button>
              <Button size="sm" onClick={() => void simulate('follow')}>模擬追蹤</Button>
            </div>
          </div>
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        {/* 目前播放 */}
        <Card
          title="目前播放"
          className="lg:col-span-2"
          actions={
            <div className="flex gap-2">
              <Button size="sm" onClick={() => void apiPost('/api/queue/pause')}>暫停</Button>
              <Button size="sm" onClick={() => void apiPost('/api/queue/resume')}>播放</Button>
              <Button size="sm" onClick={() => void apiPost('/api/queue/skip')}>切歌</Button>
            </div>
          }
        >
          {nowPlaying?.item ? (
            <div className="flex gap-4">
              {nowPlaying.item.thumbnailUrl ? (
                <img src={nowPlaying.item.thumbnailUrl} alt="" className="h-20 w-32 rounded-lg object-cover" />
              ) : (
                <div className="flex h-20 w-32 items-center justify-center rounded-lg bg-white/[0.06] text-2xl">♪</div>
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate text-[15px] font-semibold text-slate-100">{nowPlaying.item.title}</p>
                <p className="mt-0.5 truncate text-[12.5px] text-slate-500">
                  {nowPlaying.item.channelTitle || 'YouTube'}
                  {nowPlaying.item.requestedBy ? ` · 由 ${nowPlaying.item.requestedBy.nickname} 點播` : ''}
                </p>
                <div className="mt-2 flex items-center gap-3">
                  <ProgressBar value={nowPlaying.positionSec} max={nowPlaying.durationSec || 1} />
                  <span className="shrink-0 text-[11.5px] tabular-nums text-slate-400">
                    {formatClock(nowPlaying.positionSec)} / {formatClock(nowPlaying.durationSec)}
                  </span>
                </div>
                <p className="mt-1.5 text-[11.5px] text-slate-500">
                  狀態：{nowPlayingStatusLabel(nowPlaying.status)} · 音量 {nowPlaying.volume}%
                </p>
              </div>
            </div>
          ) : (
            <EmptyState
              title="目前沒有播放歌曲"
              description="觀眾在直播間輸入「點歌 歌名」就會自動加入佇列；也可以在點歌佇列頁手動加入。"
              action={<Button className="mt-2" onClick={() => navigate('queue')}>前往點歌佇列</Button>}
            />
          )}
        </Card>

        {/* 即時事件 */}
        <Card title="即時事件" description="最新 12 筆" actions={<Button size="sm" onClick={() => navigate('events')}>全部</Button>}>
          {events.length === 0 ? (
            <EmptyState title="還沒有事件" description="開播後觀眾的進場、留言、送禮會顯示在這裡。" />
          ) : (
            <ul className="space-y-1.5">
              {events.slice(-12).reverse().map((event) => {
                const label = eventLabel(event.type);
                return (
                  <li key={event.id} className="flex items-start gap-2 rounded-lg px-2 py-1.5 text-[12.5px] hover:bg-white/[0.04]">
                    <span className="w-10 shrink-0 text-[11px] text-slate-500">{formatTime(event.ts)}</span>
                    <span className={cx('w-9 shrink-0 font-medium', label.tone)}>{label.label}</span>
                    <span className="min-w-0 flex-1 truncate text-slate-300">
                      {event.viewer?.nickname ?? '系統'}
                      {event.comment ? `：${event.comment}` : ''}
                      {event.gift ? ` 送出 ${event.gift.name} ×${event.gift.comboCount}` : ''}
                      {event.type === 'viewer_count' ? `目前 ${event.viewerCount} 人` : ''}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>

      {!running && (
        <Card title="第一次使用？" description="照著做就可以，不需要任何技術背景">
          <Steps
            steps={[
              '在「系統設定」填入你的 TikTok 使用者名稱（不需要加 @）',
              '在「音樂播放器」確認 Pear Desktop 已連線，即可依歌名或歌手搜尋，不需設定金鑰',
              '到「直播圖層管理」把圖層網址貼進 OBS 或 TikTok LIVE Studio',
              '按下上方「開始直播助手」，就完成了'
            ]}
          />
        </Card>
      )}
    </div>
  );
}

function ServiceRow({
  title,
  detail,
  health,
  onAction,
  actionLabel
}: {
  title: string;
  detail: string;
  health: 'ok' | 'warn' | 'error' | 'off' | 'starting';
  onAction: () => void;
  actionLabel: string;
}): JSX.Element {
  return (
    <div className="panel-tight flex items-center justify-between gap-3 px-3.5 py-3">
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <p className="text-[13.5px] font-medium text-slate-200">{title}</p>
          <StatusChip health={health} label="" />
        </div>
        <p className="mt-0.5 truncate text-[11.5px] text-slate-500">{detail || '—'}</p>
      </div>
      <Button size="sm" onClick={onAction}>
        {actionLabel}
      </Button>
    </div>
  );
}

function formatClock(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

function nowPlayingStatusLabel(status: string): string {
  switch (status) {
    case 'playing':
      return '播放中';
    case 'paused':
      return '已暫停';
    case 'loading':
      return '載入中';
    case 'error':
      return '播放失敗';
    default:
      return '待機';
  }
}
