import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildMcpToolObject,
  compileContract,
  generateFunctionCallingSchemas,
  generateMcpToolDefinition,
} from '../src/core/generators/index.ts';
import { buildNormalizedIR } from '../src/core/irBuilder.ts';
import { parseMessyCurlLocally, parseMessyJsonLocally } from '../src/core/localParser.ts';
import {
  DEMO_PRESETS,
  SAMPLE_PROSE_DELETE_CONTRACT,
  SAMPLE_SCREENSHOT_CONTRACT,
} from '../src/core/presets.ts';
import type { FlatGeminiContractOutput, NormalizedContractIR } from '../src/core/types.ts';

function makeCurlRefundIR(): NormalizedContractIR {
  const curlPreset = DEMO_PRESETS.find((p) => p.id === 'preset-curl-refund');
  assert.ok(curlPreset?.rawText);
  const flat = parseMessyCurlLocally(curlPreset.rawText);
  return buildNormalizedIR(flat, {
    sourceMode: 'curl',
    extractionEngine: 'local-deterministic',
  });
}

function makeDeleteProseIR(): NormalizedContractIR {
  return buildNormalizedIR(SAMPLE_PROSE_DELETE_CONTRACT, {
    sourceMode: 'prose',
    extractionEngine: 'demo-preset',
  });
}

function makeScreenshotPostIR(): NormalizedContractIR {
  return buildNormalizedIR(SAMPLE_SCREENSHOT_CONTRACT, {
    sourceMode: 'screenshot',
    extractionEngine: 'demo-preset',
  });
}

function makeGetIR(): NormalizedContractIR {
  const flat: FlatGeminiContractOutput = {
    endpointTitle: 'GetCustomerInvoices',
    method: 'GET',
    baseUrl: 'https://api.example.com',
    path: '/v1/customers/{customerId}/invoices',
    summary: 'Fetches paginated invoices for a customer.',
    authType: 'bearer',
    overallConfidence: 95,
    faithfulnessNotes: [],
    params: [
      {
        name: 'customerId',
        location: 'path',
        type: 'string',
        required: true,
        example: 'cus_123',
        description: 'Customer ID',
      },
      {
        name: 'limit',
        location: 'query',
        type: 'integer',
        required: false,
        example: '25',
        description: 'Max rows to return',
      },
      {
        name: 'Authorization',
        location: 'header',
        type: 'string',
        required: true,
        example: '<REDACTED_SECRET>',
        description: 'Bearer auth token',
        redacted: true,
      },
    ],
    fields: [
      {
        path: 'invoices[].id',
        target: 'response',
        type: 'string',
        required: true,
        nullable: false,
        format: 'uuid',
        enumValues: [],
        minValue: null,
        maxValue: null,
        example: '550e8400-e29b-41d4-a716-446655440000',
        description: 'Invoice UUID',
        confidence: 'high',
        ambiguityNote: '',
      },
    ],
    errorResponses: [],
  };
  return buildNormalizedIR(flat, {
    sourceMode: 'curl',
    extractionEngine: 'local-deterministic',
  });
}

