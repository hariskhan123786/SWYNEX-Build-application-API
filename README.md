# SWYNEX Task 2 — Build Application API

Full Stack Development Internship, Task 02: implement **create / list / status endpoints**
for a simulated recruitment portal, using the supplied synthetic practice data
(24 records, 5 fields). No real records, credentials, or personal information.

## Run

Requires Node.js 18+ only — zero dependencies, nothing to install.

```bash
npm start          # http://localhost:3000  (PORT env to change)
npm test           # node --test — 8 tests
```

## Endpoints

| Method | Route | Description |
|---|---|---|
| GET | `/health` | Service status + seeded record count |
| POST | `/applications` | Create application (201). `application_id` optional — auto-assigned `APPLICATION-0025`, … |
| GET | `/applications` | List with `?status=&role=&reviewer_role=&search=&sort=&order=&page=&limit=` |
| GET | `/applications/:id` | Fetch one application |
| PATCH | `/applications/:id/status` | Status transition, workflow enforced |
| PATCH | `/applications/:id` | Partial update (status changes must use `/status`) |
| DELETE | `/applications/:id` | Delete application |

### Record shape (from data-dictionary.csv, unchanged)

```json
{
  "application_id": "APPLICATION-0001",
  "role": "owner | agent | requester",
  "status": "open | pending | closed",
  "submitted_date": "Submitted Date 1",
  "reviewer_role": "recruiter | viewer"
}
```

### Status workflow

Consistent with the Task 1 candidate workflow
(Draft → Submitted → Screening → Shortlisted → Interview → Offer → Hired,
plus Rejected/Withdrawn), mapped onto the practice-data statuses:

- `open` ≈ Draft/Submitted → may move to `pending` or `closed`
- `pending` ≈ Screening…Offer → may move to `closed`
- `closed` ≈ Hired/Rejected/Withdrawn → terminal, no outgoing transitions

Invalid transitions return **409** with the allowed next statuses.

### Error handling

- `400` invalid JSON body · `404` unknown route/id · `405` wrong method
- `409` duplicate `application_id` or invalid status transition
- `422` validation failure with a `details` list (missing fields, values outside the
  documented enums, malformed `application_id`)

## Original-to-output workflow

1. Inputs kept as supplied in `data/`: `practice-data.csv` (24 records),
   `mock-input.json` (same records as JSON — used as the API seed),
   `data-dictionary.csv` (field definitions).
2. `src/server.js` loads the seed into an in-memory store and serves the endpoints above.
3. `test/api.test.js` exercises every endpoint against a real HTTP server on an
   ephemeral port. Live curl evidence is in `docs/smoke-test-output.txt`.
4. Validation cases (normal / missing input / constraint violation, plus extras)
   are recorded in `docs/validation.csv`.

## Assumptions & decisions

- Field names and enum values are taken exactly from the supplied files; missing
  values are rejected, never silently replaced.
- `submitted_date` values in the practice data are labels ("Submitted Date 1"), so
  the field is validated as a non-empty string and preserved as-is rather than
  parsed as a date.
- Zero-dependency Node `http` was chosen so a reviewer can run it anywhere with
  `npm start` — no install step, no version drift.
- In-memory store: restarting resets to the 24 seeded records. This is a simulated
  practice case, so persistence/auth are out of scope (see Limitations).

## Validation evidence

`npm test` → **8/8 tests pass**, including the three required cases:
T01 normal input (seeded list + pagination), T02 missing/empty input (422),
T03 constraint violation (invalid enums → 422). Full table: `docs/validation.csv`.
Manual curl run: `docs/smoke-test-output.txt`.

## Limitations / next steps

- No database persistence, authentication, or role-based authorization yet —
  `reviewer_role` is stored/filterable but not enforced. Task 3 (recruiter
  dashboard) is the natural place to add auth + a real database (e.g. PostgreSQL).
- No rate limiting or request logging beyond console startup message.
