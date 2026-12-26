import * as vscode from 'vscode';
import type { Entry, Kind, Project } from './routes.ts';

export type Node =
  | { type: 'project'; project: Project }
  | { type: 'section'; project: Project; kind: Kind }
  | { type: 'entry'; project: Project; entry: Entry };

const SECTIONS: { kind: Kind; title: string; icon: string }[] = [
  { kind: 'page', title: 'Pages', icon: 'browser' },
  { kind: 'layout', title: 'Layouts', icon: 'layout' },
  { kind: 'handler', title: 'Route Handlers', icon: 'plug' },
  { kind: 'middleware', title: 'Middleware', icon: 'filter' },
  { kind: 'action', title: 'Server Actions', icon: 'zap' },
];

const METHOD_COLORS: Record<string, string> = {
  GET: 'charts.green', POST: 'charts.yellow', PUT: 'charts.blue', PATCH: 'charts.purple', DELETE: 'charts.red',
};

function entryIcon({ kind, methods }: Entry): vscode.ThemeIcon {
  if (kind !== 'handler') return new vscode.ThemeIcon(SECTIONS.find((section) => section.kind === kind)!.icon);
  const color = methods!.length === 1 ? METHOD_COLORS[methods![0]!] : undefined;
  return new vscode.ThemeIcon('circle-filled', color ? new vscode.ThemeColor(color) : undefined);
}

export class RouteTree implements vscode.TreeDataProvider<Node> {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;
  private readonly load: () => Promise<Project[]>;

  constructor(load: () => Promise<Project[]>) {
    this.load = load;
  }

  refresh(): void {
    this.changed.fire();
  }

  async getChildren(node?: Node): Promise<Node[]> {
    if (!node) {
      const projects = await this.load();
      // With a single project, an extra level would only add a click.
      if (projects.length === 1) return this.sections(projects[0]!);
      return projects.map((project) => ({ type: 'project', project }));
    }
    if (node.type === 'project') return this.sections(node.project);
    if (node.type === 'entry') return [];
    return node.project.entries.filter((entry) => entry.kind === node.kind).map((entry) => ({ type: 'entry', project: node.project, entry }));
  }

  private sections(project: Project): Node[] {
    return SECTIONS.filter(({ kind }) => project.entries.some((entry) => entry.kind === kind)).map(({ kind }) => ({ type: 'section', project, kind }));
  }

  getTreeItem(node: Node): vscode.TreeItem {
    const { Collapsed, Expanded, None } = vscode.TreeItemCollapsibleState;
    if (node.type === 'project') {
      const item = new vscode.TreeItem(node.project.name, Expanded);
      item.id = `project:${node.project.root}`;
      item.description = node.project.root && vscode.workspace.asRelativePath(node.project.root);
      return item;
    }
    if (node.type === 'section') {
      const { title } = SECTIONS.find((section) => section.kind === node.kind)!;
      // Server actions are the longest list and the least often browsed.
      const item = new vscode.TreeItem(title, node.kind === 'action' ? Collapsed : Expanded);
      item.id = `section:${node.project.root}:${node.kind}`;
      item.description = String(node.project.entries.filter((entry) => entry.kind === node.kind).length);
      return item;
    }
    const { entry, project } = node;
    const relative = vscode.workspace.asRelativePath(entry.file);
    const item = new vscode.TreeItem(entry.label, None);
    item.id = `entry:${entry.kind}:${entry.file}:${entry.label}:${entry.line}:${entry.column}`;
    item.description = entry.kind === 'action' && !project.root ? relative : entry.detail;
    item.tooltip = `${entry.label}\n${relative}:${entry.line + 1}`;
    item.iconPath = entryIcon(entry);
    item.contextValue = entry.kind;
    item.command = { command: 'routeExplorer.open', title: 'Open', arguments: [entry] };
    return item;
  }
}
