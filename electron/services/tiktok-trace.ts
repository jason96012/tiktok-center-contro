import { logger } from './logger.js';
import { settings } from './settings.js';

export function traceTikTok(stage: string, eventType: string): void {
  if (settings.get().tiktok.eventDiagnostics) {
    logger.info('tiktok-event', `${stage} ${eventType}`);
  }
}
