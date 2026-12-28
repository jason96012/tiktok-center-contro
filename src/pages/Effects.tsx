import React, { useRef, useState } from 'react';
import { useStore } from '../lib/store.js';
import { apiPost, uploadAsset } from '../lib/api.js';
import { Button, Card, EmptyState, Field, PageHeader, Select, Slider, Tag, Toggle } from '../components/ui.js';
import { EFFECT_GROUPS, type AnimationRule, type AnimationTrigger, type EffectProfile } from '@shared/types.js';

const TRIGGERS: Array<{ value: AnimationTrigger; label: string }> = [
  { value: 'member', label: '一般觀眾進場' },
  { value: 'vip_member', label: 'VIP 進場' },
  { value: 'gift', label: '送禮' },
  { value: 'follow', label: '追蹤' },
  { value: 'share', label: '分享直播' },
  { value: 'subscribe', label: '訂閱' },
  { value: 'like', label: '按讚' }
];

const POSITIONS: Array<{ value: AnimationRule['position']; label: string }> = [
  { value: 'fullscreen', label: '全畫面' },
  { value: 'top', label: '上方' },
  { value: 'center', label: '中央' },
  { value: 'bottom', label: '下方' },
  { value: 'top-left', label: '左上' },
  { value: 'top-right', label: '右上' },
  { value: 'bottom-left', label: '左下' },
  { value: 'bottom-right', label: '右下' }
];

