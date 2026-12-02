import partStream, { PartStream } from './lib/partStream.js';
import { WritablePart, toReadablePart } from './lib/parts.js';

export type ToAppend = WritablePart[] | WritablePart | null | undefined;

export type Appender = (written: string[]) => ToAppend | Promise<ToAppend>;

/**
 * Passes every part through, then adds the parts that `appender` returns.
 */
export default function appendStream(appender: Appender): PartStream {
  const written: string[] = [];
  return partStream(async (part, send) => {
    written.push(part.name);
    await send(part);
  }, async (send) => {
    const toAppend = await appender(written);
    const parts = toAppend ? [toAppend].flat() : [];
    for (const part of parts) {
      await send(toReadablePart(part));
    }
  });
}
