import express from 'express';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import apiRouter from './routes/index.js';
import { asyncHandler } from './utils/http.js';
import { errorHandler, notFoundHandler } from './middleware/error-handler.js';
import { Database } from 'schemakit';

const app = express();

app.disable('x-powered-by');
app.use(helmet());
app.use(express.json({ limit: '1mb' }));

const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 20,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: {
        error: {
            message: 'Too many authentication attempts. Try again later.',
        },
    },
});

app.get('/health', asyncHandler(async (req, res) => {
    await Database.query('SELECT 1 AS ok');

    res.json({
        status: 'ok',
        database: 'connected',
        service: 'rencala-api',
    });
}));

app.use('/api/v1/auth', authLimiter);
app.use('/api/v1', apiRouter);

app.use(notFoundHandler);
app.use(errorHandler);

export default app;
