import { z } from 'zod';
import type {
  MockSuiteReport,
  MockTestCase,
  MockTestResult,
  MockValidationIssue,
  MockVibe,
  NormalizedContractIR,
  SchemaNode,
} from './types.ts';

const FUN_STRINGS = [
  'disco_penguin',
  'waffle_wizard_9000',
  'laser_llama_express',
  'bubbletea_overdrive',
  'capybara_vip_pass',
  'turbo_noodle_club',
  'confetti_cannon_v2',
  'cosmic_avocado',
] as const;

function hashString(input: string): number {
  let hash = 0;
  for (let i = 0; i < input.length; i++) {
    hash = (hash * 31 + input.charCodeAt(i)) >>> 0;
  }
  return hash;
}

function pickFunString(node: SchemaNode): string {
  const key = (node.name || '').toLowerCase();
  if (key.includes('carrier')) return 'OWL_POST_TURBO';
  if (key.includes('sku')) return 'SKU-RUBBER-DUCK-42';
  if (key.includes('note')) return 'Leave cookies by the front door';
  if (key.includes('reason')) return 'cat_walked_on_keyboard';
  if (key.includes('code')) return 'SNACK_OK';
  if (key.includes('flag')) return 'extra_spicy';
  return FUN_STRINGS[hashString(node.path || node.name) % FUN_STRINGS.length];
}

function pickRealisticFallbackString(node: SchemaNode): string {
  const key = (node.name || '').toLowerCase();
  if (key.includes('name')) return 'Alex Rivera';
  if (key.includes('city')) return 'Bengaluru';
  if (key.includes('country')) return 'IN';
  if (key.includes('sku')) return 'SKU-PRO-2026';
  if (key.includes('carrier')) return 'DHL_EXPRESS';
  if (key.includes('note')) return 'Confirmed via automated integration check';
  return `${node.name || 'sample'}_value`;
}

/**
 * Compiles a normalized SchemaNode tree into an executable Zod runtime validator
 * right inside the browser (or Node test runner).
 */
export function buildRuntimeZodSchema(
  node: SchemaNode,
  isProperty = false
): z.ZodTypeAny {
  let schema: z.ZodTypeAny;

  switch (node.type) {
    case 'string': {
      let s = z.string();
      if (node.format === 'email') s = s.email();
      else if (node.format === 'uuid') s = s.uuid();
      else if (node.format === 'uri') s = s.url();
      else if (node.format === 'date-time') s = s.datetime({ offset: true });
      else if (node.format === 'currency') s = s.regex(/^[A-Z]{3}$/, 'Expected 3-letter ISO currency code');
      schema = s;
      break;
    }
    case 'integer': {
      let n = z.number().int();
      if (node.minValue !== null) n = n.min(node.minValue);
      if (node.maxValue !== null) n = n.max(node.maxValue);
      schema = n;
      break;
    }
    case 'number': {
      let n = z.number();
      if (node.minValue !== null) n = n.min(node.minValue);
      if (node.maxValue !== null) n = n.max(node.maxValue);
      schema = n;
      break;
    }
    case 'boolean':
      schema = z.boolean();
      break;
    case 'enum':
      if (node.enumValues.length > 0) {
        schema = z.enum(node.enumValues as [string, ...string[]]);
      } else {
        schema = z.string();
      }
      break;
    case 'array': {
      const itemSchema = node.itemSchema
        ? buildRuntimeZodSchema(node.itemSchema, false)
        : z.unknown();
      let arr = z.array(itemSchema);
      if (node.minValue !== null && node.minValue > 0) {
        arr = arr.min(Math.trunc(node.minValue));
      }
      if (node.maxValue !== null && node.maxValue > 0) {
        arr = arr.max(Math.trunc(node.maxValue));
      }
      schema = arr;
      break;
    }
    case 'object': {
      if (node.children.length === 0) {
        schema = z.record(z.unknown());
      } else {
        const shape: Record<string, z.ZodTypeAny> = {};
        for (const child of node.children) {
          shape[child.name] = buildRuntimeZodSchema(child, true);
        }
        schema = z.object(shape);
      }
      break;
    }
    default:
      schema = z.unknown();
  }

  if (node.nullable) {
    schema = schema.nullable();
  }
  if (isProperty && !node.required) {
    schema = schema.optional();
  }
  return schema;
}

