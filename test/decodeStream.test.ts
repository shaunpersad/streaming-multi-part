import { describe, expect, it } from 'vitest';
import {
  ReadablePart, decodeStream, encoder, streamToString, stringToStream,
} from '../src/index';
import { input as typicalInput, output as typicalOutput } from './fixtures/typical';
import {
  buildMultipart, collectParts, tick, trackedSource,
} from './helpers/collect';

const firstPart = async (stream: ReadableStream<ReadablePart>) => (await stream.getReader().read()).value as ReadablePart;
const head = '--B\r\nContent-Disposition: form-data; name="f"\r\n\r\n';

describe('decodeStream', () => {
  it('decodes typical multipart data', async () => {
    const boundary = 'MyBoundary';
    const decode = decodeStream(boundary);
    const stream = stringToStream(typicalInput, 1).pipeThrough(decode);
    let index = 0;
    for await (const part of stream) {
      const body = await streamToString(part.body);
      const expectedPart = typicalOutput[index++];
      expect(part.name).toEqual(expectedPart.name);
      expect(part.attrs).toEqual(expectedPart.attrs);
      expect(part.headers).toEqual(expectedPart.headers);
      expect(body).toEqual(expectedPart.body);
    }
    expect(index).toEqual(typicalOutput.length);
  });

  it('throws an error on a truncated body', async () => {
    const boundary = 'MyBoundary';
    const body = `
This is a multi-part message.  This line is ignored.
--${boundary}
foo-bar: baz

Oh no, premature EOF!
`.replaceAll('\n', '\r\n');
    const stream = stringToStream(body).pipeThrough(decodeStream(boundary));
    await expect(collectParts(stream)).rejects.toThrow(/malformed/i);
  });

  it('joins folded header lines', async () => {
    const body = '--B\r\nContent-Type: text/plain;\r\n\tcharset=US-ASCII;\r\n\tformat=flowed\r\nContent-Disposition: form-data; name="t"\r\n\r\nhi\r\n--B--';
    const part = await firstPart(stringToStream(body).pipeThrough(decodeStream('B')));
    expect(part.headers.get('content-type')).toEqual('text/plain; charset=US-ASCII; format=flowed');
  });

  it('keeps colons in header values', async () => {
    const body = '--B\r\nContent-Disposition: form-data; name="f"; filename="a:b.txt"\r\nX-Url: http://x/y\r\n\r\nv\r\n--B--';
    const part = await firstPart(stringToStream(body).pipeThrough(decodeStream('B')));
    expect(part.attrs.filename).toEqual('a:b.txt');
    expect(part.headers.get('x-url')).toEqual('http://x/y');
  });

  it('decodes a UTF-8 filename', async () => {
    const body = '--B\r\nContent-Disposition: form-data; name="f"; filename="café 😀.txt"\r\n\r\nv\r\n--B--';
    const part = await firstPart(stringToStream(body, 7).pipeThrough(decodeStream('B')));
    expect(part.attrs.filename).toEqual('café 😀.txt');
  });

  it('treats a delimiter followed by other text as body data', async () => {
    const bodyText = 'before\r\n--B not a boundary\r\n--Bx\r\n-';
    const stream = stringToStream(buildMultipart('B', [{ name: 'a', body: bodyText }]), 3).pipeThrough(decodeStream('B'));
    expect(await collectParts(stream)).toEqual([{ name: 'a', body: bodyText }]);
  });

  it('accepts a part with headers and no body', async () => {
    const body = '--B\r\nContent-Disposition: form-data; name="a"\r\n\r\n--B--';
    expect(await collectParts(stringToStream(body).pipeThrough(decodeStream('B')))).toEqual([{ name: 'a', body: '' }]);
  });

  it('starts a body with delimiter-like text that directly follows the headers', async () => {
    const body = '--B\r\nContent-Disposition: form-data; name="a"\r\n\r\n--Bx\r\n--B--';
    expect(await collectParts(stringToStream(body).pipeThrough(decodeStream('B')))).toEqual([{ name: 'a', body: '--Bx' }]);
  });

  it('limits the total size of a part header block', async () => {
    const manyHeaders = Array.from({ length: 100 }, (_, i) => `X-H${i}: v\r\n`).join('');
    const body = `--B\r\n${manyHeaders}\r\nv\r\n--B--`;
    const stream = stringToStream(body).pipeThrough(decodeStream('B', { maxPartHeaderSize: 500 }));
    await expect(collectParts(stream)).rejects.toThrow(/header size/);
  });

  it('rejects a boundary with a line break', () => {
    expect(() => decodeStream('a\r\nb')).toThrow(TypeError);
  });

  describe('failures reach the body being read', () => {
    it('errors the body when the part exceeds maxPartBodySize', async () => {
      const raw = `${head}${'x'.repeat(10_000)}\r\n--B--`;
      const part = await firstPart(stringToStream(raw, 100).pipeThrough(decodeStream('B', { maxPartBodySize: 5000 })));
      await expect(streamToString(part.body)).rejects.toThrow(/body size/);
    });

    it('errors the body when the source errors', async () => {
      const bytes = new TextEncoder().encode(`${head}partial`);
      let pulls = 0;
      const source = new ReadableStream<Uint8Array>({
        pull(controller) {
          if (pulls++ === 0) controller.enqueue(bytes);
          else controller.error(new Error('client disconnected'));
        },
      });
      const part = await firstPart(source.pipeThrough(decodeStream('B')));
      await expect(streamToString(part.body)).rejects.toThrow('client disconnected');
    });

    it('errors the body when the input ends inside it', async () => {
      const part = await firstPart(stringToStream(`${head}partial upload`).pipeThrough(decodeStream('B')));
      await expect(streamToString(part.body)).rejects.toThrow(/ended before the closing delimiter/);
    });

    it('errors every body in a nested pipeline', async () => {
      const raw = `${head}${'x'.repeat(10_000)}\r\n--B--`;
      const stream = stringToStream(raw, 100)
        .pipeThrough(decodeStream('B', { maxPartBodySize: 5000 }))
        .pipeThrough(encoder('C').stream)
        .pipeThrough(decodeStream('C'));
      await expect(collectParts(stream)).rejects.toThrow(/body size/);
    });
  });

  describe('cancellation', () => {
    it('moves on to the next part when a body is cancelled', async () => {
      const raw = buildMultipart('B', [{ name: 'a', body: 'x'.repeat(50_000) }, { name: 'b', body: 'kept' }]);
      const reader = stringToStream(raw, 1000).pipeThrough(decodeStream('B')).getReader();
      const a = (await reader.read()).value as ReadablePart;
      await a.body.cancel();
      const b = (await reader.read()).value as ReadablePart;
      expect(await streamToString(b.body)).toEqual('kept');
    });

    it('finishes the current body when the parts stream is cancelled', async () => {
      const raw = buildMultipart('B', [{ name: 'a', body: 'y'.repeat(20_000) }, { name: 'b', body: 'never read' }]);
      const reader = stringToStream(raw, 1000).pipeThrough(decodeStream('B')).getReader();
      const a = (await reader.read()).value as ReadablePart;
      await reader.cancel();
      expect(await streamToString(a.body)).toEqual('y'.repeat(20_000));
    });

    it('cancels the source once the parts stream and the open body are cancelled', async () => {
      const { stream, stats } = trackedSource(buildMultipart('B', [{ name: 'a', body: 'z'.repeat(50_000) }]), 1000);
      const reader = stream.pipeThrough(decodeStream('B')).getReader();
      const a = (await reader.read()).value as ReadablePart;
      await reader.cancel();
      await a.body.cancel();
      await tick();
      expect(stats.cancelled).toBe(true);
    });
  });

  it('holds the next part until the current body is consumed', async () => {
    const raw = buildMultipart('B', [{ name: 'a', body: 'x'.repeat(10_000) }, { name: 'b', body: 'y' }]);
    const reader = stringToStream(raw, 1000).pipeThrough(decodeStream('B')).getReader();
    const a = (await reader.read()).value as ReadablePart;
    const next = reader.read();
    const early = await Promise.race([next.then(() => 'delivered'), tick().then(() => 'held')]);
    await streamToString(a.body);
    expect(early).toEqual('held');
    expect((await next).value?.name).toEqual('b');
  });

  it('pulls only as much input as the body reader asks for', async () => {
    const { stream, stats } = trackedSource(buildMultipart('B', [{ name: 'a', body: 'x'.repeat(100_000) }]), 1000);
    const part = await firstPart(stream.pipeThrough(decodeStream('B')));
    await part.body.getReader().read();
    await tick();
    expect(stats.pulled).toBeLessThanOrEqual(3000);
  });

  describe('quoted printable encoding', () => {
    ['quoted-printable', 'Quoted-PRINTABLE'].forEach((cte, index) => {
      it(`passes the body through without decoding it, cte ${index}`, async () => {
        // From https://golang.org/issue/4411
        const text = 'words words words words words words words words words words words words wor=\r\nds words words words words words words words words words words words words =\r\nwords words words words words words words words words words words words wor=\r\nds words words words words words words words words words words words words =\r\nwords words words words words words words words words';
        const body = `--0016e68ee29c5d515f04cedf6733\r\nContent-Type: text/plain; charset=ISO-8859-1\r\nContent-Disposition: form-data; name=text\r\nContent-Transfer-Encoding: ${cte}\r\n\r\n${text}\r\n--0016e68ee29c5d515f04cedf6733\r\nContent-Type: text/plain; charset=ISO-8859-1\r\nContent-Disposition: form-data; name=submit\r\n\r\nSubmit\r\n--0016e68ee29c5d515f04cedf6733--`;
        const stream = stringToStream(body).pipeThrough(decodeStream('0016e68ee29c5d515f04cedf6733'));
        expect(await collectParts(stream)).toEqual([{ name: 'text', body: text }, { name: 'submit', body: 'Submit' }]);
      });
    });
  });

  describe('various line endings', () => {
    [
      'Foo\nBar',
      'Foo\nBar\n',
      'Foo\r\nBar',
      'Foo\r\nBar\r\n',
      'Foo\rBar',
      'Foo\rBar\r',
      '\x00\x01\x02\x09\x0a\x0b\x0c\x0d\x0e\x0f\x10',
    ].forEach((body, index) => {
      it(`test body ${index + 1}`, async () => {
        const str = `--BOUNDARY\r\nContent-Disposition: form-data; name="test"\r\n\r\n${body}\r\n--BOUNDARY--\r\n`;
        const stream = stringToStream(str).pipeThrough(decodeStream('BOUNDARY'));
        expect(await collectParts(stream)).toEqual([{ name: 'test', body }]);
      });
    });
  });
});
