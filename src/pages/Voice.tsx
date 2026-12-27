import React, { useState } from 'react';
import { useStore } from '../lib/store.js';
import { apiPost } from '../lib/api.js';
import { Button, Card, Field, PageHeader, Select, Slider, Steps, Tag, TextInput, Toggle } from '../components/ui.js';

export default function VoicePage(): JSX.Element {
  const { settings, voices, vault, status, patchSettings, toast } = useStore();
  const [testText, setTestText] = useState('歡迎小明來到直播間，今天想聽什麼歌呢？');
  const [secretKey, setSecretKey] = useState('');
  const tts = settings?.tts;

  if (!tts) return <div />;

  const currentVoice = voices.find((v) => v.id === tts.voiceId);

  const saveSecret = async (name: string, value: string): Promise<void> => {
    await apiPost('/api/secrets', { name, value });
    await useStore.getState().init();
    toast({ kind: 'ok', title: '已儲存，金鑰只會加密保存在這台電腦' });
    setSecretKey('');
  };

  return (
    <div>
      <PageHeader
        title="語音朗讀"
        description="系統會自動朗讀留言、歡迎進場觀眾、感謝送禮與追蹤。支援中英文、語速與音調調整，並在服務異常時自動切換備援語音。"
        actions={
          <Button
            variant="primary"
            onClick={async () => {
              const result = await apiPost<{ ok: boolean; errorCode?: string; engine?: string }>('/api/tts/preview', {
                engine: currentVoice?.engine ?? 'webspeech',
                voiceId: tts.voiceId,
                text: testText
              });
              if (result.ok) toast({ kind: 'ok', title: `試聽中（引擎：${result.engine}）` });
              else
                toast({
                  kind: 'warn',
                  title: '這個語音目前不可用，已自動改用備援語音',
                  detail: '若想要 Google 小姐的聲音，請在下方設定 Google Cloud 金鑰。'
                });
            }}
          >
            ♬ 試聽
          </Button>
        }
      />

      <div className="grid gap-6 lg:grid-cols-3">
        <Card title="聲音選擇" className="lg:col-span-2" description="名稱一律如實標示來源，不會把其他引擎說成 Google 官方聲音">
          <Select
            label="語音引擎與聲音"
            value={tts.voiceId}
            onChange={(next) => {
              const voice = voices.find((v) => v.id === next);
              void patchSettings({ tts: { voiceId: next, engine: voice?.engine ?? 'webspeech' } });
            }}
            options={voices.map((voice) => ({
              value: voice.id,
              label: `${voice.label}${voice.needsKey ? '（需金鑰）' : '（免設定）'}`
            }))}
            hint={currentVoice?.note}
          />

          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <Slider label="語速" value={Math.round(tts.rate * 100)} min={50} max={200} onChange={(v) => void patchSettings({ tts: { rate: v / 100 } })} suffix="%" />
            <Slider label="音調" value={tts.pitch} min={-20} max={20} onChange={(v) => void patchSettings({ tts: { pitch: v } })} hint="負值較低沉、正值較高" />
            <Slider label="音量" value={tts.volume} onChange={(v) => void patchSettings({ tts: { volume: v } })} suffix="%" />
          </div>

          <div className="mt-4">
            <Field label="試聽文字">
              <div className="flex gap-2">
                <input className="input" value={testText} aria-label="試聽文字" onChange={(e) => setTestText(e.target.value)} />
                <Button variant="primary" onClick={() => void apiPost('/api/tts/test', { text: testText })}>
                  透過直播聲音播放
                </Button>
              </div>
            </Field>
          </div>

          <div className="mt-4 rounded-xl border border-white/[0.07] bg-white/[0.03] p-3.5">
            <p className="text-[12.5px] font-semibold text-slate-200">目前狀態</p>
            <p className="mt-1 text-[12px] text-slate-400">
              實際使用引擎：<Tag tone="admin">{status?.tts.engine ?? '—'}</Tag> · 佇列 {status?.tts.queueLength ?? 0} 則 ·{' '}
              {vault.googleTtsApiKey ? '已設定 Google 金鑰' : '尚未設定 Google 金鑰（使用免金鑰備援）'}
            </p>
          </div>
        </Card>

        <Card title="取得金鑰（選填）" description="不設定也能用，只是聲音較機械">
          <div className="space-y-3">
            <div>
              <p className="text-[12.5px] font-semibold text-slate-200">Google Cloud Text-to-Speech（最接近 Google 小姐）</p>
              <Steps
                steps={[
                  '開啟 Google Cloud 主控台並建立專案（免費）',
                  '啟用「Cloud Text-to-Speech API」',
                  '建立 API 金鑰並複製',
                  '貼到下面欄位後儲存'
                ]}
              />
              <Button
                className="mt-2"
                size="sm"
                onClick={() => void window.tla?.openExternal('https://console.cloud.google.com/apis/library/texttospeech.googleapis.com')}
              >
                開啟 Google Cloud 網頁
              </Button>
            </div>
            <Field label="Google Cloud 金鑰">
              <div className="space-y-2">
                <input
                  className="input font-mono text-[12px]"
                  type="password"
                  value={secretKey}
                  placeholder={vault.googleTtsApiKey ? '已設定（輸入可覆蓋）' : 'AIza...'}
                  aria-label="Google TTS 金鑰"
                  onChange={(e) => setSecretKey(e.target.value)}
                />
                <Button className="w-full" variant="primary" disabled={!secretKey.trim()} onClick={() => void saveSecret('googleTtsApiKey', secretKey)}>
                  儲存金鑰
                </Button>
              </div>
            </Field>
            <p className="text-[11.5px] leading-relaxed text-slate-500">
              金鑰使用 Windows 憑證保護機制加密保存在這台電腦，不會上傳、不會寫入日誌，也不會出現在診斷報告中。
            </p>
          </div>
        </Card>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card title="朗讀開關">
          <div className="divide-line">
            <Toggle label="啟用語音朗讀" description="關閉後完全不出聲，其他功能不受影響" checked={tts.enabled} onChange={(v) => void patchSettings({ tts: { enabled: v } })} />
            <Toggle label="朗讀觀眾留言" checked={tts.readComments} onChange={(v) => void patchSettings({ tts: { readComments: v } })} />
            <Toggle label="唸出觀眾名稱" description="例如：「小明 說：你好」" checked={tts.readViewerNames} onChange={(v) => void patchSettings({ tts: { readViewerNames: v } })} />
            <Toggle label="歡迎觀眾進場" checked={settings.effects.member.voice} onChange={(v) => void patchSettings({ effects: { member: { voice: v } } })} />
            <Toggle label="感謝追蹤" checked={tts.followThanksEnabled} onChange={(v) => void patchSettings({ tts: { followThanksEnabled: v } })} />
            <Toggle label="感謝送禮" checked={settings.effects.gift.voice} onChange={(v) => void patchSettings({ effects: { gift: { voice: v } } })} />
            <Toggle label="過濾不雅字詞" checked={tts.filterProfanity} onChange={(v) => void patchSettings({ tts: { filterProfanity: v } })} />
            <Toggle label="指令留言不朗讀" description="避免觀眾用「點歌」等指令洗語音" checked={tts.skipCommands} onChange={(v) => void patchSettings({ tts: { skipCommands: v } })} />
          </div>
        </Card>

        <Card title="句型與防護">
          <div className="space-y-3">
            <TextInput label="歡迎句型" value={tts.welcomeTemplate} onChange={(v) => void patchSettings({ tts: { welcomeTemplate: v } })} hint="可用 {nickname} 代表觀眾名稱" />
            <TextInput label="送禮感謝句型" value={tts.giftTemplate} onChange={(v) => void patchSettings({ tts: { giftTemplate: v } })} hint="可用 {nickname} 與 {gift}" />
            <TextInput label="追蹤感謝句型" value={tts.followTemplate} onChange={(v) => void patchSettings({ tts: { followTemplate: v } })} hint="可用 {nickname}" />
            <div className="grid gap-3 sm:grid-cols-2">
              <Slider label="留言長度上限" value={tts.maxCommentLength} min={10} max={200} onChange={(v) => void patchSettings({ tts: { maxCommentLength: v } })} suffix=" 字" hint="過長會被截斷，避免語音落後" />
              <Slider label="重複留言過濾" value={tts.dedupeWindowSec} min={0} max={120} onChange={(v) => void patchSettings({ tts: { dedupeWindowSec: v } })} suffix=" 秒" hint="同一位觀眾在時間內重複留言只唸一次" />
            </div>
            <Slider label="送禮感謝門檻" value={tts.minGiftDiamonds} min={0} max={5000} step={10} onChange={(v) => void patchSettings({ tts: { minGiftDiamonds: v } })} suffix=" 鑽" hint="低於門檻的小禮物不唸，避免洗頻" />
          </div>
        </Card>
      </div>
    </div>
  );
}
