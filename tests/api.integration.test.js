import 'dotenv/config';
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { randomUUID } from 'node:crypto';

import { Database, DB, Migrator } from 'schemakit';
import { issueToken } from '../src/services/auth.js';
import config from '../schemakit.config.js';
import app from '../src/app.js';

const suffix = randomUUID();
const userA = {
    name: 'Rencala Test One',
    email: `rencala-one-${suffix}@example.test`,
    google_id: `google-one-${suffix}`,
    google_picture_url: 'https://lh3.googleusercontent.com/a/test-one',
    avatar_url: 'https://lh3.googleusercontent.com/a/test-one',
    github_id: null,
    github_username: null,
    github_avatar_url: null,
};
const userB = {
    name: 'Rencala Friend User',
    email: `rencala-two-${suffix}@example.test`,
    google_id: `google-two-${suffix}`,
    google_picture_url: 'https://lh3.googleusercontent.com/a/test-two',
    avatar_url: 'https://lh3.googleusercontent.com/a/test-two',
    github_id: null,
    github_username: null,
    github_avatar_url: null,
};

let server;
let baseUrl;
let accountA;
let accountB;
let tokenA;
let tokenB;

async function request(path, { method = 'GET', token, body, cookie } = {}) {
    const headers = {};
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (token) headers.authorization = `Bearer ${token}`;
    if (cookie) headers.cookie = cookie;

    const response = await fetch(`${baseUrl}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: 'manual',
    });

    const payload = response.status === 204 || response.status === 302
        ? null
        : await response.json();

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
    const migrator = new Migrator({ directory: config.migrations.directory });
    await migrator.migrate();

    const createdA = await DB.table('users').insert({
        ...userA,
        password_hash: null,
    });
    const createdB = await DB.table('users').insert({
        ...userB,
        password_hash: null,
    });

    accountA = { id: createdA.insertId, ...userA };
    accountB = { id: createdB.insertId, ...userB };
    tokenA = (await issueToken(accountA.id)).token;
    tokenB = (await issueToken(accountB.id)).token;

    await new Promise((resolve, reject) => {
        server = app.listen(0, '127.0.0.1', error => {
            if (error) return reject(error);
            baseUrl = `http://127.0.0.1:${server.address().port}`;
            resolve();
        });
    });
});