export default function EffectsPage(): JSX.Element {
  const { settings, assets, patchSettings, toast } = useStore();
  const [dragging, setDragging] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const rules = settings?.animations ?? [];
  const sounds = assets.filter((asset) => asset.kind === 'audio');
  const soundOptions = [{ value: 'builtin', label: '對應的內建音效' }, { value: 'none', label: '不播放音效' },
    ...sounds.map((asset) => ({ value: asset.id, label: asset.name }))];

  const upload = async (files: FileList | File[]): Promise<void> => {
    for (const file of Array.from(files)) {
      const result = await uploadAsset(file);
      if (result.ok) {
        toast({ kind: 'ok', title: `已加入素材：${file.name}` });
        await useStore.getState().refreshAssets();
      } else {
        toast({
          kind: 'error',
          title: result.code === 'E_ASSET_TOO_LARGE' ? '檔案太大（上限 60 MB）' : '不支援這種檔案格式',
          steps: result.code === 'E_ASSET_TOO_LARGE' ? ['請先壓縮或縮短影片長度'] : ['支援 MP4、WebM、GIF、PNG、JPG、MP3、WAV、OGG、Lottie JSON']
        });
      }
    }
  };

  const saveRules = async (next: AnimationRule[]): Promise<void> => {
    await patchSettings({ animations: next });
  };

  const addRule = async (trigger: AnimationTrigger): Promise<void> => {
    const rule: AnimationRule = {
      id: `rule-${Date.now().toString(36)}`,
      name: TRIGGERS.find((t) => t.value === trigger)?.label ?? '新動畫',
      enabled: true,
      trigger,
      matchViewer: '',
      matchGift: '',
      minGiftCount: 1,
      assetId: '',
      position: trigger === 'member' ? 'top' : 'center',
      scale: 100,
      durationSec: 4,
      volume: 70,
      cooldownSec: 10,
      priority: 50
    };
    await saveRules([...rules, rule]);
    setEditing(rule.id);
  };

  const updateRule = async (id: string, patch: Partial<AnimationRule>): Promise<void> => {
    await saveRules(rules.map((rule) => (rule.id === id ? { ...rule, ...patch } : rule)));
  };

  return (
    <div>
      <PageHeader
        title="動畫特效管理"
        description="拖曳上傳素材，指定觸發條件、位置、大小與冷卻時間。不需要開播就能即時預覽。系統會自動排隊、去重、逾時清理，避免動畫重疊卡死。"
        actions={
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => void apiPost('/api/animation/trigger', { trigger: 'member' })}>
              預覽進場動畫
            </Button>
            <Button size="sm" onClick={() => void apiPost('/api/animation/trigger', { trigger: 'gift' })}>
              預覽送禮特效
            </Button>
            <Button size="sm" onClick={() => void apiPost('/api/animation/stop-test', {})}>立即停止測試</Button>
            <Button size="sm" variant="danger" onClick={() => void apiPost('/api/animation/clear', {})}>清除所有特效</Button>
            <Button size="sm" variant="primary" onClick={() => void addRule('member')}>
              ＋ 新增規則
            </Button>
          </div>
        }
      />

      {settings && <Card title="動畫、音效及語音">
        <div className="grid gap-4 lg:grid-cols-3">
          {EFFECT_GROUPS.map((group) => {
            const profile = settings.effects[group];
            const update = (patch: Partial<EffectProfile>) => void patchSettings({ effects: { [group]: patch } });
            return <div key={group} className="space-y-2">
              <h3 className="font-medium">{TRIGGERS.find((entry) => entry.value === group)?.label}</h3>
              <Toggle label="動畫" checked={profile.animation} onChange={(animation) => update({ animation })} />
              <Toggle label="音效" checked={profile.sound} onChange={(sound) => update({ sound })} />
              <Toggle label={group === 'gift' ? '感謝語音' : '歡迎語音'} checked={profile.voice} onChange={(voice) => update({ voice })} />
              <Select label="指定音效" value={profile.soundAsset} options={soundOptions} onChange={(soundAsset) => update({ soundAsset })} />
              <Slider label="音效音量" min={0} max={100} value={profile.volume} suffix="%" onChange={(volume) => update({ volume })} />
              <Slider label="最長音效時間" min={1} max={30} value={profile.maxSeconds} suffix=" 秒" onChange={(maxSeconds) => update({ maxSeconds })} />
              <div className="flex gap-2">
                <Button size="sm" onClick={async () => {
                  const result = await apiPost<{ ok: boolean; message: string }>('/api/effect/preview', { group });
                  toast({ kind: result.ok ? 'ok' : 'warn', title: result.message });
                }}>試聽音效</Button>
                <Button size="sm" onClick={() => update({ animation: true, sound: true, voice: true, soundAsset: 'builtin', volume: group === 'gift' ? 80 : group === 'vip_member' ? 70 : 60, maxSeconds: 5 })}>恢復這類預設</Button>
              </div>
            </div>;
          })}
        </div>
      </Card>}
      <div className="grid gap-6 lg:grid-cols-3">
        <Card title="素材庫" description="支援 MP4、WebM（透明背景）、GIF、PNG、JPG、MP3、WAV、OGG、Lottie JSON；單檔上限 60 MB" className="lg:col-span-1">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              if (e.dataTransfer.files.length) void upload(e.dataTransfer.files);
            }}
            className={`flex flex-col items-center gap-2 rounded-xl border-2 border-dashed px-4 py-8 text-center transition ${
              dragging ? 'border-brand-400/70 bg-brand-500/10' : 'border-white/10'
            }`}
          >
            <p className="text-[13px] font-medium text-slate-200">把檔案拖曳到這裡</p>
            <p className="text-[11.5px] text-slate-500">或按下面的按鈕選擇檔案</p>
            <Button size="sm" onClick={() => fileInput.current?.click()}>
              選擇檔案
            </Button>
            <input
              ref={fileInput}
              type="file"
              multiple
              className="hidden"
              accept=".mp4,.webm,.gif,.png,.jpg,.jpeg,.mp3,.wav,.ogg,.m4a,.json"
              onChange={(e) => {
                if (e.target.files?.length) void upload(e.target.files);
              }}
            />
          </div>

          <div className="mt-4 space-y-2">
            {assets.length === 0 ? (
              <EmptyState title="還沒有自訂素材" description="沒有素材也能使用內建原創動畫（光環、愛心、禮物爆裂等）" />
            ) : (
              assets.map((asset) => (
                <div key={asset.id} className="flex items-center gap-2 rounded-lg border border-white/[0.07] bg-white/[0.03] px-3 py-2">
                  <Tag tone="muted">{kindLabel(asset.kind)}</Tag>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[12.5px] text-slate-200">{asset.name}</p>
                    <p className="text-[11px] text-slate-500">{Math.round(asset.sizeBytes / 1024)} KB</p>
                  </div>
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={async () => {
                      await apiPost('/api/assets/remove', { id: asset.id });
                      await useStore.getState().refreshAssets();
                    }}
                  >
                    刪除
                  </Button>
                </div>
              ))
            )}
          </div>
        </Card>

        <Card title="觸發規則" description="同一事件只會播放優先權最高的一條規則" className="lg:col-span-2">
          {rules.length === 0 ? (
            <EmptyState
              title="尚未建立動畫規則"
              description="按右上角「新增規則」，或直接使用內建動畫：進場光環、VIP 皇冠、送禮爆裂、追蹤愛心。"
              action={
                <div className="mt-2 flex gap-2">
                  <Button size="sm" onClick={() => void addRule('member')}>建立進場動畫</Button>
                  <Button size="sm" onClick={() => void addRule('gift')}>建立送禮特效</Button>
                </div>
              }
            />
          ) : (
            <div className="space-y-2">
              {rules.map((rule) => (
                <div key={rule.id} className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Toggle
                      label=""
                      checked={rule.enabled}
                      onChange={(v) => void updateRule(rule.id, { enabled: v })}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="flex items-center gap-2 text-[13.5px] font-medium text-slate-100">
                        {rule.name}
                        <Tag tone="muted">{TRIGGERS.find((t) => t.value === rule.trigger)?.label}</Tag>
                        {!rule.assetId && <Tag tone="muted">內建動畫</Tag>}
                      </p>
                      <p className="text-[11.5px] text-slate-500">
                        {POSITIONS.find((p) => p.value === rule.position)?.label} · {rule.durationSec} 秒 · 音量 {rule.volume}% · 冷卻 {rule.cooldownSec} 秒
                        {rule.matchViewer ? ` · 只對 @${rule.matchViewer}` : ''}
                        {rule.matchGift ? ` · 只對禮物「${rule.matchGift}」` : ''}
                      </p>
                    </div>
                    <div className="flex gap-1.5">
                      <Button size="sm" onClick={() => void apiPost('/api/animation/trigger', { trigger: rule.trigger, ruleId: rule.id })}>
                        預覽
                      </Button>
                      <Button size="sm" onClick={() => setEditing(editing === rule.id ? null : rule.id)}>
                        {editing === rule.id ? '收起' : '編輯'}
                      </Button>
                      <Button size="sm" variant="danger" onClick={() => void saveRules(rules.filter((r) => r.id !== rule.id))}>
                        刪除
                      </Button>
                    </div>
                  </div>

                  {editing === rule.id && (
                    <div className="mt-3 grid gap-3 border-t border-white/[0.06] pt-3 sm:grid-cols-2">
                      <Field label="規則名稱">
                        <input className="input" value={rule.name} aria-label="規則名稱" onChange={(e) => void updateRule(rule.id, { name: e.target.value })} />
                      </Field>
                      <Select
                        label="播放素材"
                        value={rule.assetId}
                        onChange={(v) => void updateRule(rule.id, { assetId: v })}
                        options={[{ value: '', label: '內建動畫（不需素材）' }, ...assets.map((a) => ({ value: a.id, label: `${a.name}（${kindLabel(a.kind)}）` }))]}
                      />
                      <Select
                        label="播放位置"
                        value={rule.position}
                        onChange={(v) => void updateRule(rule.id, { position: v })}
                        options={POSITIONS}
                      />
                      <Select
                        label="觸發事件"
                        value={rule.trigger}
                        onChange={(v) => void updateRule(rule.id, { trigger: v })}
                        options={TRIGGERS}
                      />
                      <Field label="只對指定 TikTok 帳號（選填）">
                        <input
                          className="input"
                          value={rule.matchViewer}
                          placeholder="例如 vip_fan（不加 @）"
                          aria-label="指定帳號"
                          onChange={(e) => void updateRule(rule.id, { matchViewer: e.target.value })}
                        />
                      </Field>
                      <Field label="只對指定禮物（選填，輸入禮物名稱）">
                        <input
                          className="input"
                          value={rule.matchGift}
                          placeholder="例如 熊貓"
                          aria-label="指定禮物"
                          onChange={(e) => void updateRule(rule.id, { matchGift: e.target.value })}
                        />
                      </Field>
                      {rule.trigger === 'gift' && <Select label="這個禮物的音效" value={rule.soundAsset ?? ''}
                        options={[{ value: '', label: '沿用送禮設定' }, ...soundOptions]}
                        onChange={(soundAsset) => void updateRule(rule.id, { soundAsset })} />}
                      <Select
                        label="粉絲條件"
                        value={rule.followerOnly ?? 'any'}
                        options={[
                          { value: 'any', label: '不限（含未知身分）' },
                          { value: 'follower', label: '僅粉絲（未知不觸發）' },
                          { value: 'non_follower', label: '僅非粉絲（未知不觸發）' }
                        ]}
                        onChange={(followerOnly) => void updateRule(rule.id, { followerOnly: followerOnly as AnimationRule['followerOnly'] })}
                      />
                      {rule.trigger === 'gift' && (
                        <Select
                          label="連擊觸發模式"
                          value={rule.comboMode ?? 'any'}
                          options={[
                            { value: 'any', label: '不限' },
                            { value: 'repeat_end', label: '僅連擊結束時' },
                            { value: 'combo_only', label: '僅連擊進行中' }
                          ]}
                          onChange={(comboMode) => void updateRule(rule.id, { comboMode: comboMode as AnimationRule['comboMode'] })}
                        />
                      )}
                      <Field label="自訂顯示文字（可用 {nickname}）">
                        <input
                          className="input"
                          value={rule.customText ?? ''}
                          placeholder="例如：歡迎 {nickname} 來到直播間 🎉"
                          aria-label="自訂顯示文字"
                          onChange={(e) => void updateRule(rule.id, { customText: e.target.value })}
                        />
                      </Field>
                      <Slider label="播放時間" value={rule.durationSec} min={1} max={20} onChange={(v) => void updateRule(rule.id, { durationSec: v })} suffix=" 秒" />
                      <Slider label="動畫大小" value={rule.scale} min={20} max={150} onChange={(v) => void updateRule(rule.id, { scale: v })} suffix="%" />
                      {!EFFECT_GROUPS.some((group) => group === rule.trigger) && <Slider label="規則音效音量" value={rule.volume} min={0} max={100} onChange={(v) => void updateRule(rule.id, { volume: v })} suffix="%" />}
                      <Slider label="觸發冷卻" value={rule.cooldownSec} min={0} max={300} onChange={(v) => void updateRule(rule.id, { cooldownSec: v })} suffix=" 秒" hint="避免同一觀眾連續觸發" />
                      <Slider label="送禮數量門檻" value={rule.minGiftCount} min={0} max={100} onChange={(v) => void updateRule(rule.id, { minGiftCount: v })} suffix=" 個" />
                      {rule.trigger === 'gift' && <Slider label="單個禮物鑽石門檻" value={rule.minGiftDiamonds ?? 0} min={0} max={1000} onChange={(v) => void updateRule(rule.id, { minGiftDiamonds: v })} suffix=" 鑽" hint="0 = 不限；未知鑽石數不觸發" />}
                      {rule.trigger === 'gift' && <Slider label="累計禮物鑽石門檻" value={rule.minTotalDiamonds ?? 0} min={0} max={5000} step={10} onChange={(v) => void updateRule(rule.id, { minTotalDiamonds: v })} suffix=" 鑽" hint="單個鑽石 × 數量；未知鑽石數不觸發" />}
                      <Slider label="播放優先順序" value={rule.priority} min={0} max={100} onChange={(v) => void updateRule(rule.id, { priority: v })} hint="數字越大越優先" />
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}

function kindLabel(kind: string): string {
  switch (kind) {
    case 'video':
      return '影片';
    case 'image':
      return '圖片';
    case 'audio':
      return '音效';
    case 'lottie':
      return 'Lottie';
    default:
      return kind;
  }
}
