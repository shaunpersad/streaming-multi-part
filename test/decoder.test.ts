import { describe, expect, it } from 'vitest';
import { decoder, streamToString, stringToStream } from '../src';
import formDataExample from './fixtures/formDataExample';
import { input as typicalInput, output as typicalOutput } from './fixtures/typical';

describe('decoder', () => {
  it('decodes requests', async () => {
    const { formData, author, content, contentType } = formDataExample();
    const input = new Request('http://localhost:8080', {
      method: 'POST',
      body: formData,
    });
    const { stream } = decoder(input);
    for await (const part of stream) {
      const body = await streamToString(part.body);
      if (part.name === 'author') {
        expect(part.attrs).toEqual({ name: 'author' });
        expect(part.headers).toEqual({ 'content-disposition': 'form-data; name="author"' });
        expect(body).toEqual(author);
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

  const typicalInputs = {
    string: typicalInput,
    stream: stringToStream(typicalInput, 1),
  };

  Object.entries(typicalInputs).forEach(([type, input]) => {
    it(`decodes typical multipart data from a ${type}`, async () => {
      const boundary = 'MyBoundary';
      const decoded = decoder(input, { boundary });
      let index = 0;
      for await (const part of decoded.stream) {
        const body = await streamToString(part.body);
        const expectedPart = typicalOutput[index++];
        expect(part.name).toEqual(expectedPart.name);
        expect(part.attrs).toEqual(expectedPart.attrs);
        expect(part.headers).toEqual(expectedPart.headers);
        expect(body).toEqual(expectedPart.body);
      }
      expect(index).toEqual(typicalOutput.length);
      expect(boundary).toEqual(decoded.boundary);
    });
  });

  it('rejects a request that is not multipart', () => {
    const input = new Request('http://localhost:8080', {
      method: 'POST',
      body: 'a=b',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
    });
    expect(() => decoder(input)).toThrow(/not multipart/);
  });

  it('rejects a string without a boundary option', () => {
    expect(() => decoder('--B--', {} as { boundary: string })).toThrow(/No boundary/);
  });

  it('accepts a readable stream that is not an instance of the global class', async () => {
    const native = stringToStream('--B\r\nContent-Disposition: form-data; name="a"\r\n\r\nv\r\n--B--');
    const foreign = { getReader: () => native.getReader(), pipeThrough: native.pipeThrough.bind(native) } as unknown as ReadableStream<Uint8Array>;
    const parts = [];
    for await (const part of decoder(foreign, { boundary: 'B' }).stream) {
      parts.push([part.name, await streamToString(part.body)]);
    }
    expect(parts).toEqual([['a', 'v']]);
  });
  it('rejects a request with no content-type', () => {
    expect(() => decoder(new Request('http://localhost', { method: 'POST', body: new Uint8Array([1]) }))).toThrow(/not multipart/);
  });

  it('rejects a multipart request with no boundary', () => {
    const input = new Request('http://localhost', { method: 'POST', body: 'x', headers: { 'content-type': 'multipart/form-data' } });
    expect(() => decoder(input)).toThrow(/No boundary found in content-type/);
  });

  it('rejects a multipart request with no body', () => {
    const input = new Request('http://localhost', { headers: { 'content-type': 'multipart/form-data; boundary=B' } });
    expect(() => decoder(input)).toThrow(/no body/);
  });

  it('reads a quoted boundary from the content-type', async () => {
    const input = new Request('http://localhost', {
      method: 'POST',
      body: '--a:b\r\nContent-Disposition: form-data; name="n"\r\n\r\nv\r\n--a:b--',
      headers: { 'content-type': 'multipart/form-data; boundary="a:b"' },
    });
    const { boundary, stream } = decoder(input);
    const parts = [];
    for await (const part of stream) {
      parts.push([part.name, await streamToString(part.body)]);
    }
    expect([boundary, parts]).toEqual(['a:b', [['n', 'v']]]);
  });
});
