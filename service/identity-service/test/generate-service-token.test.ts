import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { exportPKCS8, exportSPKI, generateKeyPair, importSPKI, jwtVerify } from 'jose';

const scriptPath = resolve(__dirname, '../scripts/generate-service-token.mjs');

test('generate-service-token mints an RS256 SERVICE JWT with patient.create', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'svc-token-'));
  try {
    const { privateKey, publicKey } = await generateKeyPair('RS256', { modulusLength: 2048, extractable: true });
    const keyFile = join(dir, 'id-private.pem');
    writeFileSync(keyFile, await exportPKCS8(privateKey));

    const res = spawnSync(process.execPath, [scriptPath], {
      encoding: 'utf8',
      env: {
        ...process.env,
        JWT_SIGNING_PRIVATE_KEY_FILE: keyFile,
        JWT_KEY_ID: 'test-kid',
        JWT_ISSUER: 'https://issuer.test',
        JWT_AUDIENCE: 'aud-test',
      },
    });
    assert.equal(res.status, 0, res.stderr);
    const line = res.stdout.trim();
    assert.ok(line.startsWith('IDENTITY_CONSUMER_SERVICE_TOKEN=eyJ'), line.slice(0, 80));
    const token = line.slice('IDENTITY_CONSUMER_SERVICE_TOKEN='.length);

    const { payload } = await jwtVerify(token, await importSPKI(await exportSPKI(publicKey), 'RS256'), {
      issuer: 'https://issuer.test',
      audience: 'aud-test',
      algorithms: ['RS256'],
    });
    assert.equal(payload.sub, 'service:identity');
    assert.equal(payload.tokenType, 'SERVICE');
    assert.equal(payload.clientId, 'identity-service');
    assert.deepEqual(payload.permissions, ['patient.create']);
    const lifetimeDays = ((payload.exp ?? 0) - (payload.iat ?? 0)) / 86_400;
    assert.ok(lifetimeDays > 29 && lifetimeDays <= 30, `lifetimeDays=${lifetimeDays}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('generate-service-token fails clearly without a private key', () => {
  const env = { ...process.env };
  delete env.JWT_SIGNING_PRIVATE_KEY;
  delete env.JWT_SIGNING_PRIVATE_KEY_FILE;
  const res = spawnSync(process.execPath, [scriptPath], { encoding: 'utf8', env });
  assert.notEqual(res.status, 0);
  assert.match(res.stderr, /JWT_SIGNING_PRIVATE_KEY/);
});
