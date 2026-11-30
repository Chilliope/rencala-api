export async function up(Schema) {
    const schedules = Schema.table('schedules', table => {
        table.bigInteger('user_id').unsigned().nullable();

        table.foreign('user_id')
            .references('id')
            .on('users')
            .onDelete('CASCADE')
            .onUpdate('CASCADE');
    });

    const tasks = Schema.table('tasks', table => {
        table.bigInteger('user_id').unsigned().nullable();

        table.foreign('user_id')
            .references('id')
            .on('users')
            .onDelete('CASCADE')
            .onUpdate('CASCADE');
    });

    return [schedules, tasks];
}

export async function down(Schema) {
    const tasks = Schema.table('tasks', table => {
        table.dropForeign('fk_tasks_user_id');
        table.dropColumn('user_id');
    });

    const schedules = Schema.table('schedules', table => {
        table.dropForeign('fk_schedules_user_id');
        table.dropColumn('user_id');
    });

    return [tasks, schedules];
}
