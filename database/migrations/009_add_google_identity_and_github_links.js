export async function up(Schema) {
    const users = Schema.table('users', table => {
        table.string('google_id', 255).nullable().unique();
        table.string('google_picture_url', 500).nullable();
        table.string('github_avatar_url', 500).nullable();
    });

    const googleStates = Schema.create('google_oauth_states', table => {
        table.id();
        table.string('state_hash', 64).notNullable().unique();
        table.dateTime('expires_at').notNullable();
        table.timestamps();
    });

    const githubLinkStates = Schema.create('github_link_states', table => {
        table.id();
        table.bigInteger('user_id').unsigned().notNullable();
        table.string('state_hash', 64).notNullable().unique();
        table.dateTime('expires_at').notNullable();
        table.timestamps();

        table.foreign('user_id')
            .references('id')
            .on('users')
            .onDelete('CASCADE')
            .onUpdate('CASCADE');
    });

    return [
        users,
        'UPDATE `users` SET `github_avatar_url` = `avatar_url` WHERE `github_id` IS NOT NULL AND `github_avatar_url` IS NULL AND `avatar_url` IS NOT NULL',
        googleStates,
        githubLinkStates,
    ];
}

export async function down(Schema) {
    return [
        Schema.drop('github_link_states'),
        Schema.drop('google_oauth_states'),
        Schema.table('users', table => {
            table.dropColumn('github_avatar_url');
            table.dropColumn('google_picture_url');
            table.dropColumn('google_id');
        }),
    ];
}
