import { useEffect, useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError } from '@/api/errors';
import { patientsApi } from '@/api/endpoints/patients';
import { notificationsApi } from '@/api/endpoints/notifications';
import type {
  EmergencyContact,
  PatientAddress,
  PatientContact,
} from '@/api/types';
import type { PaginatedResponse } from '@/types/common';
import {
  Alert,
  Button,
  DatePicker,
  EmptyState,
  ErrorState,
  FormField,
  Input,
  Modal,
  PageHeader,
  PatientShell,
  RealtimeConnectionBadge,
  Select,
  Skeleton,
  StatusBadge,
} from '@/components';
import { useAuth } from '@/features/auth/AuthContext';
import { getNavItemsForRole } from '@/features/auth/roles';
import { useRealtime } from '@/features/realtime/RealtimeContext';
import { usePageMeta } from '@/lib/seo';
import './PatientPages.css';

type ProfileTab = 'profile' | 'contacts' | 'addresses' | 'emergency';

function mapProfileError(err: unknown): string {
  if (err instanceof ApiError) {
    switch (err.code) {
      case 'DUPLICATE_CONTACT':
        return 'Thông tin liên hệ này đã tồn tại.';
      case 'VALIDATION_ERROR':
        return err.message || 'Dữ liệu nhập chưa hợp lệ.';
      case 'FORBIDDEN':
        return 'Bạn không có quyền thực hiện thao tác này.';
      default:
        return 'Không thể lưu thay đổi. Vui lòng thử lại.';
    }
  }
  return 'Đã có lỗi kết nối. Vui lòng thử lại.';
}

