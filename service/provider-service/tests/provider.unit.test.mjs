import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { contract, operations } from "../dist/contract.js";
import { resources, toWire } from "../dist/resources.js";
import { ApiError, ApiErrorFilter } from "../dist/http.js";
import { ProviderService, extractResourceId } from "../dist/provider.service.js";
import { nextPublishState, OutboxPublisher } from "../dist/outbox/publisher.js";

function makeRequest({
  method = "POST",
  path = "/api/v1/provider/hospitals",
  params = {},
  query = {},
  body = {},
  headers = {},
} = {}) {
  const normalized = Object.fromEntries(
    Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]),
  );
  return {
    method,
    path,
    params,
    query,
    body,
    header(name) {
      return normalized[name.toLowerCase()];
    },
  };
}

function makeProvider({
  principal = {
    sub: "11111111-1111-4111-8111-111111111111",
    tokenUse: "access",
    grants: [{ permission: "catalog.manage", scope: "GLOBAL" }],
  },
  queryImpl = async (sql) =>
    sql.startsWith("SELECT 1 FROM (")
      ? { rowCount: 1, rows: [{}] }
      : { rowCount: 0, rows: [] },
} = {}) {
  const client = { query: queryImpl };
  const db = {
    query: queryImpl,
    transaction: async (fn) => fn(client),
  };
  const auth = {
    authenticate: async () => principal,
    require: () => principal.grants,
  };
  const schedules = {
    write: async () => undefined,
  };
  return new ProviderService(db, auth, schedules);
}

describe("BUG-2: extractResourceId", () => {
  it("matches exact resource.id (e.g. leaveId -> leave_id)", () => {
    const op = operations.get("decideDoctorLeave");
    assert.ok(op);
    const id = extractResourceId(
      op,
      { leaveId: "leave-123" },
      resources["doctor-leaves"],
    );
    assert.equal(id, "leave-123");
  });

  it("matches entity-prefixed param via suffix (e.g. doctorAssignmentId -> doctor_assignment_id endsWith _assignment_id)", () => {
    const op = operations.get("deleteDoctorAssignment");
    assert.ok(op);
    const id = extractResourceId(
      op,
      { doctorAssignmentId: "assign-456" },
      resources["doctor-assignments"],
    );
    assert.equal(id, "assign-456");
  });

  it("matches doctorLeaveId, doctorScheduleId, scheduleId, and workShiftId", () => {
    assert.equal(
      extractResourceId(
        operations.get("getDoctorLeave"),
        { doctorLeaveId: "dl-1" },
        resources["doctor-leaves"],
      ),
      "dl-1",
    );
    assert.equal(
      extractResourceId(
        operations.get("getDoctorSchedule"),
        { doctorScheduleId: "ds-1" },
        resources["doctor-schedules"],
      ),
      "ds-1",
    );
    assert.equal(
      extractResourceId(
        operations.get("cancelDoctorSchedule"),
        { scheduleId: "sc-1" },
        resources["doctor-schedules"],
      ),
      "sc-1",
    );
    assert.equal(
      extractResourceId(
        operations.get("getWorkShift"),
        { workShiftId: "ws-1" },
        resources["work-shifts"],
      ),
      "ws-1",
    );
  });

  it("selects the target resource ID even when multiple route params are present", () => {
    const op = operations.get("getBranch");
    assert.ok(op);
    const id = extractResourceId(
      op,
      { hospitalId: "hosp-wrong", branchId: "branch-right" },
      resources.branches,
    );
    assert.equal(id, "branch-right");
  });

  it("ignores unrelated leading params when matching entity-prefixed param", () => {
    const op = operations.get("deleteDoctorAssignment");
    assert.ok(op);
    const id = extractResourceId(
      op,
      { tenantId: "tenant-wrong", doctorAssignmentId: "assign-right" },
      resources["doctor-assignments"],
    );
    assert.equal(id, "assign-right");
  });

  it("resolves the path parameter for every generic Provider resource operation that has one", () => {
    for (const [path, verbs] of Object.entries(contract.paths)) {
      if (!path.startsWith("/api/v1/provider/")) continue;
      // Credentials use a dedicated controller/service with separate parent/document IDs.
      if (path.startsWith("/api/v1/provider/credentials")) continue;
      const group = path.split("/")[4];
      const resource =
        group === "resources" ? resources["doctor-schedules"] : resources[group];
      assert.ok(resource, `Missing resource for ${path}`);

      for (const op of Object.values(verbs)) {
        const pathParams = op.parameters
          .map((ref) =>
            ref.$ref
              ? contract.components.parameters[ref.$ref.split("/").at(-1)]
              : ref,
          )
          .filter((p) => p.in === "path");

        if (pathParams.length === 0) {
          assert.equal(
            extractResourceId(op, {}, resource),
            undefined,
            op.operationId,
          );
          continue;
        }

        const expectedParam = pathParams.at(-1).name;
        const params = Object.fromEntries(
          pathParams.map((p) => [p.name, `val-${p.name}`]),
        );
        assert.equal(
          extractResourceId(op, params, resource),
          `val-${expectedParam}`,
          `Failed for ${op.operationId} (${path})`,
        );
      }
    }
  });
});