after(async () => {
    if (server) await new Promise(resolve => server.close(resolve));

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

test('Google-only authentication and optional GitHub connection', async () => {
    const preflight = await fetch(`${baseUrl}/api/v1/auth/google`, {
        method: 'OPTIONS',
        headers: {
            Origin: 'http://localhost:5173',
            'Access-Control-Request-Method': 'GET',
        },
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('access-control-allow-origin'), 'http://localhost:5173');
    assert.equal(preflight.headers.get('access-control-allow-credentials'), 'true');

    const oauthStart = await request('/api/v1/auth/google');
    assert.equal(oauthStart.response.status, 302);
    assert.match(oauthStart.response.headers.get('location'), /^https:\/\/accounts\.google\.com\/o\/oauth2\/v2\/auth/);
    assert.match(oauthStart.response.headers.get('location'), /scope=openid\+email\+profile/);
    assert.match(oauthStart.response.headers.get('set-cookie'), /HttpOnly/);
    assert.match(oauthStart.response.headers.get('set-cookie'), /SameSite=Lax/);

    // Malformed browser cookies must be handled as an invalid OAuth state,
    // not escape the callback and become an unhelpful HTTP 500 response.
    const malformedCookieCallback = await request(
        '/api/v1/auth/google/callback?code=unused&state=unused',
        { cookie: 'rencala_google_oauth=%' }
    );
    assert.equal(malformedCookieCallback.response.status, 302);
    assert.match(
        malformedCookieCallback.response.headers.get('location'),
        /invalid_google_oauth_state/
    );

    const linkStart = await request('/api/v1/auth/github/connect', { method: 'POST', token: tokenA });
    assert.equal(linkStart.response.status, 200);
    assert.match(linkStart.payload.data.authorization_url, /^https:\/\/github\.com\/login\/oauth\/authorize/);
    assert.match(linkStart.payload.data.authorization_url, /scope=read%3Auser/);
    assert.match(linkStart.response.headers.get('set-cookie'), /HttpOnly/);

    const blockedOrigin = await fetch(`${baseUrl}/api/v1/auth/google`, {
        method: 'OPTIONS',
        headers: {
            Origin: 'https://untrusted.example',
            'Access-Control-Request-Method': 'GET',
        },
    });
    assert.equal(blockedOrigin.headers.get('access-control-allow-origin'), null);

    const passwordLogin = await request('/api/v1/auth/login', {
        method: 'POST',
        body: { email: userA.email, password: 'irrelevant' },
    });
    assert.equal(passwordLogin.response.status, 410);

    const passwordRegister = await request('/api/v1/auth/register', {
        method: 'POST',
        body: { name: 'No Password', email: 'no-password@example.test', password: 'irrelevant' },
    });
    assert.equal(passwordRegister.response.status, 410);

    const me = await request('/api/v1/auth/me', { token: tokenA });
    assert.equal(me.response.status, 200);
    assert.equal(me.payload.data.user.google_id, userA.google_id);
    assert.equal(me.payload.data.user.avatar_url, userA.google_picture_url);
    assert.equal(me.payload.data.user.github_connected, false);

    const profile = await request('/api/v1/profile', { token: tokenA });
    assert.equal(profile.response.status, 200);
    assert.equal(profile.payload.data.github_connected, false);

    const unauthenticated = await request('/api/v1/friends');
    assert.equal(unauthenticated.response.status, 401);
});

test('profile notification email verification and settings', async () => {
    const saved = await request('/api/v1/profile', {
        method: 'PATCH',
        token: tokenA,
        body: { notification_email: `notify-${suffix}@example.test` },
    });

    assert.equal(saved.response.status, 200);
    assert.ok(saved.payload.development_verification_url);

    const verified = await request(new URL(saved.payload.development_verification_url).pathname + new URL(saved.payload.development_verification_url).search);
    assert.equal(verified.response.status, 302);
    assert.match(verified.response.headers.get('location'), /email_verification=success/);

    const enabled = await request('/api/v1/profile', {
        method: 'PATCH',
        token: tokenA,
        body: { email_notifications_enabled: true, name: 'Rencala Tester' },
    });
    assert.equal(enabled.response.status, 200);
    assert.equal(enabled.payload.data.notification_email_verified, true);
    assert.equal(enabled.payload.data.email_notifications_enabled, true);
    assert.equal(enabled.payload.data.name, 'Rencala Tester');

    const cannotEnableUnverified = await request('/api/v1/profile', {
        method: 'PATCH',
        token: tokenB,
        body: { email_notifications_enabled: true },
    });
    assert.equal(cannotEnableUnverified.response.status, 422);
});

test('friend requests gate chat; accepted friends can exchange messages', async () => {
    const search = await request('/api/v1/friends/search?q=Rencala%20Friend', { token: tokenA });
    assert.equal(search.response.status, 200);
    assert.ok(search.payload.data.some(user => user.id === accountB.id));

    const sent = await request('/api/v1/friends/requests', {
        method: 'POST',
        token: tokenA,
        body: { recipient_id: accountB.id },
    });
    assert.equal(sent.response.status, 201);

    const blocked = await request(`/api/v1/chat/${accountB.id}/messages`, {
        method: 'POST',
        token: tokenA,
        body: { body: 'This must not go through before accepting.' },
    });
    assert.equal(blocked.response.status, 403);

    const incoming = await request('/api/v1/friends/requests?direction=incoming', { token: tokenB });
    assert.equal(incoming.response.status, 200);
    assert.equal(incoming.payload.data.length, 1);

    const accepted = await request(`/api/v1/friends/requests/${incoming.payload.data[0].id}/accept`, {
        method: 'POST',
        token: tokenB,
    });
    assert.equal(accepted.response.status, 200);

    const friendsA = await request('/api/v1/friends', { token: tokenA });
    const friendsB = await request('/api/v1/friends', { token: tokenB });
    assert.ok(friendsA.payload.data.some(friend => friend.id === accountB.id));
    assert.ok(friendsB.payload.data.some(friend => friend.id === accountA.id));

    const sentMessage = await request(`/api/v1/chat/${accountB.id}/messages`, {
        method: 'POST',
        token: tokenA,
        body: { body: 'Hello from account A.' },
    });
    assert.equal(sentMessage.response.status, 201);
    assert.equal(sentMessage.payload.data.body, 'Hello from account A.');
    assert.ok(sentMessage.payload.data.created_at, 'created_at is generated by the database');
    assert.ok(sentMessage.payload.data.updated_at, 'updated_at is generated by the database');
    assert.equal(sentMessage.payload.data.read_at, null);

    const received = await request(`/api/v1/chat/${accountA.id}/messages`, { token: tokenB });
    assert.equal(received.response.status, 200);
    assert.equal(received.payload.data.length, 1);
    assert.equal(received.payload.data[0].sender_id, accountA.id);
    assert.ok(received.payload.data[0].read_at, 'opening the conversation marks incoming messages as read');

    const senderRefresh = await request(`/api/v1/chat/${accountB.id}/messages?limit=100`, { token: tokenA });
    assert.equal(senderRefresh.response.status, 200);
    assert.ok(senderRefresh.payload.data[0].read_at, 'sender can observe the read receipt on the next poll');

    const inbox = await request('/api/v1/chat', { token: tokenB });
    assert.equal(inbox.response.status, 200);
    assert.equal(inbox.payload.data.length, 1);

    const removed = await request(`/api/v1/friends/${accountA.id}`, {
        method: 'DELETE',
        token: tokenB,
    });
    assert.equal(removed.response.status, 200);

    const blockedAgain = await request(`/api/v1/chat/${accountB.id}/messages`, { token: tokenA });
    assert.equal(blockedAgain.response.status, 403);
});

test('access tokens can still be revoked', async () => {
    const logout = await request('/api/v1/auth/logout', { method: 'POST', token: tokenA });
    assert.equal(logout.response.status, 200);

    const revoked = await request('/api/v1/auth/me', { token: tokenA });
    assert.equal(revoked.response.status, 401);
});