function clampNumeric(value: number, node: SchemaNode, integer: boolean): number {
  let out = value;
  if (node.minValue !== null && out < node.minValue) {
    out = integer ? Math.ceil(node.minValue) : node.minValue;
  }
  if (node.maxValue !== null && out > node.maxValue) {
    out = integer ? Math.floor(node.maxValue) : node.maxValue;
  }
  return integer ? Math.trunc(out) : out;
}

export function defaultValidValue(
  node: SchemaNode,
  minimal: boolean,
  vibe: MockVibe = 'normal'
): unknown {
  if (minimal && node.nullable && !node.required) {
    return null;
  }

  const isFun = vibe === 'fun';

  switch (node.type) {
    case 'string': {
      if (node.format === 'email') {
        if (isFun) return 'captain.capybara@snackbar.fun';
        return node.example && node.example.includes('@')
          ? node.example
          : 'alex.rivera@acme.dev';
      }
      if (node.format === 'uuid') {
        if (isFun) return 'cafe0000-babe-4ace-8eef-1234567890ab';
        return /^[0-9a-f-]{36}$/i.test(node.example)
          ? node.example
          : '550e8400-e29b-41d4-a716-446655440000';
      }
      if (node.format === 'uri') {
        if (isFun) return 'https://taco-rocket.example.fun/webhooks/confetti';
        return /^https?:\/\//i.test(node.example)
          ? node.example
          : 'https://api.acme-commerce.io/webhooks/events';
      }
      if (node.format === 'date-time') {
        if (isFun) return '2026-12-05T16:20:00Z';
        return /^\d{4}-\d{2}-\d{2}T/.test(node.example)
          ? node.example
          : '2026-12-05T10:30:00Z';
      }
      if (node.format === 'currency') {
        if (isFun) return 'JPY';
        return /^[A-Z]{3}$/.test(node.example) ? node.example : 'USD';
      }
      if (isFun) return pickFunString(node);
      if (node.example && node.example !== 'null') return node.example;
      return pickRealisticFallbackString(node);
    }
    case 'integer': {
      if (isFun) {
        return clampNumeric(42, node, true);
      }
      const parsed = Number(node.example);
      if (Number.isInteger(parsed) && node.example !== '') {
        return clampNumeric(parsed, node, true);
      }
      if (node.minValue !== null) return clampNumeric(Math.ceil(node.minValue) + 1, node, true);
      return clampNumeric(42, node, true);
    }
    case 'number': {
      if (isFun) {
        return clampNumeric(99.95, node, false);
      }
      const parsed = Number(node.example);
      if (Number.isFinite(parsed) && node.example !== '') {
        return clampNumeric(parsed, node, false);
      }
      if (node.minValue !== null) return clampNumeric(Number((node.minValue + 1.5).toFixed(2)), node, false);
      return clampNumeric(99.5, node, false);
    }
    case 'boolean': {
      if (isFun) return !minimal;
      if (node.example === 'false') return false;
      return true;
    }
    case 'enum': {
      if (isFun && node.enumValues.length > 1) {
        return node.enumValues[node.enumValues.length - 1];
      }
      return node.enumValues[0] ?? (node.example || 'active');
    }
    case 'array': {
      if (minimal && (!node.minValue || node.minValue <= 0)) {
        return [];
      }
      const count = node.minValue && node.minValue > 1 ? Math.min(3, Math.ceil(node.minValue)) : 1;
      const item = node.itemSchema
        ? defaultValidValue(node.itemSchema, minimal, vibe)
        : isFun
          ? 'rubber_ducky'
          : 'sample_item';
      return Array.from({ length: count }, () => structuredClone(item));
    }
    case 'object': {
      if (node.children.length === 0) return {};
      const obj: Record<string, unknown> = {};
      for (const child of node.children) {
        if (minimal && !child.required) continue;
        if (child.nullable && child.example === 'null' && !minimal && !isFun) {
          obj[child.name] = null;
          continue;
        }
        obj[child.name] = defaultValidValue(child, minimal, vibe);
      }
      return obj;
    }
    default:
      if (isFun) return 'mystery_glitter_box';
      return node.example && node.example !== 'null' ? node.example : 'unknown_sample';
  }
}

interface LeafTarget {
  segments: string[];
  node: SchemaNode;
}