describe("BUG-1: Idempotency-Key defensive guard", () => {
  it("rejects missing Idempotency-Key when x-idempotency-required is true", async () => {
    const op = operations.get("createHospital");
    const originalParams = op.parameters;
    // Simulate a path where AJV parameter check did not catch missing header
    op.parameters = [];
    try {
      const provider = makeProvider();
      const req = makeRequest({
        method: "POST",
        path: "/api/v1/provider/hospitals",
        body: {
          hospitalCode: "H01",
          hospitalName: "Test Hospital",
          status: "ACTIVE",
        },
        headers: {},
      });
      await assert.rejects(
        () => provider.execute("createHospital", req, "corr-1"),
        (err) =>
          err instanceof ApiError &&
          err.status === 400 &&
          err.code === "IDEMPOTENCY_KEY_REQUIRED",
      );
    } finally {
      op.parameters = originalParams;
    }
  });

  it("rejects non-printable or overly long Idempotency-Key", async () => {
    const op = operations.get("createHospital");
    const originalParams = op.parameters;
    op.parameters = [];
    try {
      const provider = makeProvider();
      for (const badKey of ["", "bad key with space", "x".repeat(121)]) {
        const req = makeRequest({
          method: "POST",
          path: "/api/v1/provider/hospitals",
          body: {
            hospitalCode: "H01",
            hospitalName: "Test Hospital",
            status: "ACTIVE",
          },
          headers: { "Idempotency-Key": badKey },
        });
        await assert.rejects(
          () => provider.execute("createHospital", req, "corr-1"),
          (err) =>
            err instanceof ApiError &&
            err.status === 400 &&
            err.code === "IDEMPOTENCY_KEY_REQUIRED",
        );
      }
    } finally {
      op.parameters = originalParams;
    }
  });
});

describe("BUG-4: DELETE idempotency replay", () => {
  it("returns undefined (for 204 No Content) instead of null on DELETE replay", async () => {
    const op = operations.get("deleteHoliday");
    const originalRequired = op["x-idempotency-required"];
    op["x-idempotency-required"] = true;
    const holidayId = "22222222-2222-4222-8222-222222222222";
    const emptyBodyHash = createHash("sha256").update("{}").digest("hex");

    const provider = makeProvider({
      queryImpl: async (sql) => {
        if (sql.startsWith("SELECT 1 FROM (")) {
          return { rowCount: 1, rows: [{}] };
        }
        if (sql.includes("FROM holidays")) {
          return {
            rowCount: 1,
            rows: [{ holiday_id: holidayId, branch_id: null }],
          };
        }
        if (sql.startsWith("SELECT 1 FROM (")) {
          return { rowCount: 1, rows: [{}] };
        }
        if (sql.includes("DELETE FROM idempotency_records")) {
          return { rowCount: 0, rows: [] };
        }
        if (sql.includes("SELECT * FROM idempotency_records")) {
          return {
            rowCount: 1,
            rows: [
              {
                payload_hash: emptyBodyHash,
                response_status: 204,
                response_body: null,
              },
            ],
          };
        }
        throw new Error("Unexpected query: " + sql);
      },
    });

    try {
      const req = makeRequest({
        method: "DELETE",
        path: `/api/v1/provider/holidays/${holidayId}`,
        params: { holidayId },
        body: {},
        headers: { "Idempotency-Key": "del-key-1" },
      });
      const result = await provider.execute("deleteHoliday", req, "corr-del");
      assert.equal(result, undefined);
    } finally {
      op["x-idempotency-required"] = originalRequired;
    }
  });

  it("returns stored response_body on non-DELETE replay", async () => {
    const expectedBody = {
      data: { hospitalId: "h-1", hospitalName: "Test" },
      requestId: "corr-orig",
    };
    const body = {
      hospitalCode: "H01",
      hospitalName: "Test",
      status: "ACTIVE",
    };
    const canonicalJson = JSON.stringify({
      hospitalCode: "H01",
      hospitalName: "Test",
      status: "ACTIVE",
    });
    const hash = createHash("sha256").update(canonicalJson).digest("hex");

    const provider = makeProvider({
      queryImpl: async (sql) => {
        if (sql.startsWith("SELECT 1 FROM (")) {
          return { rowCount: 1, rows: [{}] };
        }
        if (sql.includes("DELETE FROM idempotency_records")) {
          return { rowCount: 0, rows: [] };
        }
        if (sql.includes("SELECT * FROM idempotency_records")) {
          return {
            rowCount: 1,
            rows: [
              {
                payload_hash: hash,
                response_status: 201,
                response_body: expectedBody,
              },
            ],
          };
        }
        throw new Error("Unexpected query: " + sql);
      },
    });

    const req = makeRequest({
      method: "POST",
      path: "/api/v1/provider/hospitals",
      body,
      headers: { "Idempotency-Key": "create-key-1" },
    });
    const result = await provider.execute("createHospital", req, "corr-replay");
    assert.deepEqual(result, expectedBody);
  });
});

