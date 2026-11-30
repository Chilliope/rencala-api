export async function up(Schema) {
    const verificationTokens = Schema.create('notification_email_tokens', table => {
        table.id();
        table.bigInteger('user_id').unsigned().notNullable();
        table.string('token_hash', 64).notNullable().unique();
        table.dateTime('expires_at').notNullable();
        table.timestamps();

        table.foreign('user_id')
            .references('id')
            .on('users')
            .onDelete('CASCADE')
            .onUpdate('CASCADE');
    });

    return [
        'ALTER TABLE `users` MODIFY `email` VARCHAR(190) NULL, MODIFY `password_hash` VARCHAR(255) NULL;',
        Schema.table('users', table => {
            table.dateTime('notification_email_verified_at').nullable();
        }),
        verificationTokens,
    ];
}

export async function down(Schema) {
    return [
        Schema.drop('notification_email_tokens'),
        Schema.table('users', table => {
            table.dropColumn('notification_email_verified_at');
        }),
        'ALTER TABLE `users` MODIFY `email` VARCHAR(190) NOT NULL, MODIFY `password_hash` VARCHAR(255) NOT NULL;',
    ];
}