test('generateMcpToolDefinition emits { tools: [tool] } with snake_case name, params + body, omits redacted secrets, and sets HTTP annotations', () => {
  const postIr = makeCurlRefundIR();
  const postJson = JSON.parse(generateMcpToolDefinition(postIr)) as {
    tools: Array<{
      name: string;
      description: string;
      inputSchema: {
        type: string;
        properties: Record<string, Record<string, unknown>>;
        required: string[];
        additionalProperties: boolean;
      };
      annotations: {
        readOnlyHint: boolean;
        destructiveHint: boolean;
        idempotentHint: boolean;
        openWorldHint: boolean;
      };
      'x-auth'?: {
        type: string;
        outOfBand: boolean;
        redactedHeaders: string[];
      };
    }>;
  };

  assert.equal(Array.isArray(postJson.tools), true);
  assert.equal(postJson.tools.length, 1);
  const postTool = postJson.tools[0];
  assert.match(postTool.name, /^[a-z][a-z0-9_]{0,63}$/);
  assert.equal(postTool.inputSchema.type, 'object');
  assert.equal(postTool.inputSchema.additionalProperties, false);

  // Includes path, query, non-secret header, and body fields
  assert.ok(postTool.inputSchema.properties.chargeId);
  assert.ok(postTool.inputSchema.properties.dry_run);
  assert.ok(postTool.inputSchema.properties['X-Idempotency-Key']);
  assert.ok(postTool.inputSchema.properties.amount_cents);
  assert.ok(postTool.inputSchema.properties.customer);

  // Omits redacted secret header Authorization
  assert.equal(postTool.inputSchema.properties.Authorization, undefined);
  assert.equal(postTool.inputSchema.required.includes('Authorization'), false);
  assert.match(postTool.description, /Authorization/i);
  assert.match(postTool.description, /out-of-band/i);
  assert.deepEqual(postTool['x-auth'], {
    type: 'bearer',
    outOfBand: true,
    redactedHeaders: ['Authorization'],
  });

  // Annotations for POST
  assert.equal(postTool.annotations.destructiveHint, true);
  assert.equal(postTool.annotations.readOnlyHint, false);
  assert.equal(postTool.annotations.idempotentHint, false);
  assert.equal(postTool.annotations.openWorldHint, true);

  // Annotations for DELETE
  const deleteIr = makeDeleteProseIR();
  const deleteTool = buildMcpToolObject(deleteIr) as {
    name: string;
    description: string;
    inputSchema: {
      properties: Record<string, unknown>;
      required: string[];
    };
    annotations: {
      readOnlyHint: boolean;
      destructiveHint: boolean;
      idempotentHint: boolean;
    };
  };
  assert.equal(deleteTool.name, 'remove_workspace_member');
  assert.equal(deleteTool.inputSchema.properties.Authorization, undefined);
  assert.ok(deleteTool.inputSchema.properties.workspaceId);
  assert.ok(deleteTool.inputSchema.properties.memberId);
  assert.ok(deleteTool.inputSchema.properties.reassign_to);
  assert.deepEqual(deleteTool.inputSchema.required, ['workspaceId', 'memberId']);
  assert.equal(deleteTool.annotations.destructiveHint, true);
  assert.equal(deleteTool.annotations.readOnlyHint, false);
  assert.equal(deleteTool.annotations.idempotentHint, true);

  // Annotations for GET
  const getIr = makeGetIR();
  const getTool = buildMcpToolObject(getIr) as {
    name: string;
    inputSchema: {
      properties: Record<string, Record<string, unknown>>;
      required: string[];
    };
    annotations: {
      readOnlyHint: boolean;
      destructiveHint: boolean;
      idempotentHint: boolean;
    };
  };
  assert.equal(getTool.name, 'get_customer_invoices');
  assert.equal(getTool.inputSchema.properties.Authorization, undefined);
  assert.ok(getTool.inputSchema.properties.customerId);
  assert.ok(getTool.inputSchema.properties.limit);
  assert.equal(getTool.inputSchema.properties.limit.type, 'integer');
  assert.equal(getTool.annotations.readOnlyHint, true);
  assert.equal(getTool.annotations.destructiveHint, false);
  assert.equal(getTool.annotations.idempotentHint, true);
});

