import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError } from '@/api/errors';
import { patientsApi } from '@/api/endpoints/patients';
import type { CreatePatientRequest, PatientProfile } from '@/api/types';
import {
  Alert,
  AuditReasonField,
  Button,
  DetailInfoGrid,
  EmptyState,
  ErrorState,
  ForbiddenState,
  FormField,
  Input,
  Modal,
  PageHeader,
  RealtimeConnectionBadge,
  Select,
  Skeleton,
  StaffShell,
  StatusBadge,
  TabbedDetailModal,
  type BadgeTone,
} from '@/components';
import { useAuth } from '@/features/auth/AuthContext';
import { getNavItemsForRole, getStaffRoleLabel } from '@/features/auth/roles';
import { useRealtime } from '@/features/realtime/RealtimeContext';
import { generateUuid } from '@/lib/correlation';
import { usePageMeta } from '@/lib/seo';
import '../patient/PatientPages.css';
import './ReceptionPatientsPage.css';

type DetailTab = 'identity' | 'contact' | 'verify';
type StatusFilter = '' | 'ACTIVE' | 'INACTIVE';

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

/** Mask a phone/email for list display; full values stay in the detail popup. */
function maskContact(value?: string): string {
  const trimmed = value?.trim();
  if (!trimmed) return 'Chưa có SĐT';
  if (trimmed.includes('@')) {
    const [local, domain] = trimmed.split('@');
    return `${local?.[0] ?? ''}***@${domain ?? ''}`;
  }
  if (trimmed.length >= 7) {
    return `${trimmed.slice(0, 4)}***${trimmed.slice(-2)}`;
  }
  return '***';
}

function genderLabel(gender?: PatientProfile['gender']): string {
  if (gender === 'FEMALE') return 'Nữ';
  if (gender === 'OTHER') return 'Khác';
  if (gender === 'MALE') return 'Nam';
  return '—';
}

function patientTypeLabel(patient: PatientProfile): string {
  return patient.userId ? 'Có tài khoản' : 'Walk-in';
}

