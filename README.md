# Rencala API

REST API for **Rencala**, a schedule planner and to-do list application. Built with Express.js, MySQL, and [SchemaKit](https://github.com/Chilliope/schemakit).

## Features

- Authentication: registration, login, current-user profile, logout, and session revocation.
- Password hashing with bcrypt and revocable, expiring Bearer tokens stored as SHA-256 hashes.
- Per-user data isolation for tasks and schedules.
- Task management: create, list, view, update, complete, reopen, and delete tasks.
- Schedule management: create, list, view, update, and delete calendar events.
- Pagination and query filters.
- MySQL schema migrations managed by SchemaKit.
- Input validation and centralized API error responses.
- Health endpoint for service and database checks.

## Stack

- Node.js 20+
- Express 5
- MySQL
- SchemaKit (Git dependency)
- dotenv
- Helmet
- CORS for browser-based frontend applications

## Getting started

### 1. Clone and install

```bash
git clone https://github.com/Chilliope/rencala-api.git
cd rencala-api
npm install
```

### 2. Create the database

Create an empty MySQL database:

```sql
CREATE DATABASE rencala;
```

### 3. Configure environment

Copy the example file:

```bash
cp .env.example .env
```

Edit `.env` with your local MySQL credentials:

```env
NODE_ENV=development
PORT=3000

DB_HOST=127.0.0.1
DB_PORT=3306
DB_USER=root
DB_PASSWORD=
DB_NAME=rencala
DB_CONNECTION_LIMIT=10

# Vite development frontend origins (comma-separated)
CORS_ORIGIN=http://localhost:5173,http://127.0.0.1:5173
```

Do not commit `.env`.

### 4. Run migrations

```bash
npm run db:status
npm run db:migrate
```

Create a demo account and sample planner data:

```bash
npm run db:seed
```

The seeder uses `SEED_USER_NAME`, `SEED_USER_EMAIL`, and `SEED_USER_PASSWORD` from `.env`. It can be run repeatedly without duplicating the demo schedule or sample tasks. The example credentials are for local testing only; change them before use and never use them in a public deployment.

SchemaKit reads `schemakit.config.js` from the project root. Migration files are located in `database/migrations`.

Create another migration:

```bash
npm run db:make -- add_task_field
```

Rollback the latest migration batch:

```bash
npm run db:rollback
```

> **Warning:** Rollback executes the `down()` methods from the most recently applied batch. Back up important data before running it.

### 5. Start the API

Development mode:

```bash
npm run dev
```

Normal start:

```bash
npm start
```

The API listens on `http://localhost:3000` by default.

## API overview

Base URL: `/api/v1`

| Method | Endpoint | Description |
| --- | --- | --- |
| GET | `/health` | Check API and database health |
| GET | `/api/v1` | API information and resource links |
| POST | `/api/v1/auth/register` | Register an account |
| POST | `/api/v1/auth/login` | Log in and issue a Bearer token |
| GET | `/api/v1/auth/me` | Get the authenticated user |
| POST | `/api/v1/auth/logout` | Revoke the current token |
| POST | `/api/v1/auth/logout-all` | Revoke all tokens for the user |
| GET | `/api/v1/tasks` | List tasks |
| POST | `/api/v1/tasks` | Create a task |
| GET | `/api/v1/tasks/:id` | Get one task |
| PATCH | `/api/v1/tasks/:id` | Update a task |
| POST | `/api/v1/tasks/:id/complete` | Mark a task completed |
| POST | `/api/v1/tasks/:id/reopen` | Reopen a completed task |
| DELETE | `/api/v1/tasks/:id` | Delete a task |
| GET | `/api/v1/schedules` | List schedules |
| POST | `/api/v1/schedules` | Create a schedule |
| GET | `/api/v1/schedules/:id` | Get one schedule |
| PATCH | `/api/v1/schedules/:id` | Update a schedule |
| DELETE | `/api/v1/schedules/:id` | Delete a schedule |


## Frontend integration (React + Axios)

The API allows these Vite development origins by default:

- `http://localhost:5173`
- `http://127.0.0.1:5173`

The allowed browser origins are configurable through `CORS_ORIGIN`, as a comma-separated list with no trailing slash. For example, when the frontend runs at `http://localhost:5174`, add that exact origin to `.env`:

```env
CORS_ORIGIN=http://localhost:5173,http://127.0.0.1:5173,http://localhost:5174
```

Restart the API after changing the environment variable. CORS permits `GET`, `POST`, `PATCH`, `DELETE`, and preflight `OPTIONS` requests, including the `Authorization` header used by Bearer tokens. This API uses Bearer tokens in the Authorization header; it does not use cookie-based authentication.

Install Axios in the React application:

```bash
npm install axios
```

Create `src/lib/api.js` in the frontend:

```js
import axios from 'axios';

const api = axios.create({
    baseURL: import.meta.env.VITE_API_URL ?? 'http://localhost:3000/api/v1',
    headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
    },
});

api.interceptors.request.use(config => {
    const token = sessionStorage.getItem('rencala_access_token');

    if (token) {
        config.headers.Authorization = `Bearer ${token}`;
    }

    return config;
});

export default api;
```

Add the optional frontend `.env` variable:

```env
VITE_API_URL=http://localhost:3000/api/v1
```

Login from a React component or auth service:

```js
import api from './lib/api';

export async function login(email, password) {
    const response = await api.post('/auth/login', { email, password });
    const { access_token, user } = response.data.data;

    sessionStorage.setItem('rencala_access_token', access_token);

    return user;
}

export async function getCurrentUser() {
    const response = await api.get('/auth/me');
    return response.data.data.user;
}

export async function logout() {
    try {
        await api.post('/auth/logout');
    } finally {
        sessionStorage.removeItem('rencala_access_token');
    }
}
```

`sessionStorage` is shown for a simple development integration and is cleared when the browser tab session ends. Browser storage is accessible to JavaScript, so it is exposed if the frontend has an XSS vulnerability. For a public production application, consider moving to a carefully configured HttpOnly, Secure, SameSite cookie session design, alongside CSRF protections, rather than treating browser storage as a high-security token vault.

Example task request after login:

```js
const response = await api.get('/tasks', {
    params: {
        status: 'todo',
        page: 1,
        per_page: 20,
    },
});

console.log(response.data.data);
```

## Authentication

Registration and login are rate-limited. Passwords are hashed with bcrypt; raw passwords are never stored. The API issues random, expiring Bearer tokens. Only SHA-256 hashes of tokens are stored in `auth_tokens`, so a database read does not reveal active raw tokens. The default token lifetime is 30 days and can be configured with `TOKEN_TTL_DAYS` (1–90 days).

### Register

`POST /api/v1/auth/register`

```json
{
  "name": "Rencala User",
  "email": "user@example.com",
  "password": "UseAUniquePassword123!"
}
```

Passwords must be between 12 and 72 UTF-8 bytes. Successful registration returns the user and an access token. Save the token securely; it is shown only when the token is issued.

### Login

`POST /api/v1/auth/login`

```json
{
  "email": "user@example.com",
  "password": "UseAUniquePassword123!"
}
```

### Authenticated requests

Send the access token in the HTTP Authorization header:

```http
Authorization: Bearer YOUR_ACCESS_TOKEN
```

Example:

```http
GET /api/v1/auth/me
Authorization: Bearer YOUR_ACCESS_TOKEN
```

### Logout and session revocation

- `POST /api/v1/auth/logout` revokes the current token.
- `POST /api/v1/auth/logout-all` revokes every token belonging to the authenticated user.

Both endpoints require a valid Bearer token. Expired or revoked tokens receive HTTP 401.

### Demo account

Configure the seed account in `.env`:

```env
SEED_USER_NAME=Rencala Demo
SEED_USER_EMAIL=demo@rencala.local
SEED_USER_PASSWORD=ChangeThisPassword123!
BCRYPT_ROUNDS=12
TOKEN_TTL_DAYS=30
```

Then run:

```bash
npm run db:migrate
npm run db:seed
```

Use the configured email and password with `POST /api/v1/auth/login`. The demo password above is intentionally an example only. Replace it in your local `.env`, and do not use it in a public environment.

### User data isolation

All task and schedule endpoints require authentication. Records created through the API are associated with the authenticated user's `user_id`. List, read, update, and delete operations are scoped to that user. A user cannot read or modify another user's task or schedule by guessing its ID.

The ownership migration adds nullable `user_id` columns to existing task and schedule tables to avoid destructive changes to existing rows. Existing records with a null `user_id` are not visible through authenticated endpoints; assign them to the intended owner deliberately if migrating an existing dataset.

## Tasks

### Create a task

`POST /api/v1/tasks`

Request body:

```json
{
  "title": "Finish database assignment",
  "description": "Complete the SQL exercises",
  "status": "todo",
  "priority": "high",
  "due_at": "2026-12-05T15:00:00.000Z",
  "schedule_id": null
}
```

Fields:

- `title` (required): string, maximum 150 characters.
- `description` (optional): string or null.
- `status` (optional): `todo`, `in_progress`, `completed`, or `cancelled`. Defaults to `todo`.
- `priority` (optional): `low`, `medium`, `high`, or `urgent`. Defaults to `medium`.
- `due_at` (optional): ISO 8601 datetime or null.
- `schedule_id` (optional): existing schedule ID or null.

When a task is created with status `completed`, the API sets `completed_at` automatically.

### List tasks

`GET /api/v1/tasks`

Query parameters:

| Parameter | Description |
| --- | --- |
| `page` | Page number; defaults to 1 |
| `per_page` | Items per page; defaults to 20, maximum 100 |
| `status` | Filter by task status |
| `priority` | Filter by priority |
| `schedule_id` | Filter by schedule ID; use `unassigned` for tasks without a schedule |
| `q` | Search in task title |
| `due_after` | Include tasks due at or after this ISO datetime |
| `due_before` | Include tasks due at or before this ISO datetime |

Example:

```http
GET /api/v1/tasks?status=todo&priority=high&page=1&per_page=20
```

### Update, complete, reopen, and delete

- `PATCH /api/v1/tasks/:id`: send one or more writable task fields.
- `POST /api/v1/tasks/:id/complete`: sets status to `completed` and records `completed_at`.
- `POST /api/v1/tasks/:id/reopen`: sets status to `todo` and clears `completed_at`.
- `DELETE /api/v1/tasks/:id`: deletes the task and returns HTTP 204.

## Schedules

### Create a schedule

`POST /api/v1/schedules`

Request body:

```json
{
  "title": "Project meeting",
  "description": "Discuss the next release",
  "starts_at": "2026-12-02T02:00:00.000Z",
  "ends_at": "2026-12-02T03:00:00.000Z",
  "all_day": false,
  "location": "Meeting room"
}
```

Fields:

- `title` (required): string, maximum 150 characters.
- `description` (optional): string or null.
- `starts_at` (required): ISO 8601 datetime.
- `ends_at` (required): ISO 8601 datetime; must be later than `starts_at`.
- `all_day` (optional): boolean; defaults to false.
- `location` (optional): string or null, maximum 180 characters.

Datetime values are normalized to UTC before being stored in MySQL `DATETIME` columns.

### List schedules

`GET /api/v1/schedules`

Query parameters:

| Parameter | Description |
| --- | --- |
| `page` | Page number; defaults to 1 |
| `per_page` | Items per page; defaults to 20, maximum 100 |
| `from` | Only schedules starting at or after this ISO datetime |
| `to` | Only schedules starting at or before this ISO datetime |
| `all_day` | Filter with `true` or `false` |
| `q` | Search in schedule title |

Deleting a schedule does not delete its tasks. The foreign key uses `ON DELETE SET NULL`, so linked tasks become unassigned.

## Response format

Successful resource responses use a `data` property:

```json
{
  "data": {
    "id": 1,
    "title": "Finish database assignment"
  }
}
```

Collection responses include pagination metadata:

```json
{
  "data": [],
  "pagination": {
    "total": 0,
    "per_page": 20,
    "current_page": 1,
    "last_page": 1,
    "from": null,
    "to": null
  }
}
```

Errors use a consistent format:

```json
{
  "error": {
    "message": "Task not found."
  }
}
```

Common status codes: `400` invalid input, `404` missing route or resource, `409` database conflict, and `500` unexpected server error. Successful creation returns `201`; successful deletion returns `204`.

## Database design

### `users`

- `id`
- `name`
- `email` (unique)
- `password_hash` (bcrypt hash)
- `created_at`, `updated_at`

### `auth_tokens`

- `id`
- `user_id` (foreign key to `users.id`)
- `token_hash` (unique SHA-256 hash; raw token is not stored)
- `expires_at`
- `last_used_at`
- `created_at`, `updated_at`

### `schedules`

- `id`
- `user_id` (nullable foreign key to `users.id`)
- `title`
- `description`
- `starts_at`
- `ends_at`
- `all_day`
- `location`
- `created_at`, `updated_at`

### `tasks`

- `id`
- `user_id` (nullable foreign key to `users.id`)
- `title`
- `description`
- `status`
- `priority`
- `due_at`
- `completed_at`
- `schedule_id` (nullable foreign key to `schedules.id`)
- `created_at`, `updated_at`

## Project structure

```text
rencala-api/
├── database/
│   └── migrations/
│       ├── 001_create_schedules.js
│       ├── 002_create_tasks.js
│       ├── 003_create_users_and_auth_tokens.js
│       └── 004_add_user_ownership.js
│   └── seeders/
│       └── seed.js
├── src/
│   ├── middleware/
│   │   ├── auth.js
│   │   └── error-handler.js
│   ├── routes/
│   │   ├── auth.js
│   │   ├── index.js
│   │   ├── schedules.js
│   │   └── tasks.js
│   ├── services/
│   │   └── auth.js
│   ├── utils/
│   │   └── http.js
│   ├── app.js
│   └── server.js
├── .env.example
├── .gitignore
├── package.json
└── schemakit.config.js
```

## Notes

- This API includes token authentication and per-user task/schedule filtering, but it has not yet been security-audited or tested under production traffic.
- Registration is intentionally open for this testing version. Add an invitation or verification policy before opening registration to the public.
- Request bodies are validated by the API; client-side validation should not be treated as a security boundary.
- SchemaKit provides SQL schema definitions and query execution. Express handles HTTP routing and request/response processing.
- Keep secrets in `.env`; only `.env.example` belongs in Git.

## Author

**Erlang Andriyanputra**

- GitHub: [@Chilliope](https://github.com/Chilliope)
- Instagram: [@almostnovember.wav](https://www.instagram.com/almostnovember.wav/)
- Email: [chilliope48@gmail.com](mailto:chilliope48@gmail.com)
