import { analyzeSource, type Named, type SourceFacts } from './source.ts';

export type Kind = 'page' | 'layout' | 'handler' | 'middleware' | 'action';

export interface Entry {
  kind: Kind;
  label: string;
  /** Extra context when the label alone would be ambiguous. */
  detail: string;
  file: string;
  line: number;
  column: number;
  /** Handlers only: the path to request, including any basePath, and the methods to offer. */
  path?: string;
  methods?: string[];
}

export interface Project {
  /** Forward-slash path of the project folder. Empty for server actions that live outside every project. */
  root: string;
  name: string;
  defaultUrl: string;
  entries: Entry[];
}

export interface FileFacts extends Partial<SourceFacts> {
  /** package.json only. */
  manifest?: { name: string; usesNext: boolean; defaultUrl: string };
  /** next.config only. */
  basePath?: string;
}

export const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];

const SOURCE = /\.(?:tsx?|jsx?|mjs|mts)$/;
const IGNORED = /(?:^|\/)(?:node_modules|\.next|\.git|\.turbo|\.vercel|\.yarn|\.output)(?:\/|$)/;
const BUILD_OUTPUT = /(?:^|\/)(?:dist|build|out|coverage)\//;
const CONFIG = /\/next\.config\.(?:js|mjs|cjs|ts|mts)$/;

export const isIgnored = (path: string): boolean => IGNORED.test(path);
export const isRelevant = (path: string): boolean =>
  !isIgnored(path) && !path.endsWith('.d.ts') && (path.endsWith('/package.json') || CONFIG.test(path) || SOURCE.test(path));

const dirname = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')));
const basename = (path: string) => path.slice(path.lastIndexOf('/') + 1);

function readManifest(text: string): FileFacts {
  try {
    const manifest = JSON.parse(text) as Record<string, any>;
    const dev = String(manifest.scripts?.dev ?? '');
    const port = /(?:^|\s)(?:-p|--port)[ =]?(\d+)/.exec(dev)?.[1] ?? /\bPORT=(\d+)/.exec(dev)?.[1] ?? '3000';
    const protocol = dev.includes('--experimental-https') ? 'https' : 'http';
    return {
      manifest: {
        name: String(manifest.name ?? ''),
        usesNext: Boolean(manifest.dependencies?.next ?? manifest.devDependencies?.next),
        defaultUrl: `${protocol}://localhost:${port}`,
      },
    };
  } catch {
    return {}; // Half-written JSON. The next save fixes it.
  }
}