describe("BUG-3: checkIdentity circuit breaker reset", () => {
  it("resets identityFailures to 0 when circuit opens so probe gets 3 fresh attempts after cooldown", async () => {
    const prevUrl = process.env.PROVIDER_IDENTITY_URL;
    const prevToken = process.env.PROVIDER_IDENTITY_SERVICE_TOKEN;
    const prevFetch = globalThis.fetch;
    const prevNow = Date.now;

    process.env.PROVIDER_IDENTITY_URL = "http://identity.local";
    process.env.PROVIDER_IDENTITY_SERVICE_TOKEN = "test-token";

    let now = 1_000_000;
    Date.now = () => now;
    let fetchCalls = 0;
    globalThis.fetch = async () => {
      fetchCalls++;
      throw new Error("network down");
    };

    try {
      const provider = makeProvider();
      const userId = "33333333-3333-4333-8333-333333333333";

      // 3 failed calls (each retries once = 2 fetch calls) -> opens circuit on 3rd
      for (let i = 0; i < 3; i++) {
        await assert.rejects(
          () => provider.checkIdentity(userId, "corr-cb"),
          (err) => err instanceof ApiError && err.code === "IDENTITY_UNAVAILABLE",
        );
      }
      assert.equal(fetchCalls, 6);

      // 4th call while circuit is open -> must fail fast without calling fetch
      await assert.rejects(
        () => provider.checkIdentity(userId, "corr-cb"),
        (err) =>
          err instanceof ApiError &&
          err.message === "Identity circuit is open",
      );
      assert.equal(fetchCalls, 6);

      // Advance past 30s cooldown: 1st & 2nd probe failures must NOT re-open circuit
      now += 31_000;
      await assert.rejects(() => provider.checkIdentity(userId, "corr-cb"));
      assert.equal(fetchCalls, 8);

      // Circuit should still be closed after 1st probe failure
      await assert.rejects(() => provider.checkIdentity(userId, "corr-cb"));
      assert.equal(fetchCalls, 10);

      // 3rd probe failure re-opens circuit
      await assert.rejects(() => provider.checkIdentity(userId, "corr-cb"));
      assert.equal(fetchCalls, 12);

      // Next call fails fast because circuit re-opened on 3rd failure
      await assert.rejects(
        () => provider.checkIdentity(userId, "corr-cb"),
        (err) =>
          err instanceof ApiError &&
          err.message === "Identity circuit is open",
      );
      assert.equal(fetchCalls, 12);
    } finally {
      process.env.PROVIDER_IDENTITY_URL = prevUrl;
      process.env.PROVIDER_IDENTITY_SERVICE_TOKEN = prevToken;
      globalThis.fetch = prevFetch;
      Date.now = prevNow;
    }
  });
});

describe("Background idempotency_records cleanup", () => {
  it("runs DELETE FROM idempotency_records in background cleanup and swallows DB errors", async () => {
    const queries = [];
    const provider = makeProvider({
      queryImpl: async (sql) => {
        queries.push(sql);
        return { rowCount: 2, rows: [] };
      },
    });
    await provider.cleanupExpiredIdempotency();
    assert.equal(queries.length, 1);
    assert.match(queries[0], /DELETE FROM idempotency_records WHERE expires_at <= now\(\)/);

    const failing = makeProvider({
      queryImpl: async () => {
        throw new Error("db unavailable");
      },
    });
    await failing.cleanupExpiredIdempotency();

    provider.onModuleInit();
    provider.onApplicationShutdown();
  });
});

