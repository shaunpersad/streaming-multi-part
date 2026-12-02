import { describe, expect, it } from 'vitest';
import { SearcherStreamChunk, searcherStream, streamToString, stringToStream } from '../src';

async function searchResults(input: string, find: string, chunkSize?: number) {
  const results: string[] = [];
  for await (const { found, data } of stringToStream(input, chunkSize).pipeThrough(searcherStream(find))) {
    results.push(`${found ? 'match' : 'data'}:${new TextDecoder().decode(data)}`);
  }
  return results;
}

describe('searcherStream', () => {
  const types = {
    string: 'foo',
    binary: new TextEncoder().encode('foo'),
  };
  Object.entries(types).forEach(([type, find]) => {
    it(`finds all occurrences of the given ${type}`, async () => {
      const stream = stringToStream('foofoofoo foo ')
        .pipeThrough(searcherStream(find))
        .pipeThrough(
          new TransformStream<SearcherStreamChunk, Uint8Array>({
            transform({ found, data }, controller) {
              controller.enqueue(found ? new TextEncoder().encode('bar') : data);
            },
          }),
        );
      expect(await streamToString(stream)).toEqual('barbarbar bar ');
    });
  });

  it('finds a match that starts inside a failed partial match', async () => {
    expect(await searchResults('aaab', 'aab')).toEqual(['data:a', 'match:aab']);
  });

  it('finds a match split across chunks', async () => {
    expect((await searchResults('xxabcxx', 'abc', 1)).filter((r) => r.startsWith('match'))).toEqual(['match:abc']);
  });

  it('releases a partial match at the end of the stream', async () => {
    expect((await searchResults('hello ab', 'abc')).join('')).toEqual('data:hello data:ab');
  });

  it('rejects an empty search value', () => {
    expect(() => searcherStream('')).toThrow(TypeError);
  });
});