test('generateFunctionCallingSchemas emits Gemini uppercase schema with nullable and OpenAI strict JSON Schema with additionalProperties: false', () => {
  const ir = makeCurlRefundIR();
  const parsed = JSON.parse(generateFunctionCallingSchemas(ir)) as {
    gemini: {
      functionDeclarations: Array<{
        name: string;
        description: string;
        parameters: {
          type: string;
          properties: Record<string, Record<string, unknown>>;
          required: string[];
          additionalProperties?: unknown;
        };
      }>;
    };
    openai: {
      type: string;
      function: {
        name: string;
        description: string;
        strict: boolean;
        parameters: {
          type: string;
          properties: Record<string, Record<string, unknown>>;
          required: string[];
          additionalProperties: boolean;
        };
      };
    };
  };

  // Gemini validation
  assert.equal(parsed.gemini.functionDeclarations.length, 1);
  const gFn = parsed.gemini.functionDeclarations[0];
  assert.match(gFn.name, /^[a-z][a-z0-9_]{0,63}$/);
  assert.equal(gFn.parameters.type, 'OBJECT');
  assert.equal(gFn.parameters.additionalProperties, undefined);
  assert.equal(gFn.parameters.properties.Authorization, undefined);
  assert.equal(gFn.parameters.properties.amount_cents.type, 'INTEGER');
  assert.equal(gFn.parameters.properties.dry_run.type, 'BOOLEAN');
  assert.equal(gFn.parameters.properties.customer.type, 'OBJECT');
  assert.equal(gFn.parameters.properties.line_items.type, 'ARRAY');
  assert.equal(
    (gFn.parameters.properties.line_items.items as Record<string, unknown>).type,
    'OBJECT'
  );
  assert.equal(gFn.parameters.properties.metadata_note.type, 'STRING');
  assert.equal(gFn.parameters.properties.metadata_note.nullable, true);

  // OpenAI strict mode validation
  assert.equal(parsed.openai.type, 'function');
  assert.equal(parsed.openai.function.strict, true);
  assert.equal(parsed.openai.function.name, gFn.name);
  assert.equal(parsed.openai.function.parameters.type, 'object');
  assert.equal(parsed.openai.function.parameters.additionalProperties, false);
  assert.equal(parsed.openai.function.parameters.properties.Authorization, undefined);
  assert.deepEqual(
    parsed.openai.function.parameters.required,
    Object.keys(parsed.openai.function.parameters.properties)
  );
  assert.deepEqual(parsed.openai.function.parameters.properties.dry_run.type, [
    'boolean',
    'null',
  ]);
  assert.deepEqual(parsed.openai.function.parameters.properties['X-Idempotency-Key'].type, [
    'string',
    'null',
  ]);
  assert.equal(parsed.openai.function.parameters.properties.amount_cents.type, 'integer');
  assert.equal(parsed.openai.function.parameters.properties.amount_cents.minimum, undefined);
  assert.match(
    String(parsed.openai.function.parameters.properties.amount_cents.description),
    /min:\s*0/i
  );
  assert.equal(parsed.openai.function.parameters.properties.currency.pattern, undefined);
  assert.match(
    String(parsed.openai.function.parameters.properties.currency.description),
    /currency/i
  );
  assert.deepEqual(parsed.openai.function.parameters.properties.metadata_note.type, [
    'string',
    'null',
  ]);
  const customerSchema = parsed.openai.function.parameters.properties.customer as {
    additionalProperties: boolean;
    required: string[];
    properties: Record<string, Record<string, unknown>>;
  };
  assert.equal(customerSchema.additionalProperties, false);
  assert.deepEqual(customerSchema.required, Object.keys(customerSchema.properties));
  assert.equal(customerSchema.properties.email.format, undefined);
  assert.match(String(customerSchema.properties.email.description), /Format:\s*email/);
  const lineItemObj = parsed.openai.function.parameters.properties.line_items
    .items as {
    additionalProperties: boolean;
    required: string[];
    properties: Record<string, unknown>;
  };
  assert.equal(lineItemObj.additionalProperties, false);
  assert.deepEqual(lineItemObj.required, Object.keys(lineItemObj.properties));
});

test('compileContract dispatches mcp and function-calling targets to the new generators', () => {
  const ir = makeScreenshotPostIR();

  const mcpCompiled = compileContract(ir, 'mcp');
  assert.equal(mcpCompiled, generateMcpToolDefinition(ir));
  const mcpObj = JSON.parse(mcpCompiled) as { tools: Array<{ name: string }> };
  assert.equal(mcpObj.tools[0].name, 'create_order_fulfillment');

  const fcCompiled = compileContract(ir, 'function-calling');
  assert.equal(fcCompiled, generateFunctionCallingSchemas(ir));
  const fcObj = JSON.parse(fcCompiled) as {
    gemini: { functionDeclarations: Array<{ name: string }> };
    openai: { function: { name: string } };
  };
  assert.equal(fcObj.gemini.functionDeclarations[0].name, 'create_order_fulfillment');
  assert.equal(fcObj.openai.function.name, 'create_order_fulfillment');
});

