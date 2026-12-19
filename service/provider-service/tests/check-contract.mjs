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
  .filter(([path]) => /^\/api\/v[12]\/provider\//.test(path))
  .flatMap(([path, verbs]) =>
    Object.entries(verbs).map(([method, operation]) => ({
      path,
      method,
      ...operation,
    })),
  );
assert.equal(operations.length, 87);
assert.equal(new Set(operations.map((op) => op.operationId)).size, 87);
const conditional = operations.filter((op) => op.path.startsWith('/api/v2/provider/'));
assert.equal(conditional.length, 11);
for (const op of conditional) {
  const legacy = operations.find((item) => item.operationId === op['x-provider-action']);
  assert.ok(legacy, op.operationId);
  const header = op.parameters.map((parameter) => parameter.$ref
    ? contract.components.parameters[parameter.$ref.split('/').at(-1)] : parameter)
    .find((parameter) => parameter.name === 'X-Expected-Updated-At' || parameter.name === 'X-Expected-Schedule-Version');
  assert.equal(header?.required, true, op.operationId);
  assert.deepEqual(op.security, legacy.security);
  assert.deepEqual(op['x-required-permissions'], legacy['x-required-permissions']);
  assert.deepEqual(op['x-any-of-permissions'], legacy['x-any-of-permissions']);
}
const matrix = readFileSync(
  new URL("../../../api-contract/matrix-api.md", import.meta.url),
  "utf8",
);
const providerRows = [...matrix.matchAll(/^\| `([A-Z]+) (\/api\/v[12]\/provider\/[^`]+)`<br>`([^`]+)`/gm)];
assert.deepEqual(
  providerRows.map(([, method, path, id]) => `${method} ${path} ${id}`).sort(),
  operations.map(({ method, path, operationId }) => `${method.toUpperCase()} ${path} ${operationId}`).sort(),
);
const files = ["catalog", "doctors", "schedules", "credentials", "versioned-writes"]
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
  "87 operation IDs have controllers; all OpenAPI references resolve; schedule event additions present.",
);
