import { z } from 'zod';
import { buildNormalizedIR } from './irBuilder.ts';
import { scrubSecretsPreFlight } from './secretRedactor.ts';
import type {
  FlatGeminiContractOutput,
  GeminiModelId,
  InputMode,
  NormalizedContractIR,
  RedactionEvent,
} from './types.ts';

/**
 * Flat Gemini response_schema (depth <= 3, zero recursion, no unsupported JSON Schema keys).
 * Enforces structured JSON output so the UI never breaks on malformed text.
 */
export const FLAT_CONTRACT_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  required: [
    'endpointTitle',
    'method',
    'baseUrl',
    'path',
    'summary',
    'authType',
    'overallConfidence',
    'faithfulnessNotes',
    'params',
    'fields',
    'errorResponses',
  ],
  properties: {
    endpointTitle: { type: 'STRING' },
    method: {
      type: 'STRING',
      enum: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    },
    baseUrl: { type: 'STRING' },
    path: { type: 'STRING' },
    summary: { type: 'STRING' },
    authType: {
      type: 'STRING',
      enum: ['bearer', 'api-key', 'basic', 'none'],
    },
    overallConfidence: { type: 'INTEGER' },
    faithfulnessNotes: {
      type: 'ARRAY',
      items: { type: 'STRING' },
    },
    params: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        required: ['name', 'location', 'type', 'required', 'example', 'description'],
        properties: {
          name: { type: 'STRING' },
          location: { type: 'STRING', enum: ['path', 'query', 'header'] },
          type: { type: 'STRING', enum: ['string', 'integer', 'number', 'boolean'] },
          required: { type: 'BOOLEAN' },
          example: { type: 'STRING' },
          description: { type: 'STRING' },
          redacted: { type: 'BOOLEAN' },
        },
      },
    },
    fields: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        required: [
          'path',
          'target',
          'type',
          'required',
          'nullable',
          'format',
          'enumValues',
          'example',
          'description',
          'confidence',
          'ambiguityNote',
        ],
        properties: {
          path: { type: 'STRING' },
          target: { type: 'STRING', enum: ['request', 'response'] },
          type: {
            type: 'STRING',
            enum: [
              'string',
              'number',
              'integer',
              'boolean',
              'object',
              'array',
              'enum',
              'unknown',
            ],
          },
          required: { type: 'BOOLEAN' },
          nullable: { type: 'BOOLEAN' },
          format: {
            type: 'STRING',
            enum: ['none', 'email', 'uuid', 'date-time', 'uri', 'currency'],
          },
          enumValues: {
            type: 'ARRAY',
            items: { type: 'STRING' },
          },
          minValue: { type: 'NUMBER', nullable: true },
          maxValue: { type: 'NUMBER', nullable: true },
          example: { type: 'STRING' },
          description: { type: 'STRING' },
          confidence: { type: 'STRING', enum: ['high', 'medium', 'low'] },
          ambiguityNote: { type: 'STRING' },
        },
      },
    },
    errorResponses: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        required: ['status', 'code', 'message'],
        properties: {
          status: { type: 'INTEGER' },
          code: { type: 'STRING' },
          message: { type: 'STRING' },
        },
      },
    },
  },
} as const;

export const FlatGeminiPayloadValidator = z.object({
  endpointTitle: z.string().default('ExtractedEndpoint'),
  method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']).default('GET'),
  baseUrl: z.string().default('https://api.example.com'),
  path: z.string().default('/v1/resource'),
  summary: z.string().default('Extracted via Gemini structured pipeline.'),
  authType: z.enum(['bearer', 'api-key', 'basic', 'none']).default('none'),
  overallConfidence: z.number().min(0).max(100).default(82),
  faithfulnessNotes: z.array(z.string()).default([]),
  params: z
    .array(
      z.object({
        name: z.string(),
        location: z.enum(['path', 'query', 'header']),
        type: z.enum(['string', 'integer', 'number', 'boolean']),
        required: z.boolean(),
        example: z.string().default(''),
        description: z.string().default(''),
        redacted: z.boolean().optional(),
      })
    )
    .default([]),
  fields: z
    .array(
      z.object({
        path: z.string(),
        target: z.enum(['request', 'response']),
        type: z.enum([
          'string',
          'number',
          'integer',
          'boolean',
          'object',
          'array',
          'enum',
          'unknown',
        ]),
        required: z.boolean(),
        nullable: z.boolean(),
        format: z
          .enum(['none', 'email', 'uuid', 'date-time', 'uri', 'currency'])
          .default('none'),
        enumValues: z.array(z.string()).default([]),
        minValue: z.number().nullable().optional().default(null),
        maxValue: z.number().nullable().optional().default(null),
        example: z.string().default(''),
        description: z.string().default(''),
        confidence: z.enum(['high', 'medium', 'low']).default('medium'),
        ambiguityNote: z.string().default(''),
      })
    )
    .default([]),
  errorResponses: z
    .array(
      z.object({
        status: z.number().int(),
        code: z.string(),
        message: z.string(),
      })
    )
    .default([]),
});

