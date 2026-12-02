import { describe, expect, it } from 'vitest';
import {
  ReadablePart, WritablePart, decodeStream, decoder, encoder, filterStream, mapperStream, streamToString, stringToStream,
} from '../src/index';
import { input as typicalInput, output as typicalOutput } from './fixtures/typical';
import {
  buildMultipart, collectParts, tick, trackedSource,
} from './helpers/collect';

const boundary = 'MyBoundary';

async function encodeParts(parts: WritablePart[], customBoundary = 'X') {
  const { stream } = encoder(customBoundary);
  const writer = stream.writable.getWriter();
  // The output stream reports any failure, so the writer's own promises are not awaited.
  parts.forEach((part) => {
    writer.write(part).catch(() => {});
  });
  writer.close().catch(() => {});
  return streamToString(stream.readable);
}

async function collectThroughPipeTo(stream: ReadableStream<ReadablePart>) {
  const bodies: string[] = [];
  await stream.pipeTo(new WritableStream<ReadablePart>({
    async write(part) {
      bodies.push(await streamToString(part.body));
    },
  }));
  return bodies;
}

function nestRoundTrips(source: ReadableStream<Uint8Array>, depth: number) {
  let parts = source.pipeThrough(decodeStream('B'));
  for (let level = 0; level < depth; level++) {
    parts = parts
      .pipeThrough(filterStream(() => true))
      .pipeThrough(mapperStream((part) => part))
      .pipeThrough(encoder(`L${level}`).stream)
      .pipeThrough(decodeStream(`L${level}`));
  }
  return parts;
}

