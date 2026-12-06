import { parseMessyCurlLocally, sanitizeMessyJson } from './localParser.ts';
import { runVerifiedMockSuite } from './mockEngine.ts';
import { toSnakeCase } from './naming.ts';
import { scrubSecretsPreFlight } from './secretRedactor.ts';
import type {
  CoercedTypeEntry,
  EvalGroundTruthKind,
  EvalScorecard,
  FlatFieldDescriptor,
  MockSuiteReport,
  NormalizedContractIR,
} from './types.ts';

interface JsonGroundTruth {
  leafTypes: Map<string, string>;
  containerTypes: Map<string, 'object' | 'array'>;
}

const KNOWN_DOMAIN_OR_FILE_TLDS = new Set([
  'com',
  'org',
  'net',
  'io',
  'dev',
  'ai',
  'app',
  'co',
  'edu',
  'gov',
  'ts',
  'tsx',
  'js',
  'jsx',
  'json',
  'md',
  'yml',
  'yaml',
  'png',
  'jpg',
  'jpeg',
  'webp',
  'svg',
  'html',
  'css',
]);

const TABLE_HEADER_WORDS = new Set([
  'field',
  'fields',
  'name',
  'property',
  'key',
  'parameter',
  'param',
  'response field',
  'request field',
  'body field',
  'attribute',
  'column',
]);

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function isDocumentedInferredField(field: FlatFieldDescriptor): boolean {
  if (field.confidence !== 'low') return false;
  return /\binfer(?:red|ence|ring)?\b|did not include|not present in sample|assumed|guessed|synthetic/i.test(
    field.ambiguityNote
  );
}

function computeSchemaPassRate(
  ir: NormalizedContractIR,
  mockReport?: MockSuiteReport
): number {
  if (mockReport) {
    if (mockReport.total <= 0) return 0;
    const passed = mockReport.validPassedCount + mockReport.edgeCaughtCount;
    return Math.round((passed / mockReport.total) * 100);
  }

  const reports: MockSuiteReport[] = [];
  if (ir.responseSchema) {
    reports.push(runVerifiedMockSuite(ir, 'response', 'normal'));
  }
  if (ir.requestSchema) {
    reports.push(runVerifiedMockSuite(ir, 'request', 'normal'));
  }

  const total = reports.reduce((sum, r) => sum + r.total, 0);
  if (total <= 0) return 0;
  const passed = reports.reduce(
    (sum, r) => sum + r.validPassedCount + r.edgeCaughtCount,
    0
  );
  return Math.round((passed / total) * 100);
}

function getRawPrimitiveType(value: unknown): string {
  if (value === null) return 'null';
  if (typeof value === 'string') return 'string';
  if (typeof value === 'boolean') return 'boolean';
  if (typeof value === 'number') {
    return Number.isInteger(value) ? 'integer' : 'number';
  }
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'object') return 'object';
  return 'unknown';
}

function walkJsonGroundTruth(
  value: unknown,
  prefix: string,
  out: JsonGroundTruth
): void {
  if (value === null) {
    out.leafTypes.set(prefix || 'value', 'null');
    return;
  }

  if (Array.isArray(value)) {
    const arrPath = prefix ? `${prefix}[]` : '[]';
    if (prefix) out.containerTypes.set(prefix, 'array');
    out.containerTypes.set(arrPath, 'object');

    if (value.length === 0) {
      out.leafTypes.set(arrPath, 'empty-array');
      return;
    }

    const firstNonNull = value.find(
      (item) => item !== null && item !== undefined
    );
    if (firstNonNull === undefined) {
      out.leafTypes.set(arrPath, 'null');
      return;
    }

    if (typeof firstNonNull === 'object' && !Array.isArray(firstNonNull)) {
      const sampleObjects = value.filter(
        (item): item is Record<string, unknown> =>
          typeof item === 'object' && item !== null && !Array.isArray(item)
      );
      const mergedKeys = new Set<string>();
      for (const obj of sampleObjects) {
        for (const key of Object.keys(obj)) {
          mergedKeys.add(key);
        }
      }
      for (const key of mergedKeys) {
        const nonNullSample = sampleObjects.find(
          (o) => o[key] !== undefined && o[key] !== null
        )?.[key];
        const fallbackSample = sampleObjects.find(
          (o) => o[key] !== undefined
        )?.[key];
        walkJsonGroundTruth(
          nonNullSample !== undefined ? nonNullSample : fallbackSample,
          `${arrPath}.${key}`,
          out
        );
      }
      return;
    }

    out.containerTypes.set(arrPath, 'array');
    walkJsonGroundTruth(firstNonNull, arrPath, out);
    return;
  }

  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>);
    if (prefix) {
      if (entries.length === 0) {
        out.leafTypes.set(prefix, 'object');
        return;
      }
      out.containerTypes.set(prefix, 'object');
    }
    for (const [k, v] of entries) {
      const nextPath = prefix ? `${prefix}.${k}` : k;
      walkJsonGroundTruth(v, nextPath, out);
    }
    return;
  }

  out.leafTypes.set(prefix || 'value', getRawPrimitiveType(value));
}

