export async function up(Schema) {
    const states = Schema.create('github_oauth_states', table => {
        table.id();
        table.string('state_hash', 64).notNullable().unique();
        table.dateTime('expires_at').notNullable();
        table.timestamps();
    });

    const tickets = Schema.create('oauth_login_tickets', table => {
        table.id();
        table.bigInteger('user_id').unsigned().notNullable();
        table.string('ticket_hash', 64).notNullable().unique();
        table.dateTime('expires_at').notNullable();
        table.timestamps();

        table.foreign('user_id')
            .references('id')
            .on('users')
            .onDelete('CASCADE')
            .onUpdate('CASCADE');
    });

    return [states, tickets];
}

export async function down(Schema) {
    return [
        Schema.drop('oauth_login_tickets'),
        Schema.drop('github_oauth_states'),
    ];
}
