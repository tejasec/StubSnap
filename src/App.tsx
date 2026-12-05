import {
  AlertCircle,
  ArrowRight,
  Braces,
  Check,
  CheckCircle2,
  Cpu,
  FileImage,
  KeyRound,
  Layers,
  Loader2,
  Play,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Terminal,
  Upload,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CodeViewer } from './components/CodeViewer.tsx';
import { LegoSchemaBlocks } from './components/LegoSchemaBlocks.tsx';
import { MockSuitePanel } from './components/MockSuitePanel.tsx';
import { UnderTheHoodDrawer } from './components/UnderTheHoodDrawer.tsx';
import { extractContractWithGemini } from './core/geminiClient.ts';
import { compileContract } from './core/generators/index.ts';
import { buildNormalizedIR, updateFlatFieldInIR } from './core/irBuilder.ts';
import {
  parseMessyCurlLocally,
  parseMessyJsonLocally,
} from './core/localParser.ts';
import { diagnoseInputMessiness } from './core/messiness.ts';
import { runVerifiedMockSuite } from './core/mockEngine.ts';
import {
  DEMO_PRESETS,
  renderSampleDocScreenshotDataUrl,
  SAMPLE_SCREENSHOT_CONTRACT,
  type DemoPreset,
} from './core/presets.ts';
import type {
  FieldType,
  GeminiModelId,
  InputMode,
  MockVibe,
  NormalizedContractIR,
  TargetLanguage,
} from './core/types.ts';

const API_KEY_STORAGE = 'specforge_gemini_api_key';

