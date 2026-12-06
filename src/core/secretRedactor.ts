import type {
  RedactionCategory,
  RedactionEvent,
  RedactionResult,
} from './types.ts';

const ENTROPY_THRESHOLD = 3.6;
const ENTROPY_MIN_LENGTH = 20;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_DATE_RE =
  /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)?$/i;

const UNQUOTED_SAFE_VALUES = new Set([
  'null',
  'undefined',
  'true',
  'false',
  'string',
  'number',
  'integer',
  'boolean',
  'object',
  'array',
  'enum',
  'unknown',
]);

type RedactRecorder = (
  category: RedactionCategory,
  rule: string,
  label: string,
  rawSecret: string,
  entropyScore?: number
) => string;

const HEADER_NAMES =
  'Authorization|Proxy-Authorization|X-API-Key|Api-Key|X-Auth-Token|X-Secret-Key|Set-Cookie|Cookie';
const TOKEN_HEADER_NAMES =
  'Authorization|Proxy-Authorization|X-API-Key|Api-Key|X-Auth-Token|X-Secret-Key';
const KV_SECRET_KEYS =
  'api_key|apiKey|apikey|client_secret|clientSecret|api_secret|apiSecret|secret_key|secretKey|private_key|privateKey|access_token|accessToken|refresh_token|refreshToken|password|secret';

const TOKEN_PREFIX_RULES: Array<{
  regex: RegExp;
  rule: string;
  label: string;
}> = [
  {
    regex:
      /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    rule: 'pem-private-key',
    label: 'PRIVATE_KEY',
  },
  {
    regex:
      /(?<![A-Za-z0-9_.-])eyJ[A-Za-z0-9_-]{3,}\.[A-Za-z0-9_-]{3,}\.[A-Za-z0-9_-]{3,}(?![A-Za-z0-9_.-])/g,
    rule: 'jwt-token',
    label: 'JWT',
  },
  {
    regex: /(?<![A-Za-z0-9_])sk_live_[A-Za-z0-9_]{4,}/g,
    rule: 'stripe-live-key',
    label: 'STRIPE_KEY',
  },
  {
    regex: /(?<![A-Za-z0-9_])sk_test_[A-Za-z0-9_]{4,}/g,
    rule: 'stripe-test-key',
    label: 'STRIPE_KEY',
  },
  {
    regex: /(?<![A-Za-z0-9_])rk_live_[A-Za-z0-9_]{4,}/g,
    rule: 'stripe-restricted-key',
    label: 'STRIPE_KEY',
  },
  {
    regex: /(?<![A-Za-z0-9_])AIza[0-9A-Za-z_-]{8,}/g,
    rule: 'google-api-key',
    label: 'GOOGLE_API_KEY',
  },
  {
    regex: /(?<![A-Za-z0-9_])github_pat_[A-Za-z0-9_]{8,}/g,
    rule: 'github-pat',
    label: 'GITHUB_TOKEN',
  },
  {
    regex: /(?<![A-Za-z0-9_])ghp_[A-Za-z0-9]{8,}/g,
    rule: 'github-token',
    label: 'GITHUB_TOKEN',
  },
  {
    regex: /(?<![A-Za-z0-9_])gho_[A-Za-z0-9]{8,}/g,
    rule: 'github-oauth-token',
    label: 'GITHUB_TOKEN',
  },
  {
    regex: /(?<![A-Za-z0-9_])AKIA[0-9A-Z]{12,}/g,
    rule: 'aws-access-key',
    label: 'AWS_ACCESS_KEY',
  },
  {
    regex: /(?<![A-Za-z0-9_-])xoxb-[A-Za-z0-9-]{8,}/g,
    rule: 'slack-bot-token',
    label: 'SLACK_TOKEN',
  },
  {
    regex: /(?<![A-Za-z0-9_-])xoxp-[A-Za-z0-9-]{8,}/g,
    rule: 'slack-user-token',
    label: 'SLACK_TOKEN',
  },
  {
    regex: /(?<![A-Za-z0-9_-])sk-proj-[A-Za-z0-9_-]{8,}/g,
    rule: 'openai-project-key',
    label: 'OPENAI_KEY',
  },
  {
    regex: /(?<![A-Za-z0-9_-])sk-(?!proj-)[A-Za-z0-9_-]{12,}/g,
    rule: 'openai-key',
    label: 'OPENAI_KEY',
  },
];

