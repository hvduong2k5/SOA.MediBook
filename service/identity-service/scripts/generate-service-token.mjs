#!/usr/bin/env node
/**
 * Mints an RS256 service JWT for Identity -> Consumer registration calls.
 *
 * Consumer verifies Bearer tokens as JWTs and requires the `patient.create`
 * permission, so IDENTITY_CONSUMER_SERVICE_TOKEN must be a JWT signed with
 * Identity's RS256 private key — a static string is always rejected (401).
 *
 * Usage (from service/identity-service):
 *   JWT_SIGNING_PRIVATE_KEY_FILE=/path/to/id-private.pem npm run token:service
 *   JWT_SIGNING_PRIVATE_KEY="$(cat id-private.pem)" npm run token:service -- --expiry-days=90
 *
 * Prints `IDENTITY_CONSUMER_SERVICE_TOKEN=<jwt>` on stdout; put it in the
 * (git-ignored) .env of identity-service. Options: --subject, --client-id,
 * --permissions (comma-separated), --expiry-days, --env-name, --issuer,
 * --audience, --kid. Issuer/audience/kid default to JWT_ISSUER / JWT_AUDIENCE /
 * JWT_KEY_ID from the environment (fallbacks match compose defaults).
 */
import { readFileSync } from 'node:fs';
import { importPKCS8, SignJWT } from 'jose';

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) continue;
    const eq = arg.indexOf('=');
    if (eq > 2) {
      out[arg.slice(2, eq)] = arg.slice(eq + 1);
    } else if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) {
      out[arg.slice(2)] = argv[i + 1];
      i += 1;
    } else {
      out[arg.slice(2)] = 'true';
    }
  }
  return out;
}

function fail(message) {
  console.error(`generate-service-token: ${message}`);
  process.exit(1);
}

function loadPrivateKeyPem() {
  const file = process.env.JWT_SIGNING_PRIVATE_KEY_FILE;
  if (file) {
    try {
      return readFileSync(file, 'utf8');
    } catch (err) {
      fail(`cannot read JWT_SIGNING_PRIVATE_KEY_FILE=${file}: ${err.message}`);
    }
  }
  const inline = process.env.JWT_SIGNING_PRIVATE_KEY;
  if (!inline?.trim()) {
    fail('set JWT_SIGNING_PRIVATE_KEY_FILE=<path to RS256 private key PEM> or JWT_SIGNING_PRIVATE_KEY=<PEM>');
  }
  return inline.replace(/\\n/g, '\n');
}

const args = parseArgs(process.argv.slice(2));
const subject = args.subject ?? 'service:identity';
const clientId = args['client-id'] ?? 'identity-service';
const permissions = (args.permissions ?? 'patient.create')
  .split(',')
  .map((value) => value.trim())
  .filter(Boolean);
const expiryDays = Number(args['expiry-days'] ?? 30);
const envName = args['env-name'] ?? 'IDENTITY_CONSUMER_SERVICE_TOKEN';
const issuer = args.issuer ?? process.env.JWT_ISSUER ?? 'https://identity.medibook.local';
const audience = args.audience ?? process.env.JWT_AUDIENCE ?? 'medibook-api';
const kid = args.kid ?? process.env.JWT_KEY_ID ?? 'local-signing-key';

if (!Number.isFinite(expiryDays) || expiryDays <= 0) {
  fail(`--expiry-days must be a positive number, got: ${args['expiry-days']}`);
}
if (permissions.length === 0) fail('--permissions must list at least one permission');

let key;
try {
  key = await importPKCS8(loadPrivateKeyPem(), 'RS256');
} catch (err) {
  fail(`cannot load RS256 private key: ${err.message}`);
}

const token = await new SignJWT({
  tokenType: 'SERVICE',
  clientId,
  permissions,
  roles: [],
})
  .setProtectedHeader({ alg: 'RS256', kid, typ: 'JWT' })
  .setSubject(subject)
  .setIssuer(issuer)
  .setAudience(audience)
  .setIssuedAt()
  .setExpirationTime(`${Math.trunc(expiryDays)}d`)
  .sign(key);

console.error(
  `service token: sub=${subject} client_id=${clientId} permissions=${permissions.join(',')} expires_in=${Math.trunc(expiryDays)}d kid=${kid}`,
);
process.stdout.write(`${envName}=${token}\n`);
