import {
  AlertTriangle,
  Award,
  Braces,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  Cpu,
  Download,
  FileCode2,
  Loader2,
  Lock,
  Server,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Swords,
  Terminal,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { evaluateExtractionFidelity } from '../core/evalScorecard.ts';
import {
  EXTRACTION_SYSTEM_PROMPT,
  FLAT_CONTRACT_RESPONSE_SCHEMA,
} from '../core/geminiClient.ts';
import {
  LOCAL_LLM_PRESETS,
  testLocalLlmConnection,
} from '../core/localLlmClient.ts';
import { buildFieldValidationLog } from '../core/mockEngine.ts';
import {
  createSampleDemoDuelReport,
  formatDuelReportMarkdown,
  runModelDuel,
} from '../core/modelDuel.ts';
import type {
  DuelContestantConfig,
  DuelContestantId,
  EvalScorecard,
  GeminiModelId,
  LlmProviderMode,
  LocalLlmConfig,
  LocalLlmPreset,
  MockSuiteReport,
  ModelDuelEntry,
  ModelDuelReport,
  NormalizedContractIR,
  RedactionCategory,
  RedactionEvent,
} from '../core/types.ts';

export type DrawerTab =
  | 'validation'
  | 'eval'
  | 'redaction'
  | 'local'
  | 'prompt'
  | 'ir';

interface UnderTheHoodDrawerProps {
  open: boolean;
  onClose: () => void;
  ir: NormalizedContractIR;
  report: MockSuiteReport;
  scorecard?: EvalScorecard;
  model: GeminiModelId;
  geminiApiKey: string;
  rawSourceInput: string;
  imageDataUrl?: string;
  redactionHistory: RedactionEvent[];
  onClearRedactionHistory?: () => void;
  providerMode: LlmProviderMode;
  localLlmConfig: LocalLlmConfig;
  onSaveProviderSettings: (mode: LlmProviderMode, config: LocalLlmConfig) => void;
  activeTab?: DrawerTab;
  onTabChange?: (tab: DrawerTab) => void;
}

const DUEL_CONTESTANTS: DuelContestantConfig[] = [
  { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen' },
  { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite' },
  { id: 'local-openai', label: 'Local OpenAI Endpoint' },
  { id: 'local-deterministic', label: 'Local Deterministic Baseline' },
];

const REDACTION_CATEGORY_LABELS: Record<RedactionCategory, string> = {
  header: 'Headers',
  query: 'URL / Query',
  'token-prefix': 'Token Prefixes',
  'kv-secret': 'KV Secrets',
  entropy: 'High Entropy',
};

const PRESET_ORDER: LocalLlmPreset[] = ['ollama', 'llamacpp', 'jan', 'custom'];

function downloadTextFile(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function formatEngineLabel(
  ir: NormalizedContractIR,
  model: GeminiModelId,
  localModelName: string
): string {
  switch (ir.extractionEngine) {
    case 'gemini-live':
      return `Gemini (${ir.modelUsed ?? model})`;
    case 'local-llm':
      return `Local LLM (${ir.modelUsed ?? localModelName})`;
    case 'demo-preset':
      return ir.sourceMode === 'prose'
        ? 'Demo Prose Preset'
        : 'Demo Screenshot Preset';
    case 'local-deterministic':
      return 'Local Deterministic Parser';
  }
}

function DuelContestantCard({
  heading,
  entry,
}: {
  heading: string;
  entry: ModelDuelEntry;
}) {
  const gradeBg =
    entry.scorecard?.gradeLabel === 'Verified Faithful'
      ? 'bg-[#B8F2E6]'
      : entry.scorecard?.gradeLabel === 'Minor Drift'
        ? 'bg-[#FEF08A]'
        : 'bg-[#FFADAD]';

  return (
    <div className="rounded-xl border-2 border-black bg-white p-3.5 shadow-[3px_3px_0px_#000] space-y-2.5">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[10px] font-extrabold uppercase tracking-wider text-neutral-600">
            {heading}
          </div>
          <div className="text-xs font-extrabold text-black truncate">
            {entry.engineLabel}
          </div>
          <div className="font-mono text-[10px] text-neutral-600 truncate">
            {entry.modelId} • {entry.durationMs} ms
          </div>
        </div>
        <span
          className={`shrink-0 rounded-full border-2 border-black px-2 py-0.5 text-[10px] font-extrabold uppercase ${
            entry.status === 'ok' ? 'bg-[#B8F2E6]' : 'bg-[#FFADAD]'
          }`}
        >
          {entry.status === 'ok' ? 'OK' : 'ERROR'}
        </span>
      </div>

      {entry.status === 'error' ? (
        <div className="rounded-lg border border-black bg-[#FFE4E6] p-2 text-[11px] font-medium text-black">
          {entry.error ?? 'Contestant execution failed.'}
        </div>
      ) : entry.scorecard ? (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <span className="font-mono text-sm font-black text-black">
              {entry.scorecard.overallFidelityScore}/100
            </span>
            <span
              className={`rounded-full border border-black px-2 py-0.5 text-[10px] font-extrabold ${gradeBg}`}
            >
              {entry.scorecard.gradeLabel}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-1.5 text-[11px]">
            <div className="rounded-lg border border-black/40 bg-[#FFFDF7] px-2 py-1">
              <div className="text-[10px] font-bold text-neutral-600">Schema Pass</div>
              <div className="font-mono font-extrabold text-black">
                {entry.scorecard.schemaPassRate}%
              </div>
            </div>
            <div className="rounded-lg border border-black/40 bg-[#FFFDF7] px-2 py-1">
              <div className="text-[10px] font-bold text-neutral-600">Hallucinated</div>
              <div className="font-mono font-extrabold text-black">
                {entry.scorecard.hallucinatedKeys === null
                  ? 'N/A (Visual)'
                  : entry.scorecard.hallucinatedKeys.length}
              </div>
            </div>
            <div className="rounded-lg border border-black/40 bg-[#FFFDF7] px-2 py-1">
              <div className="text-[10px] font-bold text-neutral-600">Dropped</div>
              <div className="font-mono font-extrabold text-black">
                {entry.scorecard.droppedNestedKeys === null
                  ? 'N/A (Visual)'
                  : entry.scorecard.droppedNestedKeys.length}
              </div>
            </div>
            <div className="rounded-lg border border-black/40 bg-[#FFFDF7] px-2 py-1">
              <div className="text-[10px] font-bold text-neutral-600">Coerced / Inferred</div>
              <div className="font-mono font-extrabold text-black">
                {entry.scorecard.coercedTypes.length} / {entry.scorecard.inferredKeys.length}
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function UnderTheHoodDrawer({
  open,
  onClose,
  ir,
  report,
  scorecard: scorecardProp,
  model,
  geminiApiKey,
  rawSourceInput,
  imageDataUrl,
  redactionHistory,
  onClearRedactionHistory,
  providerMode,
  localLlmConfig,
  onSaveProviderSettings,
  activeTab,
  onTabChange,
}: UnderTheHoodDrawerProps) {
  const [internalTab, setInternalTab] = useState<DrawerTab>('validation');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Model Duel state
  const [contestantAId, setContestantAId] =
    useState<DuelContestantId>('gemini-4-hydrogen');
  const [contestantBId, setContestantBId] =
    useState<DuelContestantId>('local-openai');
  const [isDueling, setIsDueling] = useState<boolean>(false);
  const [duelReport, setDuelReport] = useState<ModelDuelReport | null>(null);
  const [duelError, setDuelError] = useState<string | null>(null);

  // Local endpoint test state
  const [isTestingConn, setIsTestingConn] = useState<boolean>(false);
  const [connResult, setConnResult] = useState<{
    ok: boolean;
    models: string[];
    error?: string;
  } | null>(null);

  const tab = activeTab ?? internalTab;
  const setTab = (next: DrawerTab) => {
    setInternalTab(next);
    onTabChange?.(next);
  };

  useEffect(() => {
    setDuelReport(null);
    setDuelError(null);
  }, [ir.id]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const fieldLog = useMemo(() => buildFieldValidationLog(ir, report), [ir, report]);
  const passedFieldsCount = fieldLog.filter((entry) => entry.passed).length;

  const evalSourceInput = rawSourceInput || ir.rawSourceInput || '';

  const computedScorecard = useMemo(
    () =>
      scorecardProp ?? evaluateExtractionFidelity(evalSourceInput, ir, report),
    [scorecardProp, evalSourceInput, ir, report]
  );
  const scorecard = computedScorecard;

  const redactionStats = useMemo(() => {
    const byCategory: Record<RedactionCategory, number> = {
      header: 0,
      query: 0,
      'token-prefix': 0,
      'kv-secret': 0,
      entropy: 0,
    };
    for (const ev of redactionHistory) {
      byCategory[ev.category] += 1;
    }
    return { total: redactionHistory.length, byCategory };
  }, [redactionHistory]);

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // ignore clipboard errors
    }
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1500);
  };

  const handleRunLiveDuel = async () => {
    setIsDueling(true);
    setDuelError(null);
    try {
      const a =
        DUEL_CONTESTANTS.find((c) => c.id === contestantAId) ??
        DUEL_CONTESTANTS[0];
      const b =
        DUEL_CONTESTANTS.find((c) => c.id === contestantBId) ??
        DUEL_CONTESTANTS[2];

      const result = await runModelDuel({
        mode: ir.sourceMode,
        rawInput: evalSourceInput,
        imageDataUrl,
        contestantA: a,
        contestantB: b,
        geminiApiKey,
        localLlmConfig,
      });
      setDuelReport(result);
    } catch (err) {
      setDuelError(
        err instanceof Error ? err.message : 'Model Duel execution failed.'
      );
    } finally {
      setIsDueling(false);
    }
  };

  const handleRunSampleDemoDuel = () => {
    setDuelError(null);
    const demo = createSampleDemoDuelReport(evalSourceInput, ir);
    setDuelReport(demo);
  };

  const handleTestConnection = async () => {
    setIsTestingConn(true);
    try {
      const res = await testLocalLlmConnection(localLlmConfig);
      setConnResult(res);
    } finally {
      setIsTestingConn(false);
    }
  };

  if (!open) return null;

  const scorecardGradeBg =
    scorecard.gradeLabel === 'Verified Faithful'
      ? 'bg-[#B8F2E6]'
      : scorecard.gradeLabel === 'Minor Drift'
        ? 'bg-[#FEF08A]'
        : 'bg-[#FFADAD]';

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/45 backdrop-blur-xs">
      <div className="flex-1" onClick={onClose} aria-hidden="true" />
      <aside
        role="dialog"
        aria-label="Under the Hood Technical Inspector"
        className="w-full max-w-2xl h-full bg-[#FFFDF7] border-l-4 border-black shadow-[-8px_0px_0px_#000] flex flex-col overflow-hidden"
      >
        {/* Drawer Header */}
        <div className="flex items-center justify-between gap-3 border-b-2 border-black bg-[#FEF08A] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border-2 border-black bg-white shadow-[2px_2px_0px_#000]">
              <Terminal className="h-4 w-4 text-black" />
            </div>
            <div>
              <h2 className="font-display text-base font-bold text-black">
                Under the Hood — Judge Inspector
              </h2>
              <p className="text-[11px] font-medium text-neutral-800">
                Eval scorecard, pre-flight secret audit, local endpoint config &amp; IR inspection
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Under the Hood drawer"
            className="rounded-xl border-2 border-black bg-white p-1.5 text-black shadow-[2px_2px_0px_#000] hover:bg-[#FFADAD] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Drawer Tabs */}
        <div className="flex flex-wrap items-center gap-2 border-b-2 border-black bg-[#FFF8E7] px-5 py-2.5">
          {(
            [
              {
                id: 'validation',
                label: `Validation Log (${passedFieldsCount}/${fieldLog.length})`,
                Icon: ClipboardCheck,
                bg: 'bg-[#B8F2E6]',
              },
              {
                id: 'eval',
                label: 'Eval Scorecard',
                Icon: Award,
                bg: 'bg-[#E9D5FF]',
              },
              {
                id: 'redaction',
                label: `Redaction Log (${redactionStats.total})`,
                Icon: Lock,
                bg: 'bg-[#FFADAD]',
              },
              {
                id: 'local',
                label: 'Local Endpoint',
                Icon: Server,
                bg: 'bg-[#BAE6FD]',
              },
              {
                id: 'prompt',
                label: 'Gemini Prompt & Schema',
                Icon: Sparkles,
                bg: 'bg-[#FEF08A]',
              },
              {
                id: 'ir',
                label: 'Intermediate JSON IR',
                Icon: Braces,
                bg: 'bg-[#FED7AA]',
              },
            ] as const
          ).map(({ id, label, Icon, bg }) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`inline-flex items-center gap-1.5 rounded-full border-2 border-black px-3 py-1 text-xs font-bold transition-all cursor-pointer ${
                tab === id
                  ? `${bg} shadow-[2px_2px_0px_#000]`
                  : 'bg-white hover:bg-neutral-100'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{label}</span>
            </button>
          ))}
        </div>

        {/* Drawer Body */}
        <div className="flex-1 overflow-auto p-5 space-y-5">
          {tab === 'validation' && (
            <>
              {/* Pipeline Meta Strip */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="rounded-xl border-2 border-black bg-white p-3 shadow-[3px_3px_0px_#000]">
                  <div className="text-[10px] font-extrabold uppercase tracking-wider text-neutral-600">
                    Extraction Engine
                  </div>
                  <div className="mt-1 font-mono text-xs font-bold text-black">
                    {formatEngineLabel(ir, model, localLlmConfig.modelName)}
                  </div>
                </div>
                <div className="rounded-xl border-2 border-black bg-[#B8F2E6] p-3 shadow-[3px_3px_0px_#000]">
                  <div className="text-[10px] font-extrabold uppercase tracking-wider text-neutral-800">
                    Field Schema Checks
                  </div>
                  <div className="mt-1 font-mono text-xs font-extrabold text-black">
                    {passedFieldsCount}/{fieldLog.length} Fields Passed
                  </div>
                </div>
                <div className="rounded-xl border-2 border-black bg-[#FEF08A] p-3 shadow-[3px_3px_0px_#000]">
                  <div className="text-[10px] font-extrabold uppercase tracking-wider text-neutral-800">
                    IR Faithfulness
                  </div>
                  <div className="mt-1 font-mono text-xs font-extrabold text-black">
                    {ir.overallConfidence}% Confidence
                  </div>
                </div>
              </div>

              {/* Faithfulness Notes */}
              {ir.faithfulnessNotes.length > 0 && (
                <div className="rounded-xl border-2 border-black bg-[#FEF08A]/70 p-3.5 space-y-1.5 shadow-[3px_3px_0px_#000]">
                  <div className="flex items-center gap-1.5 text-xs font-extrabold text-black">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    <span>Contract Faithfulness Notes</span>
                  </div>
                  <ul className="list-disc pl-5 space-y-1 text-xs text-neutral-900">
                    {ir.faithfulnessNotes.map((note, idx) => (
                      <li key={idx}>{note}</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Params & Redacted Credentials */}
              {ir.params.length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-xs font-extrabold uppercase tracking-wider text-black">
                    Endpoint Parameters ({ir.params.length})
                  </h3>
                  <div className="space-y-1.5">
                    {ir.params.map((p, idx) => (
                      <div
                        key={`${p.location}-${p.name}-${idx}`}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border-2 border-black bg-white px-3 py-2 text-xs shadow-[2px_2px_0px_#000]"
                      >
                        <div className="flex items-center gap-2">
                          <span className="rounded border border-black bg-[#BAE6FD] px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase">
                            {p.location}
                          </span>
                          <code className="font-bold text-black">{p.name}</code>
                          {p.redacted && (
                            <span className="inline-flex items-center gap-1 rounded-full border border-black bg-[#FFADAD] px-2 py-0.5 text-[10px] font-extrabold">
                              <Lock className="h-2.5 w-2.5" />
                              Redacted
                            </span>
                          )}
                        </div>
                        <span className="font-mono text-[11px] font-semibold text-neutral-700">
                          {p.type} • {p.required ? 'required' : 'optional'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Field-by-Field Deterministic Validation Log */}
              <div className="space-y-2">
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-black">
                  Deterministic Validation Log (Field-by-Field)
                </h3>
                <div className="space-y-2">
                  {fieldLog.map((entry, idx) => (
                    <div
                      key={`${entry.target}-${entry.path}-${idx}`}
                      className="rounded-xl border-2 border-black bg-white p-3 shadow-[2px_2px_0px_#000] space-y-1.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className={`rounded border border-black px-1.5 py-0.5 font-mono text-[10px] font-extrabold ${
                              entry.target === 'request'
                                ? 'bg-[#FEF08A] text-black'
                                : 'bg-black text-white'
                            }`}
                          >
                            {entry.target === 'request' ? 'REQ' : 'RES'}
                          </span>
                          <code className="font-mono text-xs font-extrabold text-black truncate">
                            {entry.path}
                          </code>
                        </div>

                        <div className="flex items-center gap-1.5">
                          {entry.edgeCatchesOnField > 0 && (
                            <span className="rounded-full border border-black bg-[#BAE6FD] px-2 py-0.5 text-[10px] font-bold">
                              {entry.edgeCatchesOnField} edge caught
                            </span>
                          )}
                          <span
                            className={`inline-flex items-center gap-1 rounded-full border-2 border-black px-2.5 py-0.5 text-[10px] font-extrabold ${
                              entry.passed ? 'bg-[#B8F2E6]' : 'bg-[#FFADAD]'
                            }`}
                          >
                            {entry.passed ? (
                              <CheckCircle2 className="h-3 w-3" />
                            ) : (
                              <XCircle className="h-3 w-3" />
                            )}
                            {entry.passed ? 'PASS' : 'FAIL'}
                          </span>
                        </div>
                      </div>

                      <div className="font-mono text-[11px] font-semibold text-neutral-700">
                        {entry.rule} • confidence: {entry.confidence}
                      </div>
                      <div className="text-[11px] text-neutral-800">
                        {entry.detail}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}

          {tab === 'eval' && (
            <div className="space-y-5">
              {/* Scorecard Overview */}
              <div className="rounded-2xl border-2 border-black bg-white p-4 shadow-[3px_3px_0px_#000] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-[10px] font-extrabold uppercase tracking-wider text-neutral-600">
                      Deterministic Extraction Fidelity
                    </div>
                    <div className="flex items-baseline gap-2 mt-0.5">
                      <span className="font-display text-2xl font-black text-black">
                        {scorecard.overallFidelityScore}/100
                      </span>
                      <span
                        className={`rounded-full border-2 border-black px-2.5 py-0.5 text-xs font-extrabold ${scorecardGradeBg}`}
                      >
                        {scorecard.gradeLabel}
                      </span>
                    </div>
                  </div>
                  <div className="text-right space-y-1">
                    <span className="inline-block rounded-full border-2 border-black bg-[#BAE6FD] px-2.5 py-0.5 font-mono text-[10px] font-bold">
                      {scorecard.groundTruthKind}
                    </span>
                    <div className="font-mono text-xs font-extrabold text-black">
                      Schema Pass Rate: {scorecard.schemaPassRate}%
                    </div>
                  </div>
                </div>

                {/* 4 Metric Cards */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <div className="rounded-xl border-2 border-black bg-[#FFFDF7] p-2.5">
                    <div className="text-[10px] font-extrabold uppercase text-neutral-600">
                      Hallucinated Keys
                    </div>
                    <div className="mt-1 font-mono text-sm font-black text-black">
                      {scorecard.hallucinatedKeys === null
                        ? 'N/A (Visual source)'
                        : scorecard.hallucinatedKeys.length}
                    </div>
                  </div>
                  <div className="rounded-xl border-2 border-black bg-[#FEF08A]/70 p-2.5">
                    <div className="text-[10px] font-extrabold uppercase text-neutral-700">
                      Inferred Keys
                    </div>
                    <div className="mt-1 font-mono text-sm font-black text-black">
                      {scorecard.inferredKeys.length}
                    </div>
                  </div>
                  <div className="rounded-xl border-2 border-black bg-[#FFFDF7] p-2.5">
                    <div className="text-[10px] font-extrabold uppercase text-neutral-600">
                      Dropped Nested Keys
                    </div>
                    <div className="mt-1 font-mono text-sm font-black text-black">
                      {scorecard.droppedNestedKeys === null
                        ? 'N/A (Visual source)'
                        : scorecard.droppedNestedKeys.length}
                    </div>
                  </div>
                  <div className="rounded-xl border-2 border-black bg-[#E9D5FF]/70 p-2.5">
                    <div className="text-[10px] font-extrabold uppercase text-neutral-700">
                      Coerced Types
                    </div>
                    <div className="mt-1 font-mono text-sm font-black text-black">
                      {scorecard.coercedTypes.length}
                    </div>
                  </div>
                </div>

                {/* Key Details */}
                {scorecard.hallucinatedKeys && scorecard.hallucinatedKeys.length > 0 && (
                  <div className="rounded-xl border-2 border-black bg-[#FFADAD]/70 p-2.5 space-y-1">
                    <div className="text-[11px] font-extrabold text-black">
                      Ungrounded Hallucinated Keys
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {scorecard.hallucinatedKeys.map((k) => (
                        <code
                          key={k}
                          className="rounded border border-black bg-white px-1.5 py-0.5 font-mono text-[10px] font-bold"
                        >
                          {k}
                        </code>
                      ))}
                    </div>
                  </div>
                )}

                {scorecard.inferredKeys.length > 0 && (
                  <div className="rounded-xl border-2 border-black bg-[#FEF08A]/60 p-2.5 space-y-1">
                    <div className="text-[11px] font-extrabold text-black">
                      Documented Inferred Keys (Low Confidence)
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {scorecard.inferredKeys.map((k) => (
                        <code
                          key={k}
                          className="rounded border border-black bg-white px-1.5 py-0.5 font-mono text-[10px] font-bold"
                        >
                          {k}
                        </code>
                      ))}
                    </div>
                  </div>
                )}

                {scorecard.droppedNestedKeys && scorecard.droppedNestedKeys.length > 0 && (
                  <div className="rounded-xl border-2 border-black bg-[#FED7AA]/70 p-2.5 space-y-1">
                    <div className="text-[11px] font-extrabold text-black">
                      Dropped Nested Keys
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {scorecard.droppedNestedKeys.map((k) => (
                        <code
                          key={k}
                          className="rounded border border-black bg-white px-1.5 py-0.5 font-mono text-[10px] font-bold"
                        >
                          {k}
                        </code>
                      ))}
                    </div>
                  </div>
                )}

                {scorecard.coercedTypes.length > 0 && (
                  <div className="rounded-xl border-2 border-black bg-[#FFFDF7] p-2.5 space-y-1.5">
                    <div className="text-[11px] font-extrabold text-black">
                      Type Coercions ({scorecard.coercedTypes.length})
                    </div>
                    <ul className="space-y-1 text-[11px]">
                      {scorecard.coercedTypes.map((c, idx) => (
                        <li key={`${c.path}-${idx}`} className="font-mono">
                          <span className="font-bold">{c.path}</span>: {c.rawType} →{' '}
                          {c.extractedType}{' '}
                          <span className="font-sans text-neutral-700">({c.reason})</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                <ul className="list-disc pl-5 space-y-1 text-[11px] text-neutral-800">
                  {scorecard.summaryNotes.map((note, idx) => (
                    <li key={idx}>{note}</li>
                  ))}
                </ul>
              </div>

              {/* Model Duel Runner */}
              <div className="rounded-2xl border-2 border-black bg-[#FFF8E7] p-4 shadow-[3px_3px_0px_#000] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Swords className="h-4 w-4 text-black" />
                    <h3 className="font-display text-sm font-bold text-black">
                      Model Duel — Head-to-Head Evaluation
                    </h3>
                  </div>
                  <span className="rounded-full border border-black bg-white px-2 py-0.5 text-[10px] font-bold">
                    Pre-flight scrubbed input
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label
                      htmlFor="duel-contestant-a"
                      className="block text-[10px] font-extrabold uppercase tracking-wider text-neutral-700"
                    >
                      Contestant A
                    </label>
                    <select
                      id="duel-contestant-a"
                      value={contestantAId}
                      onChange={(e) =>
                        setContestantAId(e.target.value as DuelContestantId)
                      }
                      className="w-full rounded-xl border-2 border-black bg-white px-2.5 py-2 font-mono text-xs font-bold text-black shadow-[2px_2px_0px_#000]"
                    >
                      {DUEL_CONTESTANTS.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor="duel-contestant-b"
                      className="block text-[10px] font-extrabold uppercase tracking-wider text-neutral-700"
                    >
                      Contestant B
                    </label>
                    <select
                      id="duel-contestant-b"
                      value={contestantBId}
                      onChange={(e) =>
                        setContestantBId(e.target.value as DuelContestantId)
                      }
                      className="w-full rounded-xl border-2 border-black bg-white px-2.5 py-2 font-mono text-xs font-bold text-black shadow-[2px_2px_0px_#000]"
                    >
                      {DUEL_CONTESTANTS.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={isDueling}
                    onClick={() => void handleRunLiveDuel()}
                    className="inline-flex items-center gap-1.5 rounded-xl border-2 border-black bg-[#B8F2E6] hover:bg-[#86EFAC] disabled:opacity-60 px-3.5 py-2 text-xs font-extrabold text-black shadow-[2px_2px_0px_#000] cursor-pointer"
                  >
                    {isDueling ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        <span>Running Duel...</span>
                      </>
                    ) : (
                      <>
                        <Swords className="h-3.5 w-3.5" />
                        <span>Run Model Duel</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    disabled={isDueling}
                    onClick={handleRunSampleDemoDuel}
                    className="inline-flex items-center gap-1.5 rounded-xl border-2 border-black bg-[#FEF08A] hover:bg-[#FDE047] px-3.5 py-2 text-xs font-extrabold text-black shadow-[2px_2px_0px_#000] cursor-pointer"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>Run Sample Duel Demo</span>
                  </button>
                </div>

                {duelError && (
                  <div className="rounded-xl border-2 border-black bg-[#FFADAD] p-2.5 text-xs font-bold text-black">
                    {duelError}
                  </div>
                )}

                {duelReport && (
                  <div className="space-y-3 pt-1">
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border-2 border-black bg-white px-3 py-2 shadow-[2px_2px_0px_#000]">
                      <div className="space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-extrabold text-black">
                            Winner: {duelReport.winnerLabel}
                          </span>
                          {duelReport.isDemoSimulation && (
                            <span className="rounded-full border border-black bg-[#FEF08A] px-2 py-0.5 text-[10px] font-extrabold">
                              Demo Comparison
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-neutral-700">
                          Secrets scrubbed pre-flight: {duelReport.redactionCount} • Mode:{' '}
                          <code className="font-mono font-bold">{duelReport.mode}</code>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            downloadTextFile(
                              `stubsnap-model-duel-${duelReport.id}.md`,
                              formatDuelReportMarkdown(duelReport),
                              'text/markdown;charset=utf-8'
                            )
                          }
                          className="inline-flex items-center gap-1 rounded-lg border-2 border-black bg-[#E9D5FF] hover:bg-[#D8B4FE] px-2.5 py-1 text-[11px] font-extrabold shadow-[2px_2px_0px_#000] cursor-pointer"
                        >
                          <Download className="h-3 w-3" />
                          <span>Export .md</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            downloadTextFile(
                              `stubsnap-model-duel-${duelReport.id}.json`,
                              JSON.stringify(duelReport, null, 2),
                              'application/json;charset=utf-8'
                            )
                          }
                          className="inline-flex items-center gap-1 rounded-lg border-2 border-black bg-[#BAE6FD] hover:bg-[#7DD3FC] px-2.5 py-1 text-[11px] font-extrabold shadow-[2px_2px_0px_#000] cursor-pointer"
                        >
                          <Download className="h-3 w-3" />
                          <span>Export .json</span>
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <DuelContestantCard
                        heading="Contestant A"
                        entry={duelReport.contestantA}
                      />
                      <DuelContestantCard
                        heading="Contestant B"
                        entry={duelReport.contestantB}
                      />
                    </div>

                    {duelReport.keyDiff.length > 0 && (
                      <div className="rounded-xl border-2 border-black bg-white p-3 space-y-2 shadow-[2px_2px_0px_#000]">
                        <div className="text-xs font-extrabold text-black">
                          Field-by-Field Divergence ({duelReport.keyDiff.length})
                        </div>
                        <div className="overflow-x-auto">
                          <table className="w-full text-left font-mono text-[11px] border-collapse">
                            <thead>
                              <tr className="border-b-2 border-black text-[10px] uppercase text-neutral-600">
                                <th className="py-1 pr-2">Field</th>
                                <th className="py-1 pr-2">A</th>
                                <th className="py-1">B</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-black/15">
                              {duelReport.keyDiff.map((diff) => (
                                <tr key={diff.path}>
                                  <td className="py-1 pr-2 font-bold text-black">
                                    {diff.path}
                                  </td>
                                  <td className="py-1 pr-2 text-neutral-800">
                                    {diff.typeA ?? '—'}
                                  </td>
                                  <td className="py-1 text-neutral-800">
                                    {diff.typeB ?? '—'}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'redaction' && (
            <div className="space-y-4">
              {/* Privacy Guarantee Banner */}
              <div className="rounded-xl border-2 border-black bg-[#B8F2E6] p-3.5 shadow-[3px_3px_0px_#000] flex items-start gap-2.5">
                <ShieldCheck className="h-5 w-5 shrink-0 mt-0.5 text-black" />
                <div className="space-y-0.5 text-xs">
                  <div className="font-extrabold text-black">
                    Raw secrets never leave your browser
                  </div>
                  <p className="text-neutral-800 leading-relaxed">
                    Every cURL, JSON, and prose payload passes through local deterministic regex &amp;
                    Shannon entropy scrubbing before any LLM call or parser run. Only irreversible
                    masked previews and placeholders appear below.
                  </p>
                </div>
              </div>

              {/* Total + Category Breakdown */}
              <div className="rounded-xl border-2 border-black bg-white p-3.5 shadow-[3px_3px_0px_#000] space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="rounded-full border-2 border-black bg-[#FFADAD] px-3 py-0.5 font-mono text-xs font-extrabold">
                      {redactionStats.total} Total Scrubbed
                    </span>
                    <span className="text-[11px] font-semibold text-neutral-600">
                      Session pre-flight audit trail
                    </span>
                  </div>

                  {redactionStats.total > 0 && onClearRedactionHistory && (
                    <button
                      type="button"
                      onClick={onClearRedactionHistory}
                      className="inline-flex items-center gap-1 rounded-lg border-2 border-black bg-white hover:bg-[#FFADAD] px-2.5 py-1 text-[11px] font-bold cursor-pointer"
                    >
                      <Trash2 className="h-3 w-3" />
                      <span>Clear Log</span>
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {(Object.keys(REDACTION_CATEGORY_LABELS) as RedactionCategory[]).map(
                    (cat) => (
                      <span
                        key={cat}
                        className="rounded-full border border-black bg-[#FFFDF7] px-2.5 py-0.5 text-[11px] font-bold"
                      >
                        {REDACTION_CATEGORY_LABELS[cat]}:{' '}
                        <span className="font-mono font-extrabold">
                          {redactionStats.byCategory[cat]}
                        </span>
                      </span>
                    )
                  )}
                </div>
              </div>

              {/* Chronological Redaction Table */}
              {redactionHistory.length === 0 ? (
                <div className="rounded-xl border-2 border-dashed border-black bg-white p-6 text-center text-xs font-semibold text-neutral-600">
                  No secrets detected in the inputs processed during this session yet.
                </div>
              ) : (
                <div className="rounded-xl border-2 border-black bg-white shadow-[3px_3px_0px_#000] overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-[11px] border-collapse">
                      <thead className="border-b-2 border-black bg-[#FFF8E7] text-[10px] uppercase tracking-wider text-neutral-700">
                        <tr>
                          <th className="px-3 py-2">Rule / Category</th>
                          <th className="px-3 py-2">Masked Preview</th>
                          <th className="px-3 py-2">Placeholder</th>
                          <th className="px-3 py-2">Entropy</th>
                          <th className="px-3 py-2">Target</th>
                          <th className="px-3 py-2">Time</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-black/15">
                        {redactionHistory.map((ev, idx) => (
                          <tr key={`${ev.id}-${idx}`} className="hover:bg-[#FFFDF7]">
                            <td className="px-3 py-2 align-top">
                              <div className="font-mono font-bold text-black">{ev.rule}</div>
                              <span className="inline-block mt-0.5 rounded border border-black bg-[#FEF08A] px-1.5 py-0.2 text-[9px] font-extrabold uppercase">
                                {ev.category}
                              </span>
                            </td>
                            <td className="px-3 py-2 font-mono font-bold text-rose-800 align-top">
                              {ev.maskedPreview}
                            </td>
                            <td className="px-3 py-2 font-mono text-black align-top">
                              {ev.placeholder}
                            </td>
                            <td className="px-3 py-2 font-mono text-neutral-700 align-top">
                              {typeof ev.entropyScore === 'number'
                                ? `${ev.entropyScore} bits`
                                : '—'}
                            </td>
                            <td className="px-3 py-2 font-mono text-[10px] align-top">
                              <span className="rounded border border-black/50 bg-[#BAE6FD]/60 px-1.5 py-0.5 font-bold">
                                {ev.target}
                              </span>
                            </td>
                            <td className="px-3 py-2 font-mono text-[10px] text-neutral-600 align-top whitespace-nowrap">
                              {new Date(ev.timestamp).toLocaleTimeString()}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === 'local' && (
            <div className="space-y-4">
              {/* Active Provider Switch */}
              <div className="rounded-xl border-2 border-black bg-white p-4 shadow-[3px_3px_0px_#000] space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-extrabold uppercase tracking-wider text-black">
                    Active AI Extraction Provider
                  </h3>
                  <span className="rounded-full border border-black bg-[#B8F2E6] px-2 py-0.5 text-[10px] font-bold">
                    Saved in browser storage
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => onSaveProviderSettings('gemini', localLlmConfig)}
                    className={`rounded-xl border-2 border-black p-3 text-left transition-all cursor-pointer ${
                      providerMode === 'gemini'
                        ? 'bg-[#FEF08A] shadow-[3px_3px_0px_#000]'
                        : 'bg-[#FFFDF7] hover:bg-neutral-100'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-extrabold text-black flex items-center gap-1.5">
                        <Sparkles className="h-3.5 w-3.5" />
                        <span>Gemini Cloud</span>
                      </span>
                      {providerMode === 'gemini' && (
                        <CheckCircle2 className="h-4 w-4 text-black" />
                      )}
                    </div>
                    <p className="mt-1 text-[11px] text-neutral-700">
                      Uses Google Gemini structured JSON extraction + Vision screenshots.
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      onSaveProviderSettings('local-openai', localLlmConfig)
                    }
                    className={`rounded-xl border-2 border-black p-3 text-left transition-all cursor-pointer ${
                      providerMode === 'local-openai'
                        ? 'bg-[#BAE6FD] shadow-[3px_3px_0px_#000]'
                        : 'bg-[#FFFDF7] hover:bg-neutral-100'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-extrabold text-black flex items-center gap-1.5">
                        <Cpu className="h-3.5 w-3.5" />
                        <span>Local OpenAI-Compatible</span>
                      </span>
                      {providerMode === 'local-openai' && (
                        <CheckCircle2 className="h-4 w-4 text-black" />
                      )}
                    </div>
                    <p className="mt-1 text-[11px] text-neutral-700">
                      Routes messy prose &amp; AI escalation to your own local endpoint.
                    </p>
                  </button>
                </div>
              </div>

              {/* Endpoint Configuration */}
              <div className="rounded-xl border-2 border-black bg-white p-4 shadow-[3px_3px_0px_#000] space-y-3">
                <div className="text-xs font-extrabold uppercase tracking-wider text-black">
                  OpenAI-Compatible Endpoint Settings
                </div>

                {/* Preset Chips */}
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11px] font-bold text-neutral-700">
                    Quick Presets:
                  </span>
                  {PRESET_ORDER.map((presetKey) => {
                    const meta = LOCAL_LLM_PRESETS[presetKey];
                    const active = localLlmConfig.preset === presetKey;
                    return (
                      <button
                        key={presetKey}
                        type="button"
                        onClick={() => {
                          setConnResult(null);
                          onSaveProviderSettings(providerMode, {
                            ...localLlmConfig,
                            preset: presetKey,
                            baseUrl:
                              presetKey === 'custom' && localLlmConfig.baseUrl.trim()
                                ? localLlmConfig.baseUrl
                                : meta.defaultBaseUrl,
                            modelName:
                              presetKey === 'custom' && localLlmConfig.modelName.trim()
                                ? localLlmConfig.modelName
                                : meta.defaultModel,
                          });
                        }}
                        className={`rounded-full border-2 border-black px-3 py-1 text-xs font-bold transition-all cursor-pointer ${
                          active
                            ? 'bg-[#BAE6FD] shadow-[2px_2px_0px_#000]'
                            : 'bg-[#FFFDF7] hover:bg-neutral-100'
                        }`}
                      >
                        {presetKey === 'custom' ? 'Custom' : meta.label}
                      </button>
                    );
                  })}
                </div>

                <div className="space-y-2.5">
                  <div>
                    <label
                      htmlFor="local-llm-base-url"
                      className="block text-[11px] font-extrabold uppercase tracking-wider text-black mb-1"
                    >
                      Base URL
                    </label>
                    <input
                      id="local-llm-base-url"
                      type="text"
                      value={localLlmConfig.baseUrl}
                      onChange={(e) => {
                        setConnResult(null);
                        onSaveProviderSettings(providerMode, {
                          ...localLlmConfig,
                          baseUrl: e.target.value,
                        });
                      }}
                      placeholder="http://localhost:11434/v1"
                      className="w-full rounded-xl border-2 border-black bg-[#FFFDF7] px-3 py-2 font-mono text-xs text-black focus:bg-white focus:outline-none focus:ring-2 focus:ring-black"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="local-llm-model-name"
                      className="block text-[11px] font-extrabold uppercase tracking-wider text-black mb-1"
                    >
                      Model Name
                    </label>
                    <input
                      id="local-llm-model-name"
                      type="text"
                      value={localLlmConfig.modelName}
                      onChange={(e) =>
                        onSaveProviderSettings(providerMode, {
                          ...localLlmConfig,
                          modelName: e.target.value,
                        })
                      }
                      placeholder="qwen2.5:3b"
                      className="w-full rounded-xl border-2 border-black bg-[#FFFDF7] px-3 py-2 font-mono text-xs text-black focus:bg-white focus:outline-none focus:ring-2 focus:ring-black"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="local-llm-api-key"
                      className="block text-[11px] font-extrabold uppercase tracking-wider text-black mb-1"
                    >
                      Optional Local API Key
                    </label>
                    <input
                      id="local-llm-api-key"
                      type="password"
                      value={localLlmConfig.apiKey}
                      onChange={(e) =>
                        onSaveProviderSettings(providerMode, {
                          ...localLlmConfig,
                          apiKey: e.target.value,
                        })
                      }
                      placeholder="Leave blank for unauthenticated local servers"
                      className="w-full rounded-xl border-2 border-black bg-[#FFFDF7] px-3 py-2 font-mono text-xs text-black focus:bg-white focus:outline-none focus:ring-2 focus:ring-black"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    disabled={isTestingConn}
                    onClick={() => void handleTestConnection()}
                    className="inline-flex items-center gap-1.5 rounded-xl border-2 border-black bg-[#B8F2E6] hover:bg-[#86EFAC] disabled:opacity-60 px-4 py-2 text-xs font-extrabold text-black shadow-[2px_2px_0px_#000] cursor-pointer"
                  >
                    {isTestingConn ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        <span>Testing Connection...</span>
                      </>
                    ) : (
                      <>
                        <Server className="h-3.5 w-3.5" />
                        <span>Test Connection</span>
                      </>
                    )}
                  </button>

                  {providerMode !== 'local-openai' && (
                    <button
                      type="button"
                      onClick={() =>
                        onSaveProviderSettings('local-openai', localLlmConfig)
                      }
                      className="rounded-xl border-2 border-black bg-[#FEF08A] hover:bg-[#FDE047] px-3 py-2 text-xs font-extrabold text-black shadow-[2px_2px_0px_#000] cursor-pointer"
                    >
                      Switch Active Provider to Local
                    </button>
                  )}
                </div>

                {connResult && (
                  <div
                    className={`rounded-xl border-2 border-black p-3 space-y-2 shadow-[2px_2px_0px_#000] ${
                      connResult.ok ? 'bg-[#B8F2E6]' : 'bg-[#FFADAD]'
                    }`}
                  >
                    {connResult.ok ? (
                      <>
                        <div className="flex items-center gap-1.5 text-xs font-extrabold text-black">
                          <CheckCircle2 className="h-4 w-4 shrink-0" />
                          <span>
                            Connected! Discovered {connResult.models.length} model(s)
                          </span>
                        </div>
                        {connResult.models.length > 0 ? (
                          <div className="flex flex-wrap gap-1.5">
                            {connResult.models.map((mId) => (
                              <button
                                key={mId}
                                type="button"
                                onClick={() =>
                                  onSaveProviderSettings(providerMode, {
                                    ...localLlmConfig,
                                    modelName: mId,
                                  })
                                }
                                className={`rounded-full border-2 border-black px-2.5 py-0.5 font-mono text-[11px] font-bold cursor-pointer ${
                                  localLlmConfig.modelName === mId
                                    ? 'bg-black text-white'
                                    : 'bg-white text-black hover:bg-[#FEF08A]'
                                }`}
                              >
                                {mId}
                              </button>
                            ))}
                          </div>
                        ) : (
                          <p className="text-[11px] text-neutral-800">
                            Server responded on <code>/models</code>, but returned an empty model list.
                          </p>
                        )}
                      </>
                    ) : (
                      <div className="space-y-1.5 text-xs text-black">
                        <div className="flex items-start gap-1.5 font-extrabold">
                          <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" />
                          <span>{connResult.error}</span>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* CORS Setup Reference */}
              <div className="rounded-xl border-2 border-black bg-[#FFF8E7] p-3.5 space-y-1.5 text-[11px] shadow-[3px_3px_0px_#000]">
                <div className="font-extrabold text-black">
                  Browser Localhost CORS Guide
                </div>
                <p className="text-neutral-800 leading-relaxed">
                  Direct browser <code className="font-mono font-bold">fetch</code> calls to local
                  servers require CORS headers enabled:
                </p>
                <div className="rounded-lg border border-black bg-white p-2 font-mono text-[11px] text-black">
                  OLLAMA_ORIGINS=* ollama serve
                </div>
                <p className="text-neutral-700">
                  For <span className="font-bold">llama.cpp</span> or{' '}
                  <span className="font-bold">Jan.ai</span>, enable CORS in the local API server
                  settings and verify the port matches Base URL above.
                </p>
              </div>
            </div>
          )}

          {tab === 'prompt' && (
            <div className="space-y-4">
              <div className="rounded-xl border-2 border-black bg-[#BAE6FD] p-3.5 text-xs space-y-1 shadow-[3px_3px_0px_#000]">
                <div className="font-extrabold text-black">
                  Active Model &amp; Structured Output Config
                </div>
                <div className="font-mono text-[11px] text-black">
                  provider:{' '}
                  <span className="font-bold">
                    {providerMode === 'local-openai'
                      ? `local-openai (${localLlmConfig.modelName})`
                      : model}
                  </span>{' '}
                  • responseMimeType:{' '}
                  <span className="font-bold">&quot;application/json&quot;</span> • flat{' '}
                  <span className="font-bold">responseSchema</span> (depth &le; 3)
                </div>
              </div>

              <div className="rounded-xl border-2 border-black bg-white shadow-[3px_3px_0px_#000] overflow-hidden">
                <div className="flex items-center justify-between border-b-2 border-black bg-[#FFF8E7] px-3.5 py-2">
                  <span className="text-xs font-extrabold text-black flex items-center gap-1.5">
                    <Sparkles className="h-3.5 w-3.5" />
                    Exact Gemini System Prompt
                  </span>
                  <button
                    type="button"
                    onClick={() => void copyText('prompt', EXTRACTION_SYSTEM_PROMPT)}
                    className="inline-flex items-center gap-1 rounded-lg border-2 border-black bg-white px-2.5 py-1 text-[11px] font-bold hover:bg-[#FEF08A] cursor-pointer"
                  >
                    {copiedKey === 'prompt' ? (
                      <Check className="h-3 w-3" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                    <span>{copiedKey === 'prompt' ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
                <pre className="p-3.5 text-[11px] font-mono leading-5 whitespace-pre-wrap text-black">
                  {EXTRACTION_SYSTEM_PROMPT}
                </pre>
              </div>

              <div className="rounded-xl border-2 border-black bg-white shadow-[3px_3px_0px_#000] overflow-hidden">
                <div className="flex items-center justify-between border-b-2 border-black bg-[#FFF8E7] px-3.5 py-2">
                  <span className="text-xs font-extrabold text-black flex items-center gap-1.5">
                    <FileCode2 className="h-3.5 w-3.5" />
                    Flat Gemini responseSchema
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      void copyText(
                        'schema',
                        JSON.stringify(FLAT_CONTRACT_RESPONSE_SCHEMA, null, 2)
                      )
                    }
                    className="inline-flex items-center gap-1 rounded-lg border-2 border-black bg-white px-2.5 py-1 text-[11px] font-bold hover:bg-[#FEF08A] cursor-pointer"
                  >
                    {copiedKey === 'schema' ? (
                      <Check className="h-3 w-3" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                    <span>{copiedKey === 'schema' ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
                <pre className="p-3.5 text-[11px] font-mono leading-4 overflow-x-auto text-black">
                  {JSON.stringify(FLAT_CONTRACT_RESPONSE_SCHEMA, null, 2)}
                </pre>
              </div>
            </div>
          )}

          {tab === 'ir' && (
            <div className="rounded-xl border-2 border-black bg-white shadow-[3px_3px_0px_#000] overflow-hidden">
              <div className="flex items-center justify-between border-b-2 border-black bg-[#FFF8E7] px-3.5 py-2">
                <span className="text-xs font-extrabold text-black flex items-center gap-1.5">
                  <Braces className="h-3.5 w-3.5" />
                  Normalized Intermediate JSON Schema (IR)
                </span>
                <button
                  type="button"
                  onClick={() => void copyText('ir', JSON.stringify(ir, null, 2))}
                  className="inline-flex items-center gap-1 rounded-lg border-2 border-black bg-white px-2.5 py-1 text-[11px] font-bold hover:bg-[#FEF08A] cursor-pointer"
                >
                  {copiedKey === 'ir' ? (
                    <Check className="h-3 w-3" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                  <span>{copiedKey === 'ir' ? 'Copied' : 'Copy IR'}</span>
                </button>
              </div>
              <pre className="p-3.5 text-[11px] font-mono leading-4 overflow-x-auto text-black">
                {JSON.stringify(ir, null, 2)}
              </pre>
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
