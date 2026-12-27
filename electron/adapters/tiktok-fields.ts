type Fields = Record<string, unknown>;

export function readTikTokComment(data: Fields): string {
  for (const value of [data.content, data.comment]) {
    if (typeof value === 'string' && value.trim()) return value;
  }
  return '';
}

export function readTikTokViewerCount(data: Fields): number | undefined {
  for (const value of [data.viewerCount, data.viewer_count, data.total]) {
    if (typeof value !== 'number' && (typeof value !== 'string' || !/^\d+$/.test(value))) continue;
    const count = Number(value);
    if (Number.isSafeInteger(count) && count >= 0) return count;
  }
  return undefined;
}
