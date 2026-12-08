import type { BookingPolicy, QueuePolicy } from '@/api/types';

export const mockBookingPolicySeed: BookingPolicy = {
  policyId: 'bp000000-0000-4000-8000-000000000001',
  policyName: 'DEFAULT',
  policyType: 'GLOBAL',
  maxAdvanceBookingDays: 30,
  maxAdvanceCheckinDays: 0,
  minAdvanceBookingDays: 0,
  cancellationWindowMinutes: 60,
  noShowThresholdMinutes: 15,
  allowOnlineCancellation: true,
  allowOnlineReschedule: true,
  defaultSlotDurationMinutes: 30,
  defaultSlotCapacity: 1,
  reservationHoldMinutes: 5,
  version: 1,
  updatedAt: '2026-12-01T08:00:00Z',
};

export const mockQueuePolicySeed: QueuePolicy = {
  policyId: 'qp000000-0000-4000-8000-000000000001',
  onTimePriorityScore: 300,
  latePriorityScore: 200,
  walkInPriorityScore: 100,
  gracePeriodMinutes: 15,
  averageConsultationMinutes: 15,
  priorityStrategy: 'CHECKIN_THEN_APPOINTMENT',
  version: 1,
  updatedAt: '2026-12-01T08:00:00Z',
};
