export function httpError(statusCode, message) {
    const error = new Error(message);
    error.statusCode = statusCode;
    return error;
}

export function asyncHandler(handler) {
    return (req, res, next) => {
        Promise.resolve(handler(req, res, next)).catch(next);
    };
}

export function parsePositiveInteger(value, field, fallback) {
    if (value === undefined) return fallback;

    const parsed = Number(value);

    if (!Number.isSafeInteger(parsed) || parsed < 1) {
        throw httpError(400, `${field} must be a positive integer.`);
    }

    return parsed;
}

export function parseDateTime(value, field, { nullable = false } = {}) {
    if (value === null && nullable) return null;

    if (typeof value !== 'string' || value.trim() === '') {
        throw httpError(400, `${field} must be a valid ISO 8601 datetime.`);
    }

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
        throw httpError(400, `${field} must be a valid ISO 8601 datetime.`);
    }

    // Store date/time values as UTC in MySQL DATETIME format.
    return date.toISOString().slice(0, 19).replace('T', ' ');
}

export function assertObjectBody(body) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw httpError(400, 'Request body must be a JSON object.');
    }
}

export function assertNoUnknownFields(body, allowedFields) {
    const unknown = Object.keys(body).filter(key => !allowedFields.includes(key));

    if (unknown.length > 0) {
        throw httpError(400, `Unknown field(s): ${unknown.join(', ')}.`);
    }
}

export function validateString(value, field, maxLength, { nullable = false } = {}) {
    if (value === null && nullable) return null;

    if (typeof value !== 'string' || value.trim() === '') {
        throw httpError(400, `${field} must be a non-empty string.`);
    }

    const normalized = value.trim();

    if (normalized.length > maxLength) {
        throw httpError(400, `${field} must not exceed ${maxLength} characters.`);
    }

    return normalized;
}

export function validateEnum(value, field, allowedValues) {
    if (!allowedValues.includes(value)) {
        throw httpError(400, `${field} must be one of: ${allowedValues.join(', ')}.`);
    }

    return value;
}

export function validateBoolean(value, field) {
    if (typeof value !== 'boolean') {
        throw httpError(400, `${field} must be a boolean.`);
    }

    return value;
}

export function validateNullableId(value, field) {
    if (value === null) return null;

    const parsed = Number(value);

    if (!Number.isSafeInteger(parsed) || parsed < 1) {
        throw httpError(400, `${field} must be a positive integer or null.`);
    }

    return parsed;
}

export function assertDateRange(startsAt, endsAt) {
    const start = new Date(startsAt);
    const end = new Date(endsAt);

    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
        throw httpError(400, 'ends_at must be later than starts_at.');
    }
}
