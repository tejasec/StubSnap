import type { ContractParam, NormalizedContractIR, SchemaNode } from '../types.ts';
import {
  buildDialectParameters,
  type ParameterDialectMapper,
  resolveToolInputs,
} from './mcpGen.ts';

const GEMINI_PARAM_TYPES: Record<ContractParam['type'], string> = {
  string: 'STRING',
  integer: 'INTEGER',
  number: 'NUMBER',
  boolean: 'BOOLEAN',
};

function appendConstraintNote(
  descParts: string[],
  minVal: number | null,
  maxVal: number | null,
  kind: 'value' | 'items'
): void {
  if (minVal === null && maxVal === null) return;
  const bounds: string[] = [];
  if (minVal !== null) {
    bounds.push(
      kind === 'items' ? `minItems: ${Math.trunc(minVal)}` : `min: ${minVal}`
    );
  }
  if (maxVal !== null) {
    bounds.push(
      kind === 'items' ? `maxItems: ${Math.trunc(maxVal)}` : `max: ${maxVal}`
    );
  }
  descParts.push(`Constraints (${bounds.join(', ')})`);
}

function formatEmptyObjectDescription(descParts: string[]): string {
  const baseDesc = descParts.join(' — ');
  return baseDesc ? `${baseDesc} (JSON object)` : 'JSON object';
}

function mapParamToGeminiSchema(param: ContractParam): Record<string, unknown> {
  return {
    type: GEMINI_PARAM_TYPES[param.type],
    description: param.description.trim() || `${param.location} parameter`,
  };
}

function mapNodeToGeminiSchema(node: SchemaNode): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const descParts = [node.description, node.ambiguityNote]
    .map((s) => s.trim())
    .filter(Boolean);

  switch (node.type) {
    case 'string': {
      out.type = 'STRING';
      if (node.format === 'date-time') {
        out.format = 'date-time';
      } else if (node.format !== 'none') {
        descParts.push(`Format: ${node.format}`);
      }
      break;
    }
    case 'integer': {
      out.type = 'INTEGER';
      if (node.minValue !== null) out.minimum = node.minValue;
      if (node.maxValue !== null) out.maximum = node.maxValue;
      break;
    }
    case 'number': {
      out.type = 'NUMBER';
      if (node.minValue !== null) out.minimum = node.minValue;
      if (node.maxValue !== null) out.maximum = node.maxValue;
      break;
    }
    case 'boolean': {
      out.type = 'BOOLEAN';
      break;
    }
    case 'enum': {
      out.type = 'STRING';
      const values = Array.from(new Set(node.enumValues));
      if (values.length > 0) {
        out.enum = values;
      }
      break;
    }
    case 'array': {
      out.type = 'ARRAY';
      out.items = node.itemSchema
        ? mapNodeToGeminiSchema(node.itemSchema)
        : { type: 'STRING' };
      if (node.minValue !== null && node.minValue >= 0) {
        out.minItems = Math.trunc(node.minValue);
      }
      if (node.maxValue !== null && node.maxValue >= 0) {
        out.maxItems = Math.trunc(node.maxValue);
      }
      break;
    }
    case 'object': {
      if (node.children.length === 0) {
        out.type = 'STRING';
        const label = formatEmptyObjectDescription(descParts);
        descParts.length = 0;
        descParts.push(label);
        break;
      }
      const childProps: Record<string, unknown> = {};
      const childRequired: string[] = [];
      for (const child of node.children) {
        childProps[child.name] = mapNodeToGeminiSchema(child);
        if (child.required) {
          childRequired.push(child.name);
        }
      }
      out.type = 'OBJECT';
      out.properties = childProps;
      out.required = childRequired;
      break;
    }
    default: {
      out.type = 'STRING';
      if (descParts.length === 0) {
        descParts.push('Any JSON value (untyped in source)');
      }
      break;
    }
  }

  if (node.nullable) {
    out.nullable = true;
  }
  if (descParts.length > 0) {
    out.description = descParts.join(' — ');
  }
  return out;
}

