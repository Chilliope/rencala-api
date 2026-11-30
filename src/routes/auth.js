import { Router } from 'express';
import { DB } from 'schemakit';
import { authRequired } from '../middleware/auth.js';
import {
    hashPassword,
    issueToken,
    normalizeEmail,
    validatePassword,
    verifyPassword,
} from '../services/auth.js';
import {
    assertNoUnknownFields,
    assertObjectBody,
    asyncHandler,
    httpError,
    validateString,
} from '../utils/http.js';

const router = Router();

function publicUser(user) {
    return {
        id: user.id,
        name: user.name,
        email: user.email,
        created_at: user.created_at,
        updated_at: user.updated_at,
    };
}

// POST /api/v1/auth/register
router.post('/register', asyncHandler(async (req, res) => {
    assertObjectBody(req.body);
    assertNoUnknownFields(req.body, ['name', 'email', 'password']);

    const name = validateString(req.body.name, 'name', 100);
    const email = normalizeEmail(req.body.email);
    const password = validatePassword(req.body.password);

    const existing = await DB.table('users')
        .select('id')
        .where('email', email)
        .first();

    if (existing) {
        throw httpError(409, 'An account with this email already exists.');
    }

    const passwordHash = await hashPassword(password);
    const result = await DB.table('users').insert({
        name,
        email,
        password_hash: passwordHash,
    });

    const user = await DB.table('users')
        .select('id', 'name', 'email', 'created_at', 'updated_at')
        .where('id', result.insertId)
        .first();

    const access = await issueToken(user.id);

    res.status(201).json({
        data: {
            user: publicUser(user),
            access_token: access.token,
            token_type: access.tokenType,
            expires_at: access.expiresAt,
        },
    });
}));

// POST /api/v1/auth/login
router.post('/login', asyncHandler(async (req, res) => {
    assertObjectBody(req.body);
    assertNoUnknownFields(req.body, ['email', 'password']);

    const email = normalizeEmail(req.body.email);

    if (typeof req.body.password !== 'string' || req.body.password.length === 0) {
        throw httpError(422, 'password is required.');
    }

    const user = await DB.table('users')
        .where('email', email)
        .first();

    if (!user || !(await verifyPassword(req.body.password, user.password_hash))) {
        throw httpError(401, 'The email or password is incorrect.');
    }

    const access = await issueToken(user.id);

    res.json({
        data: {
            user: publicUser(user),
            access_token: access.token,
            token_type: access.tokenType,
            expires_at: access.expiresAt,
        },
    });
}));

// GET /api/v1/auth/me
router.get('/me', authRequired, asyncHandler(async (req, res) => {
    res.json({ data: { user: publicUser(req.user) } });
}));

// POST /api/v1/auth/logout
router.post('/logout', authRequired, asyncHandler(async (req, res) => {
    await DB.table('auth_tokens')
        .where('id', req.authSession.id)
        .delete();

    res.json({
        message: 'Logged out successfully.',
    });
}));

// POST /api/v1/auth/logout-all
router.post('/logout-all', authRequired, asyncHandler(async (req, res) => {
    await DB.table('auth_tokens')
        .where('user_id', req.user.id)
        .delete();

    res.json({
        message: 'All sessions have been revoked.',
    });
}));

export default router;