function collectObjectTargets(
  node: SchemaNode,
  segments: string[] = [],
  out: LeafTarget[] = []
): LeafTarget[] {
  if (node.type === 'object') {
    for (const child of node.children) {
      collectObjectTargets(child, [...segments, child.name], out);
    }
  } else if (node.type === 'array') {
    out.push({ segments, node });
    if (node.itemSchema && node.itemSchema.type === 'object') {
      collectObjectTargets(node.itemSchema, [...segments, '0'], out);
    }
  } else {
    out.push({ segments, node });
  }
  return out;
}

function setAtPath(
  root: unknown,
  segments: string[],
  value: unknown
): unknown {
  const clone = structuredClone(root);
  if (segments.length === 0) return value;
  let cursor: Record<string, unknown> | unknown[] = clone as Record<string, unknown>;
  for (let i = 0; i < segments.length - 1; i++) {
    const key = segments[i];
    if (Array.isArray(cursor)) {
      const idx = Number(key);
      if (!cursor[idx]) return clone;
      cursor = cursor[idx] as Record<string, unknown>;
    } else {
      if (cursor[key] === undefined || cursor[key] === null) return clone;
      cursor = cursor[key] as Record<string, unknown>;
    }
  }
  const last = segments[segments.length - 1];
  if (Array.isArray(cursor)) {
    cursor[Number(last)] = value;
  } else {
    cursor[last] = value;
  }
  return clone;
}

function deleteAtPath(root: unknown, segments: string[]): unknown {
  const clone = structuredClone(root);
  if (segments.length === 0) return clone;
  let cursor: Record<string, unknown> | unknown[] = clone as Record<string, unknown>;
  for (let i = 0; i < segments.length - 1; i++) {
    const key = segments[i];
    if (Array.isArray(cursor)) {
      cursor = cursor[Number(key)] as Record<string, unknown>;
    } else {
      cursor = cursor[key] as Record<string, unknown>;
    }
    if (!cursor || typeof cursor !== 'object') return clone;
  }
  const last = segments[segments.length - 1];
  if (!Array.isArray(cursor)) {
    delete cursor[last];
  }
  return clone;
}

