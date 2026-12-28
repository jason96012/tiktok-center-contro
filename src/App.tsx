import React, { useEffect, useMemo } from 'react';
import { useStore } from './lib/store.js';
import { isDesktop } from './lib/api.js';
import { Button, cx, StateChip, StatusChip } from './components/ui.js';
import HomePage from './pages/Home.js';
import EventsPage from './pages/Events.js';
import PlayerPage from './pages/Player.js';
import QueuePage from './pages/Queue.js';
import SongPermissionsPage from './pages/SongPermissions.js';
import VoicePage from './pages/Voice.js';
import EffectsPage from './pages/Effects.js';
import AudiencePage from './pages/Audience.js';
import OverlaysPage from './pages/Overlays.js';
import AudioPage from './pages/Audio.js';
import SettingsPage from './pages/Settings.js';
import UpdatesPage from './pages/Updates.js';
import DiagnosticsPage from './pages/Diagnostics.js';
import TestCenterPage from './pages/TestCenter.js';
import HelpPage from './pages/Help.js';
import WizardPage from './pages/Wizard.js';

interface NavItem {
  key: string;
  label: string;
  icon: string;
  description: string;
  advanced?: boolean;
  group: '主要' | '功能' | '系統';
}

const NAV: NavItem[] = [
  { key: 'home', label: '首頁控制台', icon: '◎', description: '開播、狀態總覽', group: '主要' },
  { key: 'events', label: '即時直播事件', icon: '≡', description: '進場、留言、送禮即時動態', group: '主要' },
  { key: 'player', label: '音樂播放器', icon: '▶', description: '播放、暫停、音量', group: '功能' },
  { key: 'queue', label: '點歌佇列', icon: '☰', description: '審核、排序、優先點歌', group: '功能' },
  { key: 'songPermissions', label: '點歌權限與規則', icon: '🛡', description: '身分矩陣、指令、送禮解鎖', group: '功能' },
  { key: 'voice', label: '語音朗讀', icon: '⚑', description: 'Google 小姐語音與句型', group: '功能' },
  { key: 'effects', label: '動畫特效管理', icon: '✦', description: '進場動畫、送禮特效', group: '功能' },
  { key: 'audience', label: 'VIP 與名單', icon: '★', description: 'VIP、管理員、黑名單', group: '功能' },
  { key: 'overlays', label: '直播圖層管理', icon: '▤', description: 'OBS / LIVE Studio 圖層', group: '功能' },
  { key: 'audio', label: '音訊控制中心', icon: '♬', description: '音量、閃避、測試精靈', group: '功能' },
  { key: 'settings', label: '系統設定', icon: '⚙', description: '帳號、金鑰、外觀', group: '系統' },
  { key: 'updates', label: '軟體更新', icon: '↻', description: '版本檢查、更新通道', group: '系統' },
  { key: 'selftest', label: '測試中心', icon: '✓', description: '一鍵測試全部功能', group: '系統', advanced: false },
  { key: 'diagnostics', label: '診斷與修復', icon: '⛑', description: '一鍵檢查與修復', group: '系統', advanced: true },
  { key: 'help', label: '使用說明', icon: '?', description: '圖文教學與常見問題', group: '系統' }
];

const PAGES: Record<string, React.ComponentType> = {
  home: HomePage,
  events: EventsPage,
  player: PlayerPage,
  queue: QueuePage,
  songPermissions: SongPermissionsPage,
  voice: VoicePage,
  effects: EffectsPage,
  audience: AudiencePage,
  overlays: OverlaysPage,
  audio: AudioPage,
  settings: SettingsPage,
  updates: UpdatesPage,
  selftest: TestCenterPage,
  diagnostics: DiagnosticsPage,
  help: HelpPage
};

