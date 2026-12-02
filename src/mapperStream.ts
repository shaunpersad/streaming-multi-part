import partStream, { PartStream } from './lib/partStream.js';
import {
  ReadablePart, WritablePart, discardBody, toReadablePart,
} from './lib/parts.js';

export type Mapper = (part: ReadablePart) => WritablePart | Promise<WritablePart>;

/**
 * Replaces each part with the part that `mapper` returns.
 *
 * If the returned part has a different body, and nothing has started reading the original body, the original body is discarded.
 */
export default function mapperStream(mapper: Mapper): PartStream {
  return partStream(async (part, send) => {
    const mapped = toReadablePart(await mapper(part));
    if (mapped.body !== part.body) {
      await discardBody(part);
    }
    await send(mapped);
  });
}
