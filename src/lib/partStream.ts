import PushStream from './PushStream.js';
import { ReadablePart, discardBody } from './parts.js';

export type PartStream = {
  readable: ReadableStream<ReadablePart>,
  writable: WritableStream<ReadablePart>,
};

export type SendPart = (part: ReadablePart) => Promise<void>;

/**
 * Runs one step of the writable side. On failure, discards the body of the part being handled and errors the readable side.
 */
async function guard(output: PushStream<ReadablePart>, action: () => Promise<void>, part?: ReadablePart) {
  try {
    await action();
  } catch (err) {
    if (part) {
      await discardBody(part);
    }
    output.error(err);
    throw err;
  }
}

/**
 * Builds a stream pair that hands parts on one at a time, with no queue between its two sides.
 *
 * A `TransformStream` queues a part that its reader has not asked for yet. A pipe that is cancelled drops that part,
 * so the part's body stays open and the decoder upstream waits on it forever.
 * Here a part moves on only when the reader asks for it. A part that cannot move on has its body discarded.
 */
export default function partStream(
  transform: (part: ReadablePart, send: SendPart) => Promise<void>,
  flush?: (send: SendPart) => Promise<void>,
): PartStream {
  let writableController: WritableStreamDefaultController | null = null;
  const output = new PushStream<ReadablePart>((reason) => writableController?.error(reason));

  const send: SendPart = async (part) => {
    if (!await output.push(part)) {
      await discardBody(part);
      throw new Error('The parts stream was cancelled.');
    }
  };

  const writable = new WritableStream<ReadablePart>({
    start(controller) {
      writableController = controller;
      // abort() waits for the write in flight, and a write can wait on the reader, so listen for the abort itself.
      controller.signal?.addEventListener('abort', () => output.error(controller.signal.reason));
    },
    write: (part) => guard(output, () => transform(part, send), part),
    close: () => guard(output, async () => {
      await flush?.(send);
      output.close();
    }),
  });

  return { readable: output.readable, writable };
}
