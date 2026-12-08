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
