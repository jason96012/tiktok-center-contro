import React, { useEffect, useState } from 'react';
import { useStore } from '../lib/store.js';
import { apiPost } from '../lib/api.js';
import { Button, Card, cx, Modal, PageHeader, Slider, Steps, Stat, Toggle } from '../components/ui.js';

export default function AudioPage(): JSX.Element {
  const { settings, status, patchSettings, nowPlaying } = useStore();
  const [wizardOpen, setWizardOpen] = useState(false);
  const [wizardStep, setWizardStep] = useState(0);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  useEffect(() => {
    const media = navigator.mediaDevices;
    if (!media) return;
    const load = () => void media.enumerateDevices()
      .then((all) => setDevices(all.filter((device) => device.kind === 'audiooutput' && device.deviceId && device.deviceId !== 'default')))
      .catch(() => setDevices([]));
    load();
    media.addEventListener('devicechange', load);
    return () => media.removeEventListener('devicechange', load);
  }, []);
  const audio = settings?.audio;

  if (!audio) return <div />;

  const patch = (value: unknown): void => void patchSettings({ audio: value });

  return (
    <div>
      <PageHeader
        title="音訊控制中心"
        description="分別調整音樂、語音與音效。開啟自動閃避後，說話或特效播放時會降低背景音樂。"
        actions={
          <div className="flex gap-2">
            <Button size="sm" onClick={() => setWizardOpen(true)}>音訊測試精靈</Button>
            <Button
              size="sm"
              onClick={async () => {
                await apiPost('/api/tts/test', { text: '這是語音音量測試，背景音樂應該會變小' });
              }}
            >
              測試閃避效果
            </Button>
          </div>
        }
      />

      <div className="mb-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="音樂閃避" value={audio.duckPercent === 0 ? '靜音' : `降到 ${audio.duckPercent}%`} hint={status?.audio.ducking ? '目前閃避中' : '目前無閃避'} tone={status?.audio.ducking ? 'warn' : 'default'} />
        <Stat label="淡入淡出" value={`${audio.fadeMs} ms`} />
        <Stat label="目前音樂音量" value={`${nowPlaying?.volume ?? audio.musicVolume}%`} />
        <Stat label="防爆音保護" value={audio.limiterEnabled ? '已開啟' : '已關閉'} />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="各頻道音量" description="四組音量互不影響，方便你平衡音樂與語音">
          <div className="space-y-4">
            <Slider label="總音量" value={audio.masterVolume} onChange={(v) => patch({ masterVolume: v })} suffix="%" hint="建議維持 100%，個別頻道再調整" />
            {([
              ['music', '音樂', 'musicVolume'],
              ['voice', '語音', 'voiceVolume'],
              ['effect', '音效', 'effectVolume']
            ] as const).map(([channel, label, volume]) => (
              <div key={channel} className="space-y-2">
                <Slider label={label} value={audio[volume]} onChange={(v) => patch({ [volume]: v })} suffix="%" />
                <div className="grid gap-2 sm:grid-cols-2">
                  <Toggle label={`啟用${label}`} checked={audio[`${channel}Enabled`] !== false}
                    onChange={(v) => patch({ [`${channel}Enabled`]: v })} />
                  <Toggle label={`${label}靜音`} checked={Boolean(audio[`${channel}Muted`])}
                    onChange={(v) => patch({ [`${channel}Muted`]: v })} />
                </div>
              </div>
            ))}
          </div>
        </Card>

        <Card title="輸出裝置">
          <label className="space-y-2 text-sm">
            <span>助手音效、合成語音及本機音訊</span>
            <select aria-label="助手音訊輸出" value={audio.outputDeviceId ?? ''}
              onChange={(event) => patch({ outputDeviceId: event.target.value })}
              className="block w-full rounded border border-white/10 bg-slate-900 p-2">
              <option value="">Windows 預設輸出</option>
              {audio.outputDeviceId && !devices.some((device) => device.deviceId === audio.outputDeviceId) &&
                <option value={audio.outputDeviceId}>先前裝置（未偵測到）</option>}
              {devices.map((device, index) => <option key={device.deviceId} value={device.deviceId}>{device.label || `輸出裝置 ${index + 1}`}</option>)}
            </select>
          </label>
          <p className="mt-2 text-xs text-slate-400">Pear Desktop 和 Windows 系統語音走各自的輸出。需要指定裝置時，請在 Windows 音量混音程式為它們選擇輸出。</p>
        </Card>

        <Card title="自動閃避與保護">
          <div className="space-y-4">
            <Toggle
              label="啟用自動閃避背景音樂（預設關閉）"
              description="開啟後，語音或音效播放時會自動降低背景音樂音量；關閉時三條音訊通道完全獨立"
              checked={Boolean(audio.duckEnabled)}
              onChange={(v) => patch({ duckEnabled: v })}
            />
            <Slider
              label="語音播放時，音樂降到"
              value={audio.duckPercent}
              onChange={(v) => patch({ duckPercent: v })}
              suffix="%"
              hint="建議 20~35%，能清楚聽到語音又保留音樂氛圍"
            />
            <Slider label="音量變化速度（淡入淡出）" value={audio.fadeMs} min={0} max={2000} step={50} onChange={(v) => patch({ fadeMs: v })} suffix=" ms" hint="太快會有突兀感，太慢會聽不清楚語音" />
            <Toggle
              label="防止爆音保護"
              description="自動限制最大音量，避免突然的巨大聲響（強烈建議保持開啟）"
              checked={audio.limiterEnabled}
              onChange={(v) => patch({ limiterEnabled: v })}
            />
            <div className="rounded-xl border border-white/[0.07] bg-white/[0.03] p-3 text-[12px] leading-relaxed text-slate-400">
              所有音訊都由這台電腦輸出，因此 OBS 需要擷取「桌面音效」或「應用程式音效」才聽得到。
              若使用 TikTok LIVE Studio，請確認已開啟系統音效擷取。
            </div>
          </div>
        </Card>
      </div>

      <Modal
        open={wizardOpen}
        title="音訊測試精靈"
        onClose={() => {
          setWizardOpen(false);
          setWizardStep(0);
        }}
        footer={
          <div className="flex w-full justify-between">
            <Button onClick={() => setWizardStep((s) => Math.max(0, s - 1))} disabled={wizardStep === 0}>
              ← 上一步
            </Button>
            {wizardStep < WIZARD.length - 1 ? (
              <Button variant="primary" onClick={() => setWizardStep((s) => s + 1)}>
                下一步 →
              </Button>
            ) : (
              <Button variant="primary" onClick={() => setWizardOpen(false)}>
                完成
              </Button>
            )}
          </div>
        }
        wide
      >
        <div className="space-y-4">
          <div className="flex gap-1.5">
            {WIZARD.map((_, index) => (
              <span key={index} className={cx('h-1 flex-1 rounded-full', index <= wizardStep ? 'bg-brand-400' : 'bg-white/10')} />
            ))}
          </div>
          <h4 className="text-[15px] font-semibold text-slate-100">{WIZARD[wizardStep]!.title}</h4>
          <p className="text-[13px] leading-relaxed text-slate-400">{WIZARD[wizardStep]!.description}</p>
          <Steps steps={WIZARD[wizardStep]!.steps} />
          {WIZARD[wizardStep]!.action && (
            <Button variant="primary" onClick={() => void WIZARD[wizardStep]!.action?.()}>
              {WIZARD[wizardStep]!.actionLabel}
            </Button>
          )}
        </div>
      </Modal>
    </div>
  );
}

