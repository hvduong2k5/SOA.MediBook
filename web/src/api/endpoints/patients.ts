import { apiClient } from '@/api/client';
import type { DataEnvelope } from '@/types/common';
import type { PatientProfile } from '@/api/types';

export const patientsApi = {
  getMe(): Promise<DataEnvelope<PatientProfile>> {
    return apiClient.get<DataEnvelope<PatientProfile>>('/api/v1/patients/me');
  },
};
