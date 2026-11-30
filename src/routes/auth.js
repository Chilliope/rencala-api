import { Router } from 'express';
import { DB } from 'schemakit';
import { authRequired } from '../middleware/auth.js';
import { asyncHandler, httpError } from '../utils/http.js';
import {
    startGithubOAuth,
    handleGithubCallback,
    exchangeGithubTicket,
} from '../services/github-oauth.js';

const router = Router();

// GitHub is the only sign-in provider.
router.get('/github', asyncHandler(startGithubOAuth));
router.get('/github/callback', asyncHandler(handleGithubCallback));
router.post('/exchange', asyncHandler(exchangeGithubTicket));

// Password registration and password login are intentionally not exposed.
router.post('/register', (req, res) => {
    res.status(410).json({ error: { message: 'Password registration is disabled. Continue with GitHub.' } });
});
router.post('/login', (req, res) => {
    res.status(410).json({ error: { message: 'Password login is disabled. Continue with GitHub.' } });
});

router.get('/me', authRequired, asyncHandler(async (req, res) => {
    const user = await DB.table('users').where('id', req.user.id).first();
    res.json({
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
                created_at: user.created_at,
                updated_at: user.updated_at,
            },
        },
    });
}));

router.post('/logout', authRequired, asyncHandler(async (req, res) => {
    await DB.table('auth_tokens').where('id', req.authSession.id).delete();
    res.json({ message: 'Logged out successfully.' });
}));

router.post('/logout-all', authRequired, asyncHandler(async (req, res) => {
    await DB.table('auth_tokens').where('user_id', req.user.id).delete();
    res.json({ message: 'All sessions have been revoked.' });
}));

export default router;
