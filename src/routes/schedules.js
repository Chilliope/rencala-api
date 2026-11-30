import { Router } from 'express';
import { DB } from 'schemakit';
import {
    assertDateRange,
    assertNoUnknownFields,
    assertObjectBody,
    asyncHandler,
    httpError,
    parseDateTime,
    parsePositiveInteger,
    validateBoolean,
    validateString,
} from '../utils/http.js';

const router = Router();

const SCHEDULE_FIELDS = [
    'title',
    'description',
    'starts_at',
    'ends_at',
    'all_day',
    'location',
];

function validateSchedulePayload(body, { partial = false } = {}) {
    assertObjectBody(body);
    assertNoUnknownFields(body, SCHEDULE_FIELDS);

    const data = {};

    if (!partial || Object.hasOwn(body, 'title')) {
        data.title = validateString(body.title, 'title', 150);
    }

    if (Object.hasOwn(body, 'description')) {
        data.description = body.description === null
            ? null
            : validateString(body.description, 'description', 20000);
    }

    if (!partial || Object.hasOwn(body, 'starts_at')) {
        data.starts_at = parseDateTime(body.starts_at, 'starts_at');
    }

    if (!partial || Object.hasOwn(body, 'ends_at')) {
        data.ends_at = parseDateTime(body.ends_at, 'ends_at');
    }

    if (Object.hasOwn(body, 'all_day')) {
        data.all_day = validateBoolean(body.all_day, 'all_day');
    } else if (!partial) {
        data.all_day = false;
    }

    if (Object.hasOwn(body, 'location')) {
        data.location = body.location === null
            ? null
            : validateString(body.location, 'location', 180);
    } else if (!partial) {
        data.location = null;
    }

    if (partial && Object.keys(data).length === 0) {
        throw httpError(400, 'Provide at least one field to update.');
    }

    return data;
}

function toComparableDate(value) {
    return value instanceof Date ? value : new Date(value);
}

// GET /api/v1/schedules
router.get('/', asyncHandler(async (req, res) => {
    const page = parsePositiveInteger(req.query.page, 'page', 1);
    const perPage = parsePositiveInteger(req.query.per_page, 'per_page', 20);

    if (perPage > 100) {
        throw httpError(400, 'per_page must not exceed 100.');
    }

    const query = DB.table('schedules');

    if (req.query.from !== undefined) {
        query.where('starts_at', '>=', parseDateTime(req.query.from, 'from'));
    }

    if (req.query.to !== undefined) {
        query.where('starts_at', '<=', parseDateTime(req.query.to, 'to'));
    }

    if (req.query.all_day !== undefined) {
        if (!['true', 'false'].includes(req.query.all_day)) {
            throw httpError(400, 'all_day must be true or false.');
        }

        query.where('all_day', req.query.all_day === 'true' ? 1 : 0);
    }

    if (req.query.q !== undefined) {
        const search = validateString(req.query.q, 'q', 100);
        query.whereLike('title', `%${search}%`);
    }

    const result = await query
        .orderBy('starts_at', 'ASC')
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

// POST /api/v1/schedules
router.post('/', asyncHandler(async (req, res) => {
    const data = validateSchedulePayload(req.body);
    assertDateRange(data.starts_at, data.ends_at);

    const result = await DB.table('schedules').insert(data);
    const schedule = await DB.table('schedules')
        .where('id', result.insertId)
        .first();

    res.status(201).json({ data: schedule });
}));

// GET /api/v1/schedules/:id
router.get('/:id', asyncHandler(async (req, res) => {
    const id = parsePositiveInteger(req.params.id, 'id');
    const schedule = await DB.table('schedules').where('id', id).first();

    if (!schedule) throw httpError(404, 'Schedule not found.');

    res.json({ data: schedule });
}));

// PATCH /api/v1/schedules/:id
router.patch('/:id', asyncHandler(async (req, res) => {
    const id = parsePositiveInteger(req.params.id, 'id');
    const existing = await DB.table('schedules').where('id', id).first();

    if (!existing) throw httpError(404, 'Schedule not found.');

    const data = validateSchedulePayload(req.body, { partial: true });
    const startsAt = data.starts_at ?? existing.starts_at;
    const endsAt = data.ends_at ?? existing.ends_at;

    assertDateRange(
        toComparableDate(startsAt).toISOString(),
        toComparableDate(endsAt).toISOString()
    );

    await DB.table('schedules').where('id', id).update(data);
    const schedule = await DB.table('schedules').where('id', id).first();

    res.json({ data: schedule });
}));

// DELETE /api/v1/schedules/:id
// Tasks linked to this schedule are retained; their schedule_id is set to NULL.
router.delete('/:id', asyncHandler(async (req, res) => {
    const id = parsePositiveInteger(req.params.id, 'id');
    const existing = await DB.table('schedules').where('id', id).first();

    if (!existing) throw httpError(404, 'Schedule not found.');

    await DB.table('schedules').where('id', id).delete();
    res.status(204).end();
}));

export default router;
