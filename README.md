# Rencala API

The backend for **Rencala**, a personal planner for tasks, schedules, friends, and one-to-one chat.

Built with Express.js, MySQL, and [SchemaKit](https://github.com/Chilliope/schemakit).

## Features

- Google-only authentication with OAuth state validation and a single-use login ticket.
- Optional GitHub profile connection: username and avatar.
- Separate notification email with one-time email verification.
- Opt-in email notifications for friend requests and incoming messages.
- User search and mutual friend requests (send, accept, reject, remove).
- One-to-one conversations that are available only to accepted friends.
- Task CRUD, status changes, priorities, filters, and pagination.
- Schedule CRUD, date filtering, and task-to-schedule linking.
- MySQL migrations through SchemaKit.
- API input validation, centralized errors, CORS, Helmet, and auth rate limiting.

## Stack and requirements

- Node.js 20+
- Express 5
- MySQL 8+
- SchemaKit
- Nodemailer (SMTP notifications)
- npm

## Getting started

### 1. Clone and install

```bash
git clone https://github.com/Chilliope/rencala-api.git
cd rencala-api
npm install
```

### 2. Create a MySQL database

```sql
CREATE DATABASE rencala;
```

### 3. Configure environment

Copy the example environment file:

```bash
cp .env.example .env
```

Set your database values and the public application URLs:

```env
NODE_ENV=development
PORT=3000

FRONTEND_URL=http://localhost:5173
PUBLIC_API_URL=http://localhost:3000
COOKIE_SECURE=false
CORS_ORIGIN=http://localhost:5173,http://127.0.0.1:5173

DB_HOST=127.0.0.1
DB_PORT=3306
DB_USER=root
DB_PASSWORD=
DB_NAME=rencala
DB_CONNECTION_LIMIT=10

TOKEN_TTL_DAYS=30
```

Never commit `.env` or OAuth/SMTP secrets.

### 4. Create a Google OAuth Client

In Google Cloud Console, create an OAuth 2.0 Client ID with application type **Web application**. Add this authorized redirect URI:

| Setting | Local value |
| --- | --- |
| Authorized redirect URI | `http://localhost:3000/api/v1/auth/google/callback` |

Copy the Google Client ID and Client Secret into the API `.env`:

```env
GOOGLE_CLIENT_ID=your_google_client_id
GOOGLE_CLIENT_SECRET=your_google_client_secret
GOOGLE_CALLBACK_URL=http://localhost:3000/api/v1/auth/google/callback

# Optional GitHub profile connection (not used for login)
GITHUB_CLIENT_ID=your_github_client_id
GITHUB_CLIENT_SECRET=your_github_client_secret
GITHUB_CALLBACK_URL=http://localhost:3000/api/v1/auth/github/connect/callback
```

Rencala requests `openid email profile`. Sign-in requires a verified Google email address.

For a deployed environment, use HTTPS URLs and set `COOKIE_SECURE=true`. The Google redirect URI must exactly match `GOOGLE_CALLBACK_URL`.

### 5. Configure notification email (optional)

Email notifications are disabled until a user adds a notification email, verifies it, and turns notifications on in their profile.

Configure SMTP in `.env`:

```env
SMTP_HOST=smtp.example.com
SMTP_PORT=587
SMTP_USER=your_smtp_username
SMTP_PASSWORD=your_smtp_password
SMTP_FROM=Rencala <notifications@example.com>
```

Without SMTP, development mode returns a one-time verification URL in the profile API response so the flow can be tested locally. Production mode requires successful SMTP delivery before a notification email is accepted.

### 6. Run migrations

```bash
npm run db:status
npm run db:migrate
```

### 7. Start the API

```bash
npm run dev
```

The API listens at `http://localhost:3000` by default.

## Authentication

Password registration and password login are disabled. The only sign-in option is Google OAuth. GitHub can be linked later from Profile.

| Method | Endpoint | Purpose |
| --- | --- | --- |
| GET | `/api/v1/auth/google` | Start Google OAuth |
| GET | `/api/v1/auth/google/callback` | Google callback handled by the API |
| POST | `/api/v1/auth/exchange` | Exchange one-time login ticket for API token |
| POST | `/api/v1/auth/github/connect` | Start authenticated GitHub profile connection |
| GET | `/api/v1/auth/github/connect/callback` | GitHub connection callback |
| DELETE | `/api/v1/auth/github/connect` | Disconnect the linked GitHub account |
| GET | `/api/v1/auth/me` | Current user |
| POST | `/api/v1/auth/logout` | Revoke current session |
| POST | `/api/v1/auth/logout-all` | Revoke all user sessions |
| GET | `/api/v1/auth/verify-notification-email` | Verify a notification email using its one-time link |

Google sign-in uses a random `state` value, an HttpOnly SameSite cookie, a database-backed state record, and a short-lived single-use login ticket. The Google token is used server-side to fetch the verified OpenID Connect profile and is not returned to the frontend. The API stores its own random bearer token as a SHA-256 hash in `auth_tokens`. GitHub linking is a separate authenticated flow and requests only `read:user`.

The API bearer token expires after `TOKEN_TTL_DAYS` (default 30 days). Only the token hash is stored in the database.

### Frontend handoff

The frontend starts OAuth by navigating the browser to:

```text
http://localhost:3000/api/v1/auth/google
```

Google sends the browser back to the API. After successful verification, the API redirects to the frontend callback with a short-lived `ticket`. The frontend exchanges that ticket using:

```http
POST /api/v1/auth/exchange
Content-Type: application/json

{
  "ticket": "ONE_TIME_TICKET"
}
```

The exchange response contains the Rencala user profile and the API access token.

## Profile and notifications

| Method | Endpoint | Purpose |
| --- | --- | --- |
| GET | `/api/v1/profile` | View profile and notification settings |
| PATCH | `/api/v1/profile` | Update display name, notification email, or notification preference |

The verified Google email is the account identity. The optional `notification_email` is a separate address.

A notification email must be verified through a single-use link before `email_notifications_enabled` can be set to `true`. Changing the notification email resets verification and disables notifications until the new address is verified.

Email notifications are currently sent for:
- A new friend request.
- A new chat message.

The API does not send messages to the Google account email unless the user separately adds that address as their notification email and verifies it.

## Friends

Every endpoint below requires an API bearer token.

| Method | Endpoint | Purpose |
| --- | --- | --- |
| GET | `/api/v1/friends/search?q=...` | Search users by display name or GitHub username |
| GET | `/api/v1/friends` | List accepted friends |
| GET | `/api/v1/friends/requests?direction=incoming` | List incoming requests |
| GET | `/api/v1/friends/requests?direction=outgoing` | List outgoing requests |
| POST | `/api/v1/friends/requests` | Send a friend request |
| POST | `/api/v1/friends/requests/:id/accept` | Accept an incoming request |
| POST | `/api/v1/friends/requests/:id/reject` | Reject an incoming request |
| DELETE | `/api/v1/friends/:friendId` | Remove an accepted friend |

Send a request:

```http
POST /api/v1/friends/requests
Authorization: Bearer YOUR_ACCESS_TOKEN
Content-Type: application/json

{
  "recipient_id": 12
}
```

A conversation is created after the request is accepted. Removing a friend deletes that pair's conversation and message history.

## Chat

Chat access is restricted server-side to accepted friends. A client cannot read or send messages by guessing another user's ID.

| Method | Endpoint | Purpose |
| --- | --- | --- |
| GET | `/api/v1/chat` | List conversations and unread counts |
| GET | `/api/v1/chat/:friendId/messages` | Get messages; supports `after` and `limit` query parameters |
| POST | `/api/v1/chat/:friendId/messages` | Send a message |

Send a message:

```http
POST /api/v1/chat/12/messages
Authorization: Bearer YOUR_ACCESS_TOKEN
Content-Type: application/json

{
  "body": "Hey! How is your week going?"
}
```

Messages are limited to 4,000 characters. The current frontend uses short polling to check for new messages; this API version does not use WebSockets.

## Tasks and schedules

Task and schedule endpoints require authentication and are scoped to the current user.

### Tasks

| Method | Endpoint | Purpose |
| --- | --- | --- |
| GET | `/api/v1/tasks` | List tasks, filters, pagination |
| POST | `/api/v1/tasks` | Create task |
| GET | `/api/v1/tasks/:id` | View task |
| PATCH | `/api/v1/tasks/:id` | Update task |
| POST | `/api/v1/tasks/:id/complete` | Complete task |
| POST | `/api/v1/tasks/:id/reopen` | Reopen task |
| DELETE | `/api/v1/tasks/:id` | Delete task |

Task statuses: `todo`, `in_progress`, `completed`, `cancelled`.

Priorities: `low`, `medium`, `high`, `urgent`.

### Schedules

| Method | Endpoint | Purpose |
| --- | --- | --- |
| GET | `/api/v1/schedules` | List schedules, date filters, pagination |
| POST | `/api/v1/schedules` | Create schedule |
| GET | `/api/v1/schedules/:id` | View schedule |
| PATCH | `/api/v1/schedules/:id` | Update schedule |
| DELETE | `/api/v1/schedules/:id` | Delete schedule |

Deleting a schedule sets linked tasks' `schedule_id` to `NULL`; it does not delete those tasks.

## Development seeder

The demo seeder targets an existing Google-linked account. First sign in to Rencala with Google, then set:

```env
SEED_GOOGLE_EMAIL=your_google_email
```

Run:

```bash
npm run db:seed
```

The seeder creates sample schedules and tasks for that account without creating a password-based demo user.

## Database migrations

| Migration | Purpose |
| --- | --- |
| `001_create_schedules.js` | Schedule table |
| `002_create_tasks.js` | Task table and schedule relation |
| `003_create_users_and_auth_tokens.js` | User and bearer token tables |
| `004_add_user_ownership.js` | Task and schedule ownership |
| `005_add_github_profile_fields.js` | GitHub identity and notification settings |
| `006_create_github_oauth_tables.js` | OAuth state and one-time login tickets |
| `007_create_friends_and_chat_tables.js` | Friend requests, conversations, and messages |
| `008_github_only_and_notification_verification.js` | Nullable legacy credentials and notification email verification |
| `009_add_google_identity_and_github_links.js` | Google sign-in identity, optional GitHub link state, and legacy GitHub avatar preservation |

Existing accounts can be matched to a Google identity by their verified Google email address. Existing GitHub identity fields are preserved as already-linked profile connections. Back up the database before applying migrations to an existing installation.

## Testing

Run the MySQL-backed integration suite against a dedicated test database whose name ends in `_test`:

```env
DB_NAME=rencala_test
```

Then:

```bash
npm test
```

The GitHub Actions workflow runs migrations and the integration tests against MySQL 8.4.

## Security notes

- Keep Google/GitHub client secrets and SMTP credentials in the API `.env`; never expose them through Vite's `VITE_*` variables.
- OAuth state and login tickets are random, expiring, and single-use.
- Notification email verification links are also single-use and expire after 30 minutes.
- The API checks accepted friendship for every message read and send.
- The frontend stores the API bearer token in `sessionStorage` for this development version. JavaScript-accessible storage is exposed to XSS; review the token storage approach before production.
- This project has integration coverage, but it has not had an independent security audit or production load test.

## Author

**Erlang Andriyanputra**

- GitHub: [@Chilliope](https://github.com/Chilliope)
- Instagram: [@almostnovember.wav](https://www.instagram.com/almostnovember.wav/)
- Email: [chilliope48@gmail.com](mailto:chilliope48@gmail.com)
