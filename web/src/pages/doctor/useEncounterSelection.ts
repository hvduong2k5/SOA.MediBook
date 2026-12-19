import { useMemo } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { clinicalApi } from '@/api/endpoints/clinical';
import { useAuth } from '@/features/auth/AuthContext';

// Key the whole form by this ID so drafts and pending dialogs never cross encounters.
export function useEncounterSelection() {
  const { user } = useAuth();
  const { encounterId: paramEncounterId } = useParams<{ encounterId?: string }>();
  const [searchParams] = useSearchParams();
  const encountersQuery = useQuery({
    queryKey: ['clinical', 'encounters', 'assigned', user?.doctorId],
    queryFn: () => clinicalApi.listEncounters({ doctorId: user?.doctorId ?? undefined, pageSize: 20 }),
    enabled: Boolean(user),
  });

  const assignedEncounters = useMemo(
    () => encountersQuery.data?.items ?? [],
    [encountersQuery.data?.items],
  );

  const activeEncounterId =
    paramEncounterId ??
    searchParams.get('encounterId') ??
    assignedEncounters.find((e) => e.status === 'IN_PROGRESS')?.id ??
    assignedEncounters.find((e) => e.status === 'DRAFT')?.id ??
    assignedEncounters.find((e) => e.status === 'COMPLETED')?.id ??
    assignedEncounters[0]?.id ??
    '';

  return { activeEncounterId, assignedEncounters, encountersQuery };
}
