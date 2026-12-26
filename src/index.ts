import { readFile, stat } from 'node:fs/promises';
import * as vscode from 'vscode';
import { analyzeFile, buildProjects, isIgnored, isRelevant, type FileFacts, type Project } from './routes.ts';

const INCLUDE = '**/{*.ts,*.tsx,*.js,*.jsx,*.mjs,*.mts,*.cjs,package.json}';
const EXCLUDE = '**/{node_modules,.next,.git,.turbo,.vercel,.yarn,.output}/**';
const READERS = 32;
const SETTLE_MS = 250;

const toPath = (uri: vscode.Uri) => uri.fsPath.replaceAll('\\', '/');

/** Keeps what each source file contributes, and re-reads only the files that change. */
export class RouteIndex implements vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.changed.event;
  private readonly disposables: vscode.Disposable[] = [this.changed];
  private facts = new Map<string, FileFacts>();
  private scan: Promise<void> | undefined;
  private readonly dirty = new Set<string>();
  private rescan = false;
  private timer: NodeJS.Timeout | undefined;

  constructor() {
    const watcher = vscode.workspace.createFileSystemWatcher('**/*');
    this.disposables.push(
      watcher,
      watcher.onDidCreate((uri) => this.touch(uri)),
      watcher.onDidChange((uri) => this.touch(uri)),
      watcher.onDidDelete((uri) => this.touch(uri)),
      vscode.workspace.onDidChangeWorkspaceFolders(() => this.refresh()),
    );
  }

  dispose(): void {
    clearTimeout(this.timer);
    for (const disposable of this.disposables) disposable.dispose();
  }

  async projects(): Promise<Project[]> {
    await (this.scan ??= this.readAll());
    return buildProjects(this.facts);
  }

  async refresh(): Promise<void> {
    this.scan = this.readAll();
    await this.scan;
    this.changed.fire();
  }

  private async readAll(): Promise<void> {
    const facts = new Map<string, FileFacts>();
    const uris = await vscode.workspace.findFiles(INCLUDE, EXCLUDE);
    const queue = uris.map(toPath).filter(isRelevant);
    await Promise.all(Array.from({ length: READERS }, async () => {
      for (let path = queue.pop(); path; path = queue.pop()) await this.read(path, facts);
    }));
    this.facts = facts;
  }

  private async read(path: string, facts: Map<string, FileFacts>): Promise<void> {
    try {
      facts.set(path, analyzeFile(path, await readFile(path, 'utf8')));
    } catch {
      facts.delete(path); // Deleted or unreadable.
    }
  }

  private touch(uri: vscode.Uri): void {
    const path = toPath(uri);
    if (!this.scan || isIgnored(path)) return;
    this.dirty.add(path);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.update(), SETTLE_MS);
  }

  private async update(): Promise<void> {
    await this.scan;
    const paths = [...this.dirty];
    this.dirty.clear();
    let changed = false;
    for (const path of paths) {
      if (isRelevant(path)) {
        await this.read(path, this.facts);
        changed = true;
        continue;
      }
      // Moving or deleting a folder reports the folder, not the files inside it.
      const isFolder = await stat(path).then((info) => info.isDirectory(), () => false);
      const hadFiles = [...this.facts.keys()].some((file) => file.startsWith(`${path}/`));
      if (isFolder || hadFiles) this.rescan = true;
    }
    if (this.rescan) {
      this.rescan = false;
      await this.refresh();
    } else if (changed) {
      this.changed.fire();
    }
  }
}
