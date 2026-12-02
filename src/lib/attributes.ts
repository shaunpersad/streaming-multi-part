export type ContentDispositionAttributes = Partial<Record<string, string>>;

export const TOKEN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
const FORM_DATA_ESCAPED = ['name', 'filename'];
const PARAMETER_ORDER: Record<string, number> = { name: 0, filename: 1 };

/**
 * Splits a header value on semicolons that sit outside quoted strings.
 */
function splitParameters(str: string): string[] {
  const segments: string[] = [];
  let current = '';
  let quoted = false;
  for (let index = 0; index < str.length; index++) {
    const char = str[index];
    const isQuotedPair = quoted && char === '\\' && (str[index + 1] === '"' || str[index + 1] === '\\');
    if (isQuotedPair) {
      current += char + str[++index];
      continue;
    }
    if (char === ';' && !quoted) {
      segments.push(current);
      current = '';
      continue;
    }
    if (char === '"') {
      quoted = !quoted;
    }
    current += char;
  }
  segments.push(current);
  return segments;
}

function unquote(raw: string): string {
  const value = raw.trim();
  if (!value.startsWith('"')) {
    return value;
  }
  const inner = value.endsWith('"') && value.length > 1 ? value.slice(1, -1) : value.slice(1);
  return inner.replace(/\\(["\\])/g, '$1');
}

/**
 * Decodes an RFC 8187 extended value such as `UTF-8''na%C3%AFve.txt`.
 */
function decodeExtendedValue(raw: string): string | undefined {
  const match = /^([^']*)'[^']*'(.*)$/.exec(raw.trim());
  if (!match) {
    return undefined;
  }
  const [, charset, encoded] = match;
  try {
    if (charset.toLowerCase() === 'utf-8') {
      return decodeURIComponent(encoded);
    }
    return encoded.replace(/%([0-9A-Fa-f]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
  } catch {
    return undefined;
  }
}

/**
 * Reverses the escaping that the HTML form encoding applies to names and filenames.
 */
function unescapeFormData(value: string): string {
  return value.replace(/%0A/g, '\n').replace(/%0D/g, '\r').replace(/%22/g, '"');
}

function escapeFormData(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\n/g, '%0A')
    .replace(/\r/g, '%0D')
    .replace(/"/g, '%22');
}

function caseInsensitive(attrs: ContentDispositionAttributes): ContentDispositionAttributes {
  return new Proxy(attrs, {
    get(target, key): string | undefined {
      return typeof key === 'string' ? target[key.toLowerCase()] : undefined;
    },
    ownKeys(target): ArrayLike<string | symbol> {
      return Object.keys(target);
    },
    has(target, key): boolean {
      return typeof key === 'string' && key.toLowerCase() in target;
    },
  });
}

/**
 * Parses the parameters of a header value such as Content-Disposition or Content-Type.
 *
 * Keys are case-insensitive. Values in `additional` take priority over values in the string.
 * An extended parameter such as `filename*` takes priority over its plain form.
 */
export function decodeAttributes(str: string, additional: ContentDispositionAttributes = {}): ContentDispositionAttributes {
  const parsed: ContentDispositionAttributes = {};
  const extended: ContentDispositionAttributes = {};
  for (const segment of splitParameters(str)) {
    const equals = segment.indexOf('=');
    if (equals === -1) {
      continue;
    }
    const key = segment.slice(0, equals).trim().toLowerCase();
    const rawValue = segment.slice(equals + 1);
    if (key.endsWith('*')) {
      extended[key.slice(0, -1)] ??= decodeExtendedValue(rawValue);
      continue;
    }
    const value = unquote(rawValue);
    if (key && value && parsed[key] === undefined) {
      parsed[key] = FORM_DATA_ESCAPED.includes(key) ? unescapeFormData(value) : value;
    }
  }
  const overrides = Object.fromEntries(
    Object.entries(additional)
      .filter(([, value]) => typeof value === 'string' && value !== '')
      .map(([key, value]) => [key.toLowerCase(), value]),
  );
  const definedExtended = Object.fromEntries(Object.entries(extended).filter(([, value]) => value !== undefined));
  return caseInsensitive({ ...parsed, ...definedExtended, ...overrides });
}

/**
 * Serializes parameters for a Content-Disposition header, after any leading values such as `form-data`.
 */
export function encodeAttributes(attrs: ContentDispositionAttributes, ...additional: string[]): string {
  // Browsers write `name` first and `filename` second, and some parsers expect that order.
  const rank = (key: string) => PARAMETER_ORDER[key] ?? Infinity;
  const params = Object.entries(attrs)
    .filter(([, value]) => typeof value === 'string' && value !== '')
    .sort(([a], [b]) => rank(a) - rank(b))
    .map(([key, value]) => {
      if (!TOKEN.test(key)) {
        throw new TypeError(`Invalid attribute name: ${JSON.stringify(key)}`);
      }
      return `${key}="${escapeFormData(value as string)}"`;
    });
  return [...additional, ...params].filter((p) => p.trim()).join('; ');
}
