import React, { useMemo, useState } from 'react';
import { useStore } from '../lib/store.js';
import { apiPost } from '../lib/api.js';
import { Button, Card, cx, EmptyState, eventLabel, formatTime, PageHeader, Stat, Tag } from '../components/ui.js';

const FILTERS = [
  { key: 'all', label: '全部' },
  { key: 'member', label: '進場' },
  { key: 'comment', label: '留言' },
  { key: 'gift', label: '送禮' },
  { key: 'follow', label: '追蹤／分享' },
  { key: 'like', label: '按讚' },
  { key: 'system', label: '系統' }
] as const;

export default function EventsPage(): JSX.Element {
  const { events, status, settings } = useStore();
  const [filter, setFilter] = useState<(typeof FILTERS)[number]['key']>('all');
  const [paused, setPaused] = useState(false);

  const filtered = useMemo(() => {
    const list = events.filter((event) => {
      if (filter === 'all') return true;
      if (filter === 'follow') return event.type === 'follow' || event.type === 'share';
      if (filter === 'system') return event.type === 'live_start' || event.type === 'live_end' || event.type === 'viewer_count';
      return event.type === filter;
    });
    return list.slice(-200).reverse();
  }, [events, filter]);

  const counts = useMemo(() => {
    const result = { member: 0, comment: 0, gift: 0, follow: 0 };
    for (const event of events) {
      if (event.type === 'member') result.member += 1;
      if (event.type === 'comment') result.comment += 1;
      if (event.type === 'gift') result.gift += 1;
      if (event.type === 'follow' || event.type === 'share') result.follow += 1;
    }
    return result;
  }, [events]);

  return (
    <div>
      <PageHeader
        title="即時直播事件"
        description="所有 TikTok 事件都會即時出現在這裡。系統會自動去重、限制每秒流量，避免洗版造成卡頓。"
        actions={
          <div className="flex gap-2">
            <Button size="sm" onClick={() => void apiPost('/api/simulate', { type: 'comment', comment: '點歌 晴天' })}>
              模擬留言
            </Button>
            <Button size="sm" onClick={() => void apiPost('/api/simulate', { type: 'gift', giftName: '熊貓', count: 3 })}>
              模擬送禮
            </Button>
            <Button size="sm" onClick={() => void apiPost('/api/simulate', { type: 'burst', count: 300 })}>
              壓力測試（300 筆）
            </Button>
          </div>
        }
      />

      <Card title="真實 TikTok 事件接收" description="以目前連線工作階段的接收器計數為準。">
        <div className="grid gap-2 sm:grid-cols-3">
          {Object.entries({ member: '進場', chat: '留言', gift: '送禮', like: '按讚', follow: '追蹤', share: '分享', roomUser: '觀看人數', streamEnd: '直播結束', disconnected: '斷線' }).map(([key, title]) => {
            const entry = status?.tiktok.reception?.[key];
            return <Stat key={key} label={title} value={entry?.count ?? 0}
              hint={entry ? `最後接收 ${new Date(entry.lastReceivedAt).toLocaleTimeString('zh-TW')}` : '尚未收到'} />;
          })}
        </div>
      </Card>
      <div className="mb-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="目前觀看人數" value={status?.tiktok.viewerCount ?? '尚未取得'} hint={status?.tiktok.detail} />
        <Stat label="進場次數" value={counts.member} hint="自本次啟動累計" />
        <Stat label="留言數" value={counts.comment} />
        <Stat label="送禮／追蹤" value={`${counts.gift} / ${counts.follow}`} />
      </div>

      <Card
        title="事件串流"
        description={settings?.tiktok.adapter === 'simulator' ? '目前為模擬直播模式，事件由系統產生' : '即時顯示 TikTok 事件'}
        actions={
          <div className="flex flex-wrap items-center gap-1.5">
            {FILTERS.map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => setFilter(item.key)}
                className={cx(
                  'rounded-lg px-2.5 py-1.5 text-[12px] transition',
                  filter === item.key ? 'bg-brand-500/20 text-brand-100 ring-1 ring-inset ring-brand-400/40' : 'text-slate-400 hover:bg-white/[0.06]'
                )}
              >
                {item.label}
              </button>
            ))}
            <Button size="sm" onClick={() => setPaused((p) => !p)}>
              {paused ? '繼續顯示' : '暫停顯示'}
            </Button>
          </div>
        }
      >
        {filtered.length === 0 ? (
          <EmptyState
            title="目前沒有事件"
            description="若剛開播，請稍等幾秒；若一直沒有事件，請到「診斷與修復中心」檢查 TikTok 連線。"
          />
        ) : (
          <div className="max-h-[560px] overflow-y-auto rounded-xl border border-white/[0.06]">
            <table className="w-full text-left text-[12.5px]">
              <thead className="sticky top-0 bg-ink-800/95 text-[11.5px] uppercase tracking-wide text-slate-500 backdrop-blur">
                <tr>
                  <th className="px-3 py-2 font-medium">時間</th>
                  <th className="px-3 py-2 font-medium">類型</th>
                  <th className="px-3 py-2 font-medium">觀眾</th>
                  <th className="px-3 py-2 font-medium">內容</th>
                  <th className="px-3 py-2 font-medium">來源</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {(paused ? filtered.slice(0, 40) : filtered).map((event) => {
                  const label = eventLabel(event.type);
                  return (
                    <tr key={event.id} className="hover:bg-white/[0.03]">
                      <td className="whitespace-nowrap px-3 py-2 tabular-nums text-slate-500">{formatTime(event.ts)}</td>
                      <td className={cx('whitespace-nowrap px-3 py-2 font-medium', label.tone)}>{label.label}</td>
                      <td className="px-3 py-2">
                        {event.viewer ? (
                          <span className="flex items-center gap-1.5">
                            <span className="text-slate-200">{event.viewer.nickname}</span>
                            {settings?.vipViewers.includes(event.viewer.uniqueId) && <Tag tone="vip">VIP</Tag>}
                          </span>
                        ) : (
                          <span className="text-slate-500">系統</span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-slate-300">
                        {event.comment}
                        {event.gift && `送出 ${event.gift.name} ×${event.gift.comboCount}（${event.gift.diamondCount} 鑽）`}
                        {event.type === 'viewer_count' && `${event.viewerCount} 人`}
                        {event.like && `按讚 +${event.like.count}（累計 ${event.like.total}）`}
                      </td>
                      <td className="px-3 py-2 text-slate-500">{event.source === 'simulator' ? '模擬' : 'TikTok'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-3 text-[11.5px] leading-relaxed text-slate-500">
          如實說明：TikTok 不會推送「每一位」觀眾的進場事件，平台只提供部分進場通知。因此進場動畫與歡迎語
          無法保證 100% 覆蓋所有觀眾，這是平台限制，不是程式問題。
        </p>
      </Card>
    </div>
  );
}
