import assert from 'node:assert/strict';
import { test } from 'node:test';
import { analyzeFile, buildProjects, isRelevant, urlOf } from '../src/routes.ts';

const build = (files: Record<string, string>) =>
  buildProjects(new Map(Object.entries(files).filter(([path]) => isRelevant(path)).map(([path, text]) => [path, analyzeFile(path, text)])));
const rows = (files: Record<string, string>, project = 0) =>
  build(files)[project]!.entries.map(({ kind, label, detail }) => [kind, label, detail].filter(Boolean).join(' | '));
const next = (extra = {}) => JSON.stringify({ name: 'web', dependencies: { next: '16.0.0' }, ...extra });
const page = 'export default function Page() {}';

test('turns folders into URLs', () => {
  const cases: [string, string | undefined][] = [
    ['', '/'], ['blog/[slug]', '/blog/[slug]'], ['(shop)/cart', '/cart'], ['docs/[[...path]]', '/docs/[[...path]]'],
    ['dash/@team/members', '/dash/members'], ['_lib/x', undefined], ['blog/_components', undefined], ['%5Fhidden', '/_hidden'],
    ['feed/@modal/(.)photo/[id]', '/feed/photo/[id]'], ['feed/(..)photo', '/photo'], ['a/b/(..)(..)c', '/c'], ['a/b/(...)login', '/login'],
  ];
  for (const [folder, url] of cases) assert.equal(urlOf(folder), url, folder);
});

test('lists each kind of entry, one row per handler method', () => {
  const files = {
    '/w/package.json': next(),
    '/w/src/app/layout.tsx': page,
    '/w/src/app/(shop)/cart/page.tsx': page,
    '/w/src/app/_lib/page.tsx': page,
    '/w/src/app/api/users/route.ts': 'export const POST = 1;\nexport async function GET() {}\nexport const dynamic = "auto";',
    '/w/src/app/api/all/route.ts': 'export * from "x"',
    '/w/src/middleware.ts': 'export const config = {};\nexport function middleware() {}',
    '/w/middleware.ts': 'export function middleware() {}',
    '/w/src/lib/actions.ts': '"use server"\nexport async function save() {}',
    '/w/node_modules/x/app/page.tsx': page,
    '/w/dist/actions.js': '"use server"\nexport async function save() {}',
  };
  assert.deepEqual(rows(files).sort(), [
    'handler | ANY /api/all', 'handler | GET /api/users', 'handler | POST /api/users', 'layout | /', 'middleware | src/middleware.ts',
    'page | /cart | (shop)/cart', 'action | save | src/lib/actions.ts',
  ].sort());
});

test('finds only Next.js projects in a monorepo, each with its own settings', () => {
  const files = {
    '/m/package.json': '{ "name": "root" }',
    '/m/apps/admin/package.json': next({ name: 'admin', scripts: { dev: 'next dev -p 3001' } }),
    '/m/apps/admin/app/page.tsx': page,
    '/m/apps/shop/package.json': '{ "name": "shop", "scripts": { "dev": "PORT=4000 next dev --experimental-https" } }',
    '/m/apps/shop/next.config.mjs': 'export default {\n  // basePath: "/old",\n  basePath: "/shop",\n}',
    '/m/apps/shop/app/api/route.ts': 'export function GET() {}',
    '/m/apps/shop/proxy.ts': 'export function proxy() {}',
    '/m/apps/mobile/package.json': '{ "name": "mobile", "dependencies": { "expo-router": "1" } }',
    '/m/apps/mobile/src/app/layout.tsx': page,
    '/m/packages/core/actions.ts': '"use server"\nexport async function shared() {}',
  };
  const projects = build(files);
  assert.deepEqual(projects.map(({ name, defaultUrl }) => [name, defaultUrl]), [
    ['admin', 'http://localhost:3001'], ['shop', 'https://localhost:4000'], ['Outside these projects', ''],
  ]);
  assert.equal(projects[1]!.entries.find((entry) => entry.kind === 'handler')!.path, '/shop/api');
  assert.ok(projects[1]!.entries.some((entry) => entry.label === 'proxy.ts'));
  assert.equal(projects[2]!.entries[0]!.label, 'shared');
});

test('keeps the methods of one path together', () => {
  const files = {
    '/w/package.json': next(),
    '/w/app/page.tsx': page,
    '/w/app/layout.tsx': page,
    '/w/app/login/page.tsx': page,
    '/w/app/api/users/[id]/route.ts': 'export const DELETE = 1;',
    '/w/app/api/users/route.ts': 'export const POST = 1, x = 2;\nexport const GET = 1;',
    '/w/app/actions.ts': '"use server"\nexport async function zebra() {}\nexport async function apple() {}',
  };
  assert.deepEqual(build(files)[0]!.entries.map((entry) => entry.label), [
    'zebra', 'apple', 'GET /api/users', 'POST /api/users', 'DELETE /api/users/[id]', '/', '/', '/login',
  ]);
});

test('survives broken files and folders without a project', () => {
  assert.deepEqual(build({ '/x/app/page.tsx': page, '/x/package.json': '{ "name": ' }), []);
  assert.deepEqual(rows({ '/w/package.json': next(), '/w/app/page.tsx': 'export default (', '/w/app/api/route.ts': '`${' }), ['page | /']);
});
