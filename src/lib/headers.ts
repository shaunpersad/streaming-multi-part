import { bytesToByteString } from './bytes.js';

/**
 * Parses a part's header block, the bytes between the delimiter line and the blank line before the body.
 *
 * Splits each header on its first colon, so values may contain colons.
 * Joins folded continuation lines (lines that start with a space or tab) to the header above them.
 * Keeps each header value as raw bytes in a byte string, since the Headers API rejects other text.
 */
export default function parseHeaderBlock(block: Uint8Array): Headers {
  const lines = bytesToByteString(block).split('\r\n');
  const unfolded: string[] = [];
  for (const line of lines) {
    if (/^[ \t]/.test(line) && unfolded.length > 0) {
      unfolded[unfolded.length - 1] += ` ${line.trim()}`;
    } else if (line !== '') {
      unfolded.push(line);
    }
  }

  const headers = new Headers();
  for (const line of unfolded) {
    const colon = line.indexOf(':');
    const name = colon === -1 ? '' : line.slice(0, colon).trim();
    if (!name) {
      throw new Error(`Malformed part header: ${JSON.stringify(line)}`);
    }
    headers.append(name, line.slice(colon + 1).trim());
  }
  return headers;
}
