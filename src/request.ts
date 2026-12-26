import http from 'node:http';
import https from 'node:https';
import type { Reply } from './protocol.ts';

export interface RequestOptions {
  method: string;
  url: string;
  headers: [string, string][];
  body?: string;
  signal?: AbortSignal;
  timeout?: number;
  maxBytes?: number;
}

const LOCAL_HOST = /^(?:localhost|127\.0\.0\.1|\[::1\]|.+\.localhost)$/;

/** Indents JSON without parsing its values, so long numbers keep every digit. */
export function formatJson(text: string): string {
  try {
    JSON.parse(text);
  } catch {
    return text;
  }
  const tokens = text.match(/"(?:\\.|[^"\\])*"|[{}[\],:]|[^\s{}[\],:"]+/g) ?? [];
  let depth = 0;
  let out = '';
  tokens.forEach((token, i) => {
    const newline = () => `\n${'  '.repeat(depth)}`;
    if (token === '{' || token === '[') {
      depth++;
      const next = tokens[i + 1];
      out += token + (next === '}' || next === ']' ? '' : newline());
    } else if (token === '}' || token === ']') {
      depth--;
      const previous = tokens[i - 1];
      out += (previous === '{' || previous === '[' ? '' : newline()) + token;
    } else if (token === ',') out += token + newline();
    else out += token === ':' ? ': ' : token;
  });
  return out;
}

function describeError(error: NodeJS.ErrnoException, url: URL): string {
  // Node tries IPv6 and IPv4 for localhost, and wraps the failures together.
  const code = error.code ?? (error as unknown as AggregateError).errors?.[0]?.code;
  if (code === 'ECONNREFUSED') return `Nothing is running at ${url.origin}. Start the dev server, or change the base URL.`;
  if (code === 'ENOTFOUND') return `Could not find the host ${url.hostname}.`;
  if (code === 'ECONNRESET') return 'The server closed the connection before it replied.';
  return error.message || String(code ?? error);
}

const isText = (type: string) => !type || /^text\/|json|xml|javascript|x-www-form-urlencoded|x-component|graphql|yaml/i.test(type);

/**
 * Sends one request and never follows redirects, so a middleware redirect is visible.
 * A response that is too long or never ends is returned as far as it got.
 */
export function sendRequest(options: RequestOptions): Promise<Reply> {
  const { method, headers, body, signal, timeout = 30_000, maxBytes = 1_000_000 } = options;
  const url = new URL(options.url);
  const started = performance.now();

  return new Promise((resolve, reject) => {
    const client = url.protocol === 'https:' ? https : http;
    const grouped: Record<string, string[]> = {};
    for (const [name, value] of headers) (grouped[name.toLowerCase()] ??= []).push(value);
    if (body !== undefined) grouped['content-length'] = [String(Buffer.byteLength(body))];

    const request = client.request(url, {
      method,
      headers: Object.fromEntries(Object.entries(grouped).map(([name, values]) => [name, values.length > 1 ? values : values[0]!])),
      // Dev servers use self-signed certificates. Anything beyond this machine is still verified.
      ...(client === https && { rejectUnauthorized: !LOCAL_HOST.test(url.hostname) }),
    });

    let finish: ((note: string) => void) | undefined;
    let cancelled = false;
    const timer = setTimeout(() => {
      if (finish) finish(`Stopped after ${timeout / 1000} seconds. The response was still arriving.`);
      else request.destroy(new Error(`No response after ${timeout / 1000} seconds.`));
    }, timeout);
    const cancel = () => {
      cancelled = true;
      if (finish) finish('Cancelled. This is what had arrived.');
      else request.destroy(new Error('Cancelled.'));
    };
    if (signal?.aborted) cancel();
    signal?.addEventListener('abort', cancel, { once: true });
    const settle = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
    };

    request.on('error', (error) => {
      settle();
      reject(new Error(cancelled ? 'Cancelled.' : describeError(error, url)));
    });
    request.on('response', (response) => {
      const ms = Math.round(performance.now() - started);
      const chunks: Buffer[] = [];
      let size = 0;
      let done = false;
      finish = (note) => {
        if (done) return;
        done = true;
        settle();
        const type = response.headers['content-type'] ?? '';
        const raw = Buffer.concat(chunks);
        let text = isText(type) ? raw.subarray(0, maxBytes).toString('utf8') : `Binary response (${type})`;
        if (/json/i.test(type) && !note) text = formatJson(text);
        const pairs: [string, string][] = [];
        for (let i = 0; i < response.rawHeaders.length; i += 2) pairs.push([response.rawHeaders[i]!, response.rawHeaders[i + 1]!]);
        resolve({ status: response.statusCode ?? 0, statusText: response.statusMessage ?? '', ms, size, headers: pairs, body: text, note });
        response.destroy();
      };
      response.on('data', (chunk: Buffer) => {
        if (done) return;
        chunks.push(chunk);
        size += chunk.length;
        if (size > maxBytes) finish?.(`Only the first ${maxBytes / 1_000_000} MB is shown.`);
      });
      response.on('end', () => finish?.(''));
      response.on('error', () => finish?.('The connection closed before the response was complete.'));
    });
    request.end(body);
  });
}
