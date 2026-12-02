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
  describe('matches a reference search on generated input', () => {
    // A fixed seed keeps the inputs the same on every run.
    let seed = 7;
    const random = (limit: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % limit;
    };
    const cases = Array.from({ length: 300 }, () => {
      const alphabet = ['a', 'b', '\r', '\n', '-'];
      const pattern = Array.from({ length: 1 + random(4) }, () => alphabet[random(alphabet.length)]).join('');
      const input = Array.from({ length: random(40) }, () => alphabet[random(alphabet.length)]).join('');
      return { pattern, input, chunkSize: 1 + random(6) };
    });

    it.each(cases)('finds $pattern in $input at chunk size $chunkSize', async ({ pattern, input, chunkSize }) => {
      const pieces: string[] = [];
      for await (const { data, found } of stringToStream(input, chunkSize).pipeThrough(searcherStream(pattern))) {
        pieces.push(found ? '[MATCH]' : new TextDecoder().decode(data));
      }
      expect(pieces.join('')).toEqual(input.split(pattern).join('[MATCH]'));
    });
  });

  it('returns unmatched data as one chunk when many partial matches fail', async () => {
    const input = '\r'.repeat(10_000);
    const chunks = [];
    for await (const chunk of stringToStream(input).pipeThrough(searcherStream('\r\n--B'))) {
      chunks.push(chunk);
    }
    expect(chunks.map(({ data, found }) => [data.length, found])).toEqual([[9_999, false], [1, false]]);
  });
});
