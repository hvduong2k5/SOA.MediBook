import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError } from '@/api/errors';
import { patientsApi } from '@/api/endpoints/patients';
import type { CreatePatientRequest, PatientProfile } from '@/api/types';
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
import { getNavItemsForRole } from '@/features/auth/roles';
import { useRealtime } from '@/features/realtime/RealtimeContext';
import { generateUuid } from '@/lib/correlation';
import { usePageMeta } from '@/lib/seo';
import '../patient/PatientPages.css';

function formatDateVi(isoOrYmd?: string): string {
  if (!isoOrYmd) return '—';
  const d = new Date(isoOrYmd);
  if (Number.isNaN(d.getTime())) return isoOrYmd;
  return d.toLocaleDateString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length === 0) return 'BN';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ''}${parts[parts.length - 1]![0] ?? ''}`.toUpperCase();
}

function highlightMatch(text: string, query: string): ReactNode {
  const q = query.trim();
  if (!q) return text;
  const idx = text.toLowerCase().indexOf(q.toLowerCase());
  if (idx === -1) return text;
  return (
    <>
      {text.slice(0, idx)}
      <mark className="reception-highlight">{text.slice(idx, idx + q.length)}</mark>
      {text.slice(idx + q.length)}
    </>
  );
}

export function ReceptionPatientsPage() {
  usePageMeta(
    'Tra cứu & tạo hồ sơ bệnh nhân',
    'Nhân viên tiếp đón tra cứu bệnh nhân trong phạm vi cơ sở, xác minh danh tính và tạo hồ sơ walk-in.',
  );

  const { user, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { status: realtimeStatus, lastSyncAt } = useRealtime();

  const [searchInput, setSearchInput] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [verifyIdentity, setVerifyIdentity] = useState(false);
  const [verifyDuplicate, setVerifyDuplicate] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);

  // Create walk-in modal
  const [createOpen, setCreateOpen] = useState(false);
  const [createKey, setCreateKey] = useState(() => generateUuid());
  const [createForm, setCreateForm] = useState<CreatePatientRequest>({
    fullName: '',
    dateOfBirth: '',
    gender: 'MALE',
    phone: '',
    address: '',
  });
  const [createError, setCreateError] = useState<string | null>(null);

  // Profile detail modal
  const [detailOpen, setDetailOpen] = useState(false);
  const [editPhone, setEditPhone] = useState('');
  const [editAddress, setEditAddress] = useState('');
  const [newContactValue, setNewContactValue] = useState('');
  const [newAddressLine, setNewAddressLine] = useState('');
  const [newEmergencyName, setNewEmergencyName] = useState('');
  const [newEmergencyPhone, setNewEmergencyPhone] = useState('');

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchInput.trim());
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const patientsQuery = useQuery({
    queryKey: ['reception', 'patients', debouncedQuery, user?.branchId],
    queryFn: () =>
      patientsApi.listPatients({
        q: debouncedQuery || undefined,
        branchId: user?.branchId ?? undefined,
        page: 1,
        pageSize: 20,
      }),
  });

  const patients = useMemo(() => patientsQuery.data?.items ?? [], [patientsQuery.data?.items]);

  useEffect(() => {
    if (patients.length > 0 && !patients.some((p) => p.id === selectedId)) {
      setSelectedId(patients[0]!.id);
      setVerifyIdentity(false);
      setVerifyDuplicate(false);
    }
  }, [patients, selectedId]);

  const selectedPatient: PatientProfile | null = useMemo(
    () => patients.find((p) => p.id === selectedId) ?? null,
    [patients, selectedId],
  );

  // Detail modal queries (only when detailOpen & selectedPatient)
  const patientDetailQuery = useQuery({
    queryKey: ['reception', 'patient-detail', selectedId],
    queryFn: () => patientsApi.getPatient(selectedId!),
    enabled: Boolean(detailOpen && selectedId),
  });

  const contactsQuery = useQuery({
    queryKey: ['reception', 'patient-contacts', selectedId],
    queryFn: () => patientsApi.listContacts(selectedId!),
    enabled: Boolean(detailOpen && selectedId),
  });

  const addressesQuery = useQuery({
    queryKey: ['reception', 'patient-addresses', selectedId],
    queryFn: () => patientsApi.listAddresses(selectedId!),
    enabled: Boolean(detailOpen && selectedId),
  });

  const emergencyQuery = useQuery({
    queryKey: ['reception', 'patient-emergency', selectedId],
    queryFn: () => patientsApi.listEmergencyContacts(selectedId!),
    enabled: Boolean(detailOpen && selectedId),
  });

  useEffect(() => {
    const p = patientDetailQuery.data?.data ?? selectedPatient;
    if (p) {
      setEditPhone(p.phone ?? '');
      setEditAddress(p.address ?? '');
    }
  }, [patientDetailQuery.data?.data, selectedPatient]);

  const duplicateMatches = useMemo(() => {
    const nameNorm = createForm.fullName.trim().toLowerCase();
    const phoneNorm = createForm.phone.trim();
    const dob = createForm.dateOfBirth.trim();
    if (!nameNorm && !phoneNorm) return [];
    return patients.filter((p) => {
      const phoneMatch = phoneNorm.length >= 6 && p.phone === phoneNorm;
      const nameDobMatch =
        nameNorm.length >= 3 &&
        p.fullName.toLowerCase() === nameNorm &&
        (!dob || p.dateOfBirth === dob);
      return phoneMatch || nameDobMatch;
    });
  }, [createForm.dateOfBirth, createForm.fullName, createForm.phone, patients]);

  const createMutation = useMutation({
    mutationFn: (payload: CreatePatientRequest) =>
      patientsApi.createPatient({ ...payload, branchId: user?.branchId ?? undefined }, createKey),
    onSuccess: (res) => {
      setCreateOpen(false);
      setCreateError(null);
      setCreateKey(generateUuid());
      setCreateForm({ fullName: '', dateOfBirth: '', gender: 'MALE', phone: '', address: '' });
      setSelectedId(res.data.id);
      setFeedback({
        tone: 'success',
        text: `Đã tạo hồ sơ bệnh nhân mới: ${res.data.fullName} (${res.data.patientCode}).`,
      });
      void queryClient.invalidateQueries({ queryKey: ['reception', 'patients'] });
    },
    onError: (err) => {
      if (err instanceof ApiError) {
        setCreateError(err.message);
      } else {
        setCreateError('Không thể tạo hồ sơ bệnh nhân. Vui lòng thử lại.');
      }
    },
  });

  const updatePatientMutation = useMutation({
    mutationFn: () =>
      patientsApi.updatePatient(selectedId!, {
        phone: editPhone.trim() || undefined,
        address: editAddress.trim() || undefined,
      }),
    onSuccess: () => {
      setFeedback({ tone: 'success', text: 'Đã cập nhật thông tin hồ sơ bệnh nhân.' });
      void queryClient.invalidateQueries({ queryKey: ['reception', 'patients'] });
      void queryClient.invalidateQueries({ queryKey: ['reception', 'patient-detail', selectedId] });
    },
  });

  const addContactMutation = useMutation({
    mutationFn: () =>
      patientsApi.createContact(selectedId!, {
        type: 'PHONE',
        value: newContactValue.trim(),
        label: 'Liên hệ bổ sung',
      }),
    onSuccess: () => {
      setNewContactValue('');
      void queryClient.invalidateQueries({ queryKey: ['reception', 'patient-contacts', selectedId] });
    },
  });

  const addAddressMutation = useMutation({
    mutationFn: () =>
      patientsApi.createAddress(selectedId!, {
        line1: newAddressLine.trim(),
        city: 'Đà Nẵng',
      }),
    onSuccess: () => {
      setNewAddressLine('');
      void queryClient.invalidateQueries({ queryKey: ['reception', 'patient-addresses', selectedId] });
    },
  });

  const addEmergencyMutation = useMutation({
    mutationFn: () =>
      patientsApi.createEmergencyContact(selectedId!, {
        fullName: newEmergencyName.trim(),
        relationship: 'Người thân',
        phone: newEmergencyPhone.trim(),
      }),
    onSuccess: () => {
      setNewEmergencyName('');
      setNewEmergencyPhone('');
      void queryClient.invalidateQueries({ queryKey: ['reception', 'patient-emergency', selectedId] });
    },
  });

  const handleCreateSubmit = (e: FormEvent) => {
    e.preventDefault();
    setCreateError(null);
    if (!createForm.fullName.trim() || !createForm.dateOfBirth.trim() || !createForm.phone.trim()) {
      setCreateError('Vui lòng nhập đầy đủ họ tên, ngày sinh và số điện thoại.');
      return;
    }
    createMutation.mutate(createForm);
  };

  const navItems = user ? getNavItemsForRole(user, location.pathname) : [];

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  const topbarRight = (
    <div className="patient-header-actions">
      <RealtimeConnectionBadge status={realtimeStatus} lastSyncAt={lastSyncAt} />
      <Button variant="outline" size="sm" onClick={() => void handleLogout()}>
        Đăng xuất
      </Button>
    </div>
  );

  const canCheckin = Boolean(selectedPatient && verifyIdentity && verifyDuplicate);

  return (
    <StaffShell
      roleLabel="Quầy tiếp đón"
      contextLabel="Cơ sở: Đà Nẵng"
      navItems={navItems}
      topbarRight={topbarRight}
    >
      <PageHeader
        title="Tra cứu và tạo hồ sơ bệnh nhân"
        subtitle="Tìm bệnh nhân trong phạm vi cơ sở được phân công (Chi nhánh Đà Nẵng)"
        breadcrumbs={[
          { label: 'Tiếp nhận', href: '/reception/queue' },
          { label: 'Tra cứu bệnh nhân' },
        ]}
      />

      {feedback && (
        <div className="auth-card__alert">
          <Alert tone={feedback.tone}>{feedback.text}</Alert>
        </div>
      )}

      <section className="patient-panel reception-search-card" aria-label="Tìm kiếm bệnh nhân">
        <h2 className="patient-panel__title">Tìm kiếm bệnh nhân</h2>
        <div className="reception-search-bar">
          <div className="reception-search-bar__input">
            <Input
              aria-label="Tìm kiếm bệnh nhân"
              placeholder="Nhập mã bệnh nhân, họ tên, số điện thoại..."
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
            />
          </div>
          <div className="reception-search-bar__actions">
            <Button type="button" onClick={() => setDebouncedQuery(searchInput.trim())}>
              Tìm kiếm
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setCreateError(null);
                setCreateKey(generateUuid());
                setCreateOpen(true);
              }}
            >
              + Tạo hồ sơ
            </Button>
          </div>
        </div>
      </section>

      {patientsQuery.isError && (
        <ErrorState
          title="Không thể tải danh sách bệnh nhân"
          description={patientsQuery.error instanceof Error ? patientsQuery.error.message : undefined}
          onRetry={() => void patientsQuery.refetch()}
        />
      )}

      <div className="appointments-split">
        <section className="patient-panel" aria-label="Danh sách kết quả bệnh nhân">
          {patientsQuery.isLoading && <Skeleton height="220px" />}

          {patientsQuery.isSuccess && patients.length === 0 && (
            <EmptyState
              title="Không tìm thấy bệnh nhân phù hợp"
              description="Thử tìm theo mã bệnh nhân, họ tên hoặc số điện thoại khác, hoặc nhấn Tạo hồ sơ cho bệnh nhân walk-in."
            />
          )}

          {patients.length > 0 && (
            <>
              <div className="history-table-wrap">
                <table className="history-table">
                  <thead>
                    <tr>
                      <th>Bệnh nhân</th>
                      <th>Mã bệnh nhân</th>
                      <th>Ngày sinh</th>
                      <th>Số điện thoại</th>
                      <th>Thao tác</th>
                    </tr>
                  </thead>
                  <tbody>
                    {patients.map((patient) => {
                      const isSelected = patient.id === selectedId;
                      return (
                        <tr
                          key={patient.id}
                          className={isSelected ? 'reception-row--selected' : undefined}
                        >
                          <td>
                            <div className="reception-patient-cell">
                              <span className="reception-avatar">{getInitials(patient.fullName)}</span>
                              <strong>{highlightMatch(patient.fullName, debouncedQuery)}</strong>
                            </div>
                          </td>
                          <td>{highlightMatch(patient.patientCode, debouncedQuery)}</td>
                          <td>{formatDateVi(patient.dateOfBirth)}</td>
                          <td>{highlightMatch(patient.phone ?? '—', debouncedQuery)}</td>
                          <td>
                            {isSelected ? (
                              <StatusBadge label="Đã chọn" tone="info" />
                            ) : (
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                onClick={() => {
                                  setSelectedId(patient.id);
                                  setVerifyIdentity(false);
                                  setVerifyDuplicate(false);
                                }}
                              >
                                Chọn
                              </Button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <p className="reception-table-footer">
                Hiển thị <strong>{patients.length}</strong> kết quả phù hợp trong phạm vi chi nhánh
              </p>
            </>
          )}
        </section>

        <aside className="patient-panel" aria-label="Xác minh hồ sơ">
          <h2 className="patient-panel__title">Xác minh hồ sơ</h2>

          {!selectedPatient ? (
            <EmptyState
              title="Chưa chọn bệnh nhân"
              description="Chọn một bệnh nhân từ danh sách bên trái để đối chiếu thông tin."
            />
          ) : (
            <div className="reception-verify-body">
              <div className="reception-verify-header">
                <span className="reception-avatar reception-avatar--lg">
                  {getInitials(selectedPatient.fullName)}
                </span>
                <div>
                  <div className="reception-verify-header__name">{selectedPatient.fullName}</div>
                  <StatusBadge label="Đã chọn" tone="success" />
                </div>
              </div>

              <div className="appointments-detail-meta">
                <div className="reception-kv">
                  <span>Mã bệnh nhân</span>
                  <strong>{selectedPatient.patientCode}</strong>
                </div>
                <div className="reception-kv">
                  <span>Ngày sinh</span>
                  <strong>{formatDateVi(selectedPatient.dateOfBirth)}</strong>
                </div>
                <div className="reception-kv">
                  <span>Số điện thoại</span>
                  <strong>{selectedPatient.phone ?? '—'}</strong>
                </div>
                <div className="reception-kv">
                  <span>Cơ sở xử lý</span>
                  <strong>Đà Nẵng</strong>
                </div>
              </div>

              <div className="reception-checklist">
                <div className="notifications-pref-heading">Checklist xác minh</div>
                <label className="reception-check-item">
                  <input
                    type="checkbox"
                    checked={verifyIdentity}
                    onChange={(e) => setVerifyIdentity(e.target.checked)}
                  />
                  <span>Đối chiếu thông tin (Họ tên, ngày sinh, CCCD)</span>
                </label>
                <label className="reception-check-item">
                  <input
                    type="checkbox"
                    checked={verifyDuplicate}
                    onChange={(e) => setVerifyDuplicate(e.target.checked)}
                  />
                  <span>Kiểm tra trùng lặp hồ sơ chi nhánh</span>
                </label>
              </div>

              <div className="reception-verify-actions">
                <Button type="button" onClick={() => setDetailOpen(true)}>
                  Mở hồ sơ
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={!canCheckin}
                  onClick={() =>
                    navigate('/reception/book', { state: { patient: selectedPatient } })
                  }
                >
                  Đặt lịch tại quầy
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={!canCheckin}
                  onClick={() => navigate(`/reception/queue?patientId=${selectedPatient.id}`)}
                >
                  Tiếp nhận vào hàng đợi khám
                </Button>
              </div>
            </div>
          )}
        </aside>
      </div>

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Tạo hồ sơ bệnh nhân walk-in"
      >
        <form onSubmit={handleCreateSubmit} className="reception-modal-form">
          {createError && <Alert tone="danger">{createError}</Alert>}

          {duplicateMatches.length > 0 && (
            <Alert tone="warning">
              Cảnh báo trùng hồ sơ: Phát hiện hồ sơ tương đồng ({duplicateMatches[0]!.fullName} —{' '}
              {duplicateMatches[0]!.patientCode}, SĐT {duplicateMatches[0]!.phone ?? '—'}). Vui lòng kiểm tra trước khi tạo mới.
            </Alert>
          )}

          <FormField label="Họ và tên" id="walkin-fullname" required>
            <Input
              id="walkin-fullname"
              value={createForm.fullName}
              onChange={(e) => setCreateForm((prev) => ({ ...prev, fullName: e.target.value }))}
              placeholder="Ví dụ: Phạm Minh Tuấn"
            />
          </FormField>

          <FormField label="Ngày sinh" id="walkin-dob" required>
            <Input
              id="walkin-dob"
              type="date"
              value={createForm.dateOfBirth}
              onChange={(e) => setCreateForm((prev) => ({ ...prev, dateOfBirth: e.target.value }))}
            />
          </FormField>

          <FormField label="Giới tính" id="walkin-gender">
            <Select
              id="walkin-gender"
              value={createForm.gender ?? 'MALE'}
              onChange={(e) =>
                setCreateForm((prev) => ({
                  ...prev,
                  gender: e.target.value as CreatePatientRequest['gender'],
                }))
              }
              options={[
                { value: 'MALE', label: 'Nam' },
                { value: 'FEMALE', label: 'Nữ' },
                { value: 'OTHER', label: 'Khác' },
              ]}
            />
          </FormField>

          <FormField label="Số điện thoại" id="walkin-phone" required>
            <Input
              id="walkin-phone"
              value={createForm.phone}
              onChange={(e) => setCreateForm((prev) => ({ ...prev, phone: e.target.value }))}
              placeholder="090xxxxxxx"
            />
          </FormField>

          <FormField label="Địa chỉ" id="walkin-address">
            <Input
              id="walkin-address"
              value={createForm.address ?? ''}
              onChange={(e) => setCreateForm((prev) => ({ ...prev, address: e.target.value }))}
              placeholder="Số nhà, đường, quận/huyện"
            />
          </FormField>

          <div className="reception-modal-actions">
            <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
              Hủy
            </Button>
            <Button type="submit" disabled={createMutation.isPending}>
              {createMutation.isPending ? 'Đang tạo...' : 'Xác nhận tạo hồ sơ'}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={detailOpen}
        onClose={() => setDetailOpen(false)}
        title={`Hồ sơ bệnh nhân ${selectedPatient?.patientCode ?? ''}`}
      >
        <div className="reception-modal-form">
          <FormField label="Số điện thoại" id="edit-patient-phone">
            <Input
              id="edit-patient-phone"
              value={editPhone}
              onChange={(e) => setEditPhone(e.target.value)}
            />
          </FormField>
          <FormField label="Địa chỉ" id="edit-patient-address">
            <Input
              id="edit-patient-address"
              value={editAddress}
              onChange={(e) => setEditAddress(e.target.value)}
            />
          </FormField>
          <Button
            type="button"
            size="sm"
            disabled={updatePatientMutation.isPending}
            onClick={() => updatePatientMutation.mutate()}
          >
            Lưu thông tin cơ bản
          </Button>

          <hr className="notifications-pref-divider" />

          <div>
            <h4 className="history-subcard__title">
              Liên hệ ({contactsQuery.data?.items.length ?? 0})
            </h4>
            <div className="reception-inline-add">
              <Input
                placeholder="Thêm số điện thoại liên hệ..."
                value={newContactValue}
                onChange={(e) => setNewContactValue(e.target.value)}
              />
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!newContactValue.trim() || addContactMutation.isPending}
                onClick={() => addContactMutation.mutate()}
              >
                Thêm
              </Button>
            </div>
          </div>

          <div>
            <h4 className="history-subcard__title">
              Địa chỉ ({addressesQuery.data?.items.length ?? 0})
            </h4>
            <div className="reception-inline-add">
              <Input
                placeholder="Thêm địa chỉ..."
                value={newAddressLine}
                onChange={(e) => setNewAddressLine(e.target.value)}
              />
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!newAddressLine.trim() || addAddressMutation.isPending}
                onClick={() => addAddressMutation.mutate()}
              >
                Thêm
              </Button>
            </div>
          </div>

          <div>
            <h4 className="history-subcard__title">
              Liên hệ khẩn cấp ({emergencyQuery.data?.items.length ?? 0})
            </h4>
            <div className="reception-inline-add">
              <Input
                placeholder="Họ tên người thân"
                value={newEmergencyName}
                onChange={(e) => setNewEmergencyName(e.target.value)}
              />
              <Input
                placeholder="SĐT người thân"
                value={newEmergencyPhone}
                onChange={(e) => setNewEmergencyPhone(e.target.value)}
              />
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={
                  !newEmergencyName.trim() ||
                  !newEmergencyPhone.trim() ||
                  addEmergencyMutation.isPending
                }
                onClick={() => addEmergencyMutation.mutate()}
              >
                Thêm
              </Button>
            </div>
          </div>
        </div>
      </Modal>
    </StaffShell>
  );
}
