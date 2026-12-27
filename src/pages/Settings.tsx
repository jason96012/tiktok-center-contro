import React, { useEffect, useState } from 'react';
import { useStore } from '../lib/store.js';
import { apiPost, isDesktop } from '../lib/api.js';
import { Button, Card, Field, PageHeader, Select, Slider, Toggle, TextInput, Tag, Steps } from '../components/ui.js';

export default function SettingsPage(): JSX.Element {
  const { settings, vault, patchSettings, toast, init } = useStore();
  const [appInfo, setAppInfo] = useState<{ version: string; dataDir: string; logDir: string; backupDir: string } | null>(null);
  const [youtubeKey, setYoutubeKey] = useState('');
  const [keyStatus, setKeyStatus] = useState('');
  const [playlistUrl, setPlaylistUrl] = useState(settings?.youtube.defaultPlaylistUrl ?? '');

  useEffect(() => {
    if (isDesktop()) void window.tla?.getAppInfo().then((info) => setAppInfo(info));
  }, []);

  if (!settings) return <div />;

  return (
    <div>
      <PageHeader title="系統設定" description="所有設定都會自動儲存，不需要手動按儲存。金鑰一律加密保存在這台電腦。" />

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="TikTok 直播" description="輸入你的帳號，開播後系統會自動連線">
          <div className="space-y-3">
            <TextInput
              label="TikTok 使用者名稱"
              value={settings.tiktok.username}
              onChange={(v) => void patchSettings({ tiktok: { username: v.replace(/^@/, '') } })}
              placeholder="不需要加 @"
              hint="例如 your_name（在手機 TikTok 的個人檔案可以看到）"
            />
            <Select
              label="連線方式"
              value={settings.tiktok.adapter}
              onChange={(v) => void patchSettings({ tiktok: { adapter: v } })}
              options={[
                { value: 'connector', label: '真實連線（接收觀眾進場、留言、送禮）' },
                { value: 'simulator', label: '模擬直播模式（測試用，不需開播）' }
              ]}
              hint={settings.tiktok.adapter === 'simulator' ? '模擬模式會產生假事件，方便測試所有效果' : '非官方連線方式，TikTok 調整時可能暫時無法使用'}
            />
            <div className="divide-line">
              <Toggle label="TikTok 事件診斷（只記錄類型及處理階段）" checked={settings.tiktok.eventDiagnostics} onChange={(v) => void patchSettings({ tiktok: { eventDiagnostics: v } })} />
              <Toggle label="啟用 TikTok 模組" checked={settings.tiktok.enabled} onChange={(v) => void patchSettings({ tiktok: { enabled: v } })} />
              <Toggle label="自動偵測開播並連線" checked={settings.tiktok.autoStartOnLive} onChange={(v) => void patchSettings({ tiktok: { autoStartOnLive: v } })} />
              <Toggle label="程式啟動時自動開始助手" checked={settings.tiktok.autoConnect} onChange={(v) => void patchSettings({ tiktok: { autoConnect: v } })} />
            </div>
            <Button
              onClick={async () => {
                const result = await apiPost<{ exists: boolean; isLive: boolean; detail: string }>('/api/tiktok/probe', { username: settings.tiktok.username });
                toast({
                  kind: result.exists && result.isLive ? 'ok' : 'warn',
                  title: result.isLive ? '帳號存在，正在直播中' : result.exists ? '帳號存在，目前沒有直播' : '找不到這個帳號',
                  detail: result.detail
                });
              }}
            >
              檢查帳號與直播狀態
            </Button>
          </div>
        </Card>

        <Card title="YouTube 點歌" description="有金鑰可用「點歌 歌名」；沒有金鑰也能用「貼上網址點歌」">
          <div className="space-y-3">
            <Select label="歌曲搜尋來源" value={settings.youtube.searchSource}
              onChange={(value) => void patchSettings({ youtube: { searchSource: value } })}
              options={[
                { value: 'auto', label: '官方 Data API（有金鑰時自動搜尋）' },
                { value: 'manual', label: '手動在 YouTube 搜尋（免金鑰）' }
              ]}
              hint="兩種模式都能直接貼影片網址或 ID。直播前請確認音樂公開播放授權。"
            />
            <Field label="YouTube API 金鑰（選填）">
              <div className="space-y-2">
                <input
                  className="input font-mono text-[12px]"
                  type="password"
                  value={youtubeKey}
                  placeholder={vault.youtubeApiKey ? '已設定（輸入可覆蓋）' : 'AIza...'}
                  aria-label="YouTube API 金鑰"
                  onChange={(e) => setYoutubeKey(e.target.value)}
                />
                <div className="flex gap-2">
                  <Button
                    variant="primary"
                    disabled={!youtubeKey.trim()}
                    onClick={async () => {
                      setKeyStatus('測試中…');
                      const result = await apiPost<{ ok: boolean; message: string }>('/api/youtube/test-key', { key: youtubeKey });
                      setKeyStatus(result.message);
                      if (result.ok) {
                        setYoutubeKey('');
                        await init();
                        toast({ kind: 'ok', title: '金鑰可用，已啟用關鍵字搜尋' });
                      }
                    }}
                  >
                    測試並儲存
                  </Button>
                  <Button
                    onClick={() => void window.tla?.openExternal('https://console.cloud.google.com/apis/library/youtube.googleapis.com')}
                  >
                    取得金鑰教學
                  </Button>
                </div>
              </div>
            </Field>
            {keyStatus && <p className="text-[12px] text-slate-400">{keyStatus}</p>}

            <div className="grid gap-3 sm:grid-cols-2">
              <Slider label="每人可點播數量" value={settings.youtube.maxPerUser} min={0} max={20} onChange={(v) => void patchSettings({ youtube: { maxPerUser: v } })} suffix=" 首" hint="0 = 不限制" />
              <Slider label="歌曲長度上限" value={Math.round(settings.youtube.maxDurationSec / 60)} min={1} max={60} onChange={(v) => void patchSettings({ youtube: { maxDurationSec: v * 60 } })} suffix=" 分鐘" />
            </div>
            <div className="divide-line">
              <Toggle label="全自動播放（不需審核）" description="關閉後，點歌需要你按「通過」" checked={settings.youtube.autoApprove} onChange={(v) => void patchSettings({ youtube: { autoApprove: v } })} />
              <Toggle label="VIP 優先點歌" checked={settings.youtube.vipPriority} onChange={(v) => void patchSettings({ youtube: { vipPriority: v } })} />
              <Toggle label="過濾重複歌曲" checked={settings.youtube.duplicateFilter} onChange={(v) => void patchSettings({ youtube: { duplicateFilter: v } })} />
            </div>
            <Field label="無人點歌時的預設歌單網址（選填）">
              <div className="flex gap-2">
                <input className="input" value={playlistUrl} placeholder="https://www.youtube.com/playlist?list=..." aria-label="預設歌單" onChange={(e) => setPlaylistUrl(e.target.value)} />
                <Button
                  onClick={async () => {
                    await patchSettings({ youtube: { defaultPlaylistUrl: playlistUrl } });
                    const result = await apiPost<{ ok: boolean; songs: unknown[] }>('/api/youtube/import-playlist', { url: playlistUrl });
                    toast({ kind: result.ok ? 'ok' : 'warn', title: result.ok ? `已載入 ${result.songs.length} 首預設歌曲` : '無法載入這個播放清單' });
                  }}
                >
                  載入
                </Button>
              </div>
            </Field>
          </div>
        </Card>

        <Card title="外觀與使用體驗">
          <div className="space-y-3">
            <Select
              label="介面模式"
              value={settings.simpleMode ? 'simple' : 'advanced'}
              onChange={(v) => void patchSettings({ simpleMode: v === 'simple' })}
              options={[
                { value: 'simple', label: '簡易模式（只顯示主播需要的功能）' },
                { value: 'advanced', label: '進階模式（顯示診斷、事件規則等技術功能）' }
              ]}
            />
            <Select
              label="深色 / 淺色"
              value={settings.theme}
              onChange={(v) => void patchSettings({ theme: v })}
              options={[
                { value: 'dark', label: '深色模式' },
                { value: 'light', label: '淺色模式' }
              ]}
            />
            <div className="divide-line">
              <Toggle label="減少動態效果" description="覺得動畫太多、眼睛容易累時可開啟" checked={settings.reduceMotion} onChange={(v) => void patchSettings({ reduceMotion: v })} />
              <Toggle
                label="開機時自動啟動"
                description="開機後自動開啟直播助手（可隨時關閉）"
                checked={settings.autoLaunch}
                onChange={async (v) => {
                  if (isDesktop()) await window.tla?.setAutoLaunch(v);
                  else await patchSettings({ autoLaunch: v });
                  toast({ kind: 'ok', title: v ? '已設定開機自動啟動' : '已取消開機自動啟動' });
                }}
              />
            </div>
          </div>
        </Card>

        <Card title="資料與備份" description="設定與素材索引會自動備份，也可以手動備份到其他位置">
          <div className="space-y-3">
            <div className="rounded-xl border border-white/[0.07] bg-white/[0.03] p-3 text-[12px] text-slate-400">
              <p>資料位置：<code className="font-mono text-[11px] text-slate-300">{appInfo?.dataDir ?? '（桌面版才會顯示完整路徑）'}</code></p>
              <p className="mt-1">日誌位置：<code className="font-mono text-[11px] text-slate-300">{appInfo?.logDir ?? '—'}</code></p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                onClick={async () => {
                  const result = await apiPost<{ ok: boolean }>('/api/backup/create', { includeAssets: true });
                  toast({ kind: result.ok ? 'ok' : 'warn', title: result.ok ? '已建立完整備份（含素材）' : '備份失敗' });
                }}
              >
                立即備份（含素材）
              </Button>
              <Button
                onClick={async () => {
                  if (!isDesktop()) {
                    toast({ kind: 'warn', title: '預覽模式無法選擇檔案', detail: '請在桌面版使用此功能' });
                    return;
                  }
                  const chosen = await window.tla?.chooseFile('import-backup');
                  if (!chosen?.ok || !chosen.file) return;
                  const result = await apiPost<{ ok: boolean; message: string }>('/api/backup/restore', { file: chosen.file });
                  toast({ kind: result.ok ? 'ok' : 'error', title: result.message });
                  await init();
                }}
              >
                還原備份
              </Button>
              {isDesktop() && (
                <Button onClick={() => void window.tla?.showItemInFolder(appInfo?.backupDir ?? '')}>開啟備份資料夾</Button>
              )}
            </div>
          </div>
        </Card>

        <Card title="關於與更新">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-slate-300">
              <Tag tone="admin">版本 {appInfo?.version ?? '1.0.0'}</Tag>
              {settings.wizardCompleted ? <Tag tone="muted">已完成首次設定</Tag> : <Tag tone="warn">尚未完成首次設定</Tag>}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                onClick={async () => {
                  const result = await window.tla?.checkUpdates();
                  toast({ kind: 'info', title: result?.message ?? '目前無法檢查更新（預覽模式）', detail: result?.detail });
                }}
              >
                檢查更新
              </Button>
              <Button onClick={() => void patchSettings({ wizardCompleted: false })}>重新執行首次設定精靈</Button>
            </div>
            <div className="rounded-xl border border-white/[0.07] bg-white/[0.03] p-3 text-[12px] leading-relaxed text-slate-400">
              取得新版時，請從原交付管道下載，核對 SHA-256 後依新版說明安裝。
            </div>
          </div>
        </Card>
      </div>

      <Card title="完整的隱私與安全說明" className="mt-6">
        <Steps
          steps={[
            '所有金鑰使用 Windows 憑證保護機制加密，只存在這台電腦，不會上傳、不會寫入日誌或診斷報告',
            '本機服務只監聽 127.0.0.1（這台電腦），預設不對外開放，也不需要在防火牆開任何連接埠',
            '所有 TikTok 留言與觀眾資料都視為不可信輸入，會過濾控制字元、限制長度並轉義顯示',
            '素材上傳限制格式（以檔案內容判斷，不只看副檔名）與大小（60 MB）',
            '程式不會執行任何觀眾提供的程式碼或指令',
            '沒有經過你的同意，程式不會上傳任何使用資料'
          ]}
        />
      </Card>
    </div>
  );
}
