const TS_RESERVED = new Set([
  'break', 'case', 'catch', 'class', 'const', 'continue', 'debugger', 'default',
  'delete', 'do', 'else', 'enum', 'export', 'extends', 'false', 'finally', 'for',
  'function', 'if', 'import', 'in', 'instanceof', 'new', 'null', 'return', 'super',
  'switch', 'this', 'throw', 'true', 'try', 'typeof', 'var', 'void', 'while', 'with',
  'as', 'implements', 'interface', 'let', 'package', 'private', 'protected', 'public',
  'static', 'yield', 'type', 'namespace', 'async', 'await',
]);

const RUST_RESERVED = new Set([
  'as', 'break', 'const', 'continue', 'crate', 'else', 'enum', 'extern', 'false',
  'fn', 'for', 'if', 'impl', 'in', 'let', 'loop', 'match', 'mod', 'move', 'mut',
  'pub', 'ref', 'return', 'self', 'Self', 'static', 'struct', 'super', 'trait',
  'true', 'type', 'unsafe', 'use', 'where', 'while', 'async', 'await', 'dyn',
  'abstract', 'become', 'box', 'do', 'final', 'macro', 'override', 'priv', 'typeof',
  'unsized', 'virtual', 'yield', 'try',
]);

function splitWords(input: string): string[] {
  return input
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[^a-zA-Z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

export function toPascalCase(input: string, fallback = 'ApiContract'): string {
  const words = splitWords(input);
  if (words.length === 0) return fallback;
  const joined = words
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join('');
  return /^[0-9]/.test(joined) ? `T${joined}` : joined;
}

export function toCamelCase(input: string, fallback = 'field'): string {
  const words = splitWords(input);
  if (words.length === 0) return fallback;
  const joined = words
    .map((w, idx) =>
      idx === 0
        ? w.toLowerCase()
        : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()
    )
    .join('');
  return /^[0-9]/.test(joined) ? `_${joined}` : joined;
}

export function toSnakeCase(input: string, fallback = 'field'): string {
  const words = splitWords(input);
  if (words.length === 0) return fallback;
  const joined = words.map((w) => w.toLowerCase()).join('_');
  return /^[0-9]/.test(joined) ? `f_${joined}` : joined;
}

export function safeTsPropName(raw: string): string {
  if (/^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(raw) && !TS_RESERVED.has(raw)) {
    return raw;
  }
  return JSON.stringify(raw);
}

export function safeRustIdent(raw: string): { ident: string; needsRename: boolean } {
  const snake = toSnakeCase(raw, 'field');
  if (RUST_RESERVED.has(snake)) {
    return { ident: `r#${snake}`, needsRename: true };
  }
  return { ident: snake, needsRename: snake !== raw };
}

export function singularize(name: string): string {
  if (name.endsWith('ies') && name.length > 3) {
    return `${name.slice(0, -3)}y`;
  }
  if (name.endsWith('ses') && name.length > 3) {
    return name.slice(0, -2);
  }
  if (name.endsWith('s') && !name.endsWith('ss') && name.length > 2) {
    return name.slice(0, -1);
  }
  return `${name}Item`;
}
