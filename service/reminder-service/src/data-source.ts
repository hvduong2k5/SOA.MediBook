import 'dotenv/config';
import 'reflect-metadata';
import { join } from 'node:path';
import { DataSource } from 'typeorm';
import { reminderEntities } from './database/entities';

export default new DataSource({
  type: 'postgres',
  uuidExtension: 'pgcrypto',
  url: process.env.REMINDER_DB_URL,
  host: process.env.REMINDER_DB_HOST ?? 'localhost',
  port: Number(process.env.REMINDER_DB_PORT ?? 5433),
  username: process.env.REMINDER_DB_USER ?? 'reminder',
  password: process.env.REMINDER_DB_PASSWORD,
  database: process.env.REMINDER_DB_NAME ?? 'reminder_notification_db',
  ssl: process.env.REMINDER_DB_SSL === 'true' ? { rejectUnauthorized: true } : false,
  entities: reminderEntities,
  synchronize: false,
  migrationsRun: false,
  migrations: [join(__dirname, 'database/migrations/*.{ts,js}')],
});
