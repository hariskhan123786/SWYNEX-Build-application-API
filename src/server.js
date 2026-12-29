'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const STATUSES = ['open', 'pending', 'closed'];
const ROLES = ['owner', 'agent', 'requester'];
const REVIEWER_ROLES = ['recruiter', 'viewer'];
// Status workflow (consistent with Task 1 stages: open≈Draft/Submitted,
// pending≈Screening..Offer, closed≈Hired/Rejected/Withdrawn — terminal).
const TRANSITIONS = { open: ['pending', 'closed'], pending: ['closed'], closed: [] };

function loadSeed() {
  const file = path.join(__dirname, '..', 'data', 'mock-input.json');
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function validateApplication(body, { partial = false } = {}) {
  const errors = [];
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return ['Request body must be a JSON object'];
  }
  const required = ['role', 'status', 'submitted_date', 'reviewer_role'];
  for (const field of required) {
    if (!partial && (body[field] === undefined || body[field] === '')) {
      errors.push(`${field} is required`);
    }
  }
  if (body.role !== undefined && !ROLES.includes(body.role)) {
    errors.push(`role must be one of: ${ROLES.join(', ')}`);
  }
  if (body.status !== undefined && !STATUSES.includes(body.status)) {
    errors.push(`status must be one of: ${STATUSES.join(', ')}`);
  }
  if (body.reviewer_role !== undefined && !REVIEWER_ROLES.includes(body.reviewer_role)) {
    errors.push(`reviewer_role must be one of: ${REVIEWER_ROLES.join(', ')}`);
  }
  if (body.submitted_date !== undefined && typeof body.submitted_date !== 'string') {
    errors.push('submitted_date must be a string');
  }
  if (body.application_id !== undefined &&
      !/^APPLICATION-\d{4}$/.test(String(body.application_id))) {
    errors.push('application_id must match APPLICATION-0000 format');
  }
  return errors;
}

function createStore(seed = loadSeed()) {
  const records = new Map(seed.map((r) => [r.application_id, { ...r }]));
  let counter = seed.length;
  return {
    list: () => [...records.values()],
    get: (id) => records.get(id),
    has: (id) => records.has(id),
    create(body) {
      let id = body.application_id;
      if (!id) {
        do { counter += 1; id = `APPLICATION-${String(counter).padStart(4, '0')}`; }
        while (records.has(id));
      }
      const record = { application_id: id, role: body.role, status: body.status,
        submitted_date: body.submitted_date, reviewer_role: body.reviewer_role };
      records.set(id, record);
      return record;
    },
    update(id, patch) {
      const record = { ...records.get(id), ...patch, application_id: id };
      records.set(id, record);
      return record;
    },
    remove: (id) => records.delete(id),
  };
}

function send(res, code, payload) {
  res.writeHead(code, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(payload, null, 2));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > 1e6) req.destroy(); });
    req.on('end', () => {
      if (!data) return resolve({});
      try { resolve(JSON.parse(data)); } catch { reject(new Error('Invalid JSON body')); }
    });
    req.on('error', reject);
  });
}

function createServer(store = createStore()) {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const parts = url.pathname.split('/').filter(Boolean);
    try {
      if (req.method === 'GET' && url.pathname === '/health') {
        return send(res, 200, { status: 'ok', records: store.list().length });
      }
      if (parts[0] !== 'applications' || parts.length > 3) {
        return send(res, 404, { error: 'Route not found' });
      }

      // POST /applications — create
      if (req.method === 'POST' && parts.length === 1) {
        const body = await readBody(req);
        const errors = validateApplication(body);
        if (errors.length) return send(res, 422, { error: 'Validation failed', details: errors });
        if (body.application_id && store.has(body.application_id)) {
          return send(res, 409, { error: `application_id ${body.application_id} already exists` });
        }
        return send(res, 201, { data: store.create(body) });
      }

      // GET /applications — list with filter/search/pagination/sort
      if (req.method === 'GET' && parts.length === 1) {
        let items = store.list();
        for (const key of ['status', 'role', 'reviewer_role']) {
          const value = url.searchParams.get(key);
          if (value) items = items.filter((r) => r[key] === value);
        }
        const q = url.searchParams.get('search');
        if (q) {
          const needle = q.toLowerCase();
          items = items.filter((r) => Object.values(r).join(' ').toLowerCase().includes(needle));
        }
        const sort = url.searchParams.get('sort') || 'application_id';
        const dir = url.searchParams.get('order') === 'desc' ? -1 : 1;
        if (['application_id', 'submitted_date', 'status', 'role'].includes(sort)) {
          items.sort((a, b) => String(a[sort]).localeCompare(String(b[sort])) * dir);
        }
        const page = Math.max(1, parseInt(url.searchParams.get('page') || '1', 10) || 1);
        const limit = Math.min(100, Math.max(1, parseInt(url.searchParams.get('limit') || '10', 10) || 10));
        const total = items.length;
        const data = items.slice((page - 1) * limit, page * limit);
        return send(res, 200, { data, pagination: { page, limit, total,
          totalPages: Math.ceil(total / limit) || 1 } });
      }

      const id = parts[1];
      const existing = store.get(id);
      if (!existing) return send(res, 404, { error: `Application ${id} not found` });

      if (req.method === 'GET' && parts.length === 2) {
        return send(res, 200, { data: existing });
      }

      // PATCH /applications/:id/status — status workflow transition
      if (req.method === 'PATCH' && parts.length === 3 && parts[2] === 'status') {
        const body = await readBody(req);
        if (!STATUSES.includes(body.status)) {
          return send(res, 422, { error: 'Validation failed',
            details: [`status must be one of: ${STATUSES.join(', ')}`] });
        }
        if (body.status === existing.status) {
          return send(res, 200, { data: existing, note: 'Status unchanged' });
        }
        if (!TRANSITIONS[existing.status].includes(body.status)) {
          return send(res, 409, { error: `Invalid transition ${existing.status} -> ${body.status}`,
            allowed: TRANSITIONS[existing.status] });
        }
        return send(res, 200, { data: store.update(id, { status: body.status }) });
      }

      // PATCH /applications/:id — partial update (status changes go via /status)
      if (req.method === 'PATCH' && parts.length === 2) {
        const body = await readBody(req);
        if (body.status !== undefined && body.status !== existing.status) {
          return send(res, 422, { error: 'Use PATCH /applications/:id/status to change status' });
        }
        const errors = validateApplication(body, { partial: true });
        if (errors.length) return send(res, 422, { error: 'Validation failed', details: errors });
        const { application_id, status, ...patch } = body;
        return send(res, 200, { data: store.update(id, patch) });
      }

      if (req.method === 'DELETE' && parts.length === 2) {
        store.remove(id);
        return send(res, 200, { data: { application_id: id, deleted: true } });
      }

      return send(res, 405, { error: 'Method not allowed' });
    } catch (err) {
      return send(res, 400, { error: err.message });
    }
  });
}

if (require.main === module) {
  const port = process.env.PORT || 3000;
  createServer().listen(port, () => console.log(`Application API listening on http://localhost:${port}`));
}

module.exports = { createServer, createStore, validateApplication, STATUSES, TRANSITIONS };
