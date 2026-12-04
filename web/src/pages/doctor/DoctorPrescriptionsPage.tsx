import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError } from '@/api/errors';
import { catalogApi } from '@/api/endpoints/catalog';
import { clinicalApi } from '@/api/endpoints/clinical';
import type { PrescriptionItem } from '@/api/types';
import {
  Alert,
  Button,
  EmptyState,
  ErrorState,
  FormField,
  Input,
  Modal,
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

export function DoctorPrescriptionsPage() {
  usePageMeta(
    'Đơn thuốc & tái khám',
    'Bác sĩ kê đơn thuốc, chỉnh sửa trước khi phát hành và đề xuất lịch tái khám.',
  );

  const { user, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const { encounterId: paramEncounterId } = useParams<{ encounterId?: string }>();
  const [searchParams] = useSearchParams();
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
  const [medQuantity, setMedQuantity] = useState('10');
  const [medUsage, setMedUsage] = useState('');

  // Follow-up form
  const [followUpDate, setFollowUpDate] = useState('');
  const [followUpSpecialty, setFollowUpSpecialty] = useState('');
  const [followUpNotes, setFollowUpNotes] = useState('');

  // Confirm modals
  const [issueOpen, setIssueOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');

  const encountersQuery = useQuery({
    queryKey: ['clinical', 'encounters', 'assigned', user?.doctorId],
    queryFn: () =>
      clinicalApi.listEncounters({ doctorId: user?.doctorId ?? undefined, pageSize: 20 }),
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
    assignedEncounters[0]?.id ??
    '';

  const encounterQuery = useQuery({
    queryKey: ['clinical', 'encounter', activeEncounterId],
    queryFn: () => clinicalApi.getEncounter(activeEncounterId),
    enabled: Boolean(activeEncounterId),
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
      setFollowUpDate(activeFollowUp.recommendedDate ?? '');
      setFollowUpSpecialty(activeFollowUp.specialtyName ?? '');
      setFollowUpNotes(activeFollowUp.instructions ?? '');
    }
  }, [activeFollowUp]);

  const items = useMemo(() => itemsQuery.data ?? [], [itemsQuery.data]);
  const isLocked =
    activePrescription?.status === 'ISSUED' || activePrescription?.status === 'CANCELLED';

  const ensurePrescription = async () => {
    if (activePrescription) return activePrescription.prescriptionId;
    const created = await clinicalApi.createEncounterPrescription(
      activeEncounterId,
      { instructions: rxInstructions.trim() || undefined },
      generateUuid(),
    );
    return created.prescriptionId;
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
        quantity: Number(medQuantity) || undefined,
        usageInstruction: medUsage.trim() || undefined,
      };
      if (editingItemId) {
        return clinicalApi.updatePrescriptionItem(editingItemId, payload);
      }
      return clinicalApi.createPrescriptionItem(rxId, payload, generateUuid());
    },
    onSuccess: () => {
      setEditingItemId(null);
      setMedName('');
      setMedStrength('');
      setMedDosage('');
      setMedFrequency('');
      setMedUsage('');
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

  const saveDraftMutation = useMutation({
    mutationFn: async () => {
      const rxId = await ensurePrescription();
      await clinicalApi.updateEncounterPrescription(activeEncounterId, rxId, {
        instructions: rxInstructions.trim() || undefined,
      });
      if (followUpDate || followUpNotes.trim() || followUpSpecialty) {
        const fuPayload = {
          recommendedDate: followUpDate || undefined,
          specialtyName: followUpSpecialty || undefined,
          instructions: followUpNotes.trim() || undefined,
        };
        if (activeFollowUp) {
          await clinicalApi.updateEncounterFollowUp(
            activeEncounterId,
            activeFollowUp.followUpId,
            fuPayload,
          );
        } else {
          await clinicalApi.createEncounterFollowUp(
            activeEncounterId,
            fuPayload,
            generateUuid(),
          );
        }
      }
    },
    onSuccess: () => {
      setFeedback({ tone: 'success', text: 'Đã lưu bản nháp đơn thuốc và tái khám.' });
      void queryClient.invalidateQueries({ queryKey: ['clinical', 'prescriptions', activeEncounterId] });
      void queryClient.invalidateQueries({ queryKey: ['clinical', 'follow-ups', activeEncounterId] });
    },
    onError: (err) => {
      setFeedback({
        tone: 'danger',
        text: err instanceof ApiError ? err.message : 'Không thể lưu bản nháp.',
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
      setFeedback({
        tone: 'success',
        text: 'Đã phát hành đơn thuốc (ISSUED). Đơn thuốc đã được khóa chỉnh sửa.',
      });
      void queryClient.invalidateQueries({ queryKey: ['clinical', 'prescriptions', activeEncounterId] });
    },
    onError: (err) => {
      setIssueOpen(false);
      setFeedback({
        tone: 'danger',
        text: err instanceof ApiError ? err.message : 'Không thể phát hành đơn thuốc.',
      });
    },
  });

  const cancelMutation = useMutation({
    mutationFn: () =>
      clinicalApi.cancelPrescription(
        activePrescription!.prescriptionId,
        cancelReason.trim() || undefined,
        generateUuid(),
      ),
    onSuccess: () => {
      setCancelOpen(false);
      setCancelReason('');
      setFeedback({ tone: 'success', text: 'Đã hủy đơn thuốc nháp.' });
      void queryClient.invalidateQueries({ queryKey: ['clinical', 'prescriptions', activeEncounterId] });
    },
    onError: (err) => {
      setCancelOpen(false);
      setFeedback({
        tone: 'danger',
        text: err instanceof ApiError ? err.message : 'Không thể hủy đơn thuốc.',
      });
    },
  });

  const handleItemSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (isLocked) return;
    if (!medName.trim()) {
      setFeedback({ tone: 'danger', text: 'Tên thuốc là bắt buộc.' });
      return;
    }
    saveItemMutation.mutate();
  };

  const editItem = (item: PrescriptionItem) => {
    setEditingItemId(item.prescriptionItemId);
    setMedName(item.medicationName);
    setMedStrength(item.strength ?? '');
    setMedDosage(item.dosage ?? '');
    setMedFrequency(item.frequency ?? '');
    setMedDuration(String(item.durationDays ?? 5));
    setMedQuantity(String(item.quantity ?? 10));
    setMedUsage(item.usageInstruction ?? '');
  };

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  const navItems = user ? getNavItemsForRole(user, location.pathname) : [];
  const encounter = encounterQuery.data;
  const specialties = (specialtiesQuery.data?.items ?? []).filter((s) => s.status === 'ACTIVE');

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
          encounter && (
            <div className="doctor-diag-encounter-pill">
              Mã đợt khám: <strong>{encounter.encounterCode ?? encounter.id.slice(0, 8)}</strong>
              {' | '}Bệnh nhân: <strong>{encounter.patientName ?? 'Bệnh nhân'}</strong>
            </div>
          )
        }
      />

      {feedback && (
        <div className="auth-card__alert">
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

      {!activeEncounterId && !encountersQuery.isLoading && (
        <EmptyState title="Chưa chọn lần khám" description="Vui lòng mở encounter được phân công." />
      )}

      {encounter && (
        <div className="appointments-split">
          {/* Cột trái: Thông tin đơn thuốc */}
          <section className="patient-panel" aria-label="Thông tin đơn thuốc">
            <div className="reception-section-head">
              <h2 className="patient-panel__title">Thông tin đơn thuốc</h2>
              <StatusBadge
                label={activePrescription?.status ?? 'DRAFT'}
                tone={
                  activePrescription?.status === 'ISSUED'
                    ? 'success'
                    : activePrescription?.status === 'CANCELLED'
                      ? 'danger'
                      : 'warning'
                }
              />
            </div>

            {isLocked && (
              <div className="auth-card__alert">
                <Alert tone={activePrescription?.status === 'ISSUED' ? 'success' : 'warning'}>
                  {activePrescription?.status === 'ISSUED'
                    ? 'Đơn thuốc đã phát hành (ISSUED) và đã khóa chỉnh sửa.'
                    : 'Đơn thuốc đã bị hủy.'}
                </Alert>
              </div>
            )}

            {!isLocked && (
              <form className="reception-walkin-form" onSubmit={handleItemSubmit}>
                <div className="doctor-encounter-row-2">
                  <FormField id="rx-med-name" label="Tên thuốc">
                    <Input
                      id="rx-med-name"
                      value={medName}
                      onChange={(e) => setMedName(e.target.value)}
                      placeholder="Ví dụ: Paracetamol 500mg"
                    />
                  </FormField>
                  <FormField id="rx-med-strength" label="Hàm lượng / dạng">
                    <Input
                      id="rx-med-strength"
                      value={medStrength}
                      onChange={(e) => setMedStrength(e.target.value)}
                      placeholder="Ví dụ: Viên nén"
                    />
                  </FormField>
                </div>

                <div className="doctor-encounter-row-2">
                  <FormField id="rx-med-dosage" label="Liều dùng">
                    <Input
                      id="rx-med-dosage"
                      value={medDosage}
                      onChange={(e) => setMedDosage(e.target.value)}
                      placeholder="Ví dụ: 1 viên"
                    />
                  </FormField>
                  <FormField id="rx-med-frequency" label="Tần suất">
                    <Input
                      id="rx-med-frequency"
                      value={medFrequency}
                      onChange={(e) => setMedFrequency(e.target.value)}
                      placeholder="Ví dụ: 2 lần/ngày"
                    />
                  </FormField>
                </div>

                <div className="doctor-encounter-row-2">
                  <FormField id="rx-med-quantity" label="Số lượng">
                    <Input
                      id="rx-med-quantity"
                      type="number"
                      min={1}
                      value={medQuantity}
                      onChange={(e) => setMedQuantity(e.target.value)}
                    />
                  </FormField>
                  <FormField id="rx-med-duration" label="Thời gian (ngày)">
                    <Input
                      id="rx-med-duration"
                      type="number"
                      min={1}
                      value={medDuration}
                      onChange={(e) => setMedDuration(e.target.value)}
                    />
                  </FormField>
                </div>

                <FormField id="rx-med-usage" label="Hướng dẫn sử dụng">
                  <Input
                    id="rx-med-usage"
                    value={medUsage}
                    onChange={(e) => setMedUsage(e.target.value)}
                    placeholder="Ví dụ: Sau ăn"
                  />
                </FormField>

                <div className="reception-verify-actions">
                  {editingItemId && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => {
                        setEditingItemId(null);
                        setMedName('');
                        setMedStrength('');
                      }}
                    >
                      Hủy sửa
                    </Button>
                  )}
                  <Button type="submit" variant="outline" disabled={saveItemMutation.isPending}>
                    {editingItemId ? 'Cập nhật thuốc' : '+ Thêm thuốc'}
                  </Button>
                </div>
              </form>
            )}

            <div className="doctor-encounter-tab-stack">
              <div className="notifications-pref-heading">Danh sách thuốc ({items.length})</div>
              {itemsQuery.isLoading && <Skeleton height="120px" />}
              {items.length === 0 && !itemsQuery.isLoading ? (
                <EmptyState title="Chưa có thuốc nào trong đơn" />
              ) : (
                <div className="history-table-wrap">
                  <table className="history-table">
                    <thead>
                      <tr>
                        <th>Thuốc</th>
                        <th>Liều dùng</th>
                        <th>Tần suất</th>
                        <th>Thời gian</th>
                        {!isLocked && <th>Thao tác</th>}
                      </tr>
                    </thead>
                    <tbody>
                      {items.map((item) => (
                        <tr key={item.prescriptionItemId}>
                          <td>
                            <strong>{item.medicationName}</strong>
                            {item.strength && (
                              <div className="public-card__meta">{item.strength}</div>
                            )}
                          </td>
                          <td>{item.dosage ?? '—'}</td>
                          <td>{item.frequency ?? '—'}</td>
                          <td>{item.durationDays ? `${item.durationDays} ngày` : '—'}</td>
                          {!isLocked && (
                            <td>
                              <div className="reception-verify-actions">
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => editItem(item)}
                                >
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
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <FormField id="rx-instructions" label="Lời dặn chung của đơn thuốc">
                <Input
                  id="rx-instructions"
                  disabled={isLocked}
                  value={rxInstructions}
                  onChange={(e) => setRxInstructions(e.target.value)}
                  placeholder="Ví dụ: Uống thuốc đúng giờ, tái khám nếu bất thường..."
                />
              </FormField>
            </div>
          </section>

          {/* Cột phải: Tái khám & Phát hành */}
          <aside className="patient-panel" aria-label="Tái khám">
            <h2 className="patient-panel__title">Tái khám</h2>

            <div className="reception-walkin-form">
              <FormField id="followup-date" label="Ngày tái khám">
                <Input
                  id="followup-date"
                  type="date"
                  value={followUpDate}
                  onChange={(e) => setFollowUpDate(e.target.value)}
                />
              </FormField>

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

              <FormField id="followup-notes" label="Ghi chú tái khám">
                <textarea
                  id="followup-notes"
                  className="ui-input doctor-encounter-textarea"
                  rows={3}
                  value={followUpNotes}
                  onChange={(e) => setFollowUpNotes(e.target.value)}
                  placeholder="Ví dụ: Tái khám sau 2 tuần..."
                />
              </FormField>

              <Alert tone="info">
                Xem trước hướng dẫn: Thông tin đơn thuốc và tái khám cần được bác sĩ rà soát trước
                khi phát hành.
              </Alert>

              <div className="reception-verify-actions">
                {!isLocked && (
                  <>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={saveDraftMutation.isPending}
                      onClick={() => saveDraftMutation.mutate()}
                    >
                      Lưu bản nháp
                    </Button>
                    {activePrescription && (
                      <Button
                        type="button"
                        variant="danger"
                        onClick={() => setCancelOpen(true)}
                      >
                        Hủy đơn
                      </Button>
                    )}
                    <Button
                      type="button"
                      disabled={items.length === 0 || issueMutation.isPending}
                      onClick={() => setIssueOpen(true)}
                    >
                      Phát hành
                    </Button>
                  </>
                )}
              </div>
            </div>
          </aside>
        </div>
      )}

      {/* Confirm Issue Modal */}
      <Modal
        open={issueOpen}
        onClose={() => setIssueOpen(false)}
        title="Xác nhận phát hành đơn thuốc"
      >
        <div className="reception-modal-form">
          <Alert tone="warning">
            Sau khi phát hành (ISSUED), đơn thuốc sẽ bị khóa và không thể thêm, sửa hoặc xóa thuốc.
          </Alert>
          <div className="reception-verify-actions">
            <Button type="button" variant="outline" onClick={() => setIssueOpen(false)}>
              Đóng
            </Button>
            <Button
              type="button"
              disabled={issueMutation.isPending}
              onClick={() => issueMutation.mutate()}
            >
              Xác nhận phát hành
            </Button>
          </div>
        </div>
      </Modal>

      {/* Confirm Cancel Modal */}
      <Modal
        open={cancelOpen}
        onClose={() => setCancelOpen(false)}
        title="Xác nhận hủy đơn thuốc"
      >
        <div className="reception-modal-form">
          <FormField id="rx-cancel-reason" label="Lý do hủy đơn">
            <Input
              id="rx-cancel-reason"
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder="Nhập lý do hủy đơn thuốc..."
            />
          </FormField>
          <div className="reception-verify-actions">
            <Button type="button" variant="outline" onClick={() => setCancelOpen(false)}>
              Đóng
            </Button>
            <Button
              type="button"
              variant="danger"
              disabled={cancelMutation.isPending}
              onClick={() => cancelMutation.mutate()}
            >
              Xác nhận hủy
            </Button>
          </div>
        </div>
      </Modal>
    </StaffShell>
  );
}
