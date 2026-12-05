import { toPascalCase } from './naming.ts';
import type {
  ContractParam,
  FieldFormat,
  FlatFieldDescriptor,
  FlatGeminiContractOutput,
  HttpMethod,
} from './types.ts';

const SENSITIVE_HEADER_KEYS = new Set([
  'authorization',
  'x-api-key',
  'api-key',
  'x-auth-token',
  'cookie',
  'set-cookie',
]);

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ISO_DATE_RE =
  /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})?)?$/;
const URI_RE = /^https?:\/\/[^\s]+$/i;

/**
 * Strips // line comments, /* block comments * /, and trailing commas outside string literals.
 */
export function sanitizeMessyJson(raw: string): string {
  let out = '';
  let inString = false;
  let quoteChar = '"';
  let escaped = false;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    const next = raw[i + 1];

    if (inString) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === quoteChar) {
        inString = false;
      }
      continue;
    }

    if (ch === '"' || ch === "'") {
      inString = true;
      quoteChar = ch;
      out += '"';
      continue;
    }

    // Line comment
    if (ch === '/' && next === '/') {
      while (i < raw.length && raw[i] !== '\n') i++;
      out += '\n';
      continue;
    }

    // Block comment
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < raw.length && !(raw[i] === '*' && raw[i + 1] === '/')) i++;
      i++;
      continue;
    }

    out += ch;
  }

  // Remove trailing commas before } or ]
  return out.replace(/,\s*([}\]])/g, '$1').trim();
}

export function inferStringFormat(key: string, value: string): FieldFormat {
  const lowerKey = key.toLowerCase();
  if (UUID_RE.test(value)) return 'uuid';
  if (EMAIL_RE.test(value)) return 'email';
  if (ISO_DATE_RE.test(value)) return 'date-time';
  if (URI_RE.test(value)) return 'uri';
  if (
    (lowerKey.includes('currency') || lowerKey === 'curr') &&
    /^[A-Z]{3}$/.test(value)
  ) {
    return 'currency';
  }
  return 'none';
}

function inferNumericRange(key: string): {
  minValue: number | null;
  maxValue: number | null;
} {
  const k = key.toLowerCase();
  if (k.includes('amount') || k.includes('price') || k.includes('total') || k.includes('qty') || k.includes('quantity') || k.includes('count')) {
    return { minValue: 0, maxValue: null };
  }
  if (k.includes('percent') || k.includes('score') || k.includes('confidence')) {
    return { minValue: 0, maxValue: 100 };
  }
  return { minValue: null, maxValue: null };
}

function makeField(
  path: string,
  target: 'request' | 'response',
  overrides: Partial<FlatFieldDescriptor>
): FlatFieldDescriptor {
  return {
    path,
    target,
    type: 'unknown',
    required: true,
    nullable: false,
    format: 'none',
    enumValues: [],
    minValue: null,
    maxValue: null,
    example: '',
    description: '',
    confidence: 'high',
    ambiguityNote: '',
    ...overrides,
  };
}

function inferEnumHint(key: string, value: string): string[] {
  const k = key.toLowerCase();
  if (k === 'status' || k.endsWith('_status') || k === 'state') {
    const base = new Set([value, 'pending', 'completed', 'failed']);
    return Array.from(base).slice(0, 4);
  }
  if (k === 'severity' || k === 'priority' || k === 'tier') {
    const base = new Set([value, 'low', 'medium', 'high']);
    return Array.from(base).slice(0, 4);
  }
  return [];
}

/**
 * Flattens an arbitrary JSON sample into FlatFieldDescriptor entries with
 * confidence scores and explicit ambiguity flags for nulls / empty arrays / unknown unions.
 */
