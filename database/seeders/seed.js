import 'dotenv/config';
import { Database, DB } from 'schemakit';
import bcrypt from 'bcryptjs';
import config from '../../schemakit.config.js';

function requiredEnv(name, fallback) {
    const value = process.env[name] ?? fallback;

    if (!value) {
        throw new Error(`${name} is required.`);
    }

    return value;
}

function mysqlDateTime(date) {
    return date.toISOString().slice(0, 19).replace('T', ' ');
}

async function seed() {
    const name = requiredEnv('SEED_USER_NAME', 'Rencala Demo').trim();
    const email = requiredEnv('SEED_USER_EMAIL', 'demo@rencala.local').trim().toLowerCase();
    const password = requiredEnv('SEED_USER_PASSWORD');

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 190) {
        throw new Error('SEED_USER_EMAIL must be a valid email address (max 190 characters).');
    }

    const passwordBytes = Buffer.byteLength(password, 'utf8');

    if (passwordBytes < 12 || passwordBytes > 72) {
        throw new Error('SEED_USER_PASSWORD must contain 12 to 72 UTF-8 bytes.');
    }

    const rounds = Number(process.env.BCRYPT_ROUNDS ?? 12);

    if (!Number.isSafeInteger(rounds) || rounds < 10 || rounds > 14) {
        throw new Error('BCRYPT_ROUNDS must be an integer between 10 and 14.');
    }

    await Database.connect(config.database);

    const passwordHash = await bcrypt.hash(password, rounds);
    let user = await DB.table('users').where('email', email).first();

    if (user) {
        await DB.table('users')
            .where('id', user.id)
            .update({ name, password_hash: passwordHash });
        console.log(`Updated demo account: ${email}`);
    } else {
        const result = await DB.table('users').insert({
            name,
            email,
            password_hash: passwordHash,
        });
        user = { id: result.insertId };
        console.log(`Created demo account: ${email}`);
    }

    const tomorrow = new Date();
    tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
    tomorrow.setUTCHours(9, 0, 0, 0);

    const meetingStarts = mysqlDateTime(tomorrow);
    const meetingEnds = mysqlDateTime(new Date(tomorrow.getTime() + 60 * 60 * 1000));

    let schedule = await DB.table('schedules')
        .where('user_id', user.id)
        .where('title', 'Rencala demo planning')
        .first();

    if (!schedule) {
        const result = await DB.table('schedules').insert({
            user_id: user.id,
            title: 'Rencala demo planning',
            description: 'A sample schedule created by the development seeder.',
            starts_at: meetingStarts,
            ends_at: meetingEnds,
            all_day: false,
            location: 'Workspace',
        });

        schedule = { id: result.insertId };
        console.log('Created sample schedule.');
    }

    const samples = [
        {
            title: 'Review weekly priorities',
            description: 'Organize the most important tasks for the week.',
            priority: 'high',
            due_at: meetingStarts,
        },
        {
            title: 'Try the Rencala task API',
            description: 'Create, update, complete, and reopen a task.',
            priority: 'medium',
            due_at: meetingEnds,
        },
    ];

    for (const sample of samples) {
        const exists = await DB.table('tasks')
            .where('user_id', user.id)
            .where('title', sample.title)
            .first();

        if (!exists) {
            await DB.table('tasks').insert({
                ...sample,
                user_id: user.id,
                status: 'todo',
                schedule_id: schedule.id,
            });

            console.log(`Created sample task: ${sample.title}`);
        }
    }

    console.log('Seeder completed. Log in with SEED_USER_EMAIL and SEED_USER_PASSWORD.');
}

seed()
    .catch(error => {
        console.error('Seeder failed:', error.message);
        process.exitCode = 1;
    })
    .finally(async () => {
        if (Database.isConnected()) {
            await Database.close();
        }
    });
