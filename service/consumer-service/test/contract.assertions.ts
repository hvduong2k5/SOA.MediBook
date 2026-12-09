import Ajv2020, { ValidateFunction } from 'ajv/dist/2020';
import addFormats from 'ajv-formats';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { parse } from 'yaml';

interface Operation {
  operationId: string;
  description?: string;
  'x-owner-service'?: string;
  'x-internal-only'?: boolean;
}

type ObjectNode = Record<string, unknown>;
const contract = parse(
  readFileSync(resolve(__dirname, '../../../api-contract/api-contract.yaml'), 'utf8'),
) as { paths: Record<string, Record<string, Operation>>; components: ObjectNode };
const contractId = 'medibook-consumer-contract';
const ajv = new Ajv2020({ strict: false, allErrors: true });
addFormats(ajv);
ajv.addSchema({ $id: contractId, paths: contract.paths, components: contract.components });
const validators = new Map<string, ValidateFunction>();
const pointerPart = (value: string): string => value.replace(/~/g, '~0').replace(/\//g, '~1');
const operations = new Map(
  Object.entries(contract.paths).flatMap(([path, methods]) =>
    Object.entries(methods)
      .filter(([, operation]) => operation['x-owner-service'] === 'Consumer Service')
      .map(([method, operation]) => [operation.operationId, {
        ...operation,
        pointer: `/paths/${pointerPart(path)}/${method}`,
      }] as const),
  ),
);

export const consumerOperationIds = [...operations.entries()]
  .filter(([, operation]) => operation['x-internal-only'] !== true)
  .map(([operationId]) => operationId);

export function consumerOperation(operationId: string) {
  const operation = operations.get(operationId);
  if (!operation) throw new Error(`Unknown Consumer operation: ${operationId}`);
  return operation;
}

function objectAt(pointer: string): { node: ObjectNode; pointer: string } {
  let value: unknown = contract;
  for (const part of pointer.slice(1).split('/')) {
    value = (value as ObjectNode)?.[part.replace(/~1/g, '/').replace(/~0/g, '~')];
  }
  if (!value || typeof value !== 'object') throw new Error(`Missing contract node: ${pointer}`);
  const node = value as ObjectNode;
  if (typeof node.$ref === 'string') {
    if (!node.$ref.startsWith('#/')) throw new Error(`Unsupported external ref: ${node.$ref}`);
    return objectAt(node.$ref.slice(1));
  }
  return { node, pointer };
}

function assertSchema(pointer: string, value: unknown, context: string): void {
  let validate = validators.get(pointer);
  if (!validate) {
    validate = ajv.compile({ $ref: `${contractId}#${pointer}` });
    validators.set(pointer, validate);
  }
  if (!validate(value)) {
    throw new Error(`${context}: ${ajv.errorsText(validate.errors, { separator: '; ' })}`);
  }
}

export function assertConsumerRequest<T>(operationId: string, body: T): T {
  const request = objectAt(`${consumerOperation(operationId).pointer}/requestBody`);
  assertSchema(`${request.pointer}/content/application~1json/schema`, body, `${operationId} request`);
  return body;
}

export function assertConsumerResponse(
  operationId: string,
  response: { status: number; body: unknown; text: string; headers: { 'content-type'?: string } },
): void {
  const spec = objectAt(`${consumerOperation(operationId).pointer}/responses/${response.status}`);
  if (response.status === 204) {
    if (response.text) throw new Error(`${operationId}: 204 response must not contain a body`);
    return;
  }
  const mediaType = response.headers['content-type']?.split(';')[0];
  const content = spec.node.content as ObjectNode | undefined;
  if (!mediaType || !content?.[mediaType]) {
    throw new Error(`${operationId}: undocumented response media type ${mediaType}`);
  }
  assertSchema(
    `${spec.pointer}/content/${pointerPart(mediaType)}/schema`,
    response.body,
    `${operationId} response ${response.status}`,
  );
}
