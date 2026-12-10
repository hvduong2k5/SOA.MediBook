import 'reflect-metadata';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { Pool } from 'pg';
import { PatientLinkModule } from '../src/patient-link/patient-link.module';
import { PatientLinkRepository } from '../src/patient-link/patient-link.repository';

test('PatientLinkModule receives the Pool exported by AuthModule', async () => {
  const previousEnabled = process.env.IDENTITY_RABBITMQ_ENABLED;
  process.env.IDENTITY_RABBITMQ_ENABLED = 'false';
  @Module({
    imports: [ConfigModule.forRoot({ isGlobal: true }), PatientLinkModule],
  })
  class TestAppModule {}

  try {
    const app = await NestFactory.createApplicationContext(TestAppModule, { logger: false });
    try {
      const repository = app.get(PatientLinkRepository);
      const db = (repository as unknown as { db: Pool }).db;
      assert.equal(typeof db.connect, 'function');
    } finally {
      await app.close();
    }
  } finally {
    if (previousEnabled === undefined) delete process.env.IDENTITY_RABBITMQ_ENABLED;
    else process.env.IDENTITY_RABBITMQ_ENABLED = previousEnabled;
  }
});
