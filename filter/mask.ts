// Masks the common shapes of personal data and secrets in text that came
// from a customer's logs (error messages, logged SQL statements) before it is
// shown or stored. Pattern-based: it can't catch everything, which is why
// only failures and schema changes are kept, and only for a limited time.

export function maskSecrets(text: string): string {
  return text
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '[email]')
    .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]+/g, '[jwt]')
    .replace(/\b(sb_(secret|publishable)_|sk_|pk_|re_)[\w-]{8,}/g, '[key]')
    .replace(/\b(bearer)\s+[\w.-]{12,}/gi, '$1 [token]')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '[uuid]')
    // alter role … password '…', create user … password '…'
    .replace(/\b(password)\s+'(?:[^']|'')*'/gi, "$1 '[hidden]'");
}

// Card numbers: 14 to 19 digits that pass the check digit, so ids and
// millisecond timestamps (13 digits) are left alone.
function maskCards(text: string): string {
  return text.replace(/(?<![\w.-])[3-6]\d(?:[ -]?\d){12,17}(?![\w-])/g, (match) => {
    const digits = match.replace(/\D/g, '');
    let sum = 0;
    for (let i = 0; i < digits.length; i++) {
      let d = Number(digits[digits.length - 1 - i]);
      if (i % 2) d = d > 4 ? d * 2 - 9 : d * 2;
      sum += d;
    }
    return sum % 10 ? match : '[card]';
  });
}

// PostgREST parameters that describe the query's shape, not a row's value.
const SHAPE_PARAMS = new Set(['select', 'order', 'limit', 'offset', 'columns', 'on_conflict']);
const OPERATOR = /^((?:not\.)?(?:eq|neq|gte?|lte?|i?like|i?match|is|in|cs|cd|ov|sl|sr|nxl|nxr|adj|(?:pl|ph|w)?fts)(?:\(\w+\))?)\./;

// Removes what a row or a form field held from a log line, by where it stands
// rather than by what it looks like, so a name goes as surely as an e-mail:
// filter values in a URL, and the values Postgres quotes back in its errors.
// Table, column, constraint and type names stay: the diagnosis reads those.
// A message the app or a database function wrote itself has no known shape;
// there only the patterns in maskSecrets apply.
export function scrubValues(text: string): string {
  const scrubbed = text
    .replace(/([?&])([^=&\s|]+)=([^&\s|"'`<>]*)/g, (whole, sep: string, key: string, value: string) => {
      if (!value || SHAPE_PARAMS.has(key.split('.').at(-1)!)) return whole;
      const operator = value.match(OPERATOR)?.[1];
      return `${sep}${key}=${operator ? `${operator}.` : ''}[value]`;
    })
    // Key (email)=(a@b.co) already exists.
    .replace(/\b(key \((?:[^()\n]|\([^()\n]*\))*\)=)\([\s\S]*?(?:\)(?= (?:already exists|is not present|is still referenced|is duplicated|conflicts with)|\.?\s*(?:["'`\n]|$))|$)/gi, '$1([value])')
    // Failing row contains (1, Ada, ...).
    .replace(/(failing row contains )\([\s\S]*?(?:\)(?=\.?\s*(?:["'`\n]|$))|$)/gi, '$1([values])')
    // invalid input syntax for type uuid: "...", malformed array literal: "..."
    .replace(/\b((?:invalid input (?:syntax for [\w ]+|value for enum [\w."\\]+)|malformed \w+ literal|field value out of range): )(\\?["'])[\s\S]*?(?:\2(?=\s*(?:["'`,}\\\n]|$))|$)/gi, '$1$2[value]$2')
    // value "..." is out of range for type integer; Token "..." is invalid.
    .replace(/\b((?:value|token) )(\\?")[^\n]*?\2(?= is (?:out of range|invalid))/gi, '$1$2[value]$2');
  return maskCards(maskSecrets(scrubbed));
}
