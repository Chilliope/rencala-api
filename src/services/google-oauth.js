import { createHash, randomBytes } from 'node:crypto';
import { DB, Database } from 'schemakit';
import { issueToken } from './auth.js';

const FRONTEND_URL = (process.env.FRONTEND_URL ?? 'http://localhost:5173').replace(/\/$/, '');
const COOKIE_NAME = 'rencala_google_oauth';

function hashSecret(value) {
    return createHash('sha256').update(value).digest('hex');
}

function mysqlDateTime(date) {
    return date.toISOString().slice(0, 19).replace('T', ' ');
}

function isSecureCookie() {
    return process.env.COOKIE_SECURE === 'true' || process.env.NODE_ENV === 'production';
}

function stateCookie(value, maxAge) {
    return [
        `${COOKIE_NAME}=${value ? encodeURIComponent(value) : ''}`,
        'Path=/api/v1/auth',
        'HttpOnly',
        'SameSite=Lax',
        `Max-Age=${maxAge}`,
        ...(isSecureCookie() ? ['Secure'] : []),
    ].join('; ');
}

function readStateCookie(req) {
    const pair = (req.headers.cookie ?? '')
        .split(';')
        .map(value => value.trim())
        .find(value => value.startsWith(COOKIE_NAME + '='));

    if (!pair) return null;

    try {
        return decodeURIComponent(pair.slice(COOKIE_NAME.length + 1));
    } catch {
        // Treat malformed cookies as an invalid OAuth state instead of a server error.
        return null;
    }
}

function redirectToFrontend(res, params = {}) {
    const url = new URL('/auth/callback', FRONTEND_URL);
    for (const [key, value] of Object.entries(params)) {
        if (value) url.searchParams.set(key, value);
    }
    return res.redirect(302, url.toString());
}

function requiredConfig() {
    const { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_CALLBACK_URL } = process.env;
    if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET || !GOOGLE_CALLBACK_URL) {
        throw new Error('Google sign-in is not configured. Set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, and GOOGLE_CALLBACK_URL.');
    }
    return {
        clientId: GOOGLE_CLIENT_ID,
        clientSecret: GOOGLE_CLIENT_SECRET,
        callbackUrl: GOOGLE_CALLBACK_URL,
    };
}

export async function startGoogleOAuth(req, res) {
    const config = requiredConfig();
    const state = randomBytes(32).toString('base64url');

    await DB.table('google_oauth_states').insert({
        state_hash: hashSecret(state),
        expires_at: mysqlDateTime(new Date(Date.now() + 10 * 60 * 1000)),
    });

    res.setHeader('Set-Cookie', stateCookie(state, 600));

    const authorize = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    authorize.searchParams.set('client_id', config.clientId);
    authorize.searchParams.set('redirect_uri', config.callbackUrl);
    authorize.searchParams.set('response_type', 'code');
    authorize.searchParams.set('scope', 'openid email profile');
    authorize.searchParams.set('state', state);
    authorize.searchParams.set('prompt', 'select_account');
    authorize.searchParams.set('include_granted_scopes', 'true');

    return res.redirect(302, authorize.toString());
}

async function fetchGoogleUserInfo(accessToken) {
    const response = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(12000),
    });

    if (!response.ok) {
        throw new Error(`Google userinfo returned HTTP ${response.status}.`);
    }

    return response.json();
}

async function exchangeAuthorizationCode(code) {
    const config = requiredConfig();
    const body = new URLSearchParams({
        code,
        client_id: config.clientId,
        client_secret: config.clientSecret,
        redirect_uri: config.callbackUrl,
        grant_type: 'authorization_code',
    });

    const response = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body,
        signal: AbortSignal.timeout(12000),
    });

    const payload = await response.json();
    if (!response.ok || !payload.access_token) {
        throw new Error('Google authorization code could not be exchanged.');
    }

    return payload;
}

