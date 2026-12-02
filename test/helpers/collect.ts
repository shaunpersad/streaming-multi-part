import { ReadablePart, streamToString } from '../../src';

export type CollectedPart = { name: string, body: string };

/**
 * Reads every part and its body in order, the way a typical consumer does.
 */
export async function collectParts(stream: ReadableStream<ReadablePart>): Promise<CollectedPart[]> {
  const parts: CollectedPart[] = [];
  for await (const part of stream) {
    parts.push({ name: part.name, body: await streamToString(part.body) });
  }
  return parts;
}

/**
 * Builds a multipart body with one form field per entry.
 */
export function buildMultipart(boundary: string, fields: CollectedPart[]): string {
  const parts = fields.map(({ name, body }) => `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${body}\r\n`);
  return `${parts.join('')}--${boundary}--\r\n`;
}

/**
 * Streams bytes in chunks of a fixed size, and records how many bytes were pulled and whether it was cancelled.
 */
export function trackedSource(input: string, chunkSize: number) {
  const bytes = new TextEncoder().encode(input);
  const stats = { pulled: 0, cancelled: false };
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      const chunk = bytes.slice(stats.pulled, stats.pulled + chunkSize);
      stats.pulled += chunk.length;
      if (chunk.length > 0) controller.enqueue(chunk);
      if (stats.pulled >= bytes.length) controller.close();
    },
    cancel() {
      stats.cancelled = true;
    },
  }, { highWaterMark: 0 });
  return { stream, stats };
}

export const tick = (ms = 50) => new Promise((resolve) => {
  setTimeout(resolve, ms);
});
