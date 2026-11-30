import { authenticateToken } from '../services/auth.js';
import { DB } from 'schemakit';

export async function authRequired(req, res, next) {
    try {
        const authorization = req.get('authorization') ?? '';
        const match = authorization.match(/^Bearer\s+([A-Za-z0-9_-]{40,})$/i);

        if (!match) {
            return res.status(401).json({ error: { message: 'A valid Bearer token is required.' } });
        }

        const token = match[1];
        const authenticated = await authenticateToken(token);

        if (!authenticated || !authenticated.user.github_id) {
            return res.status(401).json({ error: { message: 'The session is invalid. Sign in with GitHub again.' } });
        }

        req.user = authenticated.user;
        req.authSession = authenticated.session;
        req.authToken = token;

        await DB.table('auth_tokens')
            .where('id', authenticated.session.id)
            .update({ last_used_at: new Date().toISOString().slice(0, 19).replace('T', ' ') });

        return next();
    } catch (error) {
        return next(error);
    }
}
