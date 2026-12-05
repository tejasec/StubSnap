import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Flame,
  FlaskConical,
  PartyPopper,
  ShieldCheck,
  UserCheck,
  XCircle,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { sanitizeMessyJson } from '../core/localParser.ts';
import {
  buildRuntimeZodSchema,
  validatePayloadWithSchema,
} from '../core/mockEngine.ts';
import type {
  MockSuiteReport,
  MockTestResult,
  MockVibe,
  NormalizedContractIR,
} from '../core/types.ts';

interface MockSuitePanelProps {
  ir: NormalizedContractIR;
  report: MockSuiteReport;
  mockTarget: 'response' | 'request';
  onChangeMockTarget: (target: 'response' | 'request') => void;
  mockVibe: MockVibe;
  onChangeMockVibe: (vibe: MockVibe) => void;
}

type FilterMode = 'all' | 'valid' | 'edge' | 'sandbox';

const VIBE_OPTIONS: Array<{
  id: MockVibe;
  label: string;
  hint: string;
  activeBg: string;
  Icon: typeof UserCheck;
}> = [
  {
    id: 'normal',
    label: 'Normal',
    hint: 'Realistic names, emails & dates',
    activeBg: 'bg-[#B8F2E6]',
    Icon: UserCheck,
  },
  {
    id: 'chaos',
    label: 'Chaos Mode',
    hint: 'Empty strings, emojis, huge ints & nulls',
    activeBg: 'bg-[#FFADAD]',
    Icon: Flame,
  },
  {
    id: 'fun',
    label: 'Fun Mode',
    hint: 'Playful placeholders instead of foo/bar',
    activeBg: 'bg-[#FEF08A]',
    Icon: PartyPopper,
  },
];

