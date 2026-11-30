import { createHash, randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { DB } from 'schemakit';
import { httpError } from '../utils/http.js';

const TOKEN_TTL_DAYS = Number(process.env.TOKEN_TTL_DAYS ?? 30);
const BCRYPT_ROUNDS = Number(process.env.BCRYPT_ROUNDS ?? 12);

if (!Number.isSafeInteger(TOKEN_TTL_DAYS) || TOKEN_TTL_DAYS < 1 || TOKEN_TTL_DAYS > 90) {
    throw new Error('TOKEN_TTL_DAYS must be an integer between 1 and 90.');
}

if (!Number.isSafeInteger(BCRYPT_ROUNDS) || BCRYPT_ROUNDS < 10 || BCRYPT_ROUNDS > 14) {
    throw new Error('BCRYPT_ROUNDS must be an integer between 10 and 14.');
}

export function normalizeEmail(value) {
    if (typeof value !== 'string') throw httpError(422, 'email must be a valid email address.');
    const email = value.trim().toLowerCase();
    if (email.length > 190 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        throw httpError(422, 'email must be a valid email address.');
    }
    return email;
}

export function validatePassword(value) {
    if (typeof value !== 'string') throw httpError(422, 'password must be a string.');
    const bytes = Buffer.byteLength(value, 'utf8');
    if (bytes < 12 || bytes > 72) throw httpError(422, 'password must contain 12 to 72 UTF-8 bytes.');
    return value;
}

export async function hashPassword(password) {
    return bcrypt.hash(password, BCRYPT_ROUNDS);
}

export async function verifyPassword(password, passwordHash) {
    if (!passwordHash) return false;
    return bcrypt.compare(password, passwordHash);
}

export function hashToken(token) {
    return createHash('sha256').update(token).digest('hex');
}

function mysqlDateTime(date) {
    return date.toISOString().slice(0, 19).replace('T', ' ');
}

export async function issueToken(userId) {
    const token = randomBytes(32).toString('base64url');
    const tokenHash = hashToken(token);
    const expiresAt = new Date(Date.now() + TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);

    await DB.table('auth_tokens').insert({
        user_id: userId,
        token_hash: tokenHash,
        expires_at: mysqlDateTime(expiresAt),
    });

    return { token, tokenType: 'Bearer', expiresAt: expiresAt.toISOString() };
}

export async function authenticateToken(token) {
    const tokenHash = hashToken(token);
    const now = mysqlDateTime(new Date());

    const session = await DB.table('auth_tokens')
        .select('id', 'user_id', 'expires_at')
        .where('token_hash', tokenHash)
        .where('expires_at', '>', now)
        .first();

    if (!session) return null;

    const user = await DB.table('users')
        .select(
            'id', 'name', 'email', 'google_id', 'google_picture_url',
            'github_id', 'github_username', 'github_avatar_url', 'avatar_url',
            'notification_email', 'notification_email_verified_at',
            'email_notifications_enabled', 'created_at', 'updated_at'
        )
        .where('id', session.user_id)
        .first();

    if (!user) return null;
    return { session, user };
}

export async function deleteUserTokens(userId) {
    return DB.table('auth_tokens').where('user_id', userId).delete();
}