async function findOrCreateGoogleUser(profile) {
    if (
        typeof profile.sub !== 'string' ||
        !profile.sub ||
        typeof profile.email !== 'string' ||
        profile.email_verified !== true
    ) {
        throw new Error('google_email_not_verified');
    }

    const email = profile.email.trim().toLowerCase();
    let byGoogle = await DB.table('users').where('google_id', profile.sub).first();
    let byEmail = await DB.table('users').where('email', email).first();

    if (byGoogle && byEmail && String(byGoogle.id) !== String(byEmail.id)) {
        throw new Error('google_account_conflict');
    }

    const user = byGoogle ?? byEmail;
    if (user?.google_id && user.google_id !== profile.sub) {
        throw new Error('google_account_conflict');
    }

    const picture = typeof profile.picture === 'string' && profile.picture.length <= 500
        ? profile.picture
        : null;
    const updates = {
        google_id: profile.sub,
        name: (profile.name || profile.given_name || email.split('@')[0]).slice(0, 100),
        email,
        google_picture_url: picture,
        avatar_url: picture || user?.avatar_url || null,
    };

    if (user) {
        await DB.table('users').where('id', user.id).update(updates);
        return user.id;
    }

    const result = await DB.table('users').insert({
        ...updates,
        github_id: null,
        github_username: null,
        github_avatar_url: null,
        password_hash: null,
    });

    return result.insertId;
}

export async function handleGoogleCallback(req, res) {
    let stage = 'parse_callback';

    try {
        // Clear the short-lived state cookie on every callback outcome.
        res.setHeader('Set-Cookie', stateCookie('', 0));

        const { code, state, error } = req.query ?? {};
        if (error) {
            return redirectToFrontend(res, { error: 'google_access_denied' });
        }

        stage = 'validate_state';
        const cookieState = readStateCookie(req);
        if (
            typeof code !== 'string' ||
            typeof state !== 'string' ||
            !cookieState ||
            cookieState !== state
        ) {
            return redirectToFrontend(res, { error: 'invalid_google_oauth_state' });
        }

        stage = 'consume_state';
        const deleted = await Database.execute(
            'DELETE FROM google_oauth_states WHERE state_hash = ? AND expires_at > UTC_TIMESTAMP()',
            [hashSecret(state)]
        );

        if (deleted.affectedRows !== 1) {
            return redirectToFrontend(res, { error: 'expired_google_oauth_state' });
        }

        stage = 'exchange_authorization_code';
        const tokens = await exchangeAuthorizationCode(code);

        stage = 'fetch_google_profile';
        const profile = await fetchGoogleUserInfo(tokens.access_token);

        stage = 'resolve_user';
        const userId = await findOrCreateGoogleUser(profile);

        stage = 'create_login_ticket';
        const ticket = randomBytes(32).toString('base64url');
        await DB.table('oauth_login_tickets').insert({
            user_id: userId,
            ticket_hash: hashSecret(ticket),
            expires_at: mysqlDateTime(new Date(Date.now() + 90 * 1000)),
        });

        return redirectToFrontend(res, { ticket });
    } catch (error) {
        const reason = [
            'google_email_not_verified',
            'google_account_conflict',
        ].includes(error?.message)
            ? error.message
            : 'google_signin_failed';

        // Never log authorization codes, state values, access tokens, or client secrets.
        console.error(
            `[Google OAuth] Callback failed during ${stage}: ${error?.message ?? 'Unknown error'}`
        );
        if (process.env.NODE_ENV !== 'production' && error?.stack) {
            console.error(error.stack);
        }

        try {
            return redirectToFrontend(res, { error: reason });
        } catch (redirectError) {
            console.error('[Google OAuth] Could not redirect to the frontend:', redirectError.message);
            return res.status(500).json({
                error: { message: 'Google sign-in could not be completed. Check the API configuration.' },
            });
        }
    }
}

export async function exchangeGoogleTicket(req, res) {
    const ticket = req.body?.ticket;
    if (typeof ticket !== 'string' || !/^[A-Za-z0-9_-]{40,}$/.test(ticket)) {
        return res.status(400).json({ error: { message: 'A valid one-time Google sign-in ticket is required.' } });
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
        return res.status(401).json({ error: { message: 'The Google sign-in ticket is invalid or expired.' } });
    }

    const access = await issueToken(userId);
    const user = await DB.table('users')
        .select(
            'id', 'name', 'email', 'google_id', 'google_picture_url',
            'github_username', 'github_avatar_url', 'avatar_url',
            'notification_email', 'notification_email_verified_at',
            'email_notifications_enabled'
        )
        .where('id', userId)
        .first();

    return res.json({
        data: {
            user: {
                id: user.id,
                name: user.name,
                email: user.email,
                google_id: user.google_id,
                avatar_url: user.google_picture_url || user.avatar_url,
                github_username: user.github_username,
                github_avatar_url: user.github_avatar_url,
                github_connected: Boolean(user.github_username),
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
