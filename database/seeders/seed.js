import 'dotenv/config';
import { Database, DB } from 'schemakit';
import config from '../../schemakit.config.js';

function mysqlDateTime(date) {
    return date.toISOString().slice(0, 19).replace('T', ' ');
}

async function seed() {
    const githubUsername = process.env.SEED_GITHUB_USERNAME?.trim();

    if (!githubUsername) {
        throw new Error('Set SEED_GITHUB_USERNAME to an existing GitHub-linked Rencala account first.');
    }

    await Database.connect(config.database);

    const user = await DB.table('users')
        .where('github_username', githubUsername)
        .first();

    if (!user) {
        throw new Error('No GitHub-linked account found for SEED_GITHUB_USERNAME. Sign in with GitHub first.');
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

    console.log(`Seeder completed for GitHub account @${githubUsername}.`);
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
