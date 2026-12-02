import { describe, expect, it } from 'vitest';
import { streamToString, stringToStream } from '../src';

describe('streamToString', () => {
  it('converts a stream to a single string', async () => {
    const stream = stringToStream('foobar', 1);
    const str = await streamToString(stream);
    expect(str).toEqual('foobar');
  });

  it('decodes a character split across chunks', async () => {
    expect(await streamToString(stringToStream('😀', 1))).toEqual('😀');
  });

  it('keeps a leading byte order mark', async () => {
    expect(await streamToString(stringToStream('\uFEFFabc'))).toEqual('\uFEFFabc');
  });
});
