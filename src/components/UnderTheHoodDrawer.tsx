import {
  AlertTriangle,
  Braces,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  FileCode2,
  Lock,
  Sparkles,
  Terminal,
  X,
  XCircle,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  EXTRACTION_SYSTEM_PROMPT,
  FLAT_CONTRACT_RESPONSE_SCHEMA,
} from '../core/geminiClient.ts';
import { buildFieldValidationLog } from '../core/mockEngine.ts';
import type {
  GeminiModelId,
  MockSuiteReport,
  NormalizedContractIR,
} from '../core/types.ts';

interface UnderTheHoodDrawerProps {
  open: boolean;
  onClose: () => void;
  ir: NormalizedContractIR;
  report: MockSuiteReport;
  model: GeminiModelId;
}

type DrawerTab = 'validation' | 'prompt' | 'ir';

export function UnderTheHoodDrawer({
  open,
  onClose,
  ir,
  report,
  model,
}: UnderTheHoodDrawerProps) {
  const [tab, setTab] = useState<DrawerTab>('validation');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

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

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // ignore clipboard errors
    }
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1500);
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/45 backdrop-blur-xs">
      <div
        className="flex-1"
        onClick={onClose}
        aria-hidden="true"
      />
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
                Live Gemini prompt engineering, flat Intermediate JSON Schema &amp; deterministic check log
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
                id: 'prompt',
                label: 'Gemini Prompt & Schema',
                Icon: Sparkles,
                bg: 'bg-[#FEF08A]',
              },
              {
                id: 'ir',
                label: 'Intermediate JSON IR',
                Icon: Braces,
                bg: 'bg-[#BAE6FD]',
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
                    {ir.extractionEngine === 'gemini-live'
                      ? `Gemini (${ir.modelUsed ?? model})`
                      : ir.extractionEngine === 'demo-preset'
                        ? 'Demo Screenshot Preset'
                        : 'Local Deterministic Parser'}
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

          {tab === 'prompt' && (
            <div className="space-y-4">
              <div className="rounded-xl border-2 border-black bg-[#BAE6FD] p-3.5 text-xs space-y-1 shadow-[3px_3px_0px_#000]">
                <div className="font-extrabold text-black">
                  Active Model &amp; Structured Output Config
                </div>
                <div className="font-mono text-[11px] text-black">
                  model: <span className="font-bold">{model}</span> • responseMimeType:{' '}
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
                    {copiedKey === 'prompt' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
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
                      void copyText('schema', JSON.stringify(FLAT_CONTRACT_RESPONSE_SCHEMA, null, 2))
                    }
                    className="inline-flex items-center gap-1 rounded-lg border-2 border-black bg-white px-2.5 py-1 text-[11px] font-bold hover:bg-[#FEF08A] cursor-pointer"
                  >
                    {copiedKey === 'schema' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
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
                  {copiedKey === 'ir' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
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
