import type { ContractParam, NormalizedContractIR, SchemaNode } from '../types.ts';
import {
  buildDialectParameters,
  buildStrictJsonSchemaParameters,
  type ParameterDialectMapper,
  resolveToolInputs,
} from './mcpGen.ts';

const GEMINI_PARAM_TYPES: Record<ContractParam['type'], string> = {
  string: 'STRING',
  integer: 'INTEGER',
  number: 'NUMBER',
  boolean: 'BOOLEAN',
};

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

/**
 * Compiles a NormalizedContractIR into Gemini OpenAPI-subset and OpenAI strict function-calling schemas.
 */
export function generateFunctionCallingSchemas(ir: NormalizedContractIR): string {
  const inputs = resolveToolInputs(ir);
  const geminiParameters = buildDialectParameters(inputs, GEMINI_SCHEMA_MAPPER);
  const openaiParameters = buildStrictJsonSchemaParameters(inputs);

  return JSON.stringify(
    {
      gemini: {
        functionDeclarations: [
          {
            name: inputs.toolName,
            description: inputs.description,
            parameters: geminiParameters,
          },
        ],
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