export function generateMockCases(
  ir: NormalizedContractIR,
  preferredTarget: 'response' | 'request' = 'response',
  vibe: MockVibe = 'normal'
): { target: 'response' | 'request'; rootNode: SchemaNode | null; cases: MockTestCase[] } {
  const target: 'response' | 'request' =
    preferredTarget === 'response' && ir.responseSchema
      ? 'response'
      : ir.requestSchema
        ? 'request'
        : 'response';

  const rootNode = target === 'response' ? ir.responseSchema : ir.requestSchema;
  if (!rootNode) {
    return { target, rootNode: null, cases: [] };
  }

  const happyPayload = defaultValidValue(rootNode, false, vibe);
  const minimalPayload = defaultValidValue(rootNode, true, vibe);
  const targets = collectObjectTargets(rootNode);

  const cases: MockTestCase[] = [
    {
      id: 'valid-happy',
      name:
        vibe === 'fun'
          ? 'Fun Happy-Path Payload'
          : vibe === 'chaos'
            ? 'Baseline Valid Payload'
            : 'Valid Happy-Path Payload',
      category: 'valid-happy',
      target,
      expectedValid: true,
      description:
        vibe === 'fun'
          ? 'Playful placeholder data verifying every schema format & constraint.'
          : 'Complete contract payload with all format-valid fields populated.',
      payload: happyPayload,
    },
    {
      id: 'valid-minimal',
      name: 'Valid Minimal (Optional Omitted)',
      category: 'valid-minimal',
      target,
      expectedValid: true,
      description: 'Omits optional properties to verify required-only contract behavior.',
      payload: minimalPayload,
    },
  ];

  // Chaos Mode adds stress-test cases (empty strings, emojis, huge integers, null flood)
  if (vibe === 'chaos') {
    const plainStringTarget =
      targets.find((t) => t.node.type === 'string' && t.node.format === 'none' && t.segments.length > 0) ??
      targets.find((t) => t.node.type === 'string' && t.segments.length > 0);

    if (plainStringTarget) {
      const strictFormat = plainStringTarget.node.format !== 'none';
      cases.push({
        id: 'chaos-empty-string',
        name: `Chaos Empty String (${plainStringTarget.segments.join('.')})`,
        category: 'chaos-empty-string',
        target,
        expectedValid: !strictFormat,
        description: strictFormat
          ? `Sends "" to formatted ${plainStringTarget.node.format} field — schema should reject.`
          : 'Sends "" to unconstrained string field to test if frontend UI handles blank strings.',
        payload: setAtPath(happyPayload, plainStringTarget.segments, ''),
      });

      cases.push({
        id: 'chaos-emoji-payload',
        name: `Chaos Emoji Storm (${plainStringTarget.segments.join('.')})`,
        category: 'chaos-emoji-payload',
        target,
        expectedValid: !strictFormat,
        description: strictFormat
          ? `Injects "🔥🦄💥_CHAOS_🚀👾" into ${plainStringTarget.node.format} field — schema should reject.`
          : 'Injects multi-byte emojis "🔥🦄💥_CHAOS_🚀👾" to stress-test Unicode rendering.',
        payload: setAtPath(happyPayload, plainStringTarget.segments, '🔥🦄💥_CHAOS_🚀👾'),
      });
    }

    const numTarget = targets.find(
      (t) => (t.node.type === 'integer' || t.node.type === 'number') && t.segments.length > 0
    );
    if (numTarget) {
      const hugeVal = 9007199254740991; // Number.MAX_SAFE_INTEGER
      const exceedsMax = numTarget.node.maxValue !== null && hugeVal > numTarget.node.maxValue;
      cases.push({
        id: 'chaos-huge-integer',
        name: `Chaos Huge Integer (${numTarget.segments.join('.')})`,
        category: 'chaos-huge-integer',
        target,
        expectedValid: !exceedsMax,
        description: exceedsMax
          ? `Sends MAX_SAFE_INTEGER (${hugeVal}) against max <= ${numTarget.node.maxValue}.`
          : `Sends MAX_SAFE_INTEGER (${hugeVal}) to test numeric overflow / formatting.`,
        payload: setAtPath(happyPayload, numTarget.segments, hugeVal),
      });
    }

    const nonNullableChaos = targets.filter(
      (t) => !t.node.nullable && t.node.type !== 'unknown' && t.segments.length > 0
    );
    if (nonNullableChaos.length > 0) {
      let nullFloodPayload = happyPayload;
      for (const item of nonNullableChaos.slice(0, 2)) {
        nullFloodPayload = setAtPath(nullFloodPayload, item.segments, null);
      }
      cases.push({
        id: 'chaos-null-flood',
        name: `Chaos Null Flood (${nonNullableChaos.slice(0, 2).map((t) => t.segments.join('.')).join(', ')})`,
        category: 'chaos-null-flood',
        target,
        expectedValid: false,
        description: 'Floods non-nullable contract fields with null to verify defensive schema catches.',
        payload: nullFloodPayload,
      });
    }
  }

  // 1. Missing required field
  const requiredTarget = targets.find((t) => t.node.required && t.segments.length > 0);
  if (requiredTarget) {
    cases.push({
      id: 'edge-missing-required',
      name: `Missing Required (${requiredTarget.segments.join('.')})`,
      category: 'edge-missing-required',
      target,
      expectedValid: false,
      description: `Drops required field "${requiredTarget.segments.join('.')}" to ensure strict contract enforcement.`,
      payload: deleteAtPath(happyPayload, requiredTarget.segments),
    });
  }

  // 2. Unexpected null value (in normal/fun modes; chaos already runs chaos-null-flood)
  if (vibe !== 'chaos') {
    const nonNullableTarget = targets.find(
      (t) => !t.node.nullable && t.node.type !== 'unknown' && t.segments.length > 0
    );
    if (nonNullableTarget) {
      cases.push({
        id: 'edge-unexpected-null',
        name: `Unexpected Null (${nonNullableTarget.segments.join('.')})`,
        category: 'edge-unexpected-null',
        target,
        expectedValid: false,
        description: `Injects null into non-nullable field "${nonNullableTarget.segments.join('.')}".`,
        payload: setAtPath(happyPayload, nonNullableTarget.segments, null),
      });
    }
  }

  // 3. Empty array boundary
  const arrayTarget = targets.find((t) => t.node.type === 'array');
  if (arrayTarget) {
    const expectsFailure =
      arrayTarget.node.minValue !== null && arrayTarget.node.minValue > 0;
    cases.push({
      id: 'edge-empty-array',
      name: `Empty Array (${arrayTarget.segments.join('.') || 'root'})`,
      category: 'edge-empty-array',
      target,
      expectedValid: !expectsFailure,
      description: expectsFailure
        ? `Tests [] against non-empty constraint (min ${arrayTarget.node.minValue}).`
        : 'Tests [] boundary behavior when array has no minimum item constraint.',
      payload: setAtPath(happyPayload, arrayTarget.segments, []),
    });
  }

  // 4. Invalid enum value
  const enumTarget = targets.find(
    (t) => t.node.type === 'enum' && t.node.enumValues.length > 0
  );
  if (enumTarget) {
    cases.push({
      id: 'edge-invalid-enum',
      name: `Invalid Enum (${enumTarget.segments.join('.')})`,
      category: 'edge-invalid-enum',
      target,
      expectedValid: false,
      description: `Substitutes "__UNSUPPORTED_ENUM__" outside allowed [${enumTarget.node.enumValues.join(', ')}].`,
      payload: setAtPath(happyPayload, enumTarget.segments, '__UNSUPPORTED_ENUM__'),
    });
  }

  // 5. Wrong data type
  const typedTarget = targets.find(
    (t) =>
      t.node.type === 'integer' ||
      t.node.type === 'number' ||
      t.node.type === 'boolean' ||
      t.node.type === 'string'
  );
  if (typedTarget) {
    const badVal =
      typedTarget.node.type === 'string' ? 987654321 : 'not_the_expected_type';
    cases.push({
      id: 'edge-wrong-type',
      name: `Wrong Data Type (${typedTarget.segments.join('.')})`,
      category: 'edge-wrong-type',
      target,
      expectedValid: false,
      description: `Sends ${typeof badVal} where ${typedTarget.node.type} is strictly required.`,
      payload: setAtPath(happyPayload, typedTarget.segments, badVal),
    });
  }

  // 6. Boundary or format violation
  const boundaryTarget = targets.find(
    (t) =>
      ((t.node.type === 'integer' || t.node.type === 'number') &&
        (t.node.minValue !== null || t.node.maxValue !== null || t.node.type === 'integer')) ||
      (t.node.type === 'string' && t.node.format !== 'none')
  );
  if (boundaryTarget) {
    let badVal: unknown = -99999;
    let detail = 'Out-of-bounds negative number';
    if (boundaryTarget.node.type === 'integer' && boundaryTarget.node.minValue === null) {
      badVal = 12.75;
      detail = 'Fractional float where integer is required';
    } else if (boundaryTarget.node.minValue !== null) {
      badVal = boundaryTarget.node.minValue - 10;
      detail = `Value ${String(badVal)} violates min >= ${boundaryTarget.node.minValue}`;
    } else if (boundaryTarget.node.maxValue !== null) {
      badVal = boundaryTarget.node.maxValue + 10;
      detail = `Value ${String(badVal)} violates max <= ${boundaryTarget.node.maxValue}`;
    } else if (boundaryTarget.node.type === 'string') {
      badVal = 'invalid-format-value';
      detail = `Breaks "${boundaryTarget.node.format}" format rule`;
    }

    cases.push({
      id: 'edge-boundary-violation',
      name: `Boundary / Format Violation (${boundaryTarget.segments.join('.')})`,
      category: 'edge-boundary-violation',
      target,
      expectedValid: false,
      description: detail,
      payload: setAtPath(happyPayload, boundaryTarget.segments, badVal),
    });
  }

  return { target, rootNode, cases };
}

