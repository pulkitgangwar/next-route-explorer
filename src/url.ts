// Shared by the extension and the request panel, so it must not import Node or VS Code.

export interface Param {
  name: string;
  /** "[id]", "[...slug]" or "[[...slug]]". */
  token: string;
  kind: 'one' | 'many' | 'optional';
}

export function paramsIn(path: string): Param[] {
  return path.split('/').flatMap((token): Param[] => {
    const match = /^(\[?)\[(\.\.\.)?([^\]]+)\]\]?$/.exec(token);
    if (!match) return [];
    return [{ name: match[3]!, token, kind: match[1] ? 'optional' : match[2] ? 'many' : 'one' }];
  });
}

export type BuiltUrl = { url: string; problem?: undefined } | { url?: undefined; problem: string };

export function buildUrl(baseUrl: string, path: string, values: Record<string, string>, query = ''): BuiltUrl {
  const base = baseUrl.trim().replace(/\/+$/, '');
  if (!base) return { problem: 'Enter a base URL' };
  const params = new Map(paramsIn(path).map((param) => [param.token, param]));
  const segments: string[] = [];
  for (const segment of path.split('/')) {
    const param = params.get(segment);
    if (!param) {
      segments.push(segment);
      continue;
    }
    const value = (values[param.name] ?? '').trim();
    const parts = param.kind === 'one' ? [value] : value.split('/');
    const filled = parts.filter(Boolean).map(encodeURIComponent);
    if (!filled.length && param.kind !== 'optional') return { problem: `Enter a value for ${param.name}` };
    segments.push(...filled);
  }
  try {
    const url = new URL((/^[a-z][a-z\d+.-]*:\/\//i.test(base) ? base : `http://${base}`) + (segments.join('/') || '/'));
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return { problem: 'The base URL must start with http:// or https://' };
    url.search = query.trim();
    return { url: url.href };
  } catch {
    return { problem: 'The base URL is not valid' };
  }
}

/** Reads "Name: value" lines. Returns the first line that is not one as a problem. */
export function parseHeaders(text: string): { headers: [string, string][]; problem?: string } {
  const headers: [string, string][] = [];
  for (const line of text.split('\n').map((item) => item.trim()).filter(Boolean)) {
    const match = /^([!#$%&'*+.^_`|~\w-]+)\s*:\s*(.*)$/.exec(line);
    if (!match) return { headers, problem: `Write headers as "Name: value". Problem line: ${line}` };
    headers.push([match[1]!, match[2]!]);
  }
  return { headers };
}
