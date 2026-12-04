import { apiClient } from '@/api/client';
import { generateUuid } from '@/lib/correlation';
import type { PaginatedResponse } from '@/types/common';
import type {
  CreateEncounterDiagnosisRequest,
  CreateEncounterFindingRequest,
  CreateEncounterNoteRequest,
  CreateEncounterRequest,
  CreateEncounterSymptomRequest,
  EncounterDiagnosis,
  EncounterFinding,
  EncounterNote,
  EncounterSymptom,
  FollowUpRecommendation,
  Prescription,
  PrescriptionItem,
  PublishedEncounter,
  TestOrder,
  TestOrderItem,
  TestResult,
  UpdateEncounterDiagnosisRequest,
  UpdateEncounterFindingRequest,
  UpdateEncounterNoteRequest,
  UpdateEncounterRequest,
  UpdateEncounterSymptomRequest,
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

  listEncounterTestOrders(encounterId: string): Promise<TestOrder[]> {
    return apiClient.get<TestOrder[]>(
      `/api/v1/clinical/encounters/${encounterId}/test-orders`,
    );
  },

  listTestOrderItems(testOrderId: string): Promise<TestOrderItem[]> {
    return apiClient.get<TestOrderItem[]>(`/api/v1/clinical/test-orders/${testOrderId}/items`);
  },

  listTestResults(itemId: string): Promise<TestResult[]> {
    return apiClient.get<TestResult[]>(`/api/v1/clinical/test-order-items/${itemId}/results`);
  },

  listEncounterPrescriptions(encounterId: string): Promise<Prescription[]> {
    return apiClient.get<Prescription[]>(
      `/api/v1/clinical/encounters/${encounterId}/prescriptions`,
    );
  },

  getPrescription(prescriptionId: string): Promise<Prescription> {
    return apiClient.get<Prescription>(`/api/v1/clinical/prescriptions/${prescriptionId}`);
  },

  listPrescriptionItems(prescriptionId: string): Promise<PrescriptionItem[]> {
    return apiClient.get<PrescriptionItem[]>(
      `/api/v1/clinical/prescriptions/${prescriptionId}/items`,
    );
  },

  listEncounterFollowUps(encounterId: string): Promise<FollowUpRecommendation[]> {
    return apiClient.get<FollowUpRecommendation[]>(
      `/api/v1/clinical/encounters/${encounterId}/follow-ups`,
    );
  },
};