export function analyzeFile(path: string, text: string): FileFacts {
  if (path.endsWith('/package.json')) return readManifest(text);
  if (CONFIG.test(path)) return { basePath: /^[^/\n]*\bbasePath\s*:\s*(['"`])(\/[^'"`$]*)\1/m.exec(text)?.[2] ?? '' };
  // Most files can be skipped without reading them closely.
  if (!text.includes('use server') && !/\/(?:page|layout|route|middleware|proxy)\.[jt]sx?$/.test(path)) return {};
  return analyzeSource(text);
}

/** Turns a folder inside `app` into the URL it serves, or undefined when it is private. */
export function urlOf(folder: string): string | undefined {
  let segments: string[] = [];
  for (const raw of folder.split('/').filter(Boolean)) {
    if (raw.startsWith('_')) return undefined;
    if (raw.startsWith('@') || /^\([^.)][^)]*\)$/.test(raw)) continue;
    let name = raw.replace(/^%5F/i, '_');
    if (name.startsWith('(...)')) {
      segments = [];
      name = name.slice(5);
    } else {
      while (name.startsWith('(..)')) {
        segments.pop();
        name = name.slice(4);
      }
      if (name.startsWith('(.)')) name = name.slice(3);
    }
    segments.push(name);
  }
  return `/${segments.join('/')}`;
}

function routeEntries(file: string, folder: string, facts: FileFacts, basePath: string): Entry[] {
  const kind = /^(page|layout|route)\.[jt]sx?$/.exec(basename(file))?.[1];
  const url = kind && urlOf(folder);
  if (!url) return [];
  // Route groups, slots and intercepted routes do not show in the URL, so name the folder too.
  const detail = `/${folder}` === url ? '' : folder;
  const exports = facts.exports ?? [];
  const find = (name: string): Named => exports.find((item) => item.name === name) ?? { name, line: 0, column: 0 };
  if (kind !== 'route') {
    const { line, column } = find('default');
    return [{ kind: kind as Kind, label: url, detail, file, line, column }];
  }
  const path = basePath + (url === '/' && basePath ? '' : url);
  const methods = METHODS.filter((method) => exports.some((item) => item.name === method));
  if (!methods.length) {
    return facts.reexportsAll ? [{ kind: 'handler', label: `ANY ${url}`, detail, file, line: 0, column: 0, path, methods: METHODS }] : [];
  }
  return methods.map((method) => {
    const { line, column } = find(method);
    return { kind: 'handler', label: `${method} ${url}`, detail, file, line, column, path, methods: [method] };
  });
}

function compareEntries(a: Entry, b: Entry): number {
  if (a.kind !== b.kind) return a.kind.localeCompare(b.kind);
  if (a.kind === 'handler') return a.path!.localeCompare(b.path!) || METHODS.indexOf(a.methods![0]!) - METHODS.indexOf(b.methods![0]!);
  if (a.kind === 'action') return a.file.localeCompare(b.file) || a.line - b.line;
  return a.label.localeCompare(b.label) || a.detail.localeCompare(b.detail);
}

export function buildProjects(files: ReadonlyMap<string, FileFacts>): Project[] {
  // A project is a folder that uses Next.js and has an app directory with something in it.
  const candidates = new Set<string>();
  for (const [file, facts] of files) {
    if (facts.manifest?.usesNext || facts.basePath !== undefined) candidates.add(dirname(file));
  }
  const appFile = /\/(?:page|layout|route)\.[jt]sx?$/;
  const paths = [...files.keys()];
  const roots = new Map<string, { app: string; basePath: string; project: Project }>();
  for (const root of candidates) {
    // Next.js ignores src/app when app exists.
    const app = [`${root}/app/`, `${root}/src/app/`].find((folder) => paths.some((path) => path.startsWith(folder) && appFile.test(path)));
    if (!app) continue;
    const manifest = files.get(`${root}/package.json`)?.manifest;
    const config = paths.find((path) => CONFIG.test(path) && dirname(path) === root);
    roots.set(root, {
      app,
      basePath: (config && files.get(config)?.basePath) || '',
      project: { root, name: manifest?.name || basename(root), defaultUrl: manifest?.defaultUrl ?? 'http://localhost:3000', entries: [] },
    });
  }
  if (!roots.size) return [];

  const shared: Project = { root: '', name: 'Outside these projects', defaultUrl: '', entries: [] };
  for (const [file, facts] of files) {
    let root = dirname(file);
    while (root && !roots.has(root)) root = dirname(root);
    const owner = roots.get(root);
    const relative = owner ? file.slice(root.length + 1) : file;
    const isOutput = owner ? relative.search(BUILD_OUTPUT) === 0 : BUILD_OUTPUT.test(file);
    if (isOutput) continue;
    const entries = (owner?.project ?? shared).entries;

    if (owner && file.startsWith(owner.app)) entries.push(...routeEntries(file, dirname(file.slice(owner.app.length)), facts, owner.basePath));
    // Next.js 16 renamed middleware to proxy. Either one only runs from beside the app directory.
    const name = /^(middleware|proxy)\.[jt]s$/.exec(basename(file))?.[1];
    if (owner && name && `${dirname(file)}/app/` === owner.app) {
      const { line, column } = facts.exports?.find((item) => item.name === name || item.name === 'default') ?? { line: 0, column: 0 };
      entries.push({ kind: 'middleware', label: relative, detail: '', file, line, column });
    }
    for (const action of facts.actions ?? []) {
      entries.push({ kind: 'action', label: action.name, detail: relative, file, line: action.line, column: action.column });
    }
  }
  const projects = [...roots.values()].map(({ project }) => project).sort((a, b) => a.name.localeCompare(b.name));
  if (shared.entries.length) projects.push(shared);
  for (const project of projects) project.entries.sort(compareEntries);
  return projects;
}