test('handles parameter-vs-body key collisions by nesting body cleanly while keeping non-colliding merges flat', () => {
  const collisionFlat: FlatGeminiContractOutput = {
    endpointTitle: 'UpdateWidgetConfigurationWithVeryLongEndpointNameThatMustBeSafelyTruncatedBelowSixtyFourChars',
    method: 'PUT',
    baseUrl: 'https://api.example.com',
    path: '/v1/widgets/{id}',
    summary: 'Updates widget configuration.',
    authType: 'api-key',
    overallConfidence: 90,
    faithfulnessNotes: [],
    params: [
      {
        name: 'id',
        location: 'path',
        type: 'string',
        required: true,
        example: 'w_1',
        description: 'Widget path ID',
      },
      {
        name: 'X-API-Key',
        location: 'header',
        type: 'string',
        required: true,
        example: '<REDACTED_SECRET>',
        description: 'API key',
        redacted: true,
      },
    ],
    fields: [
      {
        path: 'id',
        target: 'request',
        type: 'integer',
        required: true,
        nullable: false,
        format: 'none',
        enumValues: [],
        minValue: 1,
        maxValue: 999,
        example: '42',
        description: 'Numeric body ID',
        confidence: 'high',
        ambiguityNote: '',
      },
      {
        path: 'mode',
        target: 'request',
        type: 'enum',
        required: false,
        nullable: true,
        format: 'none',
        enumValues: ['fast', 'accurate'],
        minValue: null,
        maxValue: null,
        example: 'fast',
        description: 'Execution mode',
        confidence: 'medium',
        ambiguityNote: '',
      },
    ],
    errorResponses: [],
  };

  const ir = buildNormalizedIR(collisionFlat, {
    sourceMode: 'prose',
    extractionEngine: 'local-llm',
  });

  const mcp = JSON.parse(generateMcpToolDefinition(ir)) as {
    tools: Array<{
      name: string;
      inputSchema: {
        properties: Record<string, Record<string, unknown>>;
        required: string[];
        additionalProperties: boolean;
      };
      annotations: {
        destructiveHint: boolean;
        idempotentHint: boolean;
        readOnlyHint: boolean;
      };
    }>;
  };

  const tool = mcp.tools[0];
  assert.ok(tool.name.length <= 64);
  assert.match(tool.name, /^[a-z0-9_]{1,64}$/);
  assert.equal(tool.inputSchema.properties['X-API-Key'], undefined);
  assert.equal(tool.inputSchema.properties.id.type, 'string');
  assert.ok(tool.inputSchema.properties.body);
  assert.equal(tool.inputSchema.properties.body.type, 'object');
  assert.equal(tool.inputSchema.properties.body.additionalProperties, false);
  const bodyProps = tool.inputSchema.properties.body.properties as Record<
    string,
    Record<string, unknown>
  >;
  assert.equal(bodyProps.id.type, 'integer');
  assert.equal(bodyProps.id.minimum, 1);
  assert.equal(bodyProps.id.maximum, 999);
  assert.deepEqual(bodyProps.mode.type, ['string', 'null']);
  assert.deepEqual(bodyProps.mode.enum, ['fast', 'accurate', null]);
  assert.deepEqual(tool.inputSchema.required, ['id', 'body']);

  // PUT annotations: destructive + idempotent
  assert.equal(tool.annotations.destructiveHint, true);
  assert.equal(tool.annotations.idempotentHint, true);
  assert.equal(tool.annotations.readOnlyHint, false);

  // Verify Gemini nullable enum stays string[] with nullable: true
  const fc = JSON.parse(generateFunctionCallingSchemas(ir)) as {
    gemini: {
      functionDeclarations: Array<{
        parameters: {
          properties: Record<string, Record<string, unknown>>;
        };
      }>;
    };
  };
  const gBodyProps = fc.gemini.functionDeclarations[0].parameters.properties.body
    .properties as Record<string, Record<string, unknown>>;
  assert.equal(gBodyProps.mode.type, 'STRING');
  assert.equal(gBodyProps.mode.nullable, true);
  assert.deepEqual(gBodyProps.mode.enum, ['fast', 'accurate']);
});

test('all DEMO_PRESETS compile cleanly to MCP and Function Calling without leaking secrets', () => {
  for (const preset of DEMO_PRESETS) {
    const flat =
      preset.mode === 'curl'
        ? parseMessyCurlLocally(preset.rawText ?? '')
        : preset.mode === 'json'
          ? parseMessyJsonLocally(preset.rawText ?? '')
          : preset.mode === 'prose'
            ? preset.proseContract
            : preset.screenshotContract;
    assert.ok(flat);
    const ir = buildNormalizedIR(flat, {
      sourceMode: preset.mode,
      extractionEngine:
        preset.mode === 'screenshot' || preset.mode === 'prose'
          ? 'demo-preset'
          : 'local-deterministic',
    });

    const mcpStr = compileContract(ir, 'mcp');
    const fcStr = compileContract(ir, 'function-calling');
    assert.equal(mcpStr.includes('sk_live_'), false);
    assert.equal(fcStr.includes('sk_live_'), false);
    assert.doesNotThrow(() => JSON.parse(mcpStr));
    assert.doesNotThrow(() => JSON.parse(fcStr));
  }
});