export function PatientProfilePage() {
  usePageMeta('Hồ sơ cá nhân', 'Quản lý thông tin hành chính, liên hệ, địa chỉ và liên hệ khẩn cấp.');

  const { user, logout } = useAuth();
  const { status: realtimeStatus, lastSyncAt } = useRealtime();
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [activeTab, setActiveTab] = useState<ProfileTab>('profile');
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'danger'; text: string } | null>(
    null,
  );

  // Tab 1: Profile form
  const [fullName, setFullName] = useState('');
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [gender, setGender] = useState<'MALE' | 'FEMALE' | 'OTHER'>('MALE');
  const [phone, setPhone] = useState('');

  // Tab 2: New contact form
  const [contactType, setContactType] = useState<'PHONE' | 'EMAIL'>('PHONE');
  const [contactValue, setContactValue] = useState('');
  const [contactLabel, setContactLabel] = useState('');
  const [contactPrimary, setContactPrimary] = useState(false);

  // Tab 3: New address form
  const [addrLine1, setAddrLine1] = useState('');
  const [addrDistrict, setAddrDistrict] = useState('');
  const [addrCity, setAddrCity] = useState('');
  const [addrPrimary, setAddrPrimary] = useState(false);

  // Tab 4: New emergency contact form
  const [emgName, setEmgName] = useState('');
  const [emgRel, setEmgRel] = useState('');
  const [emgPhone, setEmgPhone] = useState('');

  // Confirm delete modal
  const [confirmDelete, setConfirmDelete] = useState<{
    kind: 'contact' | 'address' | 'emergency';
    id: string;
    label: string;
  } | null>(null);

  const meQuery = useQuery({
    queryKey: ['patients', 'me'],
    queryFn: () => patientsApi.getMe(),
    enabled: Boolean(user),
  });

  const patientId = meQuery.data?.data.id ?? user?.patientId ?? '';

  const patientDetailQuery = useQuery({
    queryKey: ['patients', 'detail', patientId],
    queryFn: () => patientsApi.getPatient(patientId),
    enabled: Boolean(patientId),
  });

  const contactsQuery = useQuery({
    queryKey: ['patients', patientId, 'contacts'],
    queryFn: () => patientsApi.listContacts(patientId),
    enabled: Boolean(patientId),
  });

  const addressesQuery = useQuery({
    queryKey: ['patients', patientId, 'addresses'],
    queryFn: () => patientsApi.listAddresses(patientId),
    enabled: Boolean(patientId),
  });

  const emergencyQuery = useQuery({
    queryKey: ['patients', patientId, 'emergency-contacts'],
    queryFn: () => patientsApi.listEmergencyContacts(patientId),
    enabled: Boolean(patientId),
  });

  const notificationsQuery = useQuery({
    queryKey: ['notifications', 'me'],
    queryFn: () => notificationsApi.listMyNotifications({ page: 1, pageSize: 10 }),
    enabled: Boolean(user),
  });

  const profile = patientDetailQuery.data?.data ?? meQuery.data?.data;

  useEffect(() => {
    if (!profile) return;
    setFullName(profile.fullName ?? '');
    setDateOfBirth(profile.dateOfBirth ?? '');
    setGender(profile.gender ?? 'MALE');
    setPhone(profile.phone ?? '');
  }, [profile]);

  const updateProfileMutation = useMutation({
    mutationFn: () =>
      patientsApi.updatePatient(patientId, {
        fullName: fullName.trim(),
        dateOfBirth: dateOfBirth || undefined,
        gender,
        phone: phone.trim() || undefined,
      }),
    onSuccess: (res) => {
      queryClient.setQueryData(['patients', 'me'], res);
      queryClient.setQueryData(['patients', 'detail', patientId], res);
      setFeedback({ tone: 'success', text: 'Đã cập nhật hồ sơ cá nhân.' });
    },
    onError: (err) => {
      // Keep form state intact on server error
      setFeedback({ tone: 'danger', text: mapProfileError(err) });
    },
  });

  // Contacts optimistic mutations
  const createContactMutation = useMutation({
    mutationFn: () =>
      patientsApi.createContact(patientId, {
        type: contactType,
        value: contactValue.trim(),
        label: contactLabel.trim() || undefined,
        isPrimary: contactPrimary,
      }),
    onMutate: async () => {
      setFeedback(null);
      await queryClient.cancelQueries({ queryKey: ['patients', patientId, 'contacts'] });
      const prev = queryClient.getQueryData<PaginatedResponse<PatientContact>>([
        'patients',
        patientId,
        'contacts',
      ]);
      if (prev) {
        const optimistic: PatientContact = {
          id: `temp-${Date.now()}`,
          patientId,
          type: contactType,
          value: contactValue.trim(),
          label: contactLabel.trim() || undefined,
          isPrimary: contactPrimary,
        };
        const updatedItems = prev.items.map((c) =>
          contactPrimary && c.type === contactType ? { ...c, isPrimary: false } : c,
        );
        queryClient.setQueryData<PaginatedResponse<PatientContact>>(
          ['patients', patientId, 'contacts'],
          { ...prev, items: [...updatedItems, optimistic], total: prev.total + 1 },
        );
      }
      return { prev };
    },
    onSuccess: () => {
      setContactValue('');
      setContactLabel('');
      setContactPrimary(false);
      setFeedback({ tone: 'success', text: 'Đã thêm thông tin liên hệ.' });
      void queryClient.invalidateQueries({ queryKey: ['patients', patientId, 'contacts'] });
    },
    onError: (err, _vars, ctx) => {
      if (ctx?.prev) {
        queryClient.setQueryData(['patients', patientId, 'contacts'], ctx.prev);
      }
      setFeedback({ tone: 'danger', text: mapProfileError(err) });
    },
  });

  const setContactPrimaryMutation = useMutation({
    mutationFn: (contactId: string) =>
      patientsApi.updateContact(patientId, contactId, { isPrimary: true }),
    onSuccess: () => {
      setFeedback({ tone: 'success', text: 'Đã đặt làm liên hệ chính.' });
      void queryClient.invalidateQueries({ queryKey: ['patients', patientId, 'contacts'] });
    },
    onError: (err) => setFeedback({ tone: 'danger', text: mapProfileError(err) }),
  });

  const deleteContactMutation = useMutation({
    mutationFn: (contactId: string) => patientsApi.deleteContact(patientId, contactId),
    onMutate: async (contactId) => {
      await queryClient.cancelQueries({ queryKey: ['patients', patientId, 'contacts'] });
      const prev = queryClient.getQueryData<PaginatedResponse<PatientContact>>([
        'patients',
        patientId,
        'contacts',
      ]);
      if (prev) {
        queryClient.setQueryData<PaginatedResponse<PatientContact>>(
          ['patients', patientId, 'contacts'],
          {
            ...prev,
            items: prev.items.filter((c) => c.id !== contactId),
            total: Math.max(0, prev.total - 1),
          },
        );
      }
      return { prev };
    },
    onSuccess: () => setFeedback({ tone: 'success', text: 'Đã xóa thông tin liên hệ.' }),
    onError: (err, _id, ctx) => {
      if (ctx?.prev) queryClient.setQueryData(['patients', patientId, 'contacts'], ctx.prev);
      setFeedback({ tone: 'danger', text: mapProfileError(err) });
    },
  });

  // Address mutations
  const createAddressMutation = useMutation({
    mutationFn: () =>
      patientsApi.createAddress(patientId, {
        line1: addrLine1.trim(),
        district: addrDistrict.trim() || undefined,
        city: addrCity.trim(),
        isPrimary: addrPrimary,
      }),
    onMutate: async () => {
      setFeedback(null);
      await queryClient.cancelQueries({ queryKey: ['patients', patientId, 'addresses'] });
      const prev = queryClient.getQueryData<PaginatedResponse<PatientAddress>>([
        'patients',
        patientId,
        'addresses',
      ]);
      if (prev) {
        const optimistic: PatientAddress = {
          id: `temp-${Date.now()}`,
          patientId,
          line1: addrLine1.trim(),
          district: addrDistrict.trim() || undefined,
          city: addrCity.trim(),
          isPrimary: addrPrimary,
        };
        const updatedItems = prev.items.map((a) =>
          addrPrimary ? { ...a, isPrimary: false } : a,
        );
        queryClient.setQueryData<PaginatedResponse<PatientAddress>>(
          ['patients', patientId, 'addresses'],
          { ...prev, items: [...updatedItems, optimistic], total: prev.total + 1 },
        );
      }
      return { prev };
    },
    onSuccess: () => {
      setAddrLine1('');
      setAddrDistrict('');
      setAddrCity('');
      setAddrPrimary(false);
      setFeedback({ tone: 'success', text: 'Đã thêm địa chỉ.' });
      void queryClient.invalidateQueries({ queryKey: ['patients', patientId, 'addresses'] });
    },
    onError: (err, _vars, ctx) => {
      if (ctx?.prev) queryClient.setQueryData(['patients', patientId, 'addresses'], ctx.prev);
      setFeedback({ tone: 'danger', text: mapProfileError(err) });
    },
  });

  const setAddressPrimaryMutation = useMutation({
    mutationFn: (addressId: string) =>
      patientsApi.updateAddress(patientId, addressId, { isPrimary: true }),
    onSuccess: () => {
      setFeedback({ tone: 'success', text: 'Đã đặt làm địa chỉ mặc định.' });
      void queryClient.invalidateQueries({ queryKey: ['patients', patientId, 'addresses'] });
    },
    onError: (err) => setFeedback({ tone: 'danger', text: mapProfileError(err) }),
  });

  const deleteAddressMutation = useMutation({
    mutationFn: (addressId: string) => patientsApi.deleteAddress(patientId, addressId),
    onMutate: async (addressId) => {
      await queryClient.cancelQueries({ queryKey: ['patients', patientId, 'addresses'] });
      const prev = queryClient.getQueryData<PaginatedResponse<PatientAddress>>([
        'patients',
        patientId,
        'addresses',
      ]);
      if (prev) {
        queryClient.setQueryData<PaginatedResponse<PatientAddress>>(
          ['patients', patientId, 'addresses'],
          {
            ...prev,
            items: prev.items.filter((a) => a.id !== addressId),
            total: Math.max(0, prev.total - 1),
          },
        );
      }
      return { prev };
    },
    onSuccess: () => setFeedback({ tone: 'success', text: 'Đã xóa địa chỉ.' }),
    onError: (err, _id, ctx) => {
      if (ctx?.prev) queryClient.setQueryData(['patients', patientId, 'addresses'], ctx.prev);
      setFeedback({ tone: 'danger', text: mapProfileError(err) });
    },
  });

  // Emergency contact mutations
  const createEmergencyMutation = useMutation({
    mutationFn: () =>
      patientsApi.createEmergencyContact(patientId, {
        fullName: emgName.trim(),
        relationship: emgRel.trim(),
        phone: emgPhone.trim(),
      }),
    onSuccess: () => {
      setEmgName('');
      setEmgRel('');
      setEmgPhone('');
      setFeedback({ tone: 'success', text: 'Đã thêm người liên hệ khẩn cấp.' });
      void queryClient.invalidateQueries({
        queryKey: ['patients', patientId, 'emergency-contacts'],
      });
    },
    onError: (err) => setFeedback({ tone: 'danger', text: mapProfileError(err) }),
  });

  const deleteEmergencyMutation = useMutation({
    mutationFn: (emergencyId: string) =>
      patientsApi.deleteEmergencyContact(patientId, emergencyId),
    onMutate: async (emergencyId) => {
      await queryClient.cancelQueries({
        queryKey: ['patients', patientId, 'emergency-contacts'],
      });
      const prev = queryClient.getQueryData<PaginatedResponse<EmergencyContact>>([
        'patients',
        patientId,
        'emergency-contacts',
      ]);
      if (prev) {
        queryClient.setQueryData<PaginatedResponse<EmergencyContact>>(
          ['patients', patientId, 'emergency-contacts'],
          {
            ...prev,
            items: prev.items.filter((e) => e.id !== emergencyId),
            total: Math.max(0, prev.total - 1),
          },
        );
      }
      return { prev };
    },
    onSuccess: () => setFeedback({ tone: 'success', text: 'Đã xóa người liên hệ khẩn cấp.' }),
    onError: (err, _id, ctx) => {
      if (ctx?.prev) {
        queryClient.setQueryData(['patients', patientId, 'emergency-contacts'], ctx.prev);
      }
      setFeedback({ tone: 'danger', text: mapProfileError(err) });
    },
  });

  if (!user) return null;

  const navItems = getNavItemsForRole(user, location.pathname);
  const unreadCount = (notificationsQuery.data?.items ?? []).filter((n) => !n.isRead).length;

  const handleLogout = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  const handleProfileSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!fullName.trim()) {
      setFeedback({ tone: 'danger', text: 'Họ và tên không được để trống.' });
      return;
    }
    setFeedback(null);
    updateProfileMutation.mutate();
  };

  const handleContactSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!contactValue.trim()) {
      setFeedback({ tone: 'danger', text: 'Vui lòng nhập số điện thoại hoặc email.' });
      return;
    }
    createContactMutation.mutate();
  };

  const handleAddressSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!addrLine1.trim() || !addrCity.trim()) {
      setFeedback({ tone: 'danger', text: 'Vui lòng nhập địa chỉ và tỉnh/thành phố.' });
      return;
    }
    createAddressMutation.mutate();
  };

  const handleEmergencySubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!emgName.trim() || !emgRel.trim() || !emgPhone.trim()) {
      setFeedback({ tone: 'danger', text: 'Vui lòng điền đủ họ tên, quan hệ và số điện thoại.' });
      return;
    }
    createEmergencyMutation.mutate();
  };

  const handleConfirmDelete = () => {
    if (!confirmDelete) return;
    if (confirmDelete.kind === 'contact') deleteContactMutation.mutate(confirmDelete.id);
    if (confirmDelete.kind === 'address') deleteAddressMutation.mutate(confirmDelete.id);
    if (confirmDelete.kind === 'emergency') deleteEmergencyMutation.mutate(confirmDelete.id);
    setConfirmDelete(null);
  };

  const handleResetProfile = () => {
    if (!profile) return;
    setFullName(profile.fullName ?? '');
    setDateOfBirth(profile.dateOfBirth ?? '');
    setGender(profile.gender ?? 'MALE');
    setPhone(profile.phone ?? '');
    setFeedback(null);
  };

  const initials = (profile?.fullName ?? user.fullName)
    .split(/\s+/)
    .filter(Boolean)
    .slice(-2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('');

  const primaryEmergency = emergencyQuery.data?.items?.[0];

  const headerRight = (
    <div className="patient-header-actions">
      <StatusBadge
        label={`Thông báo (${unreadCount})`}
        tone={unreadCount > 0 ? 'warning' : 'neutral'}
      />
      <RealtimeConnectionBadge status={realtimeStatus} lastSyncAt={lastSyncAt} />
      <Button variant="outline" size="sm" onClick={() => void handleLogout()}>
        Đăng xuất
      </Button>
    </div>
  );

  return (
    <PatientShell navItems={navItems} headerRight={headerRight}>
      <PageHeader
        title="Hồ sơ cá nhân"
        subtitle="Quản lý thông tin hành chính, liên hệ, địa chỉ và người liên hệ khẩn cấp"
        breadcrumbs={[
          { label: 'Tài khoản bệnh nhân', href: '/patient/dashboard' },
          { label: 'Hồ sơ' },
        ]}
      />

      {feedback && (
        <div className="auth-card__alert">
          <Alert tone={feedback.tone}>{feedback.text}</Alert>
        </div>
      )}

      <div className="profile-layout">
        <aside className="profile-sidebar">
          <div className="profile-overview-card">
            <span className="profile-avatar" aria-hidden="true">
              {initials || 'BN'}
            </span>
            <h2 className="profile-overview-card__name">
              {profile?.fullName ?? user.fullName}
            </h2>
            <StatusBadge label="Bệnh nhân" tone="info" />

            <div className="profile-vertical-tabs" role="tablist" aria-label="Phân mục hồ sơ">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'profile'}
                className={`profile-vertical-tab ${activeTab === 'profile' ? 'profile-vertical-tab--active' : ''}`.trim()}
                onClick={() => setActiveTab('profile')}
              >
                Hồ sơ hành chính
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'contacts'}
                className={`profile-vertical-tab ${activeTab === 'contacts' ? 'profile-vertical-tab--active' : ''}`.trim()}
                onClick={() => setActiveTab('contacts')}
              >
                Thông tin liên hệ
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'addresses'}
                className={`profile-vertical-tab ${activeTab === 'addresses' ? 'profile-vertical-tab--active' : ''}`.trim()}
                onClick={() => setActiveTab('addresses')}
              >
                Địa chỉ
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'emergency'}
                className={`profile-vertical-tab ${activeTab === 'emergency' ? 'profile-vertical-tab--active' : ''}`.trim()}
                onClick={() => setActiveTab('emergency')}
              >
                Liên hệ khẩn cấp
              </button>
            </div>
          </div>

          <div className="profile-security-card">
            <span className="profile-security-card__title">Tiêu chuẩn bảo mật y tế</span>
            Dữ liệu cá nhân và liên hệ được bảo vệ theo phạm vi quyền SELF, chỉ bạn và nhân sự
            được phân công mới có quyền truy cập.
          </div>
        </aside>

        <div>
          {activeTab === 'profile' && (
            <section className="patient-panel" role="tabpanel" aria-label="Hồ sơ hành chính">
              {meQuery.isLoading && <Skeleton height="160px" />}
              {meQuery.isError && (
                <ErrorState
                  title="Không thể tải hồ sơ cá nhân"
                  onRetry={() => void meQuery.refetch()}
                />
              )}
              {profile && (
                <form className="auth-form" onSubmit={handleProfileSubmit} noValidate>
                  <div className="patient-profile-readonly">
                    <span>
                      Mã bệnh nhân: <strong>{profile.patientCode}</strong>
                    </span>
                    <span>
                      Trạng thái:{' '}
                      <StatusBadge
                        label={profile.status === 'INACTIVE' ? 'Ngừng hoạt động' : 'Đang hoạt động'}
                        tone={profile.status === 'INACTIVE' ? 'neutral' : 'success'}
                      />
                    </span>
                  </div>

                  <div className="profile-form-grid">
                    <FormField id="profile-fullName" label="Họ và tên" required>
                      <Input
                        id="profile-fullName"
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                      />
                    </FormField>

                    <FormField id="profile-dob" label="Ngày sinh">
                      <DatePicker
                        id="profile-dob"
                        value={dateOfBirth}
                        onChange={(e) => setDateOfBirth(e.target.value)}
                      />
                    </FormField>

                    <FormField id="profile-gender" label="Giới tính">
                      <Select
                        id="profile-gender"
                        value={gender}
                        onChange={(e) => setGender(e.target.value as 'MALE' | 'FEMALE' | 'OTHER')}
                        options={[
                          { value: 'MALE', label: 'Nam' },
                          { value: 'FEMALE', label: 'Nữ' },
                          { value: 'OTHER', label: 'Khác' },
                        ]}
                      />
                    </FormField>

                    <FormField id="profile-phone" label="Số điện thoại chính">
                      <Input
                        id="profile-phone"
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                      />
                    </FormField>
                  </div>

                  {primaryEmergency && (
                    <div className="profile-emergency-preview">
                      <div>
                        <span className="patient-list-item__title">
                          Người liên hệ khẩn cấp: {primaryEmergency.fullName}
                        </span>
                        <p className="patient-list-item__meta">
                          {primaryEmergency.relationship} · {primaryEmergency.phone}
                        </p>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setActiveTab('emergency')}
                      >
                        Thay đổi
                      </Button>
                    </div>
                  )}

                  <div className="profile-form-footer">
                    <Button type="button" variant="outline" onClick={handleResetProfile}>
                      Hủy thay đổi
                    </Button>
                    <Button type="submit" loading={updateProfileMutation.isPending}>
                      Lưu hồ sơ
                    </Button>
                  </div>
                </form>
              )}
            </section>
          )}

      {activeTab === 'contacts' && (
        <section className="patient-panel" role="tabpanel" aria-label="Thông tin liên hệ">
          <form className="patient-inline-form" onSubmit={handleContactSubmit} noValidate>
            <FormField id="contact-type" label="Loại">
              <Select
                id="contact-type"
                value={contactType}
                onChange={(e) => setContactType(e.target.value as 'PHONE' | 'EMAIL')}
                options={[
                  { value: 'PHONE', label: 'Số điện thoại' },
                  { value: 'EMAIL', label: 'Email' },
                ]}
              />
            </FormField>
            <FormField id="contact-value" label="Giá trị" required>
              <Input
                id="contact-value"
                placeholder="090... hoặc email@..."
                value={contactValue}
                onChange={(e) => setContactValue(e.target.value)}
              />
            </FormField>
            <FormField id="contact-label" label="Nhãn">
              <Input
                id="contact-label"
                placeholder="Ví dụ: Số cá nhân"
                value={contactLabel}
                onChange={(e) => setContactLabel(e.target.value)}
              />
            </FormField>
            <div className="patient-inline-form__actions">
              <label className="patient-checkbox-label">
                <input
                  type="checkbox"
                  checked={contactPrimary}
                  onChange={(e) => setContactPrimary(e.target.checked)}
                />
                Đặt làm liên hệ chính
              </label>
              <Button type="submit" size="sm" loading={createContactMutation.isPending}>
                Thêm liên hệ
              </Button>
            </div>
          </form>

          {contactsQuery.isLoading && <Skeleton height="100px" />}
          {contactsQuery.isError && (
            <ErrorState
              title="Không thể tải danh sách liên hệ"
              onRetry={() => void contactsQuery.refetch()}
            />
          )}
          {contactsQuery.isSuccess && contactsQuery.data.items.length === 0 && (
            <EmptyState title="Chưa có thông tin liên hệ nào" />
          )}
          {contactsQuery.isSuccess && contactsQuery.data.items.length > 0 && (
            <ul className="patient-list">
              {contactsQuery.data.items.map((c) => (
                <li key={c.id} className="patient-list-item">
                  <div className="patient-list-item__row">
                    <div>
                      <span className="patient-list-item__title">{c.value}</span>
                      <p className="patient-list-item__meta">
                        {c.type === 'PHONE' ? 'Điện thoại' : 'Email'}
                        {c.label ? ` · ${c.label}` : ''}
                      </p>
                    </div>
                    <div className="patient-item-actions">
                      {c.isPrimary ? (
                        <StatusBadge label="Chính" tone="success" />
                      ) : (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setContactPrimaryMutation.mutate(c.id)}
                        >
                          Đặt chính
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          setConfirmDelete({ kind: 'contact', id: c.id, label: c.value })
                        }
                      >
                        Xóa
                      </Button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {activeTab === 'addresses' && (
        <section className="patient-panel" role="tabpanel" aria-label="Địa chỉ">
          <form className="patient-inline-form" onSubmit={handleAddressSubmit} noValidate>
            <FormField id="addr-line1" label="Số nhà, đường" required>
              <Input
                id="addr-line1"
                value={addrLine1}
                onChange={(e) => setAddrLine1(e.target.value)}
              />
            </FormField>
            <FormField id="addr-district" label="Quận / Huyện">
              <Input
                id="addr-district"
                value={addrDistrict}
                onChange={(e) => setAddrDistrict(e.target.value)}
              />
            </FormField>
            <FormField id="addr-city" label="Tỉnh / Thành phố" required>
              <Input
                id="addr-city"
                value={addrCity}
                onChange={(e) => setAddrCity(e.target.value)}
              />
            </FormField>
            <div className="patient-inline-form__actions">
              <label className="patient-checkbox-label">
                <input
                  type="checkbox"
                  checked={addrPrimary}
                  onChange={(e) => setAddrPrimary(e.target.checked)}
                />
                Đặt làm địa chỉ mặc định
              </label>
              <Button type="submit" size="sm" loading={createAddressMutation.isPending}>
                Thêm địa chỉ
              </Button>
            </div>
          </form>

          {addressesQuery.isLoading && <Skeleton height="100px" />}
          {addressesQuery.isError && (
            <ErrorState
              title="Không thể tải danh sách địa chỉ"
              onRetry={() => void addressesQuery.refetch()}
            />
          )}
          {addressesQuery.isSuccess && addressesQuery.data.items.length === 0 && (
            <EmptyState title="Chưa có địa chỉ nào" />
          )}
          {addressesQuery.isSuccess && addressesQuery.data.items.length > 0 && (
            <ul className="patient-list">
              {addressesQuery.data.items.map((a) => (
                <li key={a.id} className="patient-list-item">
                  <div className="patient-list-item__row">
                    <div>
                      <span className="patient-list-item__title">{a.line1}</span>
                      <p className="patient-list-item__meta">
                        {[a.ward, a.district, a.city].filter(Boolean).join(', ')}
                      </p>
                    </div>
                    <div className="patient-item-actions">
                      {a.isPrimary ? (
                        <StatusBadge label="Mặc định" tone="success" />
                      ) : (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setAddressPrimaryMutation.mutate(a.id)}
                        >
                          Đặt mặc định
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          setConfirmDelete({ kind: 'address', id: a.id, label: a.line1 })
                        }
                      >
                        Xóa
                      </Button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {activeTab === 'emergency' && (
        <section className="patient-panel" role="tabpanel" aria-label="Liên hệ khẩn cấp">
          <form className="patient-inline-form" onSubmit={handleEmergencySubmit} noValidate>
            <FormField id="emg-name" label="Họ và tên" required>
              <Input
                id="emg-name"
                value={emgName}
                onChange={(e) => setEmgName(e.target.value)}
              />
            </FormField>
            <FormField id="emg-rel" label="Quan hệ" required>
              <Input
                id="emg-rel"
                placeholder="Vợ/Chồng, Bố/Mẹ..."
                value={emgRel}
                onChange={(e) => setEmgRel(e.target.value)}
              />
            </FormField>
            <FormField id="emg-phone" label="Số điện thoại" required>
              <Input
                id="emg-phone"
                value={emgPhone}
                onChange={(e) => setEmgPhone(e.target.value)}
              />
            </FormField>
            <div className="patient-inline-form__actions">
              <span />
              <Button type="submit" size="sm" loading={createEmergencyMutation.isPending}>
                Thêm người liên hệ
              </Button>
            </div>
          </form>

          {emergencyQuery.isLoading && <Skeleton height="100px" />}
          {emergencyQuery.isError && (
            <ErrorState
              title="Không thể tải liên hệ khẩn cấp"
              onRetry={() => void emergencyQuery.refetch()}
            />
          )}
          {emergencyQuery.isSuccess && emergencyQuery.data.items.length === 0 && (
            <EmptyState title="Chưa có người liên hệ khẩn cấp" />
          )}
          {emergencyQuery.isSuccess && emergencyQuery.data.items.length > 0 && (
            <ul className="patient-list">
              {emergencyQuery.data.items.map((e) => (
                <li key={e.id} className="patient-list-item">
                  <div className="patient-list-item__row">
                    <div>
                      <span className="patient-list-item__title">{e.fullName}</span>
                      <p className="patient-list-item__meta">
                        {e.relationship} · {e.phone}
                      </p>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        setConfirmDelete({ kind: 'emergency', id: e.id, label: e.fullName })
                      }
                    >
                      Xóa
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
        </div>
      </div>

      <Modal
        open={Boolean(confirmDelete)}
        title="Xác nhận xóa"
        onClose={() => setConfirmDelete(null)}
        footer={
          <>
            <Button variant="outline" onClick={() => setConfirmDelete(null)}>
              Hủy
            </Button>
            <Button onClick={handleConfirmDelete}>Xác nhận xóa</Button>
          </>
        }
      >
        <p>
          Bạn có chắc muốn xóa <strong>{confirmDelete?.label}</strong>?
        </p>
      </Modal>
    </PatientShell>
  );
}
