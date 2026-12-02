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

  it('reads a value with a missing closing quote', () => {
    expect(decodeAttributes('form-data; name="abc').name).toEqual('abc');
  });

  it('ignores parameters with an empty name or an empty value', () => {
    expect({ ...decodeAttributes('form-data; =x; name=""; filename=f.txt') }).toEqual({ filename: 'f.txt' });
  });

  it('decodes an extended value in a non-UTF-8 charset', () => {
    expect(decodeAttributes("attachment; filename*=ISO-8859-1''caf%E9.txt").filename).toEqual('café.txt');
  });

  it.each([
    ['is not in charset\'\'value form', 'filename*=not-extended'],
    ['has invalid UTF-8 escapes', "filename*=UTF-8''%E0%A4%A"],
  ])('falls back to the plain filename when the extended value %s', (_, extended) => {
    expect(decodeAttributes(`attachment; filename="plain.txt"; ${extended}`).filename).toEqual('plain.txt');
  });

  it('reads a name that ends with a backslash, as browsers write it', () => {
    expect({ ...decodeAttributes('form-data; name="a\\"; filename="f.txt"') }).toEqual({ name: 'a\\', filename: 'f.txt' });
  });

  it('keeps both backslashes of a double backslash, as browsers mean it', () => {
    expect(decodeAttributes('form-data; filename="x\\\\y.txt"').filename).toEqual('x\\\\y.txt');
  });

  it('reads an escaped quote at the end of a value', () => {
    expect(decodeAttributes('form-data; name="x\\""').name).toEqual('x"');
  });

  it('reads a parameter named like an Object member', () => {
    const attrs = decodeAttributes('form-data; name="a"; constructor="c"');
    expect([attrs.constructor, Object.keys(attrs)]).toEqual(['c', ['name', 'constructor']]);
  });

  it('has no parameters that the header leaves out, even ones named like Object members', () => {
    const attrs = decodeAttributes('form-data; name="a"');
    expect([attrs.constructor, 'toString' in attrs]).toEqual([undefined, false]);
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

  it('keeps other parameters after name and filename, in their original order', () => {
    expect(encodeAttributes({ zeta: '1', filename: 'f', alpha: '2', name: 'n' }, 'form-data')).toEqual('form-data; name="n"; filename="f"; zeta="1"; alpha="2"');
  });

  it('leaves out empty and missing values', () => {
    expect(encodeAttributes({ name: 'n', filename: '', other: undefined }, 'form-data')).toEqual('form-data; name="n"');
  });

  it('rejects an attribute name that is not a token', () => {
    expect(() => encodeAttributes({ 'bad key': 'v' })).toThrow(TypeError);
  });
});