export function extractFlatFieldsFromValue(
  value: unknown,
  target: 'request' | 'response',
  prefix = '',
  out: FlatFieldDescriptor[] = []
): FlatFieldDescriptor[] {
  const leafName = prefix.split('.').pop()?.replace('[]', '') || 'root';

  if (value === null) {
    out.push(
      makeField(prefix || 'value', target, {
        type: 'string',
        required: false,
        nullable: true,
        example: 'null',
        confidence: 'low',
        ambiguityNote:
          'Sample value is null; true runtime type (string/object/number) cannot be proven from a single null sample.',
      })
    );
    return out;
  }

  if (Array.isArray(value)) {
    const arrPath = prefix ? `${prefix}[]` : '[]';
    if (value.length === 0) {
      out.push(
        makeField(arrPath, target, {
          type: 'unknown',
          required: true,
          nullable: false,
          example: '[]',
          confidence: 'low',
          ambiguityNote:
            'Empty array in sample payload; element type inferred as unknown until Gemini or user specifies item fields.',
        })
      );
      return out;
    }

    const firstNonNull = value.find((item) => item !== null && item !== undefined);
    if (firstNonNull === undefined) {
      out.push(
        makeField(arrPath, target, {
          type: 'string',
          nullable: true,
          example: 'null',
          confidence: 'low',
          ambiguityNote: 'Array contains only null elements.',
        })
      );
      return out;
    }

    if (typeof firstNonNull === 'object' && !Array.isArray(firstNonNull)) {
      // Merge keys across all array elements to detect optional fields!
      const keyPresence = new Map<string, number>();
      const sampleObjects = value.filter(
        (item): item is Record<string, unknown> =>
          typeof item === 'object' && item !== null && !Array.isArray(item)
      );
      for (const obj of sampleObjects) {
        for (const k of Object.keys(obj)) {
          keyPresence.set(k, (keyPresence.get(k) ?? 0) + 1);
        }
      }

      for (const [k, count] of keyPresence.entries()) {
        const sampleVal = sampleObjects.find((o) => o[k] !== undefined)?.[k];
        const beforeLen = out.length;
        extractFlatFieldsFromValue(sampleVal, target, `${arrPath}.${k}`, out);
        if (count < sampleObjects.length) {
          for (let idx = beforeLen; idx < out.length; idx++) {
            out[idx].required = false;
            if (!out[idx].ambiguityNote) {
              out[idx].ambiguityNote = `Present in ${count}/${sampleObjects.length} array items; marked optional.`;
              out[idx].confidence = 'medium';
            }
          }
        }
      }
      return out;
    }

    extractFlatFieldsFromValue(firstNonNull, target, arrPath, out);
    return out;
  }

  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>);
    if (entries.length === 0 && prefix) {
      out.push(
        makeField(prefix, target, {
          type: 'object',
          required: false,
          example: '{}',
          confidence: 'low',
          ambiguityNote: 'Empty object in sample; inner keys unknown.',
        })
      );
      return out;
    }
    for (const [k, v] of entries) {
      const nextPath = prefix ? `${prefix}.${k}` : k;
      extractFlatFieldsFromValue(v, target, nextPath, out);
    }
    return out;
  }

  if (typeof value === 'string') {
    const format = inferStringFormat(leafName, value);
    const enumHints = format === 'none' ? inferEnumHint(leafName, value) : [];
    const isEnum = enumHints.length > 1;
    out.push(
      makeField(prefix || 'value', target, {
        type: isEnum ? 'enum' : 'string',
        format,
        enumValues: enumHints,
        example: value,
        confidence: isEnum ? 'medium' : 'high',
        ambiguityNote: isEnum
          ? `Inferred enum candidates [${enumHints.join(', ')}] from field name "${leafName}". Verify exhaustive values.`
          : '',
      })
    );
    return out;
  }

  if (typeof value === 'number') {
    const isInt = Number.isInteger(value);
    const { minValue, maxValue } = inferNumericRange(leafName);
    out.push(
      makeField(prefix || 'value', target, {
        type: isInt ? 'integer' : 'number',
        minValue,
        maxValue,
        example: String(value),
        confidence: 'high',
      })
    );
    return out;
  }

  if (typeof value === 'boolean') {
    out.push(
      makeField(prefix || 'value', target, {
        type: 'boolean',
        example: String(value),
        confidence: 'high',
      })
    );
    return out;
  }

  out.push(
    makeField(prefix || 'value', target, {
      type: 'unknown',
      confidence: 'low',
      ambiguityNote: 'Unrecognized primitive type.',
    })
  );
  return out;
}

function tokenizeShellArgs(command: string): string[] {
  const normalized = command.replace(/\\\r?\n/g, ' ').trim();
  const tokens: string[] = [];
  let current = '';
  let quote: "'" | '"' | null = null;

  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i];
    if (quote) {
      if (ch === '\\' && quote === '"' && i + 1 < normalized.length) {
        current += normalized[i + 1];
        i++;
      } else if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }

    if (ch === "'" || ch === '"') {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = '';
      }
    } else if (ch === '\\' && i + 1 < normalized.length) {
      current += normalized[i + 1];
      i++;
    } else {
      current += ch;
    }
  }

  if (current.length > 0) tokens.push(current);
  return tokens;
}

