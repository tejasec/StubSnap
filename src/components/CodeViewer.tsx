import { Check, Code2, Copy, Download } from 'lucide-react';
import { useState } from 'react';
import type { TargetLanguage } from '../core/types.ts';

interface CodeViewerProps {
  language: TargetLanguage;
  onSelectLanguage: (lang: TargetLanguage) => void;
  code: string;
  contractName: string;
}

const LANGUAGE_TABS: Array<{
  id: TargetLanguage;
  label: string;
  ext: string;
  activeBg: string;
}> = [
  { id: 'typescript', label: 'TypeScript', ext: 'ts', activeBg: 'bg-[#BAE6FD]' },
  { id: 'zod', label: 'Zod Schema', ext: 'schema.ts', activeBg: 'bg-[#B8F2E6]' },
  { id: 'rust', label: 'Rust (serde)', ext: 'rs', activeBg: 'bg-[#FED7AA]' },
  { id: 'mcp', label: 'MCP Tool', ext: 'mcp.json', activeBg: 'bg-[#E9D5FF]' },
  { id: 'function-calling', label: 'Function Calling', ext: 'tools.json', activeBg: 'bg-[#FEF08A]' },
];

export function CodeViewer({
  language,
  onSelectLanguage,
  code,
  contractName,
}: CodeViewerProps) {
  const [copied, setCopied] = useState(false);

  const activeTab = LANGUAGE_TABS.find((t) => t.id === language) ?? LANGUAGE_TABS[0];

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      const el = document.createElement('textarea');
      el.value = code;
      document.body.appendChild(el);
      el.select();
      document.execCommand('copy');
      document.body.removeChild(el);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  };

  const handleDownload = () => {
    const mimeType = activeTab.ext.endsWith('.json')
      ? 'application/json;charset=utf-8'
      : 'text/plain;charset=utf-8';
    const blob = new Blob([code], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${contractName.toLowerCase()}.${activeTab.ext}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const lines = code.split('\n');

  return (
    <section className="rounded-2xl border-2 border-black bg-white shadow-[4px_4px_0px_#000] overflow-hidden flex flex-col">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-black bg-[#BAE6FD] px-4 py-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg border-2 border-black bg-white shadow-[2px_2px_0px_#000]">
            <Code2 className="h-4 w-4 text-black" />
          </div>
          <div>
            <h2 className="font-display text-base font-bold text-black">
              Generated Typed Code
            </h2>
            <p className="text-[11px] font-medium text-neutral-800">
              Compiled deterministically from the schema blocks above
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleDownload}
            className="inline-flex items-center gap-1 rounded-xl border-2 border-black bg-white px-2.5 py-1.5 text-xs font-bold text-black shadow-[2px_2px_0px_#000] hover:bg-[#FEF08A] cursor-pointer"
            title={`Download .${activeTab.ext}`}
          >
            <Download className="h-3.5 w-3.5" />
            <span>.{activeTab.ext}</span>
          </button>
          <button
            type="button"
            onClick={handleCopy}
            className={`inline-flex items-center gap-1.5 rounded-xl border-2 border-black px-3 py-1.5 text-xs font-extrabold text-black shadow-[2px_2px_0px_#000] cursor-pointer ${
              copied ? 'bg-[#B8F2E6]' : 'bg-[#FEF08A] hover:bg-[#FDE047]'
            }`}
          >
            {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            <span>{copied ? 'Copied!' : 'Copy Code'}</span>
          </button>
        </div>
      </div>

      {/* Language Switcher */}
      <div className="flex flex-wrap items-center gap-2 border-b-2 border-black bg-[#FFFDF7] px-4 py-2.5">
        {LANGUAGE_TABS.map((tab) => {
          const active = tab.id === language;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onSelectLanguage(tab.id)}
              className={`rounded-full border-2 border-black px-3 py-1 text-xs font-bold transition-all cursor-pointer ${
                active
                  ? `${tab.activeBg} shadow-[2px_2px_0px_#000] -translate-y-0.5`
                  : 'bg-white hover:bg-neutral-100'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Code Viewport */}
      <div className="relative max-h-[430px] overflow-auto bg-[#FFFDF7] p-3 text-xs leading-5">
        <table className="w-full border-collapse font-mono">
          <tbody>
            {lines.map((line, idx) => (
              <tr key={idx} className="hover:bg-[#FEF08A]/35">
                <td className="select-none pr-4 text-right text-neutral-400 w-9 align-top">
                  {idx + 1}
                </td>
                <td className="whitespace-pre text-black">{line || ' '}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
