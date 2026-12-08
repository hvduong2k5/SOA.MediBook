import { apiClient } from '@/api/client';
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

export const clinicalApi = {
  listMyPublishedEncounters(params?: {
    page?: number;
    pageSize?: number;
  }): Promise<PaginatedResponse<PublishedEncounter>> {
    const search = new URLSearchParams();
    if (params?.page) search.set('page', String(params.page));
    if (params?.pageSize) search.set('pageSize', String(params.pageSize));
    const qs = search.toString();
    return apiClient.get<PaginatedResponse<PublishedEncounter>>(
      `/api/v1/clinical/encounters/me${qs ? `?${qs}` : ''}`,
    );
  },

  listEncounters(params?: {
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
    if (params?.page) search.set('page', String(params.page));
    if (params?.pageSize) search.set('pageSize', String(params.pageSize));
    const qs = search.toString();
    return apiClient.get<PaginatedResponse<PublishedEncounter>>(
      `/api/v1/clinical/encounters${qs ? `?${qs}` : ''}`,
    );
  },

  createEncounter(
    body: CreateEncounterRequest,
    idempotencyKey = generateUuid(),
  ): Promise<PublishedEncounter> {
    return apiClient.post<PublishedEncounter>('/api/v1/clinical/encounters', body, {
      idempotencyKey,
    });
  },

  getEncounter(encounterId: string): Promise<PublishedEncounter> {
    return apiClient.get<PublishedEncounter>(
      `/api/v1/clinical/encounters/${encodeURIComponent(encounterId)}`,
    );
  },

  updateEncounter(
    encounterId: string,
    body: UpdateEncounterRequest,
  ): Promise<PublishedEncounter> {
    return apiClient.patch<PublishedEncounter>(
      `/api/v1/clinical/encounters/${encodeURIComponent(encounterId)}`,
      body,
    );
  },

  listEncounterNotes(encounterId: string): Promise<EncounterNote[]> {
    return apiClient.get<EncounterNote[]>(
      `/api/v1/clinical/encounters/${encodeURIComponent(encounterId)}/notes`,
    );
  },

  createEncounterNote(
    encounterId: string,
    body: CreateEncounterNoteRequest,
    idempotencyKey = generateUuid(),
  ): Promise<EncounterNote> {
    return apiClient.post<EncounterNote>(
      `/api/v1/clinical/encounters/${encodeURIComponent(encounterId)}/notes`,
      body,
      { idempotencyKey },
    );
  },

  updateEncounterNote(
    encounterId: string,
    noteId: string,
    body: UpdateEncounterNoteRequest,
  ): Promise<EncounterNote> {
    return apiClient.patch<EncounterNote>(
      `/api/v1/clinical/encounters/${encodeURIComponent(encounterId)}/notes/${encodeURIComponent(noteId)}`,
      body,
    );
  },

  listEncounterSymptoms(encounterId: string): Promise<EncounterSymptom[]> {
    return apiClient.get<EncounterSymptom[]>(
      `/api/v1/clinical/encounters/${encodeURIComponent(encounterId)}/symptoms`,
    );
  },

  createEncounterSymptom(
    encounterId: string,
    body: CreateEncounterSymptomRequest,
    idempotencyKey = generateUuid(),
  ): Promise<EncounterSymptom> {
    return apiClient.post<EncounterSymptom>(
      `/api/v1/clinical/encounters/${encodeURIComponent(encounterId)}/symptoms`,
      body,
      { idempotencyKey },
    );
  },

  updateEncounterSymptom(
    encounterId: string,
    symptomId: string,
    body: UpdateEncounterSymptomRequest,
  ): Promise<EncounterSymptom> {
    return apiClient.patch<EncounterSymptom>(
      `/api/v1/clinical/encounters/${encodeURIComponent(encounterId)}/symptoms/${encodeURIComponent(symptomId)}`,
      body,
    );
  },

  listEncounterFindings(encounterId: string): Promise<EncounterFinding[]> {
    return apiClient.get<EncounterFinding[]>(
      `/api/v1/clinical/encounters/${encodeURIComponent(encounterId)}/findings`,
    );
  },

  createEncounterFinding(
    encounterId: string,
    body: CreateEncounterFindingRequest,
    idempotencyKey = generateUuid(),
  ): Promise<EncounterFinding> {
    return apiClient.post<EncounterFinding>(
      `/api/v1/clinical/encounters/${encodeURIComponent(encounterId)}/findings`,
      body,
      { idempotencyKey },
    );
  },

  updateEncounterFinding(
    encounterId: string,
    findingId: string,
    body: UpdateEncounterFindingRequest,
  ): Promise<EncounterFinding> {
    return apiClient.patch<EncounterFinding>(
      `/api/v1/clinical/encounters/${encodeURIComponent(encounterId)}/findings/${encodeURIComponent(findingId)}`,
      body,
    );
  },

  listEncounterDiagnoses(encounterId: string): Promise<EncounterDiagnosis[]> {
    return apiClient.get<EncounterDiagnosis[]>(
      `/api/v1/clinical/encounters/${encodeURIComponent(encounterId)}/diagnoses`,
    );
  },

  createEncounterDiagnosis(
    encounterId: string,
    body: CreateEncounterDiagnosisRequest,
    idempotencyKey = generateUuid(),
  ): Promise<EncounterDiagnosis> {
    return apiClient.post<EncounterDiagnosis>(
      `/api/v1/clinical/encounters/${encodeURIComponent(encounterId)}/diagnoses`,
      body,
      { idempotencyKey },
    );
  },

  updateEncounterDiagnosis(
    encounterId: string,
    diagnosisId: string,
    body: UpdateEncounterDiagnosisRequest,
  ): Promise<EncounterDiagnosis> {
    return apiClient.patch<EncounterDiagnosis>(
      `/api/v1/clinical/encounters/${encodeURIComponent(encounterId)}/diagnoses/${encodeURIComponent(diagnosisId)}`,
      body,
    );
  },

  listTestCatalog(params?: { keyword?: string }): Promise<TestCatalogItem[]> {
    const search = new URLSearchParams();
    if (params?.keyword) search.set('keyword', params.keyword);
    const qs = search.toString();
    return apiClient.get<TestCatalogItem[]>(
      `/api/v1/clinical/test-catalog${qs ? `?${qs}` : ''}`,
    );
  },

  listEncounterTestOrders(encounterId: string): Promise<TestOrder[]> {
    return apiClient.get<TestOrder[]>(
      `/api/v1/clinical/encounters/${encodeURIComponent(encounterId)}/test-orders`,
    );
  },

  createEncounterTestOrder(
    encounterId: string,
    body: CreateTestOrderRequest,
    idempotencyKey = generateUuid(),
  ): Promise<TestOrder> {
    return apiClient.post<TestOrder>(
      `/api/v1/clinical/encounters/${encodeURIComponent(encounterId)}/test-orders`,
      body,
      { idempotencyKey },
    );
  },

  getTestOrder(testOrderId: string): Promise<TestOrder> {
    return apiClient.get<TestOrder>(
      `/api/v1/clinical/test-orders/${encodeURIComponent(testOrderId)}`,
    );
  },

  updateEncounterTestOrder(
    encounterId: string,
    testOrderId: string,
    body: UpdateTestOrderRequest,
  ): Promise<TestOrder> {
    return apiClient.patch<TestOrder>(
      `/api/v1/clinical/encounters/${encodeURIComponent(encounterId)}/test-orders/${encodeURIComponent(testOrderId)}`,
      body,
    );
  },

  listTestOrderItems(testOrderId: string): Promise<TestOrderItem[]> {
    return apiClient.get<TestOrderItem[]>(
      `/api/v1/clinical/test-orders/${encodeURIComponent(testOrderId)}/items`,
    );
  },

  createTestOrderItem(
    testOrderId: string,
    body: CreateTestOrderItemRequest,
    idempotencyKey = generateUuid(),
  ): Promise<TestOrderItem> {
    return apiClient.post<TestOrderItem>(
      `/api/v1/clinical/test-orders/${encodeURIComponent(testOrderId)}/items`,
      body,
      { idempotencyKey },
    );
  },

  changeTestOrderItemStatus(
    itemId: string,
    body: ChangeTestOrderItemStatusRequest,
  ): Promise<TestOrderItem> {
    return apiClient.patch<TestOrderItem>(
      `/api/v1/clinical/test-order-items/${encodeURIComponent(itemId)}/status`,
      body,
    );
  },

  listTestResults(itemId: string): Promise<TestResult[]> {
    return apiClient.get<TestResult[]>(
      `/api/v1/clinical/test-order-items/${encodeURIComponent(itemId)}/results`,
    );
  },

  createTestResult(
    itemId: string,
    body: CreateTestResultRequest,
    idempotencyKey = generateUuid(),
  ): Promise<TestResult> {
    return apiClient.post<TestResult>(
      `/api/v1/clinical/test-order-items/${encodeURIComponent(itemId)}/results`,
      body,
      { idempotencyKey },
    );
  },

  updateTestResult(resultId: string, body: UpdateTestResultRequest): Promise<TestResult> {
    return apiClient.patch<TestResult>(
      `/api/v1/clinical/test-results/${encodeURIComponent(resultId)}`,
      body,
    );
  },

  verifyTestResult(
    resultId: string,
    body: VerifyTestResultRequest,
    idempotencyKey = generateUuid(),
  ): Promise<TestResult> {
    return apiClient.post<TestResult>(
      `/api/v1/clinical/test-results/${encodeURIComponent(resultId)}/verify`,
      body,
      { idempotencyKey },
    );
  },

  listDiagnosticFiles(resultId: string): Promise<DiagnosticFile[]> {
    return apiClient.get<DiagnosticFile[]>(
      `/api/v1/clinical/test-results/${encodeURIComponent(resultId)}/files`,
    );
  },

  createDiagnosticFile(
    resultId: string,
    body: CreateDiagnosticFileRequest,
    idempotencyKey = generateUuid(),
  ): Promise<DiagnosticFile> {
    return apiClient.post<DiagnosticFile>(
      `/api/v1/clinical/test-results/${encodeURIComponent(resultId)}/files`,
      body,
      { idempotencyKey },
    );
  },

  listEncounterPrescriptions(encounterId: string): Promise<Prescription[]> {
    return apiClient.get<Prescription[]>(
      `/api/v1/clinical/encounters/${encodeURIComponent(encounterId)}/prescriptions`,
    );
  },

  createEncounterPrescription(
    encounterId: string,
    body: CreatePrescriptionRequest,
    idempotencyKey = generateUuid(),
  ): Promise<Prescription> {
    return apiClient.post<Prescription>(
      `/api/v1/clinical/encounters/${encodeURIComponent(encounterId)}/prescriptions`,
      body,
      { idempotencyKey },
    );
  },

  updateEncounterPrescription(
    encounterId: string,
    prescriptionId: string,
    body: UpdatePrescriptionRequest,
  ): Promise<Prescription> {
    return apiClient.patch<Prescription>(
      `/api/v1/clinical/encounters/${encodeURIComponent(encounterId)}/prescriptions/${encodeURIComponent(prescriptionId)}`,
      body,
    );
  },

  getPrescription(prescriptionId: string): Promise<Prescription> {
    return apiClient.get<Prescription>(
      `/api/v1/clinical/prescriptions/${encodeURIComponent(prescriptionId)}`,
    );
  },

  issuePrescription(
    prescriptionId: string,
    idempotencyKey = generateUuid(),
  ): Promise<Prescription> {
    return apiClient.post<Prescription>(
      `/api/v1/clinical/prescriptions/${encodeURIComponent(prescriptionId)}/issue`,
      {},
      { idempotencyKey },
    );
  },

  cancelPrescription(
    prescriptionId: string,
    reason?: string,
    idempotencyKey = generateUuid(),
  ): Promise<Prescription> {
    return apiClient.post<Prescription>(
      `/api/v1/clinical/prescriptions/${encodeURIComponent(prescriptionId)}/cancel`,
      { reason },
      { idempotencyKey },
    );
  },

  listPrescriptionItems(prescriptionId: string): Promise<PrescriptionItem[]> {
    return apiClient.get<PrescriptionItem[]>(
      `/api/v1/clinical/prescriptions/${encodeURIComponent(prescriptionId)}/items`,
    );
  },

  createPrescriptionItem(
    prescriptionId: string,
    body: CreatePrescriptionItemRequest,
    idempotencyKey = generateUuid(),
  ): Promise<PrescriptionItem> {
    return apiClient.post<PrescriptionItem>(
      `/api/v1/clinical/prescriptions/${encodeURIComponent(prescriptionId)}/items`,
      body,
      { idempotencyKey },
    );
  },

  updatePrescriptionItem(
    itemId: string,
    body: UpdatePrescriptionItemRequest,
  ): Promise<PrescriptionItem> {
    return apiClient.patch<PrescriptionItem>(
      `/api/v1/clinical/prescription-items/${encodeURIComponent(itemId)}`,
      body,
    );
  },

  deletePrescriptionItem(itemId: string): Promise<void> {
    return apiClient.delete<void>(
      `/api/v1/clinical/prescription-items/${encodeURIComponent(itemId)}`,
    );
  },

  listEncounterFollowUps(encounterId: string): Promise<FollowUpRecommendation[]> {
    return apiClient.get<FollowUpRecommendation[]>(
      `/api/v1/clinical/encounters/${encodeURIComponent(encounterId)}/follow-ups`,
    );
  },

  createEncounterFollowUp(
    encounterId: string,
    body: CreateFollowUpRequest,
    idempotencyKey = generateUuid(),
  ): Promise<FollowUpRecommendation> {
    return apiClient.post<FollowUpRecommendation>(
      `/api/v1/clinical/encounters/${encodeURIComponent(encounterId)}/follow-ups`,
      body,
      { idempotencyKey },
    );
  },

  updateEncounterFollowUp(
    encounterId: string,
    followUpId: string,
    body: UpdateFollowUpRequest,
  ): Promise<FollowUpRecommendation> {
    return apiClient.patch<FollowUpRecommendation>(
      `/api/v1/clinical/encounters/${encodeURIComponent(encounterId)}/follow-ups/${encodeURIComponent(followUpId)}`,
      body,
    );
  },

  getEncounterSummary(encounterId: string): Promise<EncounterSummary> {
    return apiClient.get<EncounterSummary>(
      `/api/v1/clinical/encounters/${encodeURIComponent(encounterId)}/summary`,
    );
  },

  completeEncounter(
    encounterId: string,
    idempotencyKey = generateUuid(),
  ): Promise<PublishedEncounter> {
    return apiClient.post<PublishedEncounter>(
      `/api/v1/clinical/encounters/${encodeURIComponent(encounterId)}/complete`,
      {},
      { idempotencyKey },
    );
  },

  publishEncounter(
    encounterId: string,
    idempotencyKey = generateUuid(),
  ): Promise<MedicalRecordVersion> {
    return apiClient.post<MedicalRecordVersion>(
      `/api/v1/clinical/encounters/${encodeURIComponent(encounterId)}/publish`,
      {},
      { idempotencyKey },
    );
  },

  listMedicalRecordVersions(encounterId: string): Promise<MedicalRecordVersion[]> {
    return apiClient.get<MedicalRecordVersion[]>(
      `/api/v1/clinical/encounters/${encodeURIComponent(encounterId)}/versions`,
    );
  },

  listClinicalAuditLogs(encounterId: string): Promise<ClinicalAuditLog[]> {
    return apiClient.get<ClinicalAuditLog[]>(
      `/api/v1/clinical/encounters/${encodeURIComponent(encounterId)}/audit-logs`,
    );
  },
};
