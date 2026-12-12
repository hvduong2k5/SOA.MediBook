import assert from "node:assert/strict";
import { before, after, test } from "node:test";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { setTimeout as delay } from "node:timers/promises";
import { Pool } from "pg";
import { generateKeyPair, exportJWK, SignJWT } from "jose";
import { Ajv2020 } from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import "reflect-metadata";

const url = process.env.PROVIDER_TEST_DB_URL;
if (!url)
  throw new Error(
    "Set PROVIDER_TEST_DB_URL to a PostgreSQL administrator URL. Tests create and drop their own database.",
  );
const database = "provider_test_" + randomUUID().replaceAll("-", "");
const adminPool = new Pool({ connectionString: url });
let pool,
  app,
  iam,
  origin,
  privateKey,
  contract,
  ops,
  adminToken,
  selfToken,
  serviceToken;
const userId = randomUUID();
const ids = {};
const successful = new Set();
let identityMode = "active";
let identityRequests = 0;
const validators = new Map();
const ajv = new Ajv2020({ strict: false });
addFormats(ajv);

async function token(grants, sub = userId, tokenUse = "access", options = {}) {
  return new SignJWT({ tokenUse, grants })
    .setProtectedHeader({ alg: "RS256", kid: "provider-test" })
    .setSubject(sub)
    .setIssuer("https://identity.medibook.local")
    .setAudience(tokenUse === "access" ? "medibook-api" : "provider-service")
    .setIssuedAt()
    .setJti(randomUUID())
    .setExpirationTime(options.exp ?? "10m")
    .sign(privateKey);
}

