import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { Ajv2020 } from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import type { ValidateFunction } from "ajv";
import type { Request } from "express";
import { ApiError } from "./http.js";

export interface Schema {
  type?: string | string[];
  properties?: Record<string, Schema>;
  required?: string[];
  format?: string;
  $ref?: string;
  [key: string]: unknown;
}

export interface Operation {
  operationId: string;
  parameters: Array<{
    name: string;
    in: string;
    required?: boolean;
    schema?: Schema;
    $ref?: string;
  }>;
  requestBody?: {
    required: boolean;
    content: { "application/json": { schema: Schema } };
  };
  responses: Record<
    string,
    { content?: { "application/json": { schema: Schema } } }
  >;
  security: unknown[];
  "x-required-permissions": string[];
  "x-any-of-permissions"?: string[];
  "x-data-scope": string;
  "x-idempotency-required": boolean;
  "x-provider-action"?: string;
}

export const contract = parse(
  readFileSync(
    process.env.PROVIDER_CONTRACT_PATH ??
      new URL("../../../api-contract/api-contract.yaml", import.meta.url),
    "utf8",
  ),
) as {
  paths: Record<string, Record<string, Operation>>;
  components: {
    schemas: Record<string, Schema>;
    parameters: Record<string, Operation["parameters"][number]>;
  };
};

const ajv = new Ajv2020({ strict: false, allErrors: true });
(addFormats as unknown as (ajv: Ajv2020) => void)(ajv);
ajv.addSchema({ $id: "provider", components: contract.components });
const validators = new Map<string, ValidateFunction>();
export const operations = new Map<string, Operation>();
for (const [path, verbs] of Object.entries(contract.paths)) {
  if (!/^\/api\/v[12]\/provider\//.test(path)) continue;
  for (const operation of Object.values(verbs))
    operations.set(operation.operationId, operation);
}

export function resolve(schema: Schema): Schema {
  return schema.$ref
    ? contract.components.schemas[schema.$ref.split("/").at(-1)!]
    : schema;
}

function validate(key: string, schema: Schema, value: unknown, status: number) {
  let validator = validators.get(key);
  if (!validator) {
    const text = JSON.stringify(schema).replaceAll(
      "#/components/",
      "provider#/components/",
    );
    validator = ajv.compile(JSON.parse(text));
    validators.set(key, validator);
  }
  if (!validator(value))
    throw new ApiError(
      status,
      "VALIDATION_FAILED",
      validator.errors
        ?.map((error) => error.instancePath + " " + error.message)
        .join(", ") ?? "Invalid input",
    );
}

export function validateRequest(
  operation: Operation,
  request: Request,
): Record<string, unknown> {
  const query: Record<string, unknown> = { ...request.query };
  for (const reference of operation.parameters) {
    const parameter = reference.$ref
      ? contract.components.parameters[reference.$ref.split("/").at(-1)!]
      : reference;
    let value: unknown;
    if (parameter.in === "query") {
      value = query[parameter.name];
      if (
        parameter.schema?.type === "integer" &&
        typeof value === "string" &&
        /^\d+$/.test(value)
      ) {
        value = query[parameter.name] = Number(value);
      }
    } else if (parameter.in === "path") value = request.params[parameter.name];
    else value = request.header(parameter.name);
    if (value === undefined) {
      if (parameter.required)
        throw new ApiError(
          400,
          "PARAMETER_REQUIRED",
          parameter.name + " is required",
        );
    } else {
      validate(
        operation.operationId + ":" + parameter.name,
        parameter.schema!,
        value,
        400,
      );
    }
  }
  const body = operation.requestBody;
  if (body) {
    const schema = resolve(body.content["application/json"].schema);
    validate(
      operation.operationId + ":body",
      { ...schema, additionalProperties: false },
      request.body,
      422,
    );
  }
  const from = query.from;
  const to = query.to;
  if (
    typeof from === "string" &&
    typeof to === "string" &&
    Date.parse(from) >= Date.parse(to)
  ) {
    throw new ApiError(422, "INVALID_TIME_RANGE", "from must precede to");
  }
  return query;
}

export function requestProperties(
  operation: Operation,
): Record<string, Schema> {
  const schema = operation.requestBody?.content["application/json"].schema;
  return schema ? (resolve(schema).properties ?? {}) : {};
}
