import { apiClient } from '@/api/client';
import type { PaginatedResponse } from '@/types/common';
import type {
  EncounterDiagnosis,
  FollowUpRecommendation,
  Prescription,
  PrescriptionItem,
  PublishedEncounter,
  TestOrder,
  TestOrderItem,
  TestResult,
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

  getEncounter(encounterId: string): Promise<PublishedEncounter> {
    return apiClient.get<PublishedEncounter>(`/api/v1/clinical/encounters/${encounterId}`);
  },

  listEncounterDiagnoses(encounterId: string): Promise<EncounterDiagnosis[]> {
    return apiClient.get<EncounterDiagnosis[]>(
      `/api/v1/clinical/encounters/${encounterId}/diagnoses`,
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
