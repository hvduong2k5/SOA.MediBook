import { useEncounterSelection } from './useEncounterSelection';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError } from '@/api/errors';
import { patientsApi } from '@/api/endpoints/patients';
import { catalogApi } from '@/api/endpoints/catalog';
import { clinicalApi } from '@/api/endpoints/clinical';
import type { PrescriptionItem } from '@/api/types';
import {
  Alert,
  Button,
  ConfirmModal,
  DataTable,
  type DataTableColumn,
  EmptyState,
  ErrorState,
  FormField,
  Input,
  PageHeader,
  RealtimeConnectionBadge,
  Select,
  Skeleton,
  StaffShell,
  StatusBadge,
} from '@/components';
import { useAuth } from '@/features/auth/AuthContext';
import { getNavItemsForRole, getStaffRoleLabel } from '@/features/auth/roles';
import { useRealtime } from '@/features/realtime/RealtimeContext';
import { generateUuid } from '@/lib/correlation';
import { usePageMeta } from '@/lib/seo';
import '../patient/PatientPages.css';
import './DoctorPrescriptionsPage.css';

export function DoctorPrescriptionsPage() {
  const selection = useEncounterSelection();
  return <DoctorPrescriptionsForm key={selection.activeEncounterId} {...selection} />;
}

function DoctorPrescriptionsForm({
  activeEncounterId, assignedEncounters, encountersQuery,
}: ReturnType<typeof useEncounterSelection>) {
  usePageMeta(
    'Đơn thuốc & tái khám',
    'Bác sĩ kê đơn thuốc, chỉnh sửa trước khi phát hành và đề xuất lịch tái khám.',
  );

  const { user, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { status: realtimeStatus, lastSyncAt } = useRealtime();

  const [feedback, setFeedback] = useState<{ tone: 'success' | 'danger'; text: string } | null>(
    null,
  );
  const [rxInstructions, setRxInstructions] = useState('');

  // Medication item form
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [medName, setMedName] = useState('');
  const [medStrength, setMedStrength] = useState('');
  const [medDosage, setMedDosage] = useState('');
  const [medFrequency, setMedFrequency] = useState('');
  const [medDuration, setMedDuration] = useState('5');
  const [medQuantity, setMedQuantity] = useState('');
  const [medUsage, setMedUsage] = useState('');

  // Follow-up form
  const [followUpAfterDays, setFollowUpAfterDays] = useState('');
  const [reminderTime, setReminderTime] = useState('08:00');
  const [followUpDate, setFollowUpDate] = useState('');
  const [followUpSpecialty, setFollowUpSpecialty] = useState('');
  const [followUpNotes, setFollowUpNotes] = useState('');

  // Confirm modals
  const [issueOpen, setIssueOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [issueError, setIssueError] = useState<string | null>(null);
  const [cancelError, setCancelError] = useState<string | null>(null);

  const encounterQuery = useQuery({
    queryKey: ['clinical', 'encounter', activeEncounterId],
    queryFn: () => clinicalApi.getEncounter(activeEncounterId),
    enabled: Boolean(activeEncounterId),
  });

  const patientId = encounterQuery.data?.patientId;
  const patientQuery = useQuery({
    queryKey: ['clinical', 'encounter-patient', patientId],
    queryFn: () => patientsApi.getPatient(patientId!),
    enabled: Boolean(patientId),
  });

  const specialtiesQuery = useQuery({
    queryKey: ['catalog', 'specialties'],
    queryFn: () => catalogApi.listSpecialties({ pageSize: 50 }),
    enabled: Boolean(user),
  });

  const prescriptionsQuery = useQuery({
    queryKey: ['clinical', 'prescriptions', activeEncounterId],
    queryFn: () => clinicalApi.listEncounterPrescriptions(activeEncounterId),
    enabled: Boolean(activeEncounterId && encounterQuery.isSuccess),
  });

  const activePrescription = useMemo(
    () => prescriptionsQuery.data?.[0] ?? null,
    [prescriptionsQuery.data],
  );

  const itemsQuery = useQuery({
    queryKey: ['clinical', 'prescription-items', activePrescription?.prescriptionId],
    queryFn: () => clinicalApi.listPrescriptionItems(activePrescription!.prescriptionId),
    enabled: Boolean(activePrescription?.prescriptionId),
  });

  const followUpsQuery = useQuery({
    queryKey: ['clinical', 'follow-ups', activeEncounterId],
    queryFn: () => clinicalApi.listEncounterFollowUps(activeEncounterId),
    enabled: Boolean(activeEncounterId && encounterQuery.isSuccess),
  });

  const activeFollowUp = useMemo(
    () => followUpsQuery.data?.[0] ?? null,
    [followUpsQuery.data],
  );

  useEffect(() => {
    if (activePrescription) {
      setRxInstructions(activePrescription.instructions ?? '');
    }
  }, [activePrescription]);

  useEffect(() => {
    if (activeFollowUp) {
      setFollowUpAfterDays(
        activeFollowUp.recommendedAfterDays ? String(activeFollowUp.recommendedAfterDays) : '',
      );
      setFollowUpDate(activeFollowUp.recommendedDate ?? '');
      setFollowUpSpecialty(activeFollowUp.specialtyName ?? '');
      setFollowUpNotes(activeFollowUp.instructions ?? '');
    }
  }, [activeFollowUp]);

  const items = useMemo(() => itemsQuery.data ?? [], [itemsQuery.data]);
  const isLocked =
    activePrescription?.status === 'ISSUED' || activePrescription?.status === 'CANCELLED';
  const prescriptionStatus = activePrescription?.status ?? 'DRAFT';
  const prescriptionStatusTone =
    prescriptionStatus === 'ISSUED'
      ? 'success'
      : prescriptionStatus === 'CANCELLED'
        ? 'danger'
        : 'warning';

  const ensurePrescription = async () => {
    // Guard: only reuse/create a prescription when we end up with a real id;
    // never pass an empty/undefined id into create-item/issue calls.
    if (activePrescription?.prescriptionId) return activePrescription.prescriptionId;
    const created = await clinicalApi.createEncounterPrescription(
      activeEncounterId,
      { instructions: rxInstructions.trim() || undefined },
      generateUuid(),
    );
    if (!created.prescriptionId) {
      throw new Error('Không tạo được đơn thuốc: thiếu prescriptionId từ máy chủ.');
    }
    return created.prescriptionId;
  };

  const clearItemForm = () => {
    setEditingItemId(null);
    setMedName('');
    setMedStrength('');
    setMedDosage('');
    setMedFrequency('');
    setMedDuration('5');
    setMedQuantity('');
    setMedUsage('');
  };

  const saveItemMutation = useMutation({
    mutationFn: async () => {
      const rxId = await ensurePrescription();
      const payload = {
        medicationName: medName.trim(),
        strength: medStrength.trim() || undefined,
        dosage: medDosage.trim() || undefined,
        frequency: medFrequency.trim() || undefined,
        durationDays: Number(medDuration) || undefined,
        quantity: Number(medQuantity),
        usageInstruction: medUsage.trim() || undefined,
      };
      if (editingItemId) {
        return clinicalApi.updatePrescriptionItem(editingItemId, payload);
      }
      return clinicalApi.createPrescriptionItem(rxId, payload, generateUuid());
    },
    onSuccess: () => {
      clearItemForm();
      setFeedback({ tone: 'success', text: 'Đã lưu thuốc vào đơn.' });
      void queryClient.invalidateQueries({ queryKey: ['clinical', 'prescriptions', activeEncounterId] });
      void queryClient.invalidateQueries({ queryKey: ['clinical', 'prescription-items'] });
    },
    onError: (err) => {
      setFeedback({
        tone: 'danger',
        text: err instanceof ApiError ? err.message : 'Không thể lưu thuốc.',
      });
    },
  });

  const deleteItemMutation = useMutation({
    mutationFn: (itemId: string) => clinicalApi.deletePrescriptionItem(itemId),
    onSuccess: () => {
      setFeedback({ tone: 'success', text: 'Đã xóa thuốc khỏi đơn.' });
      void queryClient.invalidateQueries({ queryKey: ['clinical', 'prescription-items'] });
    },
    onError: (err) => {
      setFeedback({
        tone: 'danger',
        text: err instanceof ApiError ? err.message : 'Không thể xóa thuốc.',
      });
    },
  });

  const saveRxDraftMutation = useMutation({
    mutationFn: async () => {
      const rxId = await ensurePrescription();
      await clinicalApi.updateEncounterPrescription(activeEncounterId, rxId, {
        instructions: rxInstructions.trim() || undefined,
      });
    },
    onSuccess: () => {
      setFeedback({ tone: 'success', text: 'Đã lưu nháp đơn thuốc.' });
      void queryClient.invalidateQueries({ queryKey: ['clinical', 'prescriptions', activeEncounterId] });
    },
    onError: (err) => {
      setFeedback({
        tone: 'danger',
        text: err instanceof ApiError ? err.message : 'Không thể lưu bản nháp đơn thuốc.',
      });
    },
  });

  const saveFollowUpMutation = useMutation({
    mutationFn: async () => {
      const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' });
      const target = new Date(today + 'T00:00:00Z');
      target.setUTCDate(target.getUTCDate() + Number(followUpAfterDays));
      const date = followUpDate || target.toISOString().slice(0, 10);
      const reminderAt = date + 'T' + reminderTime + ':00+07:00';
      const fuPayload = {
        recommendedDate: date,
        recommendedAfterDays: Number(followUpAfterDays) || undefined,
        instructions: [
          followUpSpecialty && `Chuyên khoa: ${followUpSpecialty}`,
          followUpNotes.trim(),
        ].filter(Boolean).join('\n') || undefined,
      };
      if (activeFollowUp) {
        return clinicalApi.updateEncounterFollowUp(
          activeEncounterId,
          activeFollowUp.followUpId,
          fuPayload,
        );
      }
      return clinicalApi.createEncounterFollowUp(activeEncounterId, { ...fuPayload, reminderAt }, generateUuid());
    },
    onSuccess: () => {
      setFeedback({ tone: 'success', text: 'Đã lưu tái khám.' });
      void queryClient.invalidateQueries({ queryKey: ['clinical', 'follow-ups', activeEncounterId] });
    },
    onError: (err) => {
      setFeedback({
        tone: 'danger',
        text: err instanceof ApiError ? err.message : 'Không thể lưu tái khám.',
      });
    },
  });

  const issueMutation = useMutation({
    mutationFn: async () => {
      const rxId = await ensurePrescription();
      return clinicalApi.issuePrescription(rxId, generateUuid());
    },
    onSuccess: () => {
      setIssueOpen(false);
      setIssueError(null);
      setFeedback({
        tone: 'success',
        text: 'Đã phát hành đơn thuốc (ISSUED). Đơn thuốc đã được khóa chỉnh sửa.',
      });
      void queryClient.invalidateQueries({ queryKey: ['clinical', 'prescriptions', activeEncounterId] });
    },
    onError: (err) => {
      // Keep the popup open and surface the error inside it.
      setIssueError(
        err instanceof ApiError ? err.message : 'Không thể phát hành đơn thuốc.',
      );
    },
  });

  const cancelMutation = useMutation({
    // Contract PATCH accepts status only (additionalProperties: false, no
    // reason field): cancel via status CANCELLED mapped to the real operation.
    mutationFn: () =>
      clinicalApi.updateEncounterPrescription(activeEncounterId, activePrescription!.prescriptionId, {
        status: 'CANCELLED',
      }),
    onSuccess: () => {
      setCancelOpen(false);
      setCancelError(null);
      setFeedback({ tone: 'success', text: 'Đã hủy đơn thuốc nháp.' });
      void queryClient.invalidateQueries({ queryKey: ['clinical', 'prescriptions', activeEncounterId] });
    },
    onError: (err) => {
      // Keep the popup open and surface the error inside it.
      setCancelError(
        err instanceof ApiError ? err.message : 'Không thể hủy đơn thuốc.',
      );
    },
  });

  const handleItemSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (isLocked) return;
    if (!medName.trim()) {
      setFeedback({ tone: 'danger', text: 'Tên thuốc là bắt buộc.' });
      return;
    }
    if (!medDosage.trim()) {
      setFeedback({ tone: 'danger', text: 'Liều dùng là bắt buộc.' });
      return;
    }
    if (!medFrequency.trim()) {
      setFeedback({ tone: 'danger', text: 'Tần suất là bắt buộc.' });
      return;
    }
    if (!Number.isFinite(Number(medQuantity)) || Number(medQuantity) <= 0) {
      setFeedback({ tone: 'danger', text: 'Nhập số lượng thuốc lớn hơn 0.' });
      return;
    }
    saveItemMutation.mutate();
  };

  const handleSaveFollowUp = () => {
    if (!followUpAfterDays && !followUpDate && !followUpSpecialty && !followUpNotes.trim()) {
      setFeedback({ tone: 'danger', text: 'Chưa có thông tin tái khám để lưu.' });
      return;
    }
    if (!followUpDate && (!Number.isInteger(Number(followUpAfterDays)) || Number(followUpAfterDays) < 1)) {
      setFeedback({ tone: 'danger', text: 'Nhập ngày tái khám hoặc số ngày sau lượt khám.' });
      return;
    }
    if (!activeFollowUp && (!reminderTime || (followUpDate && Date.parse(followUpDate + 'T' + reminderTime + ':00+07:00') <= Date.now()))) {
      setFeedback({ tone: 'danger', text: 'Chọn thời gian nhắc tái khám trong tương lai.' });
      return;
    }
    saveFollowUpMutation.mutate();
  };

  const handleEncounterChange = (nextEncounterId: string) => {
    if (!nextEncounterId) return;
    clearItemForm();
    setFeedback(null);
    setIssueError(null);
    setCancelError(null);
    navigate(`/doctor/encounters/${nextEncounterId}/prescriptions`);
  };

  const editItem = (item: PrescriptionItem) => {
    setEditingItemId(item.prescriptionItemId);
    setMedName(item.medicationName);
    setMedStrength(item.strength ?? '');
    setMedDosage(item.dosage ?? '');
    setMedFrequency(item.frequency ?? '');
    setMedDuration(String(item.durationDays ?? 5));
    setMedQuantity(String(item.quantity ?? ''));
    setMedUsage(item.usageInstruction ?? '');
  };

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  const navItems = user ? getNavItemsForRole(user, location.pathname, activeEncounterId) : [];
  const encounter = encounterQuery.data;
  const specialties = (specialtiesQuery.data?.items ?? []).filter((s) => s.status === 'ACTIVE');

  const itemColumns: DataTableColumn<PrescriptionItem>[] = [
    {
      key: 'medication',
      header: 'Thuốc',
      render: (item) => {
        const sub = [
          item.strength,
          `SL: ${item.quantity ?? 'Chưa nhập'}`,
          item.durationDays ? `${item.durationDays} ngày` : undefined,
        ]
          .filter(Boolean)
          .join(' • ');
        return (
          <>
            <strong>{item.medicationName}</strong>
            {sub && <div className="drx__subtext">{sub}</div>}
          </>
        );
      },
    },
    {
      key: 'dosage',
      header: 'Liều',
      render: (item) => item.dosage ?? '—',
    },
    {
      key: 'frequency',
      header: 'Tần suất',
      render: (item) => (
        <div className="drx__freq-cell">
          <span>{item.frequency ?? '—'}</span>
          <StatusBadge label={prescriptionStatus} tone={prescriptionStatusTone} />
        </div>
      ),
    },
  ];
  if (!isLocked) {
    itemColumns.push({
      key: 'actions',
      header: 'Thao tác',
      render: (item) => (
        <div className="drx__row-actions">
          <Button type="button" size="sm" variant="ghost" onClick={() => editItem(item)}>
            Sửa
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={deleteItemMutation.isPending}
            onClick={() => deleteItemMutation.mutate(item.prescriptionItemId)}
          >
            Xóa
          </Button>
        </div>
      ),
    });
  }

  return (
    <StaffShell
      roleLabel={user ? getStaffRoleLabel(user) : 'Bác sĩ'}
      pageTitle="Đơn thuốc & tái khám"
      navItems={navItems}
      user={user}
      onLogout={handleLogout}
      topbarRight={
        <div className="patient-header-actions">
          <RealtimeConnectionBadge status={realtimeStatus} lastSyncAt={lastSyncAt} />
        </div>
      }
    >
      <PageHeader
        title="Đơn thuốc và tái khám"
        subtitle="Tạo nội dung chuyên môn gắn với encounter đang mở"
        breadcrumbs={[
          { label: 'Clinical', href: '/doctor/queue' },
          { label: 'Đơn thuốc & tái khám' },
        ]}
        actions={
          <div className="drx__encounter-select">
            <FormField id="rx-encounter-select" label="Encounter được phân công">
              <Select
                id="rx-encounter-select"
                value={activeEncounterId}
                onChange={(e) => handleEncounterChange(e.target.value)}
                disabled={assignedEncounters.length === 0}
                placeholder={
                  assignedEncounters.length === 0 ? 'Chưa có encounter được phân công' : undefined
                }
                options={assignedEncounters.map((enc) => ({
                  value: enc.id,
                  label: `${enc.encounterCode ?? enc.id.slice(0, 8)} • ${enc.patientName ?? enc.patientId.slice(0, 8)} (${enc.status})`,
                }))}
              />
            </FormField>
            {encounter && (
              <p className="drx__encounter-meta">
                Mã đợt khám: <strong>{encounter.encounterCode ?? encounter.id.slice(0, 8)}</strong>
                {' | '}Bệnh nhân: <strong>{patientQuery.data?.data.fullName ?? encounter.patientName ?? encounter.patientId}</strong>
              </p>
            )}
          </div>
        }
      />

      {feedback && (
        <div className="drx__alert">
          <Alert tone={feedback.tone}>{feedback.text}</Alert>
        </div>
      )}

      {encounterQuery.isError && (
        <ErrorState
          title="Không thể truy cập đơn thuốc"
          description={
            encounterQuery.error instanceof ApiError
              ? encounterQuery.error.message
              : 'Chỉ bác sĩ được phân công mới tạo/sửa được đơn thuốc.'
          }
          onRetry={() => void encounterQuery.refetch()}
        />
      )}

      {encounterQuery.isLoading && <Skeleton height="240px" />}

      {encountersQuery.isError && (
        <ErrorState
          title="Không thể tải danh sách lần khám được phân công"
          description={
            encountersQuery.error instanceof ApiError
              ? encountersQuery.error.message
              : 'Không thể tải danh sách encounter được phân công.'
          }
          onRetry={() => void encountersQuery.refetch()}
        />
      )}

      {!activeEncounterId && !encountersQuery.isLoading && !encountersQuery.isError && (
        <EmptyState title="Chưa chọn lần khám" description="Vui lòng mở encounter được phân công." />
      )}

      {(prescriptionsQuery.isLoading || followUpsQuery.isLoading) && <Skeleton height="240px" />}
      {(prescriptionsQuery.isError || followUpsQuery.isError) && (
        <ErrorState title="Không thể tải đơn thuốc hoặc lịch tái khám"
          onRetry={() => { void prescriptionsQuery.refetch(); void followUpsQuery.refetch(); }} />
      )}
      {encounter && prescriptionsQuery.isSuccess && followUpsQuery.isSuccess && (
        <div className="drx__grid">
          {/* Cột trái: Thông tin đơn thuốc */}
          <section className="patient-panel drx__card" aria-label="Thông tin đơn thuốc">
            <h2 className="patient-panel__title drx__card-title">Thông tin đơn thuốc</h2>

            {isLocked && (
              <>
                <div className="drx__alert">
                  <Alert tone={activePrescription?.status === 'ISSUED' ? 'success' : 'warning'}>
                    {activePrescription?.status === 'ISSUED'
                      ? 'Đơn thuốc đã phát hành (ISSUED) và đã khóa chỉnh sửa.'
                      : 'Đơn thuốc đã bị hủy.'}
                  </Alert>
                </div>
                <FormField id="rx-instructions" label="Hướng dẫn điều trị chung">
                  <textarea
                    id="rx-instructions"
                    className="ui-input drx__textarea"
                    rows={3}
                    disabled
                    value={rxInstructions}
                  />
                </FormField>
              </>
            )}

            {!isLocked && (
              <form className="drx__form" onSubmit={handleItemSubmit}>
                <div className="drx__form-grid">
                  <FormField id="rx-med-name" label="Tên thuốc" required>
                    <Input
                      id="rx-med-name"
                      value={medName}
                      onChange={(e) => setMedName(e.target.value)}
                      placeholder="Nhập tên thuốc"
                    />
                  </FormField>
                  <FormField id="rx-med-strength" label="Dạng thuốc">
                    <Input
                      id="rx-med-strength"
                      value={medStrength}
                      onChange={(e) => setMedStrength(e.target.value)}
                      placeholder="Nhập dạng thuốc"
                    />
                  </FormField>
                  <FormField id="rx-med-dosage" label="Liều dùng" required>
                    <Input
                      id="rx-med-dosage"
                      value={medDosage}
                      onChange={(e) => setMedDosage(e.target.value)}
                      placeholder="Nhập liều dùng"
                    />
                  </FormField>
                  <FormField id="rx-med-frequency" label="Tần suất" required>
                    <Input
                      id="rx-med-frequency"
                      value={medFrequency}
                      onChange={(e) => setMedFrequency(e.target.value)}
                      placeholder="Nhập tần suất"
                    />
                  </FormField>
                  <FormField id="rx-med-duration" label="Thời gian dùng">
                    <Input
                      id="rx-med-duration"
                      type="number"
                      min={1}
                      value={medDuration}
                      onChange={(e) => setMedDuration(e.target.value)}
                    />
                  </FormField>
                  <FormField id="rx-med-quantity" label="Số lượng" required>
                    <Input id="rx-med-quantity" type="number" min={0.01} step={0.01}
                      value={medQuantity} onChange={(e) => setMedQuantity(e.target.value)} />
                  </FormField>
                  <FormField id="rx-med-usage" label="Hướng dẫn sử dụng">
                    <Input
                      id="rx-med-usage"
                      value={medUsage}
                      onChange={(e) => setMedUsage(e.target.value)}
                      placeholder="Nhập hướng dẫn sử dụng"
                    />
                  </FormField>
                  <div className="drx__span-2">
                    <FormField id="rx-instructions" label="Hướng dẫn điều trị chung">
                      <textarea
                        id="rx-instructions"
                        className="ui-input drx__textarea"
                        rows={3}
                        value={rxInstructions}
                        onChange={(e) => setRxInstructions(e.target.value)}
                        placeholder="Nhập hướng dẫn điều trị chung"
                      />
                    </FormField>
                  </div>
                </div>

                <div className="drx__actions">
                  {editingItemId && (
                    <Button type="button" variant="outline" onClick={clearItemForm}>
                      Hủy sửa
                    </Button>
                  )}
                  <Button
                    type="button"
                    variant="outline"
                    disabled={saveRxDraftMutation.isPending}
                    onClick={() => saveRxDraftMutation.mutate()}
                  >
                    Lưu nháp đơn thuốc
                  </Button>
                  <Button type="submit" disabled={saveItemMutation.isPending}>
                    {editingItemId ? 'Cập nhật thuốc' : '+ Thêm vào danh sách'}
                  </Button>
                </div>
              </form>
            )}
          </section>

          {/* Cột phải: Danh sách thuốc (trên) + Tái khám (dưới) */}
          <div className="drx__column-stack">
            <section className="patient-panel drx__card" aria-label="Danh sách thuốc">
              <div className="drx__card-head">
                <h2 className="patient-panel__title drx__card-title">Danh sách thuốc</h2>
                <StatusBadge label={`${items.length} thuốc`} tone="info" />
              </div>

              {itemsQuery.isLoading && <Skeleton height="120px" />}
              {itemsQuery.isError && !itemsQuery.isLoading && (
                <ErrorState
                  title="Không thể tải danh sách thuốc"
                  description={
                    itemsQuery.error instanceof ApiError
                      ? itemsQuery.error.message
                      : 'Không thể tải danh sách thuốc của đơn thuốc.'
                  }
                  onRetry={() => void itemsQuery.refetch()}
                />
              )}
              {items.length === 0 && !itemsQuery.isLoading && !itemsQuery.isError ? (
                <EmptyState title="Chưa có thuốc nào trong đơn" />
              ) : (
                items.length > 0 && (
                  <DataTable
                    columns={itemColumns}
                    rows={items}
                    getRowKey={(item) => item.prescriptionItemId}
                  />
                )
              )}
            </section>

            <aside className="patient-panel drx__card" aria-label="Tái khám">
              <h2 className="patient-panel__title drx__card-title">Tái khám</h2>

              <div className="drx__form-stack">
                <div className="drx__form-grid">
                  <FormField
                    id="followup-after-days"
                    label="Khuyến nghị"
                    hint="Số ngày sau đợt khám này"
                  >
                    <Input
                      id="followup-after-days"
                      type="number"
                      min={1}
                      value={followUpAfterDays}
                      onChange={(e) => { setFollowUpAfterDays(e.target.value); setFollowUpDate(''); }}
                      placeholder="Nhập số ngày"
                    />
                  </FormField>
                  <FormField id="followup-date" label="Ngày đề xuất">
                    <Input
                      id="followup-date"
                      type="date"
                      value={followUpDate}
                      onChange={(e) => { setFollowUpDate(e.target.value); setFollowUpAfterDays(''); }}
                    />
                  </FormField>
                </div>

                {!activeFollowUp && (
                  <FormField id="followup-time" label="Giờ nhắc vào ngày tái khám (giờ Việt Nam)">
                    <Input id="followup-time" type="time" value={reminderTime}
                      onChange={(e) => setReminderTime(e.target.value)} />
                  </FormField>
                )}
                <FormField id="followup-specialty" label="Chuyên khoa">
                  <Select
                    id="followup-specialty"
                    value={followUpSpecialty}
                    onChange={(e) => setFollowUpSpecialty(e.target.value)}
                    options={[
                      { value: '', label: 'Chọn chuyên khoa' },
                      ...specialties.map((s) => ({ value: s.name, label: s.name })),
                    ]}
                  />
                </FormField>

                <FormField id="followup-notes" label="Điều kiện tái khám">
                  <textarea
                    id="followup-notes"
                    className="ui-input drx__textarea"
                    rows={3}
                    value={followUpNotes}
                    onChange={(e) => setFollowUpNotes(e.target.value)}
                    placeholder="Nhập điều kiện hoặc lưu ý khi tái khám"
                  />
                </FormField>

                <Alert tone="info">
                  Xem trước hướng dẫn: Thông tin đơn thuốc và tái khám cần được bác sĩ rà soát trước
                  khi phát hành.
                </Alert>

                <div className="drx__actions">
                  {!isLocked && (
                    <>
                      <Button
                        type="button"
                        variant="outline"
                        disabled={saveFollowUpMutation.isPending}
                        onClick={handleSaveFollowUp}
                      >
                        Lưu tái khám
                      </Button>
                      {activePrescription && (
                        <Button
                          type="button"
                          variant="danger"
                          onClick={() => {
                            setCancelError(null);
                            setCancelOpen(true);
                          }}
                        >
                          Hủy đơn
                        </Button>
                      )}
                      <Button
                        type="button"
                        disabled={items.length === 0 || items.some((item) => !item.quantity) || issueMutation.isPending}
                        onClick={() => {
                          setIssueError(null);
                          setIssueOpen(true);
                        }}
                      >
                        Xác nhận &amp; Phát hành đơn thuốc
                      </Button>
                    </>
                  )}
                </div>
              </div>
            </aside>
          </div>
        </div>
      )}

      {/* Confirm Issue Modal */}
      <ConfirmModal
        open={issueOpen}
        onClose={() => {
          setIssueOpen(false);
          setIssueError(null);
        }}
        title="Xác nhận phát hành đơn thuốc"
        confirmLabel="Xác nhận phát hành"
        cancelLabel="Đóng"
        confirmLoading={issueMutation.isPending}
        onConfirm={() => issueMutation.mutate()}
        error={issueError}
      >
        <ul>
          {items.map((item) => (
            <li key={item.prescriptionItemId}>{item.medicationName} · Số lượng {item.quantity ?? 'Chưa nhập'}</li>
          ))}
        </ul>
        <Alert tone="warning">
          Sau khi phát hành (ISSUED), đơn thuốc sẽ bị khóa và không thể thêm, sửa hoặc xóa thuốc.
        </Alert>
      </ConfirmModal>

      {/* Confirm Cancel Modal */}
      <ConfirmModal
        open={cancelOpen}
        onClose={() => {
          setCancelOpen(false);
          setCancelError(null);
        }}
        title="Xác nhận hủy đơn thuốc"
        confirmLabel="Xác nhận hủy"
        cancelLabel="Đóng"
        confirmVariant="danger"
        confirmLoading={cancelMutation.isPending}
        onConfirm={() => cancelMutation.mutate()}
        error={cancelError}
      >
        <Alert tone="warning">
          Đơn thuốc nháp sẽ bị hủy và không thể khôi phục. Đơn thuốc đã phát hành (ISSUED)
          không thể hủy.
        </Alert>
      </ConfirmModal>
    </StaffShell>
  );
}
