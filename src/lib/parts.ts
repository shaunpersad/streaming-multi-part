import stringToStream from '../stringToStream.js';
import { ContentDispositionAttributes, decodeAttributes, encodeAttributes } from './attributes.js';
import { byteStringToText, textToByteString } from './bytes.js';

export type { ContentDispositionAttributes };

/**
 * Anything the Headers constructor accepts. Derived from the constructor, since Node's types have no global `HeadersInit`.
 */
export type HeadersLike = ConstructorParameters<typeof Headers>[0];

export type ReadablePart = {
  name: string,
  body: ReadableStream<Uint8Array>,
  attrs: ContentDispositionAttributes,
  headers: Headers,
};

export type WritablePart = {
  name: ReadablePart['name'],
  body: ReadablePart['body'] | string,
  attrs?: ReadablePart['attrs'],
  headers?: ReadablePart['headers'] | HeadersLike,
};

export function toReadablePart(part: WritablePart): ReadablePart {
  const headers = new Headers(part.headers);
  const contentDisposition = byteStringToText(headers.get('Content-Disposition') || '');
  const attrs = decodeAttributes(contentDisposition, { ...part.attrs, name: part.name });
  headers.set('Content-Disposition', textToByteString(encodeAttributes(attrs, 'form-data')));
  const body = typeof part.body === 'string' ? stringToStream(part.body) : part.body;
  return {
    name: attrs.name ?? '',
    body,
    attrs,
    headers,
  };
}

/**
 * Discards a part's body so a decoder can move on to the next part.
 *
 * Leaves the body alone if something is already reading it.
 */
export async function discardBody(part: ReadablePart) {
  if (!part.body.locked) {
    await part.body.cancel();
  }
}