const GEMINI_SCHEMA_MAPPER: ParameterDialectMapper = {
  mapParam: mapParamToGeminiSchema,
  mapNode: mapNodeToGeminiSchema,
  createObjectRoot: (properties, required) => ({
    type: 'OBJECT',
    properties,
    required,
  }),
};

function mapParamToOpenAiStrictSchema(param: ContractParam): Record<string, unknown> {
  return {
    type: param.required ? param.type : [param.type, 'null'],
    description: param.description.trim() || `${param.location} parameter`,
  };
}

function mapNodeToOpenAiStrictSchema(
  node: SchemaNode,
  isRequired = node.required
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const descParts = [node.description, node.ambiguityNote]
    .map((s) => s.trim())
    .filter(Boolean);

  // OpenAI strict mode requires every property key in `required`, so optional properties must accept null.
  const isNullable = node.nullable || !isRequired;
  const withNullable = (base: string): string | [string, 'null'] =>
    isNullable ? [base, 'null'] : base;

  switch (node.type) {
    case 'string': {
      out.type = withNullable('string');
      if (node.format === 'currency') {
        descParts.push('Format: 3-letter ISO currency code (^[A-Z]{3}$)');
      } else if (node.format !== 'none') {
        descParts.push(`Format: ${node.format}`);
      }
      break;
    }
    case 'integer':
    case 'number': {
      out.type = withNullable(node.type);
      appendConstraintNote(descParts, node.minValue, node.maxValue, 'value');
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
        out.enum = isNullable ? [...values, null] : values;
      }
      break;
    }
    case 'array': {
      out.type = withNullable('array');
      out.items = node.itemSchema
        ? mapNodeToOpenAiStrictSchema(node.itemSchema, true)
        : {
            type: 'string',
            description: 'JSON-encoded value (untyped in source)',
          };
      appendConstraintNote(
        descParts,
        node.minValue !== null && node.minValue >= 0 ? node.minValue : null,
        node.maxValue !== null && node.maxValue >= 0 ? node.maxValue : null,
        'items'
      );
      break;
    }
    case 'object': {
      if (node.children.length === 0) {
        out.type = withNullable('string');
        const label = formatEmptyObjectDescription(descParts);
        descParts.length = 0;
        descParts.push(label);
        break;
      }
      const childProps: Record<string, unknown> = {};
      for (const child of node.children) {
        childProps[child.name] = mapNodeToOpenAiStrictSchema(child, child.required);
      }
      out.type = withNullable('object');
      out.properties = childProps;
      out.required = node.children.map((child) => child.name);
      out.additionalProperties = false;
      break;
    }
    default: {
      out.type = withNullable('string');
      descParts.push('JSON-encoded value (untyped in source)');
      break;
    }
  }

  if (descParts.length > 0) {
    out.description = descParts.join(' — ');
  }
  return out;
}

const OPENAI_STRICT_SCHEMA_MAPPER: ParameterDialectMapper = {
  mapParam: mapParamToOpenAiStrictSchema,
  mapNode: mapNodeToOpenAiStrictSchema,
  createObjectRoot: (properties) => ({
    type: 'object',
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
  }),
};

/**
 * Compiles a NormalizedContractIR into Gemini OpenAPI-subset and OpenAI strict function-calling schemas.
 */
export function generateFunctionCallingSchemas(ir: NormalizedContractIR): string {
  const inputs = resolveToolInputs(ir);
  const geminiParameters = buildDialectParameters(inputs, GEMINI_SCHEMA_MAPPER);
  const geminiProps = geminiParameters.properties as Record<string, unknown>;
  const geminiDeclaration: Record<string, unknown> = {
    name: inputs.toolName,
    description: inputs.description,
  };
  if (Object.keys(geminiProps).length > 0) {
    geminiDeclaration.parameters = geminiParameters;
  }

  const openaiParameters = buildDialectParameters(
    inputs,
    OPENAI_STRICT_SCHEMA_MAPPER
  );

  return JSON.stringify(
    {
      gemini: {
        functionDeclarations: [geminiDeclaration],
      },
      openai: {
        type: 'function',
        function: {
          name: inputs.toolName,
          description: inputs.description,
          strict: true,
          parameters: openaiParameters,
        },
      },
    },
    null,
    2
  );
}