async function call(name, body, options = {}) {
  const op = ops.find((op) => op.operationId === name);
  assert.ok(op, name);
  let path = op.path;
  for (const [key, value] of Object.entries(options.params ?? {}))
    path = path.replace("{" + key + "}", value);
  assert.ok(!path.includes("{"), path);
  const headers = {
    "X-Correlation-Id": "integration-" + name,
    ...options.headers,
  };
  const credential = options.token === undefined ? adminToken : options.token;
  if (credential) headers.Authorization = "Bearer " + credential;
  if (op["x-idempotency-required"]) headers["Idempotency-Key"] ??= randomUUID();
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(origin + path + (options.query ?? ""), {
    method: op.method.toUpperCase(),
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const result = response.status === 204 ? undefined : await response.json();
  const expected =
    options.status ??
    Number(Object.keys(op.responses).find((status) => status.startsWith("2")));
  assert.equal(response.status, expected, name + " " + JSON.stringify(result));
  assert.ok(response.headers.get("X-Correlation-Id"));
  if (response.ok) {
    successful.add(name);
    const schema =
      op.responses[String(expected)].content?.["application/json"]?.schema;
    if (schema) {
      let validate = validators.get(name);
      if (!validate) {
        validate = ajv.compile(
          JSON.parse(
            JSON.stringify(schema).replaceAll(
              "#/components/",
              "provider#/components/",
            ),
          ),
        );
        validators.set(name, validate);
      }
      assert.ok(validate(result), name + " " + JSON.stringify(validate.errors));
    }
  } else {
    assert.equal(typeof result.error.code, "string");
    assert.equal(typeof result.error.requestId, "string");
  }
  return result;
}

before(async () => {
  await adminPool.query("CREATE DATABASE " + database);
  const dbUrl = new URL(url);
  dbUrl.pathname = "/" + database;
  process.env.PROVIDER_DB_URL = dbUrl.toString();
  pool = new Pool({ connectionString: dbUrl.toString() });
  // Exercise an upgrade of the existing bootstrap database, preserving seeded records.
  await pool.query(
    await readFile(
      new URL("../provider_resource.sql", import.meta.url),
      "utf8",
    ),
  );
  const seed = await readFile(
    new URL("../seeds/demo.sql", import.meta.url),
    "utf8",
  );
  await pool.query(seed);
  await pool.query(seed);
  const { migrate } = await import("../dist/database/migrate.js");
  const duplicate = await pool.query(`INSERT INTO doctor_assignments
    (doctor_id, specialty_id, branch_id, room_id, valid_from)
    SELECT a.doctor_id, a.specialty_id, a.branch_id, a.room_id, a.valid_from
    FROM doctor_assignments a JOIN doctors d USING (doctor_id) WHERE d.doctor_code='DEMO_DOCTOR'
    RETURNING assignment_id`);
  const assignmentId = duplicate.rows[0].assignment_id;
  await assert.rejects(migrate(pool), {
    code: "23P01",
    detail: new RegExp(`doctor_assignments: .*${assignmentId}`),
  });
  assert.equal((await pool.query("SELECT to_regclass('schema_migrations') AS registry")).rows[0].registry, null);
  await pool.query("DELETE FROM doctor_assignments WHERE assignment_id=$1", [assignmentId]);

  const service = await pool.query(`INSERT INTO medical_services (service_code, service_name)
    VALUES ('UPGRADE_TEST', 'Upgrade migration test') RETURNING medical_service_id`);
  const serviceId = service.rows[0].medical_service_id;
  const overlapping = await pool.query(`INSERT INTO service_prices (medical_service_id, amount, effective_from)
    VALUES ($1, 100, DATE '2020-01-01'), ($1, 120, DATE '2021-01-01') RETURNING service_price_id`, [serviceId]);
  const conflictingPrice = overlapping.rows[1].service_price_id;
  await assert.rejects(migrate(pool), {
    code: "23P01",
    detail: new RegExp(`service_prices: .*${conflictingPrice}`),
  });
  await pool.query("DELETE FROM service_prices WHERE service_price_id=$1", [conflictingPrice]);
  await migrate(pool);
  await migrate(pool);
  assert.equal((await pool.query("SELECT amount FROM service_prices WHERE service_price_id=$1", [overlapping.rows[0].service_price_id])).rows[0].amount, "100.00");
  assert.equal(
    (
      await pool.query(
        "SELECT count(*)::int AS n FROM doctors WHERE doctor_code='DEMO_DOCTOR'",
      )
    ).rows[0].n,
    1,
  );
  ({ privateKey } = await generateKeyPair("RS256"));
  const publicJwk = await exportJWK(
    await (async () => {
      const { createPublicKey } = await import("node:crypto");
      return createPublicKey(privateKey);
    })(),
  );
  process.env.PROVIDER_JWKS_JSON = JSON.stringify({
    keys: [{ ...publicJwk, kid: "provider-test", alg: "RS256" }],
  });
  iam = createServer((req, res) => {
    identityRequests++;
    assert.equal(req.headers.authorization, "Bearer integration-service-token");
    assert.ok(req.headers["x-correlation-id"]);
    res.setHeader("Content-Type", "application/json");
    if (identityMode !== "active") {
      res.statusCode = 503;
      res.end(JSON.stringify({ error: "Identity fixture unavailable" }));
      return;
    }
    res.end(
      JSON.stringify({
        data: { userId: req.url.split("/").at(-1), status: "ACTIVE" },
      }),
    );
  });
  await new Promise((resolve) => iam.listen(0, "127.0.0.1", resolve));
  process.env.PROVIDER_IDENTITY_URL = "http://127.0.0.1:" + iam.address().port;
  process.env.PROVIDER_IDENTITY_SERVICE_TOKEN = "integration-service-token";
  const { contract: loaded } = await import("../dist/contract.js");
  contract = loaded;
  ops = Object.entries(contract.paths)
    .filter(([path]) => /^\/api\/v[12]\/provider\//.test(path))
    .flatMap(([path, verbs]) =>
      Object.entries(verbs).map(([method, op]) => ({ path, method, ...op })),
    );
  ajv.addSchema({ $id: "provider", components: contract.components });
  const permissions = new Set(
    ops.flatMap((op) => [
      ...(op["x-required-permissions"] ?? []),
      ...(op["x-any-of-permissions"] ?? []),
    ]),
  );
  permissions.add("provider.availability.read");
  adminToken = await token(
    [...permissions].map((permission) => ({ permission, scope: "GLOBAL" })),
  );
  selfToken = await token(
    [
      "doctor.profile.read.self",
      "doctor.profile.update.self",
      "doctor.schedule.manage.self",
      "doctor.schedule.read",
      "doctor.leave.create.self",
    ].map((permission) => ({ permission, scope: "SELF" })),
  );
  serviceToken = await token(
    [{ permission: "provider.availability.read", scope: "GLOBAL" }],
    "scheduling-service",
    "service",
  );
  const { NestFactory } = await import("@nestjs/core");
  const { AppModule } = await import("../dist/app.module.js");
  const { ApiErrorFilter, correlationId } = await import("../dist/http.js");
  app = await NestFactory.create(AppModule, { logger: false });
  app.use((req, res, next) => {
    res.setHeader("X-Correlation-Id", correlationId(req));
    next();
  });
  app.useGlobalFilters(new ApiErrorFilter());
  await app.listen(0, "127.0.0.1");
  origin = await app.getUrl();
});

after(async () => {
  await app?.close();
  if (iam) await new Promise((resolve) => iam.close(resolve));
  await pool?.end();
  try {
    await adminPool.query("DROP DATABASE IF EXISTS " + database);
  } finally {
    await adminPool.end();
  }
});

test("demo seed fills the catalog and 14 future days after two runs", async () => {
  const { rows: [counts] } = await pool.query(`SELECT
    (SELECT count(*)::int FROM hospitals) AS hospitals,
    (SELECT count(*)::int FROM branches) AS branches,
    (SELECT count(*)::int FROM specialties) AS specialties,
    (SELECT count(*)::int FROM rooms) AS rooms,
    (SELECT count(*)::int FROM doctors) AS doctors,
    (SELECT count(*)::int FROM doctor_assignments) AS assignments,
    (SELECT count(*)::int FROM doctor_specialties) AS doctor_specialties,
    (SELECT count(*)::int FROM medical_services WHERE service_code LIKE 'DEMO_SERVICE_%') AS services,
    (SELECT count(*)::int FROM service_prices JOIN medical_services USING (medical_service_id)
      WHERE service_code LIKE 'DEMO_SERVICE_%') AS prices,
    (SELECT count(*)::int FROM holidays) AS holidays`);
  assert.deepEqual(counts, {
    hospitals: 1, branches: 2, specialties: 6, rooms: 10, doctors: 8,
    assignments: 8, doctor_specialties: 8, services: 5, prices: 5, holidays: 2,
  });
  const { rows: published } = await pool.query(`SELECT
    (starts_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date - (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS day,
    count(DISTINCT doctor_id)::int AS doctors
    FROM doctor_schedules WHERE status='PUBLISHED' GROUP BY 1 ORDER BY 1`);
  assert.deepEqual(published, Array.from({ length: 14 }, (_, i) => ({ day: i + 1, doctors: 4 })));
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM doctor_schedules")).rows[0].n, 56);
  const { rows: [events] } = await pool.query(`SELECT count(*)::int AS total,
    count(DISTINCT aggregate_id)::int AS schedules FROM outbox_events
    WHERE payload->>'correlationId'='provider-demo-seed' AND payload->'data'->>'changeType'='PUBLISHED'`);
  assert.deepEqual(events, { total: 56, schedules: 56 });

});

test("seed reruns exclude branch and global holidays in the upcoming window", async () => {
  const holidayDatabase = database + "_holidays";
  await adminPool.query("CREATE DATABASE " + holidayDatabase);
  const holidayUrl = new URL(url);
  holidayUrl.pathname = "/" + holidayDatabase;
  const holidayPool = new Pool({ connectionString: holidayUrl.toString() });
  try {
    const { migrate } = await import("../dist/database/migrate.js");
    await migrate(holidayPool);
    const seed = await readFile(new URL("../seeds/demo.sql", import.meta.url), "utf8");
    await holidayPool.query(seed);
    await holidayPool.query("DELETE FROM doctor_schedules");
    await holidayPool.query(`INSERT INTO holidays (branch_id, holiday_date, holiday_name)
      SELECT branch_id, (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date + 7, 'Branch holiday test'
      FROM branches WHERE branch_code='DEMO_BRANCH'
      UNION ALL
      SELECT NULL::uuid, (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date + 10, 'Global holiday test'`);
    await holidayPool.query(seed);
    await holidayPool.query(seed);
    const { rows } = await holidayPool.query(`SELECT
      (starts_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date - (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS day,
      count(*)::int AS schedules FROM doctor_schedules GROUP BY 1 ORDER BY 1`);
    assert.deepEqual(rows, Array.from({ length: 14 }, (_, i) => ({
      day: i + 1, schedules: i + 1 === 7 ? 2 : 4,
    })).filter(({ day }) => day !== 10));
    const { rows: [counts] } = await holidayPool.query(`SELECT
      (SELECT count(*)::int FROM doctor_schedules) AS schedules,
      (SELECT count(*)::int FROM holidays) AS holidays,
      (SELECT count(*)::int FROM doctor_schedules s JOIN holidays h
        ON h.holiday_date=(s.starts_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date
        AND (h.branch_id IS NULL OR h.branch_id=s.branch_id)) AS blocked`);
    assert.deepEqual(counts, { schedules: 50, holidays: 4, blocked: 0 });
    await holidayPool.query(await readFile(new URL("./database-smoke.sql", import.meta.url), "utf8"));
  } finally {
    await holidayPool.end();
    await adminPool.query("DROP DATABASE " + holidayDatabase);
  }
});

test("credentials require consistent verification and remain internal", async () => {
  const { rows: [doctor] } = await pool.query("SELECT doctor_id FROM doctors WHERE doctor_code='DEMO_DOCTOR'");
  const { rows: [credential] } = await pool.query(`INSERT INTO credentials
    (doctor_id, credential_type, credential_number, issuer, issued_at)
    VALUES ($1, 'LICENSE', 'DEMO-LICENSE', 'Demo issuer', DATE '2025-01-01')
    RETURNING credential_id, verification_status`, [doctor.doctor_id]);
  assert.equal(credential.verification_status, "PENDING");
  await assert.rejects(pool.query("UPDATE credentials SET verification_status='VERIFIED' WHERE credential_id=$1", [credential.credential_id]), { code: "23514" });
  await pool.query("UPDATE credentials SET verification_status='VERIFIED', verified_at=now(), verified_by_user_id=$2 WHERE credential_id=$1", [credential.credential_id, userId]);
  const { data } = await call("getDoctor", undefined, { params: { doctorId: doctor.doctor_id }, token: null });
  assert.ok(!JSON.stringify(data).includes("DEMO-LICENSE"));
  assert.equal(data.credentials, undefined);
});

test("catalog, doctor, assignment, shift CRUD cover their contract operations", async () => {
  const fixtures = [
    [
      "Hospital",
      "Hospitals",
      "hospitalId",
      () => ({ hospitalCode: "TEST_H", hospitalName: "Integration Hospital" }),
    ],
    [
      "Branch",
      "Branches",
      "branchId",
      () => ({
        hospitalId: ids.hospitalId,
        branchCode: "TEST_B",
        branchName: "Integration Branch",
      }),
    ],
    [
      "Specialty",
      "Specialties",
      "specialtyId",
      () => ({ specialtyCode: "TEST_SP", specialtyName: "General Medicine" }),
    ],
    [
      "Room",
      "Rooms",
      "roomId",
      () => ({
        branchId: ids.branchId,
        roomCode: "TEST_R",
        roomName: "Room One",
      }),
    ],
    [
      "Doctor",
      "Doctors",
      "doctorId",
      () => ({
        userId,
        doctorCode: "TEST_D",
        firstName: "Test",
        lastName: "Doctor",
        displayName: "Test Doctor",
      }),
    ],
    [
      "WorkShift",
      "WorkShifts",
      "shiftId",
      () => ({
        branchId: ids.branchId,
        shiftCode: "TEST_AM",
        shiftName: "Morning",
        startsAtTime: "08:00:00",
        endsAtTime: "12:00:00",
      }),
    ],
    [
      "MedicalService",
      "MedicalServices",
      "medicalServiceId",
      () => ({
        serviceCode: "TEST_SVC",
        specialtyId: ids.specialtyId,
        serviceName: "Consultation",
      }),
    ],
    [
      "ServicePrice",
      "ServicePrices",
      "servicePriceId",
      () => ({
        medicalServiceId: ids.medicalServiceId,
        amount: 100000,
        effectiveFrom: "2030-01-01",
      }),
    ],
    [
      "Holiday",
      "Holidays",
      "holidayId",
      () => ({
        branchId: ids.branchId,
        holidayDate: "2030-01-01",
        holidayName: "Test Holiday",
      }),
    ],
  ];
  for (const [singular, plural, idKey, makeBody] of fixtures) {
    const body = makeBody();
    const created = await call("create" + singular, body);
    ids[idKey] = created.data[idKey];
    assert.ok(ids[idKey]);
    await call("list" + plural);
    const params = { [idKey]: ids[idKey], workShiftId: ids.shiftId };
    await call("get" + singular, undefined, { params });
    const update = ops.find((op) => op.operationId === "update" + singular);
    if (update) {
      const nameKey = Object.keys(body).find((key) => key.endsWith("Name"));
      await call(
        update.operationId,
        nameKey ? { [nameKey]: body[nameKey] + " Updated" } : body,
        { params },
      );
    }
    if (ops.some((op) => op.operationId === "change" + singular + "Status")) {
      await call(
        "change" + singular + "Status",
        { status: "INACTIVE", reason: "Integration status change" },
        { params },
      );
      await call("get" + singular, undefined, { params, token: null, status: 404 });
      const publicList = await call("list" + plural, undefined, { token: null, query: "?size=100" });
      assert.ok(publicList.data.every((item) => item[idKey] !== ids[idKey]));
      await call("get" + singular, undefined, { params });
      await call(
        "change" + singular + "Status",
        { status: "ACTIVE", reason: "Integration status restoration" },
        { params },
      );
    }
  }
  await call(
    "replaceDoctorSpecialties",
    { specialtyIds: [ids.specialtyId], primarySpecialtyId: ids.specialtyId },
    { params: { doctorId: ids.doctorId } },
  );
  await call("listDoctorSpecialties", undefined, {
    params: { doctorId: ids.doctorId },
  });
  const assignment = {
    doctorId: ids.doctorId,
    specialtyId: ids.specialtyId,
    branchId: ids.branchId,
    roomId: ids.roomId,
    validFrom: "2026-01-01",
  };
  const created = await call("createDoctorAssignment", assignment);
  ids.assignmentId = created.data.assignmentId;
  await call("listDoctorAssignments");
  await call("getDoctorAssignment", undefined, {
    params: { doctorAssignmentId: ids.assignmentId },
  });
  await call(
    "updateDoctorAssignment",
    { isPrimary: true },
    { params: { doctorAssignmentId: ids.assignmentId } },
  );
  const extra = await call("createDoctorAssignment", {
    ...assignment,
    validFrom: "2025-01-01",
    validTo: "2025-12-31",
  });
  await call("deleteDoctorAssignment", undefined, {
    params: { doctorAssignmentId: extra.data.assignmentId },
  });
  await call("deleteServicePrice", undefined, {
    params: { servicePriceId: ids.servicePriceId },
  });
  await call("deleteHoliday", undefined, {
    params: { holidayId: ids.holidayId },
  });
});

test("catalog mutations reject missing reasons, active room dependencies and stale edits", async () => {
  const params = { branchId: ids.branchId };
  for (const operation of ["changeBranchStatus", "updateBranch"]) {
    await call(operation, { status: "INACTIVE" }, { params, status: 422 });
    await call(operation, { status: "INACTIVE", reason: "   " }, { params, status: 422 });
    const conflict = await call(operation, { status: "INACTIVE", reason: "Maintenance" }, { params, status: 409 });
    assert.equal(conflict.error.code, "ACTIVE_ROOM_DEPENDENCY");
  }
  const roomParams = { roomId: ids.roomId };
  const { data: before } = await call("getRoom", undefined, { params: roomParams });
  const headers = { "X-Expected-Updated-At": before.updatedAt };
  await call("changeRoomStatus", { status: "INACTIVE", reason: "Room maintenance" }, { params: roomParams, headers });
  const stale = await call("updateRoom", { roomName: "Stale edit" }, { params: roomParams, headers, status: 409 });
  assert.equal(stale.error.code, "STALE_RESOURCE_VERSION");
  const { rows: [audit] } = await pool.query(`SELECT actor_user_id, reason, before_data, after_data
    FROM provider_audit_logs WHERE entity_id=$1 ORDER BY audit_id DESC LIMIT 1`, [ids.roomId]);
  assert.equal(audit.actor_user_id, userId);
  assert.equal(audit.reason, "Room maintenance");
  assert.equal(audit.before_data.status, "ACTIVE");
  assert.equal(audit.after_data.status, "INACTIVE");
  await call("changeRoomStatus", { status: "ACTIVE", reason: "Maintenance complete" }, { params: roomParams });
});

test("catalog deactivation rejects future published schedules without active rooms", async () => {
  const { data: hospital } = await call("createHospital", {
    hospitalCode: "SCHEDULE_DEPENDENCY_H", hospitalName: "Schedule dependency hospital",
  });
  const { data: branch } = await call("createBranch", {
    hospitalId: hospital.hospitalId, branchCode: "SCHEDULE_DEPENDENCY_B", branchName: "Schedule dependency branch",
  });
  await call("createDoctorAssignment", {
    doctorId: ids.doctorId, specialtyId: ids.specialtyId, branchId: branch.branchId,
    validFrom: "2020-01-01",
  });
  const startsAt = new Date(Date.now() + 30 * 86400000);
  startsAt.setUTCHours(1, 0, 0, 0);
  const { data: schedule } = await call("createDoctorSchedule", {
    doctorId: ids.doctorId, specialtyId: ids.specialtyId, branchId: branch.branchId,
    startsAt: startsAt.toISOString(), endsAt: new Date(startsAt.getTime() + 3600000).toISOString(),
    status: "PUBLISHED",
  });
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM rooms WHERE branch_id=$1", [branch.branchId])).rows[0].n, 0);
  const auditCount = async () => (await pool.query(`SELECT count(*)::int AS n FROM provider_audit_logs
    WHERE entity_id=ANY($1::uuid[])`, [[hospital.hospitalId, branch.branchId]])).rows[0].n;
  const beforeAudits = await auditCount();
  const mutations = [
    ["changeHospitalStatus", { hospitalId: hospital.hospitalId }],
    ["updateHospital", { hospitalId: hospital.hospitalId }],
    ["changeBranchStatus", { branchId: branch.branchId }],
    ["updateBranch", { branchId: branch.branchId }],
  ];
  for (const [operation, params] of mutations) {
    const conflict = await call(operation, { status: "INACTIVE", reason: "Maintenance" }, { params, status: 409 });
    assert.equal(conflict.error.code, "PUBLISHED_SCHEDULE_DEPENDENCY");
  }
  assert.equal(await auditCount(), beforeAudits);
  assert.equal((await call("getHospital", undefined, { params: { hospitalId: hospital.hospitalId } })).data.status, "ACTIVE");
  assert.equal((await call("getBranch", undefined, { params: { branchId: branch.branchId } })).data.status, "ACTIVE");
  await call("cancelDoctorSchedule", { reason: "Dependency test complete" }, { params: { scheduleId: schedule.scheduleId } });
  for (const [operation, params] of mutations) {
    await call(operation, { status: "INACTIVE", reason: "Maintenance" }, { params });
  }
});

test("catalog timestamps advance beyond millisecond versions and reject malformed headers", async () => {
  const params = { roomId: ids.roomId };
  await pool.query("UPDATE rooms SET updated_at=date_trunc('milliseconds', now()+interval '1 hour') WHERE room_id=$1", [ids.roomId]);
  const { data: before } = await call("getRoom", undefined, { params });
  const { data: after } = await call("updateRoom", { roomName: "Version update" }, {
    params, headers: { "X-Expected-Updated-At": before.updatedAt },
  });
  assert.equal(Date.parse(after.updatedAt) - Date.parse(before.updatedAt), 1);
  const stale = await call("updateRoom", { roomName: "Lost update" }, {
    params, headers: { "X-Expected-Updated-At": before.updatedAt }, status: 409,
  });
  assert.equal(stale.error.code, "STALE_RESOURCE_VERSION");
  await call("updateRoom", { roomName: "Invalid header" }, {
    params, headers: { "X-Expected-Updated-At": "invalid-date" }, status: 400,
  });
  assert.equal((await call("getRoom", undefined, { params })).data.roomName, "Version update");
});

test("branch catalog managers retain public global catalogs without private access", async () => {
  const { rows: [branch] } = await pool.query("SELECT branch_id FROM branches WHERE branch_code='DEMO_BRANCH'");
  const branchToken = await token([{ permission: "catalog.manage", scope: "BRANCH", branchIds: [branch.branch_id] }]);
  const resources = [
    { table: "hospitals", id: "hospitalId", column: "hospital_id", singular: "Hospital", plural: "Hospitals",
      body: { hospitalCode: "BRANCH_PUBLIC_H", hospitalName: "Branch public hospital" } },
    { table: "specialties", id: "specialtyId", column: "specialty_id", singular: "Specialty", plural: "Specialties",
      body: { specialtyCode: "BRANCH_PUBLIC_S", specialtyName: "Branch public specialty" } },
    { table: "medical_services", id: "medicalServiceId", column: "medical_service_id", singular: "MedicalService", plural: "MedicalServices",
      body: { serviceCode: "BRANCH_PUBLIC_M", serviceName: "Branch public service", branchIds: [branch.branch_id] } },
  ];
  for (const resource of resources) {
    const { data: created } = await call("create" + resource.singular, resource.body);
    const params = { [resource.id]: created[resource.id] };
    const guestList = await call("list" + resource.plural, undefined, { token: null });
    const branchList = await call("list" + resource.plural, undefined, { token: branchToken });
    assert.ok(guestList.data.length > 0);
    assert.deepEqual(branchList.data, guestList.data);
    const guestDetail = await call("get" + resource.singular, undefined, { params, token: null });
    const branchDetail = await call("get" + resource.singular, undefined, { params, token: branchToken });
    assert.deepEqual(branchDetail.data, guestDetail.data);
    assert.equal(branchDetail.data.branchIds, undefined);
    const name = Object.keys(resource.body).find((key) => key.endsWith("Name"));
    await call("update" + resource.singular, { [name]: "Out of scope edit" }, {
      params, token: branchToken, status: 403,
    });
    await pool.query(`UPDATE ${resource.table} SET status='INACTIVE' WHERE ${resource.column}=$1`, [created[resource.id]]);
    const globalDetail = await call("get" + resource.singular, undefined, { params });
    assert.equal(globalDetail.data.status, "INACTIVE");
    await call("get" + resource.singular, undefined, { params, token: branchToken, status: 404 });
    const hidden = await call("list" + resource.plural, undefined, { token: branchToken, query: "?status=INACTIVE" });
    assert.deepEqual(hidden.data, []);
    if (resource.table === "medical_services") assert.deepEqual(globalDetail.data.branchIds, [branch.branch_id]);
  }
});

test("doctor assignments reject overlapping creates and updates", async () => {
  const assignment = {
    doctorId: ids.doctorId,
    specialtyId: ids.specialtyId,
    branchId: ids.branchId,
  };
  const result = await call("createDoctorAssignment", {
    ...assignment, roomId: ids.roomId, validFrom: "2026-02-01",
  }, { status: 409 });
  assert.equal(result.error.code, "RESOURCE_CONFLICT");
  const first = await call("createDoctorAssignment", {
    ...assignment, validFrom: "2027-01-01", validTo: "2027-01-31",
  });
  await call("createDoctorAssignment", {
    ...assignment, validFrom: "2027-01-31",
  }, { status: 409 });
  await call("createDoctorAssignment", {
    ...assignment, validFrom: "2027-02-01",
  });
  await call("updateDoctorAssignment", { validTo: "2027-02-01" }, {
    params: { doctorAssignmentId: first.data.assignmentId },
    status: 409,
  });
  await call("updateDoctorAssignment", { validTo: "2026-12-31" }, {
    params: { doctorAssignmentId: first.data.assignmentId },
    status: 422,
  });
});

let currentPriceId;
test("service prices reject overlapping periods", async () => {
  const price = { medicalServiceId: ids.medicalServiceId, amount: 100000 };
  const current = await call("createServicePrice", {
    ...price,
    effectiveFrom: "2020-01-01",
  });
  currentPriceId = current.data.servicePriceId;
  await call("createServicePrice", { ...price, currency: "USD", effectiveFrom: "2025-01-01" }, { status: 409 });
  const previous = await call("createServicePrice", {
    ...price, effectiveFrom: "2019-01-01", effectiveTo: "2019-12-31",
  });
  const params = { servicePriceId: previous.data.servicePriceId };
  await call("updateServicePrice", { effectiveTo: "2020-01-01" }, { params, status: 409 });
  await call("updateServicePrice", { effectiveTo: "2018-12-31" }, { params, status: 422 });
  await call("deleteServicePrice", undefined, { params, status: 409 });
});

test("service prices reject deletion after the start date", async () => {
  const params = { servicePriceId: currentPriceId };
  const result = await call("deleteServicePrice", undefined, { params, status: 409 });
  assert.equal(result.error.code, "SERVICE_PRICE_ALREADY_EFFECTIVE");
  await call("getServicePrice", undefined, { params });
});

test("public price reads default to today's effective period", async () => {
  const { data: service } = await call("createMedicalService", {
    serviceCode: "TEST_PUBLIC_PRICE",
    serviceName: "Public price test",
  });
  const medicalServiceId = service.medicalServiceId;
  const { rows: [dates] } = await pool.query(`SELECT
    (today - 2)::text AS older, (today - 1)::text AS yesterday,
    today::text AS today, (today + 1)::text AS tomorrow
    FROM (SELECT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS today) clinic`);
  const prices = await Promise.all([
    call("createServicePrice", { medicalServiceId, amount: 100, effectiveFrom: dates.older, effectiveTo: dates.yesterday }),
    call("createServicePrice", { medicalServiceId, amount: 200, effectiveFrom: dates.today, effectiveTo: dates.today }),
    call("createServicePrice", { medicalServiceId, amount: 300, effectiveFrom: dates.tomorrow }),
  ]);
  const query = "?medicalServiceId=" + medicalServiceId;
  const publicPrices = await call("listServicePrices", undefined, { token: null, query });
  assert.deepEqual(publicPrices.data.map((price) => price.amount), [200]);
  const historical = await call("listServicePrices", undefined, { token: null, query: query + "&effectiveOn=" + dates.yesterday });
  assert.deepEqual(historical.data.map((price) => price.amount), [100]);
  for (const { data } of [prices[0], prices[2]]) {
    const params = { servicePriceId: data.servicePriceId };
    await call("getServicePrice", undefined, { params, token: null, status: 404 });
    await call("getServicePrice", undefined, { params });
  }
  const adminPrices = await call("listServicePrices", undefined, { query });
  assert.equal(adminPrices.data.length, 3);
});

test("directory filters by name, location and branch with effective branch pricing", async () => {
  const branchId = ids.branchId;
  const { rows: [alternate] } = await pool.query("SELECT branch_id FROM branches WHERE branch_code='DEMO_BRANCH_2'");
  const alternateBranchId = alternate.branch_id;
  await call("updateBranch", { province: "TP. Hồ Chí Minh", district: "Quận 1" }, { params: { branchId } });
  const branchQuery = new URLSearchParams({ keyword: "test_b", province: "TP. Hồ Chí Minh", district: "quận 1" });
  const filteredBranches = await call("listBranches", undefined, { token: null, query: "?" + branchQuery });
  assert.deepEqual(filteredBranches.data.map((branch) => branch.branchId), [branchId]);
  const unknownLocation = await call("listBranches", undefined, { token: null, query: "?district=missing" });
  assert.deepEqual(unknownLocation.data, []);
  assert.equal(unknownLocation.meta.totalElements, 0);

  const service = await call("createMedicalService", {
    serviceCode: "TEST_DIRECTORY",
    serviceName: "Branch Directory Test",
    branchIds: [branchId],
  });
  const medicalServiceId = service.data.medicalServiceId;
  assert.deepEqual(service.data.branchIds, [branchId]);
  const listServices = (branch) => call("listMedicalServices", undefined, {
    token: null, query: "?keyword=test_directory&branchId=" + branch,
  });
  assert.deepEqual((await listServices(branchId)).data.map((item) => item.medicalServiceId), [medicalServiceId]);
  assert.deepEqual((await listServices(alternateBranchId)).data, []);
  for (const operation of ["listMedicalServices", "listServicePrices"]) {
    await call(operation, undefined, { token: null, query: "?branchId=invalid", status: 400 });
  }
  await call("updateMedicalService", { branchIds: [randomUUID()] }, { params: { medicalServiceId }, status: 422 });
  await call("updateMedicalService", { branchIds: [] }, { params: { medicalServiceId } });
  assert.deepEqual((await listServices(alternateBranchId)).data.map((item) => item.medicalServiceId), [medicalServiceId]);

  const price = { medicalServiceId, amount: 150, effectiveFrom: "2020-01-01" };
  await call("createServicePrice", price);
  const branchToken = await token([{ permission: "catalog.manage", scope: "BRANCH", branchIds: [branchId] }]);
  await call("createServicePrice", { ...price, branchId: alternateBranchId }, { token: branchToken, status: 403 });
  const override = await call("createServicePrice", { ...price, amount: 250, branchId }, { token: branchToken });
  assert.equal(override.data.branchId, branchId);
  await call("createServicePrice", { ...price, branchId }, { status: 409 });
  const listPrices = (branch) => call("listServicePrices", undefined, {
    token: null, query: "?medicalServiceId=" + medicalServiceId + (branch ? "&branchId=" + branch : ""),
  });
  assert.deepEqual((await listPrices(branchId)).data.map((item) => item.amount), [250]);
  assert.deepEqual((await listPrices(alternateBranchId)).data.map((item) => item.amount), [150]);
  assert.deepEqual((await listPrices()).data.map((item) => item.amount), [150]);
  const publicPrice = await call("getServicePrice", undefined, {
    token: null, params: { servicePriceId: override.data.servicePriceId },
  });
  assert.equal(publicPrice.data.amount, 250);
});

test("effective period constraints serialize conflicting writes on a fresh DB", async () => {
  const freshDatabase = database + "_fresh";
  await adminPool.query("CREATE DATABASE " + freshDatabase);
  const freshUrl = new URL(url);
  freshUrl.pathname = "/" + freshDatabase;
  const freshPool = new Pool({ connectionString: freshUrl.toString() });
  try {
    const { migrate } = await import("../dist/database/migrate.js");
    await migrate(freshPool);
    await migrate(freshPool);
    await freshPool.query(await readFile(new URL("../seeds/demo.sql", import.meta.url), "utf8"));
    await freshPool.query(await readFile(new URL("../seeds/demo.sql", import.meta.url), "utf8"));
    await freshPool.query(await readFile(new URL("database-smoke.sql", import.meta.url), "utf8"));
    await freshPool.query(`INSERT INTO medical_services (service_code, service_name)
      VALUES ('CONCURRENT_TEST', 'Concurrent writes test')`);
    const first = await freshPool.connect();
    const second = await freshPool.connect();
    try {
      const writes = [
        (client, start) => client.query(`INSERT INTO doctor_assignments
          (doctor_id, specialty_id, branch_id, valid_from)
          SELECT a.doctor_id, a.specialty_id, a.branch_id, $1::date
          FROM doctor_assignments a JOIN doctors d USING (doctor_id)
          WHERE a.room_id IS NOT NULL AND d.doctor_code='DEMO_DOCTOR'`, [start]),
        (client, start) => client.query(`INSERT INTO service_prices (medical_service_id, amount, effective_from)
          SELECT medical_service_id, 100, $1::date FROM medical_services WHERE service_code='CONCURRENT_TEST'`, [start]),
      ];
      for (const write of writes) {
        let competing;
        let transactionOpen = false;
        try {
          await first.query("BEGIN");
          transactionOpen = true;
          const inserted = await write(first, "2026-01-01");
          assert.equal(inserted.rowCount, 1);
          // Establish the first uncommitted row before the competing insert to avoid an exclusion-index deadlock.
          competing = Promise.allSettled([write(second, "2026-01-02")]);
          await first.query("COMMIT");
          transactionOpen = false;
          const [failed] = await competing;
          assert.equal(failed.status, "rejected");
          assert.equal(failed.reason.code, "23P01");
        } finally {
          if (transactionOpen) await first.query("ROLLBACK");
          await competing;
        }
      }
    } finally {
      second.release();
      first.release();
    }
  } finally {
    await freshPool.end();
    await adminPool.query("DROP DATABASE " + freshDatabase);
  }
});

test("catalog mutations reject missing reasons, active room dependencies and stale edits", async () => {
  const params = { branchId: ids.branchId };
  for (const operation of ["changeBranchStatus", "updateBranch"]) {
    await call(operation, { status: "INACTIVE" }, { params, status: 422 });
    await call(operation, { status: "INACTIVE", reason: "   " }, { params, status: 422 });
    const conflict = await call(operation, { status: "INACTIVE", reason: "Maintenance" }, { params, status: 409 });
    assert.equal(conflict.error.code, "ACTIVE_ROOM_DEPENDENCY");
  }
  const roomParams = { roomId: ids.roomId };
  const { data: before } = await call("getRoom", undefined, { params: roomParams });
  const headers = { "X-Expected-Updated-At": before.updatedAt };
  await call("changeRoomStatus", { status: "INACTIVE", reason: "Room maintenance" }, { params: roomParams, headers });
  const stale = await call("updateRoom", { roomName: "Stale edit" }, { params: roomParams, headers, status: 409 });
  assert.equal(stale.error.code, "STALE_RESOURCE_VERSION");
  await call("createDoctorAssignment", {
    doctorId: ids.doctorId, specialtyId: ids.specialtyId,
    branchId: ids.branchId, roomId: ids.roomId, validFrom: "2030-01-01",
  }, { status: 422 });
  const { rows: [audit] } = await pool.query(`SELECT actor_user_id, reason, before_data, after_data
    FROM provider_audit_logs WHERE entity_id=$1 ORDER BY audit_id DESC LIMIT 1`, [ids.roomId]);
  assert.equal(audit.actor_user_id, userId);
  assert.equal(audit.reason, "Room maintenance");
  assert.equal(audit.before_data.status, "ACTIVE");
  assert.equal(audit.after_data.status, "INACTIVE");
  await call("changeRoomStatus", { status: "ACTIVE", reason: "Maintenance complete" }, { params: roomParams });
  const inactive = await call("createSpecialty", {
    specialtyCode: "TEST_INACTIVE", specialtyName: "Inactive specialty", status: "INACTIVE",
  });
  const rejected = await call("replaceDoctorSpecialties", { specialtyIds: [inactive.data.specialtyId] }, {
    params: { doctorId: ids.doctorId }, status: 422,
  });
  assert.equal(rejected.error.code, "INACTIVE_DOCTOR_SPECIALTY");
});

test("public fields, self profiles, scope and invalid requests", async () => {
  const list = await call("listDoctors", undefined, { token: null });
  assert.ok(list.data.length);
  assert.ok(!("userId" in list.data[0]));
  assert.ok(!("licenseNumber" in list.data[0]));
  await call("getMyDoctorProfile", undefined, { token: selfToken });
  await call(
    "updateMyDoctorProfile",
    { biography: "Updated by self" },
    { token: selfToken },
  );
  await call(
    "updateMyDoctorProfile",
    { workStatus: "SUSPENDED" },
    { token: selfToken, status: 422 },
  );
  await call("getMyDoctorProfile", undefined, { token: null, status: 401 });
  const other = await token(
    [{ permission: "doctor.profile.read.self", scope: "SELF" }],
    randomUUID(),
  );
  await call("getMyDoctorProfile", undefined, { token: other, status: 404 });
  const branch = await token([
    {
      permission: "doctor.assignment.manage",
      scope: "BRANCH",
      branchIds: [randomUUID()],
    },
  ]);
  await call(
    "updateDoctorAssignment",
    { isPrimary: false },
    {
      token: branch,
      status: 403,
      params: { doctorAssignmentId: ids.assignmentId },
    },
  );
  await call("listSpecialties", undefined, { status: 400, query: "?size=101" });
  await call("listSpecialties", undefined, {
    status: 400,
    query: "?sort=specialtyName;DROP,asc",
  });
  const empty = await call("listSpecialties", undefined, {
    query: "?keyword=missing-value",
  });
  assert.deepEqual(empty.data, []);
  assert.equal(empty.meta.totalElements, 0);
  await call(
    "createSpecialty",
    { specialtyCode: "INVALID", specialtyName: "Bad", injected: "value" },
    { status: 422 },
  );
  await call("listSpecialties", undefined, {
    token: await token([], userId, "access", { exp: "-1s" }),
    status: 401,
  });
});

test("idempotency handles concurrent retries and payload conflicts atomically", async () => {
  const key = randomUUID();
  const body = { specialtyCode: "IDEMPOTENT", specialtyName: "Replay" };
  const options = { headers: { "Idempotency-Key": key } };
  const results = await Promise.all([
    call("createSpecialty", body, options),
    call("createSpecialty", body, options),
  ]);
  assert.deepEqual(results[0], results[1]);
  await call(
    "createSpecialty",
    { ...body, specialtyName: "Different" },
    { ...options, status: 409 },
  );
  const count = await pool.query(
    "SELECT count(*)::int AS n FROM specialties WHERE specialty_code='IDEMPOTENT'",
  );
  assert.equal(count.rows[0].n, 1);
});

test("idempotency can replay before 48 hours and replaces expired results", async () => {
  const key = randomUUID();
  const options = { headers: { "Idempotency-Key": key } };
  const body = { specialtyCode: "TTL_ORIGINAL", specialtyName: "Original TTL" };
  const original = await call("createSpecialty", body, options);
  const expiry = () => pool.query(`SELECT extract(epoch FROM (expires_at-now()))::int AS seconds
    FROM idempotency_records WHERE idempotency_key=$1`, [key]);
  assert.ok((await expiry()).rows[0].seconds >= 172790);
  await pool.query("UPDATE idempotency_records SET expires_at=now()+interval '1 hour' WHERE idempotency_key=$1", [key]);
  assert.deepEqual(await call("createSpecialty", body, options), original);
  await pool.query("UPDATE idempotency_records SET expires_at=now()-interval '1 second' WHERE idempotency_key=$1", [key]);
  const replacement = await call("createSpecialty", { ...body, specialtyCode: "TTL_REPLACEMENT" }, options);
  assert.notEqual(replacement.data.specialtyId, original.data.specialtyId);
  assert.ok((await expiry()).rows[0].seconds >= 172790);
});

test("TTL migration extends only replay records still active on upgrade", async () => {
  const upgradeDatabase = database + "_ttl";
  const upgradeUrl = new URL(url);
  upgradeUrl.pathname = "/" + upgradeDatabase;
  await adminPool.query("CREATE DATABASE " + upgradeDatabase);
  const upgradePool = new Pool({ connectionString: upgradeUrl.toString() });
  try {
    await upgradePool.query(await readFile(new URL("../provider_resource.sql", import.meta.url), "utf8"));
    const baseline = "001_provider_runtime.sql";
    const sql = await readFile(new URL(`../migrations/${baseline}`, import.meta.url), "utf8");
    await upgradePool.query(sql);
    await upgradePool.query(`CREATE TABLE schema_migrations (
      version TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
    await upgradePool.query("INSERT INTO schema_migrations (version, checksum) VALUES ($1, $2)", [baseline, createHash("sha256").update(sql).digest("hex")]);
    await upgradePool.query(`INSERT INTO idempotency_records
      (principal_key, operation_id, idempotency_key, payload_hash, response_status, expires_at)
      VALUES ('p', 'create', 'active', 'hash', 201, now()+interval '1 hour'),
             ('p', 'create', 'expired', 'hash', 201, now()-interval '1 hour')`);
    const { migrate } = await import("../dist/database/migrate.js");
    await migrate(upgradePool);
    await migrate(upgradePool);
    const { rows } = await upgradePool.query(`SELECT idempotency_key AS key,
      round(extract(epoch FROM (expires_at-now())) / 3600)::int AS hours
      FROM idempotency_records ORDER BY idempotency_key`);
    assert.deepEqual(rows, [{ key: "active", hours: 25 }, { key: "expired", hours: -1 }]);
  } finally {
    await upgradePool.end();
    await adminPool.query("DROP DATABASE " + upgradeDatabase);
  }
});

test("Identity failure rolls back creation and the same idempotency key succeeds on recovery", async () => {
  const body = {
    userId: randomUUID(),
    doctorCode: "IAM_RECOVERY",
    firstName: "Recovery",
    lastName: "Doctor",
  };
  const headers = { "Idempotency-Key": randomUUID() };
  const before = identityRequests;
  identityMode = "down";
  try {
    await call("createDoctor", body, { headers, status: 503 });
    assert.equal(identityRequests - before, 2);
    assert.equal(
      (
        await pool.query(
          "SELECT 1 FROM doctors WHERE doctor_code='IAM_RECOVERY'",
        )
      ).rowCount,
      0,
    );
  } finally {
    identityMode = "active";
  }
  await call("createDoctor", body, { headers });
});

test("every protected operation rejects anonymous callers and callers without permissions", async () => {
  const noPermissions = await token([]);
  for (const op of ops.filter((op) => op.security.length > 0)) {
    const params = Object.fromEntries(
      [...op.path.matchAll(/{(\w+)}/g)].map((match) => [
        match[1],
        randomUUID(),
      ]),
    );
    await call(op.operationId, undefined, { params, token: null, status: 401 });
    await call(op.operationId, undefined, {
      params,
      token: noPermissions,
      status: 403,
    });
  }
});

test("schedule lifecycle, overlaps, approved leave splitting, availability and audit", async () => {
  const body = {
    doctorId: ids.doctorId,
    specialtyId: ids.specialtyId,
    branchId: ids.branchId,
    roomId: ids.roomId,
    shiftId: ids.shiftId,
    startsAt: "2030-02-01T01:00:00Z",
    endsAt: "2030-02-01T05:00:00Z",
  };
  const created = await call("createDoctorSchedule", body, {
    token: selfToken,
  });
  const id = created.data.scheduleId;
  await call("listDoctorSchedules", undefined, { token: null });
  await call("getDoctorSchedule", undefined, {
    params: { doctorScheduleId: id },
  });
  const versionHeader = { "X-Expected-Schedule-Version": String(created.data.scheduleVersion) };
  await call(
    "updateDoctorSchedule",
    { endsAt: "2030-02-01T04:00:00Z" },
    { params: { doctorScheduleId: id }, token: selfToken, headers: versionHeader },
  );
  const stale = await call("publishDoctorSchedule", undefined, {
    params: { scheduleId: id }, token: selfToken, headers: versionHeader, status: 409,
  });
  assert.equal(stale.error.code, "STALE_RESOURCE_VERSION");
  await call("cancelDoctorSchedule", {}, { params: { scheduleId: id }, token: selfToken, status: 422 });
  await call("updateDoctorSchedule", { status: "CANCELLED" }, {
    params: { doctorScheduleId: id }, token: selfToken, status: 422,
  });
  await call("publishDoctorSchedule", undefined, {
    params: { scheduleId: id },
    token: selfToken,
  });
  await call("deleteDoctorAssignment", undefined, {
    params: { doctorAssignmentId: ids.assignmentId },
    status: 409,
  });
  const beforeFailure = (
    await pool.query(
      "SELECT (SELECT count(*) FROM outbox_events)::int AS events,(SELECT count(*) FROM provider_audit_logs)::int AS audits",
    )
  ).rows[0];
  await call(
    "createDoctorSchedule",
    { ...body, status: "PUBLISHED" },
    { token: selfToken, status: 409 },
  );
  assert.deepEqual(
    (
      await pool.query(
        "SELECT (SELECT count(*) FROM outbox_events)::int AS events,(SELECT count(*) FROM provider_audit_logs)::int AS audits",
      )
    ).rows[0],
    beforeFailure,
  );
  const adjacent = await call(
    "createDoctorSchedule",
    { ...body, startsAt: "2030-02-01T04:00:00Z", status: "PUBLISHED" },
    { token: selfToken },
  );
  await call(
    "cancelDoctorSchedule",
    { reason: "Integration cancellation" },
    { params: { scheduleId: adjacent.data.scheduleId }, token: selfToken },
  );
  await call(
    "cancelDoctorSchedule",
    { reason: "Integration retry" },
    { params: { scheduleId: adjacent.data.scheduleId }, token: selfToken },
  );
  const leave = await call(
    "createDoctorLeave",
    {
      doctorId: ids.doctorId,
      startsAt: "2030-02-01T02:00:00Z",
      endsAt: "2030-02-01T03:00:00Z",
      reason: "Integration leave",
    },
    { token: selfToken },
  );
  await call("listDoctorLeaves");
  await call("getDoctorLeave", undefined, {
    params: { doctorLeaveId: leave.data.leaveId },
  });
  await call(
    "updateDoctorLeave",
    { reason: "Updated reason" },
    { params: { doctorLeaveId: leave.data.leaveId } },
  );
  const decided = await call(
    "decideDoctorLeave",
    { decision: "APPROVED" },
    { params: { leaveId: leave.data.leaveId } },
  );
  assert.deepEqual(decided.data.affectedScheduleIds, [id]);
  const repeated = await call("decideDoctorLeave", { decision: "APPROVED" }, {
    params: { leaveId: leave.data.leaveId },
  });
  assert.deepEqual(repeated.data.affectedScheduleIds, [id]);
  const replacement = await pool.query(
    "SELECT * FROM doctor_schedules WHERE replaces_schedule_id=$1 ORDER BY starts_at",
    [id],
  );
  assert.equal(replacement.rowCount, 2);
  assert.equal(
    new Date(replacement.rows[0].ends_at).toISOString(),
    "2030-02-01T02:00:00.000Z",
  );
  assert.equal(
    new Date(replacement.rows[1].starts_at).toISOString(),
    "2030-02-01T03:00:00.000Z",
  );
  const query = "?from=2030-02-01T00:00:00Z&to=2030-02-02T00:00:00Z";
  const available = await call("getProviderAvailability", undefined, {
    token: serviceToken,
    query,
  });
  assert.equal(available.length, 2);
  await call("getProviderAvailability", undefined, {
    token: selfToken,
    query,
    status: 403,
  });
  await call("listProviderAuditLogs");
  const events = await pool.query(
    "SELECT payload FROM outbox_events WHERE event_type = 'provider.doctor.schedule.changed.v1' ORDER BY created_at",
  );
  assert.ok(events.rowCount >= 5);
  for (const { payload } of events.rows) {
    assert.equal(payload.aggregateVersion, payload.data.scheduleVersion);
    assert.equal(payload.aggregateId, payload.data.scheduleId);
  }
  assert.ok(
    events.rows.some(
      ({ payload }) => payload.data.changeType === "LEAVE_APPROVED",
    ),
  );
});

test("all v2 writes require a version before touching data, audit or outbox", async () => {
  const before = (await pool.query(`SELECT (SELECT count(*) FROM provider_audit_logs)::int AS audit,
    (SELECT count(*) FROM outbox_events)::int AS outbox`)).rows[0];
  for (const op of ops.filter((op) => op.path.startsWith('/api/v2/provider/'))) {
    const params = Object.fromEntries([...op.path.matchAll(/\{([^}]+)\}/g)].map(([, key]) => [key, randomUUID()]));
    const versionHeader = op.operationId.includes('Schedule') ? 'X-Expected-Schedule-Version' : 'X-Expected-Updated-At';
    const missing = await call(op.operationId, {}, { params, status: 400 });
    assert.equal(missing.error.code, 'PARAMETER_REQUIRED');
    await call(op.operationId, {}, { params, headers: { [versionHeader]: 'bad-version' }, status: 400 });
    await call(op.operationId, {}, { params, token: null, status: 401 });
    await call(op.operationId, {}, { params, token: await token([]), status: 403 });
  }
  const after = (await pool.query(`SELECT (SELECT count(*) FROM provider_audit_logs)::int AS audit,
    (SELECT count(*) FROM outbox_events)::int AS outbox`)).rows[0];
  assert.deepEqual(after, before);
});

test("v2 catalog updates and status changes reject stale versions while v1 remains compatible", async () => {
  const suffix = randomUUID().slice(0, 8);
  const hospital = (await call('createHospital', { hospitalCode: 'V2H' + suffix, hospitalName: 'V2 hospital' })).data;
  const branch = (await call('createBranch', { hospitalId: hospital.hospitalId, branchCode: 'V2B' + suffix, branchName: 'V2 branch' })).data;
  const specialty = (await call('createSpecialty', { specialtyCode: 'V2S' + suffix, specialtyName: 'V2 specialty' })).data;
  const room = (await call('createRoom', { branchId: branch.branchId, roomCode: 'V2R' + suffix, roomName: 'V2 room' })).data;
  for (const [name, row, idField, field] of [
    ['Hospital', hospital, 'hospitalId', 'hospitalName'], ['Branch', branch, 'branchId', 'branchName'],
    ['Specialty', specialty, 'specialtyId', 'specialtyName'], ['Room', room, 'roomId', 'roomName'],
  ]) {
    const params = { [idField]: row[idField] };
    const headers = { 'X-Expected-Updated-At': row.updatedAt };
    const updated = (await call('update' + name + 'V2', { [field]: 'V2 changed' }, { params, headers })).data;
    const auditBefore = (await pool.query('SELECT count(*)::int AS n FROM provider_audit_logs')).rows[0].n;
    const stale = await call('update' + name + 'V2', { [field]: 'Must not overwrite' }, { params, headers, status: 409 });
    assert.equal(stale.error.code, 'STALE_RESOURCE_VERSION');
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM provider_audit_logs')).rows[0].n, auditBefore);
    await call('change' + name + 'StatusV2', { status: 'ACTIVE', reason: 'Confirm active' }, {
      params, headers: { 'X-Expected-Updated-At': updated.updatedAt },
    });
  }
  const legacy = await call('updateRoom', { roomName: 'Legacy client still works' }, { params: { roomId: room.roomId } });
  assert.equal(legacy.data.roomName, 'Legacy client still works');
  const headers = { Authorization: 'Bearer ' + adminToken, 'Content-Type': 'application/json',
    'X-Expected-Updated-At': legacy.data.updatedAt };
  const race = await Promise.all(['First', 'Second'].map((roomName) => fetch(origin + '/api/v2/provider/rooms/' + room.roomId,
    { method: 'PATCH', headers, body: JSON.stringify({ roomName }) })));
  assert.deepEqual(race.map((res) => res.status).sort(), [200, 409]);
});

test("v2 schedule update/publish/cancel use one version sequence and transactional outbox", async () => {
  const fixture = (await pool.query(`SELECT a.* FROM doctor_assignments a JOIN doctors d USING(doctor_id)
    WHERE d.doctor_code='DEMO_DOCTOR' AND a.valid_to IS NULL ORDER BY a.assignment_id LIMIT 1`)).rows[0];
  const created = (await call('createDoctorSchedule', { doctorId: fixture.doctor_id, specialtyId: fixture.specialty_id,
    branchId: fixture.branch_id, roomId: fixture.room_id, startsAt: '2040-02-01T01:00:00Z', endsAt: '2040-02-01T03:00:00Z' })).data;
  const headers = (row) => ({ 'X-Expected-Schedule-Version': String(row.scheduleVersion) });
  const updated = (await call('updateDoctorScheduleV2', { endsAt: '2040-02-01T04:00:00Z' }, {
    params: { doctorScheduleId: created.scheduleId }, headers: headers(created),
  })).data;
  await call('publishDoctorScheduleV2', undefined, { params: { scheduleId: created.scheduleId }, headers: headers(created), status: 409 });
  const published = (await call('publishDoctorScheduleV2', undefined, {
    params: { scheduleId: created.scheduleId }, headers: headers(updated),
  })).data;
  assert.equal(published.status, 'PUBLISHED');
  const cancelled = (await call('cancelDoctorScheduleV2', { reason: 'Test cancellation' }, {
    params: { scheduleId: created.scheduleId }, headers: headers(published),
  })).data;
  assert.equal(cancelled.status, 'CANCELLED');
  assert.equal(cancelled.scheduleVersion, created.scheduleVersion + 3);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM outbox_events WHERE aggregate_id=$1', [created.scheduleId])).rows[0].n, 2);
});

test("cutover disables legacy conditional writes at Provider without blocking v1 reads or v2", async () => {
  const previous = process.env.PROVIDER_ALLOW_LEGACY_WRITES;
  process.env.PROVIDER_ALLOW_LEGACY_WRITES = 'false';
  try {
    const row = (await call('getRoom', undefined, { params: { roomId: ids.roomId } })).data;
    const blocked = await call('updateRoom', { roomName: 'Must not write legacy' }, {
      params: { roomId: ids.roomId }, headers: { 'X-Expected-Updated-At': row.updatedAt }, status: 409,
    });
    assert.equal(blocked.error.code, 'PROVIDER_V2_REQUIRED');
    await call('updateRoomV2', { roomName: row.roomName }, {
      params: { roomId: ids.roomId }, headers: { 'X-Expected-Updated-At': row.updatedAt },
    });
  } finally {
    if (previous === undefined) delete process.env.PROVIDER_ALLOW_LEGACY_WRITES;
    else process.env.PROVIDER_ALLOW_LEGACY_WRITES = previous;
  }
});

test("all 78 non-credential operations have a schema-validated successful HTTP example (9 credential operations have a dedicated suite)", () => {
  assert.deepEqual(
    ops.filter((op) => !op.path.startsWith("/api/v1/provider/credentials")).map((op) => op.operationId).filter((name) => !successful.has(name)),
    [],
  );
});

test("public doctor and specialty lists meet the local p95 target", async (t) => {
  for (const name of ["listDoctors", "listSpecialties"]) {
    await call(name, undefined, { token: null, query: "?page=0&size=20" });
    const samples = [];
    for (let request = 0; request < 30; request++) {
      const start = performance.now();
      await call(name, undefined, { token: null, query: "?page=0&size=20" });
      samples.push(performance.now() - start);
    }
    samples.sort((a, b) => a - b);
    const p95 = samples[Math.ceil(samples.length * 0.95) - 1];
    t.diagnostic(`${name} p95 ${p95.toFixed(1)} ms over ${samples.length} requests`);
    assert.ok(p95 < 300, name + " exceeded 300 ms p95");
  }
});

test(
  "outbox confirms, unroutable messages, failed connection, lease recovery and duplicate delivery",
  { skip: !process.env.PROVIDER_TEST_RABBITMQ_URL },
  async () => {
    const amqp = (await import("amqplib")).default;
    const { OutboxPublisher } = await import("../dist/outbox/publisher.js");
    const rabbit = process.env.PROVIDER_TEST_RABBITMQ_URL;
    const connection = await amqp.connect(rabbit);
    connection.on("error", () => {});
    const channel = await connection.createChannel();
    const publisher = new OutboxPublisher(pool, rabbit);
    const second = new OutboxPublisher(pool, rabbit);
    try {
      await channel.assertExchange("clinic.events", "topic", { durable: true });
      const queue = await channel.assertQueue("", { exclusive: true });
      await channel.bindQueue(
        queue.queue,
        "clinic.events",
        "provider.doctor.schedule.changed.v1",
      );
      const linkedQueue = await channel.assertQueue("", { exclusive: true });
      await channel.bindQueue(
        linkedQueue.queue,
        "clinic.events",
        "provider.doctor.account-linked.v1",
      );
      while (
        (await Promise.all([publisher.tick(), second.tick()])).some(Boolean)
      ) {}
      const pending = await pool.query(
        "SELECT 1 FROM outbox_events WHERE published_at IS NULL",
      );
      assert.equal(pending.rowCount, 0);
      const linkedMessages = [];
      let linkedMessage;
      while ((linkedMessage = await channel.get(linkedQueue.queue, { noAck: false }))) {
        linkedMessages.push(JSON.parse(linkedMessage.content.toString()));
        channel.ack(linkedMessage);
      }
      assert.ok(linkedMessages.length >= 1);
      assert.ok(
        linkedMessages.every(
          (message) => message.eventType === "provider.doctor.account-linked.v1",
        ),
      );
      const messages = [];
      let message;
      while ((message = await channel.get(queue.queue, { noAck: false }))) {
        messages.push(JSON.parse(message.content.toString()));
        channel.ack(message);
      }
      assert.ok(messages.length >= 5);
      const original = messages[0];
      // Model a crash after confirm and before marking published.
      await pool.query(
        "UPDATE outbox_events SET published_at=NULL WHERE event_id=$1",
        [original.eventId],
      );
      await publisher.tick();
      message = await channel.get(queue.queue, { noAck: false });
      assert.ok(message);
      assert.deepEqual(JSON.parse(message.content.toString()), original);
      channel.ack(message);
      await channel.deleteQueue(queue.queue);
      // A shared broker may keep durable queues bound to the real routing key,
      // so the unroutable cases use a key that only this test run knows.
      const isolatedRoutingKey = `provider.test.unroutable.${randomUUID()}`;
      await pool.query(
        "UPDATE outbox_events SET published_at=NULL,routing_key=$2 WHERE event_id=$1",
        [original.eventId, isolatedRoutingKey],
      );
      await publisher.tick();
      let row = (
        await pool.query("SELECT * FROM outbox_events WHERE event_id=$1", [
          original.eventId,
        ])
      ).rows[0];
      assert.equal(row.published_at, null);
      assert.ok(row.last_error);
      const failed = new OutboxPublisher(pool, "amqp://127.0.0.1:1");
      await pool.query(
        "UPDATE outbox_events SET available_at=now() WHERE event_id=$1",
        [original.eventId],
      );
      await failed.tick();
      await failed.stop();
      assert.equal(
        (
          await pool.query(
            "SELECT published_at FROM outbox_events WHERE event_id=$1",
            [original.eventId],
          )
        ).rows[0].published_at,
        null,
      );
      const restored = await channel.assertQueue("", { exclusive: true });
      await channel.bindQueue(restored.queue, "clinic.events", isolatedRoutingKey);
      await pool.query(
        `UPDATE outbox_events SET available_at=now(),locked_by='crashed-worker',
      locked_until=now()-INTERVAL '1 second' WHERE event_id=$1`,
        [original.eventId],
      );
      await second.tick();
      row = (
        await pool.query("SELECT * FROM outbox_events WHERE event_id=$1", [
          original.eventId,
        ])
      ).rows[0];
      assert.ok(row.published_at);
      assert.equal(row.locked_by, null);

      await channel.deleteQueue(restored.queue);
      await pool.query(
        `UPDATE outbox_events SET published_at=NULL, available_at=now(), publish_failures=0
         WHERE event_id=$1`,
        [original.eventId],
      );
      for (const [index, expectedDelay] of [5, 30, 300].entries()) {
        assert.equal(await publisher.tick(), 1);
        const { rows: [retry] } = await pool.query(
          `SELECT publish_failures, published_at, dead_lettered_at,
           EXTRACT(EPOCH FROM available_at-now())::float AS delay
           FROM outbox_events WHERE event_id=$1`,
          [original.eventId],
        );
        assert.equal(retry.publish_failures, index + 1);
        assert.equal(retry.published_at, null);
        assert.equal(retry.dead_lettered_at, null);
        assert.ok(retry.delay > expectedDelay - 2 && retry.delay <= expectedDelay);
        assert.equal(await second.tick(), 0);
        await pool.query("UPDATE outbox_events SET available_at=now() WHERE event_id=$1", [original.eventId]);
      }
      assert.equal(await publisher.tick(), 1);
      const unavailable = new OutboxPublisher(pool, "amqp://127.0.0.1:1");
      try {
        assert.equal(await unavailable.tick(), 1);
        const { rows: [waiting] } = await pool.query(
          "SELECT publish_failures,published_at,dead_lettered_at,last_error FROM outbox_events WHERE event_id=$1",
          [original.eventId],
        );
        assert.deepEqual(waiting, {
          publish_failures: 4, published_at: null, dead_lettered_at: null,
          last_error: "OUTBOX_DEAD_LETTER_FAILED",
        });
      } finally {
        await unavailable.close();
      }
      await pool.query("UPDATE outbox_events SET available_at=now() WHERE event_id=$1", [original.eventId]);
      assert.equal(await second.tick(), 1);
      const deadLetter = await channel.get("dlq.provider.outbox", { noAck: false });
      assert.ok(deadLetter);
      assert.equal(deadLetter.properties.messageId, original.eventId);
      assert.equal(deadLetter.properties.headers["x-correlation-id"], original.correlationId);
      assert.equal(deadLetter.properties.headers["x-original-routing-key"], isolatedRoutingKey);
      assert.deepEqual(JSON.parse(deadLetter.content.toString()), original);
      channel.ack(deadLetter);
      const { rows: [terminal] } = await pool.query(
        "SELECT published_at,dead_lettered_at,locked_by,last_error FROM outbox_events WHERE event_id=$1",
        [original.eventId],
      );
      assert.equal(terminal.published_at, null);
      assert.ok(terminal.dead_lettered_at);
      assert.equal(terminal.locked_by, null);
      assert.equal(terminal.last_error, "OUTBOX_RETRIES_EXHAUSTED");
      assert.equal(await publisher.tick(), 0);
    } finally {
      await publisher.close();
      await second.close();
      await connection.close();
    }
  },
);

test(
  "Provider publishes seed and API schedules to Scheduling, then cancels without losing appointments",
  {
    skip: process.env.PROVIDER_TEST_SCHEDULING !== "1" || !process.env.PROVIDER_TEST_RABBITMQ_URL,
    timeout: 30000,
  },
  async () => {
    const rabbit = process.env.PROVIDER_TEST_RABBITMQ_URL;
    const amqp = (await import("amqplib")).default;
    const { OutboxPublisher } = await import("../dist/outbox/publisher.js");
    const schedulingRoot = new URL("../../scheduling-service/package.json", import.meta.url);
    const requireScheduling = createRequire(schedulingRoot);
    const { Test } = requireScheduling("@nestjs/testing");
    const { AppModule } = requireScheduling("./dist/app.module");
    const { configureApp } = requireScheduling("./dist/app.setup");
    const { APP_CONFIG, resolveConfig } = requireScheduling("./dist/config");
    const { DoctorScheduleConsumer } = requireScheduling("./dist/events/doctor-schedule.consumer");
    const queue = database + ".doctor-schedule";
    const schedulingDatabase = database + "_scheduling";
    const schedulingUrl = new URL(url);
    schedulingUrl.pathname = "/" + schedulingDatabase;
    const signingKey = randomBytes(32);
    const config = resolveConfig(
      JSON.parse(await readFile(new URL("config.json", schedulingRoot), "utf8")),
      {
        PORT: "0",
        SCHEDULING_DB_URL: schedulingUrl.toString(),
        JWT_SIGNING_KEY: signingKey.toString("base64"),
        IDEMPOTENCY_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
        RABBITMQ_URL: rabbit,
        OUTBOX_ENABLED: "false",
        SCHEDULE_CONSUMER_ENABLED: "false",
        SCHEDULE_CONSUMER_QUEUE: queue,
        SCHEDULE_CONSUMER_RETRY_QUEUE: queue + ".retry",
        SCHEDULE_CONSUMER_DEAD_LETTER_QUEUE: queue + ".dead",
      },
    );
    assert.ok(config.ok, JSON.stringify(config.problems));
    await adminPool.query("CREATE DATABASE " + schedulingDatabase);
    const schedulingDb = new Pool({ connectionString: schedulingUrl.toString() });
    const publisher = new OutboxPublisher(pool, rabbit);
    let scheduling;
    let consumerStarted = false;
    const waitFor = async (description, condition) => {
      for (let attempt = 0; attempt < 100; attempt++) {
        if (await condition()) return;
        await delay(50);
      }
      assert.fail(description);
    };
    const flush = async () => {
      while (await publisher.tick()) { /* Publish all ready Provider events. */ }
    };

    try {
      await schedulingDb.query(await readFile(new URL("scheduling_queue.sql", schedulingRoot), "utf8"));
      await schedulingDb.query(`INSERT INTO booking_policies
        (policy_name,policy_type,max_advance_booking_days,max_advance_checkin_days,min_advance_booking_days,
         cancellation_window_minutes,no_show_threshold_minutes,allow_online_cancellation,allow_online_reschedule,
         default_slot_duration_minutes,default_slot_capacity)
        VALUES ('DEFAULT','BOOKING',30,7,0,15,15,true,true,15,1)`);
      const module = await Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(APP_CONFIG).useValue(config.config).compile();
      scheduling = module.createNestApplication({ logger: false });
      configureApp(scheduling);
      await scheduling.listen(0, "127.0.0.1");
      await scheduling.get(DoctorScheduleConsumer).start();
      consumerStarted = true;
      const schedulingOrigin = await scheduling.getUrl();

      // Replay one already published seed event into this isolated Scheduling database.
      const { rows: [seed] } = await pool.query(`UPDATE outbox_events SET published_at=NULL
        WHERE event_id=(SELECT event_id FROM outbox_events
          WHERE payload->>'correlationId'='provider-demo-seed' AND published_at IS NOT NULL ORDER BY event_id LIMIT 1)
        RETURNING aggregate_id`);
      assert.ok(seed);
      await flush();
      await waitFor("Seed schedule did not generate its 12 slots", async () => {
        const result = await schedulingDb.query(
          "SELECT count(*)::int AS n FROM slots WHERE provider_schedule_id=$1 AND slot_status='OPEN'",
          [seed.aggregate_id],
        );
        return result.rows[0].n === 12;
      });

      const { rows: [fixture] } = await pool.query(`SELECT a.doctor_id,a.specialty_id,a.branch_id,a.room_id,w.shift_id,
        ((now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date + 3)::text AS date
        FROM doctor_assignments a JOIN doctors d USING (doctor_id) JOIN work_shifts w USING (branch_id)
        WHERE d.doctor_code='DEMO_DOCTOR_5' AND w.shift_code='DEMO_MORNING'`);
      const body = {
        doctorId: fixture.doctor_id, specialtyId: fixture.specialty_id, branchId: fixture.branch_id,
        roomId: fixture.room_id, shiftId: fixture.shift_id,
        startsAt: fixture.date + "T01:00:00Z", endsAt: fixture.date + "T02:00:00Z",
      };
      const { data: draft } = await call("createDoctorSchedule", body);
      const scheduleId = draft.scheduleId;
      const { data: published } = await call("publishDoctorSchedule", undefined, { params: { scheduleId } });
      await flush();
      await waitFor("Published API schedule did not create four open slots", async () => {
        const result = await schedulingDb.query(
          "SELECT count(*)::int AS n FROM slots WHERE provider_schedule_id=$1 AND slot_status='OPEN'",
          [scheduleId],
        );
        return result.rows[0].n === 4;
      });
      const query = new URLSearchParams({
        doctorId: body.doctorId, branchId: body.branchId, fromDate: fixture.date, toDate: fixture.date,
      });
      const availabilityUrl = schedulingOrigin + "/api/v1/slots/availability?" + query;
      const availability = await fetch(availabilityUrl);
      assert.equal(availability.status, 200);
      const { data: [group] } = await availability.json();
      assert.equal(group.slots.length, 4);
      assert.equal(group.slots[0].remainingCapacity, 1);

      const patientId = randomUUID();
      const authorization = new SignJWT({ patientId, permissions: ["appointment.create.self"] })
        .setProtectedHeader({ alg: "HS256" }).setSubject(randomUUID())
        .setIssuer(config.config.jwt.issuer).setAudience(config.config.jwt.audience).setExpirationTime("5m");
      const bearer = "Bearer " + await authorization.sign(Buffer.from(config.config.jwt.signingKey));
      const post = async (path, payload) => {
        const response = await fetch(schedulingOrigin + path, {
          method: "POST",
          headers: {
            Authorization: bearer, "Content-Type": "application/json", "Idempotency-Key": randomUUID(),
          },
          body: payload === undefined ? undefined : JSON.stringify(payload),
        });
        const result = await response.json();
        assert.equal(response.status, 201, JSON.stringify(result));
        return result.data;
      };
      const reservations = "/api/v1/slot-reservations";
      const first = await post(reservations, { patientId, slotId: group.slots[0].slotId });
      const appointment = await post(reservations + "/" + first.reservationId + "/convert");
      assert.equal(appointment.status, "CONFIRMED");
      const held = await post(reservations, { patientId, slotId: group.slots[1].slotId });
      assert.equal(held.status, "HELD");
      const { data: cancelled } = await call("cancelDoctorSchedule", { reason: "End-to-end cancellation" }, { params: { scheduleId } });
      assert.equal(cancelled.scheduleVersion, published.scheduleVersion + 1);
      await flush();
      await waitFor("Cancelled schedule did not close its slots", async () => {
        const result = await schedulingDb.query(
          "SELECT count(*)::int AS n FROM slots WHERE provider_schedule_id=$1 AND slot_status='CANCELLED'",
          [scheduleId],
        );
        return result.rows[0].n === 4;
      });
      assert.deepEqual((await (await fetch(availabilityUrl)).json()).data, []);
      const { rows: [outcome] } = await schedulingDb.query(`SELECT
        (SELECT reservation_status FROM reservations WHERE reservation_id=$1) AS held,
        (SELECT status FROM appointments WHERE appointment_id=$2) AS appointment,
        EXISTS (SELECT 1 FROM schedule_affected_appointments
          WHERE appointment_id=$2 AND schedule_id=$3) AS affected`,
        [held.reservationId, appointment.appointmentId, scheduleId],
      );
      assert.deepEqual(outcome, { held: "RELEASED", appointment: "CONFIRMED", affected: true });
    } finally {
      await publisher.close();
      await scheduling?.close();
      await schedulingDb.end();
      await adminPool.query("DROP DATABASE " + schedulingDatabase);
      if (consumerStarted) {
        const connection = await amqp.connect(rabbit);
        try {
          const channel = await connection.createChannel();
          for (const name of [queue, queue + ".retry", queue + ".dead"]) await channel.deleteQueue(name);
        } finally {
          await connection.close();
        }
      }
    }
  },
);
