import { parseScheduleEvent } from '../src/events/schedule-event';

const valid = {
  eventId: '3f0f2a3e-5c1b-4c43-9a43-6f1d6c1f0a01',
  eventType: 'provider.doctor.schedule.changed.v1',
  eventVersion: 1,
  occurredAt: '2026-11-21T08:00:00Z',
  producer: 'PROVIDER_SERVICE',
  correlationId: 'corr-1',
  aggregateId: '3f0f2a3e-5c1b-4c43-9a43-6f1d6c1f0a02',
  aggregateVersion: 2,
  data: {
    doctorId: '3f0f2a3e-5c1b-4c43-9a43-6f1d6c1f0a03',
    scheduleId: '3f0f2a3e-5c1b-4c43-9a43-6f1d6c1f0a02',
    branchId: '3f0f2a3e-5c1b-4c43-9a43-6f1d6c1f0a04',
    specialtyId: '3f0f2a3e-5c1b-4c43-9a43-6f1d6c1f0a05',
    startsAt: '2026-11-21T09:00:00Z',
    endsAt: '2026-11-21T11:00:00Z',
    changeType: 'PUBLISHED',
    scheduleVersion: 2,
  },
};
const body = (o: unknown) => Buffer.from(JSON.stringify(o));
const withData = (d: Record<string, unknown>) => body({ ...valid, data: { ...valid.data, ...d } });

describe('parseScheduleEvent', () => {
  it('accepts a Provider envelope and normalises optional ids to null', () => {
    const r = parseScheduleEvent(body(valid));
    expect(r).toEqual({
      ok: true,
      event: {
        eventId: valid.eventId,
        eventType: valid.eventType,
        correlationId: 'corr-1',
        aggregateVersion: 2,
        data: {
          ...valid.data,
          roomId: null,
          shiftId: null,
          replacesScheduleId: null,
          leaveId: null,
        },
      },
    });
  });

  it.each([
    ['not JSON', Buffer.from('{oops'), 'body is not valid JSON'],
    ['a JSON array', body([]), 'envelope must be an object'],
    ['a bad eventId', body({ ...valid, eventId: 'x' }), 'eventId must be a UUID'],
    [
      'another event type',
      body({ ...valid, eventType: 'provider.doctor.created.v1' }),
      'eventType must be provider.doctor.schedule.changed.v1',
    ],
    ['no data', body({ ...valid, data: null }), 'data must be an object'],
    ['a bad scheduleId', withData({ scheduleId: 1 }), 'data.scheduleId must be a UUID'],
    [
      'an unknown changeType',
      withData({ changeType: 'DELETED' }),
      'data.changeType must be one of PUBLISHED, UPDATED, CANCELLED, LEAVE_APPROVED',
    ],
    ['a zero version', withData({ scheduleVersion: 0 }), 'data.scheduleVersion must be a positive integer'],
    ['a bad time', withData({ startsAt: 'tomorrow' }), 'data.startsAt must be an ISO date-time'],
    ['an empty window', withData({ endsAt: '2026-11-21T09:00:00Z' }), 'data.endsAt must be after data.startsAt'],
    ['a bad optional id', withData({ roomId: 'room-1' }), 'data.roomId must be a UUID or null'],
  ])('rejects %s as poison', (_name, content, reason) => {
    expect(parseScheduleEvent(content)).toEqual({ ok: false, reason });
  });
});
