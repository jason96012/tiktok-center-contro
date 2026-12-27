import React, { useState } from 'react';
import { parseYouTubeUrl } from '../../shared/sanitize.js';
import { useStore } from '../lib/store.js';
import { apiPost, uploadAsset } from '../lib/api.js';
import { Button, Card, EmptyState, formatDuration, PageHeader, ProgressBar, Slider, Stat, Tag } from '../components/ui.js';

export default function PlayerPage(): JSX.Element {
  const { nowPlaying, status, queue, settings, toast, assets } = useStore();
  const audioAssets = (assets ?? []).filter((asset) => String(asset.mime).startsWith('audio/'));
  const [uploading, setUploading] = useState(false);

  const uploadMusic = async (file: File | undefined): Promise<void> => {
    if (!file) return;
    setUploading(true);
    try {
      const result = await uploadAsset(file);
      toast({ kind: result.ok ? 'ok' : 'error', title: result.ok ? '已加入本機音樂' : '上傳失敗', detail: result.ok ? file.name : '請確認是 mp3／wav／m4a 檔' });
    } finally {
      setUploading(false);
    }
  };

  const playLocal = async (assetId: string, title: string): Promise<void> => {
    const result = await apiPost<{ ok: boolean; message?: string }>('/api/queue/add', { assetId });
    toast({ kind: result.ok ? 'ok' : 'warn', title: result.ok ? `已加入本機音樂：${title}` : '無法加入', detail: result.message });
  };
  const [volume, setVolume] = useState(settings?.youtube.musicVolume ?? 70);
  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [searchResults, setSearchResults] = useState<Array<{ videoId: string; title: string; channelTitle?: string; durationSec?: number; thumbnailUrl?: string }>>([]);
  const [pearInfo, setPearInfo] = useState<{ available: boolean; running: boolean; connected: boolean; lastError?: string } | null>(null);
  const [repairing, setRepairing] = useState(false);

  const refreshPear = async (): Promise<void> => {
    try {
      const res = await fetch('/api/pear/status', { credentials: 'same-origin' });
      if (res.ok) {
        const data = (await res.json()) as { status?: { available: boolean; running: boolean; connected: boolean; lastError?: string } };
        if (data.status) setPearInfo(data.status);
      }
    } catch {
      // ignore
    }
  };

  const repairPear = async (): Promise<void> => {
    setRepairing(true);
    try {
      const res = await apiPost<{ ok: boolean; status?: { available: boolean; running: boolean; connected: boolean; lastError?: string }; message?: string }>('/api/pear/repair', {});
      if (res.status) setPearInfo(res.status);
      toast({ kind: res.ok ? 'ok' : 'warn', title: res.ok ? '播放器已修復' : '修復未完成', detail: res.message });
    } catch (err) {
      toast({ kind: 'error', title: '修復失敗', detail: err instanceof Error ? err.message : String(err) });
    } finally {
      setRepairing(false);
    }
  };

  const runSearch = async (): Promise<void> => {
    const q = searchQuery.trim();
    if (!q) return;
    setSearching(true);
    setSearchError('');
    try {
      const res = await apiPost<{ ok: boolean; source?: string; data?: unknown; songs?: Array<{ videoId: string; title: string; channelTitle?: string; durationSec?: number; thumbnailUrl?: string }>; errorCode?: string; error?: string }>('/api/music/search', { query: q });
      if (!res.ok) {
        setSearchResults([]);
        setSearchError(res.error || res.errorCode || '搜尋失敗，請確認 Pear Desktop 已啟動或稍後再試');
        return;
      }
      if (Array.isArray(res.songs) && res.songs.length > 0) {
        setSearchResults(res.songs);
        return;
      }
      const rawList = Array.isArray(res.data)
        ? res.data
        : ((res.data as { items?: unknown[]; results?: unknown[] } | undefined)?.items
          ?? (res.data as { results?: unknown[] } | undefined)?.results
          ?? []);
      const mapped = rawList
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((rec) => ({
          videoId: typeof rec.videoId === 'string' ? rec.videoId : '',
          title: typeof rec.title === 'string' ? rec.title : q,
          channelTitle: typeof rec.artist === 'string' ? rec.artist : (typeof rec.author === 'string' ? rec.author : 'Pear Desktop'),
          durationSec: typeof rec.durationSec === 'number' ? rec.durationSec : (typeof rec.duration === 'number' ? rec.duration : undefined),
          thumbnailUrl: typeof rec.thumbnail === 'string' ? rec.thumbnail : undefined
        }))
        .filter((s) => /^[A-Za-z0-9_-]{11}$/.test(s.videoId));
      setSearchResults(mapped);
      if (mapped.length === 0) setSearchError('找不到符合的歌曲，請換個關鍵字再試');
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : String(err));
    } finally {
      setSearching(false);
    }
  };

  const addSearchedSong = async (videoId: string, title: string): Promise<void> => {
    const res = await apiPost<{ ok: boolean; message?: string }>('/api/queue/add', { videoId });
    toast({ kind: res.ok ? 'ok' : 'warn', title: res.ok ? `已加入佇列：${title}` : '無法加入', detail: res.message });
  };

  const item = nowPlaying?.item;

  return (
    <div>
      <Card
        title="音樂播放器狀態（Pear Desktop）"
        description="自動偵測、啟動與異常修復；不需手動操作第三方播放器"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="space-y-0.5">
            <div>
              狀態：
              <strong className={pearInfo?.connected ? 'text-emerald-400' : 'text-amber-300'}>
                {pearInfo ? (pearInfo.connected ? '正常運作' : pearInfo.running ? '啟動／連線中' : pearInfo.available ? '未連線' : '尚未下載') : '點選重新整理以檢查'}
              </strong>
            </div>
            {pearInfo?.lastError && <div className="text-red-300">原因：{pearInfo.lastError}</div>}
          </div>
          <div className="flex gap-2">
            <Button size="sm" variant="ghost" onClick={() => void refreshPear()}>檢查狀態</Button>
            <Button size="sm" disabled={repairing} onClick={() => void repairPear()}>
              {repairing ? '修復中…' : '一鍵修復播放器'}
            </Button>
          </div>
        </div>
      </Card>
      <Card
        title="關鍵字搜尋點歌（免 API Key）"
        description="與 TikTok 觀眾共用同一套搜尋服務（優先 Pear Desktop）與唯一播放佇列"
      >
        <div className="flex flex-wrap gap-2">
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') void runSearch(); }}
            placeholder="輸入歌名或歌手，例如：周杰倫 晴天"
            className="flex-1 min-w-[220px] rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500"
          />
          <Button disabled={searching} onClick={() => void runSearch()}>
            {searching ? '搜尋中…' : '搜尋歌曲'}
          </Button>
        </div>
        {searchError && <p className="mt-2 text-xs text-amber-300">{searchError}</p>}
        {searchResults.length > 0 && (
          <ul className="mt-3 space-y-1.5">
            {searchResults.slice(0, 10).map((song) => (
              <li key={song.videoId} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.07] bg-white/[0.03] px-3 py-2">
                <div className="flex items-center gap-3 min-w-0">
                  {song.thumbnailUrl && <img src={song.thumbnailUrl} alt="" className="h-9 w-12 rounded object-cover" />}
                  <div className="min-w-0">
                    <div className="truncate text-[12.5px] font-medium text-slate-100">{song.title}</div>
                    <div className="text-[11px] text-slate-400">
                      {song.channelTitle ?? '未知歌手'}{song.durationSec ? ` · ${formatDuration(song.durationSec)}` : ''}
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <Button size="sm" onClick={() => void apiPost('/api/queue/add', { videoId: song.videoId, priority: true }).then(() => apiPost('/api/queue/skip', {})).then(() => toast({ kind: 'ok', title: `立即播放：${song.title}` }))}>
                    立即播放
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => void apiPost('/api/queue/add', { videoId: song.videoId, priority: true }).then(() => toast({ kind: 'ok', title: `已設為下一首：${song.title}` }))}>
                    下一首
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => void addSearchedSong(song.videoId, song.title)}>
                    加入佇列
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card
        title="本機音樂（合規的背景音樂）"
        description="需要純背景音樂、不想用 YouTube 時，請用這個：播放你自己的授權音樂檔，不經 YouTube、也沒有播放器規範問題"
      >
        <div className="flex flex-wrap items-center gap-2">
          <label className="btn btn-ghost cursor-pointer">
            {uploading ? '上傳中…' : '上傳音樂檔（mp3／wav／m4a）'}
            <input
              type="file"
              accept="audio/mpeg,audio/wav,audio/mp4,.mp3,.wav,.m4a"
              className="hidden"
              onChange={(event) => void uploadMusic(event.target.files?.[0])}
            />
          </label>
          <span className="text-[11.5px] text-slate-500">檔案留在你自己的電腦，不會上傳到任何伺服器</span>
        </div>
        {audioAssets.length === 0 ? (
          <p className="mt-3 text-[12.5px] text-slate-400">還沒有音樂檔。合法來源建議：YouTube 音效庫、Pixabay Music、Free Music Archive（使用前請確認各站授權條款）。</p>
        ) : (
          <ul className="mt-3 space-y-1.5">
            {audioAssets.map((asset) => (
              <li key={asset.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.07] bg-white/[0.03] px-3 py-2">
                <span className="text-[12.5px] text-slate-200">{asset.name}</span>
                <Button size="sm" variant="ghost" onClick={() => void playLocal(asset.id, asset.name)}>
                  加入播放佇列
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <PageHeader
        title="YouTube 播放器"
        description="音樂使用 YouTube 官方播放器播放，遵守平台條款，不繞過廣告或任何存取限制。音量與背景音樂閃避由音訊控制中心統一管理。"
        actions={
          <div className="flex gap-2">
            <Button size="sm" onClick={() => void apiPost('/api/queue/pause')}>暫停</Button>
            <Button size="sm" onClick={() => void apiPost('/api/queue/resume')}>播放</Button>
            <Button size="sm" variant="danger" onClick={() => void apiPost('/api/queue/skip')}>切歌</Button>
          </div>
        }
      />

      <div className="grid gap-6 lg:grid-cols-3">
        <Card title="目前播放" className="lg:col-span-2">
          {nowPlaying?.errorDetail && <p role="status" className="mb-3 text-amber-200">{nowPlaying.errorDetail}</p>}
          {item ? (
            <div className="space-y-4">
              <div className="relative overflow-hidden rounded-2xl border border-white/[0.07]">
                {item.thumbnailUrl ? (
                  <img src={item.thumbnailUrl} alt="" className="h-64 w-full object-cover" />
                ) : (
                  <div className="flex h-64 w-full items-center justify-center bg-white/[0.04] text-5xl">♪</div>
                )}
                <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 to-transparent p-4">
                  <p className="text-[15px] font-semibold text-white">{item.title}</p>
                  <p className="mt-0.5 text-[12px] text-white/70">{item.channelTitle || 'YouTube'}</p>
                </div>
              </div>

              <div className="flex items-center gap-3">
                <span className="w-12 shrink-0 text-right text-[12px] tabular-nums text-slate-400">{formatDuration(nowPlaying?.positionSec ?? 0)}</span>
                <ProgressBar value={nowPlaying?.positionSec ?? 0} max={nowPlaying?.durationSec || 1} />
                <span className="w-12 shrink-0 text-[12px] tabular-nums text-slate-400">{formatDuration(nowPlaying?.durationSec ?? 0)}</span>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <Slider
                  label="音樂音量"
                  value={volume}
                  onChange={(next) => {
                    setVolume(next);
                    void apiPost('/api/queue/volume', { volume: next });
                  }}
                  suffix="%"
                  hint="語音或特效播放時，系統會自動降到設定的百分比"
                />
                <div className="panel-tight px-4 py-3">
                  <p className="label">點播者</p>
                  <p className="mt-1 text-[13.5px] text-slate-200">
                    {item.requestedBy ? (
                      <span className="flex items-center gap-1.5">
                        {item.requestedBy.nickname}
                        {item.requestedBy.isVip && <Tag tone="vip">VIP</Tag>}
                      </span>
                    ) : (
                      '預設歌單'
                    )}
                  </p>
                  <p className="mt-1 text-[11.5px] text-slate-500">來源：{sourceLabel(item.source)}</p>
                </div>
              </div>

              <div className="rounded-xl border border-white/[0.07] bg-white/[0.03] p-3.5 text-[12px] leading-relaxed text-slate-400">
                <strong className="text-slate-200">看不到影片畫面是正常的。</strong> 本程式只播放音樂，
                影像不會出現在直播畫面（避免與你的鏡頭衝突）。若你希望播出 MV，請自行在 OBS 擷取瀏覽器視窗。
              </div>
            </div>
          ) : (
            <EmptyState
              title="目前沒有播放歌曲"
              description="觀眾輸入「點歌 歌名」就會自動播放；也可以在點歌佇列頁手動加入一首。"
            />
          )}
        </Card>

        <div className="space-y-6">
          <Card title="播放狀態">
            <div className="grid grid-cols-2 gap-3">
              <Stat label="狀態" value={statusLabel(nowPlaying?.status ?? 'idle')} />
              <Stat label="待播" value={queue.items.filter((i) => i.status === 'queued').length} hint="首" />
              <Stat label="搜尋額度" value={`${status?.youtube.quotaUsed ?? 0}`} hint={`上限 ${status?.youtube.quotaLimit ?? 10000}`} />
              <Stat label="音樂閃避" value={status?.audio.ducking ? '進行中' : '待機'} tone={status?.audio.ducking ? 'warn' : 'default'} />
            </div>
          </Card>

          <Card title="手動加入歌曲" description="主播自己也可以加入歌曲">
            <ManualAdd
              onAdded={() => toast({ kind: 'ok', title: '已加入歌單' })}
            />
          </Card>

          <Card title="播放小提醒">
            <ul className="space-y-2 text-[12.5px] leading-relaxed text-slate-400">
              <li>· 播放失敗會自動跳過並記錄原因，不會卡住直播。</li>
              <li>· 沒有歌曲時會播放你設定的預設歌單。</li>
              <li>· 佇列會自動儲存，程式重開後仍在。</li>
              <li>· 公開播放音樂請自行確認授權問題。</li>
            </ul>
          </Card>
        </div>
      </div>
    </div>
  );
}

function ManualAdd({ onAdded }: { onAdded: () => void }): JSX.Element {
  const [query, setQuery] = useState('');
  const [message, setMessage] = useState('');
  const parsed = parseYouTubeUrl(query);
  const [busy, setBusy] = useState(false);

  const submit = async (): Promise<void> => {
    if (!query.trim()) return;
    setBusy(true);
    try {
      const result = await apiPost<{ ok: boolean; message?: string }>('/api/queue/add', { query: query.trim() });
      setMessage(result.message ?? '');
      if (result.ok) {
        setQuery('');
        onAdded();
      }
    } catch {
      setMessage('目前無法連線。請稍後重試，或在 YouTube 選歌後貼回影片網址。');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2">
      <input
        className="input"
        placeholder="輸入歌名、歌手、YouTube 網址或影片 ID"
        value={query}
        aria-label="搜尋歌曲"
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') void submit();
        }}
      />
      <Button className="w-full" variant="primary" disabled={busy || !query.trim()} onClick={() => void submit()}>
        {busy ? '加入中…' : '加入歌單'}
      </Button>
      {message && <p role="status" className="text-sm text-slate-300">{message}</p>}
      <a className="text-sm text-sky-300 underline"
        href={query.trim() && parsed.kind === 'invalid' ? `https://www.youtube.com/results?search_query=${encodeURIComponent(query.trim())}` : 'https://www.youtube.com/'}
        target="_blank" rel="noopener noreferrer">到 YouTube 手動搜尋</a>
      <p className="text-xs text-slate-400">選好影片後貼回網址或影片 ID。直播前請確認公開播放授權。</p>
    </div>
  );
}

function statusLabel(status: string): string {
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

function sourceLabel(source: string): string {
  switch (source) {
    case 'search':
      return '歌名搜尋';
    case 'url':
      return '觀眾貼網址';
    case 'playlist':
      return '預設歌單';
    default:
      return source;
  }
}