export function validatePayloadWithSchema(
  schema: z.ZodTypeAny,
  payload: unknown
): { valid: boolean; issues: MockValidationIssue[] } {
  const res = schema.safeParse(payload);
  if (res.success) {
    return { valid: true, issues: [] };
  }
  const issues: MockValidationIssue[] = res.error.issues.map((issue) => ({
    path: issue.path.length > 0 ? issue.path.join('.') : '(root)',
    code: issue.code,
    message: issue.message,
  }));
  return { valid: false, issues };
}

export function runVerifiedMockSuite(
  ir: NormalizedContractIR,
  preferredTarget: 'response' | 'request' = 'response',
  vibe: MockVibe = 'normal'
): MockSuiteReport {
  const { target, rootNode, cases } = generateMockCases(ir, preferredTarget, vibe);
  if (!rootNode) {
    return {
      target,
      vibe,
      total: 0,
      validExpectedCount: 0,
      validPassedCount: 0,
      edgeExpectedCount: 0,
      edgeCaughtCount: 0,
      allBehavedAsExpected: true,
      results: [],
    };
  }

  const runtimeSchema = buildRuntimeZodSchema(rootNode, false);
  const results: MockTestResult[] = cases.map((testCase) => {
    const check = validatePayloadWithSchema(runtimeSchema, testCase.payload);
    return {
      ...testCase,
      actualValid: check.valid,
      matchesExpectation: check.valid === testCase.expectedValid,
      issues: check.issues,
    };
  });

  const validExpected = results.filter((r) => r.expectedValid);
  const edgeExpected = results.filter((r) => !r.expectedValid);

  return {
    target,
    vibe,
    total: results.length,
    validExpectedCount: validExpected.length,
    validPassedCount: validExpected.filter((r) => r.actualValid).length,
    edgeExpectedCount: edgeExpected.length,
    edgeCaughtCount: edgeExpected.filter((r) => !r.actualValid).length,
    allBehavedAsExpected: results.every((r) => r.matchesExpectation),
    results,
  };
}

