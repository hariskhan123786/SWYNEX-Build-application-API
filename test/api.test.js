'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { createServer, createStore } = require('../src/server');

let server; let base;
before(async () => {
  server = createServer(createStore());
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

async function call(method, path, body) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, json: await res.json() };
}

test('T01 normal: health + list returns seeded 24 records with pagination', async () => {
  const health = await call('GET', '/health');
  assert.equal(health.status, 200);
  assert.equal(health.json.records, 24);
  const list = await call('GET', '/applications?limit=5&page=1');
  assert.equal(list.status, 200);
  assert.equal(list.json.data.length, 5);
  assert.equal(list.json.pagination.total, 24);
  assert.equal(list.json.pagination.totalPages, 5);
});

test('T02 missing/empty input: create with empty body is 422', async () => {
  const res = await call('POST', '/applications', {});
  assert.equal(res.status, 422);
  assert.ok(res.json.details.length >= 4);
});

test('T03 constraint violation: invalid status/role values are 422', async () => {
  const res = await call('POST', '/applications', {
    role: 'admin', status: 'hired', submitted_date: 'Submitted Date 9', reviewer_role: 'boss',
  });
  assert.equal(res.status, 422);
  assert.equal(res.json.details.length, 3);
});

test('create assigns next id and record is fetchable', async () => {
  const res = await call('POST', '/applications', {
    role: 'agent', status: 'open', submitted_date: 'Submitted Date 6', reviewer_role: 'recruiter',
  });
  assert.equal(res.status, 201);
  assert.equal(res.json.data.application_id, 'APPLICATION-0025');
  const got = await call('GET', '/applications/APPLICATION-0025');
  assert.equal(got.status, 200);
  assert.equal(got.json.data.role, 'agent');
});

test('duplicate application_id is 409', async () => {
  const res = await call('POST', '/applications', {
    application_id: 'APPLICATION-0001', role: 'owner', status: 'open',
    submitted_date: 'Submitted Date 1', reviewer_role: 'recruiter',
  });
  assert.equal(res.status, 409);
});

test('filter + search work', async () => {
  const closed = await call('GET', '/applications?status=closed&limit=100');
  assert.ok(closed.json.data.every((r) => r.status === 'closed'));
  assert.ok(closed.json.pagination.total >= 5);
  const search = await call('GET', '/applications?search=APPLICATION-0007');
  assert.equal(search.json.pagination.total, 1);
});

test('status workflow: open -> pending -> closed ok, closed -> open rejected', async () => {
  const id = 'APPLICATION-0011'; // seeded open
  let res = await call('PATCH', `/applications/${id}/status`, { status: 'pending' });
  assert.equal(res.status, 200);
  assert.equal(res.json.data.status, 'pending');
  res = await call('PATCH', `/applications/${id}/status`, { status: 'open' });
  assert.equal(res.status, 409);
  res = await call('PATCH', `/applications/${id}/status`, { status: 'closed' });
  assert.equal(res.status, 200);
  res = await call('PATCH', `/applications/${id}/status`, { status: 'pending' });
  assert.equal(res.status, 409);
  assert.deepEqual(res.json.allowed, []);
});

test('unknown id 404, invalid JSON 400, delete works', async () => {
  assert.equal((await call('GET', '/applications/APPLICATION-9999')).status, 404);
  const bad = await fetch(base + '/applications', { method: 'POST',
    headers: { 'Content-Type': 'application/json' }, body: '{not json' });
  assert.equal(bad.status, 400);
  const del = await call('DELETE', '/applications/APPLICATION-0025');
  assert.equal(del.status, 200);
  assert.equal((await call('GET', '/applications/APPLICATION-0025')).status, 404);
});
