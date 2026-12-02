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
import { getNavItemsForRole, getStaffRoleLabel } from '@/features/auth/roles';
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
  if (parts.length === 0) return 'NG';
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

export function ReceptionWalkInPage() {
  usePageMeta(
    'Tiếp nhận walk-in',
    'Tiếp nhận bệnh nhân trực tiếp không tạo Appointment giả',
  );

  const { user, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { status: realtimeStatus, lastSyncAt } = useRealtime();

  const [searchInput, setSearchInput] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [selectedPatient, setSelectedPatient] = useState<PatientProfile | null>(null);
  const [verifyIdentity, setVerifyIdentity] = useState(false);
  const [verifyDuplicate, setVerifyDuplicate] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);

  // Create walk-in modal state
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

  // Detail modal state
  const [editPhone, setEditPhone] = useState<string>('');
  const [editAddress, setEditAddress] = useState<string>('');
  const [newContactValue, setNewContactValue] = useState<string>('');
  const [newAddressLine, setNewAddressLine] = useState<string>('');
  const [newEmergencyName, setNewEmergencyName] = useState<string>('');
  const [newEmergencyPhone, setNewEmergencyPhone] = useState<string>('');
  const [detailOpen, setDetailOpen] = useState(false);

  // Search debounce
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
    if (patients.length > 0 && !patients.some((p) => p.id === selectedPatient?.id)) {
      setSelectedPatient(patients[0]!);
      setVerifyIdentity(false);
      setVerifyDuplicate(false);
    }
  }, [patients, selectedPatient]);

  const selectedPatient: PatientProfile | null = useMemo(
    () => patients.find((p) => p.id === selectedPatient?.id) ?? null,
    [patients, selectedPatient],
  );

  // Detail modal queries
  const patientDetailQuery = useQuery({
    queryKey: ['reception', 'patient-detail', selectedPatient?.id],
    queryFn: () => patientsApi.getPatient(selectedPatient!),
    enabled: Boolean(selectedPatient),
  });

  const contactsQuery = useQuery({
    queryKey: ['reception', 'patient-contacts', selectedPatient?.id],
    queryFn: () => patientsApi.listContacts(selectedPatient!),
    enabled: Boolean(selectedPatient && detailOpen && selectedPatient?.id),
  });

  const addressesQuery = useQuery({
    queryKey: ['reception', 'patient-addresses', selectedPatient?.id],
    queryFn: () => patientsApi.listAddresses(selectedPatient!),
    enabled: Boolean(selectedPatient && detailOpen && selectedPatient?.id),
  });

  const emergencyQuery = useQuery({
    queryKey: ['reception', 'patient-emergency', selectedPatient?.id],
    queryFn: () => patientsApi.listEmergencyContacts(selectedPatient!),
    enabled: Boolean(selectedPatient && detailOpen && selectedPatient?.id),
  });

  useEffect(() => {
    if (patientDetailQuery.data?.data) {
      setEditPhone(patientDetailQuery.data!.phone ?? '');
      setEditAddress(patientDetailQuery.data!.address ?? '');
    }
  }, [patientDetailQuery.data?.data]);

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
      patientsApi.updatePatient(selectedPatient!.id, {
        phone: editPhone.trim() || undefined,
        address: editAddress.trim() || undefined,
      }),
    onSuccess: () => {
      setFeedback({ tone: 'success', text: 'Đã cập nhật thông tin hồ sơ bệnh nhân.' });
      void queryClient.invalidateQueries({ queryKey: ['reception', 'patients'] });
      void queryClient.invalidateQueries({ queryKey: ['reception', 'patient-detail', selectedPatient?.id] });
    },
  });

  const addContactMutation = useMutation({
    mutationFn: () =>
      patientsApi.createContact(selectedPatient!.id!, {
        type: 'PHONE',
        value: newContactValue.trim(),
        label: 'Liên hệ bổ sung',
      }),
    onSuccess: () => {
      setNewContactValue '';
      void queryClient.invalidateQueries({ queryKey: ['reception', 'patient-contacts', selectedPatient?.id] });
    },
  });

  const addAddressMutation = useMutation({
    mutationFn: () =>
      patientsApi.createAddress(selectedPatient!.id!, {
        line1: newAddressLine.trim(),
        city: 'Đà Nẵng',
      }),
    onSuccess: () => {
      setNewAddressLine '';
      void queryClient.invalidateQueries({ queryKey: ['reception', 'patient-addresses', selectedPatient?.id] });
    },
  });

  const addEmergencyMutation = useMutation({
    mutationFn: () =>
      patientsApi.createEmergencyContact(selectedPatient!.id!, {
        fullName: newEmergencyName.trim(),
        relationship: 'Người thân',
        phone: newEmergencyPhone.trim(),
      }),
    onSuccess: () => {
      setNewEmergencyName '';
      setNewEmergencyPhone '';
      void queryClient.invalidateQueries({ queryKey: ['reception', 'patient-emergency', selectedPatient?.id] });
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

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  const topbarRight = (
    <div className="patient-header-actions">
      <RealtimeConnectionBadge status={realtimeStatus} lastSyncAt={lastSyncAt} />
    </div>
  );

  const navItems = user ? getNavItemsForRole(user, location.pathname) : [];

  // Tính canCheckin
  const canCheckin = Boolean(selectedPatient && verifyIdentity && verifyDuplicate);

  return (
    <StaffShell
      roleLabel={getStaffRoleLabel(user)}
      pageTitle="Tiếp nhận walk-in"
      navItems={navItems}
      user={user}
      onLogout={handleLogout}
      topbarRight={topbarRight}
    >
      <PageHeader
        title="Tiếp nhận walk-in"
        subtitle="Tiếp nhận bệnh nhân trực tiếp, không tạo Appointment giả"
        breadcrumbs={[
          { label: 'Tiếp nhận', href: '/reception/queue' },
          { label: 'Walk-in' },
        ]}
      />

      {feedback && (
        <div className="auth-card__alert">
          <Alert tone={feedback.tone}>{feedback.text}</Alert>
        </div>
      )}

      <section className="patient-panel reception-search-card" aria-label="Tìm kiếm bệnh nhân">
        <h2 className="patient-panel__title">Thông tin bệnh nhân</h2>

        <div className="reception-search-bar">
          <div className="reception-search-bar__input">
            <Input
              aria-label="Tìm kiếm bệnh nhân"
              placeholder="Nhập tên, số điện thoại hoặc mã bệnh nhân (PAT-xxxxx)..."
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
              description="Thử tìm theo mã bệnh nhân, họ tên hoặc số điện thoại khác, hoặc nhấn + Tạo hồ sơ cho bệnh nhân walk-in."
            />
          )}

          {patients.length > 0 && (
            <>
              <div className="history-table-wrap">
                <table className="history-table">
                  <thead>
                    <tr>
                      <th>Bệnh nhân</th>
                      <th>Mã</th>
                      <th>Liên hệ</th>
                      <th>Thao tác</th>
                    </tr>
                  </thead>
                  <tbody>
                    {patients.map((patient) => {
                      const isSelected = patient.id === selectedPatient?.id;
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
                                  setSelectedPatient(patient.id);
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
                Hiển thị <strong>{patients.length}</strong> kết quả phù hợp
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
                  {getInitials(selectedPatient!.fullName)}
                </span>
                <div>
                  <div className="reception-verify-header__name">{selectedPatient!.fullName}</div>
                  <StatusBadge label="Đã chọn" tone="success" />
                </div>
              </div>

              <div className="appointments-detail-meta">
                <div className="reception-kv">
                  <span>Mã bệnh nhân</span>
                  <strong>{selectedPatient!.patientCode}</strong>
                </div>
                <div className="reception-kv">
                  <span>Ngày sinh</span>
                  <strong>{formatDateVi(selectedPatient!.dateOfBirth)}</strong>
                </div>
                <div className="reception-kv">
                  <span>Số điện thoại</span>
                  <strong>{selectedPatient!.phone ?? '—'}</strong>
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
                    navigate('/reception/walk-in/create', {
                      state: { patient: selectedPatient },
                    })
                  }
                >
                  Tạo phiếu walk-in
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={!canCheckin}
                  onClick={() => navigate(`/reception/queue?patientId=${selectedPatient!.id}`)}
                >
                  Tiếp nhận vào hàng đợi khám
                </Button>
              </div>
            </div>
          )}
        </aside>
      </div>
    </StaffShell>
  );
}