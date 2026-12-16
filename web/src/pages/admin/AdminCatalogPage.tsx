import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { adminCatalogApi } from '@/api/endpoints/adminCatalog';
import { adminIamApi } from '@/api/endpoints/adminIam';
import { ApiError } from '@/api/errors';
import {
  Alert,
  Button,
  EmptyState,
  ErrorState,
  Modal,
  PageHeader,
  RealtimeConnectionBadge,
  Skeleton,
  StaffShell,
  StatusBadge,
  TabbedDetailModal,
} from '@/components';
import { useAuth } from '@/features/auth/AuthContext';
import { getNavItemsForRole, getStaffRoleLabel } from '@/features/auth/roles';
import { useRealtime } from '@/features/realtime/RealtimeContext';
import { usePageMeta } from '@/lib/seo';
import '../patient/PatientPages.css';

type CatalogTab = 'hospitals' | 'branches' | 'specialties' | 'rooms' | 'doctors' | 'services';
type StatusChange = { tab: CatalogTab; id: string; nextStatus: 'ACTIVE' | 'INACTIVE'; updatedAt?: string; reason?: string };

const TABS: Array<{ key: CatalogTab; label: string; addLabel: string }> = [
  { key: 'hospitals', label: 'Bệnh viện', addLabel: '+ Thêm bệnh viện' },
  { key: 'branches', label: 'Cơ sở', addLabel: '+ Thêm cơ sở' },
  { key: 'specialties', label: 'Chuyên khoa', addLabel: '+ Thêm chuyên khoa' },
  { key: 'rooms', label: 'Phòng', addLabel: '+ Thêm phòng' },
  { key: 'doctors', label: 'Bác sĩ', addLabel: '+ Thêm bác sĩ' },
  { key: 'services', label: 'Dịch vụ', addLabel: '+ Thêm dịch vụ' },
];

function formatVnd(amount?: number): string {
  if (amount === undefined) return '—';
  return `${amount.toLocaleString('vi-VN')} đ`;
}

function statusLabel(status?: string): string {
  if (status === 'ACTIVE') return 'Hoạt động';
  if (status === 'INACTIVE') return 'Tạm ngừng';
  return status ?? '—';
}

