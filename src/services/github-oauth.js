import { createHash, randomBytes } from 'node:crypto';
import { DB, Database } from 'schemakit';
import { issueToken } from './auth.js';
import { httpError } from '../utils/http.js';

const FRONTEND_URL = (process.env.FRONTEND_URL ?? 'http://localhost:5173').replace(/\/$/, '');
const COOKIE_NAME = 'rencala_github_oauth';

export function hashSecret(value) {
    return createHash('sha256').update(value).digest('hex');
}

function cookieOptions(maxAge) {
    const secure = process.env.COOKIE_SECURE === 'true' || process.env.NODE_ENV === 'production';
    return [
        `${COOKIE_NAME}=`,
        'Path=/api/v1/auth',
        'HttpOnly',
        'SameSite=Lax',
        `Max-Age=${maxAge}`,
        ...(secure ? ['Secure'] : []),
    ].join('; ');
}

function readStateCookie(req) {
    const raw = req.headers.cookie ?? '';
    const pair = raw.split(';').map(value => value.trim()).find(value => value.startsWith(COOKIE_NAME + '='));
    return pair ? decodeURIComponent(pair.slice(COOKIE_NAME.length + 1)) : null;
}

function clearStateCookie(res) {
    res.setHeader('Set-Cookie', cookieOptions(0));
}

function requiredOAuthConfig() {
    const { GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET, GITHUB_CALLBACK_URL } = process.env;
    if (!GITHUB_CLIENT_ID || !GITHUB_CLIENT_SECRET || !GITHUB_CALLBACK_URL) {
        throw httpError(503, 'GitHub sign-in is not configured on the API.');
    }
    return { clientId: GITHUB_CLIENT_ID, clientSecret: GITHUB_CLIENT_SECRET, callbackUrl: GITHUB_CALLBACK_URL };
}

function frontendRedirect(res, params) {
    const url = new URL('/auth/callback', FRONTEND_URL);
    for (const [key, value] of Object.entries(params)) {
        if (value) url.searchParams.set(key, value);
    }
    return res.redirect(302, url.toString());
}

export async function startGithubOAuth(req, res) {
    const config = requiredOAuthConfig();
    const state = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString().slice(0, 19).replace('T', ' ');

    await DB.table('github_oauth_states').insert({
        state_hash: hashSecret(state),
        expires_at: expiresAt,
    });

    const secure = process.env.COOKIE_SECURE === 'true' || process.env.NODE_ENV === 'production';
    res.setHeader('Set-Cookie', [
        `${COOKIE_NAME}=${encodeURIComponent(state)}`,
        'Path=/api/v1/auth',
        'HttpOnly',
        'SameSite=Lax',
        'Max-Age=600',
        ...(secure ? ['Secure'] : []),
    ].join('; '));

    const authorize = new URL('https://github.com/login/oauth/authorize');
    authorize.searchParams.set('client_id', config.clientId);
    authorize.searchParams.set('redirect_uri', config.callbackUrl);
    authorize.searchParams.set('scope', 'read:user user:email');
    authorize.searchParams.set('state', state);
    res.redirect(302, authorize.toString());
}

async function githubFetch(url, token) {
    const response = await fetch(url, {
        headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/vnd.github+json',
            'X-GitHub-Api-Version': '2022-11-28',
            'User-Agent': 'Rencala',
        },
        signal: AbortSignal.timeout(12000),
    });

    if (!response.ok) {
        throw new Error(`GitHub returned HTTP ${response.status}.`);
    }

    return response.json();
}

async function verifiedPrimaryEmail(token, user) {
    if (user.email && typeof user.email === 'string') return user.email.toLowerCase();

    const emails = await githubFetch('https://api.github.com/user/emails', token);
    const selected = emails.find(item => item.primary && item.verified)
        ?? emails.find(item => item.verified);

    return selected?.email?.toLowerCase() ?? null;
}

async function findOrCreateGithubUser(profile, email) {
    let user = await DB.table('users')
        .where('github_id', profile.id)
        .first();

    if (!user && email) {
        user = await DB.table('users').where('email', email).first();
    }

    const updates = {
        name: (profile.name || profile.login || 'Rencala user').slice(0, 100),
        email,
        github_id: profile.id,
        github_username: String(profile.login).slice(0, 39),
        avatar_url: profile.avatar_url,
    };

    if (user) {
        await DB.table('users').where('id', user.id).update(updates);
        return user.id;
    }

    const result = await DB.table('users').insert({
        ...updates,
        password_hash: null,
    });
    return result.insertId;
}

