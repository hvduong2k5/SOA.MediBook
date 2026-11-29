import { randomBytes } from 'crypto';
import { canonicalRequestHash, decryptResponse, encryptResponse } from '../src/common/idempotency.service';

describe('idempotency helpers', () => {
  it('hashes the same payload identically regardless of key order', () => {
    const a = canonicalRequestHash({ params: { id: 'x' }, body: { slotId: 's', patientId: 'p', nested: { b: 1, a: 2 } } });
    const b = canonicalRequestHash({ body: { nested: { a: 2, b: 1 }, patientId: 'p', slotId: 's' }, params: { id: 'x' } });
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });

  it('hashes different payloads differently', () => {
    expect(canonicalRequestHash({ body: { slotId: 's1' } })).not.toBe(canonicalRequestHash({ body: { slotId: 's2' } }));
  });

  it('round-trips an encrypted response and rejects a wrong key', () => {
    const key = randomBytes(32);
    const body = { data: { reservationId: 'r1', status: 'HELD' } };
    const sealed = encryptResponse(key, body);
    expect(sealed.toString('utf8')).not.toContain('reservationId');
    expect(decryptResponse(key, sealed)).toEqual(body);
    expect(() => decryptResponse(randomBytes(32), sealed)).toThrow();
  });
});