export const EXTRACTION_SYSTEM_PROMPT = `You are StubSnap, an API Contract Normalization Engine.
Your ONLY job is to inspect messy real-world API input (cURL commands, raw/commented JSON payloads, unstructured API prose/docs, or API documentation screenshots) and emit a single normalized flat Intermediate Representation JSON matching the provided responseSchema.

Rules:
1. Represent nested fields using flat dot/array paths in fields[], e.g.:
   - "customer.email"
   - "line_items[].sku"
   - "line_items[].quantity"
   - "tags[]" (for array of primitives)
2. Separate request body fields (target: "request") from server response fields (target: "response").
   - If the input is a cURL command with only a request body, extract request fields accurately AND infer likely minimal response fields marked with confidence: "low" and an explicit ambiguityNote explaining they were inferred.
   - If the input is a raw JSON payload, place its fields under target: "response".
   - If the input is a documentation screenshot, extract endpoint, method, path/query/header params, request fields, response fields, and documented error responses.
3. Redact any hardcoded secrets/tokens in headers (set redacted: true, example: "<REDACTED_SECRET>").
4. Be ruthlessly honest about faithfulness:
   - Mark null sample fields, empty arrays, or guessed enum options with confidence: "low" or "medium" and explain why in ambiguityNote.
   - Populate faithfulnessNotes with any missing contract guarantees (e.g., pagination bounds, optionality uncertainty, missing error schema).`;

export interface GeminiExtractionRequest {
  apiKey: string;
  model: GeminiModelId;
  mode: InputMode;
  textInput?: string;
  imageDataUrl?: string;
  fetchFn?: typeof fetch;
}

export interface GeminiExtractionResult {
  ir: NormalizedContractIR;
  redactions: RedactionEvent[];
  scrubbedInput: string;
}

function parseDataUrl(dataUrl: string): { mimeType: string; data: string } {
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (!match) {
    throw new Error('Invalid image data URL. Please upload a PNG, JPEG, or WebP image.');
  }
  return { mimeType: match[1], data: match[2] };
}

async function runGeminiExtraction(
  req: GeminiExtractionRequest
): Promise<GeminiExtractionResult> {
  const apiKey = req.apiKey.trim();
  if (!apiKey) {
    throw new Error('Gemini API key is required for live AI extraction.');
  }

  const fetcher = req.fetchFn ?? fetch;
  const parts: Array<Record<string, unknown>> = [];
  let redactions: RedactionEvent[] = [];
  let scrubbedInput = '';

  if (req.mode === 'screenshot') {
    if (!req.imageDataUrl) {
      throw new Error('Please provide an API documentation screenshot first.');
    }
    const { mimeType, data } = parseDataUrl(req.imageDataUrl);
    if (req.textInput?.trim()) {
      const scrubbed = scrubSecretsPreFlight(req.textInput.trim(), 'outbound-llm');
      redactions = scrubbed.redactions;
      scrubbedInput = scrubbed.scrubbedText;
    }
    parts.push({
      text: `${EXTRACTION_SYSTEM_PROMPT}\n\nAnalyze this API documentation screenshot and extract the complete normalized API contract.`,
    });
    parts.push({
      inlineData: {
        mimeType,
        data,
      },
    });
  } else {
    const content = (req.textInput || '').trim();
    if (!content) {
      throw new Error(`Please enter a ${req.mode.toUpperCase()} payload first.`);
    }
    const redactionResult = scrubSecretsPreFlight(content, 'outbound-llm');
    redactions = redactionResult.redactions;
    scrubbedInput = redactionResult.scrubbedText;
    parts.push({
      text: `${EXTRACTION_SYSTEM_PROMPT}\n\nInput Mode: ${req.mode.toUpperCase()}\n\nMessy Input:\n\`\`\`\n${scrubbedInput}\n\`\`\``,
    });
  }

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(req.model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const response = await fetcher(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts }],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: 'application/json',
        responseSchema: FLAT_CONTRACT_RESPONSE_SCHEMA,
      },
    }),
  });

  if (!response.ok) {
    const errText = await response.text();
    let message = `Gemini API error (${response.status})`;
    try {
      const parsedErr = JSON.parse(errText) as { error?: { message?: string } };
      if (parsedErr.error?.message) {
        message = `Gemini API (${response.status}): ${parsedErr.error.message}`;
      }
    } catch {
      if (errText) message += `: ${errText.slice(0, 220)}`;
    }
    throw new Error(message);
  }

  const data = (await response.json()) as {
    candidates?: Array<{
      content?: { parts?: Array<{ text?: string }> };
    }>;
  };

  const rawJsonText = data.candidates?.[0]?.content?.parts
    ?.map((p) => p.text ?? '')
    .join('')
    .trim();

  if (!rawJsonText) {
    throw new Error('Gemini returned an empty response payload.');
  }

  const parsedJson = JSON.parse(rawJsonText) as unknown;
  const validated = FlatGeminiPayloadValidator.parse(parsedJson) as FlatGeminiContractOutput;

  const ir = buildNormalizedIR(validated, {
    sourceMode: req.mode,
    extractionEngine: 'gemini-live',
    modelUsed: req.model,
  });
  ir.redactions = redactions;
  ir.rawSourceInput = scrubbedInput;

  return {
    ir,
    redactions,
    scrubbedInput,
  };
}

export async function extractContractWithGemini(
  req: GeminiExtractionRequest
): Promise<NormalizedContractIR> {
  const result = await runGeminiExtraction(req);
  return result.ir;
}