test('handles body param name collision fallback, duplicate param names, root array request body, formats, PATCH annotations, and no-arg GET', () => {
  const flat: FlatGeminiContractOutput = {
    endpointTitle: 'PatchBatchItems',
    method: 'PATCH',
    baseUrl: 'https://api.example.com',
    path: '/v1/items/{id}',
    summary: 'Partially updates batch items.',
    authType: 'none',
    overallConfidence: 85,
    faithfulnessNotes: [],
    params: [
      {
        name: 'body',
        location: 'query',
        type: 'string',
        required: false,
        example: 'full',
        description: 'Query flag named body',
      },
      {
        name: 'id',
        location: 'path',
        type: 'string',
        required: true,
        example: 'item_1',
        description: 'Path ID',
      },
      {
        name: 'id',
        location: 'header',
        type: 'string',
        required: false,
        example: 'hdr_1',
        description: 'Secondary header ID',
      },
    ],
    fields: [
      {
        path: '[].sku',
        target: 'request',
        type: 'string',
        required: true,
        nullable: false,
        format: 'none',
        enumValues: [],
        minValue: null,
        maxValue: null,
        example: 'SKU-1',
        description: 'Item SKU',
        confidence: 'high',
        ambiguityNote: '',
      },
      {
        path: '[].contact_email',
        target: 'request',
        type: 'string',
        required: false,
        nullable: false,
        format: 'email',
        enumValues: [],
        minValue: null,
        maxValue: null,
        example: 'ops@example.com',
        description: 'Contact email',
        confidence: 'high',
        ambiguityNote: '',
      },
      {
        path: '[].updated_at',
        target: 'request',
        type: 'string',
        required: false,
        nullable: false,
        format: 'date-time',
        enumValues: [],
        minValue: null,
        maxValue: null,
        example: '2026-12-06T00:00:00Z',
        description: 'Timestamp',
        confidence: 'high',
        ambiguityNote: '',
      },
    ],
    errorResponses: [],
  };

  const ir = buildNormalizedIR(flat, {
    sourceMode: 'prose',
    extractionEngine: 'local-llm',
  });

  const mcpTool = buildMcpToolObject(ir) as {
    name: string;
    inputSchema: {
      properties: Record<string, Record<string, unknown>>;
      required: string[];
      additionalProperties: boolean;
    };
    annotations: {
      readOnlyHint: boolean;
      destructiveHint: boolean;
      idempotentHint: boolean;
      openWorldHint: boolean;
    };
    'x-auth'?: unknown;
  };

  assert.equal(mcpTool.name, 'patch_batch_items');
  assert.equal(mcpTool['x-auth'], undefined);
  assert.equal(mcpTool.annotations.destructiveHint, true);
  assert.equal(mcpTool.annotations.readOnlyHint, false);
  assert.equal(mcpTool.annotations.idempotentHint, false);

  // 'body' param is preserved, duplicate 'id' disambiguated, root array nested under 'request_body'
  assert.ok(mcpTool.inputSchema.properties.body);
  assert.equal(mcpTool.inputSchema.properties.body.type, 'string');
  assert.ok(mcpTool.inputSchema.properties.id);
  assert.ok(mcpTool.inputSchema.properties.header_id);
  assert.ok(mcpTool.inputSchema.properties.request_body);
  assert.equal(mcpTool.inputSchema.properties.request_body.type, 'array');
  assert.deepEqual(mcpTool.inputSchema.required, ['id', 'request_body']);

  const itemObj = mcpTool.inputSchema.properties.request_body.items as {
    type: string;
    additionalProperties: boolean;
    properties: Record<string, Record<string, unknown>>;
  };
  assert.equal(itemObj.type, 'object');
  assert.equal(itemObj.additionalProperties, false);
  assert.equal(itemObj.properties.contact_email.format, 'email');
  assert.equal(itemObj.properties.updated_at.format, 'date-time');

  // Gemini keeps date-time format while describing non-Gemini formats without emitting invalid format
  const fc = JSON.parse(generateFunctionCallingSchemas(ir)) as {
    gemini: {
      functionDeclarations: Array<{
        parameters: {
          properties: Record<string, Record<string, unknown>>;
        };
      }>;
    };
  };
  const gItemProps = (
    fc.gemini.functionDeclarations[0].parameters.properties.request_body.items as {
      properties: Record<string, Record<string, unknown>>;
    }
  ).properties;
  assert.equal(gItemProps.updated_at.format, 'date-time');
  assert.equal(gItemProps.contact_email.format, undefined);
  assert.match(String(gItemProps.contact_email.description), /email/i);

  // Empty params + null requestSchema (e.g. raw JSON response-only contract)
  const jsonIr = buildNormalizedIR(parseMessyJsonLocally('{"ok": true}'), {
    sourceMode: 'json',
    extractionEngine: 'local-deterministic',
  });
  const emptyMcp = JSON.parse(generateMcpToolDefinition(jsonIr)) as {
    tools: Array<{
      inputSchema: {
        type: string;
        properties: Record<string, unknown>;
        required: string[];
        additionalProperties: boolean;
      };
    }>;
  };
  assert.equal(emptyMcp.tools[0].inputSchema.type, 'object');
  assert.deepEqual(emptyMcp.tools[0].inputSchema.properties, {});
  assert.deepEqual(emptyMcp.tools[0].inputSchema.required, []);
  assert.equal(emptyMcp.tools[0].inputSchema.additionalProperties, false);
});

