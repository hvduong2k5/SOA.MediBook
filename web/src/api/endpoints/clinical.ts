import { apiClient } from '@/api/client';
import { applyPageParams } from '@/api/pagination';
import { generateUuid } from '@/lib/correlation';
import type { PaginatedResponse } from '@/types/common';
import type {
  ChangeTestOrderItemStatusRequest,
  ClinicalAuditLog,
  CreateDiagnosticFileRequest,
  CreateEncounterDiagnosisRequest,
  CreateEncounterFindingRequest,
  CreateEncounterNoteRequest,
  CreateEncounterRequest,
  CreateEncounterSymptomRequest,
  CreateFollowUpRequest,
  CreatePrescriptionItemRequest,
  CreatePrescriptionRequest,
  CreateTestOrderItemRequest,
  CreateTestOrderRequest,
  CreateTestResultRequest,
  DiagnosticFile,
  EncounterDiagnosis,
  EncounterFinding,
  EncounterNote,
  EncounterSummary,
  EncounterSymptom,
  FollowUpRecommendation,
  MedicalRecordVersion,
  Prescription,
  PrescriptionItem,
  PublishedEncounter,
  TestCatalogItem,
  TestOrder,
  TestOrderItem,
  TestResult,
  UpdateEncounterDiagnosisRequest,
  UpdateEncounterFindingRequest,
  UpdateEncounterNoteRequest,
  UpdateEncounterRequest,
  UpdateEncounterSymptomRequest,
  UpdateFollowUpRequest,
  UpdatePrescriptionItemRequest,
  UpdatePrescriptionRequest,
  UpdateTestOrderRequest,
  UpdateTestResultRequest,
  VerifyTestResultRequest,
} from '@/api/types';

/**
 * Contract MedicalEncounters DTOs use `encounterId` (and only IDs for
 * patient/doctor/branch); the UI view model expects `id` plus display names.
 * Map centrally so pages never read `undefined` ids (which broke navigation
 * to /doctor/encounters/undefined and crashed `.id.slice(...)` renders).
 * Mock fixtures already return the view-model shape (`id`), handled by the
 * `dto.id ?? dto.encounterId` fallback.
 */
interface EncounterDto {
  encounterId?: string;
  id?: string;
  encounterCode?: string | null;
  patientId: string;
  patientName?: string;
  doctorId?: string;
  doctorName?: string;
  branchId?: string | null;
  specialtyId?: string | null;
  specialtyName?: string;
  appointmentId?: string | null;
  queueTicketId?: string | null;
  ticketCode?: string;
  status: PublishedEncounter['status'];
  chiefComplaint?: string | null;
  summary?: string;
  summaryNoteId?: string;
  diagnosis?: string;
  startedAt?: string | null;
  createdAt?: string;
  visitDate?: string;
  publishedAt?: string | null;
  recordVersion?: number;
}

function toEncounterView(dto: EncounterDto): PublishedEncounter {
  const startedAt = dto.startedAt ?? dto.createdAt;
  return {
    id: dto.id ?? dto.encounterId ?? '',
    encounterCode: dto.encounterCode ?? undefined,
    patientId: dto.patientId,
    patientName: dto.patientName,
    doctorId: dto.doctorId,
    doctorName: dto.doctorName ?? '',
    branchId: dto.branchId ?? undefined,
    startedAt: startedAt ?? undefined,
    specialtyId: dto.specialtyId ?? undefined,
    specialtyName: dto.specialtyName,
    appointmentId: dto.appointmentId ?? null,
    queueTicketId: dto.queueTicketId ?? null,
    ticketCode: dto.ticketCode,
    visitDate: dto.visitDate ?? (startedAt ? startedAt.slice(0, 10) : ''),
    chiefComplaint: dto.chiefComplaint ?? undefined,
    summary: dto.summary,
    summaryNoteId: dto.summaryNoteId,
    diagnosis: dto.diagnosis,
    status: dto.status,
    publishedAt: dto.publishedAt ?? '',
    recordVersion: dto.recordVersion,
  };
}