const LOADING_STEPS = [
  'Reading the mess...',
  'Sorting the shapes...',
  'Stress-testing mocks...',
] as const;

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

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export default function App() {
  const initialPreset = DEMO_PRESETS[0];

  const [mode, setMode] = useState<InputMode>(initialPreset.mode);
  const [curlText, setCurlText] = useState<string>(initialPreset.rawText ?? '');
  const [jsonText, setJsonText] = useState<string>(
    DEMO_PRESETS[1].rawText ?? ''
  );
  const [screenshotUrl, setScreenshotUrl] = useState<string>('');
  const [screenshotIsPreset, setScreenshotIsPreset] = useState<boolean>(false);

  const [model, setModel] = useState<GeminiModelId>('gemini-4-hydrogen');
  const [apiKey, setApiKey] = useState<string>(getInitialApiKey);
  const [showKeyModal, setShowKeyModal] = useState<boolean>(false);
  const [draftKey, setDraftKey] = useState<string>(apiKey);

  const [language, setLanguage] = useState<TargetLanguage>('typescript');
  const [mockTarget, setMockTarget] = useState<'response' | 'request'>('response');
  const [mockVibe, setMockVibe] = useState<MockVibe>('normal');
  const [isExtracting, setIsExtracting] = useState<boolean>(false);
  const [loadingStep, setLoadingStep] = useState<number>(0);
  const [showUnderHood, setShowUnderHood] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [ir, setIr] = useState<NormalizedContractIR>(() =>
    buildNormalizedIR(parseMessyCurlLocally(initialPreset.rawText ?? ''), {
      sourceMode: 'curl',
      extractionEngine: 'local-deterministic',
    })
  );

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const activeText = mode === 'curl' ? curlText : mode === 'json' ? jsonText : '';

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

  useEffect(() => {
    if (mockTarget === 'response' && !ir.responseSchema && ir.requestSchema) {
      setMockTarget('request');
    } else if (mockTarget === 'request' && !ir.requestSchema && ir.responseSchema) {
      setMockTarget('response');
    }
  }, [ir, mockTarget]);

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
      const nextIr = buildNormalizedIR(parseMessyCurlLocally(preset.rawText), {
        sourceMode: 'curl',
        extractionEngine: 'local-deterministic',
      });
      setIr(nextIr);
    } else if (preset.mode === 'json' && preset.rawText) {
      setJsonText(preset.rawText);
      const nextIr = buildNormalizedIR(parseMessyJsonLocally(preset.rawText), {
        sourceMode: 'json',
        extractionEngine: 'local-deterministic',
      });
      setIr(nextIr);
    } else if (preset.mode === 'screenshot' && preset.screenshotContract) {
      const rendered = renderSampleDocScreenshotDataUrl();
      setScreenshotUrl(rendered);
      setScreenshotIsPreset(true);
      const nextIr = buildNormalizedIR(preset.screenshotContract, {
        sourceMode: 'screenshot',
        extractionEngine: 'demo-preset',
      });
      setIr(nextIr);
    }
  };

  const handleExtract = async (forceGemini = false) => {
    setErrorMsg(null);
    setIsExtracting(true);
    setLoadingStep(0);

    try {
      const hasKey = apiKey.trim().length > 0;

      if (mode === 'screenshot') {
        if (hasKey) {
          setLoadingStep(1);
          const nextIr = await extractContractWithGemini({
            apiKey,
            model,
            mode: 'screenshot',
            imageDataUrl: screenshotUrl,
          });
          setLoadingStep(2);
          await waitMs(140);
          setIr(nextIr);
          return;
        }
        if (screenshotIsPreset && !forceGemini) {
          await waitMs(130);
          setLoadingStep(1);
          await waitMs(130);
          setLoadingStep(2);
          await waitMs(130);
          setIr(
            buildNormalizedIR(SAMPLE_SCREENSHOT_CONTRACT, {
              sourceMode: 'screenshot',
              extractionEngine: 'demo-preset',
            })
          );
          return;
        }
        setShowKeyModal(true);
        throw new Error(
          'Live screenshot OCR & schema extraction requires a Gemini API key. Add a key or click the Screenshot sample sticker.'
        );
      }

      const rawText = mode === 'curl' ? curlText : jsonText;
      if (hasKey) {
        setLoadingStep(1);
        const nextIr = await extractContractWithGemini({
          apiKey,
          model,
          mode,
          textInput: rawText,
        });
        setLoadingStep(2);
        await waitMs(140);
        setIr(nextIr);
        return;
      }

      if (forceGemini) {
        setShowKeyModal(true);
        throw new Error('Enter a Gemini API key to run live Gemini AI extraction.');
      }

      await waitMs(120);
      setLoadingStep(1);
      const flat =
        mode === 'curl'
          ? parseMessyCurlLocally(rawText)
          : parseMessyJsonLocally(rawText);
      await waitMs(120);
      setLoadingStep(2);
      await waitMs(120);
      setIr(
        buildNormalizedIR(flat, {
          sourceMode: mode,
          extractionEngine: 'local-deterministic',
        })
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Failed to extract contract.'
      );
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
                SpecForge
              </span>
              <span className="hidden sm:inline-block rounded-full border-2 border-black bg-[#B8F2E6] px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wide text-black shadow-[2px_2px_0px_#000]">
                PromptWars 2026
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3">
            {/* Model Selector */}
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
              title="Inspect exact Gemini system prompt, flat IR JSON, and field-by-field validation log"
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
              Turn Messy API Snippets &amp; Screenshots into Clean, Tested Code
            </h1>
            <p className="text-xs sm:text-sm text-neutral-800 leading-relaxed">
              Drop any messy real-world input — a copied command, rough data snippet, or screenshot
              of documentation. <span className="font-bold text-black">Gemini AI</span> reads the
              mess and organizes every field once, then SpecForge turns it into ready-to-use code
              and checked sample data you can click to tweak.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
            <span className="inline-flex items-center gap-1.5 rounded-full border-2 border-black bg-[#FFADAD] px-3 py-1 shadow-[2px_2px_0px_#000]">
              1. Messy Input
            </span>
            <ArrowRight className="h-4 w-4 text-black" />
            <span className="inline-flex items-center gap-1.5 rounded-full border-2 border-black bg-[#FEF08A] px-3 py-1 shadow-[2px_2px_0px_#000]">
              2. Gemini AI Cleanup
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
                  Paste cURL, broken JSON, or an API doc screenshot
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
                    { id: 'screenshot', label: 'Screenshot', Icon: FileImage, bg: 'bg-[#FFADAD]' },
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
                {hasApiKey ? 'Gemini Live' : 'Offline Toy Mode'}
              </span>
            </div>

            {/* 3 One-Click Sample Sticker Buttons */}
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
                      : 'bg-[#FFADAD] hover:bg-[#FDA4AF]';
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
                        <button
                          type="button"
                          onClick={() => loadPreset(DEMO_PRESETS[2])}
                          className="inline-flex items-center gap-1.5 rounded-xl border-2 border-black bg-[#FFADAD] px-3 py-1.5 text-xs font-bold shadow-[2px_2px_0px_#000] hover:-translate-y-0.5 cursor-pointer"
                        >
                          <Sparkles className="h-3.5 w-3.5" />
                          <span>Load Sample Doc Snap</span>
                        </button>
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

              {/* Action Buttons: Untangle It / Snap & Verify */}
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

                {!hasApiKey && (
                  <button
                    type="button"
                    disabled={isExtracting}
                    onClick={() => void handleExtract(true)}
                    className="inline-flex items-center gap-1.5 rounded-xl border-2 border-black bg-[#FEF08A] hover:bg-[#FDE047] px-3.5 py-3 text-xs font-extrabold text-black shadow-[4px_4px_0px_#000] active:translate-x-[2px] active:translate-y-[2px] active:shadow-none transition-all cursor-pointer"
                    title="Configure Gemini API key for live AI extraction"
                  >
                    <Sparkles className="h-4 w-4" />
                    <span>Use Gemini</span>
                  </button>
                )}
              </div>
            </div>
          </section>
          </div>

          {/* RIGHT: Interactive LEGO Schema Blocks (before showing any TS/Rust code) */}
          <div className="xl:col-span-7">
            <LegoSchemaBlocks ir={ir} onUpdateField={handleFieldUpdate} />
          </div>
        </div>

        {/* BOTTOM BENTO ROW: Verified Mocks + Generated Code */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          <div className="xl:col-span-6">
            <MockSuitePanel
              ir={ir}
              report={mockReport}
              mockTarget={mockTarget}
              onChangeMockTarget={setMockTarget}
              mockVibe={mockVibe}
              onChangeMockVibe={setMockVibe}
            />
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
        model={model}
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
                + flat <code className="font-bold">response_schema</code>). Without a key, SpecForge
                still runs offline cURL/JSON untangling and the sample screenshot preset!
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
