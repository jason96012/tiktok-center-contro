import { songQueue } from './queue.js';
import type { QueueItem } from '../../shared/types.js';

/** 讓其他服務不需要直接依賴佇列實作 */
export function songsSnapshot(): { items: QueueItem[]; current: QueueItem | null; history: QueueItem[] } {
  const snapshot = songQueue.snapshot();
  return { items: snapshot.items, current: snapshot.current, history: snapshot.history };
}
