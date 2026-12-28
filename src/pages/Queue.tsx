import React from 'react';
import { useStore } from '../lib/store.js';
import { apiPost } from '../lib/api.js';
import { Button, Card, cx, EmptyState, formatDuration, PageHeader, Stat, Tag } from '../components/ui.js';

export default function QueuePage(): JSX.Element {
  const { queue, settings, toast } = useStore();
  const pending = queue.items.filter((i) => i.status === 'pending_approval');
  const queued = queue.items.filter((i) => i.status === 'queued' || i.status === 'loading' || i.status === 'playing');

  const action = async (path: string, body?: unknown): Promise<void> => {
    const result = await apiPost<{ ok: boolean; message?: string }>(path, body);
    if (!result.ok) toast({ kind: 'warn', title: result.message ?? '無法完成佇列操作' });
    await useStore.getState().refresh();
  };

  return (
    <div>
      <PageHeader
        title="點歌佇列"
        description="VIP 會自動排在最前面。支援暫停、播放、切歌、拖曳排序，播放失敗會自動跳過並記錄原因。"
        actions={
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => void patch({ youtube: { autoApprove: !settings?.youtube.autoApprove } })}>
              {settings?.youtube.autoApprove ? '切換為審核模式' : '切換為全自動模式'}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => void action('/api/queue/clear', { waitingOnly: true })}>清空待播</Button>
            <Button size="sm" variant="danger" onClick={() => void action('/api/queue/clear')}>
              停止並清空佇列
            </Button>
          </div>
        }
      />

      <div className="mb-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="目前模式" value={settings?.youtube.autoApprove ? '全自動' : '審核模式'} hint={settings?.youtube.autoApprove ? '點歌直接排入播放' : '需要你按通過'} />
        <Stat label="待播歌曲" value={queued.length} />
        <Stat label="等待審核" value={pending.length} tone={pending.length > 0 ? 'warn' : 'default'} />
        <Stat label="每人上限" value={settings?.youtube.maxPerUser === 0 ? '不限' : `${settings?.youtube.maxPerUser} 首`} hint={`歌曲長度上限 ${Math.round((settings?.youtube.maxDurationSec ?? 600) / 60)} 分鐘`} />
      </div>

      {pending.length > 0 && (
        <Card title="等待審核" description="這些點歌需要你決定要不要播放" className="mb-6">
          <ul className="divide-line">
            {pending.map((item) => (
              <li key={item.id} className="flex flex-wrap items-center gap-3 py-3">
                <Thumb url={item.thumbnailUrl} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13.5px] font-medium text-slate-100">{item.title}</p>
                  <p className="truncate text-[11.5px] text-slate-500">
                    {item.requestedBy?.nickname ?? '觀眾'} · {formatDuration(item.durationSec)}
                  </p>
                </div>
                <div className="flex gap-2">
                  <Button size="sm" variant="primary" onClick={() => void action('/api/queue/approve', { id: item.id })}>
                    通過
                  </Button>
                  <Button size="sm" variant="danger" onClick={() => void action('/api/queue/reject', { id: item.id })}>
                    不播
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card
        title="播放佇列"
        description="由上往下依序播放。拖曳待播歌曲或使用上下移按鈕排序。"
        actions={
          <div className="flex gap-2">
            <Button size="sm" onClick={() => void action('/api/queue/previous')}>重播上一首</Button>
            <Button size="sm" onClick={() => void action('/api/queue/pause')}>暫停</Button>
            <Button size="sm" onClick={() => void action('/api/queue/resume')}>播放</Button>
            <Button size="sm" onClick={() => void action('/api/queue/skip')}>下一首</Button>
          </div>
        }
      >
        {queued.length === 0 ? (
          <EmptyState title="佇列是空的" description="觀眾輸入「點歌 歌名」或貼上 YouTube 網址就會出現在這裡。" />
        ) : (
          <ul className="divide-line">
            {queued.map((item, index) => (
              <li key={item.id} className="flex flex-wrap items-center gap-3 py-3"
                draggable={item.status === 'queued'}
                onDragStart={(event) => event.dataTransfer.setData('application/x-tla-queue', item.id)}
                onDragOver={(event) => { if (item.status === 'queued') event.preventDefault(); }}
                onDrop={(event) => {
                  event.preventDefault();
                  const from = event.dataTransfer.getData('application/x-tla-queue');
                  if (item.status === 'queued' && queued.some((song) => song.id === from && song.status === 'queued')) {
                    void move(from, item.id);
                  }
                }}>
                <span className="w-6 shrink-0 text-center text-[12px] tabular-nums text-slate-500">{index + 1}</span>
                <Thumb url={item.thumbnailUrl} />
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-2 truncate text-[13.5px] font-medium text-slate-100">
                    {item.title}
                    {item.status === 'loading' && <Tag tone="muted">載入中</Tag>}
                    {item.status === 'playing' && <Tag tone="admin">播放中</Tag>}
                    {item.requestedBy?.isVip && <Tag tone="vip">VIP</Tag>}
                  </p>
                  <p className="truncate text-[11.5px] text-slate-500">
                    {item.requestedBy?.nickname ?? '預設歌單'} · {formatDuration(item.durationSec)} · {item.source === 'url' ? '貼網址' : item.source === 'search' ? '搜尋' : '預設'}
                  </p>
                </div>
                <div className="flex gap-1.5">
                  <Button size="sm" onClick={() => void reorder(item.id, -1)} aria-label="上移">
                    ↑
                  </Button>
                  <Button size="sm" onClick={() => void reorder(item.id, 1)} aria-label="下移">
                    ↓
                  </Button>
                  <Button size="sm" variant="danger" onClick={() => void action('/api/queue/remove', { id: item.id })}>
                    移除
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title="最近播放紀錄" className="mt-6" description="包含播放失敗的原因，方便你判斷是否要換歌">
        {queue.history.length === 0 ? (
          <EmptyState title="還沒有播放紀錄" />
        ) : (
          <ul className="divide-line text-[12.5px]">
            {[...queue.history].reverse().map((item) => (
              <li key={`${item.id}-${item.playedAt ?? 0}`} className="flex items-center gap-3 py-2">
                <span className={cx('w-14 shrink-0 font-medium', item.status === 'failed' ? 'text-coral' : item.status === 'skipped' ? 'text-amber' : 'text-mint')}>
                  {item.status === 'played' ? '已播完' : item.status === 'skipped' ? '已跳過' : '播放失敗'}
                </span>
                <span className="min-w-0 flex-1 truncate text-slate-300">{item.title}</span>
                <span className="shrink-0 text-slate-500">{item.failReason ?? ''}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );

  async function patch(value: unknown): Promise<void> {
    await useStore.getState().patchSettings(value);
    toast({ kind: 'ok', title: '設定已更新' });
  }

  async function reorder(id: string, direction: -1 | 1): Promise<void> {
    const ids = queued.filter((item) => item.status === 'queued').map((item) => item.id);
    const target = ids[ids.indexOf(id) + direction];
    if (ids.includes(id) && target) await move(id, target);
  }

  async function move(id: string, target: string): Promise<void> {
    const ids = queue.items.map((item) => item.id);
    const sourceIndex = ids.indexOf(id);
    const targetIndex = ids.indexOf(target);
    if (sourceIndex < 0 || targetIndex < 0 || sourceIndex === targetIndex) return;
    ids.splice(sourceIndex, 1);
    ids.splice(targetIndex, 0, id);
    await action('/api/queue/reorder', { ids });
  }
}

function Thumb({ url }: { url?: string }): JSX.Element {
  return url ? (
    <img src={url} alt="" className="h-10 w-16 shrink-0 rounded-md object-cover" />
  ) : (
    <div className="flex h-10 w-16 shrink-0 items-center justify-center rounded-md bg-white/[0.06] text-sm">♪</div>
  );
}