export function AdminCatalogPage() {
  usePageMeta(
    'Quản lý cơ sở & danh mục',
    'Quản lý bệnh viện, cơ sở, chuyên khoa, phòng khám, bác sĩ, phân công và bảng giá dịch vụ.',
  );

  const { user, logout } = useAuth();
  const location = useLocation();
  const queryClient = useQueryClient();
  const { status: realtimeStatus, lastSyncAt } = useRealtime();

  const [activeTab, setActiveTab] = useState<CatalogTab>('doctors');
  const [keyword, setKeyword] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ACTIVE' | 'INACTIVE'>('ALL');
  const matchesStatus = (status?: string) => statusFilter === 'ALL' || status === statusFilter;
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailTab, setDetailTab] = useState<'info' | 'assignments' | 'prices'>('info');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'danger'; text: string } | null>(
    null,
  );

  // Create modal fields
  const [createCode, setCreateCode] = useState('');
  const [createName, setCreateName] = useState('');
  const [createExtra, setCreateExtra] = useState('');
  const [createHospitalId, setCreateHospitalId] = useState('');
  const [createBranchId, setCreateBranchId] = useState('');
  const [createSpecialtyId, setCreateSpecialtyId] = useState('');
  const [createDuration, setCreateDuration] = useState('20');
  const [createPrice, setCreatePrice] = useState('250000');
  const [createDoctorUserId, setCreateDoctorUserId] = useState('');
  const [createError, setCreateError] = useState<string | null>(null);

  // Detail edit fields
  const [editName, setEditName] = useState('');
  const [editCode, setEditCode] = useState('');
  const [editExtra, setEditExtra] = useState('');
  const [editSpecialtyId, setEditSpecialtyId] = useState('');
  const [editBranchId, setEditBranchId] = useState('');
  const [editDoctorUserId, setEditDoctorUserId] = useState('');
  const [editSnapshot, setEditSnapshot] = useState<{ tab: CatalogTab; id: string; updatedAt?: string } | null>(null);
  const [statusTarget, setStatusTarget] = useState<StatusChange | null>(null);
  const [statusReason, setStatusReason] = useState('');

  // Assignment form (Doctors tab)
  const [assignBranchId, setAssignBranchId] = useState('');
  const [assignRoomId, setAssignRoomId] = useState('');
  const [assignSpecialtyId, setAssignSpecialtyId] = useState('');
  const [assignShiftLabel, setAssignShiftLabel] = useState('Ca sáng (08:00 - 12:00)');

  // New price version form (Services tab)
  const [newPriceVnd, setNewPriceVnd] = useState('');
  const [newEffectiveFrom, setNewEffectiveFrom] = useState('2026-12-05');

  const hospitalsQuery = useQuery({
    queryKey: ['admin', 'catalog', 'hospitals', keyword],
    queryFn: () => adminCatalogApi.listHospitals({ keyword: keyword || undefined }),
    enabled: Boolean(user),
  });

  const branchesQuery = useQuery({
    queryKey: ['admin', 'catalog', 'branches', keyword],
    queryFn: () => adminCatalogApi.listBranches({ keyword: keyword || undefined }),
    enabled: Boolean(user),
  });

  const specialtiesQuery = useQuery({
    queryKey: ['admin', 'catalog', 'specialties', keyword],
    queryFn: () => adminCatalogApi.listSpecialties({ keyword: keyword || undefined }),
    enabled: Boolean(user),
  });

  const roomsQuery = useQuery({
    queryKey: ['admin', 'catalog', 'rooms', keyword],
    queryFn: () => adminCatalogApi.listRooms({ keyword: keyword || undefined }),
    enabled: Boolean(user),
  });

  const doctorsQuery = useQuery({
    queryKey: ['admin', 'catalog', 'doctors', keyword],
    queryFn: () => adminCatalogApi.listDoctors({ keyword: keyword || undefined }),
    enabled: Boolean(user),
  });

  // Identity accounts for doctor-account linkage (Doctors.userId).
  const iamUsersQuery = useQuery({
    queryKey: ['admin', 'catalog', 'doctor-accounts'],
    queryFn: async () => (await adminIamApi.listUsers({ status: 'ACTIVE', page: 0, size: 100 })).data.items,
    enabled: Boolean(user) && activeTab === 'doctors',
  });
  const iamUserById = useMemo(
    () => new Map((iamUsersQuery.data ?? []).map((u) => [u.userId, u])),
    [iamUsersQuery.data],
  );

  const servicesQuery = useQuery({
    queryKey: ['admin', 'catalog', 'services', keyword],
    queryFn: () => adminCatalogApi.listMedicalServices({ keyword: keyword || undefined }),
    enabled: Boolean(user),
  });

  const hospitals = useMemo(() => hospitalsQuery.data?.items ?? [], [hospitalsQuery.data?.items]);
  const branches = useMemo(() => branchesQuery.data?.items ?? [], [branchesQuery.data?.items]);
  const specialties = useMemo(
    () => specialtiesQuery.data?.items ?? [],
    [specialtiesQuery.data?.items],
  );
  const rooms = useMemo(() => roomsQuery.data?.items ?? [], [roomsQuery.data?.items]);
  const doctors = useMemo(() => doctorsQuery.data?.items ?? [], [doctorsQuery.data?.items]);

  // Một tài khoản Identity chỉ liên kết được với một hồ sơ bác sĩ (Provider ràng buộc userId unique).
  const doctorProfileOwnerByUserId = useMemo(
    () =>
      new Map(
        doctors
          .filter((d) => d.userId)
          .map((d) => [d.userId as string, d.id]),
      ),
    [doctors],
  );
  const doctorAccountOptions = (currentDoctorId?: string) =>
    (iamUsersQuery.data ?? []).filter((u) => {
      const owner = doctorProfileOwnerByUserId.get(u.userId);
      return !owner || owner === currentDoctorId;
    });
  const doctorAccountLabel = (u: { username: string; email: string; roles: string[] }) =>
    `${u.username} · ${u.email} (${u.roles.join(', ') || 'chưa có role'})`;
  const createDoctorAccount = createDoctorUserId
    ? iamUserById.get(createDoctorUserId)
    : undefined;
  const editDoctorAccount = editDoctorUserId ? iamUserById.get(editDoctorUserId) : undefined;

  // Doctors DTO carries no linkage arrays (see catalogMappers.toDoctor); resolve
  // specialties/branches per doctor for the linked-info column.
  const doctorSpecialtiesQueries = useQueries({
    queries: doctors.map((d) => ({
      queryKey: ['admin', 'catalog', 'doctor-specialties', d.id],
      queryFn: () => adminCatalogApi.listDoctorSpecialties(d.id),
      enabled: activeTab === 'doctors',
    })),
  });
  const doctorAssignmentsQueries = useQueries({
    queries: doctors.map((d) => ({
      queryKey: ['admin', 'catalog', 'doctor-assignments-all', d.id],
      queryFn: () => adminCatalogApi.listDoctorAssignments({ doctorId: d.id }),
      enabled: activeTab === 'doctors',
    })),
  });
  const specialtyIdsByDoctor = new Map(
    doctorSpecialtiesQueries.map((q, i) => [
      doctors[i]?.id,
      (q.data?.items ?? []).map((s) => s.specialtyId),
    ]),
  );
  const branchIdsByDoctor = new Map(
    doctorAssignmentsQueries.map((q, i) => [
      doctors[i]?.id,
      [...new Set((q.data?.items ?? []).map((a) => a.branchId))],
    ]),
  );
  const services = useMemo(() => servicesQuery.data?.items ?? [], [servicesQuery.data?.items]);

  const branchMap = useMemo(() => new Map(branches.map((b) => [b.id, b])), [branches]);
  const specialtyMap = useMemo(() => new Map(specialties.map((s) => [s.id, s])), [specialties]);
  const roomMap = useMemo(() => new Map(rooms.map((r) => [r.roomId, r])), [rooms]);

  const activeItemsIds = useMemo(() => {
    switch (activeTab) {
      case 'hospitals':
        return hospitals.filter((h) => matchesStatus(h.status)).map((h) => h.id);
      case 'branches':
        return branches.filter((b) => matchesStatus(b.status)).map((b) => b.id);
      case 'specialties':
        return specialties.filter((s) => matchesStatus(s.status)).map((s) => s.id);
      case 'rooms':
        return rooms.filter((r) => matchesStatus(r.status)).map((r) => r.roomId);
      case 'doctors':
        return doctors.filter((d) => matchesStatus(d.status)).map((d) => d.id);
      case 'services':
        return services.filter((s) => matchesStatus(s.status)).map((s) => s.id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, hospitals, branches, specialties, rooms, doctors, services, statusFilter]);

  const effectiveSelectedId = useMemo(() => {
    if (selectedId && activeItemsIds.includes(selectedId)) return selectedId;
    return activeItemsIds[0] ?? null;
  }, [selectedId, activeItemsIds]);

  const selectedHospital = hospitals.find((h) => h.id === effectiveSelectedId) ?? null;
  const selectedBranch = branches.find((b) => b.id === effectiveSelectedId) ?? null;
  const selectedSpecialty = specialties.find((s) => s.id === effectiveSelectedId) ?? null;
  const selectedRoom = rooms.find((r) => r.roomId === effectiveSelectedId) ?? null;
  const selectedDoctor = doctors.find((d) => d.id === effectiveSelectedId) ?? null;
  const selectedService = services.find((s) => s.id === effectiveSelectedId) ?? null;
  const selectedCode =
    selectedHospital?.code ??
    selectedBranch?.code ??
    selectedSpecialty?.code ??
    selectedRoom?.roomCode ??
    selectedDoctor?.fullName ??
    selectedService?.code ??
    null;

  const assignmentsQuery = useQuery({
    queryKey: ['admin', 'catalog', 'assignments', selectedDoctor?.id],
    queryFn: () => adminCatalogApi.listDoctorAssignments({ doctorId: selectedDoctor!.id }),
    enabled: activeTab === 'doctors' && Boolean(selectedDoctor),
  });

  const servicePricesQuery = useQuery({
    queryKey: ['admin', 'catalog', 'prices', selectedService?.id],
    queryFn: () => adminCatalogApi.listServicePrices({ medicalServiceId: selectedService!.id }),
    enabled: activeTab === 'services' && Boolean(selectedService),
  });

  const invalidateCatalog = async () => {
    await queryClient.invalidateQueries({ queryKey: ['admin', 'catalog'] });
  };

  const selectItem = useCallback((tab: CatalogTab, id: string) => {
    setSelectedId(id);
    const versioned = tab === 'hospitals' ? hospitals.find((x) => x.id === id)
      : tab === 'branches' ? branches.find((x) => x.id === id)
      : tab === 'specialties' ? specialties.find((x) => x.id === id)
      : tab === 'rooms' ? rooms.find((x) => x.roomId === id) : undefined;
    setEditSnapshot({ tab, id, updatedAt: versioned?.updatedAt });
    if (tab === 'hospitals') {
      const h = hospitals.find((x) => x.id === id);
      if (h) {
        setEditCode(h.code);
        setEditName(h.name);
      }
    } else if (tab === 'branches') {
      const b = branches.find((x) => x.id === id);
      if (b) {
        setEditCode(b.code);
        setEditName(b.name);
        setEditExtra(b.addressLine ?? '');
      }
    } else if (tab === 'specialties') {
      const s = specialties.find((x) => x.id === id);
      if (s) {
        setEditCode(s.code);
        setEditName(s.name);
        setEditExtra(s.description ?? '');
      }
    } else if (tab === 'rooms') {
      const r = rooms.find((x) => x.roomId === id);
      if (r) {
        setEditCode(r.roomCode);
        setEditName(r.roomName);
        setEditBranchId(r.branchId);
      }
    } else if (tab === 'doctors') {
      const d = doctors.find((x) => x.id === id);
      if (d) {
        setEditName(d.fullName);
        setEditExtra(d.title ?? '');
        setEditSpecialtyId(d.specialtyIds[0] ?? '');
        setEditBranchId(d.branchIds[0] ?? '');
        setEditDoctorUserId(d.userId ?? '');
      }
    } else if (tab === 'services') {
      const sv = services.find((x) => x.id === id);
      if (sv) {
        setEditCode(sv.code);
        setEditName(sv.name);
        setEditSpecialtyId(sv.specialtyId);
        setEditExtra(String(sv.durationMinutes));
      }
    }
  }, [hospitals, branches, specialties, rooms, doctors, services]);

  const openDetail = useCallback((tab: CatalogTab, id: string) => {
    selectItem(tab, id);
    setDetailTab('info');
    setDetailOpen(true);
  }, [selectItem]);

  useEffect(() => {
    if (effectiveSelectedId && (editSnapshot?.tab !== activeTab || editSnapshot.id !== effectiveSelectedId)) {
      selectItem(activeTab, effectiveSelectedId);
    }
  }, [activeTab, effectiveSelectedId, editSnapshot, selectItem]);

  const requestStatusChange = (vars: StatusChange) => {
    const row = vars.tab === 'hospitals' ? hospitals.find((x) => x.id === vars.id)
      : vars.tab === 'branches' ? branches.find((x) => x.id === vars.id)
      : vars.tab === 'specialties' ? specialties.find((x) => x.id === vars.id)
      : vars.tab === 'rooms' ? rooms.find((x) => x.roomId === vars.id) : undefined;
    if (row) {
      setStatusReason('');
      setStatusTarget({ ...vars, updatedAt: row.updatedAt });
    } else toggleStatusMutation.mutate(vars);
  };

  const mutationError = (err: unknown, fallback: string) => err instanceof ApiError &&
    (err.code === 'STALE_RESOURCE_VERSION' || err.code === 'RESOURCE_VERSION_REQUIRED')
    ? 'Bản ghi đã thay đổi hoặc thiếu phiên bản. Tải lại bản ghi rồi kiểm tra thay đổi trước khi lưu.'
    : err instanceof Error ? err.message : fallback;

  const toggleStatusMutation = useMutation({
    mutationFn: async (vars: StatusChange) => {
      switch (vars.tab) {
        case 'hospitals':
          return adminCatalogApi.updateHospital(vars.id, { status: vars.nextStatus, reason: vars.reason }, vars.updatedAt);
        case 'branches':
          return adminCatalogApi.updateBranch(vars.id, { status: vars.nextStatus, reason: vars.reason }, vars.updatedAt);
        case 'specialties':
          return adminCatalogApi.updateSpecialty(vars.id, { status: vars.nextStatus, reason: vars.reason }, vars.updatedAt);
        case 'rooms':
          return adminCatalogApi.updateRoom(vars.id, { status: vars.nextStatus, reason: vars.reason }, vars.updatedAt);
        case 'doctors':
          return adminCatalogApi.updateDoctor(vars.id, { status: vars.nextStatus });
        case 'services':
          return adminCatalogApi.updateMedicalService(vars.id, { status: vars.nextStatus });
      }
    },
    onSuccess: async () => {
      setStatusTarget(null);
      setFeedback({ tone: 'success', text: 'Đã cập nhật trạng thái nguồn lực.' });
      await invalidateCatalog();
    },
    onError: (err) => {
      setFeedback({
        tone: 'danger',
        text: mutationError(err, 'Không thể cập nhật trạng thái.'),
      });
    },
  });

  const saveEditMutation = useMutation({
    mutationFn: async () => {
      if (!effectiveSelectedId) throw new Error('Chưa chọn bản ghi.');
      if (activeTab === 'hospitals' && selectedHospital) {
        const name = editName.trim();
        if (!name) throw new Error('Tên bệnh viện không được để trống.');
        return adminCatalogApi.updateHospital(selectedHospital.id, {
          code: editCode.trim(),
          name,
        }, editSnapshot?.updatedAt);
      }
      if (activeTab === 'branches' && selectedBranch) {
        const name = editName.trim();
        if (!name) throw new Error('Tên cơ sở không được để trống.');
        return adminCatalogApi.updateBranch(selectedBranch.id, {
          code: editCode.trim(),
          name,
          address: editExtra.trim(),
        }, editSnapshot?.updatedAt);
      }
      if (activeTab === 'specialties' && selectedSpecialty) {
        const name = editName.trim();
        if (!name) throw new Error('Tên chuyên khoa không được để trống.');
        return adminCatalogApi.updateSpecialty(selectedSpecialty.id, {
          code: editCode.trim(),
          name,
          description: editExtra,
        }, editSnapshot?.updatedAt);
      }
      if (activeTab === 'rooms' && selectedRoom) {
        const roomName = editName.trim();
        if (!roomName) throw new Error('Tên phòng không được để trống.');
        return adminCatalogApi.updateRoom(selectedRoom.roomId, {
          roomCode: editCode.trim(),
          roomName,
          branchId: editBranchId || selectedRoom.branchId,
        }, editSnapshot?.updatedAt);
      }
      if (activeTab === 'doctors' && selectedDoctor) {
        const fullName = (editName || selectedDoctor.fullName).trim();
        if (!fullName) throw new Error('Họ tên bác sĩ không được để trống.');
        // DoctorsDTO (list) carries no specialtyIds (always []); the doctor's real
        // specialties come from listDoctorSpecialties (specialtyIdsByDoctor map).
        // Falling back to selectedDoctor.specialtyIds sent [] and Provider rejected
        // the replace with "/specialtyIds must NOT have fewer than 1 items" — after
        // updateDoctor had already applied, leaving a half-saved record.
        const currentSpecIds =
          specialtyIdsByDoctor.get(selectedDoctor.id) ?? selectedDoctor.specialtyIds;
        const nextSpecIds = editSpecialtyId ? [editSpecialtyId] : currentSpecIds.filter(Boolean);
        if (nextSpecIds.length === 0) {
          throw new Error('Bác sĩ chưa có chuyên khoa. Hãy chọn Chuyên khoa chính trước khi lưu.');
        }
        const nextBranchIds = editBranchId
          ? [editBranchId]
          : (branchIdsByDoctor.get(selectedDoctor.id) ?? selectedDoctor.branchIds);
        const updated = await adminCatalogApi.updateDoctor(selectedDoctor.id, {
          ...(editDoctorUserId ? { userId: editDoctorUserId } : {}),
          fullName,
          title: editExtra || selectedDoctor.title,
          specialtyIds: nextSpecIds,
          branchIds: nextBranchIds,
        });
        await adminCatalogApi.replaceDoctorSpecialties(selectedDoctor.id, nextSpecIds);
        return updated;
      }
      if (activeTab === 'services' && selectedService) {
        const name = (editName || selectedService.name).trim();
        if (!name) throw new Error('Tên dịch vụ không được để trống.');
        return adminCatalogApi.updateMedicalService(selectedService.id, {
          code: (editCode || selectedService.code).trim(),
          name,
          specialtyId: editSpecialtyId || selectedService.specialtyId,
          durationMinutes: Number(editExtra) || selectedService.durationMinutes,
        });
      }
      return null;
    },
    onSuccess: async (res) => {
      const updated = res?.data;
      if (updated && 'updatedAt' in updated) {
        const updatedId = 'id' in updated ? updated.id : updated.roomId;
        setEditSnapshot((snapshot) => snapshot?.id === updatedId
          ? { ...snapshot, updatedAt: updated.updatedAt } : snapshot);
      }
      setFeedback({ tone: 'success', text: 'Đã lưu thay đổi nguồn lực.' });
      setDetailOpen(false);
      await invalidateCatalog();
    },
    onError: (err) => {
      setFeedback({
        tone: 'danger',
        text: mutationError(err, 'Không thể lưu thay đổi.'),
      });
    },
  });

  const createMutation = useMutation({
    mutationFn: async () => {
      const name = createName.trim();
      const code = createCode.trim();
      if (!name) throw new Error('Vui lòng nhập tên bắt buộc.');

      switch (activeTab) {
        case 'hospitals': {
          if (!code) throw new Error('Vui lòng nhập mã bệnh viện.');
          return adminCatalogApi.createHospital({ code, name });
        }
        case 'branches': {
          const hospitalId = createHospitalId || hospitals[0]?.id;
          if (!code || !hospitalId || !createExtra.trim()) {
            throw new Error('Vui lòng nhập mã, bệnh viện và địa chỉ cơ sở.');
          }
          return adminCatalogApi.createBranch({
            hospitalId,
            code,
            name,
            address: createExtra.trim(),
          });
        }
        case 'specialties': {
          if (!code) throw new Error('Vui lòng nhập mã chuyên khoa.');
          return adminCatalogApi.createSpecialty({
            code,
            name,
            description: createExtra.trim() || undefined,
          });
        }
        case 'rooms': {
          const branchId = createBranchId || branches[0]?.id;
          if (!code || !branchId) throw new Error('Vui lòng nhập mã phòng và chọn cơ sở.');
          return adminCatalogApi.createRoom({
            branchId,
            roomCode: code,
            roomName: name,
            floorLabel: createExtra.trim() || undefined,
          });
        }
        case 'doctors': {
          const specId = createSpecialtyId || specialties[0]?.id;
          const branchId = createBranchId || branches[0]?.id;
          if (!specId || !branchId) throw new Error('Vui lòng chọn chuyên khoa và cơ sở.');
          const created = await adminCatalogApi.createDoctor({
            ...(createDoctorUserId ? { userId: createDoctorUserId } : {}),
            fullName: name,
            title: createExtra.trim() || 'Bác sĩ',
            specialtyIds: [specId],
            branchIds: [branchId],
          });
          // Chuyên khoa/cơ sở liên kết qua endpoint riêng (contract không nhận mảng trong body tạo bác sĩ).
          await adminCatalogApi.replaceDoctorSpecialties(created.data.id, [specId]);
          return created;
        }
        case 'services': {
          const specId = createSpecialtyId || specialties[0]?.id;
          if (!code || !specId) throw new Error('Vui lòng nhập mã dịch vụ và chọn chuyên khoa.');
          const created = await adminCatalogApi.createMedicalService({
            code,
            name,
            specialtyId: specId,
            durationMinutes: Number(createDuration) || 20,
            priceVnd: Number(createPrice) || 250000,
          });
          const initialPrice = Number(createPrice) || 250000;
          if (initialPrice > 0) {
            await adminCatalogApi.createServicePrice({
              medicalServiceId: created.data.id,
              priceVnd: initialPrice,
              effectiveFrom: new Date().toISOString().slice(0, 10),
            });
          }
          return created;
        }
      }
    },
    onSuccess: async () => {
      setCreateOpen(false);
      setCreateCode('');
      setCreateName('');
      setCreateExtra('');
      setCreateDoctorUserId('');
      setCreateError(null);
      setFeedback({ tone: 'success', text: 'Đã tạo nguồn lực mới trong danh mục.' });
      await invalidateCatalog();
    },
    onError: (err) => {
      setCreateError(err instanceof Error ? err.message : 'Không thể tạo bản ghi mới.');
    },
  });

  const createAssignmentMutation = useMutation({
    mutationFn: async () => {
      if (!selectedDoctor) throw new Error('Chưa chọn bác sĩ.');
      const branchId =
        assignBranchId ||
        branchIdsByDoctor.get(selectedDoctor.id)?.[0] ||
        selectedDoctor.branchIds[0] ||
        branches[0]?.id ||
        '';
      const branchRooms = rooms.filter((r) => r.branchId === branchId);
      const roomId = assignRoomId || branchRooms[0]?.roomId || '';
      const specialtyId =
        assignSpecialtyId ||
        specialtyIdsByDoctor.get(selectedDoctor.id)?.[0] ||
        selectedDoctor.specialtyIds[0] ||
        specialties[0]?.id ||
        '';
      if (!branchId || !roomId || !specialtyId) {
        throw new Error('Vui lòng chọn đủ cơ sở, phòng cùng cơ sở và chuyên khoa.');
      }
      return adminCatalogApi.createDoctorAssignment({
        doctorId: selectedDoctor.id,
        branchId,
        roomId,
        specialtyId,
        shiftLabel: assignShiftLabel.trim() || undefined,
      });
    },
    onSuccess: async () => {
      setFeedback({ tone: 'success', text: 'Đã thêm phân công bác sĩ.' });
      await queryClient.invalidateQueries({
        queryKey: ['admin', 'catalog', 'assignments', selectedDoctor?.id],
      });
    },
    onError: (err) => {
      setFeedback({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Không thể phân công bác sĩ.',
      });
    },
  });

  const deleteAssignmentMutation = useMutation({
    mutationFn: (assignmentId: string) => adminCatalogApi.deleteDoctorAssignment(assignmentId),
    onSuccess: async () => {
      setFeedback({ tone: 'success', text: 'Đã gỡ phân công phòng khám.' });
      await queryClient.invalidateQueries({
        queryKey: ['admin', 'catalog', 'assignments', selectedDoctor?.id],
      });
    },
  });

  const createPriceMutation = useMutation({
    mutationFn: async () => {
      if (!selectedService) throw new Error('Chưa chọn dịch vụ.');
      const priceVnd = Number(newPriceVnd);
      if (!Number.isFinite(priceVnd) || priceVnd <= 0) {
        throw new Error('Giá dịch vụ phải lớn hơn 0.');
      }
      return adminCatalogApi.createServicePrice({
        medicalServiceId: selectedService.id,
        priceVnd,
        effectiveFrom: newEffectiveFrom,
      });
    },
    onSuccess: async () => {
      setNewPriceVnd('');
      setFeedback({
        tone: 'success',
        text: 'Đã phát hành phiên bản giá mới (giá cũ được lưu trữ không sửa hồi tố).',
      });
      await invalidateCatalog();
    },
    onError: (err) => {
      setFeedback({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Không thể tạo phiên bản giá mới.',
      });
    },
  });

  if (!user) return null;

  const navItems = getNavItemsForRole(user, location.pathname);
  const roleLabel = getStaffRoleLabel(user);
  const activeTabMeta = TABS.find((t) => t.key === activeTab)!;

  const activeQueryLoading =
    (activeTab === 'hospitals' && hospitalsQuery.isPending) ||
    (activeTab === 'branches' && branchesQuery.isPending) ||
    (activeTab === 'specialties' && specialtiesQuery.isPending) ||
    (activeTab === 'rooms' && roomsQuery.isPending) ||
    (activeTab === 'doctors' && doctorsQuery.isPending) ||
    (activeTab === 'services' && servicesQuery.isPending);

  const activeQueryError =
    (activeTab === 'hospitals' && hospitalsQuery.isError) ||
    (activeTab === 'branches' && branchesQuery.isError) ||
    (activeTab === 'specialties' && specialtiesQuery.isError) ||
    (activeTab === 'rooms' && roomsQuery.isError) ||
    (activeTab === 'doctors' && doctorsQuery.isError) ||
    (activeTab === 'services' && servicesQuery.isError);

  const effectiveAssignBranchId =
    assignBranchId || selectedDoctor?.branchIds[0] || branches[0]?.id || '';
  const roomsForAssignBranch = rooms.filter((r) => r.branchId === effectiveAssignBranchId);

  return (
    <StaffShell
      roleLabel={roleLabel}
      contextLabel="Provider Catalog · GLOBAL"
      pageTitle="Quản lý cơ sở & danh mục"
      navItems={navItems}
      user={user}
      onLogout={logout}
      topbarRight={<RealtimeConnectionBadge status={realtimeStatus} lastSyncAt={lastSyncAt} />}
    >
      <div className="patient-page">
        <PageHeader
          breadcrumbs={[
            { label: 'Provider' },
            { label: 'Resource' },
            { label: 'Quản lý cơ sở & danh mục' },
          ]}
          title="Quản lý cơ sở và nguồn lực"
          subtitle="Hospital, branch, specialty, room, doctor, assignment, service & snapshot price (Admin GLOBAL)."
          actions={<span className="catalog-feature-badge">AD01</span>}
        />

        {feedback && !detailOpen ? <Alert tone={feedback.tone}>{feedback.text}</Alert> : null}

        <section className="ui-card patient-panel" aria-label="Danh mục quản trị">
          <div className="patient-tabs" role="tablist" aria-label="Loại nguồn lực">
            {TABS.map((tab) => (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={activeTab === tab.key}
                className={`patient-tab${activeTab === tab.key ? ' patient-tab--active' : ''}`}
                onClick={() => {
                  setActiveTab(tab.key);
                  setSelectedId(null);
                  setEditName('');
                  setEditCode('');
                  setEditExtra('');
                }}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </section>

        <div className="patient-stack">
          <section className="ui-card patient-panel" aria-label={`Danh sách ${activeTabMeta.label}`}>
            <div className="patient-panel__head">
              <h2 className="patient-panel__title">Danh sách {activeTabMeta.label.toLowerCase()}</h2>
            </div>

            <div className="catalog-filter-bar">
              <div className="ui-field">
                <label className="ui-field__label" htmlFor="catalog-search-input">
                  Tìm kiếm
                </label>
                <input
                  id="catalog-search-input"
                  className="ui-input"
                  type="search"
                  value={keyword}
                  onChange={(e) => setKeyword(e.target.value)}
                  placeholder="Từ khóa / mã / tên / chuyên khoa..."
                />
              </div>
              <div className="ui-field">
                <label className="ui-field__label" htmlFor="catalog-status-filter">
                  Bộ lọc
                </label>
                <select
                  id="catalog-status-filter"
                  className="ui-input"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as 'ALL' | 'ACTIVE' | 'INACTIVE')}
                >
                  <option value="ALL">Tất cả trạng thái / phạm vi</option>
                  <option value="ACTIVE">Hoạt động</option>
                  <option value="INACTIVE">Tạm ngừng</option>
                </select>
              </div>
              <div className="catalog-filter-bar__action">
                <Button
                  variant="primary"
                  onClick={() => {
                    setCreateError(null);
                    setCreateOpen(true);
                  }}
                >
                  {activeTabMeta.addLabel}
                </Button>
              </div>
            </div>

            {activeQueryLoading ? (
              <Skeleton height="220px" />
            ) : activeQueryError ? (
              <ErrorState
                title="Không tải được danh mục nguồn lực"
                onRetry={() => void invalidateCatalog()}
              />
            ) : activeItemsIds.length === 0 ? (
              <EmptyState
                title="Chưa có dữ liệu phù hợp"
                description="Thử thay đổi từ khóa, bộ lọc trạng thái hoặc tạo mới bản ghi."
              />
            ) : (
              <div className="patient-table-wrap">
                <table className="patient-table">
                  <thead>
                    <tr>
                      <th>Nguồn lực</th>
                      <th>Thông tin liên kết</th>
                      <th>Trạng thái</th>
                      <th>Thao tác</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activeTab === 'hospitals' &&
                      hospitals.filter((h) => matchesStatus(h.status)).map((h) => {
                        const isSel = h.id === effectiveSelectedId;
                        return (
                          <tr key={h.id} className={isSel ? 'patient-table__row--selected' : undefined}>
                            <td>
                              <strong>{h.name}</strong>
                              <div className="patient-panel__meta">{h.code}</div>
                            </td>
                            <td>Hệ thống bệnh viện</td>
                            <td>
                              <StatusBadge
                                label={statusLabel(h.status)}
                                tone={h.status === 'ACTIVE' ? 'success' : 'neutral'}
                              />
                            </td>
                            <td>
                              <div className="patient-actions-row">
                                <Button
                                  size="sm"
                                  variant="secondary" className="admin-detail-button"
                                  onClick={() => openDetail('hospitals', h.id)}
                                >
                                  Chi tiết
                                </Button>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() =>
                                    requestStatusChange({
                                      tab: 'hospitals',
                                      id: h.id,
                                      nextStatus: h.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE',
                                    })
                                  }
                                >
                                  {h.status === 'ACTIVE' ? 'Tạm ngưng' : 'Kích hoạt'}
                                </Button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}

                    {activeTab === 'branches' &&
                      branches.filter((b) => matchesStatus(b.status)).map((b) => {
                        const isSel = b.id === effectiveSelectedId;
                        return (
                          <tr key={b.id} className={isSel ? 'patient-table__row--selected' : undefined}>
                            <td>
                              <strong>{b.name}</strong>
                              <div className="patient-panel__meta">{b.code}</div>
                            </td>
                            <td>{b.address}</td>
                            <td>
                              <StatusBadge
                                label={statusLabel(b.status)}
                                tone={b.status === 'ACTIVE' ? 'success' : 'neutral'}
                              />
                            </td>
                            <td>
                              <div className="patient-actions-row">
                                <Button
                                  size="sm"
                                  variant="secondary" className="admin-detail-button"
                                  onClick={() => openDetail('branches', b.id)}
                                >
                                  Chi tiết
                                </Button>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() =>
                                    requestStatusChange({
                                      tab: 'branches',
                                      id: b.id,
                                      nextStatus: b.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE',
                                    })
                                  }
                                >
                                  {b.status === 'ACTIVE' ? 'Tạm ngưng' : 'Kích hoạt'}
                                </Button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}

                    {activeTab === 'specialties' &&
                      specialties.filter((s) => matchesStatus(s.status)).map((s) => {
                        const isSel = s.id === effectiveSelectedId;
                        return (
                          <tr key={s.id} className={isSel ? 'patient-table__row--selected' : undefined}>
                            <td>
                              <strong>{s.name}</strong>
                              <div className="patient-panel__meta">{s.code}</div>
                            </td>
                            <td>{s.description ?? '—'}</td>
                            <td>
                              <StatusBadge
                                label={statusLabel(s.status)}
                                tone={s.status === 'ACTIVE' ? 'success' : 'neutral'}
                              />
                            </td>
                            <td>
                              <div className="patient-actions-row">
                                <Button
                                  size="sm"
                                  variant="secondary" className="admin-detail-button"
                                  onClick={() => openDetail('specialties', s.id)}
                                >
                                  Chi tiết
                                </Button>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() =>
                                    requestStatusChange({
                                      tab: 'specialties',
                                      id: s.id,
                                      nextStatus: s.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE',
                                    })
                                  }
                                >
                                  {s.status === 'ACTIVE' ? 'Tạm ngưng' : 'Kích hoạt'}
                                </Button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}

                    {activeTab === 'rooms' &&
                      rooms.filter((r) => matchesStatus(r.status)).map((r) => {
                        const isSel = r.roomId === effectiveSelectedId;
                        return (
                          <tr
                            key={r.roomId}
                            className={isSel ? 'patient-table__row--selected' : undefined}
                          >
                            <td>
                              <strong>{r.roomName}</strong>
                              <div className="patient-panel__meta">{r.roomCode}</div>
                            </td>
                            <td>{branchMap.get(r.branchId)?.name ?? r.branchId}</td>
                            <td>
                              <StatusBadge
                                label={statusLabel(r.status)}
                                tone={r.status === 'ACTIVE' ? 'success' : 'neutral'}
                              />
                            </td>
                            <td>
                              <div className="patient-actions-row">
                                <Button
                                  size="sm"
                                  variant="secondary" className="admin-detail-button"
                                  onClick={() => openDetail('rooms', r.roomId)}
                                >
                                  Chi tiết
                                </Button>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() =>
                                    requestStatusChange({
                                      tab: 'rooms',
                                      id: r.roomId,
                                      nextStatus: r.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE',
                                    })
                                  }
                                >
                                  {r.status === 'ACTIVE' ? 'Tạm ngưng' : 'Kích hoạt'}
                                </Button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}

                    {activeTab === 'doctors' &&
                      doctors.filter((d) => matchesStatus(d.status)).map((d) => {
                        const isSel = d.id === effectiveSelectedId;
                        const specNames = (specialtyIdsByDoctor.get(d.id) ?? d.specialtyIds)
                          .map((id) => specialtyMap.get(id)?.name ?? id)
                          .join(', ');
                        const branchNames = (branchIdsByDoctor.get(d.id) ?? d.branchIds)
                          .map((id) => branchMap.get(id)?.code ?? id)
                          .join(', ');
                        return (
                          <tr key={d.id} className={isSel ? 'patient-table__row--selected' : undefined}>
                            <td>
                              <strong>{d.fullName}</strong>
                              <div className="patient-panel__meta">{d.title ?? 'Bác sĩ'}</div>
                            </td>
                            <td>
                              <div>{specNames || '—'}</div>
                              <div className="patient-panel__meta">{branchNames || '—'}</div>
                              <div className="patient-panel__meta">
                                {d.userId
                                  ? `TK: ${iamUserById.get(d.userId)?.email ?? d.userId}`
                                  : 'Chưa liên kết tài khoản'}
                              </div>
                            </td>
                            <td>
                              <StatusBadge
                                label={statusLabel(d.status)}
                                tone={d.status === 'ACTIVE' ? 'success' : 'neutral'}
                              />
                            </td>
                            <td>
                              <div className="patient-actions-row">
                                <Button
                                  size="sm"
                                  variant="secondary" className="admin-detail-button"
                                  onClick={() => openDetail('doctors', d.id)}
                                >
                                  Chi tiết
                                </Button>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() =>
                                    requestStatusChange({
                                      tab: 'doctors',
                                      id: d.id,
                                      nextStatus: d.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE',
                                    })
                                  }
                                >
                                  {d.status === 'ACTIVE' ? 'Tạm ngưng' : 'Kích hoạt'}
                                </Button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}

                    {activeTab === 'services' &&
                      services.filter((sv) => matchesStatus(sv.status)).map((sv) => {
                        const isSel = sv.id === effectiveSelectedId;
                        return (
                          <tr key={sv.id} className={isSel ? 'patient-table__row--selected' : undefined}>
                            <td>
                              <strong>{sv.name}</strong>
                              <div className="patient-panel__meta">{sv.code}</div>
                            </td>
                            <td>
                              <div>{specialtyMap.get(sv.specialtyId)?.name ?? sv.specialtyId}</div>
                              <div className="patient-panel__meta">
                                {sv.durationMinutes} phút · {formatVnd(sv.priceVnd)}
                              </div>
                            </td>
                            <td>
                              <StatusBadge
                                label={statusLabel(sv.status)}
                                tone={sv.status === 'ACTIVE' ? 'success' : 'neutral'}
                              />
                            </td>
                            <td>
                              <div className="patient-actions-row">
                                <Button
                                  size="sm"
                                  variant="secondary" className="admin-detail-button"
                                  onClick={() => openDetail('services', sv.id)}
                                >
                                  Chi tiết
                                </Button>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() =>
                                    requestStatusChange({
                                      tab: 'services',
                                      id: sv.id,
                                      nextStatus: sv.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE',
                                    })
                                  }
                                >
                                  {sv.status === 'ACTIVE' ? 'Tạm ngưng' : 'Kích hoạt'}
                                </Button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <TabbedDetailModal
            open={detailOpen}
            onClose={() => setDetailOpen(false)}
            title={`Chi tiết ${activeTabMeta.label.toLowerCase()}${selectedCode ? ` · ${selectedCode}` : ''}`}
            tabs={[
              { id: 'info', label: 'Thông tin' },
              ...(activeTab === 'doctors'
                ? [{ id: 'assignments', label: 'Phân công bác sĩ' }]
                : []),
              ...(activeTab === 'services'
                ? [{ id: 'prices', label: 'Bảng giá dịch vụ' }]
                : []),
            ]}
            activeTabId={detailTab}
            onTabChange={(id) => setDetailTab(id as typeof detailTab)}
            tabListLabel="Chi tiết nguồn lực"
            feedback={feedback}
          >
            {detailTab === 'info' ? (
              <>

              {!effectiveSelectedId ? (
                <EmptyState
                  title="Chưa chọn bản ghi"
                  description="Chọn một dòng ở bảng bên trái để chỉnh sửa."
                />
              ) : (
                <form
                  className="patient-stack"
                  onSubmit={(e) => {
                    e.preventDefault();
                    saveEditMutation.mutate();
                  }}
                >
                  {activeTab !== 'doctors' ? (
                    <div className="ui-field">
                      <label className="ui-field__label" htmlFor="edit-resource-code">
                        Mã nguồn lực
                      </label>
                      <input
                        id="edit-resource-code"
                        className="ui-input"
                        value={editCode}
                        onChange={(e) => setEditCode(e.target.value)}
                      />
                    </div>
                  ) : null}

                  <div className="ui-field">
                    <label className="ui-field__label" htmlFor="edit-resource-name">
                      Tên nguồn lực
                    </label>
                    <input
                      id="edit-resource-name"
                      className="ui-input"
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                    />
                  </div>

                  {activeTab === 'doctors' && selectedDoctor ? (
                    <>
                      <div className="ui-field">
                        <label className="ui-field__label" htmlFor="edit-doctor-specialty">
                          Chuyên khoa chính
                        </label>
                        <select
                          id="edit-doctor-specialty"
                          className="ui-input"
                          value={
                            editSpecialtyId ||
                            specialtyIdsByDoctor.get(selectedDoctor.id)?.[0] ||
                            selectedDoctor.specialtyIds[0] ||
                            ''
                          }
                          onChange={(e) => setEditSpecialtyId(e.target.value)}
                        >
                          {specialties.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="ui-field">
                        <label className="ui-field__label" htmlFor="edit-doctor-branch">
                          Cơ sở làm việc
                        </label>
                        <select
                          id="edit-doctor-branch"
                          className="ui-input"
                          value={
                            editBranchId ||
                            branchIdsByDoctor.get(selectedDoctor.id)?.[0] ||
                            selectedDoctor.branchIds[0] ||
                            ''
                          }
                          onChange={(e) => setEditBranchId(e.target.value)}
                        >
                          {branches.map((b) => (
                            <option key={b.id} value={b.id}>
                              {b.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="ui-field">
                        <label className="ui-field__label" htmlFor="edit-doctor-account">
                          Tài khoản bác sĩ (Identity)
                        </label>
                        <select
                          id="edit-doctor-account"
                          className="ui-input"
                          value={editDoctorUserId}
                          onChange={(e) => setEditDoctorUserId(e.target.value)}
                        >
                          <option value="">Chưa liên kết tài khoản</option>
                          {doctorAccountOptions(selectedDoctor.id).map((u) => (
                            <option key={u.userId} value={u.userId}>
                              {doctorAccountLabel(u)}
                            </option>
                          ))}
                        </select>
                        <p className="patient-panel__meta">
                          {editDoctorAccount && !editDoctorAccount.roles.includes('DOCTOR')
                            ? `Đang liên kết: ${editDoctorAccount.email}. Tài khoản chưa có role DOCTOR — hãy gán role DOCTOR kèm Data Scope ASSIGNED (hồ sơ này) tại Người dùng & quyền để bác sĩ đăng nhập được.`
                            : editDoctorUserId
                              ? `Đang liên kết: ${editDoctorAccount?.email ?? editDoctorUserId}`
                              : 'Bác sĩ chỉ đăng nhập được khi có tài khoản Identity liên kết tại đây.'}
                        </p>
                      </div>
                    </>
                  ) : null}

                  {activeTab === 'services' && selectedService ? (
                    <div className="ui-field">
                      <label className="ui-field__label" htmlFor="edit-service-duration">
                        Thời lượng khám (phút)
                      </label>
                      <input
                        id="edit-service-duration"
                        className="ui-input"
                        type="number"
                        min={5}
                        value={editExtra || String(selectedService.durationMinutes)}
                        onChange={(e) => setEditExtra(e.target.value)}
                      />
                    </div>
                  ) : null}

                  <Button type="submit" variant="primary" loading={saveEditMutation.isPending}>
                    Lưu thay đổi
                  </Button>
                  <Button type="button" variant="outline" onClick={async () => {
                    await invalidateCatalog();
                    setEditSnapshot(null);
                    setFeedback(null);
                  }}>
                    Tải lại bản ghi
                  </Button>
                </form>
              )}
              </>
            ) : null}

            {activeTab === 'doctors' && selectedDoctor && detailTab === 'assignments' ? (
              <section aria-label="Phân công bác sĩ">

                <div className="patient-stack">
                  {(assignmentsQuery.data?.items ?? []).length === 0 ? (
                    <p className="patient-panel__meta">Chưa có phân công phòng khám.</p>
                  ) : (
                    <ul className="doctor-audit-list">
                      {(assignmentsQuery.data?.items ?? []).map((a) => (
                        <li key={a.id} className="doctor-audit-item">
                          <div className="doctor-audit-item__head">
                            <strong>{branchMap.get(a.branchId)?.code ?? a.branchId}</strong>
                            <StatusBadge label={statusLabel(a.status)} tone="success" />
                          </div>
                          <p className="doctor-audit-item__detail">
                            {roomMap.get(a.roomId)?.roomName ?? a.roomId} ·{' '}
                            {specialtyMap.get(a.specialtyId)?.name ?? a.specialtyId}
                            {a.shiftLabel ? ` · ${a.shiftLabel}` : ''}
                          </p>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => deleteAssignmentMutation.mutate(a.id)}
                          >
                            Gỡ phân công
                          </Button>
                        </li>
                      ))}
                    </ul>
                  )}

                  <div className="ui-field">
                    <label className="ui-field__label" htmlFor="assign-branch-select">
                      Cơ sở phân công
                    </label>
                    <select
                      id="assign-branch-select"
                      className="ui-input"
                      value={effectiveAssignBranchId}
                      onChange={(e) => {
                        setAssignBranchId(e.target.value);
                        setAssignRoomId('');
                      }}
                    >
                      {branches.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="ui-field">
                    <label className="ui-field__label" htmlFor="assign-room-select">
                      Phòng thuộc cơ sở
                    </label>
                    <select
                      id="assign-room-select"
                      className="ui-input"
                      value={assignRoomId || roomsForAssignBranch[0]?.roomId || ''}
                      onChange={(e) => setAssignRoomId(e.target.value)}
                    >
                      {roomsForAssignBranch.map((r) => (
                        <option key={r.roomId} value={r.roomId}>
                          {r.roomName} ({r.roomCode})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="ui-field">
                    <label className="ui-field__label" htmlFor="assign-specialty-select">
                      Chuyên khoa phân công
                    </label>
                    <select
                      id="assign-specialty-select"
                      className="ui-input"
                      value={
                        assignSpecialtyId ||
                        specialtyIdsByDoctor.get(selectedDoctor.id)?.[0] ||
                        selectedDoctor.specialtyIds[0] ||
                        ''
                      }
                      onChange={(e) => setAssignSpecialtyId(e.target.value)}
                    >
                      {specialties.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="ui-field">
                    <label className="ui-field__label" htmlFor="assign-shift-input">
                      Ca trực tiếp nhận
                    </label>
                    <input
                      id="assign-shift-input"
                      className="ui-input"
                      value={assignShiftLabel}
                      onChange={(e) => setAssignShiftLabel(e.target.value)}
                    />
                  </div>
                  <Button
                    variant="secondary"
                    loading={createAssignmentMutation.isPending}
                    onClick={() => createAssignmentMutation.mutate()}
                  >
                    Thêm phân công
                  </Button>
                </div>
              </section>
            ) : null}

            {activeTab === 'services' && selectedService && detailTab === 'prices' ? (
              <section aria-label="Bảng giá dịch vụ snapshot">

                <Alert tone="info">
                  Không sửa hồi tố giá đã áp dụng; thay đổi giá sẽ phát hành phiên bản mới.
                </Alert>

                <ul className="doctor-audit-list">
                  {(servicePricesQuery.data?.items ?? []).map((p) => (
                    <li key={p.id} className="doctor-audit-item">
                      <div className="doctor-audit-item__head">
                        <strong>
                          v{p.version} · {formatVnd(p.priceVnd)}
                        </strong>
                        <StatusBadge
                          label={statusLabel(p.status)}
                          tone={p.status === 'ACTIVE' ? 'success' : 'neutral'}
                        />
                      </div>
                      <p className="doctor-audit-item__detail">
                        Hiệu lực từ: {p.effectiveFrom}
                        {p.effectiveTo ? ` → ${p.effectiveTo}` : ''}
                      </p>
                    </li>
                  ))}
                </ul>

                <div className="patient-stack">
                  <div className="ui-field">
                    <label className="ui-field__label" htmlFor="new-price-vnd">
                      Giá mới (VND)
                    </label>
                    <input
                      id="new-price-vnd"
                      className="ui-input"
                      type="number"
                      min={1000}
                      value={newPriceVnd}
                      onChange={(e) => setNewPriceVnd(e.target.value)}
                      placeholder="VD: 320000"
                    />
                  </div>
                  <div className="ui-field">
                    <label className="ui-field__label" htmlFor="new-price-effective">
                      Ngày hiệu lực
                    </label>
                    <input
                      id="new-price-effective"
                      className="ui-input"
                      type="date"
                      value={newEffectiveFrom}
                      onChange={(e) => setNewEffectiveFrom(e.target.value)}
                    />
                  </div>
                  <Button
                    variant="secondary"
                    loading={createPriceMutation.isPending}
                    onClick={() => createPriceMutation.mutate()}
                  >
                    Phát hành phiên bản giá mới
                  </Button>
                </div>
              </section>
            ) : null}
          </TabbedDetailModal>
        </div>
      </div>

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title={`Thêm ${activeTabMeta.label.toLowerCase()} mới`}
        footer={
          <div className="patient-actions-row">
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>
              Hủy
            </Button>
            <Button
              variant="primary"
              loading={createMutation.isPending}
              onClick={() => createMutation.mutate()}
            >
              Tạo mới
            </Button>
          </div>
        }
      >
        <div className="patient-stack">
          {createError ? <Alert tone="danger">{createError}</Alert> : null}
          {activeTab !== 'doctors' ? (
            <div className="ui-field">
              <label className="ui-field__label" htmlFor="create-catalog-code">
                Mã
              </label>
              <input
                id="create-catalog-code"
                className="ui-input"
                value={createCode}
                onChange={(e) => setCreateCode(e.target.value)}
                placeholder="VD: P.401 hoặc KHAM_TONG_QUAT"
              />
            </div>
          ) : null}
          <div className="ui-field">
            <label className="ui-field__label" htmlFor="create-catalog-name">
              Tên
            </label>
            <input
              id="create-catalog-name"
              className="ui-input"
              value={createName}
              onChange={(e) => setCreateName(e.target.value)}
              placeholder="Nhập tên bắt buộc"
            />
          </div>
          {activeTab === 'branches' ? (
            <div className="ui-field">
              <label className="ui-field__label" htmlFor="create-branch-hospital">
                Bệnh viện
              </label>
              <select
                id="create-branch-hospital"
                className="ui-input"
                value={createHospitalId || hospitals[0]?.id || ''}
                onChange={(e) => setCreateHospitalId(e.target.value)}
              >
                {hospitals.map((h) => (
                  <option key={h.id} value={h.id}>
                    {h.name}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
          {(activeTab === 'rooms' || activeTab === 'doctors') ? (
            <div className="ui-field">
              <label className="ui-field__label" htmlFor="create-catalog-branch">
                Cơ sở
              </label>
              <select
                id="create-catalog-branch"
                className="ui-input"
                value={createBranchId || branches[0]?.id || ''}
                onChange={(e) => setCreateBranchId(e.target.value)}
              >
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
          {(activeTab === 'doctors' || activeTab === 'services') ? (
            <div className="ui-field">
              <label className="ui-field__label" htmlFor="create-catalog-specialty">
                Chuyên khoa
              </label>
              <select
                id="create-catalog-specialty"
                className="ui-input"
                value={createSpecialtyId || specialties[0]?.id || ''}
                onChange={(e) => setCreateSpecialtyId(e.target.value)}
              >
                {specialties.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
          {activeTab === 'doctors' ? (
            <div className="ui-field">
              <label className="ui-field__label" htmlFor="create-doctor-account">
                Tài khoản bác sĩ (Identity)
              </label>
              <select
                id="create-doctor-account"
                className="ui-input"
                value={createDoctorUserId}
                onChange={(e) => setCreateDoctorUserId(e.target.value)}
              >
                <option value="">Chưa liên kết tài khoản</option>
                {doctorAccountOptions().map((u) => (
                  <option key={u.userId} value={u.userId}>
                    {doctorAccountLabel(u)}
                  </option>
                ))}
              </select>
              <p className="patient-panel__meta">
                {createDoctorAccount && !createDoctorAccount.roles.includes('DOCTOR')
                  ? 'Tài khoản chưa có role DOCTOR — hãy gán role DOCTOR kèm Data Scope ASSIGNED (hồ sơ này) tại Người dùng & quyền để bác sĩ đăng nhập được.'
                  : 'Tuỳ chọn: chọn tài khoản Identity ACTIVE để bác sĩ đăng nhập được ngay sau khi tạo.'}
                {iamUsersQuery.isError ? ' Không tải được danh sách tài khoản.' : ''}
              </p>
            </div>
          ) : null}
          {activeTab === 'services' ? (
            <>
              <div className="ui-field">
                <label className="ui-field__label" htmlFor="create-service-duration">
                  Thời lượng (phút)
                </label>
                <input
                  id="create-service-duration"
                  className="ui-input"
                  type="number"
                  value={createDuration}
                  onChange={(e) => setCreateDuration(e.target.value)}
                />
              </div>
              <div className="ui-field">
                <label className="ui-field__label" htmlFor="create-service-price">
                  Giá ban đầu (VND)
                </label>
                <input
                  id="create-service-price"
                  className="ui-input"
                  type="number"
                  value={createPrice}
                  onChange={(e) => setCreatePrice(e.target.value)}
                />
              </div>
            </>
          ) : (
            <div className="ui-field">
              <label className="ui-field__label" htmlFor="create-catalog-extra">
                {activeTab === 'branches'
                  ? 'Địa chỉ'
                  : activeTab === 'doctors'
                    ? 'Học hàm / Chức danh'
                    : 'Mô tả / Tầng'}
              </label>
              <input
                id="create-catalog-extra"
                className="ui-input"
                value={createExtra}
                onChange={(e) => setCreateExtra(e.target.value)}
              />
            </div>
          )}
        </div>
      </Modal>
      <Modal open={Boolean(statusTarget)} title="Đổi trạng thái nguồn lực" onClose={() => {
        if (!toggleStatusMutation.isPending) setStatusTarget(null);
      }}>
        <form className="patient-stack" onSubmit={(event) => {
          event.preventDefault();
          if (statusTarget && statusReason.trim()) {
            toggleStatusMutation.mutate({ ...statusTarget, reason: statusReason.trim() });
          }
        }}>
          {feedback?.tone === 'danger' && <Alert tone="danger">{feedback.text}</Alert>}
          <label className="ui-field" htmlFor="catalog-status-reason">
            Lý do đổi trạng thái
            <input id="catalog-status-reason" className="ui-input" required value={statusReason}
              onChange={(event) => setStatusReason(event.target.value)} />
          </label>
          <Button type="submit" loading={toggleStatusMutation.isPending} disabled={!statusReason.trim()}>
            Xác nhận đổi trạng thái
          </Button>
        </form>
      </Modal>
    </StaffShell>
  );
}
