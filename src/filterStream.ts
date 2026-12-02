import { ReadablePart, discardBody } from './lib/parts.js';

export type Filter = (part: ReadablePart) => boolean | Promise<boolean>;

/**
 * Keeps the parts for which `filter` returns true, and discards the bodies of the rest.
 */
export default function filterStream(filter: Filter) {
  return new TransformStream<ReadablePart, ReadablePart>({
    async transform(part, controller) {
      if (await filter(part)) {
        controller.enqueue(part);
        return;
      }
      await discardBody(part);
    },
  });
}
