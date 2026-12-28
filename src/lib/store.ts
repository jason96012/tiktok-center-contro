import { create } from 'zustand';
import { apiGet, apiPost, websocketUrl } from './api.js';
import type {
  AppSettings,
  AssetRecord,
  DiagnosticsReport,
  LiveEvent,
  NowPlayingState,
  QueueItem,
  ServiceStatus
} from '@shared/types.js';
import type { VoiceOption } from '@shared/defaults.js';
import type { OverlayLink } from '../../electron/services/overlays.js';

export interface Toast {
  id: string;
  kind: 'ok' | 'warn' | 'error' | 'info';
  title: string;
  detail?: string;
  steps?: string[];
}

export interface Notification {
  id: string;
  kind: string;
  text: string;
  at: number;
}

interface Bootstrap {
  ok: boolean;
  version: string;
  settings: AppSettings;
  vault: Record<string, boolean>;
  status: ServiceStatus;
  nowPlaying: NowPlayingState;
  queue: { items: QueueItem[]; currentId: string | null; current: QueueItem | null; history: QueueItem[] };
  overlays: OverlayLink[];
  voices: VoiceOption[];
  assets: AssetRecord[];
  watchdog: { ticks: number; actions: string[]; memoryMb: number; stuckAnimations: number; staleVoices: number };
  events: LiveEvent[];
  notifications: Notification[];
  simulator: boolean;
}

interface StoreState {
  ready: boolean;
  loading: boolean;
  boot: Bootstrap | null;
  settings: AppSettings | null;
  status: ServiceStatus | null;
  nowPlaying: NowPlayingState | null;
  queue: Bootstrap['queue'];
  events: LiveEvent[];
  notifications: Notification[];
  assets: AssetRecord[];
  overlays: OverlayLink[];
  voices: VoiceOption[];
  vault: Record<string, boolean>;
  watchdog: Bootstrap['watchdog'] | null;
  connected: boolean;
  toasts: Toast[];
  diagnostics: DiagnosticsReport | null;
  route: string;

  init: () => Promise<void>;
  navigate: (route: string) => void;
  refresh: () => Promise<void>;
  patchSettings: (patch: unknown) => Promise<void>;
  startAssistant: () => Promise<void>;
  stopAssistant: () => Promise<void>;
  toast: (toast: Omit<Toast, 'id'>) => void;
  dismissToast: (id: string) => void;
  setDiagnostics: (report: DiagnosticsReport) => void;
  refreshAssets: () => Promise<void>;
  setAssets: (assets: AssetRecord[]) => void;
}

let socket: WebSocket | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

