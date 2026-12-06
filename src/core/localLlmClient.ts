import {
  EXTRACTION_SYSTEM_PROMPT,
  FlatGeminiPayloadValidator,
} from './geminiClient.ts';
import { buildNormalizedIR } from './irBuilder.ts';
import { sanitizeMessyJson } from './localParser.ts';
import { scrubSecretsPreFlight } from './secretRedactor.ts';
import type {
  FlatGeminiContractOutput,
  InputMode,
  LocalLlmConfig,
  LocalLlmPreset,
  NormalizedContractIR,
  RedactionEvent,
} from './types.ts';

export const LOCAL_LLM_PRESETS: Record<
  LocalLlmPreset,
  { label: string; defaultBaseUrl: string; defaultModel: string }
> = {
  ollama: {
    label: 'Ollama',
    defaultBaseUrl: 'http://localhost:11434/v1',
    defaultModel: 'qwen2.5:3b',
  },
  llamacpp: {
    label: 'llama.cpp',
    defaultBaseUrl: 'http://localhost:8080/v1',
    defaultModel: 'gemma3:4b',
  },
  jan: {
    label: 'Jan.ai',
    defaultBaseUrl: 'http://localhost:1337/v1',
    defaultModel: 'llama3.2:3b',
  },
  custom: {
    label: 'Custom OpenAI-Compatible',
    defaultBaseUrl: 'http://localhost:11434/v1',
    defaultModel: 'local-model',
  },
};

const LOCAL_JSON_SCHEMA_REMINDER = `Return ONLY a single valid JSON object (no surrounding markdown prose) matching this flat schema:
{
  "endpointTitle": string,
  "method": "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
  "baseUrl": string,
  "path": string,
  "summary": string,
  "authType": "bearer" | "api-key" | "basic" | "none",
  "overallConfidence": number (0-100),
  "faithfulnessNotes": string[],
  "params": [{ "name": string, "location": "path" | "query" | "header", "type": "string" | "integer" | "number" | "boolean", "required": boolean, "example": string, "description": string, "redacted"?: boolean }],
  "fields": [{ "path": string, "target": "request" | "response", "type": "string" | "number" | "integer" | "boolean" | "object" | "array" | "enum" | "unknown", "required": boolean, "nullable": boolean, "format": "none" | "email" | "uuid" | "date-time" | "uri" | "currency", "enumValues": string[], "minValue": number | null, "maxValue": number | null, "example": string, "description": string, "confidence": "high" | "medium" | "low", "ambiguityNote": string }],
  "errorResponses": [{ "status": number, "code": string, "message": string }]
}`;

export function normalizeOpenAiBaseUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim();
  if (!trimmed) return '';
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  let clean = withScheme.replace(/\/+$/, '');
  clean = clean
    .replace(/\/(?:chat\/completions|models)$/i, '')
    .replace(/\/+$/, '');
  try {
    const parsed = new URL(clean);
    if (parsed.pathname === '/' || parsed.pathname === '') {
      return `${clean}/v1`;
    }
  } catch {
    // Keep cleaned URL string as-is when URL parsing rejects non-standard input
  }
  return clean;
}

function tryParseJsonObject(candidate: string): Record<string, unknown> | null {
  const trimmed = candidate.trim();
  if (!trimmed) return null;
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    try {
      const sanitized = sanitizeMessyJson(trimmed);
      const parsed = JSON.parse(sanitized) as unknown;
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return null;
    }
  }
  return null;
}

export function extractJsonObjectFromText(rawText: string): unknown {
  const cleaned = rawText.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  if (!cleaned) {
    throw new Error('Local LLM response did not contain a valid JSON object.');
  }

  const direct = tryParseJsonObject(cleaned);
  if (direct) return direct;

  const fenceRe = /```(?:json)?\s*([\s\S]*?)```/gi;
  let fenceMatch: RegExpExecArray | null;
  while ((fenceMatch = fenceRe.exec(cleaned)) !== null) {
    const fromFence = tryParseJsonObject(fenceMatch[1]);
    if (fromFence) return fromFence;
  }

  for (let start = 0; start < cleaned.length; start++) {
    if (cleaned[start] !== '{') continue;
    let depth = 0;
    let inString = false;
    let escaped = false;

    for (let end = start; end < cleaned.length; end++) {
      const ch = cleaned[end];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }

      if (ch === '"') {
        inString = true;
      } else if (ch === '{') {
        depth += 1;
      } else if (ch === '}') {
        depth -= 1;
        if (depth === 0) {
          const parsed = tryParseJsonObject(cleaned.slice(start, end + 1));
          if (parsed) return parsed;
          break;
        }
      }
    }
  }

  throw new Error('Local LLM response did not contain a valid JSON object.');
}

function buildAuthHeaders(apiKey: string): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  const trimmedKey = apiKey.trim();
  if (trimmedKey) {
    headers.Authorization = `Bearer ${trimmedKey}`;
  }
  return headers;
}

async function readErrorMessage(response: Response): Promise<string> {
  const errText = await response.text();
  let message = `Local LLM API error (${response.status})`;
  try {
    const parsed = JSON.parse(errText) as {
      error?: { message?: string } | string;
    };
    if (typeof parsed.error === 'string' && parsed.error) {
      message = `Local LLM API (${response.status}): ${parsed.error}`;
    } else if (
      parsed.error &&
      typeof parsed.error === 'object' &&
      parsed.error.message
    ) {
      message = `Local LLM API (${response.status}): ${parsed.error.message}`;
    }
  } catch {
    if (errText) message += `: ${errText.slice(0, 220)}`;
  }
  return message;
}