test('OpenAI strict mode enforces all properties in required, makes optional fields nullable, and strips strict-incompatible keywords', () => {
  const flat: FlatGeminiContractOutput = {
    endpointTitle: 'CreateStrictOrder',
    method: 'POST',
    baseUrl: 'https://api.example.com',
    path: '/v1/orders',
    summary: 'Creates an order with constrained fields.',
    authType: 'none',
    overallConfidence: 92,
    faithfulnessNotes: [],
    params: [
      {
        name: 'dry_run',
        location: 'query',
        type: 'boolean',
        required: false,
        example: 'true',
        description: 'Simulate without persisting',
      },
    ],
    fields: [
      {
        path: 'customer_email',
        target: 'request',
        type: 'string',
        required: true,
        nullable: false,
        format: 'email',
        enumValues: [],
        minValue: null,
        maxValue: null,
        example: 'a@example.com',
        description: 'Customer email',
        confidence: 'high',
        ambiguityNote: '',
      },
      {
        path: 'priority',
        target: 'request',
        type: 'enum',
        required: false,
        nullable: false,
        format: 'none',
        enumValues: ['low', 'high'],
        minValue: null,
        maxValue: null,
        example: 'low',
        description: 'Priority tier',
        confidence: 'high',
        ambiguityNote: '',
      },
      {
        path: 'quantity',
        target: 'request',
        type: 'integer',
        required: true,
        nullable: false,
        format: 'none',
        enumValues: [],
        minValue: 1,
        maxValue: 50,
        example: '2',
        description: 'Order count',
        confidence: 'high',
        ambiguityNote: '',
      },
      {
        path: 'tags',
        target: 'request',
        type: 'array',
        required: false,
        nullable: false,
        format: 'none',
        enumValues: [],
        minValue: 1,
        maxValue: 10,
        example: '["vip"]',
        description: 'Optional tags',
        confidence: 'high',
        ambiguityNote: '',
      },
      {
        path: 'tags[]',
        target: 'request',
        type: 'string',
        required: false,
        nullable: false,
        format: 'none',
        enumValues: [],
        minValue: null,
        maxValue: null,
        example: 'vip',
        description: 'Optional tags',
        confidence: 'high',
        ambiguityNote: '',
      },
    ],
    errorResponses: [],
  };

  const ir = buildNormalizedIR(flat, {
    sourceMode: 'prose',
    extractionEngine: 'local-llm',
  });

  // MCP keeps full JSON Schema keywords & omits optional keys from required
  const mcp = JSON.parse(generateMcpToolDefinition(ir)) as {
    tools: Array<{
      inputSchema: {
        properties: Record<string, Record<string, unknown>>;
        required: string[];
      };
    }>;
  };
  assert.deepEqual(mcp.tools[0].inputSchema.required, ['customer_email', 'quantity']);
  assert.equal(mcp.tools[0].inputSchema.properties.customer_email.format, 'email');
  assert.equal(mcp.tools[0].inputSchema.properties.quantity.minimum, 1);
  assert.equal(mcp.tools[0].inputSchema.properties.quantity.maximum, 50);
  assert.equal(mcp.tools[0].inputSchema.properties.tags.minItems, 1);
  assert.equal(mcp.tools[0].inputSchema.properties.tags.maxItems, 10);

  // OpenAI strict mode lists all keys in required, forces optional to nullable, and omits unsupported keywords
  const fcStr = generateFunctionCallingSchemas(ir);
  const fc = JSON.parse(fcStr) as {
    openai: {
      function: {
        strict: boolean;
        parameters: {
          properties: Record<string, Record<string, unknown>>;
          required: string[];
          additionalProperties: boolean;
        };
      };
    };
  };
  const oaiParams = fc.openai.function.parameters;
  assert.equal(fc.openai.function.strict, true);
  assert.equal(oaiParams.additionalProperties, false);
  assert.deepEqual(oaiParams.required, [
    'dry_run',
    'customer_email',
    'priority',
    'quantity',
    'tags',
  ]);
  assert.deepEqual(oaiParams.properties.dry_run.type, ['boolean', 'null']);
  assert.deepEqual(oaiParams.properties.priority.type, ['string', 'null']);
  assert.deepEqual(oaiParams.properties.priority.enum, ['low', 'high', null]);
  assert.deepEqual(oaiParams.properties.tags.type, ['array', 'null']);

  for (const forbidden of ['format', 'pattern', 'minimum', 'maximum', 'minItems', 'maxItems']) {
    for (const prop of Object.values(oaiParams.properties)) {
      assert.equal(prop[forbidden], undefined, `OpenAI strict schema must omit ${forbidden}`);
    }
  }
  assert.match(String(oaiParams.properties.customer_email.description), /Format:\s*email/);
  assert.match(String(oaiParams.properties.quantity.description), /min:\s*1,\s*max:\s*50/);
  assert.match(String(oaiParams.properties.tags.description), /minItems:\s*1,\s*maxItems:\s*10/);
});

