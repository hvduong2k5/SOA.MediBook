import 'reflect-metadata';
import dataSource from '../src/data-source';

async function main(): Promise<void> {
  try {
    await dataSource.initialize();
    const [{ database, serverVersion }] = await dataSource.query(
      'SELECT current_database() AS database, current_setting(\'server_version\') AS "serverVersion"',
    );
    console.log(`PostgreSQL connection OK: ${database} (server ${serverVersion})`);
  } finally {
    if (dataSource.isInitialized) await dataSource.destroy();
  }
}

void main().catch((error: unknown) => {
  console.error('PostgreSQL connection failed:', error);
  process.exitCode = 1;
});
