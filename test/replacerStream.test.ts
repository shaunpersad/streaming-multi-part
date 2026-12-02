import { describe, expect, it } from 'vitest';
import { replacerStream, streamToString, stringToStream } from '../src';

const replace = (input: string, find: string, replacement: string, chunkSize?: number) => streamToString(
  stringToStream(input, chunkSize).pipeThrough(replacerStream(find, replacement)),
);

describe('replacerStream', () => {
  const types = {
    string: { find: 'foo', replace: 'bar' },
    binary: { find: new TextEncoder().encode('foo'), replace: new TextEncoder().encode('bar') },
  };
  Object.entries(types).forEach(([type, { find, replace: replacement }]) => {
    it(`replaces all occurrences of the given ${type}`, async () => {
      const stream = stringToStream('foofoofoo foo ').pipeThrough(replacerStream(find, replacement));
      expect(await streamToString(stream)).toEqual('barbarbar bar ');
    });
  });

  it('keeps a partial match at the end of the stream', async () => {
    expect(await replace('hello ab', 'abc', 'X')).toEqual('hello ab');
  });

  it('replaces a match that starts inside a failed partial match', async () => {
    expect(await replace('aaab', 'aab', 'X', 1)).toEqual('aX');
  });
});
