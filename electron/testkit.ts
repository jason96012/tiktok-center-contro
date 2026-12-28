/**
 * 測試工具箱：把可獨立測試的服務匯出成一個 bundle，
 * 讓 node:test 可以直接對「正式程式碼」做單元測試，而不是測試另一份複製品。
 */
export { bus, makeEventId } from './services/bus.js';
export { SongQueue } from './services/queue.js';
export { AnimationEngine, builtinForTrigger } from './services/animations.js';
export { TtsService, tts } from './services/tts.js';
export { AudioRouter } from './services/audio.js';
export { handleCommentCommand, parseCommand, shouldReadAloud } from './services/commands.js';
export { readJson, writeJsonAtomic, deepMerge, backupList, injectStoreFault, clearStoreFault } from './services/store.js';
export { settings } from './services/settings.js';
export { songQueue } from './services/queue.js';
export { logger } from './services/logger.js';
export * as paths from './services/paths.js';
export { CircuitBreaker, withRetry } from './services/retry.js';
export * from '../shared/sanitize.js';
export * from '../shared/errors.js';
export { createDefaultSettings, SETTINGS_SCHEMA_VERSION } from '../shared/defaults.js';
export { TikTokConnectorAdapter } from './adapters/tiktok-connector.js';
export { runtime } from './services/runtime.js';
export { SongPermissionEngine } from './services/song-permissions.js';

export { PearPlayerAdapter } from './services/pear-player.js';
export { UpdateManager } from './services/updater.js';

export { downloadVerifiedArchive } from './services/pear-download.js';
