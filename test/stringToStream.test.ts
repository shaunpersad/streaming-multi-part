import { describe, expect, it } from 'vitest';
import { streamToString, stringToStream } from '../src';

describe('stringToStream', () => {
  it('converts a string to a stream', async () => {
    expect(await streamToString(stringToStream('foobar', 1))).toEqual('foobar');
  });

  it('keeps multi-byte characters intact across small chunks', async () => {
    expect(await streamToString(stringToStream('a😀é', 1))).toEqual('a😀é');
  });

  it('produces an empty stream for an empty string', async () => {
    expect(await streamToString(stringToStream(''))).toEqual('');
  });

  it('rejects a chunk size below one', () => {
    expect(() => stringToStream('abc', 0)).toThrow(RangeError);
  });
});