test('isSecretParam still filters Proxy-Authorization, X-Secret-Key, and <REDACTED> values even when redacted is explicitly false', () => {
  const flat: FlatGeminiContractOutput = {
    endpointTitle: 'CheckSecretFiltering',
    method: 'POST',
    baseUrl: 'https://api.example.com',
    path: '/v1/secure',
    summary: 'Tests secret param filtering.',
    authType: 'api-key',
    overallConfidence: 90,
    faithfulnessNotes: [],
    params: [
      {
        name: 'Proxy-Authorization',
        location: 'header',
        type: 'string',
        required: true,
        example: 'Basic dXNlcjpwYXNz',
        description: 'Proxy credential',
        redacted: false,
      },
      {
        name: 'X-Secret-Key',
        location: 'header',
        type: 'string',
        required: true,
        example: 'raw_secret_val',
        description: 'Secret key header',
        redacted: false,
      },
      {
        name: 'X-Custom-Auth',
        location: 'header',
        type: 'string',
        required: false,
        example: '<REDACTED_ENTROPY_SECRET_1>',
        description: 'Custom header with redacted placeholder',
        redacted: false,
      },
      {
        name: 'X-Trace-Id',
        location: 'header',
        type: 'string',
        required: false,
        example: 'trace-123',
        description: 'Benign tracing header',
        redacted: false,
      },
    ],
    fields: [],
    errorResponses: [],
  };

  const ir = buildNormalizedIR(flat, {
    sourceMode: 'curl',
    extractionEngine: 'local-deterministic',
  });

  const mcp = buildMcpToolObject(ir) as {
    description: string;
    inputSchema: {
      properties: Record<string, unknown>;
      required: string[];
    };
    'x-auth': {
      redactedHeaders: string[];
    };
  };

  assert.equal(mcp.inputSchema.properties['Proxy-Authorization'], undefined);
  assert.equal(mcp.inputSchema.properties['X-Secret-Key'], undefined);
  assert.equal(mcp.inputSchema.properties['X-Custom-Auth'], undefined);
  assert.ok(mcp.inputSchema.properties['X-Trace-Id']);
  assert.deepEqual(mcp.inputSchema.required, []);
  assert.deepEqual(mcp['x-auth'].redactedHeaders, [
    'Proxy-Authorization',
    'X-Secret-Key',
    'X-Custom-Auth',
  ]);
  assert.match(mcp.description, /Proxy-Authorization/);
  assert.match(mcp.description, /X-Secret-Key/);
  assert.match(mcp.description, /X-Custom-Auth/);

  const fc = JSON.parse(generateFunctionCallingSchemas(ir)) as {
    gemini: {
      functionDeclarations: Array<{
        parameters: { properties: Record<string, unknown> };
      }>;
    };
    openai: {
      function: {
        parameters: { properties: Record<string, unknown> };
      };
    };
  };
  assert.equal(
    fc.gemini.functionDeclarations[0].parameters.properties['Proxy-Authorization'],
    undefined
  );
  assert.equal(
    fc.openai.function.parameters.properties['X-Secret-Key'],
    undefined
  );
  assert.equal(
    fc.openai.function.parameters.properties['X-Custom-Auth'],
    undefined
  );
  assert.ok(fc.openai.function.parameters.properties['X-Trace-Id']);
});

