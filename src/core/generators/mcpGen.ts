import { toSnakeCase } from '../naming.ts';
import type { ContractParam, NormalizedContractIR, SchemaNode } from '../types.ts';

const SENSITIVE_HEADER_KEYS = new Set([
  'authorization',
  'proxy-authorization',
  'x-api-key',
  'api-key',
  'x-auth-token',
  'x-secret-key',
  'cookie',
  'set-cookie',
]);

export interface ResolvedToolInputs {
  toolName: string;
  description: string;
  omittedSecretParams: ContractParam[];
  paramEntries: Array<{ key: string; param: ContractParam }>;
  bodyEntries:
    | { mode: 'none' }
    | { mode: 'flatten'; children: SchemaNode[] }
    | { mode: 'nested'; key: string; schema: SchemaNode; required: boolean };
}

export interface ParameterDialectMapper {
  mapParam: (param: ContractParam) => Record<string, unknown>;
  mapNode: (node: SchemaNode, isRequired?: boolean) => Record<string, unknown>;
  createObjectRoot: (
    properties: Record<string, unknown>,
    required: string[]
  ) => Record<string, unknown>;
}

function isSecretParam(param: ContractParam): boolean {
  if (param.redacted === true) return true;
  if (param.example.includes('<REDACTED')) return true;
  if (
    param.location === 'header' &&
    SENSITIVE_HEADER_KEYS.has(param.name.toLowerCase())
  ) {
    return true;
  }
  return false;
}

/**
 * Builds a snake_case, <=64 char tool identifier safe for MCP, OpenAI, and Gemini.
 */
export function buildToolName(ir: NormalizedContractIR): string {
  const raw = toSnakeCase(ir.endpointTitle || ir.contractName, 'call_endpoint');
  const sanitized = raw
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 64)
    .replace(/_+$/, '');
  return sanitized || 'call_endpoint';
}

function buildToolDescription(
  ir: NormalizedContractIR,
  omittedSecretParams: ContractParam[]
): string {
  const baseSummary = ir.summary.trim() || `${ir.method} ${ir.path}`;
  const endpointTag = baseSummary.includes(ir.path)
    ? ''
    : ` (${ir.method} ${ir.path})`;
  const parts = [`${baseSummary}${endpointTag}`];

  if (omittedSecretParams.length > 0) {
    const headerNames = omittedSecretParams.map((p) => p.name).join(', ');
    parts.push(
      `Auth (${ir.authType}) is handled out-of-band by runtime configuration; redacted secret header(s) omitted from tool arguments: ${headerNames}.`
    );
  } else if (ir.authType !== 'none') {
    parts.push(
      `Auth (${ir.authType}) is handled out-of-band by runtime configuration.`
    );
  }

  return parts.join(' ');
}

function pickBodyWrapperKey(usedKeys: Set<string>): string {
  const candidates = ['body', 'request_body', 'payload'];
  const open = candidates.find((candidate) => !usedKeys.has(candidate));
  if (open) return open;

  let index = 2;
  let fallback = `body_${index}`;
  while (usedKeys.has(fallback)) {
    fallback = `body_${++index}`;
  }
  return fallback;
}

/**
 * Separates redacted secret params from agent-facing inputs and resolves param-vs-body key collisions.
 */
export function resolveToolInputs(ir: NormalizedContractIR): ResolvedToolInputs {
  const omittedSecretParams = ir.params.filter(isSecretParam);
  const nonSecretParams = ir.params.filter((p) => !isSecretParam(p));

  const usedKeys = new Set<string>();
  const paramEntries: Array<{ key: string; param: ContractParam }> = [];

  for (const param of nonSecretParams) {
    let key = param.name;
    if (usedKeys.has(key)) {
      key = `${param.location}_${param.name}`;
      let suffix = 2;
      while (usedKeys.has(key)) {
        key = `${param.location}_${param.name}_${suffix++}`;
      }
    }
    usedKeys.add(key);
    paramEntries.push({ key, param });
  }

  let bodyEntries: ResolvedToolInputs['bodyEntries'] = { mode: 'none' };
  if (ir.requestSchema) {
    if (ir.requestSchema.type === 'object') {
      if (ir.requestSchema.children.length > 0) {
        const hasCollision = ir.requestSchema.children.some((child) =>
          usedKeys.has(child.name)
        );
        if (!hasCollision) {
          bodyEntries = { mode: 'flatten', children: ir.requestSchema.children };
        } else {
          bodyEntries = {
            mode: 'nested',
            key: pickBodyWrapperKey(usedKeys),
            schema: ir.requestSchema,
            required: ir.requestSchema.children.some((child) => child.required),
          };
        }
      }
    } else {
      bodyEntries = {
        mode: 'nested',
        key: pickBodyWrapperKey(usedKeys),
        schema: ir.requestSchema,
        required: ir.requestSchema.required,
      };
    }
  }

  return {
    toolName: buildToolName(ir),
    description: buildToolDescription(ir, omittedSecretParams),
    omittedSecretParams,
    paramEntries,
    bodyEntries,
  };
}

/**
 * Renders resolved tool parameters through a target schema dialect mapper.
 */