/**
 * Computes Shannon entropy (bits per character) for an input string.
 */
export function shannonEntropy(input: string): number {
  if (!input) return 0;
  const freq = new Map<string, number>();
  for (const ch of input) {
    freq.set(ch, (freq.get(ch) ?? 0) + 1);
  }
  const len = input.length;
  let entropy = 0;
  for (const count of freq.values()) {
    const p = count / len;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

/**
 * Returns an irreversible preview of a secret without ever echoing the full raw value.
 */
export function maskPreview(secret: string): string {
  const trimmed = secret.trim();
  if (!trimmed || trimmed.length <= 4) {
    return '****';
  }
  if (trimmed.length <= 9) {
    return `${trimmed.slice(0, 1)}***${trimmed.slice(-1)}`;
  }
  if (trimmed.length <= 12) {
    return `${trimmed.slice(0, 2)}...${trimmed.slice(-2)}`;
  }
  return `${trimmed.slice(0, 4)}...${trimmed.slice(-4)}`;
}

function isPlaceholderOrTemplate(value: string): boolean {
  const trimmed = value.trim();
  return (
    /^<REDACTED_[A-Z0-9_]+>$/i.test(trimmed) ||
    /^<[A-Za-z_][A-Za-z0-9_-]*>$/.test(trimmed) ||
    /^\$\{[^}]+\}$/.test(trimmed) ||
    /^\{\{[^}]+\}\}$/.test(trimmed)
  );
}

function toRedactionLabel(key: string): string {
  return key
    .replace(/([a-z])([A-Z])/g, '$1_$2')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_');
}

