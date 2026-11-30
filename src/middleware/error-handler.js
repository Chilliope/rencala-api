export function notFoundHandler(req, res) {
    res.status(404).json({
        error: {
            message: `Route not found: ${req.method} ${req.originalUrl}`,
        },
    });
}

export function errorHandler(error, req, res, next) {
    if (res.headersSent) {
        return next(error);
    }

    let statusCode = error.statusCode ?? error.status ?? 500;
    let message = error.message ?? 'Internal server error.';

    if (error.code === 'ER_DUP_ENTRY') {
        statusCode = 409;
        message = 'A record with the same unique value already exists.';
    } else if (
        error.code === 'ER_NO_REFERENCED_ROW_2' ||
        error.code === 'ER_ROW_IS_REFERENCED_2'
    ) {
        statusCode = 409;
        message = 'The requested relationship conflicts with existing records.';
    } else if (statusCode >= 500) {
        message = 'Internal server error.';
    }

    // Log server errors in every environment, but never include query parameters
    // because OAuth callbacks contain short-lived authorization codes and state.
    console.error(`[API ${statusCode}] ${req.method} ${req.path}: ${error.message}`);
    if (process.env.NODE_ENV !== 'production' && error.stack) {
        console.error(error.stack);
    }

    res.status(statusCode).json({
        error: { message },
    });
}
