import { useEffect, useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError } from '@/api/errors';
import { notificationsApi } from '@/api/endpoints/notifications';
import type { AppNotification, UpdateNotificationPreferencesRequest } from '@/api/types';
import {
  Alert,
  Button,
  EmptyState,
  ErrorState,
  Modal,
  PageHeader,
  PatientShell,
  RealtimeConnectionBadge,
  Skeleton,
  StatusBadge,
} from '@/components';
import { useAuth } from '@/features/auth/AuthContext';
import { getNavItemsForRole } from '@/features/auth/roles';
import { useRealtime } from '@/features/realtime/RealtimeContext';
import { usePageMeta } from '@/lib/seo';
import './PatientPages.css';

type FilterTab = 'all' | 'unread' | 'read';

function mapNotificationError(err: unknown): string {
  if (err instanceof ApiError) {
    switch (err.code) {
      case 'CHANNEL_DISABLED':
        return 'Kênh nhận thông báo này đang bị vô hiệu hóa theo chính sách hệ thống.';
      case 'VALIDATION_ERROR':
        return err.message || 'Cấu hình tùy chọn nhận thông báo chưa hợp lệ.';
      case 'FORBIDDEN':
        return 'Bạn không có quyền thực hiện thao tác này.';
      default:
        return 'Không thể cập nhật thông báo. Vui lòng thử lại.';
    }
  }
  return 'Đã có lỗi kết nối. Vui lòng thử lại.';
}

