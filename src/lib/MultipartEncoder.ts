import PushStream from './PushStream.js';
import { byteStringToBytes, toUint8Array } from './bytes.js';
import { WritablePart, toReadablePart } from './parts.js';

const noop = () => {};

/**
 * Turns a stream of parts into multipart bytes.
 *
 * Sends each body chunk only when the reader asks for it, so a slow reader never causes buffering.
 * A failure on either side reaches the other side and the body being read.
 */
export default class MultipartEncoder {
  readonly output: PushStream<Uint8Array>;

  protected readonly boundary: string;

  protected isFirstPart = true;

  protected bodyReader: ReadableStreamDefaultReader<ArrayBufferView> | null = null;

  protected writableController: WritableStreamDefaultController | null = null;

  constructor(boundary: string) {
    this.boundary = boundary;
    this.output = new PushStream((reason) => this.handleReaderCancel(reason));
  }

  createWritable(): WritableStream<WritablePart> {
    return new WritableStream<WritablePart>({
      start: (controller) => this.attach(controller),
      write: (part) => this.guard(() => this.write(part)),
      close: () => this.guard(() => this.close()),
      abort: (reason) => this.fail(reason),
    });
  }

  /**
   * Keeps the writable's controller, and fails at once when the writable is aborted.
   *
   * A WritableStream calls the sink's abort() only after the write in flight settles,
   * and a write can wait on a part body for as long as that body stalls.
   */
  protected attach(controller: WritableStreamDefaultController) {
    this.writableController = controller;
    controller.signal?.addEventListener('abort', () => this.fail(controller.signal.reason));
  }

  protected async write(input: WritablePart) {
    const part = MultipartEncoder.toPart(input);
    // Take the body reader before anything waits, so a cancel at any point reaches the body.
    const reader = part.body.getReader();
    this.bodyReader = reader;
    try {
      const lines = [`${this.isFirstPart ? '' : '\r\n'}--${this.boundary}`];
      part.headers.forEach((value, key) => lines.push(`${key}: ${value}`));
      this.isFirstPart = false;
      // Header values are byte strings, so each character is written as one byte.
      await this.send(byteStringToBytes(`${lines.join('\r\n')}\r\n\r\n`));
      await this.sendBody(reader);
    } catch (err) {
      await reader.cancel(err).catch(noop);
      throw err;
    } finally {
      this.bodyReader = null;
    }
  }

  /**
   * Converts a written part. If the part is invalid, its body is cancelled, since nothing else will read it.
   */
  protected static toPart(input: WritablePart) {
    try {
      return toReadablePart(input);
    } catch (err) {
      if (input.body instanceof ReadableStream && !input.body.locked) {
        input.body.cancel(err).catch(noop);
      }
      throw err;
    }
  }

  protected async sendBody(reader: ReadableStreamDefaultReader<ArrayBufferView>) {
    for (let result = await reader.read(); !result.done; result = await reader.read()) {
      await this.send(toUint8Array(result.value));
    }
  }

  protected async close() {
    const closing = `${this.isFirstPart ? '' : '\r\n'}--${this.boundary}--\r\n`;
    await this.send(new TextEncoder().encode(closing));
    this.output.close();
  }

  protected async send(bytes: Uint8Array) {
    if (!await this.output.push(bytes)) {
      throw new Error('The encoded stream was cancelled.');
    }
  }

  protected async guard(action: () => Promise<void>) {
    try {
      await action();
    } catch (err) {
      this.fail(err);
      throw err;
    }
  }

  protected fail(reason: unknown) {
    this.output.error(reason);
    this.bodyReader?.cancel(reason).catch(noop);
  }

  protected handleReaderCancel(reason: unknown) {
    this.bodyReader?.cancel(reason).catch(noop);
    this.writableController?.error(reason);
  }
}
