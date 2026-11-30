export async function up(Schema) {
    return Schema.create('schedules', table => {
        table.id();
        table.string('title', 150).notNullable();
        table.text('description').nullable();
        table.dateTime('starts_at').notNullable();
        table.dateTime('ends_at').notNullable();
        table.boolean('all_day').notNullable().default(false);
        table.string('location', 180).nullable();
        table.timestamps();
    });
}

export async function down(Schema) {
    return Schema.drop('schedules');
}
