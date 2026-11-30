export async function up(Schema) {
    const users = Schema.create('users', table => {
        table.id();
        table.string('name', 100).notNullable();
        table.string('email', 190).notNullable().unique();
        table.string('password_hash', 255).notNullable();
        table.timestamps();
    });

    const authTokens = Schema.create('auth_tokens', table => {
        table.id();
        table.bigInteger('user_id').unsigned().notNullable();
        table.string('token_hash', 64).notNullable().unique();
        table.dateTime('expires_at').notNullable();
        table.dateTime('last_used_at').nullable();
        table.timestamps();

        table.foreign('user_id')
            .references('id')
            .on('users')
            .onDelete('CASCADE')
            .onUpdate('CASCADE');
    });

    return [users, authTokens];
}

export async function down(Schema) {
    return [
        Schema.drop('auth_tokens'),
        Schema.drop('users'),
    ];
}
