import { Router } from 'express';
import { DB, Database } from 'schemakit';
import { asyncHandler, assertObjectBody, httpError, parsePositiveInteger, validateString } from '../utils/http.js';
import { notifyFriendRequest } from '../services/mailer.js';

const router = Router();

function pairKey(first, second) {
    const ids = [String(first), String(second)].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
    return ids[0] + ':' + ids[1];
}

async function getPublicUser(id) {
    const [user] = await Database.query(
        'SELECT id, name, github_username, avatar_url, email_notifications_enabled, notification_email, notification_email_verified_at FROM users WHERE id = ? LIMIT 1',
        [id]
    );
    return user ?? null;
}

async function ensureConversation(key, first, second) {
    let conversation = await DB.table('chat_conversations').where('pair_key', key).first();
    if (!conversation) {
        const low = Number(first) < Number(second) ? first : second;
        const high = Number(first) < Number(second) ? second : first;
        try {
            const result = await DB.table('chat_conversations').insert({
                user_low_id: low,
                user_high_id: high,
                pair_key: key,
            });
            conversation = { id: result.insertId, pair_key: key };
        } catch (error) {
            if (error.code !== 'ER_DUP_ENTRY') throw error;
            conversation = await DB.table('chat_conversations').where('pair_key', key).first();
        }
    }
    return conversation;
}

router.get('/search', asyncHandler(async (req, res) => {
    const q = validateString(req.query.q, 'q', 50);
    if (q.length < 2) throw httpError(422, 'Search must contain at least 2 characters.');

    const users = await Database.query(
        `SELECT u.id, u.name, u.github_username, u.avatar_url,
            CASE
                WHEN fr.status = 'accepted' THEN 'friends'
                WHEN fr.status = 'pending' AND fr.sender_id = ? THEN 'outgoing'
                WHEN fr.status = 'pending' AND fr.recipient_id = ? THEN 'incoming'
                ELSE 'none'
            END AS relationship
         FROM users u
         LEFT JOIN friend_requests fr
            ON fr.pair_key = CONCAT(LEAST(u.id, ?), ':', GREATEST(u.id, ?))
         WHERE u.id <> ?
           AND (u.name LIKE ? OR u.github_username LIKE ?)
         ORDER BY u.name ASC
         LIMIT 20`,
        [req.user.id, req.user.id, req.user.id, req.user.id, req.user.id, '%' + q + '%', '%' + q + '%']
    );

    res.json({ data: users });
}));

router.get('/', asyncHandler(async (req, res) => {
    const friends = await Database.query(
        `SELECT u.id, u.name, u.github_username, u.avatar_url,
            fr.responded_at AS friends_since
         FROM friend_requests fr
         JOIN users u ON u.id = CASE WHEN fr.sender_id = ? THEN fr.recipient_id ELSE fr.sender_id END
         WHERE fr.status = 'accepted' AND (fr.sender_id = ? OR fr.recipient_id = ?)
         ORDER BY u.name ASC`,
        [req.user.id, req.user.id, req.user.id]
    );
    res.json({ data: friends });
}));

router.get('/requests', asyncHandler(async (req, res) => {
    const direction = req.query.direction ?? 'incoming';
    if (!['incoming', 'outgoing'].includes(direction)) {
        throw httpError(422, 'direction must be incoming or outgoing.');
    }
    const column = direction === 'incoming' ? 'recipient_id' : 'sender_id';
    const otherColumn = direction === 'incoming' ? 'sender_id' : 'recipient_id';
    const rows = await Database.query(
        `SELECT fr.id, fr.status, fr.created_at,
            u.id AS user_id, u.name, u.github_username, u.avatar_url
         FROM friend_requests fr
         JOIN users u ON u.id = fr.${otherColumn}
         WHERE fr.${column} = ? AND fr.status = 'pending'
         ORDER BY fr.created_at DESC`,
        [req.user.id]
    );
    res.json({ data: rows });
}));

router.post('/requests', asyncHandler(async (req, res) => {
    assertObjectBody(req.body);
    const recipientId = parsePositiveInteger(req.body.recipient_id, 'recipient_id');
    if (recipientId === Number(req.user.id)) throw httpError(422, 'You cannot add yourself as a friend.');

    const recipient = await getPublicUser(recipientId);
    if (!recipient) throw httpError(404, 'User not found.');

    const key = pairKey(req.user.id, recipientId);
    const current = await DB.table('friend_requests').where('pair_key', key).first();
    if (current?.status === 'accepted') throw httpError(409, 'You are already friends.');
    if (current?.status === 'pending') {
        throw httpError(409, current.sender_id === req.user.id ? 'Friend request already sent.' : 'This user has already sent you a request.');
    }

    if (current) {
        await DB.table('friend_requests').where('id', current.id).update({
            sender_id: req.user.id,
            recipient_id: recipientId,
            status: 'pending',
            responded_at: null,
        });
    } else {
        await DB.table('friend_requests').insert({
            sender_id: req.user.id,
            recipient_id: recipientId,
            pair_key: key,
            status: 'pending',
        });
    }

    await notifyFriendRequest(recipient, { name: req.user.name });
    res.status(201).json({ message: 'Friend request sent.' });
}));

router.post('/requests/:id/accept', asyncHandler(async (req, res) => {
    const id = parsePositiveInteger(req.params.id, 'id');
    const request = await DB.table('friend_requests')
        .where('id', id)
        .where('recipient_id', req.user.id)
        .where('status', 'pending')
        .first();

    if (!request) throw httpError(404, 'Incoming friend request not found.');

    await DB.table('friend_requests').where('id', id).update({
        status: 'accepted',
        responded_at: new Date().toISOString().slice(0, 19).replace('T', ' '),
    });

    await ensureConversation(request.pair_key, request.sender_id, request.recipient_id);
    res.json({ message: 'Friend request accepted. You can now chat.' });
}));

router.post('/requests/:id/reject', asyncHandler(async (req, res) => {
    const id = parsePositiveInteger(req.params.id, 'id');
    const request = await DB.table('friend_requests')
        .where('id', id)
        .where('recipient_id', req.user.id)
        .where('status', 'pending')
        .first();

    if (!request) throw httpError(404, 'Incoming friend request not found.');

    await DB.table('friend_requests').where('id', id).update({
        status: 'rejected',
        responded_at: new Date().toISOString().slice(0, 19).replace('T', ' '),
    });
    res.json({ message: 'Friend request declined.' });
}));

router.delete('/:friendId', asyncHandler(async (req, res) => {
    const friendId = parsePositiveInteger(req.params.friendId, 'friendId');
    const key = pairKey(req.user.id, friendId);
    const friendship = await DB.table('friend_requests')
        .where('pair_key', key)
        .where('status', 'accepted')
        .first();

    if (!friendship) throw httpError(404, 'Friend not found.');
    await DB.table('friend_requests').where('id', friendship.id).update({ status: 'removed' });
    await DB.table('chat_conversations').where('pair_key', key).delete();
    res.json({ message: 'Friend removed. The conversation has been deleted.' });
}));

export default router;