function extractJsonGroundTruth(value: unknown): JsonGroundTruth {
  const out: JsonGroundTruth = {
    leafTypes: new Map<string, string>(),
    containerTypes: new Map<string, 'object' | 'array'>(),
  };
  walkJsonGroundTruth(value, '', out);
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

function extractCurlBodyChunks(command: string): string[] {
  const tokens = tokenizeShellArgs(command);
  const chunks: string[] = [];
  const dataFlags = new Set([
    '-d',
    '--data',
    '--data-raw',
    '--data-binary',
    '--json',
  ]);

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (dataFlags.has(tok)) {
      chunks.push(tokens[++i] || '');
      continue;
    }
    for (const flag of dataFlags) {
      if (tok.startsWith(`${flag}=`)) {
        chunks.push(tok.slice(flag.length + 1));
        break;
      }
    }
    if (tok.startsWith('-d') && tok.length > 2 && !tok.startsWith('--')) {
      chunks.push(tok.slice(2));
    }
  }
  return chunks;
}

function stripUrlsAndPlaceholders(text: string): string {
  return text
    .replace(/https?:\/\/[^\s"'`<>()[\]{}]+/gi, ' ')
    .replace(/<REDACTED_[A-Z0-9_]+>/gi, ' ')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, ' ');
}

function isPlausibleFieldDotPath(candidate: string): boolean {
  const clean = candidate.replace(/\[\]/g, '');
  const parts = clean.split('.').filter(Boolean);
  if (parts.length < 2) return false;
  if (parts.some((p) => /^\d+$/.test(p))) return false;
  if (!parts.some((p) => p.length >= 2)) return false;
  const last = parts[parts.length - 1].toLowerCase();
  if (KNOWN_DOMAIN_OR_FILE_TLDS.has(last)) return false;
  return true;
}

function looksLikeJsonObjectStart(text: string, openIdx: number): boolean {
  const after = text.slice(openIdx + 1);
  return /^\s*(?:\/\/|\/\*|["'}]|[A-Za-z_][A-Za-z0-9_]*\s*:)/.test(after);
}

function looksLikeJsonArrayStart(text: string, openIdx: number): boolean {
  const prev = openIdx > 0 ? text[openIdx - 1] : '';
  if (/[A-Za-z0-9_]/.test(prev)) return false;
  const after = text.slice(openIdx + 1);
  return /^\s*(?:\/\/|\/\*|[\[{"'\]]|-?\d|true\b|false\b|null\b)/i.test(after);
}

function extractJsonLikeBlocks(text: string): string[] {
  const blocks: string[] = [];
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const isObjStart = ch === '{' && looksLikeJsonObjectStart(text, i);
    const isArrStart = ch === '[' && looksLikeJsonArrayStart(text, i);
    if (!isObjStart && !isArrStart) continue;

    let depth = 0;
    let inString = false;
    let quoteChar = '';
    let escaped = false;
    let end = i;

    for (; end < text.length; end++) {
      const c = text[end];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (c === '\\') {
          escaped = true;
        } else if (c === quoteChar) {
          inString = false;
        }
        continue;
      }

      if (c === '/' && text[end + 1] === '/') {
        while (end < text.length && text[end] !== '\n') end++;
        continue;
      }
      if (c === '/' && text[end + 1] === '*') {
        end += 2;
        while (end < text.length && !(text[end] === '*' && text[end + 1] === '/')) end++;
        end++;
        continue;
      }

      if (c === '"' || c === "'") {
        inString = true;
        quoteChar = c;
      } else if (c === '{' || c === '[') {
        depth += 1;
      } else if (c === '}' || c === ']') {
        depth -= 1;
        if (depth === 0) {
          blocks.push(text.slice(i, end + 1));
          i = end;
          break;
        }
      }
    }

    if (depth > 0) {
      blocks.push(text.slice(i));
      break;
    }
  }
  return blocks;
}

function extractPartialJsonPaths(text: string): {
  nestedPaths: Set<string>;
  keyTokens: Set<string>;
} {
  const nestedPaths = new Set<string>();
  const keyTokens = new Set<string>();
  const blocks = extractJsonLikeBlocks(text);

  for (const block of blocks) {
    const sanitized = sanitizeMessyJson(block);

    const stack: Array<{ kind: 'object' | 'array'; pendingKey: string | null; pathPrefix: string }> = [];
    let inString = false;
    let escaped = false;
    let stringBuf = '';
    let lastStringToken: string | null = null;

    const currentPrefix = (): string => {
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i].pathPrefix) return stack[i].pathPrefix;
      }
      return '';
    };

    for (let i = 0; i < sanitized.length; i++) {
      const ch = sanitized[i];
      if (inString) {
        if (escaped) {
          escaped = false;
          stringBuf += ch;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
          lastStringToken = stringBuf;
        } else {
          stringBuf += ch;
        }
        continue;
      }

      if (ch === '"') {
        inString = true;
        stringBuf = '';
        continue;
      }

      if (/\s/.test(ch)) continue;

      if (ch === ':' && lastStringToken !== null) {
        const top = stack[stack.length - 1];
        if (top && top.kind === 'object') {
          top.pendingKey = lastStringToken;
          keyTokens.add(lastStringToken);
          const prefix = currentPrefix();
          const fullPath = prefix ? `${prefix}.${lastStringToken}` : lastStringToken;
          if (prefix) {
            nestedPaths.add(fullPath);
          }
        }
        lastStringToken = null;
        continue;
      }

      lastStringToken = null;

      if (ch === '{') {
        const top = stack[stack.length - 1];
        const prefix = currentPrefix();
        let nextPrefix = prefix;
        if (top && top.kind === 'object' && top.pendingKey) {
          nextPrefix = prefix ? `${prefix}.${top.pendingKey}` : top.pendingKey;
          top.pendingKey = null;
        } else if (top && top.kind === 'array' && top.pathPrefix) {
          nextPrefix = top.pathPrefix;
        }
        stack.push({ kind: 'object', pendingKey: null, pathPrefix: nextPrefix });
      } else if (ch === '[') {
        const top = stack[stack.length - 1];
        const prefix = currentPrefix();
        let nextPrefix = prefix ? `${prefix}[]` : '[]';
        if (top && top.kind === 'object' && top.pendingKey) {
          nextPrefix = prefix ? `${prefix}.${top.pendingKey}[]` : `${top.pendingKey}[]`;
          top.pendingKey = null;
        }
        stack.push({ kind: 'array', pendingKey: null, pathPrefix: nextPrefix });
      } else if (ch === '}' || ch === ']') {
        stack.pop();
      } else if (ch === ',') {
        const top = stack[stack.length - 1];
        if (top) top.pendingKey = null;
      }
    }
  }

  return { nestedPaths, keyTokens };
}

function extractProseGroundTruth(scrubbedText: string): {
  tokens: Set<string>;
  normalizedTokens: Set<string>;
  explicitNestedPaths: Set<string>;
} {
  const tokens = new Set<string>();
  const normalizedTokens = new Set<string>();
  const explicitNestedPaths = new Set<string>();

  const addToken = (tok: string): void => {
    const clean = tok.trim();
    if (!clean) return;
    tokens.add(clean);
    normalizedTokens.add(clean.toLowerCase());
    normalizedTokens.add(toSnakeCase(clean));
  };

  const cleanedForUrls = stripUrlsAndPlaceholders(scrubbedText);

  // 1. Partial JSON nested paths and keys (for broken JSON or embedded JSON blocks)
  const partialJson = extractPartialJsonPaths(cleanedForUrls);
  for (const k of partialJson.keyTokens) {
    addToken(k);
  }
  for (const p of partialJson.nestedPaths) {
    addToken(p);
    explicitNestedPaths.add(p);
  }

  // 2. Backticked tokens (`field_name`, `customer.tier`, `items[].sku`)
  for (const match of cleanedForUrls.matchAll(/`([A-Za-z_][A-Za-z0-9_.\[\]-]{0,80})`/g)) {
    const tok = match[1];
    addToken(tok);
    if (isPlausibleFieldDotPath(tok)) {
      explicitNestedPaths.add(tok);
    }
  }

  // 3. Quoted keys / identifier labels ("key": or key:)
  for (const match of cleanedForUrls.matchAll(/["']([A-Za-z_][A-Za-z0-9_.\[\]-]{0,80})["'](?=\s*:)/g)) {
    const tok = match[1];
    addToken(tok);
    if (isPlausibleFieldDotPath(tok)) {
      explicitNestedPaths.add(tok);
    }
  }
  for (const match of cleanedForUrls.matchAll(/(?:^|[\s(,{])([A-Za-z_][A-Za-z0-9_]{1,60})\s*:/gm)) {
    addToken(match[1]);
  }

  // 4. Markdown table first-column field cells (| `deleted` | boolean | ...)
  for (const line of cleanedForUrls.split(/\r?\n/)) {
    const rowMatch = line.match(/^\s*\|\s*([^|]+?)\s*\|/);
    if (!rowMatch) continue;
    const rawCell = rowMatch[1].replace(/[`*]/g, '').trim();
    if (!rawCell || /^-+$/.test(rawCell)) continue;
    if (TABLE_HEADER_WORDS.has(rawCell.toLowerCase())) continue;
    if (/^[A-Za-z_][A-Za-z0-9_.\[\]]*$/.test(rawCell)) {
      addToken(rawCell);
      if (isPlausibleFieldDotPath(rawCell)) {
        explicitNestedPaths.add(rawCell);
      }
    }
  }

  // 5. snake_case and camelCase identifiers
  for (const match of cleanedForUrls.matchAll(/\b([a-z][a-z0-9]*(?:_[a-z0-9]+)+)\b/g)) {
    addToken(match[1]);
  }
  for (const match of cleanedForUrls.matchAll(/\b([a-z]+(?:[A-Z][a-z0-9]*)+)\b/g)) {
    addToken(match[1]);
  }

  // 6. Explicit dot/array paths in prose (e.g., customer.tier, line_items[].sku)
  for (const match of cleanedForUrls.matchAll(
    /\b([A-Za-z_][A-Za-z0-9_]*(?:\[\])?(?:\.[A-Za-z_][A-Za-z0-9_]*(?:\[\])?)+)\b/g
  )) {
    const candidate = match[1];
    if (isPlausibleFieldDotPath(candidate)) {
      addToken(candidate);
      explicitNestedPaths.add(candidate);
      for (const seg of candidate.replace(/\[\]/g, '').split('.')) {
        if (seg) addToken(seg);
      }
    }
  }

  return { tokens, normalizedTokens, explicitNestedPaths };
}

function lookupRawType(
  fieldPath: string,
  groundTruth: JsonGroundTruth
): string | undefined {
  const direct = groundTruth.leafTypes.get(fieldPath);
  if (direct !== undefined) return direct;

  if (!fieldPath.endsWith('[]')) {
    const arrayLeaf = groundTruth.leafTypes.get(`${fieldPath}[]`);
    if (arrayLeaf !== undefined) {
      return arrayLeaf === 'empty-array' ? 'empty-array' : 'array';
    }
  }
  const containerType = groundTruth.containerTypes.get(fieldPath);
  if (containerType !== undefined) {
    return containerType;
  }
  return undefined;
}

function classifyCoercion(
  path: string,
  rawType: string,
  field: FlatFieldDescriptor
): CoercedTypeEntry | null {
  const extractedType = field.type;
  if (rawType === extractedType) return null;

  if (rawType === 'empty-array') {
    if (extractedType === 'unknown' || extractedType === 'array') {
      return null;
    }
    return {
      path,
      rawType: 'array (empty)',
      extractedType,
      reason: 'Empty array sample had no elements; element type was inferred.',
    };
  }

  if (rawType === 'null') {
    return {
      path,
      rawType: 'null',
      extractedType,
      reason: `Null literal coerced to nullable ${extractedType} placeholder.`,
    };
  }

  if (rawType === 'string' && extractedType === 'enum') {
    return {
      path,
      rawType: 'string',
      extractedType: 'enum',
      reason: 'Raw string literal was promoted to finite enum constraint.',
    };
  }

  if (
    rawType === 'string' &&
    (extractedType === 'integer' ||
      extractedType === 'number' ||
      extractedType === 'boolean')
  ) {
    return {
      path,
      rawType: 'string',
      extractedType,
      reason: `Quoted string literal was coerced to ${extractedType}.`,
    };
  }

  if (rawType === 'integer' && extractedType === 'number') {
    return {
      path,
      rawType: 'integer',
      extractedType: 'number',
      reason: 'Integer sample value was widened to floating-point number.',
    };
  }

  if (rawType === 'number' && extractedType === 'integer') {
    return {
      path,
      rawType: 'number',
      extractedType: 'integer',
      reason: 'Floating-point sample value was narrowed to integer.',
    };
  }

  return {
    path,
    rawType,
    extractedType,
    reason: `Raw JSON type "${rawType}" changed to "${extractedType}".`,
  };
}

function isGroundedInJsonTruth(
  path: string,
  groundTruth: JsonGroundTruth,
  extraAllowedNames?: Set<string>
): boolean {
  if (groundTruth.leafTypes.has(path) || groundTruth.containerTypes.has(path)) {
    return true;
  }
  if (!path.endsWith('[]') && groundTruth.leafTypes.has(`${path}[]`)) {
    return true;
  }
  if (extraAllowedNames && extraAllowedNames.has(path)) {
    return true;
  }
  return false;
}

function isLeafCoveredByExtractedPaths(
  rawPath: string,
  rawType: string,
  extractedPaths: Set<string>
): boolean {
  if (extractedPaths.has(rawPath)) return true;
  if (rawPath.endsWith('[]') && extractedPaths.has(rawPath.slice(0, -2))) {
    return true;
  }
  if (rawType === 'empty-array' && extractedPaths.has(rawPath.replace(/\[\]$/, ''))) {
    return true;
  }
  return false;
}

function gradeFromScore(score: number): EvalScorecard['gradeLabel'] {
  if (score >= 85) return 'Verified Faithful';
  if (score >= 65) return 'Minor Drift';
  return 'Needs Review';
}

function computeStructuredFidelityScore(params: {
  schemaPassRate: number;
  hallucinatedCount: number;
  droppedCount: number;
  inferredCount: number;
  coercedTypes: CoercedTypeEntry[];
  extractedFieldCount: number;
  expectedFieldCount: number;
}): number {
  const hallucinationPenalty = Math.min(45, params.hallucinatedCount * 14);
  const droppedPenalty = Math.min(40, params.droppedCount * 12);
  const inferredPenalty = Math.min(6, params.inferredCount * 1);

  let coercionPenalty = 0;
  for (const c of params.coercedTypes) {
    const isSoftCoercion =
      c.rawType === 'null' ||
      (c.rawType === 'string' && c.extractedType === 'enum') ||
      (c.rawType === 'integer' && c.extractedType === 'number');
    coercionPenalty += isSoftCoercion ? 2 : 5;
  }
  coercionPenalty = Math.min(20, coercionPenalty);

  let score =
    params.schemaPassRate -
    hallucinationPenalty -
    droppedPenalty -
    inferredPenalty -
    coercionPenalty;

  if (params.extractedFieldCount === 0 && params.expectedFieldCount > 0) {
    score = Math.min(score, 30);
  }

  return clamp(Math.round(score), 0, 100);
}

function evaluateScreenshotFidelity(
  ir: NormalizedContractIR,
  schemaPassRate: number
): EvalScorecard {
  const inferredKeys = Array.from(
    new Set(
      ir.flatFields
        .filter((f) => isDocumentedInferredField(f))
        .map((f) => f.path)
    )
  );

  const confidenceScore =
    ir.flatFields.length === 0
      ? 40
      : ir.flatFields.reduce((acc, f) => {
          if (f.confidence === 'high') return acc + 100;
          if (f.confidence === 'medium') return acc + 85;
          return acc + 55;
        }, 0) / ir.flatFields.length;

  const ambiguousCount = ir.flatFields.filter(
    (f) => f.ambiguityNote.trim().length > 0
  ).length;
  const ambiguityPenalty =
    ir.flatFields.length === 0
      ? 10
      : Math.min(12, Math.round((ambiguousCount / ir.flatFields.length) * 15));

  let overallFidelityScore = clamp(
    Math.round(schemaPassRate * 0.72 + confidenceScore * 0.28 - ambiguityPenalty),
    0,
    100
  );
  if (ir.flatFields.length === 0) {
    overallFidelityScore = Math.min(overallFidelityScore, 35);
  }

  const summaryNotes: string[] = [
    'Visual screenshot source: no raw text ground truth exists, so hallucinated and dropped key counts are reported as unverified (N/A) rather than zero.',
    `Verified runtime Zod mock pass rate: ${schemaPassRate}% across ${ir.flatFields.length} extracted field(s).`,
  ];
  if (ambiguousCount > 0) {
    summaryNotes.push(
      `${ambiguousCount} field(s) carry visual ambiguity notes requiring human spot-check.`
    );
  }

  return {
    groundTruthKind: 'visual-unverified',
    hallucinatedKeys: null,
    inferredKeys,
    droppedNestedKeys: null,
    coercedTypes: [],
    schemaPassRate,
    overallFidelityScore,
    gradeLabel: gradeFromScore(overallFidelityScore),
    summaryNotes,
  };
}

/**
 * Deterministically evaluates extraction fidelity against the source input
 * and verified Zod mock suite results.
 */
export function evaluateExtractionFidelity(
  rawInput: string,
  ir: NormalizedContractIR,
  mockReport?: MockSuiteReport
): EvalScorecard {
  const schemaPassRate = computeSchemaPassRate(ir, mockReport);

  if (ir.sourceMode === 'screenshot') {
    return evaluateScreenshotFidelity(ir, schemaPassRate);
  }

  const effectiveInput = rawInput.trim() ? rawInput : (ir.rawSourceInput ?? '');
  const scrubbedInput = effectiveInput.trim()
    ? scrubSecretsPreFlight(effectiveInput, 'local-parse').scrubbedText
    : '';

  // 1. Try structured JSON mode
  if (ir.sourceMode === 'json' && scrubbedInput.trim()) {
    try {
      const cleaned = sanitizeMessyJson(scrubbedInput);
      const parsed = JSON.parse(cleaned) as unknown;
      if (parsed !== null && typeof parsed === 'object') {
        const truth = extractJsonGroundTruth(parsed);
        const hallucinatedSet = new Set<string>();
        const inferredSet = new Set<string>();
        const coercedTypes: CoercedTypeEntry[] = [];
        const extractedPaths = new Set<string>();

        for (const field of ir.flatFields) {
          if (isGroundedInJsonTruth(field.path, truth)) {
            extractedPaths.add(field.path);
            const rawType = lookupRawType(field.path, truth);
            if (rawType !== undefined) {
              const coercion = classifyCoercion(field.path, rawType, field);
              if (coercion) coercedTypes.push(coercion);
            }
          } else if (isDocumentedInferredField(field)) {
            inferredSet.add(field.path);
          } else {
            hallucinatedSet.add(field.path);
          }
        }

        const droppedNestedKeys: string[] = [];
        for (const [rawPath, rawType] of truth.leafTypes.entries()) {
          if (!isLeafCoveredByExtractedPaths(rawPath, rawType, extractedPaths)) {
            droppedNestedKeys.push(rawPath);
          }
        }

        const hallucinatedKeys = Array.from(hallucinatedSet);
        const inferredKeys = Array.from(inferredSet);
        const overallFidelityScore = computeStructuredFidelityScore({
          schemaPassRate,
          hallucinatedCount: hallucinatedKeys.length,
          droppedCount: droppedNestedKeys.length,
          inferredCount: inferredKeys.length,
          coercedTypes,
          extractedFieldCount: ir.flatFields.length,
          expectedFieldCount: truth.leafTypes.size,
        });

        const summaryNotes = [
          `Evaluated against structured JSON AST (${truth.leafTypes.size} raw leaf field(s)).`,
          `Mock suite pass rate: ${schemaPassRate}%.`,
        ];
        if (hallucinatedKeys.length > 0) {
          summaryNotes.push(
            `Detected ${hallucinatedKeys.length} ungrounded key(s) absent from raw JSON.`
          );
        }
        if (droppedNestedKeys.length > 0) {
          summaryNotes.push(
            `Detected ${droppedNestedKeys.length} raw key(s) omitted from extracted schema.`
          );
        }
        if (coercedTypes.length > 0) {
          summaryNotes.push(
            `Detected ${coercedTypes.length} type coercion(s) from raw JSON literals.`
          );
        }

        return {
          groundTruthKind: 'structured-json',
          hallucinatedKeys,
          inferredKeys,
          droppedNestedKeys,
          coercedTypes,
          schemaPassRate,
          overallFidelityScore,
          gradeLabel: gradeFromScore(overallFidelityScore),
          summaryNotes,
        };
      }
    } catch {
      // Fall through to prose-tokens when raw JSON cannot be parsed cleanly
    }
  }

  // 2. Try structured cURL mode
  if (ir.sourceMode === 'curl' && scrubbedInput.trim()) {
    try {
      const curlParsed = parseMessyCurlLocally(scrubbedInput);
      const bodyChunks = extractCurlBodyChunks(scrubbedInput);
      const rawBody = bodyChunks.join('').trim();
      let bodyTruth: JsonGroundTruth = {
        leafTypes: new Map<string, string>(),
        containerTypes: new Map<string, 'object' | 'array'>(),
      };
      let bodyParseClean = true;

      if (rawBody) {
        try {
          const parsedBody = JSON.parse(sanitizeMessyJson(rawBody)) as unknown;
          if (parsedBody !== null && typeof parsedBody === 'object') {
            bodyTruth = extractJsonGroundTruth(parsedBody);
          } else {
            bodyParseClean = false;
          }
        } catch {
          bodyParseClean = false;
        }
      }

      if (bodyParseClean) {
        const urlParamNames = new Set(curlParsed.params.map((p) => p.name));
        const hallucinatedSet = new Set<string>();
        const inferredSet = new Set<string>();
        const coercedTypes: CoercedTypeEntry[] = [];
        const coveredRequestPaths = new Set<string>();

        for (const field of ir.flatFields) {
          if (field.target === 'response') {
            if (isDocumentedInferredField(field)) {
              inferredSet.add(field.path);
              continue;
            }
            if (isGroundedInJsonTruth(field.path, bodyTruth, urlParamNames)) {
              coveredRequestPaths.add(field.path);
              continue;
            }
            hallucinatedSet.add(field.path);
            continue;
          }

          if (isGroundedInJsonTruth(field.path, bodyTruth, urlParamNames)) {
            coveredRequestPaths.add(field.path);
            const rawType = lookupRawType(field.path, bodyTruth);
            if (rawType !== undefined) {
              const coercion = classifyCoercion(field.path, rawType, field);
              if (coercion) coercedTypes.push(coercion);
            }
          } else if (isDocumentedInferredField(field)) {
            inferredSet.add(field.path);
          } else {
            hallucinatedSet.add(field.path);
          }
        }

        const droppedNestedKeys: string[] = [];
        for (const [rawPath, rawType] of bodyTruth.leafTypes.entries()) {
          if (!isLeafCoveredByExtractedPaths(rawPath, rawType, coveredRequestPaths)) {
            droppedNestedKeys.push(rawPath);
          }
        }

        const hallucinatedKeys = Array.from(hallucinatedSet);
        const inferredKeys = Array.from(inferredSet);
        const overallFidelityScore = computeStructuredFidelityScore({
          schemaPassRate,
          hallucinatedCount: hallucinatedKeys.length,
          droppedCount: droppedNestedKeys.length,
          inferredCount: inferredKeys.length,
          coercedTypes,
          extractedFieldCount: ir.flatFields.length,
          expectedFieldCount: bodyTruth.leafTypes.size,
        });

        const summaryNotes = [
          `Evaluated against structured cURL request body (${bodyTruth.leafTypes.size} body leaf field(s), ${urlParamNames.size} URL/header param(s)).`,
          `Mock suite pass rate: ${schemaPassRate}%.`,
        ];
        if (inferredKeys.length > 0) {
          summaryNotes.push(
            `Separated ${inferredKeys.length} documented low-confidence inferred response field(s) from ungrounded hallucinations.`
          );
        }

        return {
          groundTruthKind: 'structured-curl',
          hallucinatedKeys,
          inferredKeys,
          droppedNestedKeys,
          coercedTypes,
          schemaPassRate,
          overallFidelityScore,
          gradeLabel: gradeFromScore(overallFidelityScore),
          summaryNotes,
        };
      }
    } catch {
      // Fall through to prose-tokens when cURL cannot be parsed structurally
    }
  }

  // 3. Prose / Docs or broken JSON/cURL fallback -> prose-tokens
  const groundTruthKind: EvalGroundTruthKind = 'prose-tokens';
  const proseTruth = extractProseGroundTruth(scrubbedInput);
  const paramNames = new Set(ir.params.map((p) => p.name));
  const extractedPaths = new Set<string>();
  const hallucinatedSet = new Set<string>();
  const inferredSet = new Set<string>();

  for (const field of ir.flatFields) {
    const cleanPath = field.path.replace(/\[\]$/, '');
    const leaf = cleanPath.split('.').pop() ?? cleanPath;
    const leafSnake = toSnakeCase(leaf);
    const inProse =
      proseTruth.tokens.has(field.path) ||
      proseTruth.tokens.has(cleanPath) ||
      proseTruth.tokens.has(leaf) ||
      proseTruth.normalizedTokens.has(leaf.toLowerCase()) ||
      proseTruth.normalizedTokens.has(leafSnake);

    if (inProse) {
      extractedPaths.add(field.path);
      extractedPaths.add(cleanPath);
    } else if (isDocumentedInferredField(field)) {
      inferredSet.add(field.path);
    } else {
      hallucinatedSet.add(field.path);
    }
  }

  const droppedNestedKeys: string[] = [];
  for (const nestedPath of proseTruth.explicitNestedPaths) {
    if (paramNames.has(nestedPath)) continue;
    const isParentPrefix = Array.from(extractedPaths).some(
      (ep) => ep === nestedPath || ep.startsWith(`${nestedPath}.`) || ep.startsWith(`${nestedPath}[].`)
    );
    if (!isParentPrefix) {
      droppedNestedKeys.push(nestedPath);
    }
  }

  const hallucinatedKeys = Array.from(hallucinatedSet);
  const inferredKeys = Array.from(inferredSet);
  const overallFidelityScore = computeStructuredFidelityScore({
    schemaPassRate,
    hallucinatedCount: hallucinatedKeys.length,
    droppedCount: droppedNestedKeys.length,
    inferredCount: inferredKeys.length,
    coercedTypes: [],
    extractedFieldCount: ir.flatFields.length,
    expectedFieldCount: proseTruth.explicitNestedPaths.size,
  });

  const summaryNotes: string[] = scrubbedInput.trim()
    ? [
        `Evaluated against unstructured text tokens (${proseTruth.tokens.size} candidate identifier(s), ${proseTruth.explicitNestedPaths.size} explicit nested path(s)).`,
        `Mock suite pass rate: ${schemaPassRate}%.`,
      ]
    : [
        'Raw input text was empty; token-level ground truth coverage is unavailable.',
        `Mock suite pass rate: ${schemaPassRate}%.`,
      ];

  return {
    groundTruthKind,
    hallucinatedKeys,
    inferredKeys,
    droppedNestedKeys,
    coercedTypes: [],
    schemaPassRate,
    overallFidelityScore,
    gradeLabel: gradeFromScore(overallFidelityScore),
    summaryNotes,
  };
}