describe("Web error envelope compatibility (ApiErrorFilter)", () => {
  it("includes both message and detail in error payload", () => {
    let sentStatus;
    let sentBody;
    const response = {
      getHeader: () => "corr-err-1",
      status(code) {
        sentStatus = code;
        return this;
      },
      json(body) {
        sentBody = body;
        return this;
      },
    };
    const request = {
      path: "/api/v1/provider/hospitals",
      header: () => "corr-err-1",
    };
    const host = {
      switchToHttp: () => ({
        getResponse: () => response,
        getRequest: () => request,
      }),
    };

    new ApiErrorFilter().catch(
      new ApiError(409, "RESOURCE_CONFLICT", "Duplicate hospital code"),
      host,
    );

    assert.equal(sentStatus, 409);
    assert.deepEqual(sentBody, {
      error: {
        code: "RESOURCE_CONFLICT",
        message: "Duplicate hospital code",
        detail: "Duplicate hospital code",
        requestId: "corr-err-1",
      },
    });
  });
});

describe("Provider review fixes", () => {
  it("replays idempotent mutation even when X-Expected-Schedule-Version is now stale", async () => {
    const scheduleId = "44444444-4444-4444-8444-444444444444";
    const expectedBody = {
      data: { scheduleId, scheduleVersion: 2, status: "PUBLISHED" },
      requestId: "corr-orig",
    };
    const hash = createHash("sha256").update(JSON.stringify({})).digest("hex");

    const op = operations.get("publishDoctorSchedule");
    const originalRequired = op["x-idempotency-required"];
    op["x-idempotency-required"] = true;

    const provider = makeProvider({
      queryImpl: async (sql) => {
        if (sql.startsWith("SELECT * FROM doctor_schedules WHERE schedule_id=$1")) {
          return {
            rowCount: 1,
            rows: [
              {
                schedule_id: scheduleId,
                doctor_id: "55555555-5555-4555-8555-555555555555",
                branch_id: "66666666-6666-4666-8666-666666666666",
                schedule_version: 2,
                status: "PUBLISHED",
              },
            ],
          };
        }
        if (sql.startsWith("SELECT 1 FROM (")) {
          return { rowCount: 1, rows: [{}] };
        }
        if (sql.includes("SELECT * FROM idempotency_records")) {
          return {
            rowCount: 1,
            rows: [
              {
                payload_hash: hash,
                response_status: 200,
                response_body: expectedBody,
              },
            ],
          };
        }
        throw new Error("Unexpected query: " + sql);
      },
    });

    try {
      const req = makeRequest({
        method: "POST",
        path: `/api/v1/provider/doctor-schedules/${scheduleId}/publish`,
        params: { scheduleId },
        body: {},
        headers: {
          "Idempotency-Key": "pub-replay-1",
          "X-Expected-Schedule-Version": "1",
        },
      });
      const result = await provider.execute("publishDoctorSchedule", req, "corr-replay");
      assert.deepEqual(result, expectedBody);
    } finally {
      op["x-idempotency-required"] = originalRequired;
    }
  });

  it("normalizes json_agg timestamp strings to ISO-8601 UTC in toWire", () => {
    const wired = toWire({
      schedule_id: "44444444-4444-4444-8444-444444444444",
      starts_at: "2026-12-02T08:00:00+07:00",
      created_at: new Date("2026-12-02T01:00:00.000Z"),
      holiday_date: "2026-12-02",
    });
    assert.equal(wired.startsAt, "2026-12-02T01:00:00.000Z");
    assert.equal(wired.createdAt, "2026-12-02T01:00:00.000Z");
    assert.equal(wired.holidayDate, "2026-12-02");
  });

  it("keeps public catalog visible when caller has BRANCH-scoped catalog.manage token", async () => {
    let executedSql = "";
    const provider = new ProviderService(
      {
        query: async (sql) => {
          executedSql = sql;
          return {
            rowCount: 1,
            rows: [
              {
                total: 1,
                items: [
                  {
                    specialty_id: "77777777-7777-4777-8777-777777777777",
                    specialty_code: "CARDIO",
                    specialty_name: "Cardiology",
                    status: "ACTIVE",
                  },
                ],
              },
            ],
          };
        },
        transaction: async () => {
          throw new Error("Unexpected transaction");
        },
      },
      {
        authenticate: async () => ({
          sub: "11111111-1111-4111-8111-111111111111",
          tokenUse: "access",
          grants: [
            {
              permission: "catalog.manage",
              scope: "BRANCH",
              branchIds: ["22222222-2222-4222-8222-222222222222"],
            },
          ],
        }),
        require: () => [],
      },
      {},
    );

    const req = makeRequest({
      method: "GET",
      path: "/api/v1/provider/specialties",
      query: {},
    });
    const res = await provider.execute("listSpecialties", req, "corr-pub");
    assert.equal(res.data.length, 1);
    assert.doesNotMatch(executedSql, /WHERE FALSE/);
    assert.match(executedSql, /r\.status='ACTIVE'/);
  });

  it("runs checkIdentity before acquiring db.transaction write lock", async () => {
    const events = [];
    const userId = "33333333-3333-4333-8333-333333333333";
    const provider = new ProviderService(
      {
        query: async (sql) => {
          if (sql.includes("SELECT 1 FROM idempotency_records")) {
            return { rowCount: 0, rows: [] };
          }
          throw new Error("Unexpected query: " + sql);
        },
        transaction: async (work) => {
          events.push("tx-start");
          return work({
            query: async (sql) => {
              if (sql.startsWith("SELECT 1 FROM (")) return { rowCount: 1, rows: [{}] };
              if (sql.includes("SELECT * FROM idempotency_records")) return { rowCount: 0, rows: [] };
              if (sql.startsWith("INSERT INTO doctors")) {
                return {
                  rowCount: 1,
                  rows: [{ doctor_id: "88888888-8888-4888-8888-888888888888", user_id: userId, work_status: "ACTIVE" }],
                };
              }
              if (sql.startsWith("INSERT INTO provider_audit_logs")) return { rowCount: 1, rows: [] };
              if (sql.startsWith("INSERT INTO idempotency_records")) return { rowCount: 1, rows: [] };
              // Linking a userId also enqueues provider.doctor.account-linked.v1.
              if (sql.includes("AS next_version")) return { rowCount: 1, rows: [{ next_version: 1 }] };
              return { rowCount: 0, rows: [] };
            },
          });
        },
      },
      {
        authenticate: async () => ({
          sub: "11111111-1111-4111-8111-111111111111",
          tokenUse: "access",
          grants: [{ permission: "doctor.manage", scope: "GLOBAL" }],
        }),
        require: () => [{ permission: "doctor.manage", scope: "GLOBAL" }],
      },
      {},
    );

    provider.checkIdentity = async () => {
      events.push("iam-check");
    };

    const req = makeRequest({
      method: "POST",
      path: "/api/v1/provider/doctors",
      body: {
        doctorCode: "DR01",
        displayName: "Dr. Test",
        firstName: "Test",
        lastName: "Doctor",
        workStatus: "ACTIVE",
        userId,
      },
      headers: { "Idempotency-Key": "doc-key-1" },
    });

    await provider.execute("createDoctor", req, "corr-iam-order");
    assert.deepEqual(events, ["iam-check", "tx-start"]);
  });
});

describe("OutboxPublisher nextPublishState (#23)", () => {
  it("pins the retry/DLQ decision table", () => {
    assert.deepEqual(nextPublishState(0), { deadLetter: false, retryInSeconds: 5 });
    assert.deepEqual(nextPublishState(1), { deadLetter: false, retryInSeconds: 30 });
    assert.deepEqual(nextPublishState(2), { deadLetter: false, retryInSeconds: 300 });
    assert.deepEqual(nextPublishState(3), { deadLetter: false, retryInSeconds: 0 });
    assert.deepEqual(nextPublishState(4), { deadLetter: true, retryInSeconds: 30 });
    assert.deepEqual(nextPublishState(7), { deadLetter: true, retryInSeconds: 30 });
  });

  it("survives an idle client terminated by a database restart", async () => {
    const { EventEmitter } = await import("node:events");
    const pool = new EventEmitter(); // stands in for pg.Pool: the publisher only listens for 'error'
    new OutboxPublisher(pool, "amqp://unused");
    // Unhandled, this event would exit the worker process and silently stop every Provider event.
    assert.doesNotThrow(() =>
      pool.emit(
        "error",
        Object.assign(new Error("terminating connection due to administrator command"), { code: "57P01" }),
      ),
    );
  });
});