describe('encoder', () => {
  it('decode encode decode', async () => {
    const encodedDecodedParts: WritablePart[] = [];

    await stringToStream(typicalInput)
      .pipeThrough(decodeStream(boundary))
      .pipeThrough(encoder(boundary).stream)
      .pipeThrough(decodeStream(boundary))
      .pipeTo(new WritableStream<ReadablePart>({
        async write(part: ReadablePart) {
          encodedDecodedParts.push({
            ...part,
            body: await streamToString(part.body),
          });
        },
      }));

    for (let x = 0; x < encodedDecodedParts.length; x++) {
      const part = encodedDecodedParts[x];
      const expectedPart = typicalOutput[x];
      expect(part.name).toEqual(expectedPart.name);
      expect(part.attrs).toEqual(expectedPart.attrs);
      expect(part.headers).toEqual({ 'content-disposition': 'form-data', ...expectedPart.headers });
      expect(part.body).toEqual(expectedPart.body);
    }
    expect(encodedDecodedParts.length).toEqual(typicalOutput.length);
  });

  it('encodes typical multipart data', async () => {
    const encodedDecodedParts: WritablePart[] = [];

    await stringToStream(typicalInput)
      .pipeThrough(decodeStream(boundary))
      .pipeThrough(encoder(boundary).stream)
      .pipeThrough(decodeStream(boundary))
      .pipeThrough(encoder(boundary).stream)
      .pipeThrough(decodeStream(boundary))
      .pipeThrough(encoder(boundary).stream)
      .pipeThrough(decodeStream(boundary))
      .pipeThrough(encoder(boundary).stream)
      .pipeThrough(decodeStream(boundary))
      .pipeTo(new WritableStream<ReadablePart>({
        async write(part: ReadablePart) {
          encodedDecodedParts.push({
            ...part,
            body: await streamToString(part.body),
          });
        },
      }));

    for (let x = 0; x < encodedDecodedParts.length; x++) {
      const part = encodedDecodedParts[x];
      const expectedPart = typicalOutput[x];
      expect(part.name).toEqual(expectedPart.name);
      expect(part.attrs).toEqual(expectedPart.attrs);
      expect(part.headers).toEqual({ 'content-disposition': 'form-data', ...expectedPart.headers });
      expect(part.body).toEqual(expectedPart.body);
    }
    expect(encodedDecodedParts.length).toEqual(typicalOutput.length);
  });

  describe('nested round trips do not deadlock', () => {
    const fields = [
      { name: 'big', body: 'x'.repeat(100_000) },
      { name: 'empty', body: '' },
      { name: 'cr', body: 'ends with CR\r' },
      { name: 'big2', body: 'z'.repeat(50_000) },
    ];
    const raw = buildMultipart('B', fields);
    const expectedBodies = fields.map((field) => field.body);

    it.each([
      [1, 1],
      [1, 997],
      [4, 997],
      [4, 65_536],
    ])('depth %i with %i-byte chunks', async (depth, chunkSize) => {
      const { stream } = trackedSource(raw, chunkSize);
      expect(await collectThroughPipeTo(nestRoundTrips(stream, depth))).toEqual(expectedBodies);
    }, 30_000);
  });

  it('writes the same framing as a browser', async () => {
    expect(await encodeParts([{ name: 'a', body: 'v' }])).toEqual(
      '--X\r\ncontent-disposition: form-data; name="a"\r\n\r\nv\r\n--X--\r\n',
    );
  });

  it('writes only the closing delimiter when there are no parts', async () => {
    expect(await encodeParts([])).toEqual('--X--\r\n');
  });

  it('escapes quotes and line breaks in names and filenames', async () => {
    const encoded = await encodeParts([{ name: 'a"b\nc', body: 'v', attrs: { filename: 'x"y.txt' } }]);
    expect(encoded).toContain('name="a%22b%0Ac"; filename="x%22y.txt"');
    const [part] = await collectParts(stringToStream(encoded).pipeThrough(decodeStream('X')));
    expect(part.name).toEqual('a"b\nc');
  });

  it('round-trips a UTF-8 filename', async () => {
    const encoded = await encodeParts([{ name: 'f', body: 'v', attrs: { filename: 'café 😀.txt' } }]);
    const part = (await stringToStream(encoded).pipeThrough(decodeStream('X')).getReader().read()).value as ReadablePart;
    expect(part.attrs.filename).toEqual('café 😀.txt');
  });

  describe('boundaries', () => {
    it('generates a valid random boundary', () => {
      const { boundary: generated, contentType } = encoder();
      expect(generated).toMatch(/^[0-9a-f]{48}$/);
      expect(contentType).toEqual(`multipart/form-data; boundary=${generated}`);
    });

    it.each(Array.from({ length: 10 }, (_, run) => run))('round-trips a random boundary through a Request, run %i', async () => {
      const { stream, contentType } = encoder();
      const writer = stream.writable.getWriter();
      writer.write({ name: 'n', body: 'v' }).catch(() => {});
      writer.close().catch(() => {});
      const request = new Request('http://localhost', {
        method: 'POST',
        body: await streamToString(stream.readable),
        headers: { 'content-type': contentType },
      });
      expect(await collectParts(decoder(request).stream)).toEqual([{ name: 'n', body: 'v' }]);
    });

    it('quotes a custom boundary that is not a token', () => {
      expect(encoder('a b:c').contentType).toEqual('multipart/form-data; boundary="a b:c"');
    });

    it.each(['', 'ends with space ', 'has\r\nbreak', 'x'.repeat(71), 'bad"quote'])('rejects the invalid boundary %j', (invalid) => {
      expect(() => encoder(invalid)).toThrow(TypeError);
    });
  });

  describe('backpressure and cancellation', () => {
    it('pulls only as much input as its reader asks for', async () => {
      const { stream, stats } = trackedSource(buildMultipart('B', [{ name: 'a', body: 'x'.repeat(150_000) }]), 1000);
      const reader = stream.pipeThrough(decodeStream('B')).pipeThrough(encoder('OUT').stream).getReader();
      await reader.read();
      await reader.read();
      await tick();
      expect(stats.pulled).toBeLessThanOrEqual(5000);
    });

    it('cancels the source when its reader cancels', async () => {
      const { stream, stats } = trackedSource(buildMultipart('B', [{ name: 'a', body: 'x'.repeat(150_000) }]), 1000);
      const reader = stream.pipeThrough(decodeStream('B')).pipeThrough(encoder('OUT').stream).getReader();
      await reader.read();
      await reader.cancel();
      await tick();
      expect(stats.cancelled).toBe(true);
    });

    it('errors its output when a part body errors', async () => {
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          controller.error(new Error('body failed'));
        },
      });
      await expect(encodeParts([{ name: 'a', body }])).rejects.toThrow('body failed');
    });

    it('errors its output when the writable is aborted', async () => {
      const { stream } = encoder('X');
      const output = streamToString(stream.readable);
      await stream.writable.getWriter().abort(new Error('stopped'));
      await expect(output).rejects.toThrow('stopped');
    });

    it('cancels the part body it is reading when its reader cancels', async () => {
      let bodyCancelled = false;
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          controller.enqueue(new Uint8Array(1000));
        },
        cancel() {
          bodyCancelled = true;
        },
      }, { highWaterMark: 0 });
      const { stream } = encoder('X');
      stream.writable.getWriter().write({ name: 'a', body }).catch(() => {});
      const reader = stream.readable.getReader();
      await reader.read();
      await reader.read();
      await reader.cancel();
      await tick();
      expect(bodyCancelled).toBe(true);
    });

    it('rejects a write with the reason its reader cancelled', async () => {
      const { stream } = encoder('X');
      const writer = stream.writable.getWriter();
      await stream.readable.cancel(new Error('gone'));
      await expect(writer.write({ name: 'a', body: 'v' })).rejects.toThrow('gone');
    });

    it('cancels the body of a part whose header its reader never took', async () => {
      let bodyCancelled = false;
      const body = new ReadableStream<Uint8Array>({
        cancel() {
          bodyCancelled = true;
        },
      });
      const { stream } = encoder('X');
      stream.writable.getWriter().write({ name: 'a', body }).catch(() => {});
      await tick(10);
      await stream.readable.cancel();
      await tick();
      expect(bodyCancelled).toBe(true);
    });

    it('cancels the body of a part that is not valid', async () => {
      let bodyCancelled = false;
      const body = new ReadableStream<Uint8Array>({
        cancel() {
          bodyCancelled = true;
        },
      });
      const { stream } = encoder('X');
      const output = streamToString(stream.readable);
      await expect(stream.writable.getWriter().write({ name: 'a', body, attrs: { 'bad key': 'v' } })).rejects.toThrow(/Invalid attribute name/);
      await expect(output).rejects.toThrow(/Invalid attribute name/);
      expect(bodyCancelled).toBe(true);
    });

    it('rejects a part that is not valid when its body is a string', async () => {
      await expect(encodeParts([{ name: 'a', body: 'v', attrs: { 'bad key': 'v' } }])).rejects.toThrow(/Invalid attribute name/);
    });

    it('errors its output at once when aborted while a part body stalls', async () => {
      const stalled = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array([1]));
        },
      });
      const { stream } = encoder('X');
      const writer = stream.writable.getWriter();
      writer.write({ name: 'a', body: stalled }).catch(() => {});
      const reader = stream.readable.getReader();
      await reader.read();
      await reader.read();
      const pending = reader.read();
      writer.abort(new Error('gone')).catch(() => {});
      await expect(pending).rejects.toThrow('gone');
    });

    it.each([1, 2, 3, 4, 5, 6, 7, 8])('cancels the decoder source when its reader cancels after %i reads', async (reads) => {
      const raw = buildMultipart('B', [{ name: 'a', body: 'x'.repeat(100) }, { name: 'b', body: 'y'.repeat(100) }, { name: 'c', body: 'z'.repeat(5000) }]);
      const { stream, stats } = trackedSource(raw, 16);
      const reader = decoder(stream, { boundary: 'B' }).stream.pipeThrough(encoder('C').stream).getReader();
      for (let count = 0; count < reads; count++) {
        await reader.read();
      }
      await tick(20);
      await reader.cancel();
      await tick();
      expect(stats.cancelled).toBe(true);
    });

    it('writes backslashes in names and filenames as they are, as browsers do', async () => {
      expect(await encodeParts([{ name: 'a\\', body: 'v', attrs: { filename: 'x\\y.txt' } }])).toContain('content-disposition: form-data; name="a\\"; filename="x\\y.txt"');
    });
  });
});
