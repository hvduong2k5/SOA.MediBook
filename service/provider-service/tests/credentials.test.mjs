import assert from "node:assert/strict";
import { before, after, test } from "node:test";
import { randomUUID, createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { Pool } from "pg";
import { generateKeyPair, exportJWK, SignJWT } from "jose";
import { Ajv2020 } from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { S3Client, CreateBucketCommand, PutBucketVersioningCommand, PutObjectCommand,
  ListObjectVersionsCommand, DeleteObjectsCommand, DeleteBucketCommand, GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import amqp from "amqplib";
import "reflect-metadata";

const url = process.env.PROVIDER_TEST_DB_URL;
if (!url) throw new Error("Set PROVIDER_TEST_DB_URL for credential integration tests");
const adminPool = new Pool({ connectionString: url });
const database = "credential_test_" + randomUUID().replaceAll("-", "");
const storageUrl = process.env.PROVIDER_TEST_STORAGE_URL;
const bucket = "credential-test-" + randomUUID();
const ownerId = randomUUID(), reviewerId = randomUUID(), otherUserId = randomUUID();
const file = Buffer.from("%PDF-1.7\nSynthetic credential document for automated tests only.\n");
const digest = createHash("sha256").update(file).digest("hex");
const successes = new Set();
let pool, app, origin, privateKey, ops, ajv, ownerToken, reviewerToken, otherToken, branchToken, ownerAdminToken, doctorId, s3, current;

async function token(grants, sub = ownerId) {
  return new SignJWT({ tokenUse: "access", grants }).setProtectedHeader({alg:"RS256",kid:"credential-test"})
    .setSubject(sub).setIssuer("https://identity.medibook.local").setAudience("medibook-api")
    .setIssuedAt().setJti(randomUUID()).setExpirationTime("30m").sign(privateKey);
}
async function call(name, body, options = {}) {
  const op = ops.find((item) => item.operationId === name);
  assert.ok(op, name);
  let path = op.path;
  for (const [key, value] of Object.entries(options.params ?? {})) path = path.replace("{" + key + "}", value);
  assert.ok(!path.includes("{"));
  const headers = { "X-Correlation-Id": "credential-test-" + name, ...options.headers };
  const auth = options.token === undefined ? ownerToken : options.token;
  if (auth) headers.Authorization = "Bearer " + auth;
  if (op["x-idempotency-required"]) headers["Idempotency-Key"] ??= randomUUID();
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(origin + path + (options.query ?? ""), {method:op.method.toUpperCase(), headers, body:body === undefined ? undefined : JSON.stringify(body)});
  const result = await response.json();
  const status = options.status ?? Number(Object.keys(op.responses).find((key) => key.startsWith("2")));
  assert.equal(response.status, status, name + " " + JSON.stringify(result));
  assert.equal(response.headers.get("cache-control"), "no-store");
  if (response.ok) {
    successes.add(name);
    const schema = op.responses[String(status)].content["application/json"].schema;
    const validate = ajv.compile(JSON.parse(JSON.stringify(schema).replaceAll("#/components/", "credential#/components/")));
    assert.ok(validate(result), name + " " + JSON.stringify(validate.errors));
  } else assert.equal(typeof result.error.code, "string");
  return result;
}
const body = (number = randomUUID()) => ({doctorId,credentialType:"LICENSE",credentialNumber:"SYNTHETIC-" + number,issuer:"Synthetic testing authority",issuedAt:"2020-01-01",expiresAt:"2099-12-31"});
const params = (credentialId, documentId) => ({credentialId, ...(documentId ? {documentId} : {})});
async function attachDocument(credential) {
  const upload=(await call("createCredentialDocumentUpload",{expectedVersion:credential.credentialVersion,fileName:"revision.pdf",
    contentType:"application/pdf",fileSize:file.length,sha256:digest},{params:params(credential.credentialId)})).data;
  assert.equal((await fetch(upload.uploadUrl,{method:"PUT",headers:upload.requiredHeaders,body:file})).status,200);
  return (await call("completeCredentialDocument",{expectedVersion:credential.credentialVersion},
    {params:params(credential.credentialId,upload.documentId)})).data;
}

before(async () => {
  await adminPool.query("CREATE DATABASE " + database);
  const dbUrl = new URL(url); dbUrl.pathname = "/" + database;
  process.env.PROVIDER_DB_URL = dbUrl.toString();
  pool = new Pool({connectionString:dbUrl.toString()});
  const {migrate} = await import("../dist/database/migrate.js");
  await migrate(pool); await migrate(pool);
  doctorId = (await pool.query(`INSERT INTO doctors(doctor_code,first_name,last_name,user_id)
    VALUES('CREDENTIAL_TEST_OWNER','Test','Doctor',$1) RETURNING doctor_id`,[ownerId])).rows[0].doctor_id;
  ({privateKey} = await generateKeyPair("RS256"));
  const {createPublicKey} = await import("node:crypto");
  const jwk = await exportJWK(createPublicKey(privateKey));
  process.env.PROVIDER_JWKS_JSON = JSON.stringify({keys:[{...jwk,kid:"credential-test",alg:"RS256"}]});
  ownerToken = await token([{permission:"doctor.profile.read.self",scope:"SELF"},{permission:"doctor.profile.update.self",scope:"SELF"}]);
  reviewerToken = await token([{permission:"doctor.manage",scope:"GLOBAL"}],reviewerId);
  ownerAdminToken = await token([{permission:"doctor.manage",scope:"GLOBAL"}]);
  otherToken = await token([{permission:"doctor.profile.read.self",scope:"SELF"},{permission:"doctor.profile.update.self",scope:"SELF"}],otherUserId);
  branchToken = await token([{permission:"doctor.manage",scope:"BRANCH",branchIds:[randomUUID()]}]);
  if (storageUrl) {
    process.env.PROVIDER_STORAGE_ENDPOINT = storageUrl;
    process.env.PROVIDER_STORAGE_BUCKET = bucket;
    process.env.PROVIDER_STORAGE_ACCESS_KEY = process.env.PROVIDER_TEST_STORAGE_ACCESS_KEY ?? "provider-test-storage";
    process.env.PROVIDER_STORAGE_SECRET_KEY = process.env.PROVIDER_TEST_STORAGE_SECRET_KEY ?? "local-test-storage-password";
    s3 = new S3Client({endpoint:storageUrl,region:"us-east-1",forcePathStyle:true,maxAttempts:1,
      credentials:{accessKeyId:process.env.PROVIDER_STORAGE_ACCESS_KEY,secretAccessKey:process.env.PROVIDER_STORAGE_SECRET_KEY},
      requestChecksumCalculation:"WHEN_REQUIRED",responseChecksumValidation:"WHEN_REQUIRED"});
    for (let attempt=0;;attempt++) {
      try {await s3.send(new CreateBucketCommand({Bucket:bucket})); break;}
      catch(error) {if(attempt>=30)throw error; await delay(200);}
    }
    await s3.send(new PutBucketVersioningCommand({Bucket:bucket,VersioningConfiguration:{Status:"Enabled"}}));
  }
  const {contract} = await import("../dist/contract.js");
  ops = Object.entries(contract.paths).filter(([path]) => path.startsWith("/api/v1/provider/credentials"))
    .flatMap(([path,verbs]) => Object.entries(verbs).map(([method,op]) => ({path,method,...op})));
  ajv = new Ajv2020({strict:false}); addFormats(ajv);
  ajv.addSchema({$id:"credential",components:contract.components});
  const {NestFactory} = await import("@nestjs/core");
  const {AppModule} = await import("../dist/app.module.js");
  const {ApiErrorFilter,correlationId} = await import("../dist/http.js");
  app = await NestFactory.create(AppModule,{logger:false});
  app.use((req,res,next) => {res.setHeader("X-Correlation-Id",correlationId(req)); next();});
  app.useGlobalFilters(new ApiErrorFilter());
  await app.listen(0,"127.0.0.1"); origin = await app.getUrl();
});
after(async () => {
  await app?.close(); await pool?.end();
  if(s3) {
    const versions = await s3.send(new ListObjectVersionsCommand({Bucket:bucket}));
    const objects = [...(versions.Versions??[]),...(versions.DeleteMarkers??[])].map((row) => ({Key:row.Key,VersionId:row.VersionId}));
    if(objects.length)await s3.send(new DeleteObjectsCommand({Bucket:bucket,Delete:{Objects:objects}}));
    await s3.send(new DeleteBucketCommand({Bucket:bucket})); s3.destroy();
  }
  try {await adminPool.query("DROP DATABASE IF EXISTS " + database);} finally {await adminPool.end();}
});

test("credential operations reject anonymous, missing permission and branch scope", async () => {
  const empty = await token([]);
  for(const op of ops) {
    const options = {params:params(randomUUID(),randomUUID())};
    const payload = op.requestBody ? {} : undefined;
    await call(op.operationId,payload,{...options,token:null,status:401});
    await call(op.operationId,payload,{...options,token:empty,status:403});
    await call(op.operationId,payload,{...options,token:branchToken,status:403});
  }
});

test("owner submits privately, concurrent replay is stable and scope is checked before replay", async () => {
  const request = body("PRIVATE-NUMBER-DO-NOT-LOG");
  const headers = {"Idempotency-Key":randomUUID()};
  const replies = await Promise.all([call("createCredential",request,{headers}),call("createCredential",request,{headers})]);
  assert.deepEqual(replies[0],replies[1]); current=replies[0].data;
  assert.equal(current.verificationStatus,"PENDING"); assert.equal(current.credentialVersion,1);
  await call("createCredential",{...request,issuer:"Different issuer"},{headers,status:409});
  await pool.query("UPDATE doctors SET user_id=NULL WHERE doctor_id=$1",[doctorId]);
  try {await call("createCredential",request,{headers,status:403});}
  finally {await pool.query("UPDATE doctors SET user_id=$2 WHERE doctor_id=$1",[doctorId,ownerId]);}
  const list=await call("listCredentials",undefined,{query:"?doctorId="+doctorId});
  assert.equal(list.data.length,1);
  const empty=await call("listCredentials",undefined,{query:"?verificationStatus=VERIFIED"});
  assert.deepEqual(empty.data,[]); assert.equal(empty.meta.totalElements,0);
  await call("getCredential",undefined,{params:params(current.credentialId),token:otherToken,status:403});
  await call("getCredential",undefined,{params:params(current.credentialId)});
  const publicDoctor=await fetch(origin+"/api/v1/provider/doctors/"+doctorId).then(r=>r.json());
  assert.ok(!JSON.stringify(publicDoctor).includes(request.credentialNumber));
  assert.equal(publicDoctor.data.credentials,undefined);
  const expires=(await pool.query("SELECT extract(epoch FROM expires_at-now())::int AS seconds FROM idempotency_records WHERE idempotency_key=$1",[headers["Idempotency-Key"]])).rows[0].seconds;
  assert.ok(expires>172700);
});

test("credential validation and expectedVersion reject invalid changes", async () => {
  await call("createCredential",{...body(),issuedAt:"2030-01-01",expiresAt:"2029-01-01"},{status:422});
  await call("createCredential",{...body(),verificationStatus:"VERIFIED"},{status:422});
  await call("listCredentials",undefined,{query:"?doctorId=invalid",status:400});
  await call("listCredentials",undefined,{query:"?size=101",status:400});
  await call("updateCredential",{reason:"Only reason",expectedVersion:1},{params:params(current.credentialId),status:422});
  await call("updateCredential",{issuer:"Invalid reason",reason:" x ",expectedVersion:1},{params:params(current.credentialId),status:422});
  await call("verifyCredential",{decision:"VERIFIED",reason:"No permission",expectedVersion:1},{params:params(current.credentialId),status:403});
  await call("verifyCredential",{decision:"VERIFIED",reason:"Self review",expectedVersion:1},{params:params(current.credentialId),token:ownerAdminToken,status:403});
  await call("verifyCredential",{decision:"VERIFIED",reason:"Missing file",expectedVersion:1},{params:params(current.credentialId),token:reviewerToken,status:422});
  const update=await call("updateCredential",{issuer:"Updated issuer",reason:"Correct issuer",expectedVersion:1},{params:params(current.credentialId)});
  current=update.data;
  await call("updateCredential",{issuer:"Lost update",reason:"Stale edit",expectedVersion:1},{params:params(current.credentialId),status:409});
});

test("rejection history is immutable, edits resubmit, and keys are scoped to the target", async () => {
  const headers={"Idempotency-Key":randomUUID()};
  const decision={decision:"REJECTED",reason:"Document evidence missing for " + current.credentialNumber,expectedVersion:current.credentialVersion};
  const rejected=await call("verifyCredential",decision,{params:params(current.credentialId),token:reviewerToken,headers});
  assert.deepEqual(await call("verifyCredential",decision,{params:params(current.credentialId),token:reviewerToken,headers}),rejected);
  current=rejected.data;
  const another=(await call("createCredential",body())).data;
  await call("verifyCredential",decision,{params:params(another.credentialId),token:reviewerToken,headers,status:409});
  const history=await call("listCredentialVerifications",undefined,{params:params(current.credentialId)});
  assert.equal(history.data.length,1); assert.equal(history.data[0].decision,"REJECTED");
  await assert.rejects(pool.query("UPDATE credential_verifications SET reason='Changed' WHERE credential_id=$1",[current.credentialId]),{code:"23514"});
  await assert.rejects(pool.query("DELETE FROM credential_verifications WHERE credential_id=$1",[current.credentialId]),{code:"23514"});
  current=(await call("updateCredential",{issuer:"Resubmission issuer",reason:"Resubmit evidence",expectedVersion:current.credentialVersion},{params:params(current.credentialId)})).data;
  assert.equal(current.verificationStatus,"PENDING"); assert.equal(current.verifiedByUserId,null);
  assert.equal((await call("listCredentialVerifications",undefined,{params:params(current.credentialId)})).data.length,1);
  const audits=(await pool.query("SELECT before_data,after_data,reason FROM provider_audit_logs WHERE entity_type='credentials'")).rows;
  assert.ok(!JSON.stringify(audits).includes("PRIVATE-NUMBER-DO-NOT-LOG"));
});

test("expired/future certificates cannot be verified and metadata rejects cross-owner writes", async () => {
  for(const dates of [{issuedAt:"1990-01-01",expiresAt:"2000-01-01"},{issuedAt:"2099-01-01",expiresAt:"2099-12-31"}]) {
    const row=(await call("createCredential",{...body(),...dates})).data;
    await call("verifyCredential",{decision:"VERIFIED",reason:"Date validation",expectedVersion:1},{params:params(row.credentialId),token:reviewerToken,status:422});
  }
  await call("updateCredential",{issuer:"Cross owner",reason:"Forbidden edit",expectedVersion:current.credentialVersion},{params:params(current.credentialId),token:otherToken,status:403});
});

test("concurrent credential edits accept only one expectedVersion", async () => {
  const row=(await call("createCredential",body())).data;
  const results=await Promise.all(["First revision","Second revision"].map(issuer=>fetch(origin+"/api/v1/provider/credentials/"+row.credentialId,{
    method:"PATCH",headers:{Authorization:"Bearer "+ownerToken,"Content-Type":"application/json"},
    body:JSON.stringify({issuer,expectedVersion:1,reason:"Concurrent metadata edit"}),
  })));
  assert.deepEqual(results.map(result=>result.status).sort(),[200,409]);
  assert.equal((await call("getCredential",undefined,{params:params(row.credentialId)})).data.credentialVersion,2);
});

test("document preparation requires versioning and old-revision uploads cannot be completed", {skip:!storageUrl}, async () => {
  const row=(await call("createCredential",body())).data;
  const input={expectedVersion:1,fileName:"revision-test.pdf",contentType:"application/pdf",fileSize:file.length,sha256:digest};
  await s3.send(new PutBucketVersioningCommand({Bucket:bucket,VersioningConfiguration:{Status:"Suspended"}}));
  try {
    await call("createCredentialDocumentUpload",input,{params:params(row.credentialId),status:503});
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM credential_documents WHERE credential_id=$1",[row.credentialId])).rows[0].n,0);
  } finally {await s3.send(new PutBucketVersioningCommand({Bucket:bucket,VersioningConfiguration:{Status:"Enabled"}}));}
  const upload=(await call("createCredentialDocumentUpload",input,{params:params(row.credentialId)})).data;
  await call("updateCredential",{issuer:"Revised metadata",expectedVersion:1,reason:"New revision before upload"},{params:params(row.credentialId)});
  assert.equal((await fetch(upload.uploadUrl,{method:"PUT",headers:upload.requiredHeaders,body:file})).status,200);
  await call("completeCredentialDocument",{expectedVersion:1},{params:params(row.credentialId,upload.documentId),status:409});
  await call("completeCredentialDocument",{expectedVersion:2},{params:params(row.credentialId,upload.documentId),status:409});
});

test("document upload is private, checksum-bound, version-pinned and audited", {skip:!storageUrl}, async () => {
  const input={expectedVersion:current.credentialVersion,fileName:"synthetic-test.pdf",contentType:"application/pdf",fileSize:file.length,sha256:digest};
  await call("createCredentialDocumentUpload",{...input,contentType:"text/html"},{params:params(current.credentialId),status:422});
  await call("createCredentialDocumentUpload",{...input,fileSize:10485761},{params:params(current.credentialId),status:422});
  const headers={"Idempotency-Key":randomUUID()};
  const upload=await call("createCredentialDocumentUpload",input,{params:params(current.credentialId),headers});
  assert.deepEqual(await call("createCredentialDocumentUpload",input,{params:params(current.credentialId),headers}),upload);
  const documentId=upload.data.documentId;
  assert.equal(new URL(upload.data.uploadUrl).searchParams.get("X-Amz-Expires"),"300");
  await call("completeCredentialDocument",{expectedVersion:current.credentialVersion},{params:params(current.credentialId,documentId),status:422});
  const wrong=await fetch(upload.data.uploadUrl,{method:"PUT",headers:upload.data.requiredHeaders,body:Buffer.alloc(file.length,65)});
  assert.ok(!wrong.ok,"S3 must reject a body that does not match the signed checksum");
  const stored=await fetch(upload.data.uploadUrl,{method:"PUT",headers:upload.data.requiredHeaders,body:file});
  assert.equal(stored.status,200,await stored.text());
  const dbDocument=(await pool.query("SELECT * FROM credential_documents WHERE document_id=$1",[documentId])).rows[0];
  assert.equal((await fetch(`${storageUrl}/${bucket}/${dbDocument.object_key}`)).status,403);
  const completeHeaders={"Idempotency-Key":randomUUID()};
  const completed=await call("completeCredentialDocument",{expectedVersion:current.credentialVersion},{params:params(current.credentialId,documentId),headers:completeHeaders});
  assert.deepEqual(await call("completeCredentialDocument",{expectedVersion:current.credentialVersion},{params:params(current.credentialId,documentId),headers:completeHeaders}),completed);
  current=completed.data; assert.equal(current.activeDocumentId,documentId);
  await assert.rejects(pool.query("UPDATE credential_documents SET storage_version_id='changed' WHERE document_id=$1",[documentId]),{code:"23514"});
  await assert.rejects(pool.query("DELETE FROM credential_documents WHERE document_id=$1",[documentId]),{code:"23514"});
  const different=(await call("createCredential",body())).data;
  await call("getCredentialDocumentDownload",undefined,{params:params(different.credentialId,documentId),status:404});
  await call("getCredentialDocumentDownload",undefined,{params:params(current.credentialId,documentId),token:otherToken,status:403});
  const reviewHeaders={"Idempotency-Key":randomUUID()};
  const decision={decision:"VERIFIED",reason:"Checked synthetic document",expectedVersion:current.credentialVersion};
  const verified=await call("verifyCredential",decision,{params:params(current.credentialId),token:reviewerToken,headers:reviewHeaders});
  assert.deepEqual(await call("verifyCredential",decision,{params:params(current.credentialId),token:reviewerToken,headers:reviewHeaders}),verified);
  current=verified.data; assert.equal(current.verificationStatus,"VERIFIED");
  // A later object version cannot change the bytes pinned to the reviewed document.
  await s3.send(new PutObjectCommand({Bucket:bucket,Key:dbDocument.object_key,Body:Buffer.from("Changed later version"),ContentType:"application/pdf"}));
  const download=await call("getCredentialDocumentDownload",undefined,{params:params(current.credentialId,documentId)});
  const downloadUrl=new URL(download.data.downloadUrl);
  assert.equal(downloadUrl.searchParams.get("X-Amz-Expires"),"60");
  const response=await fetch(download.data.downloadUrl);
  assert.equal(response.status,200); assert.deepEqual(Buffer.from(await response.arrayBuffer()),file);
  downloadUrl.searchParams.set("X-Amz-Signature","0".repeat(64));
  assert.equal((await fetch(downloadUrl)).status,403);
  const staleUrl=await getSignedUrl(s3,new GetObjectCommand({Bucket:bucket,Key:dbDocument.object_key}),{expiresIn:60,signingDate:new Date(Date.now()-120000)});
  assert.equal((await fetch(staleUrl)).status,403);
  const audit=JSON.stringify((await pool.query("SELECT before_data,after_data,reason FROM provider_audit_logs WHERE entity_type='credentials'")).rows);
  for(const sensitive of [digest,dbDocument.object_key,"PRIVATE-NUMBER-DO-NOT-LOG","X-Amz-Signature","synthetic-test.pdf"]) assert.ok(!audit.includes(sensitive));
  const events=(await pool.query("SELECT payload FROM outbox_events WHERE aggregate_type='Credential' AND aggregate_id=$1",[current.credentialId])).rows;
  assert.equal(events.length,1);
  assert.deepEqual(Object.keys(events[0].payload.data).sort(),["credentialId","credentialVersion","doctorId","verificationId"]);
});

test("metadata edits detach the reviewed document so re-verification needs a new upload", {skip:!storageUrl}, async () => {
  assert.equal(current.verificationStatus,"VERIFIED");
  const reviewedDocument=current.activeDocumentId;
  assert.ok(reviewedDocument);
  current=(await call("updateCredential",{credentialNumber:"SYNTHETIC-REVISED-NUMBER",reason:"Licence number corrected",expectedVersion:current.credentialVersion},{params:params(current.credentialId)})).data;
  assert.equal(current.verificationStatus,"PENDING");
  assert.equal(current.activeDocumentId,null);
  const decision={decision:"VERIFIED",reason:"Old document must not prove new metadata",expectedVersion:current.credentialVersion};
  const rejected=await call("verifyCredential",decision,{params:params(current.credentialId),token:reviewerToken,status:422});
  assert.equal(rejected.error.code,"CREDENTIAL_DOCUMENT_REQUIRED");
  // The reviewed document stays downloadable as evidence for the earlier decision.
  await call("getCredentialDocumentDownload",undefined,{params:params(current.credentialId,reviewedDocument)});
  current=await attachDocument(current);
  assert.notEqual(current.activeDocumentId,reviewedDocument);
  current=(await call("verifyCredential",{...decision,reason:"New document checked",expectedVersion:current.credentialVersion},{params:params(current.credentialId),token:reviewerToken})).data;
  assert.equal(current.verificationStatus,"VERIFIED");
});

test("verification, history, idempotency and outbox rollback together on publication failure", {skip:!storageUrl}, async () => {
  current=(await call("updateCredential",{issuer:"Second review issuer",reason:"New revision",expectedVersion:current.credentialVersion},{params:params(current.credentialId)})).data;
  current=await attachDocument(current);
  const counts=async()=> (await pool.query(`SELECT
    (SELECT count(*)::int FROM credential_verifications WHERE credential_id=$1) AS history,
    (SELECT count(*)::int FROM outbox_events WHERE aggregate_type='Credential' AND aggregate_id=$1) AS events`,[current.credentialId])).rows[0];
  const before=await counts();
  await pool.query(`CREATE FUNCTION reject_test_credential_event() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN IF NEW.event_type='provider.doctor.credential.verified.v1' THEN RAISE EXCEPTION 'test rollback'; END IF; RETURN NEW; END; $$;
    CREATE TRIGGER credential_event_test BEFORE INSERT ON outbox_events FOR EACH ROW EXECUTE FUNCTION reject_test_credential_event()`);
  const headers={"Idempotency-Key":randomUUID()};
  const decision={decision:"VERIFIED",reason:"Review retry transaction",expectedVersion:current.credentialVersion};
  try {
    await call("verifyCredential",decision,{params:params(current.credentialId),token:reviewerToken,headers,status:500});
    assert.deepEqual(await counts(),before);
    assert.equal((await call("getCredential",undefined,{params:params(current.credentialId)})).data.verificationStatus,"PENDING");
  } finally {await pool.query("DROP TRIGGER credential_event_test ON outbox_events; DROP FUNCTION reject_test_credential_event()");}
  current=(await call("verifyCredential",decision,{params:params(current.credentialId),token:reviewerToken,headers})).data;
  assert.deepEqual(await counts(),{history:before.history+1,events:before.events+1});
});

test("verified credentials wait in the durable queue without a consumer or manual binding", {skip:!storageUrl||!process.env.PROVIDER_TEST_RABBITMQ_URL}, async () => {
  const connection=await amqp.connect(process.env.PROVIDER_TEST_RABBITMQ_URL);
  const channel=await connection.createChannel();
  const {OutboxPublisher}=await import("../dist/outbox/publisher.js");
  const publisher=new OutboxPublisher(pool,process.env.PROVIDER_TEST_RABBITMQ_URL);
  try {
    const queue="q.provider.credential-verified";
    const pending=(await pool.query("SELECT event_id FROM outbox_events WHERE published_at IS NULL ORDER BY created_at,event_id")).rows;
    assert.ok(pending.length>0);
    // A tick publishes a batch, so drain the outbox before reading the queue.
    let published=0, sent;
    while((sent=await publisher.tick())) published+=sent;
    assert.equal(published,pending.length);
    await publisher.close();
    const failed=await pool.query("SELECT event_id FROM outbox_events WHERE published_at IS NULL OR publish_failures>0 OR dead_lettered_at IS NOT NULL");
    assert.equal(failed.rowCount,0);
    const state=await channel.checkQueue(queue);
    assert.equal(state.consumerCount,0);
    await channel.assertQueue(queue,{durable:true});
    const delivered=[];
    for(let i=0;i<state.messageCount;i++) {
      const message=await channel.get(queue,{noAck:false});
      assert.ok(message);
      // Leave unrelated messages unacked so closing the channel requeues them.
      if(!pending.some(event=>event.event_id===message.properties.messageId)) continue;
      assert.equal(message.fields.routingKey,"provider.doctor.credential.verified.v1");
      assert.equal(JSON.parse(message.content).eventId,message.properties.messageId);
      delivered.push(message.properties.messageId);
      channel.ack(message);
    }
    assert.deepEqual(delivered.sort(),pending.map((event)=>event.event_id).sort());
  } finally {await publisher.close(); await channel.close(); await connection.close();}
});

test("legacy verification is imported once when upgrading migration 007", async () => {
  const legacyDatabase=database+"_legacy";
  await adminPool.query("CREATE DATABASE "+legacyDatabase);
  const legacyUrl=new URL(url); legacyUrl.pathname="/"+legacyDatabase;
  const legacy=new Pool({connectionString:legacyUrl.toString()});
  try {
    await legacy.query(await readFile(new URL("../provider_resource.sql",import.meta.url),"utf8"));
    await legacy.query("CREATE TABLE schema_migrations(version TEXT PRIMARY KEY,checksum TEXT NOT NULL,applied_at TIMESTAMPTZ NOT NULL DEFAULT now())");
    for(const fileName of (await readdir(new URL("../migrations",import.meta.url))).filter(name=>name.endsWith('.sql')&&name<'007').sort()) {
      const sql=await readFile(new URL("../migrations/"+fileName,import.meta.url),"utf8");
      await legacy.query(sql);
      await legacy.query("INSERT INTO schema_migrations(version,checksum) VALUES($1,$2)",[fileName,createHash("sha256").update(sql).digest("hex")]);
    }
    const doctor=(await legacy.query("INSERT INTO doctors(doctor_code,first_name,last_name) VALUES('LEGACY_CREDENTIAL','Legacy','Doctor') RETURNING doctor_id")).rows[0];
    const record=(await legacy.query(`INSERT INTO credentials(doctor_id,credential_type,credential_number,issuer,issued_at,verification_status,verified_by_user_id,verified_at)
      VALUES($1,'LICENSE','SYNTHETIC-LEGACY','Test',DATE '2020-01-01','VERIFIED',$2,now()) RETURNING credential_id`,[doctor.doctor_id,reviewerId])).rows[0];
    const {migrate}=await import("../dist/database/migrate.js");
    await migrate(legacy); await migrate(legacy);
    const history=(await legacy.query("SELECT * FROM credential_verifications WHERE credential_id=$1",[record.credential_id])).rows;
    assert.equal(history.length,1); assert.equal(history[0].decision,"VERIFIED");
    assert.equal(history[0].snapshot.credentialNumber,"SYNTHETIC-LEGACY");
  } finally {await legacy.end(); await adminPool.query("DROP DATABASE "+legacyDatabase);}
});

test("all nine credential operations have schema-validated HTTP successes", {skip:!storageUrl}, () => {
  assert.equal(ops.length,9);
  assert.deepEqual(ops.map(op=>op.operationId).filter(name=>!successes.has(name)),[]);
});