function inferParamType(value: string): ContractParam['type'] {
  if (/^(true|false)$/i.test(value)) return 'boolean';
  if (/^-?\d+$/.test(value)) return 'integer';
  if (/^-?\d+\.\d+$/.test(value)) return 'number';
  return 'string';
}

function deriveEndpointTitle(method: HttpMethod, path: string): string {
  const cleanSegments = path
    .split('/')
    .filter((s) => s && !s.startsWith('{') && !/^v\d+$/i.test(s));
  const last = cleanSegments.slice(-2).join(' ') || 'Endpoint';
  const verb =
    method === 'GET'
      ? 'Get'
      : method === 'POST'
        ? 'Create'
        : method === 'PUT'
          ? 'Replace'
          : method === 'PATCH'
            ? 'Update'
            : 'Delete';
  return `${verb}${toPascalCase(last, 'Resource')}`;
}

export function parseMessyJsonLocally(rawInput: string): FlatGeminiContractOutput {
  const cleaned = sanitizeMessyJson(rawInput);
  if (!cleaned) {
    throw new Error('JSON input is empty.');
  }
  const parsed = JSON.parse(cleaned) as unknown;
  const fields = extractFlatFieldsFromValue(parsed, 'response');

  return {
    endpointTitle: 'ParsedJsonPayload',
    method: 'GET',
    baseUrl: 'https://api.example.com',
    path: '/v1/resource',
    summary:
      'Extracted deterministically from raw JSON sample. Endpoint path and error contracts inferred as defaults.',
    authType: 'none',
    overallConfidence: 78,
    faithfulnessNotes: [
      'Raw JSON does not contain HTTP method, route path, or required-vs-optional guarantees; single-sample fields default to required unless null.',
    ],
    params: [],
    fields,
    errorResponses: [
      { status: 400, code: 'BAD_REQUEST', message: 'Invalid request payload' },
      { status: 500, code: 'INTERNAL_ERROR', message: 'Unexpected server error' },
    ],
  };
}