export async function testLocalLlmConnection(
  config: LocalLlmConfig,
  fetchFn?: typeof fetch
): Promise<{ ok: boolean; models: string[]; error?: string }> {
  const baseUrl = normalizeOpenAiBaseUrl(config.baseUrl);
  if (!baseUrl) {
    return {
      ok: false,
      models: [],
      error: 'Please provide a valid OpenAI-compatible base URL.',
    };
  }

  const fetcher = fetchFn ?? fetch;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 5000);

  try {
    const headers: Record<string, string> = {};
    const trimmedKey = config.apiKey.trim();
    if (trimmedKey) {
      headers.Authorization = `Bearer ${trimmedKey}`;
    }

    const response = await fetcher(`${baseUrl}/models`, {
      method: 'GET',
      headers,
      signal: controller.signal,
    });

    if (!response.ok) {
      return {
        ok: false,
        models: [],
        error: await readErrorMessage(response),
      };
    }

    const payload = (await response.json()) as {
      data?: Array<{ id?: string; name?: string }>;
      models?: Array<{ id?: string; name?: string }>;
    };
    const items = payload.data ?? payload.models ?? [];
    const models = Array.from(
      new Set(
        items
          .map((item) => (item.id || item.name || '').trim())
          .filter(Boolean)
      )
    );

    return { ok: true, models };
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      return {
        ok: false,
        models: [],
        error: `Timed out reaching ${baseUrl}/models after 5s. Ensure the local server is running and CORS is enabled (e.g. OLLAMA_ORIGINS=*).`,
      };
    }
    const reason = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      models: [],
      error: `Could not reach ${baseUrl}/models (${reason}). Check that your local server is running and CORS is enabled (e.g. OLLAMA_ORIGINS=*).`,
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function extractContractWithLocalLlm(req: {
  config: LocalLlmConfig;
  mode: InputMode;
  textInput?: string;
  imageDataUrl?: string;
  fetchFn?: typeof fetch;
}): Promise<NormalizedContractIR> {
  const baseUrl = normalizeOpenAiBaseUrl(req.config.baseUrl);
  if (!baseUrl) {
    throw new Error('Local LLM base URL is required.');
  }

  const modelName = req.config.modelName.trim();
  if (!modelName) {
    throw new Error('Local LLM model name is required.');
  }

  const fetcher = req.fetchFn ?? fetch;
  let redactions: RedactionEvent[] = [];
  let scrubbedInput = '';
  let userContent: string | Array<Record<string, unknown>>;

  if (req.mode === 'screenshot') {
    if (!req.imageDataUrl) {
      throw new Error('Please provide an API documentation screenshot first.');
    }
    if (req.textInput?.trim()) {
      const scrubbed = scrubSecretsPreFlight(
        req.textInput.trim(),
        'outbound-llm'
      );
      redactions = scrubbed.redactions;
      scrubbedInput = scrubbed.scrubbedText;
    }
    userContent = [
      {
        type: 'text',
        text: 'Analyze this API documentation screenshot and extract the complete normalized API contract JSON.',
      },
      {
        type: 'image_url',
        image_url: { url: req.imageDataUrl },
      },
    ];
  } else {
    const content = (req.textInput || '').trim();
    if (!content) {
      throw new Error(`Please enter a ${req.mode.toUpperCase()} payload first.`);
    }
    const redactionResult = scrubSecretsPreFlight(content, 'outbound-llm');
    redactions = redactionResult.redactions;
    scrubbedInput = redactionResult.scrubbedText;
    userContent = `Input Mode: ${req.mode.toUpperCase()}\n\nMessy Input:\n\`\`\`\n${scrubbedInput}\n\`\`\``;
  }

  const systemPrompt = `${EXTRACTION_SYSTEM_PROMPT}\n\n${LOCAL_JSON_SCHEMA_REMINDER}`;
  const messages = [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: userContent },
  ];
  const headers = buildAuthHeaders(req.config.apiKey);
  const endpoint = `${baseUrl}/chat/completions`;

  let response: Response;
  try {
    response = await fetcher(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: modelName,
        temperature: 0.1,
        response_format: { type: 'json_object' },
        messages,
      }),
    });

    if (response.status === 400 || response.status === 422) {
      response = await fetcher(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: modelName,
          temperature: 0.1,
          messages,
        }),
      });
    }
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    throw new Error(
      `Failed to contact local OpenAI endpoint at ${endpoint} (${reason}). Verify the server is running and CORS allows browser requests (e.g. OLLAMA_ORIGINS=*).`
    );
  }

  if (!response.ok) {
    throw new Error(await readErrorMessage(response));
  }

  const data = (await response.json()) as {
    choices?: Array<{
      message?: {
        content?: string | Array<{ text?: string }>;
      };
    }>;
  };

  const rawContent = data.choices?.[0]?.message?.content;
  const rawText = Array.isArray(rawContent)
    ? rawContent.map((part) => part.text ?? '').join('')
    : (rawContent ?? '');

  if (!rawText.trim()) {
    throw new Error('Local LLM returned an empty response payload.');
  }

  const extractedJson = extractJsonObjectFromText(rawText);
  const validated = FlatGeminiPayloadValidator.parse(
    extractedJson
  ) as FlatGeminiContractOutput;

  const ir = buildNormalizedIR(validated, {
    sourceMode: req.mode,
    extractionEngine: 'local-llm',
    modelUsed: modelName,
  });
  ir.redactions = redactions;
  ir.rawSourceInput = scrubbedInput;
  return ir;
}
