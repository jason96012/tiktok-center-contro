import React, { useMemo, useState } from 'react';
import { useStore } from '../lib/store.js';
import { apiPost } from '../lib/api.js';
import { Button, Card, CopyButton, cx, Field, Select, Steps, TextInput } from '../components/ui.js';

/**
 * 首次啟動精靈
 * 每一步都有：圖文說明 → 自動檢查 → 測試按鈕 → 失敗修復指引。
 * 需要金鑰或授權的步驟一定會如實說明，不會假裝可以繞過平台限制。
 */

const STEPS = [
  'TikTok 帳號',
  '檢查直播狀態',
  '選擇直播軟體',
  '設定直播圖層',
  'YouTube 點歌',
  '選擇語音',
  '測試效果',
  '完成'
] as const;

export default function WizardPage(): JSX.Element {
  const { settings, patchSettings, overlays, voices, vault, toast, init } = useStore();
  const [step, setStep] = useState(0);
  const [username, setUsername] = useState(settings?.tiktok.username ?? '');
  const [probeResult, setProbeResult] = useState<{ state: 'idle' | 'checking' | 'ok' | 'warn' | 'error'; message: string }>({
    state: 'idle',
    message: ''
  });
  const [studio, setStudio] = useState<'obs' | 'studio'>('obs');
  const [apiKey, setApiKey] = useState('');
  const [keyStatus, setKeyStatus] = useState('');
  const [voiceId, setVoiceId] = useState(settings?.tts.voiceId ?? 'webspeech');

  const progress = useMemo(() => Math.round(((step + 1) / STEPS.length) * 100), [step]);

  const checkAccount = async (): Promise<void> => {
    setProbeResult({ state: 'checking', message: '正在向 TikTok 確認帳號與直播狀態…' });
    await patchSettings({ tiktok: { username: username.trim(), enabled: true } });
    try {
      const result = await apiPost<{ ok: boolean; exists: boolean; isLive: boolean; detail: string }>('/api/tiktok/probe', {
        username: username.trim()
      });
      if (!result.exists) {
        setProbeResult({
          state: 'error',
          message: '找不到這個帳號，請確認使用者名稱是否正確（不需要加 @）'
        });
        return;
      }
      setProbeResult({
        state: result.isLive ? 'ok' : 'warn',
        message: result.isLive ? '帳號存在，而且正在直播中' : '帳號存在，但目前沒有直播（可以先設定，開播後會自動連線）'
      });
    } catch {
      setProbeResult({
        state: 'warn',
        message: '目前無法向 TikTok 確認（可能是網路或 TikTok 暫時限制）。你可以先用「模擬直播模式」完成設定。'
      });
    }
  };

  const testKey = async (): Promise<void> => {
    setKeyStatus('正在向 Google 測試金鑰…');
    const result = await apiPost<{ ok: boolean; message: string }>('/api/youtube/test-key', { key: apiKey });
    setKeyStatus(result.ok ? '金鑰可用，關鍵字點歌已啟用' : result.message);
    if (result.ok) {
      toast({ kind: 'ok', title: 'YouTube 金鑰設定成功' });
      await init();
    }
  };

  const finish = async (): Promise<void> => {
    await patchSettings({
      wizardCompleted: true,
      tts: { voiceId, engine: voices.find((v) => v.id === voiceId)?.engine ?? 'webspeech' },
      obs: { enabled: studio === 'obs' }
    });
    toast({ kind: 'ok', title: '設定完成，歡迎使用智慧直播助手！' });
    await init();
  };

  return (
    <div className="relative min-h-full overflow-y-auto bg-ink-900">
      <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
        <div className="absolute -left-32 top-0 h-[460px] w-[460px] rounded-full bg-brand-600/25 blur-[120px]" />
        <div className="absolute -right-40 bottom-0 h-[460px] w-[460px] rounded-full bg-mint/10 blur-[130px]" />
      </div>

      <div className="relative mx-auto max-w-4xl px-6 py-10">
        <header className="mb-8 text-center">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-brand-400 to-brand-600 text-xl font-black text-white shadow-glow">
            ♪
          </div>
          <h1 className="text-[26px] font-bold tracking-tight text-slate-50">歡迎使用智慧直播助手</h1>
          <p className="mt-2 text-[13.5px] text-slate-400">
            只要 8 個步驟、大約 5 分鐘。看不懂的地方按「?」都有說明，隨時可以回頭修改。
          </p>
        </header>

        {/* 進度 */}
        <div className="mb-6">
          <div className="mb-2 flex justify-between text-[11.5px] text-slate-400">
            <span>
              步驟 {step + 1} / {STEPS.length}：{STEPS[step]}
            </span>
            <span>{progress}%</span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.07]">
            <div className="h-full rounded-full bg-gradient-to-r from-brand-400 to-mint transition-[width] duration-500" style={{ width: `${progress}%` }} />
          </div>
        </div>

        <Card className="animate-fadeUp">
          {step === 0 && (
            <div className="space-y-4">
              <StepTitle n={1} title="輸入你的 TikTok 使用者名稱" />
              <p className="text-[13.5px] leading-relaxed text-slate-400">
                這是你的 TikTok 帳號名稱（例如 <code className="rounded bg-white/10 px-1">my_live_name</code>）。
                在手機 TikTok App 的「個人檔案」可以看到。不用輸入 @，也不用密碼。
              </p>
              <TextInput label="TikTok 使用者名稱" value={username} onChange={setUsername} placeholder="例如：my_live_name" />
              <div className="rounded-xl border border-white/[0.07] bg-white/[0.03] p-3 text-[12.5px] leading-relaxed text-slate-400">
                <strong className="text-slate-200">誠實說明：</strong>本程式使用 TikTok 的公開直播訊息來源，
                屬於非官方連線方式，TikTok 隨時可能調整而造成暫時無法連線。遇到這種情況系統會自動提示，
                並提供「模擬直播模式」讓你仍可測試其他功能。我們不會要求你的密碼，也不會代替你登入。
              </div>
            </div>
          )}

          {step === 1 && (
            <div className="space-y-4">
              <StepTitle n={2} title="檢查帳號與直播狀態" />
              <p className="text-[13.5px] leading-relaxed text-slate-400">
                按下按鈕，系統會自動向 TikTok 確認帳號是否存在、目前有沒有在直播。
              </p>
              <Button variant="primary" onClick={() => void checkAccount()} disabled={!username.trim() || probeResult.state === 'checking'}>
                {probeResult.state === 'checking' ? '檢查中…' : '開始自動檢查'}
              </Button>
              {probeResult.state !== 'idle' && (
                <div
                  className={cx(
                    'rounded-xl border p-3.5 text-[13px] leading-relaxed',
                    probeResult.state === 'ok' && 'border-mint/30 bg-mint/10 text-mint',
                    probeResult.state === 'warn' && 'border-amber/30 bg-amber/10 text-amber',
                    probeResult.state === 'error' && 'border-coral/30 bg-coral/10 text-coral',
                    probeResult.state === 'checking' && 'border-white/10 bg-white/[0.04] text-slate-300'
                  )}
                >
                  {probeResult.message}
                </div>
              )}
              <details className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-3">
                <summary className="cursor-pointer text-[12.5px] font-medium text-slate-300">沒有直播？還是連不上？（點開看解法）</summary>
                <Steps
                  steps={[
                    '先用手機 TikTok 按下「開始直播」，再回來按「開始自動檢查」',
                    '如果顯示連線失敗，請確認這台電腦可以正常上網',
                    '也可以現在先選「模擬直播模式」，把所有效果設定好，正式開播時再切回真實連線'
                  ]}
                />
              </details>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-4">
              <StepTitle n={3} title="你使用哪一種直播軟體？" />
              <p className="text-[13.5px] leading-relaxed text-slate-400">這會決定我們用哪種方式幫你加入動畫與通知圖層。</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => setStudio('obs')}
                  className={cx(
                    'rounded-2xl border p-4 text-left transition',
                    studio === 'obs' ? 'border-brand-400/50 bg-brand-500/10' : 'border-white/10 hover:bg-white/[0.04]'
                  )}
                >
                  <p className="text-[14px] font-semibold text-slate-100">OBS Studio</p>
                  <p className="mt-1 text-[12px] leading-relaxed text-slate-400">
                    可以「自動加入圖層」，最省事。需要 OBS 28 以上版本，並在 OBS 開啟 WebSocket 伺服器。
                  </p>
                  <p className="mt-2 chip border-mint/30 bg-mint/10 text-mint">支援自動設定</p>
                </button>
                <button
                  type="button"
                  onClick={() => setStudio('studio')}
                  className={cx(
                    'rounded-2xl border p-4 text-left transition',
                    studio === 'studio' ? 'border-brand-400/50 bg-brand-500/10' : 'border-white/10 hover:bg-white/[0.04]'
                  )}
                >
                  <p className="text-[14px] font-semibold text-slate-100">TikTok LIVE Studio</p>
                  <p className="mt-1 text-[12px] leading-relaxed text-slate-400">
                    TikTok 官方工具，沒有提供自動設定介面。我們會給你網址，貼上就能新增圖層（有圖文教學）。
                  </p>
                  <p className="mt-2 chip border-white/10 text-slate-400">手動貼上（3 步完成）</p>
                </button>
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-4">
              <StepTitle n={4} title="加入直播圖層" />
              {studio === 'obs' ? (
                <>
                  <p className="text-[13.5px] leading-relaxed text-slate-400">
                    請先在 OBS 開啟「工具 → WebSocket 伺服器設定」並勾選「啟用」，把密碼複製到「系統設定 → OBS」。
                    完成後按下面的按鈕，系統就會自動建立所有圖層。
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="primary"
                      onClick={async () => {
                        const result = await apiPost<{ ok: boolean; message: string }>('/api/obs/sync');
                        toast({ kind: result.ok ? 'ok' : 'warn', title: result.message });
                      }}
                    >
                      自動加入 OBS 圖層
                    </Button>
                    <Button onClick={() => void patchSettings({ obs: { enabled: true } })}>稍後再設定</Button>
                  </div>
                </>
              ) : (
                <>
                  <p className="text-[13.5px] leading-relaxed text-slate-400">
                    在 TikTok LIVE Studio 按「新增 → 瀏覽器」，把下面網址貼上即可。建議一次只加你需要的圖層。
                  </p>
                  <ol className="space-y-1.5 text-[12.5px] text-slate-400">
                    <li>1. 複製下面任何一個圖層網址</li>
                    <li>2. LIVE Studio 選擇「新增來源 → 瀏覽器」</li>
                    <li>3. 貼上網址，寬度 1080、高度 1920（直式直播）</li>
                  </ol>
                </>
              )}
              <div className="space-y-2">
                {overlays.map((link) => (
                  <div key={link.kind} className="flex items-center gap-2 rounded-xl border border-white/[0.07] bg-white/[0.03] px-3 py-2">
                    <span className="w-28 shrink-0 text-[12.5px] font-medium text-slate-200">{link.label}</span>
                    <code className="min-w-0 flex-1 truncate font-mono text-[11px] text-slate-500">{link.url}</code>
                    <CopyButton value={link.url} />
                  </div>
                ))}
              </div>
            </div>
          )}

          {step === 4 && (
            <div className="space-y-4">
              <StepTitle n={5} title="設定 YouTube 點歌" />
              <p className="text-[13.5px] leading-relaxed text-slate-400">
                有金鑰才能用「點歌 晴天」這種方式搜尋。沒有金鑰也可以，觀眾貼上 YouTube 網址一樣能點歌。
              </p>
              <div className="rounded-xl border border-white/[0.07] bg-white/[0.03] p-4">
                <p className="text-[12.5px] font-semibold text-slate-200">取得免費金鑰（約 3 分鐘）</p>
                <Steps
                  steps={[
                    '到 Google Cloud Console 建立一個專案（免費）',
                    '在「API 和服務 → 程式庫」搜尋「YouTube Data API v3」並啟用',
                    '到「憑證 → 建立憑證 → API 金鑰」，複製產生的一串英數字',
                    '貼到下面欄位後按「測試金鑰」'
                  ]}
                />
                <Button
                  className="mt-3"
                  onClick={() => void window.tla?.openExternal('https://console.cloud.google.com/apis/library/youtube.googleapis.com')}
                >
                  開啟 Google Cloud 網頁
                </Button>
              </div>
              <TextInput label="YouTube API 金鑰（選填）" value={apiKey} onChange={setApiKey} placeholder="AIza..." monospace />
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="primary" onClick={() => void testKey()} disabled={!apiKey.trim()}>
                  測試金鑰
                </Button>
                <Button onClick={() => setStep(5)}>先跳過，用貼網址點歌</Button>
              </div>
              {keyStatus && <p className="text-[12.5px] text-slate-400">{keyStatus}</p>}
              <p className="text-[11.5px] leading-relaxed text-slate-500">
                提醒：直播中播放音樂涉及公開播送授權，請自行確認使用的音樂符合平台與著作權規範。
                本程式只使用 YouTube 官方播放器，不會繞過廣告或任何存取限制。
              </p>
            </div>
          )}

          {step === 5 && (
            <div className="space-y-4">
              <StepTitle n={6} title="選擇語音（Google 小姐風格）" />
              <p className="text-[13.5px] leading-relaxed text-slate-400">
                想最接近「Google 小姐」的聲音，請選 Google 雲端女聲（需要金鑰）；不想申請金鑰可以選免設定的備援語音。
              </p>
              <Select
                label="語音"
                value={voiceId}
                onChange={setVoiceId}
                options={voices.map((voice) => ({
                  value: voice.id,
                  label: `${voice.label}${voice.needsKey ? '（需金鑰）' : '（免設定）'}`
                }))}
                hint={voices.find((v) => v.id === voiceId)?.note}
              />
              <div className="flex flex-wrap gap-2">
                <Button
                  onClick={async () => {
                    const voice = voices.find((v) => v.id === voiceId);
                    const result = await apiPost<{ ok: boolean; errorCode?: string }>('/api/tts/preview', {
                      engine: voice?.engine ?? 'webspeech',
                      voiceId,
                      text: '你好，我是你的直播小幫手，很高興認識你'
                    });
                    if (!result.ok) {
                      toast({
                        kind: 'warn',
                        title: '這個語音目前無法使用，已自動改用備援語音',
                        detail: result.errorCode === 'E_TTS_NO_KEY' ? '需要先設定該服務的金鑰' : undefined
                      });
                    }
                  }}
                >
                  ♬ 試聽這個聲音
                </Button>
                {vault.googleTtsApiKey ? (
                  <span className="chip border-mint/30 bg-mint/10 text-mint">已設定 Google 金鑰</span>
                ) : (
                  <span className="chip border-white/10 text-slate-400">尚未設定 Google 金鑰 → 可在系統設定補上</span>
                )}
              </div>
              <p className="text-[11.5px] leading-relaxed text-slate-500">
                本程式不會把非 Google 的語音說成 Google 官方聲音。每個選項都如實標示來源。
              </p>
            </div>
          )}

          {step === 6 && (
            <div className="space-y-4">
              <StepTitle n={7} title="測試動畫、音樂與語音" />
              <p className="text-[13.5px] leading-relaxed text-slate-400">
                這些測試不需要開播，也不會被觀眾看到（除非你已經把圖層加進直播畫面）。
              </p>
              <div className="grid gap-2 sm:grid-cols-3">
                <Button onClick={() => void apiPost('/api/animation/trigger', { trigger: 'member' })}>✦ 進場動畫</Button>
                <Button onClick={() => void apiPost('/api/animation/trigger', { trigger: 'gift' })}>✧ 送禮特效</Button>
                <Button onClick={() => void apiPost('/api/tts/test', { text: '語音測試成功，直播助手準備好了' })}>♬ 語音朗讀</Button>
              </div>
              <div className="rounded-xl border border-white/[0.07] bg-white/[0.03] p-3.5 text-[12.5px] leading-relaxed text-slate-400">
                <strong className="text-slate-200">聽得到聲音，但直播觀眾聽不到？</strong>
                <Steps
                  steps={[
                    '若有使用 OBS：確認擷取音訊的來源（桌面音效或應用程式音效）已加入 OBS',
                    '到「音訊控制中心」按「音訊測試精靈」，系統會一步步幫你確認',
                    '本程式播放的所有聲音都從這台電腦輸出，因此 OBS 必須擷取這台電腦的聲音'
                  ]}
                />
              </div>
            </div>
          )}

          {step === 7 && (
            <div className="space-y-4">
              <StepTitle n={8} title="完成設定" />
              <p className="text-[13.5px] leading-relaxed text-slate-400">
                接下來每天只要打開程式，按下「開始直播助手」就可以開播。所有設定都會自動儲存。
              </p>
              <div className="rounded-xl border border-mint/20 bg-mint/[0.06] p-4">
                <p className="text-[13px] font-semibold text-mint">你的設定摘要</p>
                <ul className="mt-2 space-y-1 text-[12.5px] text-slate-300">
                  <li>· TikTok 帳號：{username || '（尚未填寫，可稍後補上）'}</li>
                  <li>· 直播軟體：{studio === 'obs' ? 'OBS Studio（可自動設定）' : 'TikTok LIVE Studio（手動貼上圖層）'}</li>
                  <li>· YouTube 點歌：{apiKey ? '已啟用關鍵字搜尋' : '貼網址點歌模式'}</li>
                  <li>· 語音：{voices.find((v) => v.id === voiceId)?.label}</li>
                </ul>
              </div>
            </div>
          )}

          <div className="mt-6 flex items-center justify-between border-t border-white/[0.07] pt-4">
            <Button onClick={() => setStep((s) => Math.max(0, s - 1))} disabled={step === 0}>
              ← 上一步
            </Button>
            {step < STEPS.length - 1 ? (
              <Button variant="primary" onClick={() => setStep((s) => Math.min(STEPS.length - 1, s + 1))}>
                下一步 →
              </Button>
            ) : (
              <Button variant="primary" onClick={() => void finish()}>
                完成設定，進入控制台
              </Button>
            )}
          </div>
        </Card>

        <p className="mt-6 text-center text-[11.5px] text-slate-500">
          隨時可以在「使用說明」查看完整教學，或在「診斷與修復中心」一鍵修復問題。
        </p>
      </div>
    </div>
  );
}

function StepTitle({ n, title }: { n: number; title: string }): JSX.Element {
  return (
    <div className="flex items-center gap-2.5">
      <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-brand-500/20 text-[13px] font-bold text-brand-200">{n}</span>
      <h2 className="text-[16px] font-semibold text-slate-100">{title}</h2>
    </div>
  );
}
