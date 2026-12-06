import { extractContractWithGemini } from './geminiClient.ts';
import { buildNormalizedIR } from './irBuilder.ts';
import { extractContractWithLocalLlm } from './localLlmClient.ts';
import { parseMessyCurlLocally, parseMessyJsonLocally } from './localParser.ts';
import { scrubSecretsPreFlight } from './secretRedactor.ts';
import type {
  FlatGeminiContractOutput,
  GeminiModelId,
  InputMode,
  LlmProviderMode,
  LocalLlmConfig,
  NormalizedContractIR,
  RedactionEvent,
} from './types.ts';

export interface HybridExtractionRequest {
  mode: InputMode;
  textInput?: string;
  imageDataUrl?: string;
  isPreset?: boolean;
  presetContract?: FlatGeminiContractOutput;
  forceAi?: boolean;
  providerMode: LlmProviderMode;
  geminiApiKey: string;
  geminiModel: GeminiModelId;
  localLlmConfig: LocalLlmConfig;
  fetchFn?: typeof fetch;
}

export interface HybridExtractionOutcome {
  ir: NormalizedContractIR;
  routeUsed:
    | 'zero-cloud-fast-path'
    | 'demo-preset'
    | 'gemini-live'
    | 'local-llm';
  escalatedFromLocal: boolean;
  escalationReason?: string;
  redactions: RedactionEvent[];
  scrubbedInput: string;
}

const UNCLEAN_CURL_BODY_NOTE =
  'Request body could not be parsed cleanly as JSON';

function hasConfiguredLlm(req: HybridExtractionRequest): boolean {
  if (req.providerMode === 'local-openai') {
    return Boolean(
      req.localLlmConfig.baseUrl.trim() && req.localLlmConfig.modelName.trim()
    );
  }
  return Boolean(req.geminiApiKey.trim());
}

function hasResolvedUrlOrPath(
  rawInput: string,
  flat: FlatGeminiContractOutput
): boolean {
  if (flat.path !== '/v1/resource' || flat.baseUrl !== 'https://api.example.com') {
    return true;
  }
  return /https?:\/\/|\/v1\/resource\b/i.test(rawInput);
}

function isCurlParseClean(
  rawInput: string,
  flat: FlatGeminiContractOutput
): { clean: boolean; reason?: string } {
  if (
    flat.faithfulnessNotes.some((note) => note.includes(UNCLEAN_CURL_BODY_NOTE))
  ) {
    return {
      clean: false,
      reason: 'cURL request body could not be parsed cleanly as JSON.',
    };
  }
  if (!hasResolvedUrlOrPath(rawInput, flat)) {
    return {
      clean: false,
      reason: 'cURL command did not contain a recognizable endpoint URL or path.',
    };
  }
  return { clean: true };
}

async function invokeActiveLlm(
  req: HybridExtractionRequest,
  escalatedFromLocal: boolean,
  escalationReason?: string
): Promise<HybridExtractionOutcome> {
  if (req.providerMode === 'local-openai') {
    const ir = await extractContractWithLocalLlm({
      config: req.localLlmConfig,
      mode: req.mode,
      textInput: req.textInput,
      imageDataUrl: req.imageDataUrl,
      fetchFn: req.fetchFn,
    });
    return {
      ir,
      routeUsed: 'local-llm',
      escalatedFromLocal,
      escalationReason,
      redactions: ir.redactions ?? [],
      scrubbedInput: ir.rawSourceInput ?? '',
    };
  }

  const ir = await extractContractWithGemini({
    apiKey: req.geminiApiKey,
    model: req.geminiModel,
    mode: req.mode,
    textInput: req.textInput,
    imageDataUrl: req.imageDataUrl,
    fetchFn: req.fetchFn,
  });
  return {
    ir,
    routeUsed: 'gemini-live',
    escalatedFromLocal,
    escalationReason,
    redactions: ir.redactions ?? [],
    scrubbedInput: ir.rawSourceInput ?? '',
  };
}

export async function routeAndExtractContract(
  req: HybridExtractionRequest
): Promise<HybridExtractionOutcome> {
  const trimmedText = (req.textInput ?? '').trim();

  if (req.mode === 'screenshot' || req.mode === 'prose') {
    if (req.isPreset && req.presetContract && !req.forceAi && !hasConfiguredLlm(req)) {
      const localScrub = trimmedText
        ? scrubSecretsPreFlight(trimmedText, 'local-parse')
        : null;
      const redactions = localScrub?.redactions ?? [];
      const scrubbedInput = localScrub?.scrubbedText ?? '';
      const ir = buildNormalizedIR(req.presetContract, {
        sourceMode: req.mode,
        extractionEngine: 'demo-preset',
      });
      ir.redactions = redactions;
      ir.rawSourceInput = scrubbedInput;
      return {
        ir,
        routeUsed: 'demo-preset',
        escalatedFromLocal: false,
        redactions,
        scrubbedInput,
      };
    }

    if (req.mode === 'prose' && !trimmedText) {
      throw new Error('Please enter a PROSE payload first.');
    }

    return invokeActiveLlm(req, false);
  }

  if (!trimmedText) {
    throw new Error(`Please enter a ${req.mode.toUpperCase()} payload first.`);
  }

  if (req.forceAi) {
    return invokeActiveLlm(req, false);
  }

  const localScrub = scrubSecretsPreFlight(trimmedText, 'local-parse');
  let escalationReason = 'Input required AI normalization.';

  try {
    if (req.mode === 'json') {
      const flat = parseMessyJsonLocally(localScrub.scrubbedText);
      if (flat.fields.length > 0) {
        const ir = buildNormalizedIR(flat, {
          sourceMode: 'json',
          extractionEngine: 'local-deterministic',
        });
        ir.redactions = localScrub.redactions;
        ir.rawSourceInput = localScrub.scrubbedText;
        return {
          ir,
          routeUsed: 'zero-cloud-fast-path',
          escalatedFromLocal: false,
          redactions: localScrub.redactions,
          scrubbedInput: localScrub.scrubbedText,
        };
      }
      escalationReason = 'JSON payload produced no extractable fields.';
    } else {
      const flat = parseMessyCurlLocally(localScrub.scrubbedText);
      const check = isCurlParseClean(localScrub.scrubbedText, flat);
      if (check.clean) {
        const ir = buildNormalizedIR(flat, {
          sourceMode: 'curl',
          extractionEngine: 'local-deterministic',
        });
        ir.redactions = localScrub.redactions;
        ir.rawSourceInput = localScrub.scrubbedText;
        return {
          ir,
          routeUsed: 'zero-cloud-fast-path',
          escalatedFromLocal: false,
          redactions: localScrub.redactions,
          scrubbedInput: localScrub.scrubbedText,
        };
      }
      escalationReason = check.reason ?? escalationReason;
    }
  } catch (err) {
    escalationReason =
      err instanceof Error ? err.message : 'Local deterministic parser failed.';
  }

  if (!hasConfiguredLlm(req)) {
    const providerHint =
      req.providerMode === 'local-openai'
        ? 'Local LLM base URL and model name are required to escalate broken input.'
        : 'Gemini API key is required for live AI extraction when escalating broken input.';
    throw new Error(`${escalationReason} ${providerHint}`);
  }

  return invokeActiveLlm(req, true, escalationReason);
}
