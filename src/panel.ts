import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';
import type { Draft, FromPanel, Target, ToPanel } from './protocol.ts';
import { sendRequest } from './request.ts';
import type { Entry, Project } from './routes.ts';
import { buildUrl, parseHeaders } from './url.ts';

const BODYLESS = new Set(['GET', 'HEAD']);

interface Current {
  target: Target;
  entry: Entry;
}

/** One reusable panel that composes a request and shows the reply. */
export class RequestPanel implements vscode.Disposable {
  private readonly context: vscode.ExtensionContext;
  private readonly openEntry: (entry: Entry) => unknown;
  private panel: vscode.WebviewPanel | undefined;
  private current: Current | undefined;
  private pending: AbortController | undefined;
  /** Kept in memory only, because headers can hold tokens. */
  private readonly drafts = new Map<string, Draft>();
  private readonly baseUrls = new Map<string, string>();
  private readonly roots = new Map<string, string>();

  constructor(context: vscode.ExtensionContext, openEntry: (entry: Entry) => unknown) {
    this.context = context;
    this.openEntry = openEntry;
  }

  show(entry: Entry, project: Project): void {
    const key = `${entry.file}#${entry.methods!.join()}`;
    const configured = vscode.workspace.getConfiguration('routeExplorer', vscode.Uri.file(entry.file)).get<string>('baseUrl');
    const baseUrl = this.baseUrls.get(project.root) || configured || project.defaultUrl;
    const method = entry.methods![0]!;
    const blank: Draft = { baseUrl, method, values: {}, query: '', headers: BODYLESS.has(method) ? '' : 'Content-Type: application/json', body: '' };
    this.roots.set(key, project.root);
    this.current = {
      entry,
      target: { key, path: entry.path!, methods: entry.methods!, file: vscode.workspace.asRelativePath(entry.file), draft: { ...(this.drafts.get(key) ?? blank), baseUrl } },
    };
    this.pending?.abort();
    if (this.panel) {
      this.panel.reveal(undefined, false);
      this.load();
    } else {
      this.create(); // The page asks for its target once it has loaded.
    }
  }

  isInActiveGroup(): boolean {
    return !!this.panel?.visible && this.panel.viewColumn === vscode.window.tabGroups.activeTabGroup.viewColumn;
  }

  dispose(): void {
    this.panel?.dispose();
  }

  private create(): void {
    const resources = ['dist', 'media'].map((folder) => vscode.Uri.joinPath(this.context.extensionUri, folder));
    const panel = vscode.window.createWebviewPanel('routeExplorer.request', 'Test Request', vscode.ViewColumn.Beside, {
      enableScripts: true,
      localResourceRoots: resources,
      retainContextWhenHidden: true,
    });
    this.panel = panel;
    panel.webview.onDidReceiveMessage((message: FromPanel) => this.receive(message));
    panel.onDidDispose(() => {
      this.pending?.abort();
      this.panel = undefined;
    });
    panel.webview.html = this.html(panel.webview);
  }

  private html(webview: vscode.Webview): string {
    const file = (...path: string[]) => webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, ...path)).toString();
    const nonce = randomBytes(16).toString('base64');
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; script-src 'nonce-${nonce}'">
<meta name="viewport" content="width=device-width">
<link rel="stylesheet" href="${file('media', 'request.css')}">
<title>Test Request</title>
</head>
<body>
<form id="form">
  <header><select id="method" aria-label="Method"></select><h1 id="path"></h1><button type="button" id="open" class="link"></button></header>
  <label for="base">Base URL</label><input id="base" spellcheck="false">
  <div id="params"></div>
  <label for="query">Query string</label><input id="query" spellcheck="false" placeholder="page=1&amp;limit=20">
  <label for="headers">Headers</label><textarea id="headers" rows="2" spellcheck="false" placeholder="Authorization: Bearer ..."></textarea>
  <div id="body-field"><label for="body">Body</label><textarea id="body" rows="7" spellcheck="false" placeholder='{ "name": "value" }'></textarea></div>
  <div class="actions"><button id="send">Send</button><button type="button" id="cancel" class="secondary" hidden>Cancel</button><output id="preview"></output></div>
</form>
<section id="result" aria-live="polite" hidden>
  <p id="status"></p>
  <p id="note" hidden></p>
  <details id="reply-headers"><summary></summary><dl></dl></details>
  <pre id="reply-body" tabindex="0"></pre>
</section>
<script nonce="${nonce}" src="${file('dist', 'webview.js')}"></script>
</body>
</html>`;
  }

  private post(message: ToPanel): void {
    void this.panel?.webview.postMessage(message);
  }

  private load(): void {
    if (!this.current || !this.panel) return;
    this.panel.title = this.current.entry.label;
    this.post({ type: 'load', target: this.current.target });
  }

  private receive(message: FromPanel): void {
    switch (message.type) {
      case 'ready': return this.load();
      case 'cancel': return this.pending?.abort();
      case 'open': return void (this.current && this.openEntry(this.current.entry));
      case 'draft': return this.remember(message.key, message.draft);
      case 'send':
        if (message.key !== this.current?.target.key) return;
        this.remember(message.key, message.draft);
        void this.send(message.id, message.draft);
    }
  }

  private remember(key: string, draft: Draft): void {
    this.drafts.set(key, draft);
    const root = this.roots.get(key);
    // A changed base URL applies to every route in the same project.
    if (root !== undefined && draft.baseUrl !== this.current?.target.draft.baseUrl) this.baseUrls.set(root, draft.baseUrl);
  }

  private async send(id: number, draft: Draft): Promise<void> {
    this.pending?.abort();
    const controller = new AbortController();
    this.pending = controller;
    const { url, problem } = buildUrl(draft.baseUrl, this.current?.target.path ?? '/', draft.values, draft.query);
    const { headers, problem: headerProblem } = parseHeaders(draft.headers);
    try {
      if (!url || headerProblem) throw new Error(problem ?? headerProblem);
      const body = BODYLESS.has(draft.method) || !draft.body ? undefined : draft.body;
      const reply = await sendRequest({ method: draft.method, url, headers, body, signal: controller.signal });
      this.post({ type: 'reply', id, reply });
    } catch (error) {
      this.post({ type: 'failed', id, message: error instanceof Error ? error.message : String(error) });
    }
  }
}
