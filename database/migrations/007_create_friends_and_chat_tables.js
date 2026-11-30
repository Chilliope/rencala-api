export async function up(Schema) {
    const friendRequests = Schema.create('friend_requests', table => {
        table.id();
        table.bigInteger('sender_id').unsigned().notNullable();
        table.bigInteger('recipient_id').unsigned().notNullable();
        table.string('pair_key', 50).notNullable().unique();
        table.string('status', 20).notNullable().default('pending');
        table.dateTime('responded_at').nullable();
        table.timestamps();

        table.foreign('sender_id')
            .references('id')
            .on('users')
            .onDelete('CASCADE')
            .onUpdate('CASCADE');

        table.foreign('recipient_id')
            .references('id')
            .on('users')
            .onDelete('CASCADE')
            .onUpdate('CASCADE');
    });

    const conversations = Schema.create('chat_conversations', table => {
        table.id();
        table.bigInteger('user_low_id').unsigned().notNullable();
        table.bigInteger('user_high_id').unsigned().notNullable();
        table.string('pair_key', 50).notNullable().unique();
        table.timestamps();

        table.foreign('user_low_id')
            .references('id')
            .on('users')
            .onDelete('CASCADE')
            .onUpdate('CASCADE');

        table.foreign('user_high_id')
            .references('id')
            .on('users')
            .onDelete('CASCADE')
            .onUpdate('CASCADE');
    });

    const messages = Schema.create('chat_messages', table => {
        table.id();
        table.bigInteger('conversation_id').unsigned().notNullable();
        table.bigInteger('sender_id').unsigned().notNullable();
        table.text('body').notNullable();
        table.dateTime('read_at').nullable();
        table.timestamps();

        table.foreign('conversation_id')
            .references('id')
            .on('chat_conversations')
            .onDelete('CASCADE')
            .onUpdate('CASCADE');

        table.foreign('sender_id')
            .references('id')
            .on('users')
            .onDelete('CASCADE')
            .onUpdate('CASCADE');
    });

    return [friendRequests, conversations, messages];
}

export async function down(Schema) {
    return [
        Schema.drop('chat_messages'),
        Schema.drop('chat_conversations'),
        Schema.drop('friend_requests'),
    ];
}
