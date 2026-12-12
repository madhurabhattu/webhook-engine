import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = await readFile(path.join(root, 'public/index.html'), 'utf8');
const css = await readFile(path.join(root, 'public/styles.css'), 'utf8');
const app = await readFile(path.join(root, 'public/app.js'), 'utf8');

test('dashboard exposes both delivery modes and the recovery workflow', () => {
  for (const phrase of ['Deliver every event', 'Deliver latest state', 'Pause receiver', 'Queue 100 events', 'Resume &amp; deliver', 'Test late arrival']) {
    assert.ok(html.includes(phrase), `missing ${phrase}`);
  }
  for (const key of ['accepted', 'delivered', 'attempts', 'superseded', 'receiverVersion', 'receiverQuantity']) {
    assert.ok(html.includes(`data-stat="${key}"`), `missing statistic ${key}`);
  }
});

test('dashboard uses the run API contract and renders error and loading states accessibly', () => {
  for (const action of ['pause', 'seed', 'resume', 'late']) assert.ok(app.includes(`'${action}'`));
  assert.match(app, /\/api\/runs\?id=/);
  assert.match(html, /role="alert"/);
  assert.match(html, /disabled/);
  assert.match(html, /aria-label=/);
});

test('dashboard has responsive and reduced motion styles', () => {
  assert.match(css, /@media\(max-width:760px\)/);
  assert.match(css, /prefers-reduced-motion:reduce/);
});
