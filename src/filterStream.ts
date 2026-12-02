import partStream, { PartStream } from './lib/partStream.js';
import { ReadablePart, discardBody } from './lib/parts.js';

export type Filter = (part: ReadablePart) => boolean | Promise<boolean>;

/**
 * Keeps the parts for which `filter` returns true, and discards the bodies of the rest.
 */
export default function filterStream(filter: Filter): PartStream {
  return partStream(async (part, send) => {
    if (await filter(part)) {
      await send(part);
      return;
    }
    await discardBody(part);
  });
}