export function buildDialectParameters(
  inputs: ResolvedToolInputs,
  mapper: ParameterDialectMapper
): Record<string, unknown> {
  const properties: Record<string, unknown> = {};
  const required: string[] = [];

  for (const { key, param } of inputs.paramEntries) {
    properties[key] = mapper.mapParam(param);
    if (param.required) {
      required.push(key);
    }
  }

  if (inputs.bodyEntries.mode === 'flatten') {
    for (const child of inputs.bodyEntries.children) {
      properties[child.name] = mapper.mapNode(child, child.required);
      if (child.required) {
        required.push(child.name);
      }
    }
  } else if (inputs.bodyEntries.mode === 'nested') {
    properties[inputs.bodyEntries.key] = mapper.mapNode(
      inputs.bodyEntries.schema,
      inputs.bodyEntries.required
    );
    if (inputs.bodyEntries.required) {
      required.push(inputs.bodyEntries.key);
    }
  }

  return mapper.createObjectRoot(properties, required);
}

function mapParamToStrictJsonSchema(param: ContractParam): Record<string, unknown> {
  return {
    type: param.type,
    description: param.description.trim() || `${param.location} parameter`,
  };
}

function mapNodeToStrictJsonSchema(node: SchemaNode): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const desc = [node.description, node.ambiguityNote]
    .map((s) => s.trim())
    .filter(Boolean)
    .join(' — ');

  const withNullable = (base: string): string | [string, 'null'] =>
    node.nullable ? [base, 'null'] : base;

  switch (node.type) {
    case 'string': {
      out.type = withNullable('string');
      if (node.format === 'currency') {
        out.pattern = '^[A-Z]{3}$';
      } else if (node.format !== 'none') {
        out.format = node.format;
      }
      break;
    }
    case 'integer':
    case 'number': {
      out.type = withNullable(node.type);
      if (node.minValue !== null) out.minimum = node.minValue;
      if (node.maxValue !== null) out.maximum = node.maxValue;
      break;
    }
    case 'boolean': {
      out.type = withNullable('boolean');
      break;
    }
    case 'enum': {
      const values = Array.from(new Set(node.enumValues));
      out.type = withNullable('string');
      if (values.length > 0) {
        out.enum = node.nullable ? [...values, null] : values;
      }
      break;
    }
    case 'array': {
      out.type = withNullable('array');
      out.items = node.itemSchema ? mapNodeToStrictJsonSchema(node.itemSchema) : {};
      if (node.minValue !== null && node.minValue >= 0) {
        out.minItems = Math.trunc(node.minValue);
      }
      if (node.maxValue !== null && node.maxValue >= 0) {
        out.maxItems = Math.trunc(node.maxValue);
      }
      break;
    }
    case 'object': {
      out.type = withNullable('object');
      if (node.children.length === 0) {
        out.additionalProperties = true;
        break;
      }
      const childProps: Record<string, unknown> = {};
      const childRequired: string[] = [];
      for (const child of node.children) {
        childProps[child.name] = mapNodeToStrictJsonSchema(child);
        if (child.required) {
          childRequired.push(child.name);
        }
      }
      out.properties = childProps;
      out.required = childRequired;
      out.additionalProperties = false;
      break;
    }
    default: {
      const jsonTypes = ['string', 'number', 'boolean', 'object', 'array'];
      out.type = node.nullable ? [...jsonTypes, 'null'] : jsonTypes;
      break;
    }
  }

  if (desc) {
    out.description = desc;
  }
  return out;
}

const STRICT_JSON_SCHEMA_MAPPER: ParameterDialectMapper = {
  mapParam: mapParamToStrictJsonSchema,
  mapNode: mapNodeToStrictJsonSchema,
  createObjectRoot: (properties, required) => ({
    type: 'object',
    properties,
    required,
    additionalProperties: false,
  }),
};

/**
 * Compiles resolved tool inputs into a strict JSON Schema parameter object.
 */
export function buildStrictJsonSchemaParameters(
  inputs: ResolvedToolInputs
): Record<string, unknown> {
  return buildDialectParameters(inputs, STRICT_JSON_SCHEMA_MAPPER);
}

/**
 * Builds a single MCP tool descriptor (`name`, `description`, `inputSchema`, `annotations`, `x-auth`).
 */
export function buildMcpToolObject(
  ir: NormalizedContractIR
): Record<string, unknown> {
  const inputs = resolveToolInputs(ir);
  const inputSchema = buildStrictJsonSchemaParameters(inputs);
  const isGet = ir.method === 'GET';
  const isIdempotent =
    ir.method === 'GET' || ir.method === 'PUT' || ir.method === 'DELETE';

  const tool: Record<string, unknown> = {
    name: inputs.toolName,
    description: inputs.description,
    inputSchema,
    annotations: {
      title: ir.endpointTitle || ir.contractName,
      readOnlyHint: isGet,
      destructiveHint: !isGet,
      idempotentHint: isIdempotent,
      openWorldHint: true,
    },
  };

  if (ir.authType !== 'none' || inputs.omittedSecretParams.length > 0) {
    tool['x-auth'] = {
      type: ir.authType,
      outOfBand: true,
      redactedHeaders: inputs.omittedSecretParams.map((p) => p.name),
    };
  }

  return tool;
}

/**
 * Compiles a NormalizedContractIR into formatted MCP `tools/list` JSON (`{ tools: [...] }`).
 */
export function generateMcpToolDefinition(ir: NormalizedContractIR): string {
  return JSON.stringify({ tools: [buildMcpToolObject(ir)] }, null, 2);
}
