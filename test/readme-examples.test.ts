// Runs the README examples on each runtime. Each handler is a copy of a README example, so update both together.
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  WritablePart, appendStream, decoder, encoder, filterStream, mapperStream, streamToString,
} from '../src';

// The DOM types lack `duplex`, and they do not accept TextDecoderStream in pipeThrough(). The README examples are JavaScript, so only this file needs the casts.
type Sent = { url: string, contentType: string | null, body: string };

function stubFetch(responses: Record<string, string> = {}) {
  const sent: Sent[] = [];
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit & { duplex?: 'half' }) => {
    // A real Request applies the runtime's rules, such as Node's rule for stream bodies.
    const request = new Request(input, init);
    sent.push({ url: request.url, contentType: request.headers.get('content-type'), body: request.body ? await request.text() : '' });
    return new Response(responses[input] ?? 'ok');
  });
  return sent;
}

async function formRequest(fields: [string, string | File][]) {
  const form = new FormData();
  fields.forEach(([name, value]) => form.append(name, value));
  const encoded = new Request('http://localhost/', { method: 'POST', body: form });
  return new Request('http://localhost/', {
    method: 'POST',
    headers: { 'content-type': encoded.headers.get('content-type')! },
    body: await encoded.text(),
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('README examples', () => {
  it('reads every part of a request', async () => {
    const logs: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((line: string) => logs.push(line));
    const handler = {
      async fetch(request: Request) {
        for await (const part of decoder(request).stream) {
          console.log(`${part.name}: ${await streamToString(part.body)}`);
        }
        return new Response();
      },
    };
    const response = await handler.fetch(await formRequest([['a', 'one'], ['b', 'two']]));
    expect(response.status).toBe(200);
    expect(logs).toEqual(['a: one', 'b: two']);
  });

  it('streams one file to another service', async () => {
    const sent = stubFetch();
    const handler = {
      async fetch(request: Request) {
        const parts = decoder(request).stream.pipeThrough(filterStream((part) => part.name === 'image'));
        for await (const part of parts) {
          return fetch(`https://example.com/images/${encodeURIComponent(part.attrs.filename!)}`, {
            method: 'POST',
            body: part.body,
            headers: { 'content-type': part.headers.get('content-type') ?? 'application/octet-stream' },
            duplex: 'half',
          } as RequestInit);
        }
        return new Response('No image found.', { status: 400 });
      },
    };
    const image = new File(['fake jpeg bytes'], 'cat 1.jpg', { type: 'image/jpeg' });
    const response = await handler.fetch(await formRequest([['caption', 'hi'], ['image', image], ['other', 'x']]));
    expect(await response.text()).toBe('ok');
    expect(sent).toEqual([{ url: 'https://example.com/images/cat%201.jpg', contentType: 'image/jpeg', body: 'fake jpeg bytes' }]);
  });

  it('creates a multipart body', async () => {
    stubFetch({ 'https://example.com/images/cat.jpg': 'cat bytes' });
    const handler = {
      async fetch() {
        const { contentType, stream } = encoder();
        const image = await fetch('https://example.com/images/cat.jpg');
        const parts = new ReadableStream<WritablePart>({
          start(controller) {
            controller.enqueue({
              name: 'image',
              body: image.body!,
              attrs: { filename: 'cat.jpg' },
              headers: { 'content-type': 'image/jpeg' },
            });
            controller.enqueue({ name: 'caption', body: 'this is a cat' });
            controller.close();
          },
        });
        return new Response(parts.pipeThrough(stream), { headers: { 'content-type': contentType } });
      },
    };
    const response = await handler.fetch();
    const form = await new Request('http://localhost/', { method: 'POST', headers: response.headers, body: await response.text() }).formData();
    const image = form.get('image') as File;
    expect([image.name, image.type, await image.text(), form.get('caption')]).toEqual(['cat.jpg', 'image/jpeg', 'cat bytes', 'this is a cat']);
  });

  it.each([
    ['keeps and lowercases a caption', [['image', 'IMG'], ['junk', 'x'], ['caption', 'A CAT']], 'a cat'],
    ['adds a default caption', [['image', 'IMG'], ['junk', 'x']], 'this is the default caption'],
  ] as const)('proxies a request: %s', async (_, fields, caption) => {
    const sent = stubFetch();
    const handler = {
      async fetch(request: Request) {
        const encode = encoder();
        const body = decoder(request).stream
          .pipeThrough(filterStream((part) => ['image', 'caption'].includes(part.name)))
          .pipeThrough(mapperStream((part) => {
            if (part.name !== 'caption') {
              return part;
            }
            return {
              ...part,
              body: part.body
                .pipeThrough(new TextDecoderStream() as TransformStream<Uint8Array, string>)
                .pipeThrough(new TransformStream<string, string>({
                  transform(chunk, controller) {
                    controller.enqueue(chunk.toLowerCase());
                  },
                }))
                .pipeThrough(new TextEncoderStream()),
            };
          }))
          .pipeThrough(appendStream((written) => (
            written.includes('caption') ? [] : [{ name: 'caption', body: 'this is the default caption' }]
          )))
          .pipeThrough(encode.stream);
        return fetch('https://example.com/images', {
          method: 'POST',
          headers: { 'content-type': encode.contentType },
          body,
          duplex: 'half',
        } as RequestInit);
      },
    };
    await handler.fetch(await formRequest(fields.map(([name, value]) => [name, value])));
    const form = await new Request('http://localhost/', { method: 'POST', headers: { 'content-type': sent[0].contentType! }, body: sent[0].body }).formData();
    expect([...form.keys()]).toEqual(['image', 'caption']);
    expect([form.get('image'), form.get('caption')]).toEqual(['IMG', caption]);
  });
});
