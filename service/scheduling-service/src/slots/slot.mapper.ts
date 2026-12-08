export const SLOT_COLUMNS = `slot_id, branch_id, room_id, doctor_id, specialty_id, shift_id, starts_at, ends_at,
  slot_status, capacity, booked_count, reserved_count, created_at, updated_at`;

export interface SlotRow {
  slot_id: string;
  branch_id: string;
  room_id: string | null;
  doctor_id: string | null;
  specialty_id: string | null;
  shift_id: string | null;
  starts_at: Date;
  ends_at: Date;
  slot_status: 'OPEN' | 'CLOSED' | 'CANCELLED';
  capacity: number;
  booked_count: number;
  reserved_count: number;
  created_at: Date;
  updated_at: Date;
}

/** Slot (contract). Public: no patient or appointment data. */
export function toSlot(r: SlotRow) {
  return {
    slotId: r.slot_id,
    branchId: r.branch_id,
    roomId: r.room_id,
    doctorId: r.doctor_id,
    specialtyId: r.specialty_id,
    shiftId: r.shift_id,
    startsAt: r.starts_at.toISOString(),
    endsAt: r.ends_at.toISOString(),
    status: r.slot_status,
    capacity: r.capacity,
    bookedCount: r.booked_count,
    reservedCount: r.reserved_count,
    remainingCapacity: Math.max(0, r.capacity - r.booked_count - r.reserved_count),
    createdAt: r.created_at.toISOString(),
    updatedAt: r.updated_at.toISOString(),
  };
}