export function MockSuitePanel({
  ir,
  report,
  mockTarget,
  onChangeMockTarget,
  mockVibe,
  onChangeMockVibe,
}: MockSuitePanelProps) {
  const [filter, setFilter] = useState<FilterMode>('all');
  const [expandedId, setExpandedId] = useState<string | null>('valid-happy');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const happyJson = useMemo(() => {
    const happy = report.results.find((r) => r.category === 'valid-happy');
    return happy ? JSON.stringify(happy.payload, null, 2) : '{}';
  }, [report]);

  const [sandboxText, setSandboxText] = useState<string>(happyJson);
  const [lastSyncedKey, setLastSyncedKey] = useState<string>(`${ir.id}-${mockVibe}-${mockTarget}`);

  const syncKey = `${ir.id}-${mockVibe}-${mockTarget}`;
  if (syncKey !== lastSyncedKey) {
    setLastSyncedKey(syncKey);
    setSandboxText(happyJson);
  }

  const sandboxCheck = useMemo(() => {
    const rootNode =
      mockTarget === 'response' ? ir.responseSchema : ir.requestSchema;
    if (!rootNode) {
      return {
        parseError: 'No schema available for this target.',
        valid: false,
        issues: [],
      };
    }
    try {
      const parsed = JSON.parse(sanitizeMessyJson(sandboxText)) as unknown;
      const schema = buildRuntimeZodSchema(rootNode, false);
      const res = validatePayloadWithSchema(schema, parsed);
      return { parseError: null, ...res };
    } catch (err) {
      return {
        parseError:
          err instanceof Error ? err.message : 'Invalid JSON syntax.',
        valid: false,
        issues: [],
      };
    }
  }, [ir, mockTarget, sandboxText]);

  const visibleResults = useMemo(() => {
    if (filter === 'valid') return report.results.filter((r) => r.expectedValid);
    if (filter === 'edge') return report.results.filter((r) => !r.expectedValid);
    return report.results;
  }, [filter, report.results]);

  const copyPayload = async (item: MockTestResult) => {
    const text = JSON.stringify(item.payload, null, 2);
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // ignore clipboard permissions error
    }
    setCopiedId(item.id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  const schemaVerified =
    report.validExpectedCount > 0 &&
    report.validPassedCount === report.validExpectedCount &&
    report.allBehavedAsExpected;

  const stampKey = `${ir.id}-${mockTarget}-${mockVibe}-${report.validPassedCount}-${report.edgeCaughtCount}-${ir.flatFields
    .map((f) => `${f.required ? '1' : '0'}${f.nullable ? 'n' : 'x'}`)
    .join('')}`;

  return (
    <section className="relative rounded-2xl border-2 border-black bg-white shadow-[4px_4px_0px_#000] overflow-hidden flex flex-col">
      {/* Header + Rubber-Stamp Verification Seal */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-black bg-[#E9D5FF] px-4 py-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg border-2 border-black bg-white shadow-[2px_2px_0px_#000]">
            <FlaskConical className="h-4 w-4 text-black" />
          </div>
          <div>
            <h2 className="font-display text-base font-bold text-black">
              Verified Mock Lab
            </h2>
            <p className="text-[11px] font-medium text-neutral-800">
              Live browser Zod stress-test — switch vibes &amp; watch the stamp
            </p>
          </div>
        </div>

        {/* Animated Bold Tilted Green Rubber-Stamp Verification Seal */}
        {report.total > 0 && (
          <div
            key={stampKey}
            className={`animate-rubber-stamp inline-flex flex-col items-center rounded-xl border-[3px] px-3 py-1 font-mono select-none ${
              schemaVerified
                ? 'border-emerald-800 bg-emerald-100 text-emerald-900 shadow-[3px_3px_0px_#065f46]'
                : 'border-rose-800 bg-rose-100 text-rose-900 shadow-[3px_3px_0px_#9f1239]'
            }`}
          >
            <span className="text-xs font-black tracking-wider uppercase">
              {schemaVerified
                ? `VERIFIED ✓ ${report.validPassedCount}/${report.validExpectedCount} PASSED`
                : `CHECK NEEDED ⚠ ${report.validPassedCount}/${report.validExpectedCount}`}
            </span>
            <span className="text-[10px] font-bold">
              {report.edgeCaughtCount}/{report.edgeExpectedCount} edge caught
            </span>
          </div>
        )}
      </div>

      {/* 3-Way Mock Vibe Toggle + Target Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-black bg-[#FFFDF7] px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-extrabold uppercase tracking-wider text-neutral-700 mr-1">
            Mock Vibe:
          </span>
          <div className="inline-flex flex-wrap items-center gap-1.5">
            {VIBE_OPTIONS.map(({ id, label, hint, activeBg, Icon }) => {
              const active = mockVibe === id;
              return (
                <button
                  key={id}
                  type="button"
                  title={hint}
                  onClick={() => onChangeMockVibe(id)}
                  className={`inline-flex items-center gap-1.5 rounded-full border-2 border-black px-2.5 py-1 text-xs font-bold transition-all cursor-pointer ${
                    active
                      ? `${activeBg} shadow-[2px_2px_0px_#000] -translate-y-0.5`
                      : 'bg-white hover:bg-neutral-100'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {ir.requestSchema && ir.responseSchema && (
          <div className="inline-flex rounded-xl border-2 border-black bg-white p-0.5 text-[11px] font-bold shadow-[2px_2px_0px_#000]">
            <button
              type="button"
              onClick={() => onChangeMockTarget('response')}
              className={`px-2.5 py-1 rounded-lg cursor-pointer ${
                mockTarget === 'response' ? 'bg-black text-white' : 'text-black hover:bg-neutral-100'
              }`}
            >
              Response
            </button>
            <button
              type="button"
              onClick={() => onChangeMockTarget('request')}
              className={`px-2.5 py-1 rounded-lg cursor-pointer ${
                mockTarget === 'request' ? 'bg-black text-white' : 'text-black hover:bg-neutral-100'
              }`}
            >
              Request
            </button>
          </div>
        )}
      </div>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-black bg-[#F8F5EC] px-4 py-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ['all', `All (${report.total})`],
              ['valid', `Passing (${report.validExpectedCount})`],
              ['edge', `Caught Edge (${report.edgeExpectedCount})`],
              ['sandbox', 'JSON Sandbox'],
            ] as Array<[FilterMode, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setFilter(id)}
              className={`px-2.5 py-1 rounded-lg border-2 text-xs font-bold transition-colors cursor-pointer ${
                filter === id
                  ? 'border-black bg-[#FEF08A] text-black shadow-[2px_2px_0px_#000]'
                  : 'border-transparent text-neutral-700 hover:border-black/30 hover:bg-white'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <span className="text-[11px] font-semibold text-neutral-600">
          {VIBE_OPTIONS.find((v) => v.id === mockVibe)?.hint}
        </span>
      </div>

      {/* Content */}
      {filter === 'sandbox' ? (
        <div className="p-4 space-y-3 bg-white">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-neutral-800">
              Edit any JSON below to test live against the compiled{' '}
              <span className="font-mono font-bold">{mockTarget}</span> Zod validator:
            </p>
            <button
              type="button"
              onClick={() => setSandboxText(happyJson)}
              className="rounded-lg border-2 border-black bg-[#FEF08A] px-2.5 py-1 text-xs font-bold shadow-[2px_2px_0px_#000] cursor-pointer"
            >
              Reset Mock
            </button>
          </div>

          <textarea
            value={sandboxText}
            onChange={(e) => setSandboxText(e.target.value)}
            rows={9}
            spellCheck={false}
            className="w-full rounded-xl border-2 border-black bg-[#FFFDF7] p-3 font-mono text-xs text-black focus:bg-white focus:outline-none"
          />

          {sandboxCheck.parseError ? (
            <div className="rounded-xl border-2 border-black bg-[#FFADAD] p-3 text-xs font-bold text-black flex items-start gap-2 shadow-[2px_2px_0px_#000]">
              <XCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <div>
                <span>JSON Parse Error:</span> {sandboxCheck.parseError}
              </div>
            </div>
          ) : sandboxCheck.valid ? (
            <div className="rounded-xl border-2 border-black bg-[#B8F2E6] p-3 text-xs font-bold text-black flex items-center gap-2 shadow-[2px_2px_0px_#000]">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>PASS: Payload satisfies every constraint in {ir.contractName}.</span>
            </div>
          ) : (
            <div className="rounded-xl border-2 border-black bg-[#FFADAD] p-3 space-y-1.5 shadow-[2px_2px_0px_#000]">
              <div className="flex items-center gap-2 text-xs font-extrabold text-black">
                <XCircle className="h-4 w-4 shrink-0" />
                <span>FAIL: Caught {sandboxCheck.issues.length} schema violation(s)</span>
              </div>
              <ul className="space-y-1 pl-6 text-xs font-mono text-black">
                {sandboxCheck.issues.map((issue, idx) => (
                  <li key={idx} className="list-disc">
                    <span className="font-bold underline">{issue.path}</span>: {issue.message}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      ) : (
        <div className="divide-y-2 divide-black max-h-[400px] overflow-auto bg-white">
          {visibleResults.length === 0 ? (
            <div className="p-6 text-center text-xs font-semibold text-neutral-600">
              No mock test cases generated for this schema target.
            </div>
          ) : (
            visibleResults.map((item) => {
              const isExpanded = expandedId === item.id;
              const isChaosCase = item.category.startsWith('chaos-');
              return (
                <div key={item.id} className="bg-white hover:bg-[#FFFDF7] transition-colors">
                  <div
                    onClick={() => setExpandedId(isExpanded ? null : item.id)}
                    className="flex items-center justify-between gap-3 px-4 py-2.5 cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      {isExpanded ? (
                        <ChevronDown className="h-4 w-4 text-black shrink-0" />
                      ) : (
                        <ChevronRight className="h-4 w-4 text-black shrink-0" />
                      )}

                      {item.expectedValid ? (
                        item.actualValid ? (
                          <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0" />
                        ) : (
                          <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0" />
                        )
                      ) : !item.actualValid ? (
                        <ShieldCheck className="h-4 w-4 text-sky-700 shrink-0" />
                      ) : (
                        <AlertTriangle className="h-4 w-4 text-rose-700 shrink-0" />
                      )}

                      <div className="min-w-0">
                        <div className="text-xs font-extrabold text-black truncate">
                          {item.name}
                        </div>
                        <div className="text-[11px] font-medium text-neutral-600 truncate">
                          {item.description}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <span
                        className={`rounded-full border-2 border-black px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wide ${
                          item.expectedValid
                            ? item.actualValid
                              ? isChaosCase
                                ? 'bg-[#FEF08A] text-black'
                                : 'bg-[#B8F2E6] text-black'
                              : 'bg-[#FFADAD] text-black'
                            : !item.actualValid
                              ? 'bg-[#BAE6FD] text-black'
                              : 'bg-[#FFADAD] text-black'
                        }`}
                      >
                        {item.expectedValid
                          ? item.actualValid
                            ? isChaosCase
                              ? 'CHAOS • PASSED'
                              : 'VALID • PASSED'
                            : 'FAILED'
                          : !item.actualValid
                            ? 'CAUGHT BY ZOD'
                            : 'MISSED'}
                      </span>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void copyPayload(item);
                        }}
                        className="rounded-lg border-2 border-black bg-white p-1 text-black hover:bg-[#FEF08A] cursor-pointer"
                        title="Copy mock JSON"
                      >
                        {copiedId === item.id ? (
                          <Check className="h-3.5 w-3.5 text-emerald-700" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="px-4 pb-3 pt-2 space-y-2 border-t-2 border-black/20 bg-[#FFFDF7]">
                      {item.issues.length > 0 && (
                        <div className="rounded-xl border-2 border-black bg-[#FFADAD] px-3 py-2 text-[11px]">
                          <div className="font-extrabold text-black mb-1">
                            Zod Diagnostics ({item.issues.length} issue{item.issues.length > 1 ? 's' : ''}):
                          </div>
                          <ul className="space-y-0.5 font-mono text-black">
                            {item.issues.map((iss, idx) => (
                              <li key={idx}>
                                <span className="font-bold underline">{iss.path}</span>: {iss.message}
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                      <pre className="overflow-x-auto rounded-xl border-2 border-black bg-white p-3 text-[11px] text-black font-mono leading-4 shadow-[2px_2px_0px_#000]">
                        {JSON.stringify(item.payload, null, 2)}
                      </pre>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}
    </section>
  );
}
