import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parse } from "yaml";

const contract = parse(
  readFileSync(
    new URL("../../../api-contract/api-contract.yaml", import.meta.url),
    "utf8",
  ),
);
const operations = Object.entries(contract.paths)
  .filter(([path]) => path.startsWith("/api/v1/provider/"))
  .flatMap(([path, verbs]) =>
    Object.entries(verbs).map(([method, operation]) => ({
      path,
      method,
      ...operation,
    })),
  );
assert.equal(operations.length, 76);
assert.equal(new Set(operations.map((op) => op.operationId)).size, 76);
const matrix = readFileSync(
  new URL("../../../api-contract/matrix-api.md", import.meta.url),
  "utf8",
);
const providerRows = [...matrix.matchAll(/^\| `([A-Z]+) (\/api\/v1\/provider\/[^`]+)`<br>`([^`]+)`/gm)];
assert.deepEqual(
  providerRows.map(([, method, path, id]) => `${method} ${path} ${id}`).sort(),
  operations.map(({ method, path, operationId }) => `${method.toUpperCase()} ${path} ${operationId}`).sort(),
);
const files = ["catalog", "doctors", "schedules", "credentials"]
  .map((name) =>
    readFileSync(
      new URL(
        "../src/" + name + "/" + name + ".controller.ts",
        import.meta.url,
      ),
      "utf8",
    ),
  )
  .join("\n");
for (const op of operations)
  assert.ok(files.includes(JSON.stringify(op.operationId)), op.operationId);
function references(value) {
  if (!value || typeof value !== "object") return;
  if (value.$ref) {
    assert.ok(value.$ref.startsWith("#/"));
    let node = contract;
    for (const key of value.$ref.slice(2).split("/")) node = node[key];
    assert.ok(node, value.$ref);
  }
  for (const child of Object.values(value)) references(child);
}
references(contract);
const events = parse(
  readFileSync(
    new URL("../../../api-contract/event-api.yaml", import.meta.url),
    "utf8",
  ),
);
assert.ok(
  events.components.schemas.DoctorScheduleChangedData.properties
    .replacesScheduleId,
);
console.log(
  "76 operation IDs have controllers; all OpenAPI references resolve; schedule event additions present.",
);
