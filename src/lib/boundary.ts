import { TOKEN } from './attributes.js';

const BOUNDARY = /^[0-9A-Za-z'()+_,\-./:=? ]{0,69}[0-9A-Za-z'()+_,\-./:=?]$/;

/**
 * Returns a random boundary of 48 hexadecimal characters, which is valid under RFC 2046.
 */
export function randomBoundary(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * Checks that a boundary can be safely used to decode data.
 */
export function assertDecodableBoundary(boundary: string) {
  if (!boundary || /[\r\n]/.test(boundary)) {
    throw new TypeError('The boundary must be a non-empty string without line breaks.');
  }
}

/**
 * Checks that a boundary follows RFC 2046, so other parsers can read the encoded data.
 */
export function assertEncodableBoundary(boundary: string) {
  if (!BOUNDARY.test(boundary)) {
    throw new TypeError('The boundary must be 1 to 70 characters from the RFC 2046 set, and must not end with a space.');
  }
}

/**
 * Formats a Content-Type parameter value, quoting it only when needed.
 */
export function formatParameterValue(value: string): string {
  return TOKEN.test(value) ? value : `"${value.replace(/(["\\])/g, '\\$1')}"`;
}
