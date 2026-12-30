import { Router } from 'express';
import { DB, Database } from 'schemakit';
import { asyncHandler, assertObjectBody, httpError, parsePositiveInteger, validateString } from '../utils/http.js';
import { notifyNewMessage } from '../services/mailer.js';

const router = Router();

function pairKey(first, second) {
    const ids = [String(first), String(second)].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
    return ids[0] + ':' + ids[1];
}

async function getFriend(friendId, userId) {
    const key = pairKey(userId, friendId);
    const friendship = await DB.table('friend_requests')
        .where('pair_key', key)
        .where('status', 'accepted')
        .first();

    if (!friendship) throw httpError(403, 'You can only chat with an accepted friend.');
    return key;
}

async function getConversation(key) {
    const conversation = await DB.table('chat_conversations').where('pair_key', key).first();
    if (!conversation) throw httpError(404, 'Conversation not found.');
    return conversation;
}

router.get('/', asyncHandler(async (req, res) => {
    const conversations = await Database.query(
        `SELECT c.id AS conversation_id, u.id AS friend_id, u.name, u.github_username, u.avatar_url,
            (SELECT m.body FROM chat_messages m WHERE m.conversation_id = c.id ORDER BY m.id DESC LIMIT 1) AS last_message,
            (SELECT DATE_FORMAT(m.created_at, '%Y-%m-%dT%H:%i:%s.000Z') FROM chat_messages m WHERE m.conversation_id = c.id ORDER BY m.id DESC LIMIT 1) AS last_message_at,
            (SELECT COUNT(*) FROM chat_messages m WHERE m.conversation_id = c.id AND m.sender_id <> ? AND m.read_at IS NULL) AS unread_count
         FROM chat_conversations c
         JOIN users u ON u.id = CASE WHEN c.user_low_id = ? THEN c.user_high_id ELSE c.user_low_id END
         WHERE c.user_low_id = ? OR c.user_high_id = ?
         ORDER BY last_message_at DESC, c.updated_at DESC`,
        [req.user.id, req.user.id, req.user.id, req.user.id]
    );
    res.json({ data: conversations });
}));

router.get('/:friendId/messages', asyncHandler(async (req, res) => {
    const friendId = parsePositiveInteger(req.params.friendId, 'friendId');
    const key = await getFriend(friendId, req.user.id);
    const conversation = await getConversation(key);
    const afterId = req.query.after ? parsePositiveInteger(req.query.after, 'after') : 0;
    const limit = req.query.limit ? parsePositiveInteger(req.query.limit, 'limit') : 50;
    if (limit > 100) throw httpError(422, 'limit must not exceed 100.');

    const readResult = await Database.execute(
        'UPDATE chat_messages SET read_at = UTC_TIMESTAMP() WHERE conversation_id = ? AND sender_id = ? AND read_at IS NULL',
        [conversation.id, friendId]
    );

    const messages = await Database.query(
        `SELECT m.id, m.conversation_id, m.sender_id, m.body,
            DATE_FORMAT(m.read_at, '%Y-%m-%dT%H:%i:%s.000Z') AS read_at,
            DATE_FORMAT(m.created_at, '%Y-%m-%dT%H:%i:%s.000Z') AS created_at,
            DATE_FORMAT(m.updated_at, '%Y-%m-%dT%H:%i:%s.000Z') AS updated_at,
            u.name AS sender_name, u.avatar_url AS sender_avatar
         FROM chat_messages m
         JOIN users u ON u.id = m.sender_id
         WHERE m.conversation_id = ? AND m.id > ?
         ORDER BY m.id ASC
         LIMIT ?`,
        [conversation.id, afterId, limit]
    );

    res.json({
        data: messages,
        conversation_id: conversation.id,
        read_count: readResult.affectedRows ?? 0,
    });
}));

router.post('/:friendId/messages', asyncHandler(async (req, res) => {
    const friendId = parsePositiveInteger(req.params.friendId, 'friendId');
    const key = await getFriend(friendId, req.user.id);
    assertObjectBody(req.body);
    const body = validateString(req.body.body, 'body', 4000);
    if (body.length > 4000) throw httpError(422, 'Message must not exceed 4000 characters.');

    const conversation = await getConversation(key);
    const result = await Database.execute(
        'INSERT INTO chat_messages (conversation_id, sender_id, body, created_at, updated_at) VALUES (?, ?, ?, UTC_TIMESTAMP(), UTC_TIMESTAMP())',
        [conversation.id, req.user.id, body]
    );

    await DB.table('chat_conversations').where('id', conversation.id).update({
        updated_at: new Date().toISOString().slice(0, 19).replace('T', ' '),
    });

    const [message] = await Database.query(
        `SELECT m.id, m.conversation_id, m.sender_id, m.body,
            DATE_FORMAT(m.read_at, '%Y-%m-%dT%H:%i:%s.000Z') AS read_at,
            DATE_FORMAT(m.created_at, '%Y-%m-%dT%H:%i:%s.000Z') AS created_at,
            DATE_FORMAT(m.updated_at, '%Y-%m-%dT%H:%i:%s.000Z') AS updated_at,
            u.name AS sender_name, u.avatar_url AS sender_avatar
         FROM chat_messages m JOIN users u ON u.id = m.sender_id
         WHERE m.id = ? LIMIT 1`,
        [result.insertId]
    );

    const [recipient] = await Database.query(
        'SELECT id, name, email_notifications_enabled, notification_email, notification_email_verified_at FROM users WHERE id = ? LIMIT 1',
        [friendId]
    );
    await notifyNewMessage(recipient, { name: req.user.name }, body.slice(0, 240));

    res.status(201).json({ data: message });
}));

export default router;
