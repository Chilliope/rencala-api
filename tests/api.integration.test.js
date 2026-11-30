import 'dotenv/config';
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { randomUUID } from 'node:crypto';

import { Database, Migrator } from 'schemakit';
import config from '../schemakit.config.js';
import app from '../src/app.js';

const testSuffix = randomUUID();
const userA = {
    name: 'Rencala Test One',
    email: `rencala-one-${testSuffix}@example.test`,
    password: 'RencalaTestPassword123!',
};
const userB = {
    name: 'Rencala Test Two',
    email: `rencala-two-${testSuffix}@example.test`,
    password: 'RencalaTestPassword456!',
};

let server;
let baseUrl;

async function request(path, { method = 'GET', token, body } = {}) {
    const headers = {};

    if (body !== undefined) {
        headers['content-type'] = 'application/json';
    }

    if (token) {
        headers.authorization = `Bearer ${token}`;
    }

    const response = await fetch(`${baseUrl}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
    });

    const payload = response.status === 204 ? null : await response.json();

    return { response, payload };
}

before(async () => {
    const databaseName = config.database.database ?? '';

    if (!/_test$/i.test(databaseName)) {
        throw new Error(
            'Integration tests require a dedicated database whose name ends with "_test". ' +
            'Set DB_NAME=rencala_test before running npm test.'
        );
    }

    await Database.connect(config.database);

    const migrator = new Migrator({
        directory: config.migrations.directory,
    });

    await migrator.migrate();

    await new Promise((resolve, reject) => {
        server = app.listen(0, '127.0.0.1', error => {
            if (error) return reject(error);

            const address = server.address();
            baseUrl = `http://127.0.0.1:${address.port}`;
            resolve();
        });
    });
});

after(async () => {
    if (server) {
        await new Promise(resolve => server.close(resolve));
    }

    if (Database.isConnected()) {
        try {
            await Database.execute(
                'DELETE FROM users WHERE email IN (?, ?)',
                [userA.email, userB.email]
            );
        } finally {
            await Database.close();
        }
    }
});

test('authentication, schedule/task CRUD, and user isolation', async () => {
    // Browser preflight requests from the default Vite origin are allowed.
    const preflight = await fetch(`${baseUrl}/api/v1/auth/login`, {
        method: 'OPTIONS',
        headers: {
            Origin: 'http://localhost:5173',
            'Access-Control-Request-Method': 'POST',
            'Access-Control-Request-Headers': 'authorization,content-type',
        },
    });

    assert.equal(preflight.status, 204);
    assert.equal(
        preflight.headers.get('access-control-allow-origin'),
        'http://localhost:5173'
    );

    // An unrelated browser origin is not granted CORS access.
    const blockedOrigin = await fetch(`${baseUrl}/api/v1/auth/login`, {
        method: 'OPTIONS',
        headers: {
            Origin: 'https://untrusted.example',
            'Access-Control-Request-Method': 'POST',
        },
    });

    assert.equal(blockedOrigin.headers.get('access-control-allow-origin'), null);

    // Protected resources reject requests without a token.
    const unauthenticated = await request('/api/v1/tasks');
    assert.equal(unauthenticated.response.status, 401);

    // Register the first account.
    const registeredA = await request('/api/v1/auth/register', {
        method: 'POST',
        body: userA,
    });

    assert.equal(registeredA.response.status, 201);

    const tokenA = registeredA.payload.data.access_token;
    assert.ok(tokenA);
    assert.equal(registeredA.payload.data.user.email, userA.email);
    assert.equal(Object.hasOwn(registeredA.payload.data.user, 'password_hash'), false);

    // The token resolves to the correct user.
    const meA = await request('/api/v1/auth/me', { token: tokenA });
    assert.equal(meA.response.status, 200);
    assert.equal(meA.payload.data.user.id, registeredA.payload.data.user.id);

    // Create a schedule for account A.
    const start = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const end = new Date(start.getTime() + 60 * 60 * 1000);

    const createdSchedule = await request('/api/v1/schedules', {
        method: 'POST',
        token: tokenA,
        body: {
            title: 'Integration test schedule',
            description: 'Schedule owned by account A.',
            starts_at: start.toISOString(),
            ends_at: end.toISOString(),
            all_day: false,
            location: 'Test environment',
        },
    });

    assert.equal(createdSchedule.response.status, 201);
    const scheduleId = createdSchedule.payload.data.id;
    assert.ok(scheduleId);

    // Create a task attached to account A's schedule.
    const createdTask = await request('/api/v1/tasks', {
        method: 'POST',
        token: tokenA,
        body: {
            title: 'Integration test task',
            description: 'Task owned by account A.',
            priority: 'high',
            schedule_id: scheduleId,
        },
    });

    assert.equal(createdTask.response.status, 201);
    const taskId = createdTask.payload.data.id;
    assert.equal(createdTask.payload.data.user_id, registeredA.payload.data.user.id);

    // Complete and reopen the task.
    const completed = await request(`/api/v1/tasks/${taskId}/complete`, {
        method: 'POST',
        token: tokenA,
    });
    assert.equal(completed.response.status, 200);
    assert.equal(completed.payload.data.status, 'completed');

    const reopened = await request(`/api/v1/tasks/${taskId}/reopen`, {
        method: 'POST',
        token: tokenA,
    });
    assert.equal(reopened.response.status, 200);
    assert.equal(reopened.payload.data.status, 'todo');

    // Register account B and confirm it cannot access account A's data.
    const registeredB = await request('/api/v1/auth/register', {
        method: 'POST',
        body: userB,
    });

    assert.equal(registeredB.response.status, 201);
    const tokenB = registeredB.payload.data.access_token;

    const foreignTask = await request(`/api/v1/tasks/${taskId}`, {
        token: tokenB,
    });
    assert.equal(foreignTask.response.status, 404);

    const schedulesB = await request('/api/v1/schedules', { token: tokenB });
    assert.equal(schedulesB.response.status, 200);
    assert.equal(schedulesB.payload.pagination.total, 0);

    // Account B cannot attach a task to account A's schedule.
    const crossOwnerSchedule = await request('/api/v1/tasks', {
        method: 'POST',
        token: tokenB,
        body: {
            title: 'Invalid cross-owner task',
            schedule_id: scheduleId,
        },
    });
    assert.equal(crossOwnerSchedule.response.status, 400);

    // Login creates a new token and logout revokes the current one.
    const login = await request('/api/v1/auth/login', {
        method: 'POST',
        body: { email: userA.email, password: userA.password },
    });
    assert.equal(login.response.status, 200);

    const logout = await request('/api/v1/auth/logout', {
        method: 'POST',
        token: login.payload.data.access_token,
    });
    assert.equal(logout.response.status, 200);

    const revoked = await request('/api/v1/auth/me', {
        token: login.payload.data.access_token,
    });
    assert.equal(revoked.response.status, 401);
});
