import PushStream from './PushStream.js';
import Searcher, { SearchResult } from './Searcher.js';
import { decodeAttributes } from './attributes.js';
import { byteStringToText, concatBytes, toUint8Array } from './bytes.js';
import parseHeaderBlock from './headers.js';
import { ReadablePart } from './parts.js';

export type MultipartDecoderOptions = {
  /** The largest header block allowed for one part, in bytes. Defaults to 16 KiB. */
  maxPartHeaderSize?: number,
  /** The largest body allowed for one part, in bytes. Defaults to 100 MiB. */
  maxPartBodySize?: number,
  /** The largest input allowed in total, in bytes. Defaults to 1 GiB. */
  maxTotalSize?: number,
  /** The most parts allowed. Defaults to no limit. */
  maxNumParts?: number,
};

enum State {
  Preamble,
  AfterDelimiter,
  Headers,
  Body,
  End,
}

enum Verdict {
  Pending,
  NextPart,
  Close,
  NotADelimiter,
}

const CR = 0x0d;
const LF = 0x0a;
const DASH = 0x2d;
const isPadding = (byte: number) => byte === 0x20 || byte === 0x09;

/**
 * Decides what the bytes after a delimiter mean.
 *
 * RFC 2046 allows spaces and tabs after the delimiter, then a line break for the next part,
 * or `--` for the end. Anything else means the matched bytes belong to the current body.
 */
function classify(tail: number[], byte: number): Verdict {
  if (tail[0] === DASH) {
    return byte === DASH ? Verdict.Close : Verdict.NotADelimiter;
  }
  if (tail[tail.length - 1] === CR) {
    return byte === LF ? Verdict.NextPart : Verdict.NotADelimiter;
  }
  if (byte === CR || isPadding(byte) || (byte === DASH && tail.length === 0)) {
    return Verdict.Pending;
  }
  return Verdict.NotADelimiter;
}

/**
 * Checks whether a header block has ended: either it is one empty line, or it ends with an empty line.
 */
function isHeaderBlockComplete(bytes: number[]): boolean {
  const { length } = bytes;
  const endsWithLineBreak = bytes[length - 2] === CR && bytes[length - 1] === LF;
  return endsWithLineBreak && (length === 2 || (bytes[length - 4] === CR && bytes[length - 3] === LF));
}

/**
 * Turns multipart bytes into a stream of parts, each with its own body stream.
 *
 * The parts stream and each body stream wait only on their own reader.
 * A reader of a body never waits on a reader of the parts stream, which is what prevents deadlock in chained pipelines.
 * Every failure reaches the open body as well as the parts stream, so no reader is left waiting.
 */
export default class MultipartDecoder {
  readonly parts: PushStream<ReadablePart>;

  protected readonly delimiter: Uint8Array;

  protected readonly searcher: Searcher;

  protected readonly maxPartHeaderSize: number;

  protected readonly maxPartBodySize: number;

  protected readonly maxTotalSize: number;

  protected readonly maxNumParts: number;

  protected state = State.Preamble;

  /** The state to return to when bytes that matched the delimiter turn out to be data. */
  protected resumeState = State.Preamble;

  protected tail: number[] = [];

  /** How many leading bytes of a false delimiter were already used as the line break that ends a header block. */
  protected resumeOffset = 0;

  protected headerBytes: number[] = [];

  protected body: PushStream<Uint8Array> | null = null;

  protected bodySize = 0;

  protected totalSize = 0;

  protected numParts = 0;

  protected sawDelimiter = false;

  protected writableController: WritableStreamDefaultController | null = null;

  constructor(boundary: string, options: MultipartDecoderOptions = {}) {
    this.maxPartHeaderSize = options.maxPartHeaderSize ?? 16_384;
    this.maxPartBodySize = options.maxPartBodySize ?? 104_857_600;
    this.maxTotalSize = options.maxTotalSize ?? 1_073_741_824;
    this.maxNumParts = options.maxNumParts ?? Infinity;
    this.delimiter = new TextEncoder().encode(`\r\n--${boundary}`);
    this.searcher = new Searcher(this.delimiter);
    // A delimiter at the very start of the input has no line break before it, so supply one.
    this.searcher.push(new Uint8Array([CR, LF]));
    this.parts = new PushStream((reason) => this.handleReaderCancel(reason));
  }

