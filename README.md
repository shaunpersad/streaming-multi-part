# streaming-multi-part
Codec for working with multipart form data as streams. Targeted for use in Cloudflare Workers, and works in any runtime with web streams.

## Motivation
The web [FormData API](https://developer.mozilla.org/en-US/docs/Web/API/FormData) is handy, but loads all its data in memory.

This is inefficient, since form data often carries large items like images and other files.
Often these large items are only processed and uploaded elsewhere.

A stream interface makes these scenarios faster and more memory-friendly.

## How it works
Decoding produces a stream of parts (`ReadablePart`).
Each part's body is its own stream of that part's bytes (`Uint8Array` views of the original data, without copies).
Parts also carry their name, attributes such as the filename, and headers.

Encoding takes a stream of parts (`WritablePart`) and produces multipart bytes.

All the streams apply backpressure. The decoder reads input only as fast as you read part bodies, and the encoder reads part bodies only as fast as you read its output.

### The one rule: read or cancel each body
A part's body is a window into the input stream, so the decoder can't reach the next part until the current body is done.
For each part, do one of these before you ask for the next part:

- Read the body to the end.
- Cancel the body with `part.body.cancel()`. The decoder discards the rest of it and moves on.

If you collect parts first and read their bodies later, the stream waits forever for you to read the first body.
`filterStream` cancels the bodies of the parts it removes, and `mapperStream` cancels a body that your mapper replaced without reading.
These helpers hand a part on only when their reader asks for it. If their reader cancels, they cancel the body of any part they still hold.

### Errors and cancellation
- Any failure (malformed input, a size limit, an error from the source) errors the parts stream and the body being read. No reader is left waiting.
- If the input ends before the closing delimiter, the body being read errors. A truncated upload never looks complete.
- If you stop reading the parts stream (for example, you `break` out of a `for await` loop), the decoder still finishes the body you hold, then cancels the source.
  The rule above still applies to that body: read it or cancel it. The decoder can't tell a body you dropped from a body you will read later.

## API

### Decoding
- `decoder(input, options?): { boundary: string, stream: ReadableStream<ReadablePart> }`
  - `input` is a `Request`, a `string`, or a `ReadableStream` of bytes.
  - For a `Request`, the boundary comes from its `Content-Type` header. For the other inputs, pass `options.boundary`.
- `decodeStream(boundary, options?): { readable: ReadableStream<ReadablePart>, writable: WritableStream<ArrayBufferView> }`
  - The same decoder as a stream pair, for `pipeThrough()`.

Both take these limits. Each one causes an error when exceeded.

| Option | Default | Limits |
|---|---|---|
| `maxPartHeaderSize` | 16 KiB | The header block of one part, in bytes |
| `maxPartBodySize` | 100 MiB | The body of one part, in bytes |
| `maxTotalSize` | 1 GiB | The whole input, in bytes |
| `maxNumParts` | no limit | The number of parts |

### Encoding
- `encoder(boundary?): { contentType: string, boundary: string, stream: { readable: ReadableStream<Uint8Array>, writable: WritableStream<WritablePart> } }`
  - Write parts to `stream.writable` and read bytes from `stream.readable`.
  - `contentType` is a ready-made `Content-Type` header value that includes the boundary.
  - The boundary defaults to 48 random hexadecimal characters. A custom boundary must follow RFC 2046.

### Working with parts
- `filterStream(filter: (part) => boolean | Promise<boolean>): PartStream`
  - Keeps the parts for which `filter` returns `true`, and cancels the bodies of the rest.
- `mapperStream(mapper: (part) => WritablePart | Promise<WritablePart>): PartStream`
  - Replaces each part with the one `mapper` returns.
- `appendStream(appender: (written: string[]) => WritablePart | WritablePart[] | null | undefined | Promise<...>): PartStream`
  - Adds parts at the end. `appender` receives the names of the parts that came before.

### Parts
```typescript
type PartStream = { readable: ReadableStream<ReadablePart>, writable: WritableStream<ReadablePart> }; // use with pipeThrough()

type ReadablePart = {
  name: string,
  body: ReadableStream<Uint8Array>,
  attrs: Partial<Record<string, string>>, // Content-Disposition parameters, such as `filename`. Keys are case-insensitive.
  headers: Headers,
};

type WritablePart = {
  name: string,
  body: ReadableStream<Uint8Array> | string,
  attrs?: Partial<Record<string, string>>,
  headers?: Headers | HeadersInit,
};
```

`attrs` holds decoded text, so a UTF-8 filename such as `café.txt` reads as written.
`headers` holds the raw header bytes as a byte string, because the `Headers` API only accepts characters up to code 255.
Use `attrs` to read names and filenames.

> [!NOTE]
> **Cloudflare Workers:** workerd's `Headers` re-encodes characters above code 127 as UTF-8, and logs a warning when it does.
> So a header with a non-ASCII value, such as a `Content-Disposition` with `filename="café.txt"`, holds different bytes there than in Node or a browser.
> Passing those headers back to this library's encoder is safe, because it reads names and filenames from `attrs`.
> Do not copy `part.headers` as-is into a `fetch()` or `Response` on Workers, because the receiver gets the value encoded twice.
> Copy only the headers you need, or rebuild `Content-Disposition` from `attrs`.

Names and filenames follow the HTML form encoding: the encoder writes `"` as `%22`, a carriage return as `%0D`, and a line feed as `%0A`, and the decoder reverses this.
The encoder writes backslashes as they are, as browsers do.
The decoder also reads `\"` as an escaped quote, unless it ends the value, which is how a browser writes a name that ends with a backslash.
It also reads RFC 8187 extended parameters such as `filename*=UTF-8''...`.

### Helpers
- `streamToString(stream: ReadableStream<ArrayBufferView>): Promise<string>`
  - Reads a stream of UTF-8 bytes into a string. A leading byte order mark is kept.
- `stringToStream(str: string, chunkSize?: number): ReadableStream<Uint8Array>`
  - Converts a string to a stream of UTF-8 bytes, `chunkSize` bytes at a time.
- `searcherStream(searchValue: string | ArrayBufferView): TransformStream<ArrayBufferView, { data: Uint8Array, found: boolean }>`
  - Splits a byte stream into data and matches of `searchValue`.
- `replacerStream(searchValue, replaceValue): TransformStream<ArrayBufferView, Uint8Array>`
  - Replaces each match of `searchValue` with `replaceValue`.

## Examples

Read every part of a request:
```javascript
import { decoder, streamToString } from 'streaming-multi-part';

export default {
  async fetch(request) {
    for await (const part of decoder(request).stream) {
      console.log(`${part.name}: ${await streamToString(part.body)}`);
    }
    return new Response();
  },
};
```

Stream one file from an incoming request to another service:
```javascript
import { decoder, filterStream } from 'streaming-multi-part';

export default {
  async fetch(request) {
    const parts = decoder(request).stream.pipeThrough(filterStream((part) => part.name === 'image'));
    for await (const part of parts) {
      return fetch(`https://example.com/images/${encodeURIComponent(part.attrs.filename)}`, {
        method: 'POST',
        body: part.body, // the body streams straight from the request to the sub-request
        headers: { 'content-type': part.headers.get('content-type') ?? 'application/octet-stream' },
        duplex: 'half', // Node requires this for a stream body
      });
    }
    return new Response('No image found.', { status: 400 });
  },
};
```
Returning from inside the loop stops the parts stream. The decoder still delivers the whole image body to the sub-request.

Create a multipart body:
```javascript
import { encoder } from 'streaming-multi-part';

export default {
  async fetch() {
    const { contentType, stream } = encoder();
    const image = await fetch('https://example.com/images/cat.jpg');
    const parts = new ReadableStream({
      start(controller) {
        controller.enqueue({
          name: 'image',
          body: image.body, // stream the body straight from the sub-request
          attrs: { filename: 'cat.jpg' },
          headers: { 'content-type': 'image/jpeg' },
        });
        controller.enqueue({ name: 'caption', body: 'this is a cat' }); // strings work too
        controller.close();
      },
    });
    // pipeThrough() handles a failure on either side, such as the client disconnecting.
    return new Response(parts.pipeThrough(stream), { headers: { 'content-type': contentType } });
  },
};
```

Proxy a request: keep only the image and caption, lowercase the caption, add a default caption if one is missing, and send the result on.
No part body is ever held in memory as a whole:
```javascript
import {
  appendStream, decoder, encoder, filterStream, mapperStream,
} from 'streaming-multi-part';

export default {
  async fetch(request) {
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
            .pipeThrough(new TextDecoderStream())
            .pipeThrough(new TransformStream({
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
      duplex: 'half', // Node requires this for a stream body
    });
  },
};
```
