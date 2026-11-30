export async function up(Schema) {
    return Schema.create('tasks', table => {
        table.id();
        table.string('title', 150).notNullable();
        table.text('description').nullable();
        table.string('status', 20).notNullable().default('todo');
        table.string('priority', 20).notNullable().default('medium');
        table.dateTime('due_at').nullable();
        table.dateTime('completed_at').nullable();
        table.bigInteger('schedule_id').unsigned().nullable();

        table.foreign('schedule_id')
            .references('id')
            .on('schedules')
            .onDelete('SET NULL')
            .onUpdate('CASCADE');

        table.timestamps();
    });
}

export async function down(Schema) {
    return Schema.drop('tasks');
}
