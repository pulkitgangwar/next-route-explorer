import type { Draft, FromPanel, Reply, Target, ToPanel } from '../protocol.ts';
import { buildUrl, paramsIn, parseHeaders } from '../url.ts';

declare function acquireVsCodeApi(): { postMessage(message: FromPanel): void };

const vscode = acquireVsCodeApi();
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const form = $<HTMLFormElement>('form');
const method = $<HTMLSelectElement>('method');
const base = $<HTMLInputElement>('base');
const query = $<HTMLInputElement>('query');
const headers = $<HTMLTextAreaElement>('headers');
const body = $<HTMLTextAreaElement>('body');
const send = $<HTMLButtonElement>('send');
const cancel = $<HTMLButtonElement>('cancel');
const preview = $('preview');
const result = $('result');
const status = $('status');
const note = $('note');
const replyHeaders = $<HTMLDetailsElement>('reply-headers');
const replyBody = $('reply-body');

let target: Target | undefined;
let values: Record<string, string> = {};
let latest = 0;

const isBodyless = () => method.value === 'GET' || method.value === 'HEAD';
const draft = (): Draft => ({
  baseUrl: base.value, method: method.value, values: { ...values }, query: query.value, headers: headers.value, body: body.value,
});
const problem = () => buildUrl(base.value, target?.path ?? '/', values, query.value).problem ?? parseHeaders(headers.value).problem;

function refresh(): void {
  const built = buildUrl(base.value, target?.path ?? '/', values, query.value);
  const issue = problem();
  preview.textContent = issue ?? built.url ?? '';
  preview.classList.toggle('problem', !!issue);
  send.disabled = !!issue;
  $('body-field').hidden = isBodyless();
}

function setBusy(busy: boolean): void {
  cancel.hidden = !busy;
  result.classList.toggle('stale', busy);
}

function submit(): void {
  if (!target || problem()) return;
  setBusy(true);
  vscode.postMessage({ type: 'send', id: ++latest, key: target.key, draft: draft() });
}

function load(next: Target): void {
  target = next;
  latest++; // Ignore a reply that belongs to the previous route.
  values = { ...next.draft.values };
  method.replaceChildren(...next.methods.map((name) => new Option(name)));
  method.value = next.draft.method;
  method.disabled = next.methods.length === 1;
  $('path').textContent = next.path;
  $('open').textContent = next.file;
  base.value = next.draft.baseUrl;
  query.value = next.draft.query;
  headers.value = next.draft.headers;
  body.value = next.draft.body;

  const params = paramsIn(next.path);
  $('params').replaceChildren(...params.flatMap((param, i) => {
    const label = document.createElement('label');
    label.htmlFor = `param-${i}`;
    label.textContent = param.token;
    const input = document.createElement('input');
    input.id = label.htmlFor;
    input.spellcheck = false;
    input.value = values[param.name] ?? '';
    input.placeholder = param.kind === 'one' ? 'Required' : param.kind === 'many' ? 'Required, such as a/b/c' : 'Optional, such as a/b/c';
    input.addEventListener('input', () => { values[param.name] = input.value; });
    return [label, input];
  }));

  result.hidden = true;
  setBusy(false);
  refresh();
  // Reading is safe to do straight away. Anything that can change data waits for the Send button.
  if (isBodyless() && !problem()) submit();
  else ([...$('params').querySelectorAll('input')].find((input) => !input.value) ?? (isBodyless() ? base : body)).focus();
}

const formatSize = (bytes: number) => (bytes < 1000 ? `${bytes} B` : bytes < 1_000_000 ? `${(bytes / 1000).toFixed(1)} kB` : `${(bytes / 1_000_000).toFixed(1)} MB`);

function showReply(reply: Reply): void {
  status.textContent = `${reply.status} ${reply.statusText}`.trim();
  status.className = reply.status < 300 ? 'good' : reply.status < 400 ? 'redirect' : 'bad';
  const facts = document.createElement('span');
  facts.textContent = `${reply.ms} ms, ${formatSize(reply.size)}`;
  status.append(facts);
  const location = reply.headers.find(([name]) => name.toLowerCase() === 'location')?.[1];
  note.textContent = [reply.status >= 300 && reply.status < 400 && location ? `Redirects to ${location}` : '', reply.note].filter(Boolean).join('. ');
  note.hidden = !note.textContent;
  replyHeaders.hidden = false;
  replyHeaders.querySelector('summary')!.textContent = `Response headers (${reply.headers.length})`;
  replyHeaders.querySelector('dl')!.replaceChildren(...reply.headers.flatMap(([name, value]) => {
    const term = document.createElement('dt');
    term.textContent = name;
    const detail = document.createElement('dd');
    detail.textContent = value;
    return [term, detail];
  }));
  replyBody.hidden = false;
  replyBody.textContent = reply.body || 'Empty body';
  replyBody.classList.toggle('empty', !reply.body);
}

function showFailure(message: string): void {
  status.textContent = 'No response';
  status.className = 'bad';
  note.textContent = message;
  note.hidden = false;
  replyHeaders.hidden = true;
  replyBody.hidden = true;
}

window.addEventListener('message', ({ data }: MessageEvent<ToPanel>) => {
  if (data.type === 'load') return load(data.target);
  if (data.id !== latest) return;
  setBusy(false);
  result.hidden = false;
  if (data.type === 'reply') showReply(data.reply);
  else showFailure(data.message);
});
form.addEventListener('input', () => {
  refresh();
  if (target) vscode.postMessage({ type: 'draft', key: target.key, draft: draft() });
});
form.addEventListener('submit', (event) => {
  event.preventDefault();
  submit();
});
form.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey)) return;
  event.preventDefault();
  submit();
});
cancel.addEventListener('click', () => vscode.postMessage({ type: 'cancel' }));
$('open').addEventListener('click', () => target && vscode.postMessage({ type: 'open', key: target.key }));
vscode.postMessage({ type: 'ready' });
