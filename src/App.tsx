import {
  AlertCircle,
  ArrowRight,
  Braces,
  Check,
  CheckCircle2,
  Cpu,
  FileImage,
  FileText,
  FlaskConical,
  KeyRound,
  Layers,
  Loader2,
  Lock,
  Play,
  Server,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Terminal,
  Upload,
  Wrench,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CodeViewer } from './components/CodeViewer.tsx';
import { LegoSchemaBlocks } from './components/LegoSchemaBlocks.tsx';
import { MockSuitePanel } from './components/MockSuitePanel.tsx';
import { ToolBoxerPanel } from './components/ToolBoxerPanel.tsx';
import {
  type DrawerTab,
  UnderTheHoodDrawer,
} from './components/UnderTheHoodDrawer.tsx';
import { evaluateExtractionFidelity } from './core/evalScorecard.ts';
import { compileContract } from './core/generators/index.ts';
import {
  type HybridExtractionOutcome,
  routeAndExtractContract,
} from './core/hybridRouter.ts';
import { buildNormalizedIR, updateFlatFieldInIR } from './core/irBuilder.ts';
import { LOCAL_LLM_PRESETS } from './core/localLlmClient.ts';
import {
  parseMessyCurlLocally,
  parseMessyJsonLocally,
} from './core/localParser.ts';
import { diagnoseInputMessiness } from './core/messiness.ts';
import { runVerifiedMockSuite } from './core/mockEngine.ts';
import {
  DEMO_PRESETS,
  renderSampleDocScreenshotDataUrl,
  type DemoPreset,
} from './core/presets.ts';
import { scrubSecretsPreFlight } from './core/secretRedactor.ts';
import type {
  FieldType,
  GeminiModelId,
  InputMode,
  LlmProviderMode,
  LocalLlmConfig,
  MockVibe,
  NormalizedContractIR,
  RedactionEvent,
  TargetLanguage,
} from './core/types.ts';

const API_KEY_STORAGE = 'stubsnap_gemini_api_key';
const LLM_SETTINGS_STORAGE = 'stubsnap_llm_settings';

const LOADING_STEPS = [
  'Reading the mess...',
  'Sorting the shapes...',
  'Stress-testing mocks...',
] as const;

const DEFAULT_LOCAL_LLM_CONFIG: LocalLlmConfig = {
  preset: 'ollama',
  baseUrl: LOCAL_LLM_PRESETS.ollama.defaultBaseUrl,
  modelName: LOCAL_LLM_PRESETS.ollama.defaultModel,
  apiKey: '',
};

interface RouteStatusMeta {
  routeUsed: HybridExtractionOutcome['routeUsed'];
  redactionCount: number;
  escalatedFromLocal: boolean;
  escalationReason?: string;
}

function getInitialApiKey(): string {
  const envKey =
    (import.meta as unknown as { env?: Record<string, string | undefined> }).env
      ?.VITE_GEMINI_API_KEY ?? '';
  if (envKey) return envKey;
  try {
    return localStorage.getItem(API_KEY_STORAGE) ?? '';
  } catch {
    return '';
  }
}

function getInitialLlmSettings(): {
  providerMode: LlmProviderMode;
  localLlmConfig: LocalLlmConfig;
} {
  try {
    const raw = localStorage.getItem(LLM_SETTINGS_STORAGE);
    if (!raw) {
      return {
        providerMode: 'gemini',
        localLlmConfig: DEFAULT_LOCAL_LLM_CONFIG,
      };
    }
    const parsed = JSON.parse(raw) as Partial<{
      providerMode: LlmProviderMode;
      localLlmConfig: Partial<LocalLlmConfig>;
    }>;
    const providerMode: LlmProviderMode =
      parsed.providerMode === 'local-openai' ? 'local-openai' : 'gemini';
    const cfg = parsed.localLlmConfig;
    const preset =
      cfg?.preset && cfg.preset in LOCAL_LLM_PRESETS ? cfg.preset : 'ollama';
    return {
      providerMode,
      localLlmConfig: {
        preset,
        baseUrl:
          typeof cfg?.baseUrl === 'string' && cfg.baseUrl.trim()
            ? cfg.baseUrl
            : LOCAL_LLM_PRESETS[preset].defaultBaseUrl,
        modelName:
          typeof cfg?.modelName === 'string' && cfg.modelName.trim()
            ? cfg.modelName
            : LOCAL_LLM_PRESETS[preset].defaultModel,
        apiKey: typeof cfg?.apiKey === 'string' ? cfg.apiKey : '',
      },
    };
  } catch {
    return {
      providerMode: 'gemini',
      localLlmConfig: DEFAULT_LOCAL_LLM_CONFIG,
    };
  }
}

