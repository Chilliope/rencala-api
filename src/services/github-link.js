import { createHash, randomBytes } from 'node:crypto';
import { DB, Database } from 'schemakit';

const FRONTEND_URL = (process.env.FRONTEND_URL ?? 'http://localhost:5173').replace(/\/$/, '');
const COOKIE_NAME = 'rencala_github_link';

function hashSecret(value) {
    return createHash('sha256').update(value).digest('hex');
}

function mysqlDateTime(date) {
    return date.toISOString().slice(0, 19).replace('T', ' ');
}

function cookie(value, maxAge) {
    const secure = process.env.COOKIE_SECURE === 'true' || process.env.NODE_ENV === 'production';
    return [
        `${COOKIE_NAME}=${value ? encodeURIComponent(value) : ''}`,
        'Path=/api/v1/auth',
        'HttpOnly',
        'SameSite=Lax',
        `Max-Age=${maxAge}`,
        ...(secure ? ['Secure'] : []),
    ].join('; ');
}

function readCookie(req) {
    const pair = (req.headers.cookie ?? '')
        .split(';')
        .map(value => value.trim())
        .find(value => value.startsWith(COOKIE_NAME + '='));
    return pair ? decodeURIComponent(pair.slice(COOKIE_NAME.length + 1)) : null;
}

function redirectProfile(res, result) {
    const url = new URL('/app/profile', FRONTEND_URL);
    url.searchParams.set('github_connection', result);
    return res.redirect(302, url.toString());
}

function requiredConfig() {
    const { GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET, GITHUB_CALLBACK_URL } = process.env;
    if (!GITHUB_CLIENT_ID || !GITHUB_CLIENT_SECRET || !GITHUB_CALLBACK_URL) {
        throw new Error('GitHub account linking is not configured. Set GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET, and GITHUB_CALLBACK_URL.');
    }
    return {
        clientId: GITHUB_CLIENT_ID,
        clientSecret: GITHUB_CLIENT_SECRET,
        callbackUrl: GITHUB_CALLBACK_URL,
    };
}

export async function startGithubConnect(req, res) {
    const config = requiredConfig();
    const state = randomBytes(32).toString('base64url');

    await DB.table('github_link_states').insert({
        user_id: req.user.id,
        state_hash: hashSecret(state),
        expires_at: mysqlDateTime(new Date(Date.now() + 10 * 60 * 1000)),
    });

    res.setHeader('Set-Cookie', cookie(state, 600));

    const authorize = new URL('https://github.com/login/oauth/authorize');
    authorize.searchParams.set('client_id', config.clientId);
    authorize.searchParams.set('redirect_uri', config.callbackUrl);
    authorize.searchParams.set('scope', 'read:user');
    authorize.searchParams.set('state', state);

    return res.json({
        data: {
            authorization_url: authorize.toString(),
        },
    });
}

async function exchangeGithubCode(code) {
    const config = requiredConfig();
    const response = await fetch('https://github.com/login/oauth/access_token', {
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

    if (!response.ok) throw new Error('Could not exchange the GitHub authorization code.');
    const payload = await response.json();
    if (!payload.access_token) throw new Error('GitHub did not return an access token.');
    return payload.access_token;
}

async function fetchGithubProfile(token) {
    const response = await fetch('https://api.github.com/user', {
        headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/vnd.github+json',
            'X-GitHub-Api-Version': '2022-11-28',
            'User-Agent': 'Rencala',
        },
        signal: AbortSignal.timeout(12000),
    });

    if (!response.ok) throw new Error('Could not read the authorized GitHub profile.');
    return response.json();
}

export async function handleGithubConnectCallback(req, res) {
    res.setHeader('Set-Cookie', cookie('', 0));

    const { code, state, error } = req.query;
    if (error) return redirectProfile(res, 'cancelled');

    const cookieState = readCookie(req);
    if (
        typeof code !== 'string' ||
        typeof state !== 'string' ||
        !cookieState ||
        cookieState !== state
    ) {
        return redirectProfile(res, 'invalid_state');
    }

    try {
        const userId = await Database.transaction(async trx => {
            const rows = await trx.query(
                'SELECT user_id FROM github_link_states WHERE state_hash = ? AND expires_at > UTC_TIMESTAMP() FOR UPDATE',
                [hashSecret(state)]
            );
            if (!rows.length) return null;

            await trx.execute(
                'DELETE FROM github_link_states WHERE state_hash = ?',
                [hashSecret(state)]
            );
            return rows[0].user_id;
        });

        if (!userId) return redirectProfile(res, 'expired');

        const accessToken = await exchangeGithubCode(code);
        const profile = await fetchGithubProfile(accessToken);
        if (!profile.id || !profile.login) {
            throw new Error('GitHub returned an incomplete profile.');
        }

        const existingLink = await DB.table('users')
            .where('github_id', profile.id)
            .first();

        if (existingLink && String(existingLink.id) !== String(userId)) {
            return redirectProfile(res, 'already_linked');
        }

        await DB.table('users').where('id', userId).update({
            github_id: profile.id,
            github_username: String(profile.login).slice(0, 39),
            github_avatar_url: typeof profile.avatar_url === 'string'
                ? profile.avatar_url.slice(0, 500)
                : null,
        });

        return redirectProfile(res, 'success');
    } catch (error) {
        if (error.code === 'ER_DUP_ENTRY') {
            return redirectProfile(res, 'already_linked');
        }
        console.error('GitHub account linking failed:', error.message);
        return redirectProfile(res, 'failed');
    }
}

export async function disconnectGithub(req, res) {
    await DB.table('users').where('id', req.user.id).update({
        github_id: null,
        github_username: null,
        github_avatar_url: null,
    });

    await DB.table('github_link_states').where('user_id', req.user.id).delete();

    return res.json({
        data: { github_connected: false },
        message: 'GitHub account disconnected.',
    });
}
