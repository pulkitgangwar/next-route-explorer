import assert from 'node:assert/strict';
import { test } from 'node:test';
import { analyzeSource, type Named } from '../src/source.ts';

const names = (items: Named[]) => items.map((item) => item.name);
const at = (text: string, { line, column }: Named) => text.split('\n')[line]!.slice(column);

test('reads every way to export a route handler', () => {
  assert.deepEqual(names(analyzeSource('export async function GET() {}\nexport const POST = wrap(async () => {});').exports), ['GET', 'POST']);
  assert.deepEqual(names(analyzeSource('export const { GET, post: POST, x: PUT = y } = handlers;').exports), ['GET', 'POST', 'PUT']);
  assert.deepEqual(names(analyzeSource('export { GET, handler as POST, type Foo } from "@/auth";').exports), ['GET', 'POST']);
  assert.deepEqual(names(analyzeSource('export type A = 1;\nexport interface B {}\nexport default async function Page() {}').exports), ['default']);
  assert.equal(analyzeSource('export * from "./handlers";').reexportsAll, true);
});

test('ignores exports in comments, strings and nested code', () => {
  const text = '// export function GET() {}\nconst s = "export const POST = 1";\nconst t = `${fn({ a: `}` })} export const PUT = 1`;\nexport const DELETE = 1;';
  assert.deepEqual(names(analyzeSource(text).exports), ['DELETE']);
});

test('jumps to where a renamed handler is written', () => {
  const text = 'async function handler() {}\n\nexport { handler as GET };';
  assert.match(at(text, analyzeSource(text).exports[0]!), /^handler\(\)/);
});

test('lists every runtime export of a "use server" file', () => {
  const text = '// note\n"use strict";\n\'use server\'\nexport interface State {}\nexport async function save() {}\nexport const remove = client.action(async () => {});\nexport default async function main() {}';
  assert.deepEqual(names(analyzeSource(text).actions), ['save', 'remove', 'main']);
  assert.deepEqual(analyzeSource('const x = "use server";\nexport async function no() {}').actions, []);
});

test('names inline server actions', () => {
  const text = `
export default function Page() {
  async function create(data: FormData) { 'use server'; }
  const update = async (id: string): Promise<void> => {
    'use server';
  };
  const typed: Action = async () => { "use server" };
  const cached = wrap(async () => { 'use server' });
  const api = { remove: async () => { 'use server' }, async archive() { 'use server' } };
  return <form action={async () => { 'use server'; await create(); }}>don't</form>;
}`;
  const { actions } = analyzeSource(text);
  assert.deepEqual(names(actions), ['create', 'update', 'typed', 'cached', 'remove', 'archive', 'inline action']);
  assert.match(at(text, actions[1]!), /^update = async/);
  assert.match(at(text, actions[6]!), /^async \(\)/);
});
