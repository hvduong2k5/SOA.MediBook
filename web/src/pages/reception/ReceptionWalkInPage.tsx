import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError } from '@/api/errors';
import { appointmentsApi } from '@/api/endpoints/appointments';
import { catalogApi } from '@/api/endpoints/catalog';
import { patientsApi } from '@/api/endpoints/patients';
import { queueApi } from '@/api/endpoints/queue';
import type {
  CreatePatientRequest,
  CreateWalkInRequest,
  PatientProfile,
  QueueTicket,
  WalkInTicket,
} from '@/api/types';
import {
  Alert,
  Button,
  ConfirmModal,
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
  StatCard,
  StatusBadge,
} from '@/components';
import { useAuth } from '@/features/auth/AuthContext';
import { getNavItemsForRole, getStaffRoleLabel } from '@/features/auth/roles';
import { useRealtime } from '@/features/realtime/RealtimeContext';
import { generateUuid } from '@/lib/correlation';
import { usePageMeta } from '@/lib/seo';
import '../patient/PatientPages.css';
import './ReceptionWalkInPage.css';

function todayLocalIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate(),
  ).padStart(2, '0')}`;
}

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

export function ReceptionWalkInPage() {
  usePageMeta(
    'Tiếp nhận walk-in',
    'Tiếp nhận bệnh nhân không có lịch hẹn, tạo ticket WALK_IN ưu tiên 100 và theo dõi năng lực bác sĩ.',
  );

  const { user, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const { status: realtimeStatus, lastSyncAt } = useRealtime();

  const branchId = user?.branchId ?? '';
  const today = todayLocalIso();
  const initialPatientId = searchParams.get('patientId');

  // Patient search & selection
  const [searchInput, setSearchInput] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [selectedPatientId, setSelectedPatientId] = useState<string | null>(initialPatientId);

  // Create walk-in patient modal state
  const [createOpen, setCreateOpen] = useState(false);
  const [createPatientKey, setCreatePatientKey] = useState(() => generateUuid());
  const [createForm, setCreateForm] = useState<CreatePatientRequest>({
    fullName: '',
    dateOfBirth: '',
    gender: 'MALE',
    phone: '',
    address: '',
  });
  const [createError, setCreateError] = useState<string | null>(null);

  // Walk-in intake form state
  const [specialtyId, setSpecialtyId] = useState('');
  const [requestedDoctorId, setRequestedDoctorId] = useState('');
  const [reason, setReason] = useState('');
  const [walkInIdempKey, setWalkInIdempKey] = useState(() => generateUuid());
  const [walkInError, setWalkInError] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [createdWalkIn, setCreatedWalkIn] = useState<WalkInTicket | null>(null);
  const [refreshedTicket, setRefreshedTicket] = useState<QueueTicket | null>(null);
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'danger'; text: string } | null>(
    null,
  );
  const inFlightRef = useRef(false);
  // Explicit choices (row "Chọn" or a just-created profile) must survive list refetches.
  const pinnedPatientIdRef = useRef<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchInput.trim());
    }, 200);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  // 1. List patients (BRANCH scope)
  const patientsQuery = useQuery({
    queryKey: ['reception', 'walkin', 'patients', debouncedQuery, branchId],
    queryFn: () =>
      patientsApi.listPatients({
        q: debouncedQuery || undefined,
        branchId: branchId || undefined,
        page: 1,
        pageSize: 20,
      }),
  });

  const patients = useMemo(() => patientsQuery.data?.items ?? [], [patientsQuery.data?.items]);

  useEffect(() => {
    if (patients.length === 0) return;
    // Never replace an explicit selection with patients[0]: the created/selected
    // patient may not be in the current search result page yet.
    if (selectedPatientId && selectedPatientId === pinnedPatientIdRef.current) return;
    if (!selectedPatientId || !patients.some((p) => p.id === selectedPatientId)) {
      setSelectedPatientId(patients[0]!.id);
    }
  }, [patients, selectedPatientId]);

  // 2. Get selected patient detail
  const patientDetailQuery = useQuery({
    queryKey: ['reception', 'walkin', 'patient-detail', selectedPatientId],
    queryFn: () => patientsApi.getPatient(selectedPatientId!),
    enabled: Boolean(selectedPatientId),
  });

  const selectedPatient: PatientProfile | null = useMemo(
    () =>
      patientDetailQuery.data?.data ??
      patients.find((p) => p.id === selectedPatientId) ??
      null,
    [patientDetailQuery.data?.data, patients, selectedPatientId],
  );

  // Catalog: branches, specialties, doctors
  const branchesQuery = useQuery({
    queryKey: ['catalog', 'branches'],
    queryFn: () => catalogApi.listBranches({ page: 1, pageSize: 20 }),
  });

  const specialtiesQuery = useQuery({
    queryKey: ['catalog', 'specialties'],
    queryFn: () => catalogApi.listSpecialties({ page: 1, pageSize: 50 }),
  });

  const doctorsQuery = useQuery({
    queryKey: ['catalog', 'doctors', branchId, specialtyId],
    queryFn: () =>
      catalogApi.listDoctors({
        branchId: branchId || undefined,
        specialtyId: specialtyId || undefined,
        page: 1,
        pageSize: 50,
      }),
  });

  // 4. Public slot availability (Scheduling) for capacity warning.
  const availabilityQuery = useQuery({
    queryKey: ['reception', 'walkin', 'availability', branchId, today],
    queryFn: () =>
      appointmentsApi.getSlotAvailability({
        branchId: branchId || undefined,
        fromDate: today,
        toDate: today,
      }),
    enabled: Boolean(branchId),
  });

  const roomsQuery = useQuery({
    queryKey: ['catalog', 'rooms', branchId],
    queryFn: () => catalogApi.listRooms({ branchId: branchId || undefined }),
    enabled: Boolean(branchId),
  });

  // 6. List queue tickets today at branch
  const queueTicketsQuery = useQuery({
    queryKey: ['reception', 'walkin', 'queue-tickets', branchId, today],
    queryFn: () =>
      queueApi.listQueueTickets({
        branchId: branchId || undefined,
        date: today,
        page: 1,
        pageSize: 50,
      }),
    enabled: Boolean(branchId),
  });

  const activeBranchName = useMemo(() => {
    const branch = (branchesQuery.data?.items ?? []).find((b) => b.id === branchId);
    return branch?.name ?? 'Cơ sở đang phân công';
  }, [branchesQuery.data?.items, branchId]);

  const specialties = useMemo(
    () => (specialtiesQuery.data?.items ?? []).filter((s) => s.status === 'ACTIVE'),
    [specialtiesQuery.data?.items],
  );

  const doctors = useMemo(
    () => (doctorsQuery.data?.items ?? []).filter((d) => d.status === 'ACTIVE'),
    [doctorsQuery.data?.items],
  );

  const roomNameById = useMemo(
    () => new Map((roomsQuery.data?.items ?? []).map((room) => [room.roomId, room.roomName])),
    [roomsQuery.data?.items],
  );

  // Contract trả slot lẻ; gộp theo bác sĩ để hiển thị năng lực tiếp nhận.
  const availabilityByDoctor = useMemo(() => {
    const map = new Map<
      string,
      { doctorId: string; roomId?: string | null; startTime: string; endTime: string; remaining: number }
    >();
    for (const slot of availabilityQuery.data?.items ?? []) {
      const current = map.get(slot.doctorId);
      if (!current) {
        map.set(slot.doctorId, {
          doctorId: slot.doctorId,
          roomId: slot.roomId,
          startTime: slot.startTime,
          endTime: slot.endTime,
          remaining: slot.remaining,
        });
      } else {
        current.remaining += slot.remaining;
        if (slot.startTime < current.startTime) current.startTime = slot.startTime;
        if (slot.endTime > current.endTime) current.endTime = slot.endTime;
        if (!current.roomId && slot.roomId) current.roomId = slot.roomId;
      }
    }
    return [...map.values()].sort((a, b) => a.startTime.localeCompare(b.startTime));
  }, [availabilityQuery.data?.items]);

  const queueTickets = useMemo(
    () => queueTicketsQuery.data?.items ?? [],
    [queueTicketsQuery.data?.items],
  );

  const walkInTicketsToday = useMemo(
    () => queueTickets.filter((t) => t.source === 'WALK_IN'),
    [queueTickets],
  );

  const doctorWaitingCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const ticket of queueTickets) {
      if (ticket.doctorId && (ticket.status === 'WAITING' || ticket.status === 'LATE')) {
        counts.set(ticket.doctorId, (counts.get(ticket.doctorId) ?? 0) + 1);
      }
    }
    return counts;
  }, [queueTickets]);

  const capacityWarning = useMemo(() => {
    if (availabilityQuery.isLoading || availabilityByDoctor.length === 0) {
      if (availabilityQuery.isSuccess && availabilityByDoctor.length === 0) {
        return 'Chưa ghi nhận ca mở đặt trước hôm nay tại cơ sở; vẫn có thể tạo phiếu WALK_IN theo chính sách tiếp đón.';
      }
      return null;
    }

    if (requestedDoctorId) {
      const docSlots = availabilityByDoctor.filter((s) => s.doctorId === requestedDoctorId);
      const doc = doctors.find((d) => d.id === requestedDoctorId);
      const waiting = doctorWaitingCounts.get(requestedDoctorId) ?? 0;
      const totalAvail = docSlots.reduce((sum, s) => sum + s.remaining, 0);
      if (docSlots.length === 0 || totalAvail === 0) {
        return `Bác sĩ ${doc?.fullName ?? ''} đã hết slot đặt trước (${waiting} lượt đang chờ). Chính sách cho phép tiếp tục tạo phiếu WALK_IN ưu tiên 100.`;
      }
      if (waiting >= 3) {
        return `Bác sĩ ${doc?.fullName ?? ''} đang có ${waiting} lượt chờ. Vẫn có thể tiếp nhận walk-in nếu cần.`;
      }
      return null;
    }

    const totalAvail = availabilityByDoctor.reduce((sum, s) => sum + s.remaining, 0);
    if (totalAvail <= 2) {
      return `Năng lực tiếp nhận cơ sở sắp đầy (còn ${totalAvail} slot trống). Chính sách cho phép tiếp nhận WALK_IN ưu tiên 100.`;
    }
    return null;
  }, [
    availabilityQuery.isLoading,
    availabilityQuery.isSuccess,
    availabilityByDoctor,
    doctorWaitingCounts,
    doctors,
    requestedDoctorId,
  ]);

  // 3. Create patient mutation
  const createPatientMutation = useMutation({
    mutationFn: (payload: CreatePatientRequest) =>
      patientsApi.createPatient(
        { ...payload, branchId: branchId || undefined },
        createPatientKey,
      ),
    onSuccess: (res) => {
      setCreateOpen(false);
      setCreateError(null);
      setCreatePatientKey(generateUuid());
      setCreateForm({ fullName: '', dateOfBirth: '', gender: 'MALE', phone: '', address: '' });
      pinnedPatientIdRef.current = res.data.id;
      setSelectedPatientId(res.data.id);
      // Seed the detail query so the new profile is selected immediately even
      // when it is not part of the current patient list page/search.
      queryClient.setQueryData(['reception', 'walkin', 'patient-detail', res.data.id], res);
      setFeedback({
        tone: 'success',
        text: `Đã tạo hồ sơ bệnh nhân walk-in: ${res.data.fullName} (${res.data.patientCode}).`,
      });
      void queryClient.invalidateQueries({ queryKey: ['reception', 'walkin', 'patients'] });
    },
    onError: (err) => {
      setCreateError(
        err instanceof ApiError
          ? err.message
          : 'Không thể tạo hồ sơ bệnh nhân. Vui lòng thử lại.',
      );
    },
  });

  // 5. Create walk-in ticket mutation (NO Appointment created)
  const createWalkInMutation = useMutation({
    mutationFn: (payload: CreateWalkInRequest) =>
      queueApi.createWalkInTicket(payload, walkInIdempKey),
    onSuccess: (res) => {
      inFlightRef.current = false;
      setWalkInError(null);
      setConfirmOpen(false);
      setCreatedWalkIn(res.data);
      setRefreshedTicket(res.data.queueTicket);
      setWalkInIdempKey(generateUuid());
      setFeedback({
        tone: 'success',
        text: `Đã phát hành phiếu WALK_IN ${res.data.queueTicket.ticketCode} (priority ${res.data.queueTicket.priorityScore ?? 100}) — không tạo lịch hẹn.`,
      });
      void queryClient.invalidateQueries({
        queryKey: ['reception', 'walkin', 'queue-tickets'],
      });
    },
    onError: (err) => {
      inFlightRef.current = false;
      setWalkInError(
        err instanceof ApiError
          ? err.message
          : 'Không thể tạo phiếu walk-in. Vui lòng thử lại.',
      );
    },
  });

  // 7. Refresh single queue ticket
  const refreshTicketMutation = useMutation({
    mutationFn: (ticketId: string) => queueApi.getQueueTicket(ticketId),
    onSuccess: (res) => {
      setRefreshedTicket(res.data);
    },
  });

  const handleCreatePatientSubmit = (e: FormEvent) => {
    e.preventDefault();
    setCreateError(null);
    if (!createForm.fullName.trim() || !createForm.dateOfBirth.trim() || !createForm.phone.trim()) {
      setCreateError('Vui lòng nhập đầy đủ họ tên, ngày sinh và số điện thoại.');
      return;
    }
    createPatientMutation.mutate(createForm);
  };

  const handleOpenConfirm = () => {
    if (inFlightRef.current || createWalkInMutation.isPending) return;
    if (!selectedPatient) {
      setWalkInError('Vui lòng chọn hoặc tạo hồ sơ bệnh nhân trước khi tiếp nhận walk-in.');
      return;
    }
    if (!branchId) {
      setWalkInError('Tài khoản lễ tân chưa được gán cơ sở làm việc.');
      return;
    }
    setWalkInError(null);
    setConfirmOpen(true);
  };

  const handleCloseConfirm = () => {
    if (createWalkInMutation.isPending) return;
    setConfirmOpen(false);
    setWalkInError(null);
  };

  const handleConfirmWalkIn = () => {
    if (inFlightRef.current || createWalkInMutation.isPending) return;
    if (!selectedPatient) {
      setWalkInError('Vui lòng chọn hoặc tạo hồ sơ bệnh nhân trước khi tiếp nhận walk-in.');
      return;
    }
    if (!branchId) {
      setWalkInError('Tài khoản lễ tân chưa được gán cơ sở làm việc.');
      return;
    }

    inFlightRef.current = true;
    setWalkInError(null);
    createWalkInMutation.mutate({
      patientId: selectedPatient.id,
      branchId,
      specialtyId: specialtyId || undefined,
      requestedDoctorId: requestedDoctorId || undefined,
      reason: reason.trim() || undefined,
    });
  };

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  const navItems = user ? getNavItemsForRole(user, location.pathname) : [];
  const activeTicket = refreshedTicket ?? createdWalkIn?.queueTicket ?? null;

  const selectedSpecialtyName =
    specialties.find((s) => s.id === specialtyId)?.name ?? 'Tất cả chuyên khoa';
  const requestedDoctor = doctors.find((d) => d.id === requestedDoctorId) ?? null;
  const requestedAvailability = requestedDoctorId
    ? (availabilityByDoctor.find((a) => a.doctorId === requestedDoctorId) ?? null)
    : null;
  const requestedRoomName = requestedAvailability?.roomId
    ? (roomNameById.get(requestedAvailability.roomId) ?? null)
    : null;
  const roomSummaryLabel = requestedDoctorId
    ? (requestedRoomName ?? 'Chưa xác định từ slot hôm nay')
    : 'Hệ thống phân bổ khi phát hành phiếu';

  const waitingAtBranchToday = queueTickets.filter(
    (t) => t.status === 'WAITING' || t.status === 'LATE',
  ).length;
  const readyRoomCount = new Set(
    availabilityByDoctor.map((a) => a.roomId).filter((id): id is string => Boolean(id)),
  ).size;
  const remainingSlotsToday = availabilityByDoctor.reduce((sum, a) => sum + a.remaining, 0);

  const summaryItems: Array<{ label: string; value: string }> = [
    {
      label: 'Bệnh nhân',
      value: selectedPatient
        ? `${selectedPatient.fullName} (${selectedPatient.patientCode})`
        : 'Chưa chọn bệnh nhân',
    },
    { label: 'Cơ sở', value: activeBranchName },
    { label: 'Chuyên khoa', value: selectedSpecialtyName },
    {
      label: 'Bác sĩ',
      value: requestedDoctor
        ? requestedDoctor.fullName
        : 'Tự động phân bổ bác sĩ ít lượt chờ nhất',
    },
    { label: 'Phòng khám', value: roomSummaryLabel },
    { label: 'Lý do tiếp nhận', value: reason.trim() || '—' },
  ];

  const summaryContent = (
    <dl className="walkin-summary">
      {summaryItems.map((item) => (
        <div key={item.label} className="walkin-summary__row">
          <dt>{item.label}</dt>
          <dd>{item.value}</dd>
        </div>
      ))}
    </dl>
  );

  return (
    <StaffShell
      roleLabel={user ? getStaffRoleLabel(user) : 'Quầy tiếp đón'}
      pageTitle="Tiếp nhận walk-in"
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
        title="Tiếp nhận bệnh nhân walk-in"
        subtitle="Phát hành phiếu hàng đợi WALK_IN (priority 100) trực tiếp tại quầy — không tạo Appointment giả"
        breadcrumbs={[
          { label: 'Tiếp nhận', href: '/reception/checkin' },
          { label: 'Tiếp nhận walk-in' },
        ]}
        actions={
          <Link to="/reception/checkin">
            <Button type="button" variant="outline" size="sm">
              Check-in có lịch hẹn
            </Button>
          </Link>
        }
      />

      {feedback && (
        <div className="auth-card__alert">
          <Alert tone={feedback.tone}>{feedback.text}</Alert>
        </div>
      )}

      <div className="appointments-split walkin-layout">
        {/* Cột trái: Tra cứu / chọn / tạo mới bệnh nhân */}
        <section className="patient-panel" aria-label="Chọn bệnh nhân walk-in">
          <div className="reception-section-head">
            <h2 className="patient-panel__title">1. Thông tin bệnh nhân</h2>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setCreateError(null);
                setCreatePatientKey(generateUuid());
                setCreateOpen(true);
              }}
            >
              + Tạo hồ sơ tối thiểu
            </Button>
          </div>

          <div className="reception-search-bar">
            <div className="reception-search-bar__input">
              <Input
                aria-label="Tìm kiếm bệnh nhân walk-in"
                placeholder="Nhập tên, SĐT hoặc mã PAT-xxxxx..."
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
              />
            </div>
            <Button type="button" onClick={() => setDebouncedQuery(searchInput.trim())}>
              Tìm kiếm
            </Button>
          </div>

          {patientsQuery.isLoading && <Skeleton height="180px" />}

          {patientsQuery.isError && (
            <ErrorState
              title="Không thể tải danh sách bệnh nhân"
              onRetry={() => void patientsQuery.refetch()}
            />
          )}

          {patientsQuery.isSuccess && patients.length === 0 && (
            <EmptyState
              title="Không tìm thấy bệnh nhân"
              description="Nhấn + Tạo hồ sơ tối thiểu để tiếp nhận bệnh nhân mới tại quầy."
            />
          )}

          {patients.length > 0 && (
            <div className="history-table-wrap">
              <table className="history-table">
                <thead>
                  <tr>
                    <th>Bệnh nhân</th>
                    <th>Mã</th>
                    <th>SĐT</th>
                    <th>Chọn</th>
                  </tr>
                </thead>
                <tbody>
                  {patients.map((patient) => {
                    const isSelected = patient.id === selectedPatientId;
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
                                pinnedPatientIdRef.current = patient.id;
                                setSelectedPatientId(patient.id);
                                setWalkInIdempKey(generateUuid());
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
          )}

          {selectedPatient && (
            <div className="appointments-detail-meta" aria-label="Bệnh nhân đang chọn">
              <div className="reception-kv">
                <span>Họ tên</span>
                <strong>{selectedPatient.fullName}</strong>
              </div>
              <div className="reception-kv">
                <span>Mã bệnh nhân</span>
                <strong>{selectedPatient.patientCode}</strong>
              </div>
              <div className="reception-kv">
                <span>Ngày sinh</span>
                <strong>{formatDateVi(selectedPatient.dateOfBirth)}</strong>
              </div>
              <div className="reception-kv">
                <span>Cơ sở tiếp nhận</span>
                <strong>{activeBranchName}</strong>
              </div>
            </div>
          )}

          <h3 className="patient-panel__title walkin-subheading">Thông tin tiếp nhận</h3>
          <div className="reception-walkin-form">
            <div className="walkin-form-grid">
              <FormField id="walkin-date" label="Ngày tiếp nhận">
                <Input id="walkin-date" readOnly value={formatDateVi(today)} />
              </FormField>
              <FormField id="walkin-branch" label="Cơ sở">
                <Input id="walkin-branch" readOnly value={activeBranchName} />
              </FormField>
            </div>

            <FormField id="walkin-specialty" label="Chuyên khoa">
              <Select
                id="walkin-specialty"
                value={specialtyId}
                onChange={(e) => {
                  setSpecialtyId(e.target.value);
                  setRequestedDoctorId('');
                  setWalkInIdempKey(generateUuid());
                }}
                options={[
                  { value: '', label: 'Tất cả chuyên khoa' },
                  ...specialties.map((s) => ({ value: s.id, label: s.name })),
                ]}
              />
            </FormField>

            <FormField
              id="walkin-doctor"
              label="Bác sĩ tiếp nhận (tùy chọn)"
              hint="Bỏ trống để hệ thống tự chọn bác sĩ đang làm việc có ít lượt chờ nhất."
            >
              <Select
                id="walkin-doctor"
                value={requestedDoctorId}
                onChange={(e) => {
                  setRequestedDoctorId(e.target.value);
                  setWalkInIdempKey(generateUuid());
                }}
                options={[
                  { value: '', label: 'Tự động phân bổ bác sĩ ít chờ nhất' },
                  ...doctors.map((d) => ({
                    value: d.id,
                    label: `${d.fullName} (${doctorWaitingCounts.get(d.id) ?? 0} chờ)`,
                  })),
                ]}
              />
            </FormField>

            <FormField
              id="walkin-room"
              label="Phòng khám"
              hint="Phòng được xác định từ slot hôm nay của bác sĩ đã chọn; API walk-in phân bổ phòng khi phát hành phiếu nếu chưa xác định."
            >
              <Input id="walkin-room" readOnly value={roomSummaryLabel} />
            </FormField>

            <FormField id="walkin-reason" label="Lý do tiếp nhận">
              <textarea
                id="walkin-reason"
                className="ui-input walkin-reason-input"
                rows={4}
                placeholder="Ví dụ: Sốt nhẹ, đau họng, khám tổng quát..."
                maxLength={500}
                value={reason}
                onChange={(e) => {
                  setReason(e.target.value);
                  setWalkInIdempKey(generateUuid());
                }}
              />
            </FormField>
          </div>
        </section>

        {/* Cột phải: Xác nhận và kết quả + Năng lực tiếp nhận + Phiếu WALK_IN */}
        <aside className="patient-panel walkin-confirm-panel" aria-label="Xác nhận và kết quả">
          <h2 className="patient-panel__title">Xác nhận và kết quả</h2>

          {summaryContent}

          {/* Năng lực tiếp nhận từ availability + hàng đợi hôm nay tại cơ sở */}
          <div data-testid="walkin-capacity">
            <div className="notifications-pref-heading">Năng lực tiếp nhận hôm nay</div>
            <div className="reception-availability-box" aria-label="Năng lực tiếp nhận">
              {availabilityQuery.isLoading || queueTicketsQuery.isLoading ? (
                <Skeleton height="96px" />
              ) : availabilityQuery.isError || queueTicketsQuery.isError ? (
                <ErrorState
                  title="Không thể tải năng lực tiếp nhận"
                  description="Không tải được số lượt đang chờ hoặc slot trống hôm nay. Vui lòng thử lại trước khi xác nhận."
                  onRetry={() => {
                    void availabilityQuery.refetch();
                    void queueTicketsQuery.refetch();
                  }}
                />
              ) : (
                <>
                  <div className="walkin-stats">
                    <StatCard
                      label="Đang chờ tại cơ sở"
                      value={waitingAtBranchToday}
                      detail={`Phiếu WALK_IN hôm nay: ${walkInTicketsToday.length}`}
                      testId="walkin-stat-waiting"
                    />
                    <StatCard
                      label="Bác sĩ/phòng sẵn sàng"
                      value={availabilityByDoctor.length}
                      detail={
                        readyRoomCount > 0
                          ? `${readyRoomCount} phòng · còn ${remainingSlotsToday} slot hôm nay`
                          : `Còn ${remainingSlotsToday} slot hôm nay`
                      }
                      testId="walkin-stat-ready"
                    />
                  </div>
                  {availabilityByDoctor.length === 0 && (
                    <p className="walkin-capacity-empty">
                      Chưa có bác sĩ/phòng sẵn sàng theo slot đặt trước hôm nay.
                    </p>
                  )}
                </>
              )}
              {capacityWarning && <Alert tone="warning">{capacityWarning}</Alert>}
              {availabilityByDoctor.length > 0 && (
                <div className="reception-availability-grid">
                  {availabilityByDoctor.map((entry) => {
                    const doc = doctors.find((d) => d.id === entry.doctorId);
                    const waiting = doctorWaitingCounts.get(entry.doctorId) ?? 0;
                    const roomName = entry.roomId ? roomNameById.get(entry.roomId) : undefined;
                    return (
                      <div key={entry.doctorId} className="reception-availability-card">
                        <div className="reception-availability-card__top">
                          <strong>{doc?.fullName ?? 'Bác sĩ trực'}</strong>
                          <StatusBadge label="Đang mở" tone="success" />
                        </div>
                        <div className="reception-availability-card__meta">
                          <span>{roomName ?? 'Phòng khám'}</span>
                          <span>
                            {entry.startTime}–{entry.endTime} · Còn {entry.remaining} slot ·{' '}
                            {waiting} đang chờ
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {!confirmOpen && walkInError && <Alert tone="danger">{walkInError}</Alert>}

          <div className="reception-verify-actions">
            <Button
              type="button"
              data-testid="walkin-confirm-open"
              disabled={!selectedPatient || createWalkInMutation.isPending}
              onClick={handleOpenConfirm}
            >
              Xác nhận thao tác
            </Button>
          </div>

          {activeTicket && (
            <div className="reception-slip-card printable-slip" aria-label="Phiếu số thứ tự walk-in">
              <div className="reception-slip-card__head">
                <div>
                  <span className="reception-slip-card__eyebrow">PHIẾU TIẾP NHẬN WALK_IN</span>
                  <div className="reception-slip-card__number">{activeTicket.ticketCode}</div>
                </div>
                <div className="reception-slip-card__badges">
                  <StatusBadge label="Nguồn: WALK_IN" tone="info" />
                  <StatusBadge
                    label={`Ưu tiên: ${activeTicket.priorityScore ?? 100}`}
                    tone="warning"
                  />
                </div>
              </div>

              <div className="appointments-detail-meta">
                <div className="reception-kv">
                  <span>Bác sĩ</span>
                  <strong>{activeTicket.doctorName ?? doctors.find((doctor) => doctor.id === activeTicket.doctorId)?.fullName ?? '—'}</strong>
                </div>
                <div className="reception-kv">
                  <span>Phòng khám</span>
                  <strong>{activeTicket.roomName ?? roomNameById.get(activeTicket.roomId ?? '') ?? '—'}</strong>
                </div>
                <div className="reception-kv">
                  <span>Vị trí hàng đợi</span>
                  <strong>{activeTicket.position ?? '—'}</strong>
                </div>
                <div className="reception-kv">
                  <span>Dự kiến chờ</span>
                  <strong>
                    {activeTicket.estimatedWaitMinutes != null
                      ? `${activeTicket.estimatedWaitMinutes} phút`
                      : '—'}
                  </strong>
                </div>
                <div className="reception-kv">
                  <span>Lịch hẹn (Appointment)</span>
                  <strong>Không tạo Appointment</strong>
                </div>
              </div>

              <div className="reception-verify-actions no-print">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={refreshTicketMutation.isPending}
                  onClick={() => refreshTicketMutation.mutate(activeTicket.queueTicketId)}
                >
                  Làm mới trạng thái
                </Button>
                <Button type="button" size="sm" onClick={() => window.print()}>
                  In phiếu walk-in
                </Button>
              </div>
            </div>
          )}
        </aside>
      </div>

      {/* Danh sách phiếu WALK_IN hôm nay */}
      <section className="patient-panel" aria-label="Danh sách phiếu walk-in hôm nay">
        <h2 className="patient-panel__title">Phiếu WALK_IN hôm nay ({walkInTicketsToday.length})</h2>
        {queueTicketsQuery.isLoading && <Skeleton height="100px" />}
        {queueTicketsQuery.isSuccess && walkInTicketsToday.length === 0 && (
          <EmptyState
            title="Chưa có phiếu walk-in nào hôm nay"
            description="Các phiếu tiếp nhận trực tiếp không có lịch hẹn sẽ hiển thị tại đây."
          />
        )}
        {walkInTicketsToday.length > 0 && (
          <div className="history-table-wrap">
            <table className="history-table">
              <thead>
                <tr>
                  <th>Số thứ tự</th>
                  <th>Nguồn</th>
                  <th>Ưu tiên</th>
                  <th>Bác sĩ / Phòng</th>
                  <th>Trạng thái</th>
                </tr>
              </thead>
              <tbody>
                {walkInTicketsToday.map((ticket) => (
                  <tr key={ticket.queueTicketId}>
                    <td>
                      <strong>{ticket.ticketCode}</strong>
                    </td>
                    <td>
                      <StatusBadge label={ticket.source ?? 'WALK_IN'} tone="info" />
                    </td>
                    <td>{ticket.priorityScore ?? 100}</td>
                    <td>
                      {ticket.doctorName ?? doctors.find((doctor) => doctor.id === ticket.doctorId)?.fullName ?? '—'} · {ticket.roomName ?? roomNameById.get(ticket.roomId ?? '') ?? '—'}
                    </td>
                    <td>
                      <StatusBadge label={ticket.status} tone="warning" />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Popup xác nhận phát hành phiếu WALK_IN: lỗi nằm trong popup, chỉ đóng khi thành công */}
      <ConfirmModal
        open={confirmOpen}
        onClose={handleCloseConfirm}
        title="Xác nhận tiếp nhận walk-in"
        confirmLabel="Xác nhận tạo phiếu"
        confirmLoading={createWalkInMutation.isPending}
        confirmDisabled={createWalkInMutation.isPending}
        error={walkInError}
        onConfirm={handleConfirmWalkIn}
      >
        {summaryContent}
        {capacityWarning && <Alert tone="warning">{capacityWarning}</Alert>}
        {!requestedDoctorId && (
          <Alert tone="info">
            Chưa chọn bác sĩ cụ thể: hệ thống sẽ tự phân bổ bác sĩ đang làm việc ít lượt chờ nhất
            và phòng tương ứng khi phát hành phiếu.
          </Alert>
        )}
        <Alert tone="info">
          Thao tác chỉ tạo phiếu hàng đợi WALK_IN (priority 100), không tạo lịch hẹn Appointment.
        </Alert>
      </ConfirmModal>

      {/* Modal tạo hồ sơ tối thiểu cho bệnh nhân walk-in mới */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Tạo hồ sơ tối thiểu"
      >
        <form className="reception-modal-form" onSubmit={handleCreatePatientSubmit}>
          {createError && <Alert tone="danger">{createError}</Alert>}
          <FormField id="walkin-new-name" label="Họ và tên" required>
            <Input
              id="walkin-new-name"
              value={createForm.fullName}
              onChange={(e) => setCreateForm((prev) => ({ ...prev, fullName: e.target.value }))}
              placeholder="Nguyễn Văn A"
            />
          </FormField>
          <FormField id="walkin-new-dob" label="Ngày sinh" required>
            <Input
              id="walkin-new-dob"
              type="date"
              value={createForm.dateOfBirth}
              onChange={(e) => setCreateForm((prev) => ({ ...prev, dateOfBirth: e.target.value }))}
            />
          </FormField>
          <FormField id="walkin-new-gender" label="Giới tính" required>
            <Select
              id="walkin-new-gender"
              value={createForm.gender}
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
          <FormField id="walkin-new-phone" label="Số điện thoại" required>
            <Input
              id="walkin-new-phone"
              value={createForm.phone}
              onChange={(e) => setCreateForm((prev) => ({ ...prev, phone: e.target.value }))}
              placeholder="0901234567"
            />
          </FormField>
          <FormField id="walkin-new-address" label="Địa chỉ">
            <Input
              id="walkin-new-address"
              value={createForm.address ?? ''}
              onChange={(e) => setCreateForm((prev) => ({ ...prev, address: e.target.value }))}
              placeholder="Số nhà, đường, quận/huyện..."
            />
          </FormField>
          <div className="reception-verify-actions">
            <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
              Hủy
            </Button>
            <Button type="submit" disabled={createPatientMutation.isPending}>
              {createPatientMutation.isPending ? 'Đang lưu...' : 'Tạo hồ sơ'}
            </Button>
          </div>
        </form>
      </Modal>
    </StaffShell>
  );
}
