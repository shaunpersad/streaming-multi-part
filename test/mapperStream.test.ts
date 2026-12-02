import { describe, expect, it } from 'vitest';
import {
  decodeStream, decoder, mapperStream, streamToString, stringToStream,
} from '../src';
import formDataExample from './fixtures/formDataExample';
import {
  buildMultipart, collectParts, tick, trackedSource,
} from './helpers/collect';

describe('mapperStream', () => {
  it('changes parts in the stream', async () => {
    const { formData, author, content, contentType } = formDataExample();
    const input = new Request('http://localhost:8080', {
      method: 'POST',
      body: formData,
    });
    const mapper = mapperStream(async (part) => {
      if (part.name === 'author') {
        return {
          ...part,
          body: (await streamToString(part.body)).toUpperCase(),
        };
      }
      return part;
    });
    const stream = decoder(input).stream.pipeThrough(mapper);
    for await (const part of stream) {
      const body = await streamToString(part.body);
      if (part.name === 'author') {
        expect(part.attrs).toEqual({ name: 'author' });
        expect(part.headers).toEqual({ 'content-disposition': 'form-data; name="author"' });
        expect(body).toEqual(author.toUpperCase());
      }
      if (part.name === 'content') {
        expect(part.attrs).toEqual({ name: 'content', filename: 'this-is-a-test.txt' });
        expect(part.headers).toEqual({
          'content-disposition': 'form-data; name="content"; filename="this-is-a-test.txt"',
          'content-type': contentType,
        });
        expect(body).toEqual(content);
      }
    }
    expect.assertions(6);
  });

  it('discards an original body that the mapper replaced without reading', async () => {
    const raw = buildMultipart('B', [{ name: 'a', body: 'x'.repeat(50_000) }, { name: 'b', body: 'kept' }]);
    const stream = stringToStream(raw, 1000)
      .pipeThrough(decodeStream('B'))
      .pipeThrough(mapperStream((part) => (part.name === 'a' ? { name: 'a', body: 'replaced' } : part)));
    expect(await collectParts(stream)).toEqual([{ name: 'a', body: 'replaced' }, { name: 'b', body: 'kept' }]);
  });
  it('errors its readable and cancels the source when the mapper throws', async () => {
    const { stream, stats } = trackedSource(buildMultipart('B', [{ name: 'a', body: 'x'.repeat(5000) }]), 16);
    const parts = decoder(stream, { boundary: 'B' }).stream.pipeThrough(mapperStream(() => {
      throw new Error('mapper failed');
    }));
    await expect(parts.getReader().read()).rejects.toThrow('mapper failed');
    await tick(100);
    expect(stats.cancelled).toBe(true);
  });

  it('cancels the replacement body when its reader cancels before taking the part', async () => {
    let replacementCancelled = false;
    const replacement = new ReadableStream<Uint8Array>({
      cancel() {
        replacementCancelled = true;
      },
    });
    const raw = buildMultipart('B', [{ name: 'a', body: '1' }]);
    const parts = decoder(raw, { boundary: 'B' }).stream.pipeThrough(mapperStream((part) => ({ ...part, body: replacement })));
    await tick();
    await parts.cancel();
    await tick();
    expect(replacementCancelled).toBe(true);
  });
});