export default function App(): JSX.Element {
  const { init, ready, loading, route, settings, status, patchSettings, toasts, dismissToast, connected } = useStore();

  useEffect(() => {
    void init();
  }, [init]);

  // 深淺色 + 減少動畫：套用到 html 標籤
  useEffect(() => {
    const html = document.documentElement;
    html.classList.toggle('light', settings?.theme === 'light');
    html.classList.toggle('dark', settings?.theme !== 'light');
    document.body.classList.toggle('reduce-motion', Boolean(settings?.reduceMotion));
  }, [settings?.theme, settings?.reduceMotion]);

  const simpleMode = settings?.simpleMode ?? true;
  const grouped = useMemo(() => {
    const visible = simpleMode ? NAV.filter((item) => !item.advanced) : NAV;
    return {
      主要: visible.filter((i) => i.group === '主要'),
      功能: visible.filter((i) => i.group === '功能'),
      系統: visible.filter((i) => i.group === '系統')
    };
  }, [simpleMode]);

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <div className="h-10 w-10 animate-spin rounded-full border-2 border-white/10 border-t-brand-400" />
          <p className="text-sm text-slate-400">正在載入直播助手…</p>
        </div>
      </div>
    );
  }

  // 首次啟動精靈：尚未完成設定時，強制走引導流程
  if (ready && settings && !settings.wizardCompleted) {
    return (
      <>
        <WizardPage />
        <Toasts toasts={toasts} dismiss={dismissToast} />
      </>
    );
  }

  const Page = PAGES[route] ?? HomePage;

  return (
    <div className="relative flex h-full overflow-hidden">
      <GlowBackground />

      {/* Sidebar */}
      <aside className="relative z-10 flex w-[248px] shrink-0 flex-col border-r border-white/[0.06] bg-ink-900/70 backdrop-blur-xl">
        <div className="flex items-center gap-2.5 px-5 py-5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-brand-400 to-brand-600 text-base font-black text-white shadow-glow">
            ♪
          </div>
          <div className="leading-tight">
            <p className="text-[13.5px] font-bold text-slate-100">智慧直播助手</p>
            <p className="text-[11px] text-slate-500">TikTok LIVE</p>
          </div>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 pb-4">
          {(['主要', '功能', '系統'] as const).map((group) => (
            <div key={group} className="mb-4">
              <p className="mb-1.5 px-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500">{group}</p>
              <div className="space-y-0.5">
                {grouped[group].map((item) => {
                  const active = route === item.key || (route === '' && item.key === 'home');
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => useStore.getState().navigate(item.key)}
                      aria-current={active ? 'page' : undefined}
                      className={cx(
                        'group flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition',
                        active ? 'bg-brand-500/15 text-slate-50 ring-1 ring-inset ring-brand-400/30' : 'text-slate-400 hover:bg-white/[0.05] hover:text-slate-200'
                      )}
                    >
                      <span className={cx('w-4 text-center text-[13px]', active ? 'text-brand-300' : 'text-slate-500')}>{item.icon}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] font-medium">{item.label}</span>
                        <span className="block truncate text-[11px] text-slate-500">{item.description}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        <div className="border-t border-white/[0.06] p-3">
          <div className="flex items-center justify-between gap-2 rounded-xl bg-white/[0.04] px-3 py-2">
            <div>
              <p className="text-[12px] font-medium text-slate-300">{simpleMode ? '簡易模式' : '進階模式'}</p>
              <p className="text-[11px] text-slate-500">只顯示需要的功能</p>
            </div>
            <button
              type="button"
              className="rounded-lg border border-white/10 px-2 py-1 text-[11px] text-slate-200 hover:bg-white/10"
              onClick={() => void patchSettings({ simpleMode: !simpleMode })}
            >
              切換
            </button>
          </div>
        </div>
      </aside>

      {/* 主要內容 */}
      <div className="relative z-10 flex min-w-0 flex-1 flex-col">
        <header className="flex h-16 shrink-0 items-center justify-between gap-4 border-b border-white/[0.06] bg-ink-900/50 px-6 backdrop-blur-xl">
          <div className="flex flex-wrap items-center gap-2">
            <StateChip state8={status?.serviceStates?.tiktok?.state8} fallbackHealth={status?.tiktok.health} label="TikTok" evidence={status?.serviceStates?.tiktok?.evidence ?? status?.tiktok.detail} />
            <StateChip state8={status?.serviceStates?.youtube?.state8} fallbackHealth={status?.youtube.health} label="點歌" evidence={status?.serviceStates?.youtube?.evidence ?? status?.youtube.detail} />
            <StateChip state8={status?.serviceStates?.tts?.state8} fallbackHealth={status?.tts.health} label="語音" evidence={status?.serviceStates?.tts?.evidence ?? status?.tts.detail} />
            <StateChip state8={status?.serviceStates?.overlays?.state8} fallbackHealth={status?.overlays.health} label="圖層" evidence={status?.serviceStates?.overlays?.evidence ?? status?.overlays.detail} />
            <StateChip state8={status?.serviceStates?.audio?.state8} fallbackHealth={status?.audio.health} label="音訊" evidence={status?.serviceStates?.audio?.evidence ?? status?.audio.detail} />
            <span className={cx('chip', connected ? 'border-mint/30 bg-mint/10 text-mint' : 'border-coral/30 bg-coral/10 text-coral')}>
              <span className={cx('inline-block h-2 w-2 rounded-full', connected ? 'bg-mint' : 'bg-coral')} />
              {connected ? '控制台連線正常' : '控制台重新連線中'}
            </span>
          </div>
          <div className="flex items-center gap-2">
            {isDesktop() ? (
              <span className="text-[11.5px] text-slate-500">桌面版</span>
            ) : (
              <span className="text-[11.5px] text-slate-500">預覽模式</span>
            )}
            <Button
              size="sm"
              onClick={() => void patchSettings({ theme: settings?.theme === 'dark' ? 'light' : 'dark' })}
              aria-label="切換深色或淺色模式"
            >
              {settings?.theme === 'dark' ? '淺色模式' : '深色模式'}
            </Button>
          </div>
        </header>

        <main className="flex-1 overflow-y-auto px-6 py-6">
          <div className="mx-auto max-w-[1240px]">
            <Page />
          </div>
        </main>
      </div>

      <Toasts toasts={toasts} dismiss={dismissToast} />
    </div>
  );
}

function GlowBackground(): JSX.Element {
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
      <div className="absolute -left-40 -top-40 h-[520px] w-[520px] rounded-full bg-brand-600/20 blur-[120px] animate-drift" />
      <div className="absolute -bottom-52 right-[-120px] h-[560px] w-[560px] rounded-full bg-mint/10 blur-[130px] animate-drift" style={{ animationDelay: '-6s' }} />
      <div className="absolute left-1/2 top-1/3 h-[380px] w-[380px] rounded-full bg-brand-400/[0.07] blur-[100px]" />
    </div>
  );
}

function Toasts({ toasts, dismiss }: { toasts: Array<{ id: string; kind: string; title: string; detail?: string; steps?: string[] }>; dismiss: (id: string) => void }): JSX.Element {
  return (
    <div className="pointer-events-none fixed bottom-5 right-5 z-[60] flex w-[360px] flex-col gap-2">
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className={cx(
            'pointer-events-auto animate-fadeUp rounded-xl border p-3.5 shadow-panel backdrop-blur-xl',
            toast.kind === 'error' && 'border-coral/40 bg-[#2a1219]/95',
            toast.kind === 'warn' && 'border-amber/40 bg-[#2a2112]/95',
            toast.kind === 'ok' && 'border-mint/40 bg-[#0f2420]/95',
            toast.kind === 'info' && 'border-white/10 bg-ink-800/95'
          )}
          role="status"
        >
          <div className="flex items-start justify-between gap-2">
            <p className="text-[13px] font-semibold text-slate-100">{toast.title}</p>
            <button type="button" className="text-slate-500 hover:text-slate-200" onClick={() => dismiss(toast.id)} aria-label="關閉通知">
              ✕
            </button>
          </div>
          {toast.detail && <p className="mt-1 text-[12px] leading-relaxed text-slate-400">{toast.detail}</p>}
          {toast.steps && (
            <ul className="mt-1.5 space-y-1">
              {toast.steps.map((step, index) => (
                <li key={index} className="text-[12px] text-slate-300">
                  · {step}
                </li>
              ))}
            </ul>
          )}
        </div>
      ))}
    </div>
  );
}