function patientStatusChip(patient: PatientProfile): { label: string; tone: BadgeTone } {
  if (patient.status === 'INACTIVE') return { label: 'Ngưng hoạt động', tone: 'neutral' };
  if (patient.status === 'ACTIVE') return { label: 'Đang hoạt động', tone: 'success' };
  return { label: 'Chưa cập nhật', tone: 'neutral' };
}

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof ApiError ? err.message : fallback;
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
  // Draft status filter (edited in the bar) vs applied filter (submitted by "Áp dụng").
  const [pendingStatusFilter, setPendingStatusFilter] = useState<StatusFilter>('');
  const [appliedStatusFilter, setAppliedStatusFilter] = useState<StatusFilter>('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [verifyIdentity, setVerifyIdentity] = useState(false);
  const [verifyInsurance, setVerifyInsurance] = useState(false);
  const [verifyDuplicate, setVerifyDuplicate] = useState(false);
  const [verifiedPatientId, setVerifiedPatientId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'danger'; text: string } | null>(
    null,
  );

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

  // Profile detail popup (TabbedDetailModal)
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailTab, setDetailTab] = useState<DetailTab>('identity');
  const [detailFeedback, setDetailFeedback] = useState<{
    tone: 'success' | 'danger' | 'warning';
    text: string;
  } | null>(null);
  const [contactReason, setContactReason] = useState('');
  const [contactReasonError, setContactReasonError] = useState<string | undefined>(undefined);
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

  const rawPatients = useMemo(() => patientsQuery.data?.items ?? [], [patientsQuery.data?.items]);

  // Status has no list API parameter; filter the fetched (branch-scoped) page client-side.
  const patients = useMemo(
    () =>
      appliedStatusFilter
        ? rawPatients.filter((p) => p.status === appliedStatusFilter)
        : rawPatients,
    [rawPatients, appliedStatusFilter],
  );

  useEffect(() => {
    if (patients.length > 0 && !patients.some((p) => p.id === selectedId)) {
      setSelectedId(patients[0]!.id);
      setVerifyIdentity(false);
      setVerifyInsurance(false);
      setVerifyDuplicate(false);
      setVerifiedPatientId(null);
    }
  }, [patients, selectedId]);

  const selectedPatient: PatientProfile | null = useMemo(
    () => rawPatients.find((p) => p.id === selectedId) ?? null,
    [rawPatients, selectedId],
  );

  // Detail popup queries (only when detailOpen & selectedPatient)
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

  const detailPatient: PatientProfile | null = patientDetailQuery.data?.data ?? selectedPatient;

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
      setContactReason('');
      setContactReasonError(undefined);
      setDetailFeedback({ tone: 'success', text: 'Đã cập nhật thông tin liên hệ bệnh nhân.' });
      void queryClient.invalidateQueries({ queryKey: ['reception', 'patients'] });
      void queryClient.invalidateQueries({ queryKey: ['reception', 'patient-detail', selectedId] });
    },
    onError: (err) => {
      setDetailFeedback({
        tone: 'danger',
        text: errorMessage(err, 'Không thể cập nhật liên hệ. Vui lòng thử lại.'),
      });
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
      setDetailFeedback({ tone: 'success', text: 'Đã thêm liên hệ bổ sung.' });
      void queryClient.invalidateQueries({
        queryKey: ['reception', 'patient-contacts', selectedId],
      });
    },
    onError: (err) => {
      setDetailFeedback({
        tone: 'danger',
        text: errorMessage(err, 'Không thể thêm liên hệ. Vui lòng thử lại.'),
      });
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
      setDetailFeedback({ tone: 'success', text: 'Đã thêm địa chỉ.' });
      void queryClient.invalidateQueries({
        queryKey: ['reception', 'patient-addresses', selectedId],
      });
    },
    onError: (err) => {
      setDetailFeedback({
        tone: 'danger',
        text: errorMessage(err, 'Không thể thêm địa chỉ. Vui lòng thử lại.'),
      });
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
      setDetailFeedback({ tone: 'success', text: 'Đã thêm liên hệ khẩn cấp.' });
      void queryClient.invalidateQueries({
        queryKey: ['reception', 'patient-emergency', selectedId],
      });
    },
    onError: (err) => {
      setDetailFeedback({
        tone: 'danger',
        text: errorMessage(err, 'Không thể thêm liên hệ khẩn cấp. Vui lòng thử lại.'),
      });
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

  const handleApplyFilters = (e: FormEvent) => {
    e.preventDefault();
    setDebouncedQuery(searchInput.trim());
    setAppliedStatusFilter(pendingStatusFilter);
  };

  const openCreate = () => {
    setCreateError(null);
    setCreateKey(generateUuid());
    setCreateOpen(true);
  };

  const openDetail = (patient: PatientProfile) => {
    setSelectedId(patient.id);
    setVerifyIdentity(false);
    setVerifyInsurance(false);
    setVerifyDuplicate(false);
    setVerifiedPatientId(null);
    setDetailFeedback(null);
    setContactReason('');
    setContactReasonError(undefined);
    setDetailTab('identity');
    setDetailOpen(true);
  };

  const handleUpdateContact = () => {
    if (!contactReason.trim()) {
      setContactReasonError('Vui lòng nhập lý do cập nhật liên hệ để ghi audit.');
      return;
    }
    setContactReasonError(undefined);
    updatePatientMutation.mutate();
  };

  const canVerify = verifyIdentity && verifyInsurance && verifyDuplicate;
  const isVerified = Boolean(selectedId && verifiedPatientId === selectedId && detailPatient);

  const handleVerify = () => {
    if (!canVerify || !selectedId) return;
    setVerifiedPatientId(selectedId);
    setDetailFeedback({
      tone: 'success',
      text: detailPatient
        ? `Đã xác minh hồ sơ bệnh nhân ${detailPatient.patientCode}.`
        : 'Đã xác minh hồ sơ bệnh nhân.',
    });
  };

  const navItems = user ? getNavItemsForRole(user, location.pathname) : [];

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  const topbarRight = (
    <div className="patient-header-actions">
      <RealtimeConnectionBadge status={realtimeStatus} lastSyncAt={lastSyncAt} />
    </div>
  );

  const isForbidden = patientsQuery.error instanceof ApiError && patientsQuery.error.status === 403;

  const detailTitle = detailPatient
    ? `Chi tiết hồ sơ bệnh nhân · ${detailPatient.patientCode}`
    : 'Chi tiết hồ sơ bệnh nhân';

  return (
    <StaffShell
      roleLabel={user ? getStaffRoleLabel(user) : 'Quầy tiếp đón'}
      pageTitle="Tra cứu bệnh nhân"
      navItems={navItems}
      user={user}
      onLogout={handleLogout}
      topbarRight={topbarRight}
    >
      <PageHeader
        title="Tra cứu và tạo hồ sơ bệnh nhân"
        subtitle="Tìm bệnh nhân trong phạm vi cơ sở được phân công (BRANCH)"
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
        <form
          data-testid="reception-patients-filter-bar"
          className="reception-patients-filter"
          onSubmit={handleApplyFilters}
        >
          <FormField label="Tìm theo tên, SĐT hoặc email" id="reception-patients-search">
            <Input
              id="reception-patients-search"
              aria-label="Tìm kiếm bệnh nhân"
              placeholder="Tìm theo tên, SĐT, email hoặc mã bệnh nhân..."
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
            />
          </FormField>
          <FormField label="Trạng thái / phạm vi" id="reception-patients-status-filter">
            <Select
              id="reception-patients-status-filter"
              value={pendingStatusFilter}
              onChange={(e) => setPendingStatusFilter(e.target.value as StatusFilter)}
              options={[
                { value: '', label: 'Tất cả trạng thái · Chi nhánh được phân công' },
                { value: 'ACTIVE', label: 'Đang hoạt động · Chi nhánh được phân công' },
                { value: 'INACTIVE', label: 'Ngưng hoạt động · Chi nhánh được phân công' },
              ]}
            />
          </FormField>
          <div className="reception-patients-filter__actions">
            <Button type="submit">Áp dụng</Button>
            <Button type="button" variant="outline" onClick={openCreate}>
              Tạo mới
            </Button>
          </div>
        </form>
        <p className="patient-panel__meta">
          Kết quả giới hạn trong phạm vi chi nhánh được phân công.
        </p>
      </section>

      {isForbidden ? (
        <ForbiddenState
          title="Không có quyền tra cứu bệnh nhân"
          description="Tài khoản hiện tại không được phép tra cứu hồ sơ bệnh nhân trong phạm vi cơ sở này."
          action={
            <Button type="button" variant="outline" onClick={() => void patientsQuery.refetch()}>
              Thử lại
            </Button>
          }
        />
      ) : (
        patientsQuery.isError && (
          <ErrorState
            title="Không thể tải danh sách bệnh nhân"
            description={
              patientsQuery.error instanceof Error ? patientsQuery.error.message : undefined
            }
            onRetry={() => void patientsQuery.refetch()}
          />
        )
      )}

      <section
        className="patient-panel reception-patients-table-panel"
        aria-label="Danh sách bệnh nhân"
      >
        {patientsQuery.isLoading && <Skeleton height="220px" />}

        {patientsQuery.isSuccess && patients.length === 0 && (
          <EmptyState
            title="Không tìm thấy bệnh nhân phù hợp"
            description="Thử tìm theo tên, SĐT, email hoặc mã bệnh nhân khác, hoặc nhấn Tạo mới cho bệnh nhân walk-in."
          />
        )}

        {patients.length > 0 && (
          <>
            <div className="history-table-wrap">
              <table className="history-table" data-testid="reception-patients-table">
                <thead>
                  <tr>
                    <th>Tên / đối tượng</th>
                    <th>Loại</th>
                    <th>Thời gian</th>
                    <th>Trạng thái</th>
                    <th>Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {patients.map((patient) => {
                    const chip = patientStatusChip(patient);
                    return (
                      <tr key={patient.id}>
                        <td>
                          <div className="reception-patient-cell">
                            <span className="reception-avatar">
                              {getInitials(patient.fullName)}
                            </span>
                            <span>
                              <strong>{highlightMatch(patient.fullName, debouncedQuery)}</strong>
                              <span className="reception-patients-cell-sub">
                                {maskContact(patient.phone)} · {patient.patientCode}
                              </span>
                            </span>
                          </div>
                        </td>
                        <td>{patientTypeLabel(patient)}</td>
                        <td>{formatDateVi(patient.dateOfBirth)}</td>
                        <td>
                          <StatusBadge label={chip.label} tone={chip.tone} />
                        </td>
                        <td>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => openDetail(patient)}
                          >
                            Chi tiết
                          </Button>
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

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Tạo hồ sơ bệnh nhân walk-in"
      >
        <form
          onSubmit={handleCreateSubmit}
          className="reception-modal-form"
          data-testid="reception-create-patient-form"
        >
          {createError && <Alert tone="danger">{createError}</Alert>}

          {duplicateMatches.length > 0 && (
            <Alert tone="warning">
              Cảnh báo trùng hồ sơ: Phát hiện hồ sơ tương đồng ({duplicateMatches[0]!.fullName} —{' '}
              {duplicateMatches[0]!.patientCode}, SĐT {duplicateMatches[0]!.phone ?? '—'}). Vui lòng
              kiểm tra trước khi tạo mới.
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

      <TabbedDetailModal
        open={detailOpen}
        onClose={() => setDetailOpen(false)}
        title={detailTitle}
        tabs={[
          { id: 'identity', label: 'Danh tính & BHYT' },
          { id: 'contact', label: 'Liên hệ & địa chỉ' },
          { id: 'verify', label: 'Xác minh hồ sơ' },
        ]}
        activeTabId={detailTab}
        onTabChange={(id) => setDetailTab(id as DetailTab)}
        tabListLabel="Chi tiết hồ sơ bệnh nhân"
        feedback={detailFeedback}
      >
        <div data-testid="reception-patient-detail">
          {detailTab === 'identity' && (
            <>
              {patientDetailQuery.isLoading && !detailPatient ? (
                <Skeleton height="160px" />
              ) : !detailPatient ? (
                <EmptyState
                  title="Chưa chọn bệnh nhân"
                  description="Chọn Chi tiết ở một dòng trong bảng bệnh nhân để xem hồ sơ."
                />
              ) : (
                <div className="reception-patients-detail">
                  {patientDetailQuery.isError && (
                    <Alert tone="danger">
                      Không thể tải chi tiết mới nhất của bệnh nhân.{' '}
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => void patientDetailQuery.refetch()}
                      >
                        Thử lại
                      </Button>
                    </Alert>
                  )}
                  <section aria-label="Danh tính bệnh nhân">
                    <h3 className="reception-patients-section__title">Danh tính bệnh nhân</h3>
                    <DetailInfoGrid
                      ariaLabel="Danh tính bệnh nhân"
                      items={[
                        { key: 'code', label: 'Mã bệnh nhân', value: detailPatient.patientCode },
                        { key: 'name', label: 'Họ và tên', value: detailPatient.fullName },
                        {
                          key: 'dob',
                          label: 'Ngày sinh',
                          value: formatDateVi(detailPatient.dateOfBirth),
                        },
                        {
                          key: 'gender',
                          label: 'Giới tính',
                          value: genderLabel(detailPatient.gender),
                        },
                        {
                          key: 'type',
                          label: 'Loại hồ sơ',
                          value: patientTypeLabel(detailPatient),
                        },
                        {
                          key: 'status',
                          label: 'Trạng thái',
                          value: (
                            <StatusBadge
                              label={patientStatusChip(detailPatient).label}
                              tone={patientStatusChip(detailPatient).tone}
                            />
                          ),
                        },
                      ]}
                    />
                  </section>
                  <section aria-label="BHYT và giấy tờ danh tính">
                    <h3 className="reception-patients-section__title">BHYT / giấy tờ danh tính</h3>
                    <DetailInfoGrid
                      ariaLabel="BHYT và giấy tờ danh tính"
                      items={[
                        {
                          key: 'bhyt',
                          label: 'BHYT / danh tính',
                          value: 'Chưa ghi nhận số BHYT/CCCD trong hồ sơ',
                          hint: 'Đối chiếu trực tiếp CCCD và thẻ BHYT tại quầy khi xác minh — hồ sơ hiện tại không lưu số giấy tờ này.',
                        },
                        {
                          key: 'identity-check',
                          label: 'Đối chiếu danh tính',
                          value: verifyIdentity ? (
                            <StatusBadge label="Đã đối chiếu" tone="success" />
                          ) : (
                            <StatusBadge label="Chưa đối chiếu" tone="warning" />
                          ),
                        },
                        {
                          key: 'scope',
                          label: 'Phạm vi xử lý',
                          value: 'Chi nhánh được phân công',
                        },
                        {
                          key: 'verify-state',
                          label: 'Trạng thái xác minh',
                          value: isVerified ? (
                            <StatusBadge label="Đã xác minh" tone="success" />
                          ) : (
                            <StatusBadge label="Chưa xác minh" tone="warning" />
                          ),
                        },
                      ]}
                    />
                  </section>
                </div>
              )}
            </>
          )}

          {detailTab === 'contact' && (
            <div className="reception-patients-detail">
              <section aria-label="Cập nhật liên hệ">
                <h3 className="reception-patients-section__title">Cập nhật liên hệ</h3>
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
                <AuditReasonField
                  id="patient-contact-update-reason"
                  label="Lý do cập nhật liên hệ"
                  value={contactReason}
                  onChange={(value) => {
                    setContactReason(value);
                    setContactReasonError(undefined);
                  }}
                  error={contactReasonError}
                  placeholder="Ví dụ: bệnh nhân xác nhận số điện thoại mới tại quầy"
                />
                <div className="reception-patients-popup-actions reception-patients-popup-actions--start">
                  <Button
                    type="button"
                    loading={updatePatientMutation.isPending}
                    onClick={handleUpdateContact}
                  >
                    Cập nhật liên hệ
                  </Button>
                </div>
              </section>

              <hr className="notifications-pref-divider" />

              <section aria-label="Liên hệ bổ sung">
                <h3 className="reception-patients-section__title">
                  Liên hệ ({contactsQuery.data?.items.length ?? 0})
                </h3>
                {contactsQuery.isLoading ? (
                  <Skeleton height="64px" />
                ) : contactsQuery.isError ? (
                  <Alert tone="danger">
                    Không thể tải danh sách liên hệ.{' '}
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => void contactsQuery.refetch()}
                    >
                      Thử lại
                    </Button>
                  </Alert>
                ) : contactsQuery.data && contactsQuery.data.items.length > 0 ? (
                  <ul className="reception-patients-contact-list">
                    {contactsQuery.data.items.map((contact) => (
                      <li key={contact.id}>
                        {contact.value}
                        {contact.label ? ` (${contact.label})` : ''}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="reception-patients-section__empty">Chưa có liên hệ bổ sung.</p>
                )}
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
              </section>

              <section aria-label="Địa chỉ">
                <h3 className="reception-patients-section__title">
                  Địa chỉ ({addressesQuery.data?.items.length ?? 0})
                </h3>
                {addressesQuery.isLoading ? (
                  <Skeleton height="64px" />
                ) : addressesQuery.isError ? (
                  <Alert tone="danger">
                    Không thể tải danh sách địa chỉ.{' '}
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => void addressesQuery.refetch()}
                    >
                      Thử lại
                    </Button>
                  </Alert>
                ) : addressesQuery.data && addressesQuery.data.items.length > 0 ? (
                  <ul className="reception-patients-contact-list">
                    {addressesQuery.data.items.map((address) => (
                      <li key={address.id}>
                        {[address.line1, address.ward, address.district, address.city]
                          .filter(Boolean)
                          .join(', ')}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="reception-patients-section__empty">Chưa có địa chỉ bổ sung.</p>
                )}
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
              </section>

              <section aria-label="Liên hệ khẩn cấp">
                <h3 className="reception-patients-section__title">
                  Liên hệ khẩn cấp ({emergencyQuery.data?.items.length ?? 0})
                </h3>
                {emergencyQuery.isLoading ? (
                  <Skeleton height="64px" />
                ) : emergencyQuery.isError ? (
                  <Alert tone="danger">
                    Không thể tải danh sách liên hệ khẩn cấp.{' '}
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => void emergencyQuery.refetch()}
                    >
                      Thử lại
                    </Button>
                  </Alert>
                ) : emergencyQuery.data && emergencyQuery.data.items.length > 0 ? (
                  <ul className="reception-patients-contact-list">
                    {emergencyQuery.data.items.map((contact) => (
                      <li key={contact.id}>
                        {contact.fullName} — {contact.relationship}: {contact.phone}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="reception-patients-section__empty">
                    Chưa có liên hệ khẩn cấp trong hồ sơ.
                  </p>
                )}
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
              </section>
            </div>
          )}

          {detailTab === 'verify' && (
            <div className="reception-patients-detail">
              <section aria-label="Checklist đối chiếu danh tính">
                <h3 className="reception-patients-section__title">Checklist đối chiếu danh tính</h3>
                <div className="reception-checklist reception-patients-checklist">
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
                      checked={verifyInsurance}
                      onChange={(e) => setVerifyInsurance(e.target.checked)}
                    />
                    <span>Đã kiểm tra thẻ BHYT tại quầy (nếu bệnh nhân có BHYT)</span>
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
                <p className="patient-panel__meta">
                  {isVerified
                    ? 'Hồ sơ đã được xác minh cho bệnh nhân này.'
                    : 'Đánh dấu đủ checklist rồi bấm Xác minh hồ sơ để mở đặt lịch và tiếp nhận vào hàng đợi khám.'}
                </p>
                <div className="reception-patients-popup-actions">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={!isVerified}
                    onClick={() =>
                      detailPatient &&
                      navigate('/reception/book', { state: { patient: detailPatient } })
                    }
                  >
                    Đặt lịch tại quầy
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={!isVerified}
                    onClick={() =>
                      detailPatient && navigate(`/reception/queue?patientId=${detailPatient.id}`)
                    }
                  >
                    Tiếp nhận vào hàng đợi khám
                  </Button>
                  <Button type="button" disabled={!canVerify || isVerified} onClick={handleVerify}>
                    Xác minh hồ sơ
                  </Button>
                </div>
              </section>
            </div>
          )}
        </div>
      </TabbedDetailModal>
    </StaffShell>
  );
}
