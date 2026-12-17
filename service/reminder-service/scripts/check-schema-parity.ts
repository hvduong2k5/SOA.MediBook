import 'dotenv/config';
import dataSource from '../src/data-source';

async function main(): Promise<void> {
  await dataSource.initialize();
  try {
    const failures: string[] = [];
    for (const entity of dataSource.entityMetadatas) {
      const databaseColumns: Array<{ column_name: string }> = await dataSource.query(
        'SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1 ORDER BY column_name',
        [entity.tableName],
      );
      const actual = new Set(databaseColumns.map(({ column_name }) => column_name));
      const mapped = new Set(entity.columns.map((column) => column.databaseName));
      const missingInDatabase = [...mapped].filter((column) => !actual.has(column));
      const missingInEntity = [...actual].filter((column) => !mapped.has(column));
      if (missingInDatabase.length || missingInEntity.length) {
        failures.push(`${entity.tableName}: database-only=[${missingInEntity.join(', ')}], entity-only=[${missingInDatabase.join(', ')}]`);
      }
    }
    // The event handler upserts on (aggregate_id, event_type); a database
    // bootstrapped from the SQL baseline keeps the legacy aggregate_id-only
    // primary key until migration 1764200000000 runs, and then every event
    // fails with "no unique or exclusion constraint matching the ON CONFLICT
    // specification". Column parity alone cannot detect this.
    const aggregateVersionKey: Array<{ definition: string }> = await dataSource.query(
      `SELECT pg_get_constraintdef(constraint_row.oid) AS definition
       FROM pg_constraint AS constraint_row
       WHERE constraint_row.conrelid = 'reminder_event_aggregate_versions'::regclass AND constraint_row.contype = 'p'`,
    );
    const expectedKey = 'PRIMARY KEY (aggregate_id, event_type)';
    if (aggregateVersionKey[0]?.definition !== expectedKey) {
      failures.push(`reminder_event_aggregate_versions: expected ${expectedKey}, found ${aggregateVersionKey[0]?.definition ?? 'none'} (run npm run migration:run)`);
    }
    if (failures.length) throw new Error(`Entity/schema parity failed:\n${failures.join('\n')}`);
    console.log(`Entity/schema parity OK: ${dataSource.entityMetadatas.length} tables`);
  } finally {
    await dataSource.destroy();
  }
}

void main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
