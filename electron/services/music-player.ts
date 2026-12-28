import type { PearPlaybackState } from './pear-player.js';
import { pearManager } from './pear-manager.js';

export interface PlayerAdapter {
  prepare(videoId: string, signal: AbortSignal): Promise<boolean>;
  state(): Promise<PearPlaybackState>;
  play(): Promise<boolean>;
  pause(): Promise<boolean>;
  volume(percent: number): Promise<boolean>;
}

export const externalPlayer: PlayerAdapter = {
  async prepare(videoId, signal) {
    if (signal.aborted) return false;
    const adapter = pearManager.adapter;
    if (await adapter.setVolume(0) && await adapter.selectVideo(videoId, signal)) return true;
    return !signal.aborted && pearManager.openVideo(videoId, signal);
  },
  state: () => pearManager.adapter.getState(),
  play: () => pearManager.adapter.play(),
  pause: () => pearManager.adapter.pause(),
  volume: (value) => pearManager.adapter.setVolume(value)
};
