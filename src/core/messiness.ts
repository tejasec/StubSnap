import type { InputMode } from './types.ts';

export interface MessinessDiagnosis {
  badge: string;
  emoji: string;
  summary: string;
  tone: 'coral' | 'yellow' | 'mint';
  score: number;
  signals: string[];
}

export interface MessinessInput {
  mode: InputMode;
  text: string;
  hasImage: boolean;
  isPresetImage?: boolean;
}

/**
 * Runs a lightweight client-side heuristic on the user's raw input
 * (length, missing/single quotes, escaped cURL flags, comments, trailing commas, image upload)
 * and stamps a playful "Messiness Badge" diagnosis onto the input card.
 */
export function diagnoseInputMessiness({
  mode,
  text,
  hasImage,
  isPresetImage = false,
}: MessinessInput): MessinessDiagnosis {
  if (mode === 'screenshot') {
    if (!hasImage) {
      return {
        badge: 'Blank Napkin 📝',
        emoji: '📝',
        summary: 'Waiting for an API doc screenshot or sample snap.',
        tone: 'yellow',
        score: 0,
        signals: ['No screenshot attached yet'],
      };
    }
    return isPresetImage
      ? {
          badge: 'Crumpled Screenshot 📸',
          emoji: '📸',
          summary: 'Visual docs table loaded — ready to untangle fields & status codes.',
          tone: 'coral',
          score: 74,
          signals: ['Visual API doc layout', 'Multi-column table', 'Conditional & nullable badges'],
        }
      : {
          badge: 'Crumpled Screenshot 📸',
          emoji: '📸',
          summary: 'Uploaded screenshot detected — Gemini Vision will extract the contract.',
          tone: 'coral',
          score: 82,
          signals: ['Raw image upload', 'Unstructured visual layout'],
        };
  }

  const trimmed = text.trim();
  if (!trimmed) {
    return {
      badge: 'Empty Bowl 🥣',
      emoji: '🥣',
      summary:
        mode === 'prose'
          ? 'Drop Slack notes, Markdown tables, or API prose to untangle.'
          : 'Drop a messy cURL or JSON payload to get a diagnosis.',
      tone: 'yellow',
      score: 0,
      signals: ['Empty input'],
    };
  }

  const signals: string[] = [];
  let score = 15;

  const hasLineComments = /(^|[^:])\/\/.*$/m.test(trimmed);
  const hasBlockComments = /\/\*[\s\S]*?\*\//.test(trimmed);
  const hasTrailingComma = /,\s*[}\]]/.test(trimmed);
  const hasSingleQuotes = /'\s*[a-zA-Z0-9_]+\s*'\s*:|:\s*'[^']*'|^-d\s+'/m.test(trimmed);
  const hasUnquotedKeys = /[{,]\s*[a-zA-Z_][a-zA-Z0-9_]*\s*:/.test(trimmed);
  const hasNulls = /\bnull\b/.test(trimmed);
  const hasEmptyArrays = /\[\s*\]/.test(trimmed);

  if (mode === 'curl') {
    const escapedNewlines = (trimmed.match(/\\\r?\n/g) ?? []).length;
    const flagCount = (trimmed.match(/\s-(X|H|d|u)\b|\s--(header|data|data-raw|request)\b/g) ?? []).length;
    const hasSecret = /(bearer\s+[a-z0-9_.-]+|sk_live_|api[_-]?key)/i.test(trimmed);

    if (escapedNewlines > 0) {
      score += Math.min(25, escapedNewlines * 7);
      signals.push(`${escapedNewlines} escaped \\ line breaks`);
    }
    if (flagCount >= 3) {
      score += 18;
      signals.push(`${flagCount} cURL flags`);
    }
    if (hasSecret) {
      score += 20;
      signals.push('Hardcoded secret token (will auto-redact!)');
    }
    if (hasLineComments || hasBlockComments) {
      score += 15;
      signals.push('Inline comments in body');
    }
    if (hasTrailingComma) {
      score += 12;
      signals.push('Trailing commas');
    }
    if (hasSingleQuotes) {
      score += 8;
      signals.push('Shell-quoted body');
    }
    if (trimmed.length > 420) {
      score += 10;
      signals.push(`${trimmed.length} chars long`);
    }

    if (score >= 65) {
      return {
        badge: 'Certified Spaghetti 🍝',
        emoji: '🍝',
        summary: 'Tangled multiline cURL with flags, secrets, and loose JSON.',
        tone: 'coral',
        score: Math.min(100, score),
        signals,
      };
    }
    if (hasSecret) {
      return {
        badge: 'Spicy Secret Leak 🌶️',
        emoji: '🌶️',
        summary: 'Contains hardcoded credentials — StubSnap will redact them safely.',
        tone: 'coral',
        score: Math.min(100, score),
        signals,
      };
    }
    if (score >= 35) {
      return {
        badge: 'Tangled cURL Knot 🧶',
        emoji: '🧶',
        summary: 'Escaped shell flags & payload ready to untangle.',
        tone: 'yellow',
        score: Math.min(100, score),
        signals: signals.length ? signals : ['Shell flags & URL params'],
      };
    }
    return {
      badge: 'Pocket cURL ✨',
      emoji: '✨',
      summary: 'Short and snappy cURL command.',
      tone: 'mint',
      score,
      signals: signals.length ? signals : ['Compact cURL'],
    };
  }

  if (mode === 'prose') {
    const hasMarkdownTable =
      /\|[^\n]+\|/.test(trimmed) && /\|?\s*:?-{2,}:?\s*\|/.test(trimmed);
    const hasProseSecret =
      /(bearer\s+[a-z0-9_.-]+|sk_live_|sk_test_|api[_-]?key|authorization\s*:|x-api-key)/i.test(
        trimmed
      );
    const hasEndpoint =
      /\b(GET|POST|PUT|PATCH|DELETE)\b/.test(trimmed) ||
      /\/[a-z0-9_{}-]+(?:\/[a-z0-9_{}-]+)+/i.test(trimmed);
    const hasInlineFragments =
      /`[a-zA-Z0-9_.\[\]{}-]+`|[{}\[\]]/.test(trimmed);
    const lineCount = (trimmed.match(/\n/g) ?? []).length + 1;

    if (hasMarkdownTable) {
      score += 22;
      signals.push('Markdown table layout');
    }
    if (hasProseSecret) {
      score += 22;
      signals.push('Embedded auth token (will auto-redact!)');
    }
    if (hasEndpoint) {
      score += 14;
      signals.push('HTTP method & route hints');
    }
    if (hasInlineFragments) {
      score += 12;
      signals.push('Inline field & code fragments');
    }
    if (trimmed.length > 260 || lineCount >= 4) {
      score += 12;
      signals.push(`${trimmed.length} chars of unstructured prose`);
    }
    if (
      /^[\s]*[-*•]\s+/m.test(trimmed) ||
      /\b(required|optional|nullable|returns|error)\b/i.test(trimmed)
    ) {
      score += 10;
      signals.push('Natural-language field rules');
    }

    if (score >= 65) {
      return {
        badge: 'Certified Spaghetti 🍝',
        emoji: '🍝',
        summary:
          'Tangled Slack notes, tables, and tokens — pre-flight scrubber & AI ready!',
        tone: 'coral',
        score: Math.min(100, score),
        signals,
      };
    }
    if (hasProseSecret) {
      return {
        badge: 'Spicy Secret Leak 🌶️',
        emoji: '🌶️',
        summary:
          'Hardcoded credentials spotted in prose — will auto-redact before AI extraction.',
        tone: 'coral',
        score: Math.min(100, score),
        signals,
      };
    }
    return {
      badge: 'API Doc Napkin 📄',
      emoji: '📄',
      summary:
        'Unstructured API notes ready for pre-flight scrubbing & schema extraction.',
      tone: score >= 38 ? 'yellow' : 'mint',
      score: Math.min(100, score),
      signals: signals.length ? signals : ['Freeform API prose'],
    };
  }

  // JSON mode heuristics
  if (hasLineComments || hasBlockComments) {
    score += 22;
    signals.push('Non-standard // or /* */ comments');
  }
  if (hasTrailingComma) {
    score += 18;
    signals.push('Trailing commas');
  }
  if (hasUnquotedKeys || hasSingleQuotes) {
    score += 20;
    signals.push('Loose / missing JSON quotes');
  }
  if (hasNulls) {
    score += 12;
    signals.push('Ambiguous null values');
  }
  if (hasEmptyArrays) {
    score += 14;
    signals.push('Empty [] array');
  }
  if (trimmed.length > 500) {
    score += 12;
    signals.push(`${trimmed.length} chars payload`);
  }

  if (score >= 65) {
    return {
      badge: 'Certified Spaghetti 🍝',
      emoji: '🍝',
      summary: 'Comments, trailing commas, and ambiguous nulls detected!',
      tone: 'coral',
      score: Math.min(100, score),
      signals,
    };
  }
  if (score >= 38) {
    return {
      badge: 'Half-Baked JSON 🥐',
      emoji: '🥐',
      summary: 'Needs comment cleanup & shape normalization.',
      tone: 'yellow',
      score: Math.min(100, score),
      signals: signals.length ? signals : ['Loose JSON structure'],
    };
  }
  return {
    badge: 'Squeaky Clean JSON 🧼',
    emoji: '🧼',
    summary: 'Valid-looking JSON ready for strict typing & chaos mocks.',
    tone: 'mint',
    score,
    signals: signals.length ? signals : ['Well-formed JSON'],
  };
}
