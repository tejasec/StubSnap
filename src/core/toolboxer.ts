import { z } from 'zod';
import { resolveToolInputs } from './generators/mcpGen.ts';
import {
  buildRuntimeZodSchema,
  defaultValidValue,
  validatePayloadWithSchema,
} from './mockEngine.ts';
import { toSnakeCase } from './naming.ts';
import type {
  ContractParam,
  MockValidationIssue,
  MockVibe,
  NormalizedContractIR,
  ToolBoxerExecutionTrace,
  ToolBoxerRiskAssessment,
  ToolBoxerTraceStep,
  ToolRiskLevel,
} from './types.ts';

const SIDE_EFFECT_KEYWORDS = [
  'delete',
  'remove',
  'revoke',
  'destroy',
  'purge',
  'cancel',
  'terminate',
  'refund',
  'charge',
  'transfer',
  'payout',
  'withdraw',
  'void',
  'capture',
  'reset',
  'fulfill',
] as const;

const ERROR_RESPONSE_SCHEMA = z.object({
  status: z.number().int().min(100).max(599),
  code: z.string().min(1),
  message: z.string().min(1),
});

function tokenizeWords(text: string): string[] {
  return text
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

function matchesKeyword(word: string, keyword: string): boolean {
  if (word.startsWith(keyword)) return true;
  if (keyword.endsWith('e')) {
    const stem = keyword.slice(0, -1);
    if (
      word.startsWith(`${stem}ing`) ||
      word.startsWith(`${stem}ion`) ||
      word.startsWith(`${stem}al`)
    ) {
      return true;
    }
  }
  return false;
}

function detectSideEffectKeywords(ir: NormalizedContractIR): string[] {
  const corpus = [
    ir.endpointTitle,
    ir.path,
    ir.summary,
    ...ir.params.filter((p) => !p.redacted).map((p) => p.name),
    ...ir.flatFields
      .filter((f) => f.target === 'request')
      .map((f) => f.path),
  ].join(' ');

  const words = tokenizeWords(corpus);
  const found: string[] = [];
  for (const kw of SIDE_EFFECT_KEYWORDS) {
    if (words.some((w) => matchesKeyword(w, kw))) {
      found.push(kw);
    }
  }
  return found;
}

function buildParamZodSchema(param: ContractParam): z.ZodTypeAny {
  let schema: z.ZodTypeAny;
  switch (param.type) {
    case 'integer':
      schema = z.number().int();
      break;
    case 'number':
      schema = z.number();
      break;
    case 'boolean':
      schema = z.boolean();
      break;
    default:
      schema = z.string();
      break;
  }
  return param.required ? schema : schema.optional();
}

function defaultParamValue(param: ContractParam, vibe: MockVibe): unknown {
  const isFun = vibe === 'fun';
  switch (param.type) {
    case 'integer': {
      const parsed = Number(param.example);
      if (param.example.trim() !== '' && Number.isInteger(parsed)) {
        return parsed;
      }
      return isFun ? 42 : 1;
    }
    case 'number': {
      const parsed = Number(param.example);
      if (param.example.trim() !== '' && Number.isFinite(parsed)) {
        return parsed;
      }
      return isFun ? 42.5 : 1.5;
    }
    case 'boolean': {
      const normalized = param.example.trim().toLowerCase();
      if (normalized === 'false') return false;
      if (normalized === 'true') return true;
      return true;
    }
    default: {
      if (
        param.example &&
        param.example !== 'null' &&
        !param.example.includes('<REDACTED')
      ) {
        return param.example;
      }
      if (isFun) return `fun_${toSnakeCase(param.name, 'param')}`;
      return `sample_${toSnakeCase(param.name, 'param')}`;
    }
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function buildSimulatedResponse(
  ir: NormalizedContractIR,
  toolName: string,
  responseMode: 'success' | number,
  vibe: MockVibe
): {
  status: number;
  payload: unknown;
  valid: boolean;
  detail: string;
} {
  if (
    typeof responseMode === 'number' &&
    (responseMode < 200 || responseMode >= 300)
  ) {
    const matched = ir.errorResponses.find(
      (err) => err.status === responseMode
    );
    const payload = matched
      ? {
          status: matched.status,
          code: matched.code,
          message: matched.message,
        }
      : {
          status: responseMode,
          code: `HTTP_${responseMode}`,
          message: `Simulated HTTP ${responseMode} error response for ${toolName}.`,
        };
    const check = validatePayloadWithSchema(ERROR_RESPONSE_SCHEMA, payload);
    return {
      status: responseMode,
      payload,
      valid: check.valid,
      detail: matched
        ? `Simulated declared ${matched.status} (${matched.code}) error response.`
        : `Simulated synthetic HTTP ${responseMode} error response.`,
    };
  }

  const successStatus =
    typeof responseMode === 'number' &&
    responseMode >= 200 &&
    responseMode < 300
      ? responseMode
      : ir.method === 'POST'
        ? 201
        : 200;

  if (!ir.responseSchema) {
    return {
      status: successStatus,
      payload: {
        ok: true,
        simulated: true,
        tool: toolName,
        method: ir.method,
        path: ir.path,
      },
      valid: true,
      detail: `Simulated HTTP ${successStatus} response (contract has no typed responseSchema).`,
    };
  }

  const payload = defaultValidValue(ir.responseSchema, false, vibe);
  const schema = buildRuntimeZodSchema(ir.responseSchema, false);
  const check = validatePayloadWithSchema(schema, payload);
  return {
    status: successStatus,
    payload,
    valid: check.valid,
    detail: check.valid
      ? `Simulated HTTP ${successStatus} response validated against Zod responseSchema.`
      : `Simulated HTTP ${successStatus} response failed responseSchema validation (${check.issues.map((i) => i.message).join('; ')}).`,
  };
}

/**
 * Computes deterministic permission risk level, side-effect indicators,
 * and out-of-band auth guard notices for a compiled agent tool.
 */
export function analyzeToolPermissions(
  ir: NormalizedContractIR
): ToolBoxerRiskAssessment {
  const inputs = resolveToolInputs(ir);
  const { toolName, omittedSecretParams } = inputs;
  const method = ir.method;

  let riskLevel: ToolRiskLevel;
  let requiresApproval: boolean;
  let badgeText: string;
  const reasons: string[] = [];

  if (method === 'DELETE') {
    riskLevel = 'destructive';
    requiresApproval = true;
    badgeText = 'DESTRUCTIVE • DELETE';
    reasons.push(
      'HTTP DELETE performs a destructive resource deletion and requires human confirmation.'
    );
  } else if (method === 'POST' || method === 'PUT' || method === 'PATCH') {
    riskLevel = 'mutating';
    requiresApproval = true;
    badgeText = `SIDE EFFECT • ${method}`;
    reasons.push(
      `HTTP ${method} mutates server state and requires human approval before execution.`
    );
  } else {
    riskLevel = 'safe';
    requiresApproval = false;
    badgeText = 'READ-ONLY • GET';
    reasons.push(
      'HTTP GET is read-only and executes directly without a confirmation gate.'
    );
  }

  if (method !== 'GET') {
    const keywords = detectSideEffectKeywords(ir);
    if (keywords.length > 0) {
      reasons.push(`Detected side-effect keywords: ${keywords.join(', ')}.`);
    }
  }

  let authGuardNote: string | null = null;
  if (omittedSecretParams.length > 0) {
    const headerNames = omittedSecretParams.map((p) => p.name).join(', ');
    authGuardNote = `Redacted secret header(s) excluded from agent tool arguments (handled out-of-band): ${headerNames}.`;
    reasons.push(
      `Out-of-band auth guard: redacted header(s) (${headerNames}) excluded from agent tool schema.`
    );
  } else if (ir.authType !== 'none') {
    authGuardNote = `Auth (${ir.authType}) is handled out-of-band by runtime configuration; credentials are never passed as tool arguments.`;
  }

  return {
    toolName,
    method,
    riskLevel,
    requiresApproval,
    badgeText,
    reasons,
    authGuardNote,
  };
}

/**
 * Builds the runtime Zod object validator aligned with MCP `inputSchema`
 * (excluding redacted secret headers and enforcing strict key boundaries).
 */
export function buildToolCallArgsSchema(
  ir: NormalizedContractIR
): z.ZodObject<Record<string, z.ZodTypeAny>> {
  const inputs = resolveToolInputs(ir);
  const shape: Record<string, z.ZodTypeAny> = {};

  for (const { key, param } of inputs.paramEntries) {
    shape[key] = buildParamZodSchema(param);
  }

  if (inputs.bodyEntries.mode === 'flatten') {
    for (const child of inputs.bodyEntries.children) {
      shape[child.name] = buildRuntimeZodSchema(child, true);
    }
  } else if (inputs.bodyEntries.mode === 'nested') {
    let bodySchema = buildRuntimeZodSchema(inputs.bodyEntries.schema, false);
    if (!inputs.bodyEntries.required) {
      bodySchema = bodySchema.optional();
    }
    shape[inputs.bodyEntries.key] = bodySchema;
  }

  return z.object(shape).strict();
}

/**
 * Generates schema-valid default arguments for the simulated tool call editor.
 */
export function buildDefaultToolArgs(
  ir: NormalizedContractIR,
  vibe: MockVibe = 'normal'
): Record<string, unknown> {
  const inputs = resolveToolInputs(ir);
  const args: Record<string, unknown> = {};

  for (const { key, param } of inputs.paramEntries) {
    args[key] = defaultParamValue(param, vibe);
  }

  if (inputs.bodyEntries.mode === 'flatten' && ir.requestSchema) {
    const bodyObj = defaultValidValue(ir.requestSchema, false, vibe);
    if (isPlainObject(bodyObj)) {
      Object.assign(args, bodyObj);
    }
  } else if (inputs.bodyEntries.mode === 'nested') {
    args[inputs.bodyEntries.key] = defaultValidValue(
      inputs.bodyEntries.schema,
      false,
      vibe
    );
  }

  return args;
}

/**
 * Validates parsed tool arguments against the compiled ToolBoxer Zod schema.
 */
export function validateToolCallArgs(
  ir: NormalizedContractIR,
  args: unknown
): { valid: boolean; issues: MockValidationIssue[] } {
  const schema = buildToolCallArgsSchema(ir);
  return validatePayloadWithSchema(schema, args);
}

function buildValidationFailedTrace(params: {
  assessment: ToolBoxerRiskAssessment;
  parsedArgs: Record<string, unknown> | null;
  issues: MockValidationIssue[];
  invocationDetail: string;
  schemaDetail: string;
  permissionDetail: string;
  executedAt: string;
}): ToolBoxerExecutionTrace {
  return {
    status: 'validation-failed',
    toolName: params.assessment.toolName,
    assessment: params.assessment,
    parsedArgs: params.parsedArgs,
    validationIssues: params.issues,
    steps: [
      {
        step: 'invocation',
        title: 'Tool Invocation',
        status: 'passed',
        detail: params.invocationDetail,
      },
      {
        step: 'schema-validation',
        title: 'Schema Guard',
        status: 'blocked',
        detail: params.schemaDetail,
      },
      {
        step: 'permission-gate',
        title: 'Permission Gate',
        status: 'skipped',
        detail: params.permissionDetail,
      },
      {
        step: 'mock-execution',
        title: 'Mock Execution',
        status: 'skipped',
        detail: 'Skipped — blocked at schema validation.',
      },
    ],
    responseStatus: null,
    responsePayload: null,
    responseValid: false,
    executedAt: params.executedAt,
  };
}

/**
 * Runs a simulated agent tool invocation through JSON parsing, Zod schema validation,
 * deterministic risk permission gating, and validated mock response generation.
 */
export function executeSimulatedToolCall(
  ir: NormalizedContractIR,
  rawArgsJson: string,
  options?: {
    approved?: boolean;
    responseMode?: 'success' | number;
    vibe?: MockVibe;
  }
): ToolBoxerExecutionTrace {
  const assessment = analyzeToolPermissions(ir);
  const executedAt = new Date().toISOString();
  const approved = options?.approved === true;
  const responseMode = options?.responseMode ?? 'success';
  const vibe: MockVibe = options?.vibe ?? 'normal';

  let parsedRaw: unknown;
  try {
    parsedRaw = JSON.parse(rawArgsJson);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Unable to parse JSON arguments';
    return buildValidationFailedTrace({
      assessment,
      parsedArgs: null,
      issues: [
        {
          path: '(root)',
          code: 'invalid_json',
          message: `Invalid JSON arguments: ${message}`,
        },
      ],
      invocationDetail: `Agent attempted to invoke ${assessment.toolName}(...).`,
      schemaDetail: `Blocked due to invalid JSON syntax: ${message}`,
      permissionDetail:
        'Skipped — JSON parsing failed prior to permission dispatch.',
      executedAt,
    });
  }

  const parsedArgs = isPlainObject(parsedRaw) ? parsedRaw : null;
  const validation = validateToolCallArgs(ir, parsedRaw);

  if (!validation.valid) {
    const issueSummary = validation.issues
      .slice(0, 3)
      .map((i) => `${i.path}: ${i.message}`)
      .join('; ');
    return buildValidationFailedTrace({
      assessment,
      parsedArgs,
      issues: validation.issues,
      invocationDetail: `Agent invoked ${assessment.toolName} with ${parsedArgs ? `${Object.keys(parsedArgs).length} key(s)` : 'non-object JSON'}.`,
      schemaDetail: `Rejected ${validation.issues.length} schema issue(s): ${issueSummary}`,
      permissionDetail:
        'Skipped — argument schema validation failed prior to permission dispatch.',
      executedAt,
    });
  }

  if (assessment.requiresApproval && !approved) {
    const steps: ToolBoxerTraceStep[] = [
      {
        step: 'invocation',
        title: 'Tool Invocation',
        status: 'passed',
        detail: `Agent invoked ${assessment.toolName} (${ir.method} ${ir.path}).`,
      },
      {
        step: 'schema-validation',
        title: 'Schema Guard',
        status: 'passed',
        detail: 'Tool arguments passed runtime Zod validation.',
      },
      {
        step: 'permission-gate',
        title: 'Permission Gate',
        status: 'pending',
        detail: `Awaiting human approval (${assessment.badgeText}).`,
      },
      {
        step: 'mock-execution',
        title: 'Mock Execution',
        status: 'skipped',
        detail:
          'Paused — waiting for human confirmation before simulated execution.',
      },
    ];
    return {
      status: 'awaiting-approval',
      toolName: assessment.toolName,
      assessment,
      parsedArgs,
      validationIssues: [],
      steps,
      responseStatus: null,
      responsePayload: null,
      responseValid: false,
      executedAt,
    };
  }

  const simulated = buildSimulatedResponse(
    ir,
    assessment.toolName,
    responseMode,
    vibe
  );
  const steps: ToolBoxerTraceStep[] = [
    {
      step: 'invocation',
      title: 'Tool Invocation',
      status: 'passed',
      detail: `Agent invoked ${assessment.toolName} (${ir.method} ${ir.path}).`,
    },
    {
      step: 'schema-validation',
      title: 'Schema Guard',
      status: 'passed',
      detail: 'Tool arguments passed runtime Zod validation.',
    },
    {
      step: 'permission-gate',
      title: 'Permission Gate',
      status: 'passed',
      detail: assessment.requiresApproval
        ? `Human confirmation granted for ${assessment.badgeText}.`
        : `Read-only auto-approved (${assessment.badgeText}).`,
    },
    {
      step: 'mock-execution',
      title: 'Validated Mock Response',
      status: simulated.valid ? 'passed' : 'blocked',
      detail: simulated.detail,
    },
  ];

  return {
    status: 'executed',
    toolName: assessment.toolName,
    assessment,
    parsedArgs,
    validationIssues: [],
    steps,
    responseStatus: simulated.status,
    responsePayload: simulated.payload,
    responseValid: simulated.valid,
    executedAt,
  };
}
