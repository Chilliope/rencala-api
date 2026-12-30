import 'dotenv/config';
import app from './app.js';
import { Database } from 'schemakit';
import config from '../schemakit.config.js';

const PORT = Number(process.env.PORT ?? 3000);

async function startServer() {
    if (!Number.isSafeInteger(PORT) || PORT < 1 || PORT > 65535) {
        throw new Error('PORT must be a valid TCP port.');
    }

    if (!config.database.user || !config.database.database) {
        throw new Error('DB_USER and DB_NAME must be configured in the .env file.');
    }

    await Database.connect(config.database);

    // TIMESTAMP columns are converted using the MySQL session timezone.
    // Initialize every pooled connection as UTC, not just the first one.
    const connectionCount = Math.max(1, config.database.connectionLimit ?? 10);
    await Promise.all(Array.from({ length: connectionCount }, async () => {
        const connection = await Database.pool.getConnection();
        try {
            await connection.query("SET time_zone = '+00:00'");
        } finally {
            connection.release();
        }
    }));

    const server = app.listen(PORT, () => {
        console.log(`Rencala API listening on port ${PORT}`);
    });

    let shuttingDown = false;

    async function shutdown(signal) {
        if (shuttingDown) return;
        shuttingDown = true;

        console.log(`${signal} received. Closing server...`);

        server.close(async error => {
            try {
                if (Database.isConnected()) {
                    await Database.close();
                }
            } catch (closeError) {
                console.error('Failed to close database pool:', closeError.message);
                process.exitCode = 1;
            }

            if (error) {
                console.error('HTTP server shutdown failed:', error.message);
                process.exitCode = 1;
            }

            console.log('Rencala API stopped.');
        });
    }

    process.once('SIGINT', () => shutdown('SIGINT'));
    process.once('SIGTERM', () => shutdown('SIGTERM'));
}

startServer().catch(async error => {
    console.error('Could not start Rencala API:', error.message);

    if (Database.isConnected()) {
        await Database.close();
    }

    process.exitCode = 1;
});
