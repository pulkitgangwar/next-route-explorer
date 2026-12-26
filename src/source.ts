import { lex, type Token } from './lex.ts';

export interface Position {
  line: number;
  column: number;
}

export interface Named extends Position {
  name: string;
}

/** What one source file contributes to the tree. */
export interface SourceFacts {
  exports: Named[];
  /** True for `export * from`, where the names live in another file. */
  reexportsAll: boolean;
  actions: Named[];
}

interface Export {
  name: string;
  /** The name inside the file, which is where the jump should land. */
  local: string;
  token: Token;
}

const DECLARATIONS = new Set(['const', 'let', 'var']);
const TYPE_ONLY = new Set(['type', 'interface', 'enum', 'declare', 'namespace', 'abstract', 'class']);
const isName = (token: Token | undefined): token is Token => token?.kind === 'word';

/** How a token changes nesting. Template literals open and close with their own tokens. */
function depthChange({ kind, text }: Token): number {
  if (kind === 'string') return text.startsWith('}') ? -1 : 0;
  if (kind !== 'punct') return 0;
  if (text.length > 1) return text.startsWith('`') ? 1 : 0;
  return '({['.includes(text) ? 1 : ')}]'.includes(text) ? -1 : 0;
}

/** Splits the braces opening at `open` into comma-separated runs of tokens. */
function readBraces(tokens: Token[], open: number): { items: Token[][]; close: number } {
  const items: Token[][] = [[]];
  let depth = 0;
  let i = open;
  for (; i < tokens.length; i++) {
    const token = tokens[i]!;
    depth += depthChange(token);
    if (depth === 0) break;
    if (i === open) continue;
    if (depth === 1 && token.text === ',') items.push([]);
    else items.at(-1)!.push(token);
  }
  return { items: items.filter((item) => item.length), close: i };
}

function readExports(tokens: Token[]): { exports: Export[]; reexportsAll: boolean } {
  const exports: Export[] = [];
  let reexportsAll = false;
  let depth = 0;
  const add = (token: Token | undefined, local = token) => {
    if (isName(token)) exports.push({ name: token.text, local: local!.text, token });
  };

  tokens.forEach((token, i) => {
    const atTop = depth === 0;
    depth += depthChange(token);
    if (!atTop || token.text !== 'export' || token.kind !== 'word' || tokens[i - 1]?.text === '.') return;
    let next = i + 1;
    const first = tokens[next];
    if (!first) return;

    if (first.text === '*') {
      if (tokens[next + 1]?.text === 'as') add(tokens[next + 2]);
      else reexportsAll = true;
    } else if (first.text === '{') {
      // export { a, b as GET }
      for (const item of readBraces(tokens, next).items) {
        if (item[0]!.text === 'type' && item.length > 1 && item[1]!.text !== 'as') continue;
        add(item[1]?.text === 'as' ? item[2] : item[0], item[0]);
      }
    } else if (DECLARATIONS.has(first.text)) {
      if (tokens[next + 1]?.text !== '{') return add(tokens[next + 1]);
      // export const { GET, post: POST = fallback } = handlers
      for (const item of readBraces(tokens, next + 1).items) add(item[1]?.text === ':' ? item[2] : item[0]);
    } else if (!TYPE_ONLY.has(first.text)) {
      const isDefault = first.text === 'default';
      if (isDefault) next++;
      if (tokens[next]?.text === 'async') next++;
      if (tokens[next]?.text === 'function') next++;
      if (tokens[next]?.text === '*') next++;
      if (isDefault) exports.push({ name: 'default', local: tokens[next]?.text ?? '', token: first });
      else add(tokens[next]);
    }
  });
  return { exports, reexportsAll };
}

/** Finds `function name` or `const name` at the top level. */
function findDeclaration(tokens: Token[], name: string): Token | undefined {
  let depth = 0;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    const previous = tokens[i - 1]?.text ?? '';
    if (depth === 0 && token.kind === 'word' && token.text === name && (previous === 'function' || DECLARATIONS.has(previous))) return token;
    depth += depthChange(token);
  }
  return undefined;
}

function hasFileDirective(tokens: Token[]): boolean {
  for (let i = 0; tokens[i]?.kind === 'string'; i++) {
    if (tokens[i]!.body === 'use server') return true;
    if (tokens[i + 1]?.text === ';') i++;
  }
  return false;
}

/** Names the function whose body starts at `open`, from what comes before it. */
function nameInlineAction(tokens: Token[], open: number): { name: string; token: Token } {
  let start = open - 1;
  while (start >= 0 && tokens[start]!.text !== 'async' && open - start < 200) start--;
  const token = tokens[start];
  if (token?.text !== 'async') return { name: 'inline action', token: tokens[open]! };

  const after = tokens[start + 1];
  if (after?.text === 'function' && isName(tokens[start + 2])) return { name: tokens[start + 2]!.text, token: tokens[start + 2]! };
  if (isName(after) && after.text !== 'function' && tokens[start + 2]?.text === '(') return { name: after.text, token: after };

  // <form action={async () => { ... }}>
  if (tokens[start - 1]?.text === '{' && tokens[start - 2]?.text === '=' && isName(tokens[start - 3])) {
    return { name: `inline ${tokens[start - 3]!.text}`, token };
  }
  if (tokens[start - 1]?.text === ':' && isName(tokens[start - 2])) return { name: tokens[start - 2]!.text, token: tokens[start - 2]! };

  // const save = async () => { ... }, also when wrapped in a call or given a type.
  for (let i = start - 1; i > 0 && start - i < 20 && !/^[;{}]$/.test(tokens[i]!.text); i--) {
    if (DECLARATIONS.has(tokens[i]!.text) && isName(tokens[i + 1])) return { name: tokens[i + 1]!.text, token: tokens[i + 1]! };
  }
  return { name: 'inline action', token };
}

export function analyzeSource(text: string): SourceFacts {
  const tokens = lex(text);
  const lineStarts = [0];
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) lineStarts.push(i + 1);
  const locate = (name: string, token: Token): Named => {
    let line = lineStarts.findLastIndex((start) => start <= token.start);
    line = Math.max(line, 0);
    return { name, line, column: token.start - lineStarts[line]! };
  };

  const { exports, reexportsAll } = readExports(tokens);
  const located = exports.map((item) => locate(item.name, findDeclaration(tokens, item.local) ?? item.token));

  const actions: Named[] = [];
  if (hasFileDirective(tokens)) {
    exports.forEach((item, i) => {
      const isNamedDefault = item.name === 'default' && findDeclaration(tokens, item.local);
      actions.push({ ...located[i]!, name: isNamedDefault ? item.local : item.name });
    });
  } else {
    tokens.forEach((token, i) => {
      if (token.kind !== 'string' || token.body !== 'use server' || tokens[i - 1]?.text !== '{') return;
      const action = nameInlineAction(tokens, i - 1);
      actions.push(locate(action.name, action.token));
    });
  }
  return { exports: located, reexportsAll, actions };
}
