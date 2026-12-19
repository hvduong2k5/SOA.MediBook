export interface Resource {
  table: string;
  id: string;
  schema: string;
  branch?: string;
  doctor?: string;
  status?: string;
  sort: string;
}

export const resources: Record<string, Resource> = {
  hospitals: {
    table: "hospitals",
    id: "hospital_id",
    schema: "Hospitals",
    status: "status",
    sort: "hospitalName",
  },
  branches: {
    table: "branches",
    id: "branch_id",
    schema: "Branches",
    branch: "branch_id",
    status: "status",
    sort: "branchName",
  },
  specialties: {
    table: "specialties",
    id: "specialty_id",
    schema: "Specialties",
    status: "status",
    sort: "specialtyName",
  },
  rooms: {
    table: "rooms",
    id: "room_id",
    schema: "Rooms",
    branch: "branch_id",
    status: "status",
    sort: "roomName",
  },
  doctors: {
    table: "doctors",
    id: "doctor_id",
    schema: "Doctors",
    doctor: "doctor_id",
    status: "work_status",
    sort: "displayName",
  },
  "doctor-assignments": {
    table: "doctor_assignments",
    id: "assignment_id",
    schema: "DoctorAssignments",
    doctor: "doctor_id",
    branch: "branch_id",
    sort: "validFrom",
  },
  "medical-services": {
    table: "medical_services",
    id: "medical_service_id",
    schema: "MedicalServices",
    status: "status",
    sort: "serviceName",
  },
  "service-prices": {
    table: "service_prices",
    id: "service_price_id",
    schema: "ServicePrices",
    branch: "branch_id",
    sort: "effectiveFrom",
  },
  "work-shifts": {
    table: "work_shifts",
    id: "shift_id",
    schema: "WorkShifts",
    branch: "branch_id",
    status: "status",
    sort: "shiftName",
  },
  "doctor-schedules": {
    table: "doctor_schedules",
    id: "schedule_id",
    schema: "DoctorSchedules",
    branch: "branch_id",
    doctor: "doctor_id",
    status: "status",
    sort: "startsAt",
  },
  "doctor-leaves": {
    table: "doctor_leaves",
    id: "leave_id",
    schema: "DoctorLeaves",
    doctor: "doctor_id",
    status: "status",
    sort: "startsAt",
  },
  holidays: {
    table: "holidays",
    id: "holiday_id",
    schema: "Holidays",
    branch: "branch_id",
    sort: "holidayDate",
  },
  "audit-logs": {
    table: "provider_audit_logs",
    id: "audit_id",
    schema: "ProviderAuditLogs",
    sort: "occurredAt",
  },
};

export const column = (field: string) =>
  field.replace(/[A-Z]/g, (letter) => "_" + letter.toLowerCase());
export const field = (name: string) =>
  name.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase());

export type Row = Record<string, any>;

const dateColumns = new Set([
  "valid_from",
  "valid_to",
  "effective_from",
  "effective_to",
  "holiday_date",
]);

const timestampColumns = new Set([
  "created_at",
  "updated_at",
  "starts_at",
  "ends_at",
  "published_at",
  "reviewed_at",
  "occurred_at",
]);

export function toWire(row: Row): Row {
  return Object.fromEntries(
    Object.entries(row)
      .filter(([, value]) => value !== null)
      .map(([key, value]) => {
        if (value instanceof Date && dateColumns.has(key)) {
          const date = [
            value.getFullYear(),
            String(value.getMonth() + 1).padStart(2, "0"),
            String(value.getDate()).padStart(2, "0"),
          ].join("-");
          return [field(key), date];
        }
        if (
          timestampColumns.has(key) &&
          (value instanceof Date || typeof value === "string")
        ) {
          const ms = value instanceof Date ? value.getTime() : Date.parse(value);
          if (!Number.isNaN(ms)) {
            return [field(key), new Date(ms).toISOString()];
          }
        }
        return [
          field(key),
          value instanceof Date ? value.toISOString() : value,
        ];
      }),
  );
}