/** Normalize sub-resource list shapes ({data,meta} | {items} | plain array) to an array. */
function toArray<T>(res: unknown): T[] {
  if (Array.isArray(res)) return res as T[];
  if (res && typeof res === 'object') {
    const r = res as { data?: unknown; items?: unknown };
    if (Array.isArray(r.items)) return r.items as T[];
    if (Array.isArray(r.data)) return r.data as T[];
    if (r.data && typeof r.data === 'object') {
      const inner = (r.data as { items?: unknown }).items;
      if (Array.isArray(inner)) return inner as T[];
    }
  }
  return [];
}

/**
 * Unwrap the Clinical `{ data, requestId }` envelope. The gateway is a pure
 * proxy (no unwrapping) and the mock handlers return bare objects, so accept
 * both shapes. Without this, `getEncounter` fed `{ data }` into the view
 * mapper and every field (including `id`) came out undefined on the real API.
 */
function unwrapData<T>(res: unknown): T {
  if (res && typeof res === 'object' && !Array.isArray(res) && 'data' in res) {
    const data = (res as { data?: unknown }).data;
    if (data !== undefined && data !== null && typeof data === 'object') return data as T;
  }
  return res as T;
}

const DURATION_LINE = /^Thời gian:\s*(.+)$/m;

/**
 * Map a symptom wire DTO (contract EncounterSymptoms: onsetAt + integer
 * severity 1–10) onto the UI view model (durationText + MILD/MODERATE/SEVERE
 * label). Mock fixtures are already in view shape and pass through. The free
 * -text duration entered in the UI round-trips via a `Thời gian: …` line in
 * the wire description because the DTO has no durationText field.
 */
function toSymptomView(dto: EncounterSymptom & { createdAt?: string }): EncounterSymptom {
  const rawSeverity: unknown = dto.severity;
  const severity =
    rawSeverity === 'MILD' || rawSeverity === 'MODERATE' || rawSeverity === 'SEVERE'
      ? rawSeverity
      : typeof rawSeverity === 'number'
        ? rawSeverity <= 3
          ? 'MILD'
          : rawSeverity <= 7
            ? 'MODERATE'
            : 'SEVERE'
        : undefined;
  let description = dto.description ?? undefined;
  let durationText = dto.durationText;
  const line = !durationText && description ? description.match(DURATION_LINE) : null;
  if (line?.[1] && description) {
    durationText = line[1].trim();
    description = description.replace(DURATION_LINE, '').trim() || undefined;
  }
  return {
    symptomId: dto.symptomId,
    encounterId: dto.encounterId,
    symptomName: dto.symptomName,
    durationText: durationText ?? (dto.onsetAt ? dto.onsetAt.slice(0, 10) : undefined),
    onsetAt: dto.onsetAt ?? null,
    severity,
    description,
    recordedAt: dto.recordedAt ?? dto.createdAt ?? '',
  };
}

/**
 * Map a finding wire DTO (contract ExaminationFindings: bodySystem /
 * findingName / findingValue / notes) onto the UI view model
 * (findingArea / findingSummary / vitalSigns). Mock fixtures are already in
 * view shape and pass through.
 */
function toFindingView(dto: EncounterFinding): EncounterFinding {
  return {
    findingId: dto.findingId,
    encounterId: dto.encounterId,
    findingArea: dto.findingArea ?? dto.bodySystem ?? dto.findingName ?? '',
    findingSummary: dto.findingSummary ?? dto.notes ?? dto.findingValue ?? '',
    vitalSigns: dto.vitalSigns ?? dto.findingValue ?? undefined,
    recordedAt: dto.recordedAt ?? dto.createdAt ?? '',
    bodySystem: dto.bodySystem,
    findingName: dto.findingName,
    findingValue: dto.findingValue,
    notes: dto.notes,
    createdAt: dto.createdAt,
  };
}

