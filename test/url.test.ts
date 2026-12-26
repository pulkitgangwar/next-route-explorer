import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildUrl, paramsIn, parseHeaders } from '../src/url.ts';

test('finds dynamic segments', () => {
  assert.deepEqual(paramsIn('/a/[id]/[...rest]/[[...more]]').map(({ name, kind }) => [name, kind]), [['id', 'one'], ['rest', 'many'], ['more', 'optional']]);
});

test('fills in and encodes parameters', () => {
  const url = (path: string, values = {}, query = '') => buildUrl('localhost:3000/', path, values, query).url;
  assert.equal(url('/'), 'http://localhost:3000/');
  assert.equal(url('/u/[id]', { id: 'a/b c' }, '?x=1&y=2'), 'http://localhost:3000/u/a%2Fb%20c?x=1&y=2');
  assert.equal(url('/d/[...p]', { p: 'a/b c' }), 'http://localhost:3000/d/a/b%20c');
  assert.equal(url('/d/[[...p]]'), 'http://localhost:3000/d');
});

test('says what is missing', () => {
  assert.equal(buildUrl('x', '/u/[id]', {}).problem, 'Enter a value for id');
  assert.equal(buildUrl(' ', '/', {}).problem, 'Enter a base URL');
  assert.equal(buildUrl('http://a b', '/', {}).problem, 'The base URL is not valid');
  assert.match(buildUrl('file:///etc', '/', {}).problem!, /must start with http/);
});

test('reads headers', () => {
  assert.deepEqual(parseHeaders('A: 1\n\nX-Url:http://b:2 ').headers, [['A', '1'], ['X-Url', 'http://b:2']]);
  assert.match(parseHeaders('nope').problem!, /Problem line: nope/);
});