export function NotificationsPage() {
  usePageMeta('Thông báo', 'Hộp thư thông báo và tùy chọn kênh nhận thông báo.');

  const { user, logout } = useAuth();
  const { status: realtimeStatus, lastSyncAt } = useRealtime();
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [filterTab, setFilterTab] = useState<FilterTab>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'danger'; text: string } | null>(
    null,
  );

  const [prefsForm, setPrefsForm] = useState<UpdateNotificationPreferencesRequest>({
    emailEnabled: true,
    smsEnabled: true,
    inAppEnabled: true,
    appointmentReminders: true,
    queueUpdates: true,
    clinicalResults: true,
  });

  const listQuery = useQuery({
    queryKey: ['notifications', 'list'],
    queryFn: () => notificationsApi.listMyNotifications({ page: 1, pageSize: 50 }),
    enabled: Boolean(user),
  });

  const detailQuery = useQuery({
    queryKey: ['notifications', 'detail', selectedId],
    queryFn: () => notificationsApi.getMyNotification(selectedId!),
    enabled: Boolean(selectedId),
  });

  const prefsQuery = useQuery({
    queryKey: ['notifications', 'preferences'],
    queryFn: () => notificationsApi.getMyPreferences(),
    enabled: Boolean(user),
  });

  useEffect(() => {
    const data = prefsQuery.data?.data;
    if (!data) return;
    setPrefsForm({
      emailEnabled: data.emailEnabled,
      smsEnabled: data.smsEnabled,
      inAppEnabled: data.inAppEnabled,
      appointmentReminders: data.appointmentReminders,
      queueUpdates: data.queueUpdates,
      clinicalResults: data.clinicalResults,
    });
  }, [prefsQuery.data]);

  const markReadMutation = useMutation({
    mutationFn: (id: string) => notificationsApi.markNotificationRead(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
  });

  const markAllReadMutation = useMutation({
    mutationFn: () => notificationsApi.markAllNotificationsRead(),
    onSuccess: () => {
      setFeedback({ tone: 'success', text: 'Đã đánh dấu tất cả thông báo là đã đọc.' });
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
    onError: (err) => setFeedback({ tone: 'danger', text: mapNotificationError(err) }),
  });

  const savePrefsMutation = useMutation({
    mutationFn: () => notificationsApi.replaceMyPreferences(prefsForm),
    onSuccess: () => {
      setFeedback({ tone: 'success', text: 'Đã lưu tùy chọn nhận thông báo.' });
      void queryClient.invalidateQueries({ queryKey: ['notifications', 'preferences'] });
    },
    onError: (err) => setFeedback({ tone: 'danger', text: mapNotificationError(err) }),
  });

  if (!user) return null;

  const navItems = getNavItemsForRole(user, location.pathname);
  const items = listQuery.data?.items ?? [];
  const unreadCount = items.filter((n) => !n.isRead).length;
  const readCount = items.length - unreadCount;

  const visibleItems = items.filter((n) => {
    if (filterTab === 'unread') return !n.isRead;
    if (filterTab === 'read') return n.isRead;
    return true;
  });

  const disabledChannels = prefsQuery.data?.data.disabledChannels ?? [];

  const handleOpenNotification = (item: AppNotification) => {
    setSelectedId(item.id);
    if (!item.isRead) {
      markReadMutation.mutate(item.id);
    }
  };

  const handlePrefsSubmit = (e: FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    savePrefsMutation.mutate();
  };

  const handleLogout = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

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
        title="Thông báo"
        subtitle="Cập nhật lịch hẹn, lượt khám và hồ sơ đã công bố theo thời gian thực"
        breadcrumbs={[
          { label: 'Trang chủ', href: '/patient/dashboard' },
          { label: 'Thông báo' },
        ]}
      />

      {feedback && (
        <div className="auth-card__alert">
          <Alert tone={feedback.tone}>{feedback.text}</Alert>
        </div>
      )}

      <div className="notifications-layout">
        {/* Cột trái (8 cột): Hộp thư thông báo */}
        <section className="patient-panel" aria-labelledby="inbox-title">
          <div className="notifications-inbox-header">
            <div>
              <h2 id="inbox-title" className="patient-panel__title">
                Hộp thư thông báo
              </h2>
              <div className="appointments-tabs" role="tablist" aria-label="Lọc thông báo">
                <button
                  type="button"
                  role="tab"
                  aria-selected={filterTab === 'all'}
                  className={`appointments-tab ${filterTab === 'all' ? 'appointments-tab--active' : ''}`.trim()}
                  onClick={() => setFilterTab('all')}
                >
                  Tất cả ({items.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={filterTab === 'unread'}
                  className={`appointments-tab ${filterTab === 'unread' ? 'appointments-tab--active' : ''}`.trim()}
                  onClick={() => setFilterTab('unread')}
                >
                  Chưa đọc ({unreadCount})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={filterTab === 'read'}
                  className={`appointments-tab ${filterTab === 'read' ? 'appointments-tab--active' : ''}`.trim()}
                  onClick={() => setFilterTab('read')}
                >
                  Đã đọc ({readCount})
                </button>
              </div>
            </div>

            <Button
              size="sm"
              variant="outline"
              disabled={unreadCount === 0 || markAllReadMutation.isPending}
              loading={markAllReadMutation.isPending}
              onClick={() => markAllReadMutation.mutate()}
            >
              Đánh dấu tất cả đã đọc
            </Button>
          </div>

          {listQuery.isLoading && <Skeleton height="160px" />}
          {listQuery.isError && (
            <ErrorState
              title="Không thể tải thông báo"
              onRetry={() => void listQuery.refetch()}
            />
          )}
          {listQuery.isSuccess && visibleItems.length === 0 && (
            <EmptyState
              title="Không có thông báo nào"
              description={
                filterTab === 'unread'
                  ? 'Bạn đã đọc hết toàn bộ thông báo.'
                  : 'Các cập nhật về lịch hẹn và kết quả khám sẽ hiển thị tại đây.'
              }
            />
          )}
          {listQuery.isSuccess && visibleItems.length > 0 && (
            <ul className="patient-list">
              {visibleItems.map((item) => (
                <li
                  key={item.id}
                  className={`patient-list-item ${!item.isRead ? 'patient-list-item--unread' : ''}`.trim()}
                >
                  <button
                    type="button"
                    className="notifications-item-btn"
                    onClick={() => handleOpenNotification(item)}
                  >
                    <div className="dashboard-notif-row">
                      <span className="dashboard-notif-icon" aria-hidden="true">
                        !
                      </span>
                      <div className="notifications-item-content">
                        <div className="patient-list-item__row">
                          <span className="patient-list-item__title">{item.title}</span>
                          {!item.isRead && <StatusBadge label="Mới" tone="info" />}
                        </div>
                        <p className="patient-list-item__meta">{item.message}</p>
                      </div>
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Cột phải (4 cột): Tùy chọn nhận thông báo */}
        <section className="patient-panel" aria-labelledby="preferences-title">
          <h2 id="preferences-title" className="patient-panel__title">
            Tùy chọn nhận thông báo
          </h2>
          <p className="patient-list-item__meta">Cấu hình kênh và loại thông báo gửi tới bạn</p>

          {prefsQuery.isLoading && <Skeleton height="160px" />}
          {prefsQuery.isError && (
            <ErrorState
              title="Không thể tải tùy chọn thông báo"
              onRetry={() => void prefsQuery.refetch()}
            />
          )}
          {prefsQuery.isSuccess && (
            <form className="auth-form" onSubmit={handlePrefsSubmit}>
              <div className="notifications-pref-group">
                <h3 className="notifications-pref-heading">Kênh nhận</h3>

                <label className="notifications-pref-row">
                  <span>Email</span>
                  <input
                    type="checkbox"
                    aria-label="Kênh Email"
                    disabled={disabledChannels.includes('EMAIL')}
                    checked={prefsForm.emailEnabled}
                    onChange={(e) =>
                      setPrefsForm((prev) => ({ ...prev, emailEnabled: e.target.checked }))
                    }
                  />
                </label>

                <label className="notifications-pref-row">
                  <span>SMS</span>
                  <input
                    type="checkbox"
                    aria-label="Kênh SMS"
                    disabled={disabledChannels.includes('SMS')}
                    checked={prefsForm.smsEnabled}
                    onChange={(e) =>
                      setPrefsForm((prev) => ({ ...prev, smsEnabled: e.target.checked }))
                    }
                  />
                </label>

                <label className="notifications-pref-row">
                  <span>Thông báo trong ứng dụng</span>
                  <input
                    type="checkbox"
                    aria-label="Kênh trong ứng dụng"
                    disabled={disabledChannels.includes('IN_APP')}
                    checked={prefsForm.inAppEnabled}
                    onChange={(e) =>
                      setPrefsForm((prev) => ({ ...prev, inAppEnabled: e.target.checked }))
                    }
                  />
                </label>
              </div>

              <hr className="notifications-pref-divider" />

              <div className="notifications-pref-group">
                <h3 className="notifications-pref-heading">Loại thông báo</h3>

                <label className="notifications-pref-row">
                  <span>Nhắc lịch hẹn</span>
                  <input
                    type="checkbox"
                    checked={prefsForm.appointmentReminders}
                    onChange={(e) =>
                      setPrefsForm((prev) => ({ ...prev, appointmentReminders: e.target.checked }))
                    }
                  />
                </label>

                <label className="notifications-pref-row">
                  <span>Cập nhật hàng đợi</span>
                  <input
                    type="checkbox"
                    checked={prefsForm.queueUpdates}
                    onChange={(e) =>
                      setPrefsForm((prev) => ({ ...prev, queueUpdates: e.target.checked }))
                    }
                  />
                </label>

                <label className="notifications-pref-row">
                  <span>Kết quả khám</span>
                  <input
                    type="checkbox"
                    checked={prefsForm.clinicalResults}
                    onChange={(e) =>
                      setPrefsForm((prev) => ({ ...prev, clinicalResults: e.target.checked }))
                    }
                  />
                </label>
              </div>

              <Button type="submit" loading={savePrefsMutation.isPending}>
                Lưu tùy chọn
              </Button>
            </form>
          )}
        </section>
      </div>

      <Modal
        open={Boolean(selectedId)}
        title={detailQuery.data?.data.title ?? 'Chi tiết thông báo'}
        onClose={() => setSelectedId(null)}
        footer={
          <Button variant="outline" onClick={() => setSelectedId(null)}>
            Đóng
          </Button>
        }
      >
        {detailQuery.isLoading && <Skeleton height="80px" />}
        {detailQuery.data?.data && (
          <div className="patient-modal-details">
            <p>{detailQuery.data.data.message}</p>
            <p className="patient-list-item__meta">
              Thời gian: {new Date(detailQuery.data.data.createdAt).toLocaleString('vi-VN')}
            </p>
          </div>
        )}
      </Modal>
    </PatientShell>
  );
}