  /**
   * Builds the writable side. Its backpressure follows whichever stream the decoder is feeding.
   */
  createWritable(): WritableStream<ArrayBufferView> {
    return new WritableStream<ArrayBufferView>({
      start: (controller) => this.attach(controller),
      write: (chunk) => this.guard(() => this.write(chunk)),
      close: () => this.guard(() => this.close()),
      abort: (reason) => this.fail(reason),
    });
  }

  /**
   * Keeps the writable's controller, and fails at once when the writable is aborted.
   *
   * A WritableStream calls the sink's abort() only after the write in flight settles,
   * and a write can wait on a body reader for as long as that reader is idle.
   */
  protected attach(controller: WritableStreamDefaultController) {
    this.writableController = controller;
    controller.signal?.addEventListener('abort', () => this.fail(controller.signal.reason));
  }

  protected async write(chunk: ArrayBufferView) {
    const bytes = toUint8Array(chunk);
    this.totalSize += bytes.length;
    if (this.totalSize > this.maxTotalSize) {
      throw new Error(`Total size is greater than the specified max size of ${this.maxTotalSize} bytes.`);
    }
    await this.handleResults(this.searcher.push(bytes));
  }

  protected async close() {
    await this.handleResults(this.searcher.end());
    if (this.state !== State.End) {
      throw new Error(this.sawDelimiter
        ? 'Malformed multipart data: the input ended before the closing delimiter.'
        : 'No multipart data found.');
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

  /**
   * Errors the parts stream and the open body, so every reader sees the failure.
   *
   * The open body errors first, and the parts stream errors one task later.
   * workerd leaves a rejection unhandled when a pipe's source errors while the sink is still writing.
   * The delay lets a sink that reads the body fail first, so the pipe stops cleanly.
   */
  protected fail(reason: unknown) {
    if (!this.body?.isOpen) {
      this.parts.error(reason);
      return;
    }
    this.body.error(reason);
    setTimeout(() => this.parts.error(reason), 0);
  }

  /**
   * Stops reading input once nobody can receive more of it.
   *
   * If a body is still being read, the decoder finishes that body and stops when the next part would start.
   */
  protected handleReaderCancel(reason: unknown) {
    if (this.parts.isCancelled && !this.body?.isOpen) {
      this.writableController?.error(reason);
    }
  }

  protected async handleResults(results: SearchResult[]) {
    for (const result of results) {
      if (result.found) {
        await this.handleDelimiter();
      } else {
        await this.handleData(result.data);
      }
    }
  }

  protected async handleDelimiter() {
    switch (this.state) {
      case State.Preamble:
      case State.Body:
        this.sawDelimiter = true;
        this.enterAfterDelimiter(this.state, 0);
        return;
      case State.Headers:
        await this.endHeadersAtDelimiter();
        return;
      case State.AfterDelimiter:
        await this.handleDelimiterAfterDelimiter();
        return;
      default:
    }
  }

  /**
   * Handles a delimiter that directly follows a possible delimiter line.
   *
   * The new delimiter starts with a carriage return. If that byte proves the open line is no delimiter,
   * the line's bytes are data and the new delimiter counts as usual. A line that a carriage return could still complete is malformed.
   */
  protected async handleDelimiterAfterDelimiter() {
    if (classify(this.tail, CR) !== Verdict.NotADelimiter) {
      throw new Error('Malformed multipart data: a delimiter line was followed by another delimiter.');
    }
    await this.resumeAfterFalseDelimiter();
    await this.handleDelimiter();
  }

  protected async handleData(data: Uint8Array) {
    let offset = 0;
    while (offset < data.length) {
      offset = await this.consume(data, offset);
    }
  }

  /**
   * Consumes bytes from `offset` for the current state, and returns the offset of the first unconsumed byte.
   */
  protected async consume(data: Uint8Array, offset: number): Promise<number> {
    switch (this.state) {
      case State.AfterDelimiter:
        return this.consumeAfterDelimiter(data, offset);
      case State.Headers:
        return this.consumeHeaders(data, offset);
      case State.Body:
        await this.writeBody(data.subarray(offset));
        return data.length;
      default:
        // The preamble and the epilogue carry no data.
        return data.length;
    }
  }

  protected async consumeAfterDelimiter(data: Uint8Array, offset: number): Promise<number> {
    for (let index = offset; index < data.length; index++) {
      const verdict = classify(this.tail, data[index]);
      if (verdict === Verdict.NextPart) {
        this.finishBody();
        this.startHeaders();
        return index + 1;
      }
      if (verdict === Verdict.Close) {
        this.finishBody();
        this.state = State.End;
        this.parts.close();
        return data.length;
      }
      if (verdict === Verdict.NotADelimiter) {
        await this.resumeAfterFalseDelimiter();
        return index;
      }
      this.tail.push(data[index]);
      if (this.tail.length > this.maxPartHeaderSize) {
        throw new Error('Malformed multipart data: the delimiter line is too long.');
      }
    }
    return data.length;
  }

  protected async resumeAfterFalseDelimiter() {
    const skipped = concatBytes([this.delimiter.subarray(this.resumeOffset), new Uint8Array(this.tail)]);
    this.tail = [];
    this.state = this.resumeState;
    if (this.state === State.Body) {
      await this.writeBody(skipped);
    }
  }

  protected startHeaders() {
    if (this.parts.isCancelled) {
      throw new Error('The parts stream was cancelled.');
    }
    if (++this.numParts > this.maxNumParts) {
      throw new Error(`Number of parts is greater than the specified max of ${this.maxNumParts}.`);
    }
    this.state = State.Headers;
    this.headerBytes = [];
  }

  protected async consumeHeaders(data: Uint8Array, offset: number): Promise<number> {
    const { headerBytes } = this;
    for (let index = offset; index < data.length; index++) {
      headerBytes.push(data[index]);
      if (headerBytes.length > this.maxPartHeaderSize) {
        throw new Error(`Part header size is greater than the specified max size of ${this.maxPartHeaderSize} bytes.`);
      }
      if (isHeaderBlockComplete(headerBytes)) {
        await this.openPart();
        return index + 1;
      }
    }
    return data.length;
  }

  /**
   * Handles a delimiter inside a header block. RFC 2046 allows a part with headers and no body,
   * as long as the delimiter starts on a new line.
   *
   * If the delimiter turns out to be data, its line break was the blank line that ends the headers,
   * and the rest of it starts the body.
   */
  protected async endHeadersAtDelimiter() {
    const { headerBytes } = this;
    const atLineStart = headerBytes.length === 0 || headerBytes[headerBytes.length - 1] === LF;
    if (!atLineStart) {
      throw new Error('Malformed multipart data: a delimiter appeared inside a part header.');
    }
    await this.openPart();
    this.enterAfterDelimiter(State.Body, 2);
  }

  protected enterAfterDelimiter(resumeState: State, resumeOffset: number) {
    this.resumeState = resumeState;
    this.resumeOffset = resumeOffset;
    this.state = State.AfterDelimiter;
    this.tail = [];
  }

  protected async openPart() {
    const headers = parseHeaderBlock(new Uint8Array(this.headerBytes));
    const attrs = decodeAttributes(byteStringToText(headers.get('Content-Disposition') || ''));
    const body = new PushStream<Uint8Array>((reason) => this.handleReaderCancel(reason));
    const part: ReadablePart = {
      name: attrs.name ?? '',
      body: body.readable,
      attrs,
      headers,
    };
    this.headerBytes = [];
    // Register the body before the reader can see the part, so a cancel that follows at once finds it open.
    this.body = body;
    this.bodySize = 0;
    this.state = State.Body;
    if (!await this.parts.push(part)) {
      throw new Error('The parts stream was cancelled.');
    }
  }

  protected async writeBody(bytes: Uint8Array) {
    this.bodySize += bytes.length;
    if (this.bodySize > this.maxPartBodySize) {
      throw new Error(`Part body size is greater than the specified max size of ${this.maxPartBodySize} bytes.`);
    }
    // A cancelled body discards its bytes, and decoding carries on with the next part.
    await this.body?.push(bytes);
  }

  protected finishBody() {
    this.body?.close();
    this.body = null;
  }
}
