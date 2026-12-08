import 'dotenv/config';
import { join } from 'node:path';
import type { TypeOrmModuleOptions } from '@nestjs/typeorm';
import { reminderEntities } from './entities';

export const typeOrmOptions: TypeOrmModuleOptions = {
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
  migrations: [join(__dirname, 'migrations/*.{ts,js}')],
  logging: process.env.NODE_ENV === 'development' ? ['error', 'warn'] : ['error'],
};