function currentRoute(): string {
  const hash = window.location.hash.replace(/^#\/?/, '');
  return hash || 'home';
}

export const useStore = create<StoreState>((set, get) => ({
  ready: false,
  loading: true,
  boot: null,
  settings: null,
  status: null,
  nowPlaying: null,
  queue: { items: [], currentId: null, current: null, history: [] },
  events: [],
  notifications: [],
  assets: [],
  overlays: [],
  voices: [],
  vault: {},
  watchdog: null,
  connected: false,
  toasts: [],
  diagnostics: null,
  route: currentRoute(),

  init: async () => {
    set({ loading: true });
    try {
      const boot = await apiGet<Bootstrap>('/api/bootstrap');
      set({
        boot,
        settings: boot.settings,
        status: boot.status,
        nowPlaying: boot.nowPlaying,
        queue: boot.queue,
        events: boot.events,
        notifications: boot.notifications,
        assets: boot.assets,
        overlays: boot.overlays,
        voices: boot.voices,
        vault: boot.vault,
        watchdog: boot.watchdog,
        ready: true,
        loading: false
      });
      connectSocket(set, get);
      window.addEventListener('hashchange', () => set({ route: currentRoute() }));
    } catch (err) {
      set({ loading: false });
      get().toast({
        kind: 'error',
        title: '無法連上本機服務',
        detail: String(err),
        steps: ['請關閉程式後重新開啟', '若持續發生，請執行安裝程式的「修復」']
      });
    }
  },

  navigate: (route) => {
    window.location.hash = route === 'home' ? '' : `/${route}`;
    set({ route });
  },

  refresh: async () => {
    const data = await apiGet<{ status: ServiceStatus; nowPlaying: NowPlayingState }>('/api/status');
    set({ status: data.status, nowPlaying: data.nowPlaying });
  },

  patchSettings: async (patch) => {
    try {
      const result = await apiPost<{ ok: boolean; settings: AppSettings }>('/api/settings', patch);
      set({ settings: result.settings });
    } catch (err) {
      get().toast({ kind: 'error', title: '設定儲存失敗', detail: String(err) });
    }
  },

  startAssistant: async () => {
    try {
      const result = await apiPost<{ ok: boolean; messages: string[] }>('/api/assistant/start');
      set({ status: (await apiGet<{ status: ServiceStatus }>('/api/status')).status });
      for (const message of result.messages ?? []) {
        get().toast({ kind: 'info', title: message });
      }
    } catch (err) {
      get().toast({
        kind: 'error',
        title: '啟動時發生問題',
        detail: String(err),
        steps: ['請確認網路正常', '到「診斷與修復中心」按「一鍵修復」']
      });
    }
  },

  stopAssistant: async () => {
    await apiPost('/api/assistant/stop');
    set({ status: (await apiGet<{ status: ServiceStatus }>('/api/status')).status });
    get().toast({ kind: 'info', title: '已停止直播助手' });
  },

  toast: (toast) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    // 同時最多顯示 3 則，避免一次大量事件時通知遮住整個畫面
    const kept = [...get().toasts, { ...toast, id }].slice(-3);
    set({ toasts: kept });
    setTimeout(() => get().dismissToast(id), toast.kind === 'error' ? 12000 : 6000);
  },

  dismissToast: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),

  setDiagnostics: (report) => set({ diagnostics: report }),

  refreshAssets: async () => {
    const data = await apiGet<{ ok: boolean } & Bootstrap>('/api/bootstrap');
    set({ assets: data.assets });
  },

  setAssets: (assets) => set({ assets })
}));

function connectSocket(set: (partial: Partial<StoreState>) => void, get: () => StoreState): void {
  if (socket) {
    socket.onclose = null;
    socket.onmessage = null;
    socket.close();
  }
  try {
    socket = new WebSocket(websocketUrl('ui'));
  } catch {
    return;
  }

  socket.onopen = () => set({ connected: true });

  socket.onmessage = (raw) => {
    let message: { type?: string; data?: unknown };
    try {
      message = JSON.parse(String(raw.data)) as { type?: string; data?: unknown };
    } catch {
      return;
    }
    const state = get();
    switch (message.type) {
      case 'status':
        set({ status: message.data as ServiceStatus });
        break;
      case 'events.snapshot':
        set({ events: message.data as LiveEvent[] });
        break;
      case 'queue.snapshot':
        set({ queue: message.data as StoreState['queue'] });
        break;
      case 'event': {
        const event = message.data as LiveEvent;
        const events = [...state.events.filter((existing) => existing.id !== event.id), event].slice(-200);
        set({ events });
        break;
      }
      case 'nowplaying':
        set({ nowPlaying: message.data as NowPlayingState });
        break;
      case 'queue.changed':
      case 'queue.pending':
        void refreshQueue(set);
        break;
      case 'settings':
        set({ settings: message.data as AppSettings });
        break;
      case 'notification': {
        const item = message.data as Notification;
        set({ notifications: [...state.notifications, item].slice(-20) });
        if (item.kind !== '指令回應') {
          state.toast({ kind: 'info', title: item.text, detail: item.kind });
        }
        break;
      }
      case 'animation.preview':
      case 'animation':
        break;
      default:
        break;
    }
  };

  socket.onclose = () => {
    set({ connected: false });
    if (reconnectTimer) clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(() => connectSocket(set, get), 3000);
  };
}

async function refreshQueue(set: (partial: Partial<StoreState>) => void): Promise<void> {
  try {
    const data = await apiGet<{ ok: boolean; queue: StoreState['queue'] }>('/api/queue');
    set({ queue: data.queue });
  } catch {
    /* noop */
  }
}