function isSafeStructuralToken(token: string, trailingText: string): boolean {
  if (token.length < ENTROPY_MIN_LENGTH) return true;
  if (isPlaceholderOrTemplate(token)) return true;
  if (UUID_RE.test(token)) return true;
  if (ISO_DATE_RE.test(token)) return true;

  // Property keys in JSON / YAML / TS snippets (followed immediately by optional quote + colon)
  if (/^["'`]?[ \t]*:/.test(trailingText)) return true;

  // URL paths, host/path references, and MIME types
  if (token.startsWith('/')) return true;
  if (/^[a-z0-9_-]+(?:\/[a-z0-9_-]+){2,}$/.test(token)) return true;
  if (/^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,10}(?:\/[A-Za-z0-9_{}.-]+)+$/.test(token)) {
    return true;
  }
  if (
    /^(?:application|text|image|audio|video|multipart|font|model)\/[a-z0-9.+-]+$/i.test(
      token
    )
  ) {
    return true;
  }

  // Descriptive snake_case, SCREAMING_SNAKE_CASE, kebab-case, and dot.path identifiers
  if (/^[a-z]+(?:[0-9]{1,2})?(?:_[a-z]+(?:[0-9]{1,2})?)+$/.test(token)) {
    return true;
  }
  if (/^[A-Z]{2,}(?:_[A-Z]{2,}){2,}$/.test(token)) {
    return true;
  }
  if (/^[a-z]+(?:[0-9]{1,2})?(?:-[a-z]+(?:[0-9]{1,2})?){2,}$/.test(token)) {
    return true;
  }
  if (/^[a-z]+(?:_[a-z]+)*(?:\.[a-z]+(?:_[a-z]+)*){2,}$/.test(token)) {
    return true;
  }

  // camelCase / PascalCase identifiers (only ASCII letters, multi-char English-like humps)
  if (/^[A-Za-z]+$/.test(token)) {
    const isCamelOrPascal =
      /^(?:[a-z]{2,}|[A-Z][a-z]{2,})(?:[A-Z][a-z]{1,}|[A-Z]{2,4}(?=[A-Z][a-z]|$))+$/.test(
        token
      );
    if (isCamelOrPascal && /[a-z]{3,}/.test(token)) {
      return true;
    }
  }

  return false;
}

function headerLabelFor(
  headerName: string,
  scheme?: string
): { label: string; rule: string } {
  const lowerHeader = headerName.toLowerCase();
  const lowerScheme = scheme?.toLowerCase();
  if (lowerHeader === 'authorization' || lowerHeader === 'proxy-authorization') {
    if (lowerScheme === 'bearer') return { label: 'BEARER', rule: 'auth-bearer' };
    if (lowerScheme === 'basic') return { label: 'BASIC', rule: 'auth-basic' };
    if (lowerScheme === 'token') return { label: 'TOKEN', rule: 'auth-token' };
    return { label: 'AUTH', rule: 'auth-header' };
  }
  if (lowerHeader === 'x-api-key' || lowerHeader === 'api-key') {
    return { label: 'API_KEY', rule: 'api-key-header' };
  }
  if (lowerHeader === 'x-auth-token') {
    return { label: 'AUTH_TOKEN', rule: 'auth-token-header' };
  }
  if (lowerHeader === 'x-secret-key') {
    return { label: 'SECRET_KEY', rule: 'secret-key-header' };
  }
  return { label: 'COOKIE', rule: 'cookie-header' };
}

function redactHeaderValue(
  headerName: string,
  rawVal: string,
  record: RedactRecorder,
  checkSafeKeyword = false
): string | null {
  const trimmed = rawVal.trim();
  if (!trimmed || isPlaceholderOrTemplate(trimmed)) return null;
  if (checkSafeKeyword && UNQUOTED_SAFE_VALUES.has(trimmed.toLowerCase())) {
    return null;
  }

  const lower = headerName.toLowerCase();
  const isAuth = lower === 'authorization' || lower === 'proxy-authorization';
  if (isAuth && /^(Bearer|Basic|Token)$/i.test(trimmed)) return null;

  const schemeMatch = isAuth
    ? trimmed.match(/^(Bearer|Basic|Token)[ \t]+(.+)$/i)
    : null;
  if (schemeMatch) {
    const secretPart = schemeMatch[2].trim();
    if (!secretPart || isPlaceholderOrTemplate(secretPart)) return null;
    if (checkSafeKeyword && UNQUOTED_SAFE_VALUES.has(secretPart.toLowerCase())) {
      return null;
    }
    const { label, rule } = headerLabelFor(headerName, schemeMatch[1]);
    return `${schemeMatch[1]} ${record('header', rule, label, secretPart)}`;
  }

  const { label, rule } = headerLabelFor(headerName);
  return record('header', rule, label, trimmed);
}

function scrubHeaders(input: string, record: RedactRecorder): string {
  // 1a. JSON / JS key-value header objects: "Authorization": "Bearer ..."
  const jsonHeaderRe = new RegExp(
    `(["'\`])(${HEADER_NAMES})\\1([ \\t]*:[ \\t]*)(["'\`])([^\\r\\n]*?)\\4`,
    'gi'
  );
  let text = input.replace(
    jsonHeaderRe,
    (full, keyQ: string, name: string, sep: string, valQ: string, val: string) => {
      const replacement = redactHeaderValue(name, val, record);
      return replacement ? `${keyQ}${name}${keyQ}${sep}${valQ}${replacement}${valQ}` : full;
    }
  );

  // 1b. Quoted cURL / markdown headers: -H "Authorization: Bearer ..." or `X-API-Key: ...`
  const quotedHeaderRe = new RegExp(
    `(["'\`])((${HEADER_NAMES})[ \\t]*:[ \\t]*)([^\\r\\n]*?)\\1`,
    'gi'
  );
  text = text.replace(
    quotedHeaderRe,
    (full, quote: string, prefix: string, name: string, rawVal: string) => {
      const replacement = redactHeaderValue(name, rawVal, record);
      return replacement ? `${quote}${prefix}${replacement}${quote}` : full;
    }
  );

  // 1c. Unquoted HTTP / prose token headers (single value) and Cookie lines
  const unquotedTokenHeaderRe = new RegExp(
    `(^|[\\s(])(${TOKEN_HEADER_NAMES})([ \\t]*:[ \\t]*)(?:(?:Bearer|Basic|Token)[ \\t]+)?([^\\s"'\`<>()[\\]{},;]+)`,
    'gim'
  );
  text = text.replace(
    unquotedTokenHeaderRe,
    (full, lead: string, name: string, sep: string) => {
      const rawVal = full.slice(lead.length + name.length + sep.length);
      const replacement = redactHeaderValue(name, rawVal, record, true);
      return replacement ? `${lead}${name}${sep}${replacement}` : full;
    }
  );

  const unquotedCookieHeaderRe =
    /(^|[\s(])(Set-Cookie|Cookie)([ \t]*:[ \t]*)([^\r\n"'`]+)/gim;
  text = text.replace(
    unquotedCookieHeaderRe,
    (full, lead: string, name: string, sep: string, rawVal: string) => {
      const replacement = redactHeaderValue(name, rawVal, record, true);
      return replacement ? `${lead}${name}${sep}${replacement}` : full;
    }
  );

  // 1d. cURL -u / --user user:pass
  return text.replace(
    /(^|\s)(-u|--user)([ \t]+)(?:(["'])([^"'\r\n]+:[^"'\r\n]*)\4|([^\s"':]+:[^\s"']*))/g,
    (
      full,
      lead: string,
      flag: string,
      space: string,
      quote: string | undefined,
      quotedCreds: string | undefined,
      bareCreds: string | undefined
    ) => {
      const creds = quotedCreds ?? bareCreds ?? '';
      if (!creds || isPlaceholderOrTemplate(creds)) return full;
      const ph = record('header', 'curl-basic-user', 'BASIC', creds);
      return quote
        ? `${lead}${flag}${space}${quote}${ph}${quote}`
        : `${lead}${flag}${space}${ph}`;
    }
  );
}

function scrubUrlAndQuery(input: string, record: RedactRecorder): string {
  let text = input.replace(
    /(https?:\/\/)([^/\s"'`<>@]+:[^/\s"'`<>@]*)@/gi,
    (full, proto: string, userinfo: string) => {
      if (!userinfo || isPlaceholderOrTemplate(userinfo)) return full;
      const ph = record('query', 'url-credentials', 'URL_AUTH', userinfo);
      return `${proto}${ph}@`;
    }
  );

  return text.replace(
    /([?&])(api_key|apikey|api-key|access_token|access-token|refresh_token|client_secret|api_secret|secret_key|private_key|password|passwd|pwd|token|secret|auth|key)=([^&#\s"'`)><]+)/gi,
    (full, prefix: string, key: string, val: string) => {
      if (!val || isPlaceholderOrTemplate(val)) return full;
      const ph = record('query', 'query-secret-param', `QUERY_${toRedactionLabel(key)}`, val);
      return `${prefix}${key}=${ph}`;
    }
  );
}

function scrubTokenPrefixes(input: string, record: RedactRecorder): string {
  let text = input;
  for (const { regex, rule, label } of TOKEN_PREFIX_RULES) {
    text = text.replace(regex, (match) =>
      record('token-prefix', rule, label, match)
    );
  }
  return text;
}

function scrubKvSecrets(input: string, record: RedactRecorder): string {
  const quotedKvRe = new RegExp(
    `(["'\`])(${KV_SECRET_KEYS})\\1([ \\t]*:[ \\t]*)(["'\`])([^\\r\\n]*?)\\4`,
    'gi'
  );
  let text = input.replace(
    quotedKvRe,
    (full, keyQ: string, key: string, sep: string, valQ: string, val: string) => {
      const trimmed = val.trim();
      if (!trimmed || isPlaceholderOrTemplate(trimmed)) return full;
      const ph = record('kv-secret', 'kv-secret-field', toRedactionLabel(key), trimmed);
      return `${keyQ}${key}${keyQ}${sep}${valQ}${ph}${valQ}`;
    }
  );

  const bareKvRe = new RegExp(
    `(?<![A-Za-z0-9_])(${KV_SECRET_KEYS})([ \\t]*[:=][ \\t]*)(?:(["'\`])([^\\r\\n]*?)\\3|([^\\s"'\`,;}\\]()<>{\\[]+))`,
    'gi'
  );
  return text.replace(
    bareKvRe,
    (
      full,
      key: string,
      sep: string,
      valQ: string | undefined,
      quotedVal: string | undefined,
      bareVal: string | undefined
    ) => {
      const val = (quotedVal ?? bareVal ?? '').trim();
      if (!val || isPlaceholderOrTemplate(val)) return full;
      if (!valQ && UNQUOTED_SAFE_VALUES.has(val.toLowerCase())) return full;
      const ph = record('kv-secret', 'kv-secret-field', toRedactionLabel(key), val);
      return valQ ? `${key}${sep}${valQ}${ph}${valQ}` : `${key}${sep}${ph}`;
    }
  );
}

function scrubHighEntropyTokens(input: string, record: RedactRecorder): string {
  const entropyScanRe =
    /(?:https?|wss?):\/\/(?:<REDACTED_[A-Z0-9_]+>|\{[A-Za-z0-9_]+\}|[^\s"'`()\[\]{}<>,;])+|<REDACTED_[A-Z0-9_]+>|<[A-Za-z_][A-Za-z0-9_-]*>|\$\{[^}]+\}|\{\{[^}]+\}\}|\d{4}-\d{2}-\d{2}(?:[Tt ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:[Zz]|[+-]\d{2}:?\d{2})?)?|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}|(\/?[A-Za-z0-9_/+~-]+(?:\.[A-Za-z0-9_/+~-]+)*={0,2})/g;

  return input.replace(
    entropyScanRe,
    (full, candidate: string | undefined, offset: number, source: string) => {
      if (!candidate) return full;
      const trailing = source.slice(offset + full.length);
      if (isSafeStructuralToken(candidate, trailing)) return full;

      const score = shannonEntropy(candidate);
      if (score < ENTROPY_THRESHOLD) return full;

      const roundedScore = Math.round(score * 100) / 100;
      return record(
        'entropy',
        'high-entropy-token',
        'ENTROPY_SECRET',
        candidate,
        roundedScore
      );
    }
  );
}

/**
 * Deterministically scrubs sensitive headers, URL credentials/query parameters,
 * known token prefixes/PEM blocks, JSON/KV secret fields, and high-entropy tokens
 * before input leaves the browser or enters local parsing.
 */
export function scrubSecretsPreFlight(
  input: string,
  target: 'outbound-llm' | 'local-parse' = 'outbound-llm'
): RedactionResult {
  const redactions: RedactionEvent[] = [];
  const byCategory: Record<RedactionCategory, number> = {
    header: 0,
    query: 0,
    'token-prefix': 0,
    'kv-secret': 0,
    entropy: 0,
  };
  let counter = 0;

  const record: RedactRecorder = (
    category,
    rule,
    label,
    rawSecret,
    entropyScore
  ) => {
    counter += 1;
    const placeholder = `<REDACTED_${label}_${counter}>`;
    byCategory[category] += 1;
    const event: RedactionEvent = {
      id: `redaction-${counter}`,
      rule,
      category,
      placeholder,
      maskedPreview: maskPreview(rawSecret),
      target,
      timestamp: new Date().toISOString(),
    };
    if (typeof entropyScore === 'number') {
      event.entropyScore = entropyScore;
    }
    redactions.push(event);
    return placeholder;
  };

  let scrubbed = scrubHeaders(input, record);
  scrubbed = scrubUrlAndQuery(scrubbed, record);
  scrubbed = scrubTokenPrefixes(scrubbed, record);
  scrubbed = scrubKvSecrets(scrubbed, record);
  scrubbed = scrubHighEntropyTokens(scrubbed, record);

  return {
    scrubbedText: scrubbed,
    redactions,
    stats: {
      total: redactions.length,
      byCategory,
    },
  };
}
