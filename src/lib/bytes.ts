/**
 * Returns a Uint8Array view over the same memory as the given buffer or view, without copying.
 */
export function toUint8Array(input: ArrayBufferView | ArrayBuffer): Uint8Array {
  if (input instanceof Uint8Array) {
    return input;
  }
  if (ArrayBuffer.isView(input)) {
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  }
  if (Object.prototype.toString.call(input) === '[object ArrayBuffer]') {
    return new Uint8Array(input);
  }
  throw new TypeError('Expected an ArrayBuffer or ArrayBufferView chunk.');
}

export function concatBytes(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const result = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }
  return result;
}

/**
 * Maps each byte to the character with the same code, the form that the Headers API stores raw header bytes in.
 */
export function bytesToByteString(bytes: Uint8Array): string {
  let result = '';
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    result += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  }
  return result;
}

export function byteStringToBytes(str: string): Uint8Array {
  return Uint8Array.from(str, (char) => char.charCodeAt(0));
}

/**
 * Reads a header value from the Headers API as UTF-8 text.
 *
 * Returns the value unchanged when it holds characters that a byte string cannot.
 */
export function byteStringToText(str: string): string {
  return /[\u0100-\uffff]/.test(str) ? str : new TextDecoder().decode(byteStringToBytes(str));
}

/**
 * Encodes text as UTF-8 and stores it as a byte string, so the Headers API accepts any text.
 */
export function textToByteString(str: string): string {
  return bytesToByteString(new TextEncoder().encode(str));
}
