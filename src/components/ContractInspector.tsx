import { AlertTriangle, CheckCircle2, Info, Lock, Sparkles } from 'lucide-react';
import type {
  FieldType,
  FlatFieldDescriptor,
  NormalizedContractIR,
} from '../core/types.ts';

interface ContractInspectorProps {
  ir: NormalizedContractIR;
  onUpdateField: (
    index: number,
    patch: Partial<{
      required: boolean;
      nullable: boolean;
      type: FieldType;
      ambiguityNote: string;
    }>
  ) => void;
}

const EDITABLE_TYPES: FieldType[] = [
  'string',
  'integer',
  'number',
  'boolean',
  'enum',
  'array',
  'object',
  'unknown',
];

function confidenceBadgeClass(conf: FlatFieldDescriptor['confidence']): string {
  if (conf === 'high') {
    return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30';
  }
  if (conf === 'medium') {
    return 'bg-amber-500/15 text-amber-300 border-amber-500/30';
  }
  return 'bg-rose-500/15 text-rose-300 border-rose-500/30';
}

export function ContractInspector({
  ir,
  onUpdateField,
}: ContractInspectorProps) {
  const ambiguousCount = ir.flatFields.filter(
    (f) => f.confidence !== 'high' || f.ambiguityNote.trim().length > 0
  ).length;

  return (
    <section className="rounded-xl border border-slate-800 bg-[#0d1322] shadow-xl overflow-hidden">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/70 px-4 py-3">
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-indigo-400" />
          <div>
            <h2 className="text-sm font-semibold text-slate-100">
              Normalized IR &amp; Contract Faithfulness
            </h2>
            <p className="text-[11px] text-slate-400">
              Edit field assumptions below — TS, Zod, Rust &amp; Mocks recompile deterministically
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span
            className={`rounded-full px-2.5 py-0.5 text-xs font-semibold border ${
              ir.overallConfidence >= 85
                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                : ir.overallConfidence >= 70
                  ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                  : 'bg-rose-500/15 text-rose-300 border-rose-500/30'
            }`}
          >
            Faithfulness: {ir.overallConfidence}%
          </span>
        </div>
      </div>

      <div className="p-4 space-y-4">
        {/* Endpoint Summary */}
        <div className="rounded-lg border border-slate-800 bg-[#090e1a] p-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className="rounded bg-sky-500/20 border border-sky-500/40 px-2 py-0.5 font-mono text-xs font-bold text-sky-300">
                {ir.method}
              </span>
              <code className="text-xs text-slate-100 font-semibold truncate">
                {ir.path}
              </code>
            </div>
            <span className="text-[11px] font-mono text-slate-400">
              {ir.extractionEngine === 'gemini-live'
                ? `Gemini (${ir.modelUsed})`
                : ir.extractionEngine === 'demo-preset'
                  ? 'Demo Screenshot Preset'
                  : 'Local Deterministic Parser'}
            </span>
          </div>
          <p className="text-xs text-slate-400">{ir.summary}</p>
        </div>

        {/* Params & Redacted Credentials */}
        {ir.params.length > 0 && (
          <div className="space-y-1.5">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Extracted Parameters ({ir.params.length})
            </h3>
            <div className="grid gap-1.5">
              {ir.params.map((p, idx) => (
                <div
                  key={`${p.location}-${p.name}-${idx}`}
                  className="flex items-center justify-between gap-2 rounded-md border border-slate-800 bg-[#090e1a] px-3 py-1.5 text-xs"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] uppercase text-slate-300">
                      {p.location}
                    </span>
                    <code className="text-slate-100 font-medium truncate">
                      {p.name}
                    </code>
                    {p.redacted && (
                      <span className="inline-flex items-center gap-1 rounded bg-amber-500/15 border border-amber-500/30 px-1.5 py-0.5 text-[10px] text-amber-300">
                        <Lock className="h-2.5 w-2.5" />
                        Secret Redacted
                      </span>
                    )}
                  </div>
                  <span className="font-mono text-[11px] text-slate-400 shrink-0">
                    {p.type} • {p.required ? 'req' : 'opt'}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Faithfulness Warnings */}
        {ir.faithfulnessNotes.length > 0 && (
          <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 space-y-1">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-300">
              <Info className="h-3.5 w-3.5 shrink-0" />
              <span>Faithfulness &amp; Extraction Notes ({ambiguousCount} flagged fields)</span>
            </div>
            <ul className="space-y-1 text-[11px] text-amber-200/85 pl-5 list-disc">
              {ir.faithfulnessNotes.map((note, idx) => (
                <li key={idx}>{note}</li>
              ))}
            </ul>
          </div>
        )}

        {/* Interactive Field Table */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Normalized Schema Fields ({ir.flatFields.length})
            </h3>
            <span className="text-[11px] text-slate-500">
              Click toggles to refine contract
            </span>
          </div>

          <div className="max-h-[300px] overflow-auto space-y-1.5 pr-1">
            {ir.flatFields.map((field, idx) => {
              const hasAmbiguity = field.ambiguityNote.trim().length > 0;
              return (
                <div
                  key={`${field.target}-${field.path}-${idx}`}
                  className={`rounded-lg border p-2.5 text-xs transition-colors ${
                    hasAmbiguity
                      ? 'border-amber-500/35 bg-amber-500/5'
                      : 'border-slate-800 bg-[#090e1a]'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-mono uppercase ${
                          field.target === 'request'
                            ? 'bg-indigo-500/20 text-indigo-300'
                            : 'bg-emerald-500/20 text-emerald-300'
                        }`}
                      >
                        {field.target === 'request' ? 'REQ' : 'RES'}
                      </span>
                      <code className="font-semibold text-slate-100 truncate">
                        {field.path}
                      </code>
                      {field.format !== 'none' && (
                        <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-sky-300">
                          {field.format}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 flex-wrap">
                      <select
                        value={field.type}
                        onChange={(e) =>
                          onUpdateField(idx, {
                            type: e.target.value as FieldType,
                          })
                        }
                        className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 font-mono text-[11px] text-slate-200 focus:border-sky-500 focus:outline-none cursor-pointer"
                      >
                        {EDITABLE_TYPES.map((t) => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                      </select>

                      <button
                        type="button"
                        onClick={() =>
                          onUpdateField(idx, { required: !field.required })
                        }
                        className={`rounded px-1.5 py-0.5 text-[10px] font-semibold border cursor-pointer ${
                          field.required
                            ? 'bg-sky-500/20 text-sky-300 border-sky-500/40'
                            : 'bg-slate-800 text-slate-400 border-slate-700'
                        }`}
                      >
                        {field.required ? 'required' : 'optional'}
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          onUpdateField(idx, { nullable: !field.nullable })
                        }
                        className={`rounded px-1.5 py-0.5 text-[10px] font-semibold border cursor-pointer ${
                          field.nullable
                            ? 'bg-purple-500/20 text-purple-300 border-purple-500/40'
                            : 'bg-slate-800 text-slate-500 border-slate-700'
                        }`}
                      >
                        {field.nullable ? 'nullable' : 'non-null'}
                      </button>

                      <span
                        className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold border ${confidenceBadgeClass(
                          field.confidence
                        )}`}
                      >
                        {field.confidence === 'high' ? (
                          <CheckCircle2 className="h-2.5 w-2.5" />
                        ) : (
                          <AlertTriangle className="h-2.5 w-2.5" />
                        )}
                        {field.confidence}
                      </span>
                    </div>
                  </div>

                  {hasAmbiguity && (
                    <div className="mt-1.5 flex items-start gap-1.5 text-[11px] text-amber-300/90">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                      <span>{field.ambiguityNote}</span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
