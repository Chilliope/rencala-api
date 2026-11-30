import { Router } from 'express';
import { DB } from 'schemakit';
import {
    assertNoUnknownFields,
    assertObjectBody,
    asyncHandler,
    httpError,
    parseDateTime,
    parsePositiveInteger,
    validateEnum,
    validateNullableId,
    validateString,
} from '../utils/http.js';

const router = Router();

const TASK_STATUSES = ['todo', 'in_progress', 'completed', 'cancelled'];
const TASK_PRIORITIES = ['low', 'medium', 'high', 'urgent'];
const TASK_FIELDS = [
    'title',
    'description',
    'status',
    'priority',
    'due_at',
    'schedule_id',
];

function validateTaskPayload(body, { partial = false } = {}) {
    assertObjectBody(body);
    assertNoUnknownFields(body, TASK_FIELDS);

    const data = {};

    if (!partial || Object.hasOwn(body, 'title')) {
        data.title = validateString(body.title, 'title', 150);
    }

    if (Object.hasOwn(body, 'description')) {
        data.description = body.description === null
            ? null
            : validateString(body.description, 'description', 20000);
    }

    if (Object.hasOwn(body, 'status')) {
        data.status = validateEnum(body.status, 'status', TASK_STATUSES);
    } else if (!partial) {
        data.status = 'todo';
    }

    if (Object.hasOwn(body, 'priority')) {
        data.priority = validateEnum(body.priority, 'priority', TASK_PRIORITIES);
    } else if (!partial) {
        data.priority = 'medium';
    }

    if (Object.hasOwn(body, 'due_at')) {
        data.due_at = parseDateTime(body.due_at, 'due_at', { nullable: true });
    }

    if (Object.hasOwn(body, 'schedule_id')) {
        data.schedule_id = validateNullableId(body.schedule_id, 'schedule_id');
    } else if (!partial) {
        data.schedule_id = null;
    }

    if (partial && Object.keys(data).length === 0) {
        throw httpError(400, 'Provide at least one field to update.');
    }

    return data;
}

async function ensureScheduleExists(scheduleId, userId) {
    if (scheduleId === null || scheduleId === undefined) return;

    const schedule = await DB.table('schedules')
        .select('id')
        .where('id', scheduleId)
        .where('user_id', userId)
        .first();

    if (!schedule) {
        throw httpError(400, 'schedule_id does not reference one of your schedules.');
    }
}

function currentMysqlDateTime() {
    return new Date().toISOString().slice(0, 19).replace('T', ' ');
}

async function findOwnedTask(id, userId) {
    const task = await DB.table('tasks')
        .where('id', id)
        .where('user_id', userId)
        .first();

    if (!task) throw httpError(404, 'Task not found.');

    return task;
}

// GET /api/v1/tasks
router.get('/', asyncHandler(async (req, res) => {
    const page = parsePositiveInteger(req.query.page, 'page', 1);
    const perPage = parsePositiveInteger(req.query.per_page, 'per_page', 20);

    if (perPage > 100) {
        throw httpError(400, 'per_page must not exceed 100.');
    }

    const query = DB.table('tasks').where('user_id', req.user.id);

    if (req.query.status !== undefined) {
        query.where('status', validateEnum(req.query.status, 'status', TASK_STATUSES));
    }

    if (req.query.priority !== undefined) {
        query.where('priority', validateEnum(req.query.priority, 'priority', TASK_PRIORITIES));
    }

    if (req.query.schedule_id === 'unassigned') {
        query.whereNull('schedule_id');
    } else if (req.query.schedule_id !== undefined) {
        query.where(
            'schedule_id',
            validateNullableId(req.query.schedule_id, 'schedule_id')
        );
    }

    if (req.query.q !== undefined) {
        const search = validateString(req.query.q, 'q', 100);
        query.whereLike('title', `%${search}%`);
    }

    if (req.query.due_after !== undefined) {
        query.where('due_at', '>=', parseDateTime(req.query.due_after, 'due_after'));
    }

    if (req.query.due_before !== undefined) {
        query.where('due_at', '<=', parseDateTime(req.query.due_before, 'due_before'));
    }

    const result = await query
        .orderBy('created_at', 'DESC')
        .paginate(perPage, page);

    res.json({
        data: result.data,
        pagination: {
            total: result.total,
            per_page: result.per_page,
            current_page: result.current_page,
            last_page: result.last_page,
            from: result.from,
            to: result.to,
        },
    });
}));

// POST /api/v1/tasks
router.post('/', asyncHandler(async (req, res) => {
    const data = validateTaskPayload(req.body);
    await ensureScheduleExists(data.schedule_id, req.user.id);

    data.user_id = req.user.id;

    if (data.status === 'completed') {
        data.completed_at = currentMysqlDateTime();
    }

    const result = await DB.table('tasks').insert(data);
    const task = await DB.table('tasks')
        .where('id', result.insertId)
        .where('user_id', req.user.id)
        .first();

    res.status(201).json({ data: task });
}));

// GET /api/v1/tasks/:id
router.get('/:id', asyncHandler(async (req, res) => {
    const id = parsePositiveInteger(req.params.id, 'id');
    const task = await findOwnedTask(id, req.user.id);

    res.json({ data: task });
}));

// PATCH /api/v1/tasks/:id
router.patch('/:id', asyncHandler(async (req, res) => {
    const id = parsePositiveInteger(req.params.id, 'id');
    const existing = await findOwnedTask(id, req.user.id);
    const data = validateTaskPayload(req.body, { partial: true });

    if (Object.hasOwn(data, 'schedule_id')) {
        await ensureScheduleExists(data.schedule_id, req.user.id);
    }

    if (data.status === 'completed') {
        data.completed_at = existing.completed_at ?? currentMysqlDateTime();
    } else if (data.status !== undefined) {
        data.completed_at = null;
    }

    await DB.table('tasks')
        .where('id', id)
        .where('user_id', req.user.id)
        .update(data);

    const task = await findOwnedTask(id, req.user.id);
    res.json({ data: task });
}));

// POST /api/v1/tasks/:id/complete
router.post('/:id/complete', asyncHandler(async (req, res) => {
    const id = parsePositiveInteger(req.params.id, 'id');
    await findOwnedTask(id, req.user.id);

    await DB.table('tasks')
        .where('id', id)
        .where('user_id', req.user.id)
        .update({
            status: 'completed',
            completed_at: currentMysqlDateTime(),
        });

    const task = await findOwnedTask(id, req.user.id);
    res.json({ data: task });
}));

// POST /api/v1/tasks/:id/reopen
router.post('/:id/reopen', asyncHandler(async (req, res) => {
    const id = parsePositiveInteger(req.params.id, 'id');
    await findOwnedTask(id, req.user.id);

    await DB.table('tasks')
        .where('id', id)
        .where('user_id', req.user.id)
        .update({
            status: 'todo',
            completed_at: null,
        });

    const task = await findOwnedTask(id, req.user.id);
    res.json({ data: task });
}));

// DELETE /api/v1/tasks/:id
router.delete('/:id', asyncHandler(async (req, res) => {
    const id = parsePositiveInteger(req.params.id, 'id');
    await findOwnedTask(id, req.user.id);

    await DB.table('tasks')
        .where('id', id)
        .where('user_id', req.user.id)
        .delete();

    res.status(204).end();
}));

export default router;