function buildInitialPresetExtraction(preset: DemoPreset): {
  ir: NormalizedContractIR;
  rawSourceInput: string;
  redactions: RedactionEvent[];
  routeInfo: RouteStatusMeta;
} {
  const rawText = preset.rawText ?? '';
  const scrub = scrubSecretsPreFlight(rawText, 'local-parse');
  const ir = buildNormalizedIR(parseMessyCurlLocally(scrub.scrubbedText), {
    sourceMode: 'curl',
    extractionEngine: 'local-deterministic',
  });
  ir.redactions = scrub.redactions;
  ir.rawSourceInput = scrub.scrubbedText;

  return {
    ir,
    rawSourceInput: scrub.scrubbedText,
    redactions: scrub.redactions,
    routeInfo: {
      routeUsed: 'zero-cloud-fast-path',
      redactionCount: scrub.redactions.length,
      escalatedFromLocal: false,
    },
  };
}

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export default function App() {
  const initialPreset = DEMO_PRESETS[0];
  const jsonPreset = DEMO_PRESETS.find((p) => p.mode === 'json');
  const screenshotPreset = DEMO_PRESETS.find((p) => p.mode === 'screenshot');
  const prosePreset = DEMO_PRESETS.find((p) => p.mode === 'prose');

  const initialExtraction = useMemo(
    () => buildInitialPresetExtraction(initialPreset),
    [initialPreset]
  );
  const initialLlmSettings = useMemo(() => getInitialLlmSettings(), []);

  const [mode, setMode] = useState<InputMode>(initialPreset.mode);
  const [curlText, setCurlText] = useState<string>(initialPreset.rawText ?? '');
  const [jsonText, setJsonText] = useState<string>(jsonPreset?.rawText ?? '');
  const [proseText, setProseText] = useState<string>(prosePreset?.rawText ?? '');
  const [proseIsPreset, setProseIsPreset] = useState<boolean>(Boolean(prosePreset));
  const [screenshotUrl, setScreenshotUrl] = useState<string>('');
  const [screenshotIsPreset, setScreenshotIsPreset] = useState<boolean>(false);

  const [model, setModel] = useState<GeminiModelId>('gemini-4-hydrogen');
  const [apiKey, setApiKey] = useState<string>(getInitialApiKey);
  const [showKeyModal, setShowKeyModal] = useState<boolean>(false);
  const [draftKey, setDraftKey] = useState<string>(apiKey);

  const [providerMode, setProviderMode] = useState<LlmProviderMode>(
    initialLlmSettings.providerMode
  );
  const [localLlmConfig, setLocalLlmConfig] = useState<LocalLlmConfig>(
    initialLlmSettings.localLlmConfig
  );

  const [language, setLanguage] = useState<TargetLanguage>('typescript');
  const [mockTarget, setMockTarget] = useState<'response' | 'request'>('response');
  const [mockVibe, setMockVibe] = useState<MockVibe>('normal');
  const [bottomLeftTab, setBottomLeftTab] = useState<'mocks' | 'toolboxer'>('mocks');

  const [isExtracting, setIsExtracting] = useState<boolean>(false);
  const [loadingStep, setLoadingStep] = useState<number>(0);
  const [showUnderHood, setShowUnderHood] = useState<boolean>(false);
  const [drawerTab, setDrawerTab] = useState<DrawerTab>('validation');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [ir, setIr] = useState<NormalizedContractIR>(initialExtraction.ir);
  const [rawSourceInput, setRawSourceInput] = useState<string>(
    initialExtraction.rawSourceInput
  );
  const [redactionHistory, setRedactionHistory] = useState<RedactionEvent[]>(
    initialExtraction.redactions
  );
  const [lastRouteInfo, setLastRouteInfo] = useState<RouteStatusMeta>(
    initialExtraction.routeInfo
  );

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const redactionSeqRef = useRef<number>(initialExtraction.redactions.length);

  const appendRedactions = useCallback((events: RedactionEvent[]) => {
    if (events.length === 0) return;
    setRedactionHistory((prev) => [
      ...prev,
      ...events.map((ev) => {
        redactionSeqRef.current += 1;
        return {
          ...ev,
          id: `redaction-${redactionSeqRef.current}`,
        };
      }),
    ]);
  }, []);

  const activeText =
    mode === 'curl'
      ? curlText
      : mode === 'json'
        ? jsonText
        : mode === 'prose'
          ? proseText
          : '';

  const messiness = useMemo(
    () =>
      diagnoseInputMessiness({
        mode,
        text: activeText,
        hasImage: Boolean(screenshotUrl),
        isPresetImage: screenshotIsPreset,
      }),
    [mode, activeText, screenshotUrl, screenshotIsPreset]
  );

  const compiledCode = useMemo(
    () => compileContract(ir, language),
    [ir, language]
  );

  const mockReport = useMemo(
    () => runVerifiedMockSuite(ir, mockTarget, mockVibe),
    [ir, mockTarget, mockVibe]
  );

  const evalScorecard = useMemo(
    () => evaluateExtractionFidelity(rawSourceInput, ir, mockReport),
    [rawSourceInput, ir, mockReport]
  );

  useEffect(() => {
    if (mockTarget === 'response' && !ir.responseSchema && ir.requestSchema) {
      setMockTarget('request');
    } else if (mockTarget === 'request' && !ir.requestSchema && ir.responseSchema) {
      setMockTarget('response');
    }
  }, [ir, mockTarget]);

  const openDrawerTab = (tab: DrawerTab) => {
    setDrawerTab(tab);
    setShowUnderHood(true);
  };

  const handleSaveProviderSettings = useCallback(
    (nextMode: LlmProviderMode, nextConfig: LocalLlmConfig) => {
      setProviderMode(nextMode);
      setLocalLlmConfig(nextConfig);
      try {
        localStorage.setItem(
          LLM_SETTINGS_STORAGE,
          JSON.stringify({
            providerMode: nextMode,
            localLlmConfig: nextConfig,
          })
        );
      } catch {
        // ignore storage quota errors
      }
    },
    []
  );

  const handleSaveKey = () => {
    const trimmed = draftKey.trim();
    setApiKey(trimmed);
    try {
      if (trimmed) {
        localStorage.setItem(API_KEY_STORAGE, trimmed);
      } else {
        localStorage.removeItem(API_KEY_STORAGE);
      }
    } catch {
      // ignore storage quota errors
    }
    setShowKeyModal(false);
  };

  const handleImageFile = useCallback((file: File) => {
    if (!file.type.startsWith('image/')) {
      setErrorMsg('Please select a PNG, JPEG, or WebP screenshot.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setScreenshotUrl(reader.result);
        setScreenshotIsPreset(false);
        setMode('screenshot');
        setErrorMsg(null);
      }
    };
    reader.readAsDataURL(file);
  }, []);

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (mode !== 'screenshot') return;
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) {
            handleImageFile(file);
            break;
          }
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [mode, handleImageFile]);

  const loadPreset = (preset: DemoPreset) => {
    setErrorMsg(null);
    setMode(preset.mode);

    if (preset.mode === 'curl' && preset.rawText) {
      setCurlText(preset.rawText);
      const scrub = scrubSecretsPreFlight(preset.rawText, 'local-parse');
      const nextIr = buildNormalizedIR(parseMessyCurlLocally(scrub.scrubbedText), {
        sourceMode: 'curl',
        extractionEngine: 'local-deterministic',
      });
      nextIr.redactions = scrub.redactions;
      nextIr.rawSourceInput = scrub.scrubbedText;
      setIr(nextIr);
      setRawSourceInput(scrub.scrubbedText);
      appendRedactions(scrub.redactions);
      setLastRouteInfo({
        routeUsed: 'zero-cloud-fast-path',
        redactionCount: scrub.redactions.length,
        escalatedFromLocal: false,
      });
    } else if (preset.mode === 'json' && preset.rawText) {
      setJsonText(preset.rawText);
      const scrub = scrubSecretsPreFlight(preset.rawText, 'local-parse');
      const nextIr = buildNormalizedIR(parseMessyJsonLocally(scrub.scrubbedText), {
        sourceMode: 'json',
        extractionEngine: 'local-deterministic',
      });
      nextIr.redactions = scrub.redactions;
      nextIr.rawSourceInput = scrub.scrubbedText;
      setIr(nextIr);
      setRawSourceInput(scrub.scrubbedText);
      appendRedactions(scrub.redactions);
      setLastRouteInfo({
        routeUsed: 'zero-cloud-fast-path',
        redactionCount: scrub.redactions.length,
        escalatedFromLocal: false,
      });
    } else if (preset.mode === 'prose' && preset.proseContract) {
      const raw = preset.rawText ?? '';
      setProseText(raw);
      setProseIsPreset(true);
      const scrub = scrubSecretsPreFlight(raw, 'local-parse');
      const nextIr = buildNormalizedIR(preset.proseContract, {
        sourceMode: 'prose',
        extractionEngine: 'demo-preset',
      });
      nextIr.redactions = scrub.redactions;
      nextIr.rawSourceInput = scrub.scrubbedText;
      setIr(nextIr);
      setRawSourceInput(scrub.scrubbedText);
      appendRedactions(scrub.redactions);
      setLastRouteInfo({
        routeUsed: 'demo-preset',
        redactionCount: scrub.redactions.length,
        escalatedFromLocal: false,
      });
    } else if (preset.mode === 'screenshot' && preset.screenshotContract) {
      const rendered = renderSampleDocScreenshotDataUrl();
      setScreenshotUrl(rendered);
      setScreenshotIsPreset(true);
      const nextIr = buildNormalizedIR(preset.screenshotContract, {
        sourceMode: 'screenshot',
        extractionEngine: 'demo-preset',
      });
      nextIr.redactions = [];
      nextIr.rawSourceInput = '';
      setIr(nextIr);
      setRawSourceInput('');
      setLastRouteInfo({
        routeUsed: 'demo-preset',
        redactionCount: 0,
        escalatedFromLocal: false,
      });
    }
  };

  const handleExtract = async (forceAi = false) => {
    setErrorMsg(null);
    setIsExtracting(true);
    setLoadingStep(0);

    try {
      const activeTextInput =
        mode === 'curl'
          ? curlText
          : mode === 'json'
            ? jsonText
            : mode === 'prose'
              ? proseText
              : '';
      const isPreset =
        mode === 'screenshot'
          ? screenshotIsPreset
          : mode === 'prose'
            ? proseIsPreset
            : false;
      const presetContract =
        mode === 'screenshot'
          ? screenshotPreset?.screenshotContract
          : mode === 'prose'
            ? prosePreset?.proseContract
            : undefined;

      await waitMs(90);
      setLoadingStep(1);

      const outcome = await routeAndExtractContract({
        mode,
        textInput: activeTextInput,
        imageDataUrl: mode === 'screenshot' ? screenshotUrl : undefined,
        isPreset,
        presetContract,
        forceAi,
        providerMode,
        geminiApiKey: apiKey,
        geminiModel: model,
        localLlmConfig,
      });

      setLoadingStep(2);
      await waitMs(120);

      setIr(outcome.ir);
      setRawSourceInput(outcome.scrubbedInput);
      appendRedactions(outcome.redactions);
      setLastRouteInfo({
        routeUsed: outcome.routeUsed,
        redactionCount: outcome.redactions.length,
        escalatedFromLocal: outcome.escalatedFromLocal,
        escalationReason: outcome.escalationReason,
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to extract contract.';
      setErrorMsg(message);
      if (
        providerMode === 'gemini' &&
        !apiKey.trim() &&
        /gemini api key/i.test(message)
      ) {
        setShowKeyModal(true);
      }
    } finally {
      setIsExtracting(false);
      setLoadingStep(0);
    }
  };

  const handleFieldUpdate = (
    index: number,
    patch: Partial<{
      required: boolean;
      nullable: boolean;
      type: FieldType;
      ambiguityNote: string;
    }>
  ) => {
    setIr((prev) => updateFlatFieldInIR(prev, index, patch));
  };

  const hasApiKey = apiKey.trim().length > 0;

  const messinessStyle =
    messiness.tone === 'coral'
      ? 'bg-[#FFADAD] text-black'
      : messiness.tone === 'yellow'
        ? 'bg-[#FEF08A] text-black'
        : 'bg-[#B8F2E6] text-black';

  const routeBadge =
    lastRouteInfo.routeUsed === 'zero-cloud-fast-path'
      ? {
          label: 'Zero-Cloud Fast Path ⚡',
          bg: 'bg-[#B8F2E6]',
          title: 'Parsed deterministically in your browser with zero API calls',
        }
      : lastRouteInfo.routeUsed === 'local-llm'
        ? {
            label: `Local Endpoint (${ir.modelUsed ?? localLlmConfig.modelName})`,
            bg: 'bg-[#BAE6FD]',
            title: 'Extracted via your local OpenAI-compatible server after pre-flight scrubbing',
          }
        : lastRouteInfo.routeUsed === 'gemini-live'
          ? {
              label: `Gemini Live (${ir.modelUsed ?? model})`,
              bg: 'bg-[#FEF08A]',
              title: 'Extracted via Gemini structured JSON schema after pre-flight scrubbing',
            }
          : {
              label: 'Demo Preset',
              bg: 'bg-[#E9D5FF]',
              title: 'Instant offline preset contract',
            };

  return (
    <div className="min-h-screen craft-bg flex flex-col text-black">
      {/* Top Neo-Brutalist Navbar */}
      <header className="sticky top-0 z-30 border-b-2 border-black bg-[#FFFDF7]/95 backdrop-blur-sm">
        <div className="mx-auto max-w-[1440px] px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl border-2 border-black bg-[#FEF08A] shadow-[3px_3px_0px_#000]">
              <Layers className="h-5 w-5 text-black" />
            </div>
            <div className="flex items-center gap-2">
              <span className="font-display text-lg font-bold tracking-tight text-black">
                StubSnap
              </span>
              <span className="hidden sm:inline-block rounded-full border-2 border-black bg-[#B8F2E6] px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wide text-black shadow-[2px_2px_0px_#000]">
                PromptWars 2026
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3">
            {/* Active AI Endpoint / Model Selector */}
            {providerMode === 'local-openai' ? (
              <button
                type="button"
                onClick={() => openDrawerTab('local')}
                className="hidden md:inline-flex items-center gap-1.5 rounded-xl border-2 border-black bg-[#BAE6FD] px-3 py-1.5 text-xs font-bold text-black shadow-[2px_2px_0px_#000] hover:-translate-y-0.5 cursor-pointer"
                title="Active provider: Local OpenAI-Compatible Endpoint (click to configure)"
              >
                <Server className="h-3.5 w-3.5" />
                <span className="font-mono">Local: {localLlmConfig.modelName}</span>
              </button>
            ) : (
              <div className="hidden md:flex items-center gap-1.5 rounded-xl border-2 border-black bg-white px-2.5 py-1.5 text-xs shadow-[2px_2px_0px_#000]">
                <Cpu className="h-3.5 w-3.5 text-black" />
                <select
                  value={model}
                  onChange={(e) => setModel(e.target.value as GeminiModelId)}
                  aria-label="Gemini model"
                  className="bg-transparent text-black font-mono text-xs font-semibold focus:outline-none cursor-pointer"
                >
                  <option value="gemini-4-hydrogen">gemini-4-hydrogen (Reasoning)</option>
                  <option value="gemini-3.5-flash-lite">gemini-3.5-flash-lite (Fast)</option>
                </select>
              </div>
            )}

            {/* API Key Button */}
            <button
              type="button"
              onClick={() => {
                setDraftKey(apiKey);
                setShowKeyModal(true);
              }}
              className={`inline-flex items-center gap-1.5 rounded-xl border-2 border-black px-3 py-1.5 text-xs font-bold shadow-[2px_2px_0px_#000] transition-transform hover:-translate-y-0.5 cursor-pointer ${
                hasApiKey ? 'bg-[#B8F2E6]' : 'bg-[#FEF08A]'
              }`}
            >
              <KeyRound className="h-3.5 w-3.5" />
              <span>{hasApiKey ? 'Gemini Key Ready' : 'Add Gemini Key'}</span>
            </button>

            {/* Top Pass Badge */}
            <div
              className={`hidden md:inline-flex items-center gap-1.5 rounded-xl border-2 border-black px-3 py-1.5 text-xs font-bold shadow-[2px_2px_0px_#000] ${
                mockReport.allBehavedAsExpected ? 'bg-[#B8F2E6]' : 'bg-[#FFADAD]'
              }`}
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>
                {mockReport.validPassedCount}/{mockReport.validExpectedCount} Passed
              </span>
            </div>

            {/* Subtle Top-Right Switch: Under the Hood */}
            <button
              type="button"
              role="switch"
              aria-checked={showUnderHood}
              onClick={() => setShowUnderHood((v) => !v)}
              className={`inline-flex items-center gap-2 rounded-full border-2 border-black px-3 py-1.5 text-xs font-bold transition-all cursor-pointer shadow-[2px_2px_0px_#000] ${
                showUnderHood
                  ? 'bg-black text-white'
                  : 'bg-white text-black hover:bg-[#FEF08A]'
              }`}
              title="Inspect Eval Scorecard, Redaction Log, Local Endpoint, Gemini prompt, IR, and validation log"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>Under the Hood</span>
              <span
                className={`inline-block h-2.5 w-5 rounded-full border border-black p-0.5 transition-colors ${
                  showUnderHood ? 'bg-[#B8F2E6]' : 'bg-neutral-200'
                }`}
              >
                <span
                  className={`block h-1 w-1 rounded-full bg-black transition-transform ${
                    showUnderHood ? 'translate-x-2.5' : 'translate-x-0'
                  }`}
                />
              </span>
            </button>
          </div>
        </div>
      </header>

      {/* Playful Hero & Pipeline Strip */}
      <section className="border-b-2 border-black bg-[#FFF8E7]">
        <div className="mx-auto max-w-[1440px] px-4 sm:px-6 py-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1.5 max-w-2xl">
            <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-black">
              Turn Messy API Snippets &amp; Screenshots into Clean, Tested Agent Tools
            </h1>
            <p className="text-xs sm:text-sm text-neutral-800 leading-relaxed">
              Drop any cURL, raw JSON, Slack prose, or API doc screenshot. Clean snippets parse
              instantly in-browser with zero cloud calls; secrets scrub pre-flight before Gemini or
              your local LLM builds verified TypeScript, Zod, Rust, MCP &amp; Function-Calling
              contracts.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
            <span className="inline-flex items-center gap-1.5 rounded-full border-2 border-black bg-[#FFADAD] px-3 py-1 shadow-[2px_2px_0px_#000]">
              1. Messy Input
            </span>
            <ArrowRight className="h-4 w-4 text-black" />
            <span className="inline-flex items-center gap-1.5 rounded-full border-2 border-black bg-[#FEF08A] px-3 py-1 shadow-[2px_2px_0px_#000]">
              2. Scrub &amp; Hybrid Parse
            </span>
            <ArrowRight className="h-4 w-4 text-black" />
            <span className="inline-flex items-center gap-1.5 rounded-full border-2 border-black bg-[#B8F2E6] px-3 py-1 shadow-[2px_2px_0px_#000]">
              <CheckCircle2 className="h-3.5 w-3.5" />
              3. Verified Output
            </span>
          </div>
        </div>
      </section>

      {/* Main Bento Box Grid */}
      <main className="flex-1 mx-auto w-full max-w-[1440px] px-4 sm:px-6 py-6 space-y-6">
        {/* TOP BENTO ROW: Messy Input + Interactive LEGO Blocks (shown BEFORE any TypeScript or Rust code) */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* LEFT: Drop the Messy Stuff */}
          <div className="xl:col-span-5">
            {/* Bento Box 1: Drop the Messy Stuff */}
            <section className="rounded-2xl border-2 border-black bg-white shadow-[4px_4px_0px_#000] overflow-hidden">
              {/* Header + Messiness Badge */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-black bg-[#FEF08A] px-4 py-3">
                <div>
                  <h2 className="font-display text-base font-bold text-black">
                    Drop the Messy Stuff
                  </h2>
                  <p className="text-[11px] font-medium text-neutral-800">
                    Paste cURL, broken JSON, API prose, or a doc screenshot
                  </p>
                </div>

                {/* Client-side Messiness Badge */}
                <div
                  className={`inline-flex items-center gap-1.5 rounded-full border-2 border-black px-3 py-1 text-xs font-extrabold shadow-[2px_2px_0px_#000] -rotate-1 ${messinessStyle}`}
                  title={messiness.signals.join(' • ')}
                >
                  <span>{messiness.badge}</span>
                </div>
              </div>

              {/* Cute Input Pill Stickers */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-black bg-[#FFFDF7] px-4 py-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  {(
                    [
                      { id: 'curl', label: 'cURL', Icon: Terminal, bg: 'bg-[#BAE6FD]' },
                      { id: 'json', label: 'Raw JSON', Icon: Braces, bg: 'bg-[#FEF08A]' },
                      {
                        id: 'prose',
                        label: 'Prose / Docs',
                        Icon: FileText,
                        bg: 'bg-[#E9D5FF]',
                      },
                      {
                        id: 'screenshot',
                        label: 'Screenshot',
                        Icon: FileImage,
                        bg: 'bg-[#FFADAD]',
                      },
                    ] as const
                  ).map(({ id, label, Icon, bg }) => {
                    const active = mode === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => {
                          setMode(id);
                          setErrorMsg(null);
                        }}
                        className={`inline-flex items-center gap-1.5 rounded-full border-2 border-black px-3 py-1 text-xs font-bold transition-all cursor-pointer ${
                          active
                            ? `${bg} shadow-[2px_2px_0px_#000] -translate-y-0.5`
                            : 'bg-white hover:bg-neutral-100'
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5" />
                        <span>{label}</span>
                      </button>
                    );
                  })}
                </div>

                <span className="text-[11px] font-mono font-semibold text-neutral-700">
                  {providerMode === 'local-openai'
                    ? 'Local Endpoint'
                    : hasApiKey
                      ? 'Gemini Ready'
                      : 'Local-First Mode'}
                </span>
              </div>

              {/* One-Click Sample Sticker Buttons */}
              <div className="border-b-2 border-black bg-[#F8F5EC] px-4 py-2.5 flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-extrabold uppercase tracking-wider text-neutral-700">
                  Try a Sample:
                </span>
                {DEMO_PRESETS.map((preset, idx) => {
                  const pillBg =
                    idx === 0
                      ? 'bg-[#BAE6FD] hover:bg-[#7DD3FC]'
                      : idx === 1
                        ? 'bg-[#B8F2E6] hover:bg-[#86EFAC]'
                        : idx === 2
                          ? 'bg-[#FFADAD] hover:bg-[#FDA4AF]'
                          : 'bg-[#E9D5FF] hover:bg-[#D8B4FE]';
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => loadPreset(preset)}
                      className={`inline-flex items-center gap-1.5 rounded-full border-2 border-black ${pillBg} px-2.5 py-1 text-[11px] font-bold text-black shadow-[2px_2px_0px_#000] active:translate-x-[1px] active:translate-y-[1px] active:shadow-none transition-all cursor-pointer`}
                      title={preset.description}
                    >
                      <span className="rounded-full border border-black bg-white px-1.5 py-0.2 font-mono text-[10px]">
                        {preset.badge}
                      </span>
                      <span>{preset.label}</span>
                    </button>
                  );
                })}
              </div>

              {/* Input Surface */}
              <div className="p-4 space-y-3 bg-white">
                {mode === 'curl' && (
                  <textarea
                    value={curlText}
                    onChange={(e) => setCurlText(e.target.value)}
                    rows={9}
                    spellCheck={false}
                    placeholder="Paste any messy cURL command here (multiline \, headers, bearer tokens, JSON body)..."
                    className="w-full rounded-xl border-2 border-black bg-[#FFFDF7] p-3 font-mono text-xs text-black placeholder:text-neutral-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-black leading-5"
                  />
                )}

                {mode === 'json' && (
                  <textarea
                    value={jsonText}
                    onChange={(e) => setJsonText(e.target.value)}
                    rows={9}
                    spellCheck={false}
                    placeholder="Paste any raw JSON payload (comments and trailing commas are cleaned automatically)..."
                    className="w-full rounded-xl border-2 border-black bg-[#FFFDF7] p-3 font-mono text-xs text-black placeholder:text-neutral-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-black leading-5"
                  />
                )}

                {mode === 'prose' && (
                  <textarea
                    value={proseText}
                    onChange={(e) => {
                      setProseText(e.target.value);
                      setProseIsPreset(false);
                    }}
                    rows={9}
                    spellCheck={false}
                    placeholder="Paste unstructured API docs, Slack messages, or Markdown tables (credentials are scrubbed before AI extraction)..."
                    className="w-full rounded-xl border-2 border-black bg-[#FFFDF7] p-3 font-mono text-xs text-black placeholder:text-neutral-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-black leading-5"
                  />
                )}

                {mode === 'screenshot' && (
                  <div
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      e.preventDefault();
                      const file = e.dataTransfer.files[0];
                      if (file) handleImageFile(file);
                    }}
                    className="rounded-xl border-2 border-dashed border-black bg-[#FFFDF7] p-4 text-center space-y-3 hover:bg-[#FEF08A]/25 transition-colors"
                  >
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) handleImageFile(file);
                      }}
                    />

                    {screenshotUrl ? (
                      <div className="space-y-3">
                        <img
                          src={screenshotUrl}
                          alt="Uploaded API documentation screenshot"
                          className="mx-auto max-h-56 rounded-xl border-2 border-black shadow-[3px_3px_0px_#000] object-contain"
                        />
                        <div className="flex flex-wrap items-center justify-center gap-2">
                          <button
                            type="button"
                            onClick={() => fileInputRef.current?.click()}
                            className="rounded-lg border-2 border-black bg-[#FEF08A] px-3 py-1 text-xs font-bold shadow-[2px_2px_0px_#000] hover:-translate-y-0.5 cursor-pointer"
                          >
                            Replace Screenshot
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setScreenshotUrl('');
                              setScreenshotIsPreset(false);
                            }}
                            className="rounded-lg border-2 border-black bg-white px-3 py-1 text-xs font-bold shadow-[2px_2px_0px_#000] hover:bg-neutral-100 cursor-pointer"
                          >
                            Clear
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="py-4 space-y-3">
                        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border-2 border-black bg-[#FFADAD] shadow-[3px_3px_0px_#000]">
                          <Upload className="h-6 w-6 text-black" />
                        </div>
                        <div className="space-y-1">
                          <p className="text-xs font-bold text-black">
                            Drop an API doc screenshot, paste with{' '}
                            <kbd className="rounded border border-black bg-[#FEF08A] px-1.5 py-0.5 font-mono text-[10px]">
                              Ctrl+V
                            </kbd>
                            , or browse
                          </p>
                          <p className="text-[11px] text-neutral-600">
                            Reads endpoints, parameters, response fields &amp; error codes
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center justify-center gap-2">
                          <button
                            type="button"
                            onClick={() => fileInputRef.current?.click()}
                            className="inline-flex items-center gap-1.5 rounded-xl border-2 border-black bg-white px-3 py-1.5 text-xs font-bold shadow-[2px_2px_0px_#000] hover:bg-neutral-100 cursor-pointer"
                          >
                            <Upload className="h-3.5 w-3.5" />
                            <span>Choose Image</span>
                          </button>
                          {screenshotPreset && (
                            <button
                              type="button"
                              onClick={() => loadPreset(screenshotPreset)}
                              className="inline-flex items-center gap-1.5 rounded-xl border-2 border-black bg-[#FFADAD] px-3 py-1.5 text-xs font-bold shadow-[2px_2px_0px_#000] hover:-translate-y-0.5 cursor-pointer"
                            >
                              <Sparkles className="h-3.5 w-3.5" />
                              <span>Load Sample Doc Snap</span>
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Messiness Signal Notes */}
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-neutral-700">
                  <span className="font-bold text-black">Sniffer:</span>
                  <span>{messiness.summary}</span>
                  {messiness.signals.slice(0, 3).map((sig) => (
                    <span
                      key={sig}
                      className="rounded-md border border-black/40 bg-[#FFFDF7] px-1.5 py-0.5 font-mono text-[10px]"
                    >
                      {sig}
                    </span>
                  ))}
                </div>

                {/* Live Route, Pre-Flight Redaction & Fidelity Strip */}
                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                  <span
                    className={`inline-flex items-center gap-1 rounded-full border-2 border-black px-2.5 py-0.5 text-[11px] font-extrabold shadow-[2px_2px_0px_#000] ${routeBadge.bg}`}
                    title={routeBadge.title}
                  >
                    <span>{routeBadge.label}</span>
                  </span>

                  <button
                    type="button"
                    onClick={() => openDrawerTab('redaction')}
                    className={`inline-flex items-center gap-1 rounded-full border-2 border-black px-2.5 py-0.5 text-[11px] font-bold shadow-[2px_2px_0px_#000] cursor-pointer hover:-translate-y-0.5 transition-transform ${
                      lastRouteInfo.redactionCount > 0
                        ? 'bg-[#FFADAD] text-black'
                        : 'bg-[#FFFDF7] text-neutral-800'
                    }`}
                    title="View Pre-Flight Secret Redaction Log"
                  >
                    <Lock className="h-3 w-3" />
                    <span>
                      Pre-flight Scrubbed • {lastRouteInfo.redactionCount} secret
                      {lastRouteInfo.redactionCount === 1 ? '' : 's'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => openDrawerTab('eval')}
                    className="inline-flex items-center gap-1 rounded-full border-2 border-black bg-[#E9D5FF] px-2.5 py-0.5 text-[11px] font-bold text-black shadow-[2px_2px_0px_#000] cursor-pointer hover:-translate-y-0.5 transition-transform"
                    title="Inspect Deterministic Eval Scorecard & Model Duel"
                  >
                    <span>Fidelity {evalScorecard.overallFidelityScore}/100</span>
                  </button>

                  {lastRouteInfo.escalatedFromLocal && (
                    <span
                      className="rounded-full border border-black bg-[#FEF08A] px-2 py-0.5 text-[10px] font-bold"
                      title={lastRouteInfo.escalationReason}
                    >
                      Auto-Escalated
                    </span>
                  )}
                </div>

                {errorMsg && (
                  <div className="rounded-xl border-2 border-black bg-[#FFADAD] px-3 py-2.5 text-xs font-semibold text-black flex items-start gap-2 shadow-[2px_2px_0px_#000]">
                    <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                    <span>{errorMsg}</span>
                  </div>
                )}

                {/* Playful Loading Step Pills */}
                {isExtracting && (
                  <div className="flex flex-wrap items-center gap-2 rounded-xl border-2 border-black bg-[#FFF8E7] p-2.5">
                    {LOADING_STEPS.map((label, idx) => {
                      const done = idx < loadingStep;
                      const current = idx === loadingStep;
                      return (
                        <span
                          key={label}
                          className={`inline-flex items-center gap-1.5 rounded-full border-2 border-black px-2.5 py-1 text-[11px] font-bold transition-all ${
                            done
                              ? 'bg-[#B8F2E6] text-black'
                              : current
                                ? 'bg-[#FEF08A] text-black shadow-[2px_2px_0px_#000]'
                                : 'bg-white text-neutral-500'
                          }`}
                        >
                          {done ? (
                            <Check className="h-3 w-3" />
                          ) : current ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <span className="h-2 w-2 rounded-full bg-neutral-300" />
                          )}
                          <span>{label}</span>
                        </span>
                      );
                    })}
                  </div>
                )}

                {/* Action Buttons: Untangle It / Snap & Verify + Enhance with AI */}
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    disabled={isExtracting}
                    onClick={() => void handleExtract(false)}
                    className="flex-1 inline-flex items-center justify-center gap-2 rounded-xl border-2 border-black bg-[#B8F2E6] hover:bg-[#86EFAC] disabled:opacity-60 px-4 py-3 text-sm font-extrabold text-black shadow-[4px_4px_0px_#000] active:translate-x-[2px] active:translate-y-[2px] active:shadow-none transition-all cursor-pointer"
                  >
                    {isExtracting ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        <span>{LOADING_STEPS[loadingStep]}</span>
                      </>
                    ) : (
                      <>
                        <Play className="h-4 w-4 fill-current" />
                        <span>
                          {mode === 'screenshot' ? 'Snap & Verify' : 'Untangle It'}
                        </span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    disabled={isExtracting}
                    onClick={() => void handleExtract(true)}
                    className="inline-flex items-center gap-1.5 rounded-xl border-2 border-black bg-[#FEF08A] hover:bg-[#FDE047] disabled:opacity-60 px-3.5 py-3 text-xs font-extrabold text-black shadow-[4px_4px_0px_#000] active:translate-x-[2px] active:translate-y-[2px] active:shadow-none transition-all cursor-pointer"
                    title="Force AI extraction via active provider (Gemini or Local Endpoint) after pre-flight secret scrubbing"
                  >
                    <Sparkles className="h-4 w-4" />
                    <span>Enhance with AI</span>
                  </button>
                </div>
              </div>
            </section>
          </div>

          {/* RIGHT: Interactive LEGO Schema Blocks (before showing any TS/Rust code) */}
          <div className="xl:col-span-7">
            <LegoSchemaBlocks ir={ir} onUpdateField={handleFieldUpdate} />
          </div>
        </div>

        {/* BOTTOM BENTO ROW: Option A Switcher (Verified Mock Lab / ToolBoxer Sandbox) + Generated Code */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          <div className="xl:col-span-6 space-y-3">
            {/* Option A Switcher */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div
                role="tablist"
                aria-label="Bottom-left verification or agent sandbox mode"
                className="inline-flex flex-wrap items-center gap-1.5 rounded-2xl border-2 border-black bg-[#FFFDF7] p-1.5 shadow-[3px_3px_0px_#000]"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={bottomLeftTab === 'mocks'}
                  onClick={() => setBottomLeftTab('mocks')}
                  className={`inline-flex items-center gap-1.5 rounded-xl border-2 px-3 py-1.5 text-xs font-extrabold transition-all cursor-pointer ${
                    bottomLeftTab === 'mocks'
                      ? 'border-black bg-[#E9D5FF] text-black shadow-[2px_2px_0px_#000]'
                      : 'border-transparent text-neutral-700 hover:bg-neutral-100'
                  }`}
                >
                  <FlaskConical className="h-3.5 w-3.5" />
                  <span>Verified Mock Lab</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={bottomLeftTab === 'toolboxer'}
                  onClick={() => setBottomLeftTab('toolboxer')}
                  className={`inline-flex items-center gap-1.5 rounded-xl border-2 px-3 py-1.5 text-xs font-extrabold transition-all cursor-pointer ${
                    bottomLeftTab === 'toolboxer'
                      ? 'border-black bg-[#FED7AA] text-black shadow-[2px_2px_0px_#000]'
                      : 'border-transparent text-neutral-700 hover:bg-neutral-100'
                  }`}
                >
                  <Wrench className="h-3.5 w-3.5" />
                  <span>ToolBoxer Sandbox</span>
                </button>
              </div>
            </div>

            {bottomLeftTab === 'mocks' ? (
              <MockSuitePanel
                ir={ir}
                report={mockReport}
                mockTarget={mockTarget}
                onChangeMockTarget={setMockTarget}
                mockVibe={mockVibe}
                onChangeMockVibe={setMockVibe}
              />
            ) : (
              <ToolBoxerPanel ir={ir} mockVibe={mockVibe} />
            )}
          </div>

          <div className="xl:col-span-6">
            <CodeViewer
              language={language}
              onSelectLanguage={setLanguage}
              code={compiledCode}
              contractName={ir.contractName}
            />
          </div>
        </div>
      </main>

      {/* Judge Inspector Slide-Out Drawer */}
      <UnderTheHoodDrawer
        open={showUnderHood}
        onClose={() => setShowUnderHood(false)}
        ir={ir}
        report={mockReport}
        scorecard={evalScorecard}
        model={model}
        geminiApiKey={apiKey}
        rawSourceInput={rawSourceInput}
        imageDataUrl={mode === 'screenshot' ? screenshotUrl : undefined}
        redactionHistory={redactionHistory}
        onClearRedactionHistory={() => setRedactionHistory([])}
        providerMode={providerMode}
        localLlmConfig={localLlmConfig}
        onSaveProviderSettings={handleSaveProviderSettings}
        activeTab={drawerTab}
        onTabChange={setDrawerTab}
      />

      {/* Gemini API Key Modal */}
      {showKeyModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl border-2 border-black bg-[#FFFDF7] shadow-[6px_6px_0px_#000] overflow-hidden">
            <div className="flex items-center justify-between border-b-2 border-black bg-[#FEF08A] px-4 py-3">
              <div className="flex items-center gap-2">
                <KeyRound className="h-4 w-4 text-black" />
                <h3 className="font-display text-sm font-bold text-black">
                  Gemini API Configuration
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowKeyModal(false)}
                className="rounded-lg border-2 border-black bg-white p-1 text-black hover:bg-neutral-100 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-4 space-y-3 text-xs text-neutral-800">
              <p className="leading-relaxed">
                Stored locally in <code className="font-bold">localStorage</code> and sent directly
                to Gemini (<code className="font-bold">response_mime_type: &quot;application/json&quot;</code>{' '}
                + flat <code className="font-bold">response_schema</code>) after pre-flight secret
                scrubbing. Need a local LLM instead? Configure Ollama / llama.cpp under{' '}
                <button
                  type="button"
                  onClick={() => {
                    setShowKeyModal(false);
                    openDrawerTab('local');
                  }}
                  className="font-bold underline cursor-pointer"
                >
                  Under the Hood → Local Endpoint
                </button>
                .
              </p>

              <div className="space-y-1.5">
                <label className="block text-[11px] font-extrabold uppercase tracking-wider text-black">
                  Gemini API Key
                </label>
                <input
                  type="password"
                  value={draftKey}
                  onChange={(e) => setDraftKey(e.target.value)}
                  placeholder="AIza..."
                  className="w-full rounded-xl border-2 border-black bg-white px-3 py-2 font-mono text-xs text-black focus:outline-none focus:ring-2 focus:ring-black"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-[11px] font-extrabold uppercase tracking-wider text-black">
                  Model Selection
                </label>
                <select
                  value={model}
                  onChange={(e) => setModel(e.target.value as GeminiModelId)}
                  className="w-full rounded-xl border-2 border-black bg-white px-3 py-2 font-mono text-xs text-black focus:outline-none"
                >
                  <option value="gemini-4-hydrogen">
                    gemini-4-hydrogen (Strong code &amp; vision reasoning)
                  </option>
                  <option value="gemini-3.5-flash-lite">
                    gemini-3.5-flash-lite (Sub-second extraction)
                  </option>
                </select>
              </div>
            </div>

            <div className="flex items-center justify-between border-t-2 border-black bg-[#F8F5EC] px-4 py-3">
              <button
                type="button"
                onClick={() => {
                  setDraftKey('');
                  setApiKey('');
                  try {
                    localStorage.removeItem(API_KEY_STORAGE);
                  } catch {
                    // ignore
                  }
                  setShowKeyModal(false);
                }}
                className="text-xs font-bold text-rose-700 hover:underline cursor-pointer"
              >
                Clear Key
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowKeyModal(false)}
                  className="rounded-xl border-2 border-black bg-white px-3 py-1.5 text-xs font-bold hover:bg-neutral-100 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSaveKey}
                  className="rounded-xl border-2 border-black bg-[#B8F2E6] px-4 py-1.5 text-xs font-extrabold shadow-[2px_2px_0px_#000] hover:bg-[#86EFAC] cursor-pointer"
                >
                  Save Key
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
