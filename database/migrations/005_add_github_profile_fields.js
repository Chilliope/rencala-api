export async function up(Schema) {
    return Schema.table('users', table => {
        table.bigInteger('github_id').unsigned().nullable().unique();
        table.string('github_username', 39).nullable();
        table.string('avatar_url', 500).nullable();
        table.string('notification_email', 190).nullable();
        table.boolean('email_notifications_enabled').notNullable().default(false);
    });
}

export async function down(Schema) {
    return Schema.table('users', table => {
        table.dropColumn('email_notifications_enabled');
        table.dropColumn('notification_email');
        table.dropColumn('avatar_url');
        table.dropColumn('github_username');
        table.dropColumn('github_id');
    });
}
