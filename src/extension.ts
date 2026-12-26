import * as vscode from 'vscode';
import { RouteIndex } from './index.ts';
import { RequestPanel } from './panel.ts';
import type { Entry } from './routes.ts';
import { RouteTree, type Node } from './tree.ts';

/** The returned object lets the integration tests see what the tree shows. */
export function activate(context: vscode.ExtensionContext) {
  const index = new RouteIndex();
  const tree = new RouteTree(() => index.projects());
  const openEntry = (entry: Entry) => {
    const at = new vscode.Position(entry.line, entry.column);
    // Opening over the request panel would hide the reply, so use the first column instead.
    const viewColumn = panel.isInActiveGroup() ? vscode.ViewColumn.One : vscode.ViewColumn.Active;
    return vscode.window.showTextDocument(vscode.Uri.file(entry.file), { selection: new vscode.Range(at, at), viewColumn });
  };
  const panel = new RequestPanel(context, openEntry);
  context.subscriptions.push(
    index,
    panel,
    index.onDidChange(() => tree.refresh()),
    vscode.window.createTreeView('routeExplorer.routes', { treeDataProvider: tree, showCollapseAll: true }),
    vscode.commands.registerCommand('routeExplorer.refresh', async () => {
      await index.refresh();
      return index.projects();
    }),
    vscode.commands.registerCommand('routeExplorer.open', openEntry),
    vscode.commands.registerCommand('routeExplorer.sendRequest', (node?: Node) => {
      if (node?.type === 'entry' && node.entry.kind === 'handler') panel.show(node.entry, node.project);
    }),
  );
  return { projects: () => index.projects() };
}

export function deactivate(): void {}
