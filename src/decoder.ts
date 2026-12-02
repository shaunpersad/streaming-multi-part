import decodeStream, { DecodeStreamOptions } from './decodeStream.js';
import { decodeAttributes } from './lib/attributes.js';
import { ReadablePart } from './lib/parts.js';
import stringToStream from './stringToStream.js';

export type DecodedMultipart = {
  boundary: string,
  stream: ReadableStream<ReadablePart>,
};

export type DecoderOptions = DecodeStreamOptions;

/**
 * Checks for a readable stream by shape, so streams from an iframe, a worker library, or a polyfill also count.
 */
function isReadableStream(input: unknown): input is ReadableStream<ArrayBufferView> {
  return typeof (input as ReadableStream | null)?.getReader === 'function';
}

function fromRequest(request: Request) {
  const contentType = request.headers.get('Content-Type') || '';
  if (!/^\s*multipart\//i.test(contentType)) {
    throw new Error('The request content-type is not multipart.');
  }
  const { boundary } = decodeAttributes(contentType);
  if (!boundary) {
    throw new Error('No boundary found in content-type header.');
  }
  if (!request.body) {
    throw new Error('Request has no body.');
  }
  return { boundary, readable: request.body };
}

/**
 * Decodes a multipart request, string, or byte stream into a stream of parts.
 */
export default function decoder(input: Request, options?: DecoderOptions): DecodedMultipart;
export default function decoder(input: string, options: DecoderOptions & { boundary: string }): DecodedMultipart;
export default function decoder(input: ReadableStream<ArrayBufferView>, options: DecoderOptions & { boundary: string }): DecodedMultipart;
export default function decoder(input: string | ReadableStream<ArrayBufferView>, options: DecoderOptions & { boundary: string }): DecodedMultipart;
export default function decoder(input: Request | string | ReadableStream<ArrayBufferView>, options: DecoderOptions & { boundary?: string } = {}): DecodedMultipart {
  const { boundary, readable } = typeof input === 'string' || isReadableStream(input)
    ? { boundary: options.boundary, readable: typeof input === 'string' ? stringToStream(input) : input }
    : fromRequest(input);
  if (!boundary) {
    throw new Error('No boundary found in options.');
  }
  return {
    boundary,
    stream: readable.pipeThrough(decodeStream(boundary, options)),
  };
}
