import { describe, expect, it } from 'vitest';
import {
  decodeStream, decoder, filterStream, streamToString, stringToStream,
} from '../src';
import formDataExample from './fixtures/formDataExample';
import {
  buildMultipart, collectParts, tick, trackedSource,
} from './helpers/collect';

describe('filterStream', () => {
  it('removes parts from the stream', async () => {
    const { formData, content, contentType } = formDataExample();
    const input = new Request('http://localhost:8080', {
      method: 'POST',
      body: formData,
    });
    const filter = filterStream((part) => part.name !== 'author');
    const stream = decoder(input).stream.pipeThrough(filter);
    for await (const part of stream) {
      const body = await streamToString(part.body);
      expect(part.name).not.toEqual('author');
      if (part.name === 'content') {
        expect(part.attrs).toEqual({ name: 'content', filename: 'this-is-a-test.txt' });
        expect(part.headers).toEqual({
          'content-disposition': 'form-data; name="content"; filename="this-is-a-test.txt"',
          'content-type': contentType,
        });
        expect(body).toEqual(content);
      }
    }
    expect.assertions(4);
  });

  it('moves past a large removed part to the parts after it', async () => {
    const raw = buildMultipart('B', [{ name: 'skip', body: 'x'.repeat(50_000) }, { name: 'keep', body: 'v' }]);
    const stream = stringToStream(raw, 1000)
      .pipeThrough(decodeStream('B'))
      .pipeThrough(filterStream((part) => part.name === 'keep'));
    expect(await collectParts(stream)).toEqual([{ name: 'keep', body: 'v' }]);
  });

  it('still delivers the body of a part found before leaving the loop early', async () => {
    const raw = buildMultipart('B', [{ name: 'image', body: 'i'.repeat(30_000) }, { name: 'other', body: 'o' }]);
    const parts = stringToStream(raw, 1000)
      .pipeThrough(decodeStream('B'))
      .pipeThrough(filterStream((part) => part.name === 'image'));
    const findImageBody = async () => {
      // Returning on the first part is the pattern under test.
      for await (const part of parts) {
        return part.body;
      }
      return null;
    };
    const body = await findImageBody();
    expect(await streamToString(body as ReadableStream<Uint8Array>)).toEqual('i'.repeat(30_000));
  });
  it('cancels the source when its reader reads one body and then stops', async () => {
    const raw = buildMultipart('B', [{ name: 'a', body: 'x'.repeat(100) }, { name: 'b', body: 'y'.repeat(100) }, { name: 'c', body: 'z'.repeat(5000) }]);
    const { stream, stats } = trackedSource(raw, 16);
    const reader = decoder(stream, { boundary: 'B' }).stream.pipeThrough(filterStream(() => true)).getReader();
    const first = (await reader.read()).value!;
    expect(await streamToString(first.body)).toEqual('x'.repeat(100));
    await tick(20);
    await reader.cancel();
    await tick(100);
    expect(stats.cancelled).toBe(true);
  });

  it('hands a part on only when its reader asks for it', async () => {
    const raw = buildMultipart('B', [{ name: 'a', body: '1' }, { name: 'b', body: '2' }]);
    const reader = decoder(raw, { boundary: 'B' }).stream.pipeThrough(filterStream(() => true)).getReader();
    const first = (await reader.read()).value!;
    await streamToString(first.body);
    await tick();
    const second = (await reader.read()).value!;
    expect([second.name, await streamToString(second.body)]).toEqual(['b', '2']);
  });
  it('errors its readable at once when its writable is aborted while a part waits for a reader', async () => {
    const { readable, writable } = filterStream(() => true);
    const writer = writable.getWriter();
    const body = stringToStream('v');
    writer.write({ name: 'a', body, attrs: {}, headers: new Headers() }).catch(() => {});
    await tick();
    writer.abort(new Error('gone')).catch(() => {});
    await expect(readable.getReader().read()).rejects.toThrow('gone');
  });
});