const WIZARD: Array<{ title: string; description: string; steps: string[]; action?: () => Promise<unknown>; actionLabel?: string }> = [
  {
    title: '第 1 步：確認你自己聽得到',
    description: '先確認這台電腦能正常發出聲音，再處理直播端。',
    steps: ['把系統音量調整到 50% 以上', '按下面的按鈕播放測試語音', '確定你聽得到聲音後再前往下一步'],
    action: () => apiPost('/api/tts/test', { text: '如果你聽到這句話，表示電腦的聲音輸出正常' }),
    actionLabel: '播放測試語音'
  },
  {
    title: '第 2 步：確認 OBS 有擷取到聲音',
    description: '很多人「自己聽得到、觀眾聽不到」，都是因為 OBS 沒有擷取桌面音效。',
    steps: ['在 OBS 的「音效混音器」查看是否有「桌面音效」', '若沒有：按「＋ → 音訊輸出擷取」新增', '播放測試語音，確認 OBS 的音量表有跳動'],
    action: () => apiPost('/api/tts/test', { text: '請觀察 OBS 的音效混音器，音量表應該會跟著跳動' }),
    actionLabel: '播放並觀察音量表'
  },
  {
    title: '第 3 步：避免聲音重複或回音',
    description: '如果你聽到兩次聲音，通常是同時擷取了「桌面音效」與「應用程式音效」。',
    steps: ['只保留一種系統音效擷取來源', '確認沒有其他程式（例如另一個直播軟體）同時在播音', '戴耳機測試最容易察覺回音']
  },
  {
    title: '第 4 步：平衡音樂與語音',
    description: '調整到「音樂清楚但不蓋住語音」最理想。',
    steps: ['把音樂音量設為 60~75%', '語音播放時音樂降到 25~35%', '按下面按鈕聽一次閃避效果，覺得太小聲或太大聲就回來微調'],
    action: () => apiPost('/api/tts/test', { text: '這是平衡測試，你應該會聽到音樂先變小，說話結束後音樂再恢復' }),
    actionLabel: '播放平衡測試'
  }
];
