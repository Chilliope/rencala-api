import { Router } from 'express';
import { randomBytes, createHash } from 'node:crypto';
import { DB, Database } from 'schemakit';
import { asyncHandler, assertNoUnknownFields, assertObjectBody, httpError, validateString } from '../utils/http.js';
import { buildEmailVerificationMessage, sendEmail } from '../services/mailer.js';

const router = Router();
const FRONTEND_URL = (process.env.FRONTEND_URL ?? 'http://localhost:5173').replace(/\/$/, '');
const PUBLIC_API_URL = (process.env.PUBLIC_API_URL ?? 'http://localhost:3000').replace(/\/$/, '');

function hashToken(token) {
    return createHash('sha256').update(token).digest('hex');
}

function publicProfile(user) {
    return {
        id: user.id,
        name: user.name,
        email: user.email,
        google_id: user.google_id,
        avatar_url: user.google_picture_url || user.avatar_url,
        github_username: user.github_username,
        github_avatar_url: user.github_avatar_url,
        github_connected: Boolean(user.github_id),
        notification_email: user.notification_email,
        notification_email_verified: Boolean(user.notification_email_verified_at),
        email_notifications_enabled: Boolean(user.email_notifications_enabled),
        created_at: user.created_at,
    };
}

function normalizeEmail(value) {
    if (typeof value !== 'string') throw httpError(422, 'notification_email must be a valid email address.');
    const email = value.trim().toLowerCase();
    if (email.length > 190 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        throw httpError(422, 'notification_email must be a valid email address.');
    }
    return email;
}

router.get('/', asyncHandler(async (req, res) => {
    const user = await DB.table('users').where('id', req.user.id).first();
    res.json({ data: publicProfile(user) });
}));

router.patch('/', asyncHandler(async (req, res) => {
    assertObjectBody(req.body);
    assertNoUnknownFields(req.body, ['name', 'notification_email', 'email_notifications_enabled']);

    const existing = await DB.table('users').where('id', req.user.id).first();
    const updates = {};

    if (Object.hasOwn(req.body, 'name')) {
        updates.name = validateString(req.body.name, 'name', 100);
    }

    let verificationUrl = null;
    if (Object.hasOwn(req.body, 'notification_email')) {
        const nextEmail = req.body.notification_email === null
            ? null
            : normalizeEmail(req.body.notification_email);

        if (nextEmail !== existing.notification_email) {
            updates.notification_email = nextEmail;
            updates.notification_email_verified_at = null;
            updates.email_notifications_enabled = false;

            await DB.table('notification_email_tokens').where('user_id', req.user.id).delete();

            if (nextEmail) {
                const token = randomBytes(32).toString('base64url');
                const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString().slice(0, 19).replace('T', ' ');
                await DB.table('notification_email_tokens').insert({
                    user_id: req.user.id,
                    token_hash: hashToken(token),
                    expires_at: expiresAt,
                });

                verificationUrl = PUBLIC_API_URL + '/api/v1/auth/verify-notification-email?token=' + encodeURIComponent(token);
                const message = buildEmailVerificationMessage({
                    name: updates.name ?? existing.name,
                    verificationUrl,
                });
                const sent = await sendEmail({ to: nextEmail, ...message });

                if (!sent && process.env.NODE_ENV === 'production') {
                    await DB.table('notification_email_tokens').where('user_id', req.user.id).delete();
                    throw httpError(503, 'Email delivery is not configured or is temporarily unavailable. Configure SMTP before adding a notification email.');
                }
            }
        }
    }

    if (Object.hasOwn(req.body, 'email_notifications_enabled')) {
        if (typeof req.body.email_notifications_enabled !== 'boolean') {
            throw httpError(422, 'email_notifications_enabled must be a boolean.');
        }

        const verified = updates.notification_email
            ? false
            : Boolean(existing.notification_email_verified_at);

        if (req.body.email_notifications_enabled && (!existing.notification_email || !verified)) {
            throw httpError(422, 'Add and verify a notification email before enabling email notifications.');
        }

        updates.email_notifications_enabled = req.body.email_notifications_enabled;
    }

    if (Object.keys(updates).length > 0) {
        await DB.table('users').where('id', req.user.id).update(updates);
    }

    const user = await DB.table('users').where('id', req.user.id).first();
    res.json({
        data: publicProfile(user),
        message: verificationUrl
            ? (process.env.NODE_ENV === 'production' ? 'Verification email sent.' : 'Notification email saved. Verify it using the development link.')
            : 'Profile updated.',
        ...(verificationUrl && process.env.NODE_ENV !== 'production' ? { development_verification_url: verificationUrl } : {}),
    });
}));



export default router;
