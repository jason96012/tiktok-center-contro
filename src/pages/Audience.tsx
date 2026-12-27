import React, { useState } from 'react';
import { useStore } from '../lib/store.js';
import { apiPost } from '../lib/api.js';
import { Button, Card, EmptyState, PageHeader, Tag } from '../components/ui.js';

export default function AudiencePage(): JSX.Element {
  const { settings, events, toast } = useStore();
  const [vip, setVip] = useState('');
  const [admin, setAdmin] = useState('');
  const [blocked, setBlocked] = useState('');
  const [keyword, setKeyword] = useState('');

  if (!settings) return <div />;

  const recentViewers = Array.from(
    new Map(
      events
        .filter((e) => e.viewer)
        .map((e) => [e.viewer!.uniqueId, e.viewer!] as const)
    ).values()
  ).slice(-12);

  const add = async (path: string, uniqueId: string, clear: () => void): Promise<void> => {
    if (!uniqueId.trim()) return;
    await apiPost(path, { uniqueId: uniqueId.trim() });
    await useStore.getState().init();
    clear();
    toast({ kind: 'ok', title: '名單已更新' });
  };

  return (
    <div>
      <PageHeader
        title="VIP 與名單"
        description="VIP 可以優先點歌與優先朗讀；管理員可以使用「切歌」指令；黑名單的留言不會被朗讀、也無法點歌。"
      />

      <div className="grid gap-6 lg:grid-cols-3">
        <Card title="VIP 觀眾" description="點歌自動排最前面、語音優先朗讀">
          <div className="flex gap-2">
            <input className="input" placeholder="TikTok 帳號（不加 @）" value={vip} aria-label="VIP 帳號" onChange={(e) => setVip(e.target.value)} />
            <Button variant="primary" onClick={() => void add('/api/vip/add', vip, () => setVip(''))}>
              加入
            </Button>
          </div>
          <ul className="mt-3 space-y-1.5">
            {settings.vipViewers.length === 0 ? (
              <EmptyState title="尚未設定 VIP" description="把常客或贊助者加入，讓他們的點歌優先播放。" />
            ) : (
              settings.vipViewers.map((id) => (
                <li key={id} className="flex items-center justify-between rounded-lg border border-white/[0.07] px-3 py-2">
                  <span className="flex items-center gap-2 text-[12.5px] text-slate-200">
                    <Tag tone="vip">VIP</Tag>@{id}
                  </span>
                  <Button size="sm" variant="danger" onClick={() => void add('/api/vip/remove', id, () => undefined)}>
                    移除
                  </Button>
                </li>
              ))
            )}
          </ul>
        </Card>

        <Card title="管理員" description="可使用「切歌」等管理指令">
          <div className="flex gap-2">
            <input className="input" placeholder="TikTok 帳號" value={admin} aria-label="管理員帳號" onChange={(e) => setAdmin(e.target.value)} />
            <Button variant="primary" onClick={() => void add('/api/admin/add', admin, () => setAdmin(''))}>
              加入
            </Button>
          </div>
          <ul className="mt-3 space-y-1.5">
            {settings.adminViewers.length === 0 ? (
              <EmptyState title="尚未設定管理員" description="建議把自己或信任的小幫手加入。" />
            ) : (
              settings.adminViewers.map((id) => (
                <li key={id} className="flex items-center justify-between rounded-lg border border-white/[0.07] px-3 py-2">
                  <span className="flex items-center gap-2 text-[12.5px] text-slate-200">
                    <Tag tone="admin">管理員</Tag>@{id}
                  </span>
                  <Button size="sm" variant="danger" onClick={() => void add('/api/admin/remove', id, () => undefined)}>
                    移除
                  </Button>
                </li>
              ))
            )}
          </ul>
        </Card>

        <Card title="黑名單" description="留言不朗讀、無法點歌、不會觸發動畫">
          <div className="flex gap-2">
            <input className="input" placeholder="TikTok 帳號" value={blocked} aria-label="黑名單帳號" onChange={(e) => setBlocked(e.target.value)} />
            <Button variant="danger" onClick={() => void add('/api/blacklist/add', blocked, () => setBlocked(''))}>
              封鎖
            </Button>
          </div>
          <ul className="mt-3 space-y-1.5">
            {settings.blacklistViewers.length === 0 ? (
              <EmptyState title="黑名單是空的" description="遇到洗版或騷擾的觀眾，加入這裡即可安靜處理。" />
            ) : (
              settings.blacklistViewers.map((id) => (
                <li key={id} className="flex items-center justify-between rounded-lg border border-white/[0.07] px-3 py-2">
                  <span className="flex items-center gap-2 text-[12.5px] text-slate-200">
                    <Tag tone="warn">封鎖</Tag>@{id}
                  </span>
                  <Button size="sm" onClick={() => void add('/api/blacklist/remove', id, () => undefined)}>
                    解除
                  </Button>
                </li>
              ))
            )}
          </ul>
        </Card>
      </div>

      <Card title="關鍵字黑名單" description="歌名或留言含有這些關鍵字時，系統不會朗讀、也不會加入點歌" className="mt-6">
        <div className="flex gap-2">
          <input className="input" placeholder="輸入關鍵字後按加入" value={keyword} aria-label="關鍵字" onChange={(e) => setKeyword(e.target.value)} />
          <Button
            variant="primary"
            onClick={async () => {
              if (!keyword.trim()) return;
              await useStore.getState().patchSettings({ youtube: { blacklistKeywords: [...settings.youtube.blacklistKeywords, keyword.trim()] } });
              setKeyword('');
            }}
          >
            加入
          </Button>
        </div>
        <div className="mt-3 flex flex-wrap gap-1.5">
          {settings.youtube.blacklistKeywords.length === 0 ? (
            <p className="text-[12px] text-slate-500">尚未設定關鍵字</p>
          ) : (
            settings.youtube.blacklistKeywords.map((word) => (
              <button
                key={word}
                type="button"
                className="chip border-white/10 text-slate-300 hover:border-coral/40 hover:text-coral"
                onClick={() => void useStore.getState().patchSettings({ youtube: { blacklistKeywords: settings.youtube.blacklistKeywords.filter((w) => w !== word) } })}
              >
                {word} ✕
              </button>
            ))
          )}
        </div>
      </Card>

      <Card title="最近互動的觀眾" description="點一下即可快速加入名單" className="mt-6">
        {recentViewers.length === 0 ? (
          <EmptyState title="還沒有觀眾互動" description="開播後，進場與留言的觀眾會出現在這裡。" />
        ) : (
          <div className="flex flex-wrap gap-2">
            {recentViewers.map((viewer) => (
              <div key={viewer.uniqueId} className="flex items-center gap-2 rounded-xl border border-white/[0.07] px-3 py-2">
                <span className="text-[12.5px] text-slate-200">
                  {viewer.nickname} <span className="text-slate-500">@{viewer.uniqueId}</span>
                </span>
                <Button size="sm" onClick={() => void add('/api/vip/add', viewer.uniqueId, () => undefined)}>
                  VIP
                </Button>
                <Button size="sm" variant="danger" onClick={() => void add('/api/blacklist/add', viewer.uniqueId, () => undefined)}>
                  封鎖
                </Button>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