test('omits Gemini parameters on no-arg GET and maps empty-object / unknown nodes cleanly across MCP, Gemini, and OpenAI', () => {
  // 1. No-arg GET IR
  const noArgGetIr = buildNormalizedIR(parseMessyJsonLocally('{"ping": true}'), {
    sourceMode: 'json',
    extractionEngine: 'local-deterministic',
  });
  const noArgFc = JSON.parse(generateFunctionCallingSchemas(noArgGetIr)) as {
    gemini: {
      functionDeclarations: Array<Record<string, unknown>>;
    };
    openai: {
      function: {
        parameters: {
          type: string;
          properties: Record<string, unknown>;
          required: string[];
          additionalProperties: boolean;
        };
      };
    };
  };
  assert.equal('parameters' in noArgFc.gemini.functionDeclarations[0], false);
  assert.equal(noArgFc.gemini.functionDeclarations[0].parameters, undefined);
  assert.deepEqual(noArgFc.openai.function.parameters, {
    type: 'object',
    properties: {},
    required: [],
    additionalProperties: false,
  });

  // 2. Empty object (children.length === 0) and unknown request nodes
  const openSchemaFlat: FlatGeminiContractOutput = {
    endpointTitle: 'IngestDynamicEvent',
    method: 'POST',
    baseUrl: 'https://api.example.com',
    path: '/v1/events',
    summary: 'Ingests arbitrary JSON metadata and untyped values.',
    authType: 'none',
    overallConfidence: 75,
    faithfulnessNotes: [],
    params: [],
    fields: [
      {
        path: 'metadata',
        target: 'request',
        type: 'object',
        required: true,
        nullable: false,
        format: 'none',
        enumValues: [],
        minValue: null,
        maxValue: null,
        example: '{}',
        description: 'Arbitrary event metadata',
        confidence: 'low',
        ambiguityNote: '',
      },
      {
        path: 'raw_value',
        target: 'request',
        type: 'unknown',
        required: false,
        nullable: true,
        format: 'none',
        enumValues: [],
        minValue: null,
        maxValue: null,
        example: '',
        description: 'Untyped payload value',
        confidence: 'low',
        ambiguityNote: '',
      },
    ],
    errorResponses: [],
  };

  const openIr = buildNormalizedIR(openSchemaFlat, {
    sourceMode: 'json',
    extractionEngine: 'local-deterministic',
  });

  // MCP: empty object uses open additionalProperties: true (no properties/required), unknown allows JSON union
  const mcp = JSON.parse(generateMcpToolDefinition(openIr)) as {
    tools: Array<{
      inputSchema: {
        properties: Record<string, Record<string, unknown>>;
        required: string[];
      };
    }>;
  };
  const mcpMetadata = mcp.tools[0].inputSchema.properties.metadata;
  assert.equal(mcpMetadata.type, 'object');
  assert.equal(mcpMetadata.additionalProperties, true);
  assert.equal('properties' in mcpMetadata, false);
  assert.equal('required' in mcpMetadata, false);
  const mcpRaw = mcp.tools[0].inputSchema.properties.raw_value;
  assert.deepEqual(mcpRaw.type, [
    'string',
    'number',
    'boolean',
    'object',
    'array',
    'null',
  ]);
  assert.equal(mcpRaw.additionalProperties, undefined);

  // Gemini & OpenAI: both empty object and unknown map to STRING/string with clear descriptions
  const openFc = JSON.parse(generateFunctionCallingSchemas(openIr)) as {
    gemini: {
      functionDeclarations: Array<{
        parameters: {
          properties: Record<string, Record<string, unknown>>;
        };
      }>;
    };
    openai: {
      function: {
        parameters: {
          properties: Record<string, Record<string, unknown>>;
          required: string[];
        };
      };
    };
  };

  const gProps = openFc.gemini.functionDeclarations[0].parameters.properties;
  assert.equal(gProps.metadata.type, 'STRING');
  assert.match(String(gProps.metadata.description), /\(JSON object\)$/);
  assert.equal(gProps.raw_value.type, 'STRING');
  assert.equal(gProps.raw_value.nullable, true);

  const oProps = openFc.openai.function.parameters.properties;
  assert.deepEqual(openFc.openai.function.parameters.required, [
    'metadata',
    'raw_value',
  ]);
  assert.equal(oProps.metadata.type, 'string');
  assert.match(String(oProps.metadata.description), /\(JSON object\)$/);
  assert.deepEqual(oProps.raw_value.type, ['string', 'null']);
  assert.match(String(oProps.raw_value.description), /JSON-encoded value/i);
});
