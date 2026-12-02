import { describe, expect, it } from 'vitest';
import { decodeAttributes, encodeAttributes } from '../src/lib/attributes';

describe('decodeAttributes', () => {
  it('keeps semicolons and equals signs inside quoted values', () => {
    expect({ ...decodeAttributes('form-data; name="f"; filename="a;b=c.txt"') }).toEqual({ name: 'f', filename: 'a;b=c.txt' });
  });

  it('unescapes backslash-escaped quotes', () => {
    expect(decodeAttributes('form-data; filename="say \\"hi\\".txt"').filename).toEqual('say "hi".txt');
  });

  it('keeps backslashes that do not escape anything', () => {
    expect(decodeAttributes('form-data; filename="C:\\dir\\a.txt"').filename).toEqual('C:\\dir\\a.txt');
  });

  it('reverses the HTML form escaping of names and filenames', () => {
    expect({ ...decodeAttributes('form-data; name="a%22b%0Ac"; filename="x%0Dy"') }).toEqual({ name: 'a"b\nc', filename: 'x\ry' });
  });

  it('prefers an extended filename', () => {
    expect(decodeAttributes("attachment; filename=\"fallback.txt\"; filename*=UTF-8''na%C3%AFve.txt").filename).toEqual('naïve.txt');
  });

  it('reads parameter names without regard to case', () => {
    expect(decodeAttributes('multipart/form-data; Boundary=abc').BOUNDARY).toEqual('abc');
  });

  it('lets the additional values take priority', () => {
    expect(decodeAttributes('form-data; name="old"', { name: 'new' }).name).toEqual('new');
  });
});

describe('encodeAttributes', () => {
  it('writes name and filename first, quoted and escaped', () => {
    expect(encodeAttributes({ filename: 'x"y', name: 'a\r\nb' }, 'form-data')).toEqual('form-data; name="a%0D%0Ab"; filename="x%22y"');
  });

  it('round-trips through decodeAttributes', () => {
    const attrs = { name: 'f "q"\n', filename: 'a;b=c\\d.txt' };
    expect({ ...decodeAttributes(encodeAttributes(attrs, 'form-data')) }).toEqual(attrs);
  });

  it('rejects an attribute name that is not a token', () => {
    expect(() => encodeAttributes({ 'bad key': 'v' })).toThrow(TypeError);
  });
});