export function parseMessyCurlLocally(rawInput: string): FlatGeminiContractOutput {
  const tokens = tokenizeShellArgs(rawInput);
  if (tokens.length === 0) {
    throw new Error('cURL command is empty.');
  }

  let method: HttpMethod | null = null;
  let rawUrl = '';
  const headers: Array<{ name: string; value: string }> = [];
  const dataChunks: string[] = [];
  let authType: FlatGeminiContractOutput['authType'] = 'none';

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok === 'curl' && i === 0) continue;

    if (tok === '-X' || tok === '--request') {
      const m = (tokens[++i] || '').toUpperCase();
      if (m === 'GET' || m === 'POST' || m === 'PUT' || m === 'PATCH' || m === 'DELETE') {
        method = m;
      }
    } else if (tok.startsWith('-X') && tok.length > 2) {
      const m = tok.slice(2).toUpperCase();
      if (m === 'GET' || m === 'POST' || m === 'PUT' || m === 'PATCH' || m === 'DELETE') {
        method = m;
      }
    } else if (tok === '-H' || tok === '--header') {
      const h = tokens[++i] || '';
      const sep = h.indexOf(':');
      if (sep > 0) {
        headers.push({
          name: h.slice(0, sep).trim(),
          value: h.slice(sep + 1).trim(),
        });
      }
    } else if (
      tok === '-d' ||
      tok === '--data' ||
      tok === '--data-raw' ||
      tok === '--data-binary' ||
      tok === '--json'
    ) {
      dataChunks.push(tokens[++i] || '');
    } else if (tok === '-u' || tok === '--user') {
      i++;
      authType = 'basic';
    } else if (/^https?:\/\//i.test(tok) || (tok.startsWith('/') && !rawUrl)) {
      rawUrl = tok;
    }
  }

  if (!rawUrl) {
    const urlFallback = tokens.find(
      (t) => !t.startsWith('-') && (t.includes('.') || t.includes('/')) && t !== 'curl'
    );
    rawUrl = urlFallback || 'https://api.example.com/v1/resource';
  }

  const finalMethod: HttpMethod =
    method ?? (dataChunks.length > 0 ? 'POST' : 'GET');

  let baseUrl = 'https://api.example.com';
  let pathname = '/v1/resource';
  const params: ContractParam[] = [];

  try {
    const parsedUrl = new URL(
      rawUrl.startsWith('http') ? rawUrl : `https://api.example.com${rawUrl.startsWith('/') ? '' : '/'}${rawUrl}`
    );
    baseUrl = `${parsedUrl.protocol}//${parsedUrl.host}`;
    pathname = parsedUrl.pathname || '/';

    parsedUrl.searchParams.forEach((val, key) => {
      params.push({
        name: key,
        location: 'query',
        type: inferParamType(val),
        required: false,
        example: val,
        description: `Query parameter "${key}" extracted from cURL URL.`,
      });
    });
  } catch {
    pathname = rawUrl;
  }

  // Parameterize obvious ID segments in path (e.g. /orders/ord_9912 -> /orders/{orderId})
  const pathParts = pathname.split('/');
  const normalizedPathParts = pathParts.map((part, idx) => {
    if (!part) return part;
    if (/^[0-9]+$/.test(part) || UUID_RE.test(part) || /^[a-z]{2,5}_[a-zA-Z0-9]{4,}$/.test(part)) {
      const prev = pathParts[idx - 1] || 'resource';
      const paramName = `${prev.replace(/s$/, '')}Id`;
      params.push({
        name: paramName,
        location: 'path',
        type: /^[0-9]+$/.test(part) ? 'integer' : 'string',
        required: true,
        example: part,
        description: `Path parameter parameterized from sample segment "${part}".`,
      });
      return `{${paramName}}`;
    }
    return part;
  });
  const parameterizedPath = normalizedPathParts.join('/') || '/';

  for (const h of headers) {
    const lower = h.name.toLowerCase();
    if (lower === 'content-type' || lower === 'accept') continue;
    const isSensitive = SENSITIVE_HEADER_KEYS.has(lower);
    if (lower === 'authorization' && h.value.toLowerCase().startsWith('bearer')) {
      authType = 'bearer';
    } else if (lower.includes('api-key') || lower.includes('token')) {
      authType = 'api-key';
    }
    params.push({
      name: h.name,
      location: 'header',
      type: 'string',
      required: isSensitive,
      example: isSensitive ? '<REDACTED_SECRET>' : h.value,
      description: isSensitive
        ? 'Sensitive credential header automatically redacted in generated client & mocks.'
        : `Header "${h.name}" extracted from cURL command.`,
      redacted: isSensitive,
    });
  }

  const fields: FlatFieldDescriptor[] = [];
  const faithfulnessNotes: string[] = [
    'cURL commands document the request shape; response fields below are inferred unless paired with a response sample or Gemini AI enrichment.',
  ];

  const rawBody = dataChunks.join('').trim();
  if (rawBody) {
    try {
      const parsedBody = JSON.parse(sanitizeMessyJson(rawBody)) as unknown;
      extractFlatFieldsFromValue(parsedBody, 'request', '', fields);
    } catch {
      faithfulnessNotes.push(
        'Request body could not be parsed cleanly as JSON; check raw payload syntax or run Gemini AI extraction.'
      );
    }
  }

  // Add realistic inferred response wrapper if cURL had only a request body
  if (!fields.some((f) => f.target === 'response')) {
    fields.push(
      makeField('id', 'response', {
        type: 'string',
        format: 'uuid',
        example: '550e8400-e29b-41d4-a716-446655440000',
        confidence: 'low',
        ambiguityNote: 'Inferred response field — cURL input did not include a server response.',
      }),
      makeField('status', 'response', {
        type: 'enum',
        enumValues: ['accepted', 'completed', 'failed'],
        example: 'accepted',
        confidence: 'low',
        ambiguityNote: 'Inferred response status — verify against actual endpoint response.',
      }),
      makeField('created_at', 'response', {
        type: 'string',
        format: 'date-time',
        example: '2026-12-05T10:15:30Z',
        confidence: 'low',
        ambiguityNote: 'Inferred timestamp field — cURL input did not include a server response.',
      })
    );
  }

  const hasRedacted = params.some((p) => p.redacted);
  if (hasRedacted) {
    faithfulnessNotes.push(
      'Detected hardcoded auth credentials in cURL; automatically redacted into environment/token parameter.'
    );
  }

  return {
    endpointTitle: deriveEndpointTitle(finalMethod, parameterizedPath),
    method: finalMethod,
    baseUrl,
    path: parameterizedPath,
    summary: `${finalMethod} ${parameterizedPath} contract extracted from cURL command.`,
    authType,
    overallConfidence: rawBody ? 76 : 68,
    faithfulnessNotes,
    params,
    fields,
    errorResponses: [
      { status: 400, code: 'VALIDATION_ERROR', message: 'Request payload failed validation' },
      { status: 401, code: 'UNAUTHORIZED', message: 'Missing or invalid credentials' },
      { status: 429, code: 'RATE_LIMITED', message: 'Too many requests' },
    ],
  };
}