export const clinicalApi = {
  async listMyPublishedEncounters(params?: {
    page?: number;
    pageSize?: number;
  }): Promise<PaginatedResponse<PublishedEncounter>> {
    const search = new URLSearchParams();
    // UI pages are 1-based, contract is 0-based — convert via the shared helper
    // (passing page=1 raw made the backend skip the first page entirely).
    applyPageParams(search, params);
    const qs = search.toString();
    // Clinical returns { data: [...] } for /encounters/me, not the
    // PaginatedResponse { items } shape the pages read; normalize so the
    // dashboard/history counts match the API.
    const res = await apiClient.get<
      PaginatedResponse<EncounterDto> | { data: EncounterDto[] }
    >(`/api/v1/clinical/encounters/me${qs ? `?${qs}` : ''}`);
    if ('items' in res) return { ...res, items: res.items.map(toEncounterView) };
    const items = (res.data ?? []).map(toEncounterView);
    return { items, page: params?.page ?? 1, pageSize: params?.pageSize ?? items.length, total: items.length };
  },

  async listEncounters(params?: {
    doctorId?: string;
    patientId?: string;
    status?: string;
    page?: number;
    pageSize?: number;
  }): Promise<PaginatedResponse<PublishedEncounter>> {
    const search = new URLSearchParams();
    if (params?.doctorId) search.set('doctorId', params.doctorId);
    if (params?.patientId) search.set('patientId', params.patientId);
    if (params?.status) search.set('status', params.status);
    applyPageParams(search, params);
    const qs = search.toString();
    // Real Clinical returns the contract `{ data, meta }` page; the mock
    // returns `{ items, page, pageSize, total }`. Normalize both — reading
    // only `items` made the assigned-encounter lists empty on the real API
    // (prescriptions/workspace pages reported "no encounter assigned").
    const res = await apiClient.get<unknown>(`/api/v1/clinical/encounters${qs ? `?${qs}` : ''}`);
    if (Array.isArray(res)) {
      const items = res.map((d) => toEncounterView(d as EncounterDto));
      return { items, page: params?.page ?? 1, pageSize: params?.pageSize ?? items.length, total: items.length };
    }
    const r = res as { items?: EncounterDto[]; page?: number; pageSize?: number; total?: number; data?: EncounterDto[]; meta?: { page?: number; size?: number; totalElements?: number } };
    if (Array.isArray(r.items)) {
      return {
        items: r.items.map(toEncounterView),
        page: r.page ?? params?.page ?? 1,
        pageSize: r.pageSize ?? params?.pageSize ?? r.items.length,
        total: r.total ?? r.items.length,
      };
    }
    const data = Array.isArray(r.data) ? r.data : [];
    const items = data.map(toEncounterView);
    return {
      items,
      page: (r.meta?.page ?? 0) + 1,
      pageSize: r.meta?.size ?? params?.pageSize ?? items.length,
      total: r.meta?.totalElements ?? items.length,
    };
  },

  async createEncounter(
    body: CreateEncounterRequest,
    idempotencyKey = generateUuid(),
  ): Promise<PublishedEncounter> {
    const res = await apiClient.post<unknown>('/api/v1/clinical/encounters', body, {
      idempotencyKey,
    });
    return toEncounterView(unwrapData<EncounterDto>(res));
  },

  async getEncounter(encounterId: string): Promise<PublishedEncounter> {
    const res = await apiClient.get<unknown>(
      `/api/v1/clinical/encounters/${encodeURIComponent(encounterId)}`,
    );
    return toEncounterView(unwrapData<EncounterDto>(res));
  },

  async updateEncounter(
    encounterId: string,
    body: UpdateEncounterRequest,
  ): Promise<PublishedEncounter> {
    const res = await apiClient.patch<unknown>(
      `/api/v1/clinical/encounters/${encodeURIComponent(encounterId)}`,
      body,
    );
    return toEncounterView(unwrapData<EncounterDto>(res));
  },

  listEncounterNotes(encounterId: string): Promise<EncounterNote[]> {
    return apiClient.get<unknown>(`/api/v1/clinical/encounters/${encodeURIComponent(encounterId)}/notes`).then((res) => toArray<EncounterNote>(res));
  },

  createEncounterNote(
    encounterId: string,
    body: CreateEncounterNoteRequest,
    idempotencyKey = generateUuid(),
  ): Promise<EncounterNote> {
    return apiClient
      .post<unknown>(`/api/v1/clinical/encounters/${encodeURIComponent(encounterId)}/notes`, body, {
        idempotencyKey,
      })
      .then((res) => unwrapData<EncounterNote>(res));
  },

  updateEncounterNote(
    encounterId: string,
    noteId: string,
    body: UpdateEncounterNoteRequest,
  ): Promise<EncounterNote> {
    return apiClient
      .patch<unknown>(
        `/api/v1/clinical/encounters/${encodeURIComponent(encounterId)}/notes/${encodeURIComponent(noteId)}`,
        body,
      )
      .then((res) => unwrapData<EncounterNote>(res));
  },

  listEncounterSymptoms(encounterId: string): Promise<EncounterSymptom[]> {
    return apiClient
      .get<unknown>(`/api/v1/clinical/encounters/${encodeURIComponent(encounterId)}/symptoms`)
      .then((res) => toArray<EncounterSymptom>(res).map(toSymptomView));
  },

  createEncounterSymptom(
    encounterId: string,
    body: CreateEncounterSymptomRequest,
    idempotencyKey = generateUuid(),
  ): Promise<EncounterSymptom> {
    return apiClient
      .post<unknown>(`/api/v1/clinical/encounters/${encodeURIComponent(encounterId)}/symptoms`, body, {
        idempotencyKey,
      })
      .then((res) => toSymptomView(unwrapData<EncounterSymptom>(res)));
  },

  updateEncounterSymptom(
    encounterId: string,
    symptomId: string,
    body: UpdateEncounterSymptomRequest,
  ): Promise<EncounterSymptom> {
    return apiClient
      .patch<unknown>(
        `/api/v1/clinical/encounters/${encodeURIComponent(encounterId)}/symptoms/${encodeURIComponent(symptomId)}`,
        body,
      )
      .then((res) => toSymptomView(unwrapData<EncounterSymptom>(res)));
  },

  listEncounterFindings(encounterId: string): Promise<EncounterFinding[]> {
    return apiClient
      .get<unknown>(`/api/v1/clinical/encounters/${encodeURIComponent(encounterId)}/findings`)
      .then((res) => toArray<EncounterFinding>(res).map(toFindingView));
  },

  createEncounterFinding(
    encounterId: string,
    body: CreateEncounterFindingRequest,
    idempotencyKey = generateUuid(),
  ): Promise<EncounterFinding> {
    return apiClient
      .post<unknown>(`/api/v1/clinical/encounters/${encodeURIComponent(encounterId)}/findings`, body, {
        idempotencyKey,
      })
      .then((res) => toFindingView(unwrapData<EncounterFinding>(res)));
  },

  updateEncounterFinding(
    encounterId: string,
    findingId: string,
    body: UpdateEncounterFindingRequest,
  ): Promise<EncounterFinding> {
    return apiClient
      .patch<unknown>(
        `/api/v1/clinical/encounters/${encodeURIComponent(encounterId)}/findings/${encodeURIComponent(findingId)}`,
        body,
      )
      .then((res) => toFindingView(unwrapData<EncounterFinding>(res)));
  },

  listEncounterDiagnoses(encounterId: string): Promise<EncounterDiagnosis[]> {
    return apiClient.get<unknown>(`/api/v1/clinical/encounters/${encodeURIComponent(encounterId)}/diagnoses`).then((res) => toArray<EncounterDiagnosis>(res));
  },

  createEncounterDiagnosis(
    encounterId: string,
    body: CreateEncounterDiagnosisRequest,
    idempotencyKey = generateUuid(),
  ): Promise<EncounterDiagnosis> {
    return apiClient
      .post<unknown>(`/api/v1/clinical/encounters/${encodeURIComponent(encounterId)}/diagnoses`, body, {
        idempotencyKey,
      })
      .then((res) => unwrapData<EncounterDiagnosis>(res));
  },

  updateEncounterDiagnosis(
    encounterId: string,
    diagnosisId: string,
    body: UpdateEncounterDiagnosisRequest,
  ): Promise<EncounterDiagnosis> {
    return apiClient
      .patch<unknown>(
        `/api/v1/clinical/encounters/${encodeURIComponent(encounterId)}/diagnoses/${encodeURIComponent(diagnosisId)}`,
        body,
      )
      .then((res) => unwrapData<EncounterDiagnosis>(res));
  },

  listTestCatalog(params?: { keyword?: string }): Promise<TestCatalogItem[]> {
    const search = new URLSearchParams();
    if (params?.keyword) search.set('keyword', params.keyword);
    const qs = search.toString();
    return apiClient
      .get<unknown>(`/api/v1/clinical/test-catalog${qs ? `?${qs}` : ''}`)
      .then((res) => toArray<TestCatalogItem>(res));
  },

  listEncounterTestOrders(encounterId: string): Promise<TestOrder[]> {
    return apiClient.get<unknown>(`/api/v1/clinical/encounters/${encodeURIComponent(encounterId)}/test-orders`).then((res) => toArray<TestOrder>(res));
  },

  createEncounterTestOrder(
    encounterId: string,
    body: CreateTestOrderRequest,
    idempotencyKey = generateUuid(),
  ): Promise<TestOrder> {
    return apiClient.post<unknown>(
      `/api/v1/clinical/encounters/${encodeURIComponent(encounterId)}/test-orders`,
      body,
      { idempotencyKey },
    ).then((res) => unwrapData<TestOrder>(res));
  },

  updateEncounterTestOrder(
    encounterId: string,
    testOrderId: string,
    body: UpdateTestOrderRequest,
  ): Promise<TestOrder> {
    return apiClient.patch<unknown>(
      `/api/v1/clinical/encounters/${encodeURIComponent(encounterId)}/test-orders/${encodeURIComponent(testOrderId)}`,
      body,
    ).then((res) => unwrapData<TestOrder>(res));
  },

  listTestOrderItems(testOrderId: string): Promise<TestOrderItem[]> {
    return apiClient.get<unknown>(`/api/v1/clinical/test-orders/${encodeURIComponent(testOrderId)}/items`).then((res) => toArray<TestOrderItem>(res));
  },

  createTestOrderItem(
    testOrderId: string,
    body: CreateTestOrderItemRequest,
    idempotencyKey = generateUuid(),
  ): Promise<TestOrderItem> {
    return apiClient.post<unknown>(
      `/api/v1/clinical/test-orders/${encodeURIComponent(testOrderId)}/items`,
      body,
      { idempotencyKey },
    ).then((res) => unwrapData<TestOrderItem>(res));
  },

  changeTestOrderItemStatus(
    itemId: string,
    body: ChangeTestOrderItemStatusRequest,
  ): Promise<TestOrderItem> {
    return apiClient.patch<unknown>(
      `/api/v1/clinical/test-order-items/${encodeURIComponent(itemId)}/status`,
      body,
    ).then((res) => unwrapData<TestOrderItem>(res));
  },

  listTestResults(itemId: string): Promise<TestResult[]> {
    return apiClient.get<unknown>(`/api/v1/clinical/test-order-items/${encodeURIComponent(itemId)}/results`).then((res) => toArray<TestResult>(res));
  },

  createTestResult(
    itemId: string,
    body: CreateTestResultRequest,
    idempotencyKey = generateUuid(),
  ): Promise<TestResult> {
    return apiClient.post<unknown>(
      `/api/v1/clinical/test-order-items/${encodeURIComponent(itemId)}/results`,
      body,
      { idempotencyKey },
    ).then((res) => unwrapData<TestResult>(res));
  },

  updateTestResult(resultId: string, body: UpdateTestResultRequest): Promise<TestResult> {
    return apiClient.patch<unknown>(
      `/api/v1/clinical/test-results/${encodeURIComponent(resultId)}`,
      body,
    ).then((res) => unwrapData<TestResult>(res));
  },

  verifyTestResult(
    resultId: string,
    body: VerifyTestResultRequest,
    idempotencyKey = generateUuid(),
  ): Promise<TestResult> {
    return apiClient.post<unknown>(
      `/api/v1/clinical/test-results/${encodeURIComponent(resultId)}/verify`,
      body,
      { idempotencyKey },
    ).then((res) => unwrapData<TestResult>(res));
  },

  listDiagnosticFiles(resultId: string): Promise<DiagnosticFile[]> {
    const res = apiClient.get<unknown>(`/api/v1/clinical/test-results/${encodeURIComponent(resultId)}/files`);
    return res.then((body) => toArray<DiagnosticFile & { diagnosticFileId?: string; fileSizeBytes?: number }>(body)
      .map((file) => ({ ...file, fileId: file.diagnosticFileId ?? file.fileId, sizeBytes: file.fileSizeBytes ?? file.sizeBytes })));
  },

  createDiagnosticFile(
    resultId: string,
    body: CreateDiagnosticFileRequest,
    idempotencyKey = generateUuid(),
  ): Promise<DiagnosticFile> {
    return apiClient.post<unknown>(
      `/api/v1/clinical/test-results/${encodeURIComponent(resultId)}/files`,
      body,
      { idempotencyKey },
    ).then((res) => unwrapData<DiagnosticFile>(res));
  },

  listEncounterPrescriptions(encounterId: string): Promise<Prescription[]> {
    return apiClient.get<unknown>(`/api/v1/clinical/encounters/${encodeURIComponent(encounterId)}/prescriptions`).then((res) => toArray<Prescription>(res));
  },

  createEncounterPrescription(
    encounterId: string,
    body: CreatePrescriptionRequest,
    idempotencyKey = generateUuid(),
  ): Promise<Prescription> {
    return apiClient
      .post<unknown>(`/api/v1/clinical/encounters/${encodeURIComponent(encounterId)}/prescriptions`, body, {
        idempotencyKey,
      })
      .then((res) => unwrapData<Prescription>(res));
  },

  updateEncounterPrescription(
    encounterId: string,
    prescriptionId: string,
    body: UpdatePrescriptionRequest,
  ): Promise<Prescription> {
    return apiClient
      .patch<unknown>(
        `/api/v1/clinical/encounters/${encodeURIComponent(encounterId)}/prescriptions/${encodeURIComponent(prescriptionId)}`,
        body,
      )
      .then((res) => unwrapData<Prescription>(res));
  },

  getPrescription(prescriptionId: string): Promise<Prescription> {
    return apiClient
      .get<unknown>(`/api/v1/clinical/prescriptions/${encodeURIComponent(prescriptionId)}`)
      .then((res) => unwrapData<Prescription>(res));
  },

  issuePrescription(
    prescriptionId: string,
    idempotencyKey = generateUuid(),
  ): Promise<Prescription> {
    return apiClient
      .post<unknown>(
        `/api/v1/clinical/prescriptions/${encodeURIComponent(prescriptionId)}/issue`,
        {},
        { idempotencyKey },
      )
      .then((res) => unwrapData<Prescription>(res));
  },

  async listPrescriptionItems(
    prescriptionId: string | null | undefined,
  ): Promise<PrescriptionItem[]> {
    if (!prescriptionId) return [];
    const res = await apiClient.get<unknown>(
      `/api/v1/clinical/prescriptions/${encodeURIComponent(prescriptionId)}/items`,
    );
    return toArray<PrescriptionItem>(res);
  },

  createPrescriptionItem(
    prescriptionId: string,
    body: CreatePrescriptionItemRequest,
    idempotencyKey = generateUuid(),
  ): Promise<PrescriptionItem> {
    return apiClient
      .post<unknown>(`/api/v1/clinical/prescriptions/${encodeURIComponent(prescriptionId)}/items`, body, {
        idempotencyKey,
      })
      .then((res) => unwrapData<PrescriptionItem>(res));
  },

  updatePrescriptionItem(
    itemId: string,
    body: UpdatePrescriptionItemRequest,
  ): Promise<PrescriptionItem> {
    return apiClient
      .patch<unknown>(`/api/v1/clinical/prescription-items/${encodeURIComponent(itemId)}`, body)
      .then((res) => unwrapData<PrescriptionItem>(res));
  },

  deletePrescriptionItem(itemId: string): Promise<void> {
    return apiClient.delete<void>(
      `/api/v1/clinical/prescription-items/${encodeURIComponent(itemId)}`,
    );
  },

  listEncounterFollowUps(encounterId: string): Promise<FollowUpRecommendation[]> {
    return apiClient.get<unknown>(`/api/v1/clinical/encounters/${encodeURIComponent(encounterId)}/follow-ups`).then((res) => toArray<FollowUpRecommendation>(res));
  },

  createEncounterFollowUp(
    encounterId: string,
    body: CreateFollowUpRequest,
    idempotencyKey = generateUuid(),
  ): Promise<FollowUpRecommendation> {
    return apiClient
      .post<unknown>(`/api/v1/clinical/encounters/${encodeURIComponent(encounterId)}/follow-ups`, body, {
        idempotencyKey,
      })
      .then((res) => unwrapData<FollowUpRecommendation>(res));
  },

  updateEncounterFollowUp(
    encounterId: string,
    followUpId: string,
    body: UpdateFollowUpRequest,
  ): Promise<FollowUpRecommendation> {
    return apiClient
      .patch<unknown>(
        `/api/v1/clinical/encounters/${encodeURIComponent(encounterId)}/follow-ups/${encodeURIComponent(followUpId)}`,
        body,
      )
      .then((res) => unwrapData<FollowUpRecommendation>(res));
  },

  // No GET /summary operation exists in the contract (#163): compose the
  // EncounterSummary shape DoctorPublishPage consumes from the real GETs.
  async getEncounterSummary(encounterId: string): Promise<EncounterSummary> {
    const [encounter, symptoms, findings, diagnoses, notes, prescriptions, testOrders, versions] =
      await Promise.all([
        clinicalApi.getEncounter(encounterId),
        clinicalApi.listEncounterSymptoms(encounterId),
        clinicalApi.listEncounterFindings(encounterId),
        clinicalApi.listEncounterDiagnoses(encounterId),
        clinicalApi.listEncounterNotes(encounterId),
        clinicalApi.listEncounterPrescriptions(encounterId),
        clinicalApi.listEncounterTestOrders(encounterId),
        // Versions require clinical.audit.read; a 403 there must degrade to
        // "no versions yet" instead of failing the whole summary/publish page.
        clinicalApi.listMedicalRecordVersions(encounterId).catch((): MedicalRecordVersion[] => []),
      ]);

    const primary = diagnoses.find((d) => d.diagnosisKind === 'PRIMARY') ?? diagnoses[0];
    const primaryDiagnosis = primary
      ? `${primary.diagnosisCode ? `${primary.diagnosisCode} - ` : ''}${primary.diagnosisName}`
      : undefined;

    const hasDiagnosis = diagnoses.length > 0;
    const hasSummaryText = Boolean(encounter.chiefComplaint?.trim()) || notes.length > 0;
    const status = encounter.status;
    // Mirror the server guards (#133): complete needs a diagnosis plus a
    // chief complaint or a note; publish needs COMPLETED, or
    // READY_FOR_REVIEW with the same data conditions. PUBLISHED -> neither.
    const canComplete =
      status !== 'COMPLETED' && status !== 'PUBLISHED' && hasDiagnosis && hasSummaryText;
    const canPublish =
      status === 'COMPLETED' || (status === 'READY_FOR_REVIEW' && hasDiagnosis && hasSummaryText);

    // Contract MedicalEncounters has no recordVersion field (it only exists
    // on the realtime MedicalRecordPublishedPayload), so derive the next
    // version from the published versions list: max + 1, empty -> 1.
    const versionList = Array.isArray(versions)
      ? versions
      : ((versions as unknown as { data?: MedicalRecordVersion[] })?.data ?? []);
    const nextVersionNumber =
      versionList.reduce((max, v) => Math.max(max, v.versionNumber ?? 0), 0) + 1;

    const completed = status === 'COMPLETED' || status === 'PUBLISHED';
    const checklist = [
      {
        key: 'diagnosis',
        label: 'Chẩn đoán đã được xác nhận',
        description: primaryDiagnosis ?? 'Cần ít nhất 1 chẩn đoán trước khi hoàn tất.',
        passed: hasDiagnosis,
      },
      {
        key: 'summary',
        label: 'Lý do khám hoặc ghi chú chuyên môn',
        description: encounter.summary?.trim() || (encounter.chiefComplaint?.trim()
          ? encounter.chiefComplaint.trim()
          : notes.length > 0
            ? `Đã ghi nhận ${notes.length} ghi chú chuyên môn.`
            : 'Cần lý do khám hoặc ít nhất 1 ghi chú chuyên môn.'),
        passed: hasSummaryText,
      },
      {
        key: 'completed',
        label: 'Đã hoàn tất lần khám',
        description: completed
          ? 'Lần khám đã hoàn tất, sẵn sàng công bố hồ sơ.'
          : 'Hoàn tất lần khám trước khi công bố hồ sơ.',
        passed: completed,
      },
    ];

    return {
      encounter,
      symptomsCount: symptoms.length,
      findingsCount: findings.length,
      diagnosesCount: diagnoses.length,
      notesCount: notes.length,
      prescriptionsCount: prescriptions.length,
      testOrdersCount: testOrders.length,
      primaryDiagnosis,
      nextVersionNumber,
      canComplete,
      canPublish,
      checklist,
    };
  },

  async completeEncounter(
    encounterId: string,
    idempotencyKey = generateUuid(),
  ): Promise<PublishedEncounter> {
    const res = await apiClient.post<unknown>(
      `/api/v1/clinical/encounters/${encodeURIComponent(encounterId)}/complete`,
      {},
      { idempotencyKey },
    );
    return toEncounterView(unwrapData<EncounterDto>(res));
  },

  // Publish returns the published encounter DTO (with recordVersion), not a
  // MedicalRecordVersion — map it like every other encounter read/write.
  async publishEncounter(
    encounterId: string,
    idempotencyKey = generateUuid(),
  ): Promise<PublishedEncounter> {
    const res = await apiClient.post<unknown>(
      `/api/v1/clinical/encounters/${encodeURIComponent(encounterId)}/publish`,
      {},
      { idempotencyKey },
    );
    return toEncounterView(unwrapData<EncounterDto>(res));
  },

  listMedicalRecordVersions(encounterId: string): Promise<MedicalRecordVersion[]> {
    return apiClient.get<unknown>(`/api/v1/clinical/encounters/${encodeURIComponent(encounterId)}/versions`).then((res) => toArray<MedicalRecordVersion>(res));
  },

  listClinicalAuditLogs(encounterId: string): Promise<ClinicalAuditLog[]> {
    return apiClient.get<unknown>(`/api/v1/clinical/encounters/${encodeURIComponent(encounterId)}/audit-logs`).then((res) => toArray<ClinicalAuditLog>(res));
  },
};
