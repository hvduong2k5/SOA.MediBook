import type { SseFrame } from './sseTypes';

/**
 * Parse a raw SSE chunk (UTF-8 text) into frames.
 * Handles partial chunks by returning leftover text and normalizes CRLF.
 *
 * SSE wire format:
 *   event: <name>\n
 *   data: <json>\n
 *   id: <id>\n
 *   retry: <ms>\n
 *   : <comment>\n
 *   \n   <- blank line = end of frame
 */
export function parseSseChunk(
  buffer: string,
  chunk: string,
): { frames: SseFrame[]; leftover: string } {
  const normalized = (buffer + chunk).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const rawFrames = normalized.split('\n\n');
  // Last segment may be incomplete until the next chunk arrives
  const leftover = rawFrames.pop() ?? '';

  const frames: SseFrame[] = [];

  for (const raw of rawFrames) {
    if (!raw.trim()) continue;

    let event = '';
    let data = '';
    let id: string | undefined;
    let retry: number | undefined;
    let hasField = false;

    for (const line of raw.split('\n')) {
      if (line.startsWith(':')) continue; // comment / heartbeat
      const colonIdx = line.indexOf(':');
      if (colonIdx === -1) continue;
      hasField = true;
      const field = line.slice(0, colonIdx).trim();
      const value = line.slice(colonIdx + 1).trimStart();

      switch (field) {
        case 'event':
          event = value;
          break;
        case 'data':
          data += (data ? '\n' : '') + value;
          break;
        case 'id':
          id = value;
          break;
        case 'retry': {
          const n = Number(value);
          if (Number.isFinite(n) && n >= 0) retry = n;
          break;
        }
      }
    }

    if (hasField && (event || data || id !== undefined || retry !== undefined)) {
      frames.push({ event, data, id, retry });
    }
  }

  return { frames, leftover };
}