export interface FieldValidationLogEntry {
  path: string;
  target: 'request' | 'response';
  type: string;
  rule: string;
  passed: boolean;
  edgeCatchesOnField: number;
  confidence: string;
  detail: string;
}

function normalizeIssuePath(path: string): string {
  return path.replace(/\.\d+(?=\.|$)/g, '[]').replace(/^\(root\)$/, '');
}

/**
 * Produces a deterministic field-by-field validation log by testing each
 * normalized field path against the compiled runtime Zod schemas and mock suite results.
 */
export function buildFieldValidationLog(
  ir: NormalizedContractIR,
  activeReport: MockSuiteReport
): FieldValidationLogEntry[] {
  const reqHappy = ir.requestSchema
    ? defaultValidValue(ir.requestSchema, false, activeReport.vibe)
    : null;
  const resHappy = ir.responseSchema
    ? defaultValidValue(ir.responseSchema, false, activeReport.vibe)
    : null;

  const reqCheck =
    ir.requestSchema && reqHappy !== null
      ? validatePayloadWithSchema(buildRuntimeZodSchema(ir.requestSchema, false), reqHappy)
      : { valid: true, issues: [] };
  const resCheck =
    ir.responseSchema && resHappy !== null
      ? validatePayloadWithSchema(buildRuntimeZodSchema(ir.responseSchema, false), resHappy)
      : { valid: true, issues: [] };

  return ir.flatFields.map((field) => {
    const cleanFieldPath = field.path.replace(/\[\]$/, '');
    const happyCheck = field.target === 'request' ? reqCheck : resCheck;

    const fieldIssues = happyCheck.issues.filter((iss) => {
      const norm = normalizeIssuePath(iss.path);
      return (
        norm === field.path ||
        norm === cleanFieldPath ||
        norm.startsWith(`${cleanFieldPath}.`) ||
        norm.startsWith(`${field.path}.`)
      );
    });

    const edgeCatchesOnField = activeReport.results.filter(
      (r) =>
        r.target === field.target &&
        !r.actualValid &&
        r.issues.some((iss) => {
          const norm = normalizeIssuePath(iss.path);
          return (
            norm === field.path ||
            norm === cleanFieldPath ||
            norm.startsWith(`${cleanFieldPath}.`) ||
            norm.startsWith(`${field.path}.`)
          );
        })
    ).length;

    const constraints: string[] = [
      field.format !== 'none' ? `${field.type}(${field.format})` : field.type,
      field.required ? 'required' : 'optional',
      field.nullable ? 'nullable' : 'non-null',
    ];
    if (field.minValue !== null) constraints.push(`min:${field.minValue}`);
    if (field.maxValue !== null) constraints.push(`max:${field.maxValue}`);
    if (field.enumValues.length > 0) constraints.push(`enum[${field.enumValues.length}]`);

    const passed = fieldIssues.length === 0;
    const detail = passed
      ? field.ambiguityNote
        ? `Zod check passed (${field.ambiguityNote})`
        : 'Zod runtime schema constraint verified'
      : fieldIssues.map((i) => i.message).join('; ');

    return {
      path: field.path,
      target: field.target,
      type: field.type,
      rule: constraints.join(' • '),
      passed,
      edgeCatchesOnField,
      confidence: field.confidence,
      detail,
    };
  });
}
