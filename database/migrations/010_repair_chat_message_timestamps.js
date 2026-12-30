// The canonical chat migration (007) already creates read_at, created_at,
// and updated_at. Keep this migration as a no-op so installations that have
// already applied 007 can advance their migration history safely.
//
// SchemaKit migrations return an array of schema operations / raw SQL strings;
// the Schema argument is a schema builder and does not expose Schema.query().
export async function up() {
    return [];
}

export async function down() {
    return [];
}