export async function handleGithubCallback(req, res) {
    clearStateCookie(res);

    const { code, state, error } = req.query;
    if (error) return frontendRedirect(res, { error: 'github_access_denied' });

    const stateCookie = readStateCookie(req);
    if (
        typeof code !== 'string' ||
        typeof state !== 'string' ||
        !stateCookie ||
        stateCookie !== state
    ) {
        return frontendRedirect(res, { error: 'invalid_oauth_state' });
    }

    try {
        const deleted = await Database.execute(
            'DELETE FROM github_oauth_states WHERE state_hash = ? AND expires_at > UTC_TIMESTAMP()',
            [hashSecret(state)]
        );

        if (deleted.affectedRows !== 1) {
            return frontendRedirect(res, { error: 'expired_oauth_state' });
        }

        const config = requiredOAuthConfig();
        const tokenResponse = await fetch('https://github.com/login/oauth/access_token', {
            method: 'POST',
            headers: {
                Accept: 'application/json',
                'Content-Type': 'application/json',
                'User-Agent': 'Rencala',
            },
            body: JSON.stringify({
                client_id: config.clientId,
                client_secret: config.clientSecret,
                code,
                redirect_uri: config.callbackUrl,
            }),
            signal: AbortSignal.timeout(12000),
        });

        if (!tokenResponse.ok) throw new Error('Could not exchange the GitHub authorization code.');
        const tokenData = await tokenResponse.json();
        if (!tokenData.access_token) throw new Error('GitHub did not return an access token.');

        const profile = await githubFetch('https://api.github.com/user', tokenData.access_token);
        const email = await verifiedPrimaryEmail(tokenData.access_token, profile);

        if (!profile.id || !profile.login || !email) {
            return frontendRedirect(res, { error: 'verified_github_email_required' });
        }

        const userId = await findOrCreateGithubUser(profile, email);
        const ticket = randomBytes(32).toString('base64url');
        const expiresAt = new Date(Date.now() + 90 * 1000).toISOString().slice(0, 19).replace('T', ' ');

        await DB.table('oauth_login_tickets').insert({
            user_id: userId,
            ticket_hash: hashSecret(ticket),
            expires_at: expiresAt,
        });

        return frontendRedirect(res, { ticket });
    } catch (cause) {
        console.error('GitHub OAuth callback failed:', cause.message);
        return frontendRedirect(res, { error: 'github_signin_failed' });
    }
}

export async function exchangeGithubTicket(req, res) {
    const ticket = req.body?.ticket;
    if (typeof ticket !== 'string' || !/^[A-Za-z0-9_-]{40,}$/.test(ticket)) {
        throw httpError(400, 'A valid one-time login ticket is required.');
    }

    const ticketHash = hashSecret(ticket);
    const userId = await Database.transaction(async trx => {
        const rows = await trx.query(
            'SELECT user_id FROM oauth_login_tickets WHERE ticket_hash = ? AND expires_at > UTC_TIMESTAMP() FOR UPDATE',
            [ticketHash]
        );

        if (!rows.length) return null;

        await trx.execute(
            'DELETE FROM oauth_login_tickets WHERE ticket_hash = ?',
            [ticketHash]
        );

        return rows[0].user_id;
    });

    if (!userId) {
        throw httpError(401, 'The GitHub sign-in ticket is invalid or expired.');
    }

    const access = await issueToken(userId);
    const user = await DB.table('users')
        .select('id', 'name', 'email', 'github_username', 'avatar_url', 'notification_email', 'notification_email_verified_at', 'email_notifications_enabled')
        .where('id', userId)
        .first();

    return res.json({
        data: {
            user: {
                id: user.id,
                name: user.name,
                email: user.email,
                github_username: user.github_username,
                avatar_url: user.avatar_url,
                notification_email: user.notification_email,
                notification_email_verified: Boolean(user.notification_email_verified_at),
                email_notifications_enabled: Boolean(user.email_notifications_enabled),
            },
            access_token: access.token,
            token_type: access.tokenType,
            expires_at: access.expiresAt,
        },
    });
}
