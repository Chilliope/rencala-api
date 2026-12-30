export async function up(Schema) {
    // Repair installations where chat_messages was created before message
    // timestamps/read receipts were added to the canonical migration.
    const [columns] = await Schema.query('SHOW COLUMNS FROM `chat_messages`');
    const existing = new Set(columns.map(column => column.Field));
    const changes = [];

    if (!existing.has('read_at')) {
        changes.push('ADD COLUMN `read_at` DATETIME NULL');
    }

    if (!existing.has('created_at')) {
        changes.push('ADD COLUMN `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP');
    }

    if (!existing.has('updated_at')) {
        changes.push('ADD COLUMN `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP');
    }

    if (changes.length > 0) {
        await Schema.query(`ALTER TABLE \`chat_messages\` ${changes.join(', ')}`);
    }
}

export async function down(Schema) {
    // Keep compatibility columns in place: removing them would break API
    // versions that depend on read receipts and message timestamps.
    return [];
}
