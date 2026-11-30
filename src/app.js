import express from 'express';
import helmet from 'helmet';
import apiRouter from './routes/index.js';
import { asyncHandler } from './utils/http.js';
import { errorHandler, notFoundHandler } from './middleware/error-handler.js';
import { Database } from 'schemakit';

const app = express();

app.disable('x-powered-by');
app.use(helmet());
app.use(express.json({ limit: '1mb' }));

app.get('/health', asyncHandler(async (req, res) => {
    await Database.query('SELECT 1 AS ok');

    res.json({
        status: 'ok',
        database: 'connected',
        service: 'rencala-api',
    });
}));

app.use('/api/v1', apiRouter);

app.use(notFoundHandler);
app.use(errorHandler);

export default app;
