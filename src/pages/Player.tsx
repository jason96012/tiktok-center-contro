import React, { useEffect, useState } from 'react';
import { parseYouTubeUrl } from '../../shared/sanitize.js';
import { useStore } from '../lib/store.js';
import { apiGet, apiPost, uploadAsset } from '../lib/api.js';
import { Button, Card, EmptyState, formatDuration, PageHeader, ProgressBar, Slider, Stat, Tag } from '../components/ui.js';

export default function PlayerPage(): JSX.Element {
  const { nowPlaying, status, queue, settings, toast, assets, patchSettings } = useStore();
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
  const [searchSource, setSearchSource] = useState<'auto' | 'local'>('auto');
  const [lyricsText, setLyricsText] = useState('');
  const [lyricsAuthorized, setLyricsAuthorized] = useState(false);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [searchResults, setSearchResults] = useState<Array<{ videoId: string; assetId?: string; title: string; channelTitle?: string; durationSec?: number; thumbnailUrl?: string }>>([]);
  const [pear, setPear] = useState<{
    status: { available: boolean; running: boolean; connected: boolean; lastError?: string };
    download: { phase: string; percent: number; bytesPerSecond?: number; etaSeconds?: number; error?: string };
    busy: boolean;
  } | null>(null);
  const [pearError, setPearError] = useState('');
  const [repairing, setRepairing] = useState(false);
  const refreshPear = async () => {
    try {
      setPear(await apiGet<NonNullable<typeof pear>>('/api/pear/status'));
      setPearError('');
    } catch (error) {
      setPearError(String(error));
    }
  };

  useEffect(() => {
    void refreshPear();
    const timer = window.setInterval(() => void refreshPear(), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const commandPear = async (command: 'repair' | 'cancel', force = false) => {
    setRepairing(true);
    try {
      await apiPost('/api/pear/' + command, { force });
      await refreshPear();
    } catch (error) {
      toast({ kind: 'error', title: '無法操作播放器', detail: String(error) });
    } finally {
      setRepairing(false);
    }
  };

  const phase = pear?.download.phase ?? 'idle';
  const phaseLabels: Record<string, string> = {
    checking: '檢查安裝快取', downloading: '下載 Pear Desktop', verifying: '驗證下載檔',
    extracting: '解壓縮並驗證檔案', connecting: '等待 Pear 本機 API 連線',
    cancelled: '初始化已取消', error: '初始化失敗'
  };

  const runSearch = async (): Promise<void> => {
    const q = searchQuery.trim();
    if (!q) return;
    setSearching(true);
    setSearchError('');
    try {
      const res = await apiPost<{ ok: boolean; source?: string; data?: unknown; songs?: Array<{ videoId: string; assetId?: string; title: string; channelTitle?: string; durationSec?: number; thumbnailUrl?: string }>; errorCode?: string; error?: string }>('/api/music/search', { query: q, source: searchSource });
      if (!res.ok) {
        setSearchResults([]);
        setSearchError(res.error || res.errorCode || '搜尋失敗，請確認 Pear Desktop 已啟動或稍後再試');
        return;
      }
      setSearchResults(res.songs ?? []);
      if (!res.songs?.length) setSearchError('找不到符合的歌曲，請換個關鍵字再試');
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : String(err));
    } finally {
      setSearching(false);
    }
  };

  const addSearchedSong = async (selection: typeof searchResults[number], mode: 'now' | 'next' | 'queue') => {
    try {
      const result = await apiPost<{ ok: boolean; message?: string }>('/api/queue/add', selection.assetId ? { assetId: selection.assetId, mode } : { selection, mode });
      toast({ kind: result.ok ? 'ok' : 'warn', title: result.ok ? selection.title : '無法加入歌曲', detail: result.message });
      if (result.ok) await useStore.getState().refresh();
    } catch (error) {
      toast({ kind: 'error', title: '無法加入歌曲', detail: String(error) });
    }
  };

  const item = nowPlaying?.item;
  useEffect(() => { setLyricsText(''); setLyricsAuthorized(false); }, [item?.id]);
  const updateLyrics = async (text: string) => {
    try {
      const result = await apiPost<{ ok: boolean; message: string }>('/api/music/lyrics', {
        trackId: item?.id, text, authorized: lyricsAuthorized
      });
      toast({ kind: result.ok ? 'ok' : 'warn', title: result.message });
    } catch (error) {
      toast({ kind: 'error', title: '歌詞儲存失敗', detail: String(error) });
    }
  };

  return (
    <div>
      <PageHeader
        title="音樂控制中心"
        description="管理 Pear Desktop、本機音訊、點歌與同步歌詞。"
        actions={
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => void apiPost('/api/queue/previous')}>上一首</Button>
            <Button size="sm" onClick={() => void apiPost('/api/queue/pause')}>暫停</Button>
            <Button size="sm" onClick={() => void apiPost('/api/queue/resume')}>播放</Button>
            <Button size="sm" variant="danger" onClick={() => void apiPost('/api/queue/skip')}>切歌</Button>
          </div>
        }
      />
      <nav aria-label="音樂設定捷徑" className="mb-4 flex flex-wrap gap-3 text-sm text-slate-300">
        <a href="#/queue">點歌佇列</a>
        <a href="#/songPermissions">點歌權限</a>
        <a href="#/audio">音訊設定</a>
        <a href="#/diagnostics">診斷與修復</a>
      </nav>
      <Card
        title="音樂播放器狀態（Pear Desktop）"
        description="自動偵測、啟動與異常修復；不需手動操作第三方播放器"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="space-y-0.5">
            <div>
              狀態：
              <strong className={pear?.status.connected ? 'text-emerald-400' : 'text-amber-300'}>
                {pear?.status.connected ? '已連線' : phaseLabels[phase] ??
                  (pear?.status.available ? '尚未連線' : '尚未下載')}
              </strong>
            </div>
            {phase === 'downloading' && pear && (
              <div aria-live="polite">
                <progress className="w-full" max={100} value={pear.download.percent} aria-label="Pear 下載進度" />
                <span>{pear.download.percent}% · {((pear.download.bytesPerSecond ?? 0) / 1024 / 1024).toFixed(2)} MB/s</span>
                <span> · {pear.download.etaSeconds === undefined ? '正在估算剩餘時間' : `約剩 ${pear.download.etaSeconds} 秒`}</span>
              </div>
            )}
            {(pearError || pear?.status.lastError || pear?.download.error) && (
              <div role="status" className="text-red-300">{pearError || pear?.status.lastError || pear?.download.error}</div>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            {pear?.busy ? (
              <Button size="sm" variant="ghost" disabled={repairing} onClick={() => void commandPear('cancel')}>取消初始化</Button>
            ) : (
              <>
                <Button size="sm" disabled={repairing} onClick={() => void commandPear('repair')}>一鍵修復播放器</Button>
                <Button size="sm" variant="ghost" disabled={repairing} onClick={() => void commandPear('repair', true)}>重新下載</Button>
              </>
            )}
          </div>
        </div>
      </Card>
      <Card
        title="關鍵字搜尋點歌（免 API Key）"
        description="與 TikTok 觀眾共用同一套搜尋服務（Pear Desktop）與唯一播放佇列"
      >
        <div className="flex flex-wrap gap-2">
          <select aria-label="音樂搜尋來源" value={searchSource} onChange={(event) => setSearchSource(event.target.value === 'local' ? 'local' : 'auto')}
            className="rounded-xl border border-white/10 bg-slate-900 px-3 text-sm text-slate-200">
            <option value="auto">Pear 與本機素材庫</option>
            <option value="local">僅本機素材庫</option>
          </select>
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
              <li key={song.assetId ?? song.videoId} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.07] bg-white/[0.03] px-3 py-2">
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
                  <Button size="sm" onClick={() => void addSearchedSong(song, 'now')}>
                    立即播放
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => void addSearchedSong(song, 'next')}>
                    下一首
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => void addSearchedSong(song, 'queue')}>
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
                  hint="開啟音樂閃避後，語音或特效才會降低音樂音量"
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
                音樂播放器和直播圖層分開運作。在 OBS 或 LIVE Studio 加入音訊擷取，就能讓直播收到播放器的聲音。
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
          <Card title="同步歌詞" description="貼上你有權在直播顯示的 LRC，與目前曲目綁定。">
            {nowPlaying?.lyric && <p className="mb-2 text-sm">{nowPlaying.lyric}</p>}
            {item && <details className="space-y-2 text-sm">
              <summary>編輯此曲目的歌詞</summary>
              <textarea aria-label="LRC 歌詞" value={lyricsText} onChange={(event) => setLyricsText(event.target.value)}
                placeholder="[00:10.50] 第一行" className="w-full rounded border border-white/10 bg-transparent p-2" />
              <label className="flex gap-2"><input type="checkbox" checked={lyricsAuthorized} onChange={(event) => setLyricsAuthorized(event.target.checked)} />我有權在直播顯示這份歌詞</label>
              <div className="flex gap-2">
                <Button disabled={!lyricsAuthorized || !lyricsText.trim()} onClick={() => void updateLyrics(lyricsText)}>儲存歌詞</Button>
                <Button variant="ghost" onClick={() => void updateLyrics('')}>移除此曲目歌詞</Button>
              </div>
            </details>}
          </Card>
          <Card title="備用歌單" description="佇列播完後，輪流播放你選取且有公開播放授權的本機素材。">
            {audioAssets.length ? audioAssets.map((asset) => {
              const selected = settings?.youtube.fallbackAssetIds ?? [];
              return <label key={asset.id} className="flex gap-2 py-1 text-sm">
                <input type="checkbox" checked={selected.includes(asset.id)} onChange={(event) => void patchSettings({
                  youtube: { fallbackAssetIds: event.target.checked ? [...selected, asset.id] : selected.filter((id) => id !== asset.id) }
                })} />{asset.name}
              </label>;
            }) : <p className="text-xs text-slate-400">請先加入本機音訊。</p>}
          </Card>
          <Card title="播放狀態">
            <div className="grid grid-cols-2 gap-3">
              <Stat label="狀態" value={statusLabel(nowPlaying?.status ?? 'idle')} />
              <Stat label="待播" value={queue.items.filter((i) => i.status === 'queued').length} hint="首" />
              <Stat label="Pear 搜尋" value={pear?.status.connected ? '已連線' : '尚未連線'} />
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
