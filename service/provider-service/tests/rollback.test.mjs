import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {migrate} from '../dist/database/migrate.js';
import {rollback} from '../dist/database/rollback.js';

async function isolated(run) {
  const admin=new Pool({connectionString:process.env.PROVIDER_TEST_DB_URL});
  const name='provider_rollback_'+randomUUID().replaceAll('-','');
  const url=new URL(process.env.PROVIDER_TEST_DB_URL);url.pathname='/'+name;
  let pool;
  try {await admin.query('CREATE DATABASE '+name);pool=new Pool({connectionString:url.toString()});await migrate(pool);await run(pool);}
  finally {await pool?.end();await admin.query('DROP DATABASE IF EXISTS '+name);await admin.end();}
}

test('safe empty rollback 007–005 is atomic and can be migrated forward again',()=>isolated(async(pool)=>{
  await rollback(pool,'004');
  assert.equal((await pool.query("SELECT to_regclass('credential_documents') AS name")).rows[0].name,null);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM schema_migrations')).rows[0].n,4);
  await migrate(pool);await migrate(pool);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM schema_migrations')).rows[0].n,7);
}));

test('rollback refuses credential revisions and leaves their data and registry intact',()=>isolated(async(pool)=>{
  const doctor=(await pool.query("INSERT INTO doctors(doctor_code,first_name,last_name) VALUES('ROLLBACK','Test','Doctor') RETURNING doctor_id")).rows[0].doctor_id;
  await pool.query("INSERT INTO credentials(doctor_id,credential_type,credential_number,issuer,issued_at,credential_version) VALUES($1,'License','SYNTHETIC','Test','2020-01-01',2)",[doctor]);
  await assert.rejects(rollback(pool,'006'),/credential workflow data exists/);
  assert.equal((await pool.query('SELECT credential_version FROM credentials')).rows[0].credential_version,2);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM schema_migrations')).rows[0].n,7);
}));

test('rollback refuses branch data and retry metadata; an error restores all prior schema steps',()=>isolated(async(pool)=>{
  await rollback(pool,'006');
  const hospital=(await pool.query("INSERT INTO hospitals(hospital_code,hospital_name) VALUES('R','Rollback') RETURNING hospital_id")).rows[0].hospital_id;
  const branch=(await pool.query("INSERT INTO branches(hospital_id,branch_code,branch_name) VALUES($1,'R','Rollback') RETURNING branch_id",[hospital])).rows[0].branch_id;
  const service=(await pool.query("INSERT INTO medical_services(service_code,service_name) VALUES('R','Rollback') RETURNING medical_service_id")).rows[0].medical_service_id;
  await pool.query('INSERT INTO medical_service_branches VALUES($1,$2)',[service,branch]);
  await assert.rejects(rollback(pool,'005'),/branch-specific services/);
  await pool.query('DELETE FROM medical_service_branches');
  await pool.query("INSERT INTO outbox_events(event_id,aggregate_type,aggregate_id,event_type,routing_key,payload,publish_failures,occurred_at) VALUES($1,'Test',$2,'test','test','{}',1,now())",[randomUUID(),randomUUID()]);
  await assert.rejects(rollback(pool,'004'),/retry or dead-letter metadata/);
  assert.equal((await pool.query("SELECT to_regclass('medical_service_branches') AS name")).rows[0].name,'medical_service_branches');
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM schema_migrations')).rows[0].n,6);
}));
