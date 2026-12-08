import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError } from '@/api/errors';
import { clinicalApi } from '@/api/endpoints/clinical';
import type { TestCatalogItem, TestOrderItem, TestResult } from '@/api/types';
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
  Skeleton,
  StaffShell,
  StatusBadge,
  type BadgeTone,
} from '@/components';
import { useAuth } from '@/features/auth/AuthContext';
import { getNavItemsForRole, getStaffRoleLabel } from '@/features/auth/roles';
import { useRealtime } from '@/features/realtime/RealtimeContext';
import { generateUuid } from '@/lib/correlation';
import { usePageMeta } from '@/lib/seo';
import '../patient/PatientPages.css';

const ITEM_STATUS_META: Record<TestOrderItem['status'], { label: string; tone: BadgeTone }> = {
  REQUESTED: { label: 'ORDERED', tone: 'info' },
  IN_PROGRESS: { label: 'IN_PROGRESS', tone: 'warning' },
  COMPLETED: { label: 'COMPLETED', tone: 'success' },
  CANCELLED: { label: 'CANCELLED', tone: 'neutral' },
};

export function DoctorDiagnosticsPage() {
  usePageMeta(
    'Chỉ định & kết quả xét nghiệm',
    'Bác sĩ chỉ định xét nghiệm từ danh mục, nhập và xác minh kết quả xét nghiệm.',
  );

  const { user, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const { encounterId: paramEncounterId } = useParams<{ encounterId?: string }>();
  const [searchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const { status: realtimeStatus, lastSyncAt } = useRealtime();

  const [catalogSearch, setCatalogSearch] = useState('');
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);

  // Result form state
  const [resultValue, setResultValue] = useState('');
  const [resultUnit, setResultUnit] = useState('');
  const [resultSummary, setResultSummary] = useState('');
  const [newFileName, setNewFileName] = useState('');
  const [verifyOpen, setVerifyOpen] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'danger'; text: string } | null>(
    null,
  );

  // Load assigned encounters to resolve active encounter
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

  const catalogQuery = useQuery({
    queryKey: ['clinical', 'test-catalog', catalogSearch],
    queryFn: () => clinicalApi.listTestCatalog({ keyword: catalogSearch.trim() || undefined }),
    enabled: Boolean(user),
  });

  const ordersQuery = useQuery({
    queryKey: ['clinical', 'test-orders', activeEncounterId],
    queryFn: () => clinicalApi.listEncounterTestOrders(activeEncounterId),
    enabled: Boolean(activeEncounterId && encounterQuery.isSuccess),
  });

  const orders = useMemo(() => ordersQuery.data ?? [], [ordersQuery.data]);

  useEffect(() => {
    if (orders.length > 0 && (!selectedOrderId || !orders.some((o) => o.testOrderId === selectedOrderId))) {
      setSelectedOrderId(orders[0]!.testOrderId);
    }
  }, [orders, selectedOrderId]);

  const activeOrderId = selectedOrderId ?? orders[0]?.testOrderId ?? '';

  const orderItemsQuery = useQuery({
    queryKey: ['clinical', 'test-order-items', activeOrderId],
    queryFn: () => clinicalApi.listTestOrderItems(activeOrderId),
    enabled: Boolean(activeOrderId),
  });

  const items = useMemo(() => orderItemsQuery.data ?? [], [orderItemsQuery.data]);

  useEffect(() => {
    if (items.length > 0 && (!selectedItemId || !items.some((i) => i.testOrderItemId === selectedItemId))) {
      const preferred = items.find((i) => i.status === 'IN_PROGRESS') ?? items[0]!;
      setSelectedItemId(preferred.testOrderItemId);
    }
  }, [items, selectedItemId]);

  const selectedItem = useMemo(
    () => items.find((i) => i.testOrderItemId === selectedItemId) ?? null,
    [items, selectedItemId],
  );

  const resultsQuery = useQuery({
    queryKey: ['clinical', 'test-results', selectedItem?.testOrderItemId],
    queryFn: () => clinicalApi.listTestResults(selectedItem!.testOrderItemId),
    enabled: Boolean(selectedItem?.testOrderItemId),
  });

  const activeResult: TestResult | null = useMemo(
    () => resultsQuery.data?.[0] ?? null,
    [resultsQuery.data],
  );

  const filesQuery = useQuery({
    queryKey: ['clinical', 'diagnostic-files', activeResult?.testResultId],
    queryFn: () => clinicalApi.listDiagnosticFiles(activeResult!.testResultId),
    enabled: Boolean(activeResult?.testResultId),
  });

  useEffect(() => {
    if (activeResult) {
      setResultValue(
        activeResult.resultData?.value !== undefined ? String(activeResult.resultData.value) : '',
      );
      setResultUnit(activeResult.resultData?.unit ?? selectedItem?.unitSnapshot ?? '');
      setResultSummary(activeResult.resultSummary ?? '');
    } else if (selectedItem) {
      setResultValue('');
      setResultUnit(selectedItem.unitSnapshot ?? '');
      setResultSummary('');
    }
  }, [activeResult, selectedItem]);

  const isVerified = Boolean(
    activeResult?.verifiedAt || activeResult?.resultStatus === 'FINAL',
  );

  const addTestMutation = useMutation({
    mutationFn: async (cat: TestCatalogItem) => {
      let targetOrderId = activeOrderId;
      if (!targetOrderId) {
        const order = await clinicalApi.createEncounterTestOrder(
          activeEncounterId,
          { clinicalIndication: 'Chỉ định cận lâm sàng tại phòng khám' },
          generateUuid(),
        );
        targetOrderId = order.testOrderId;
        setSelectedOrderId(targetOrderId);
      }
      const createdItem = await clinicalApi.createTestOrderItem(
        targetOrderId,
        { testCatalogId: cat.testCatalogId },
        generateUuid(),
      );
      return createdItem;
    },
    onSuccess: (createdItem) => {
      setSelectedItemId(createdItem.testOrderItemId);
      setFeedback({
        tone: 'success',
        text: `Đã thêm chỉ định ${createdItem.testNameSnapshot} (${createdItem.testCodeSnapshot ?? ''}).`,
      });
      void queryClient.invalidateQueries({ queryKey: ['clinical', 'test-orders', activeEncounterId] });
      void queryClient.invalidateQueries({ queryKey: ['clinical', 'test-order-items'] });
    },
    onError: (err) => {
      setFeedback({
        tone: 'danger',
        text: err instanceof ApiError ? err.message : 'Không thể thêm chỉ định xét nghiệm.',
      });
    },
  });

  const saveResultMutation = useMutation({
    mutationFn: () => {
      const payloadData = {
        value: resultValue.trim(),
        unit: resultUnit.trim() || undefined,
        referenceRange: selectedItem?.referenceRangeSnapshot,
      };
      if (activeResult) {
        return clinicalApi.updateTestResult(activeResult.testResultId, {
          resultSummary: resultSummary.trim() || undefined,
          resultData: payloadData,
        });
      }
      return clinicalApi.createTestResult(
        selectedItem!.testOrderItemId,
        {
          resultStatus: 'PRELIMINARY',
          resultSummary: resultSummary.trim() || undefined,
          resultData: payloadData,
        },
        generateUuid(),
      );
    },
    onSuccess: () => {
      setFeedback({ tone: 'success', text: 'Đã lưu kết quả xét nghiệm (chờ xác minh).' });
      void queryClient.invalidateQueries({ queryKey: ['clinical', 'test-results'] });
      void queryClient.invalidateQueries({ queryKey: ['clinical', 'test-order-items'] });
    },
    onError: (err) => {
      setFeedback({
        tone: 'danger',
        text: err instanceof ApiError ? err.message : 'Không thể lưu kết quả xét nghiệm.',
      });
    },
  });

  const verifyResultMutation = useMutation({
    mutationFn: () =>
      clinicalApi.verifyTestResult(
        activeResult!.testResultId,
        { confirm: true },
        generateUuid(),
      ),
    onSuccess: () => {
      setVerifyOpen(false);
      setFeedback({
        tone: 'success',
        text: 'Đã xác minh kết quả xét nghiệm (FINAL). Kết quả đã khóa chỉnh sửa.',
      });
      void queryClient.invalidateQueries({ queryKey: ['clinical', 'test-results'] });
      void queryClient.invalidateQueries({ queryKey: ['clinical', 'test-order-items'] });
    },
    onError: (err) => {
      setVerifyOpen(false);
      setFeedback({
        tone: 'danger',
        text: err instanceof ApiError ? err.message : 'Không thể xác minh kết quả.',
      });
    },
  });

  const attachFileMutation = useMutation({
    mutationFn: () =>
      clinicalApi.createDiagnosticFile(
        activeResult!.testResultId,
        {
          fileName: newFileName.trim(),
          contentType: 'application/pdf',
          sizeBytes: 102400,
        },
        generateUuid(),
      ),
    onSuccess: () => {
      setNewFileName('');
      setFeedback({ tone: 'success', text: 'Đã đính kèm tệp kết quả.' });
      void queryClient.invalidateQueries({
        queryKey: ['clinical', 'diagnostic-files', activeResult?.testResultId],
      });
    },
    onError: (err) => {
      setFeedback({
        tone: 'danger',
        text: err instanceof ApiError ? err.message : 'Không thể đính kèm tệp.',
      });
    },
  });

  const handleSaveResult = (e: FormEvent) => {
    e.preventDefault();
    if (isVerified) {
      setFeedback({ tone: 'danger', text: 'Kết quả đã được xác minh, không thể chỉnh sửa.' });
      return;
    }
    if (!resultValue.trim()) {
      setFeedback({ tone: 'danger', text: 'Vui lòng nhập chỉ số / kết quả xét nghiệm.' });
      return;
    }
    saveResultMutation.mutate();
  };

  const handleAttachFile = () => {
    if (!activeResult) return;
    if (!newFileName.trim()) {
      setFeedback({ tone: 'danger', text: 'Vui lòng nhập tên tệp đính kèm.' });
      return;
    }
    attachFileMutation.mutate();
  };

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  const navItems = user ? getNavItemsForRole(user, location.pathname) : [];
  const encounter = encounterQuery.data;

  return (
    <StaffShell
      roleLabel={user ? getStaffRoleLabel(user) : 'Bác sĩ'}
      pageTitle="Chỉ định & kết quả xét nghiệm"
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
        title="Chỉ định và kết quả xét nghiệm"
        subtitle="Kết quả nhập bởi nhân sự / hệ thống được cấp quyền"
        breadcrumbs={[
          { label: 'Clinical', href: '/doctor/queue' },
          { label: 'Chỉ định & kết quả xét nghiệm' },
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
          title="Không thể truy cập chỉ định xét nghiệm"
          description={
            encounterQuery.error instanceof ApiError
              ? encounterQuery.error.message
              : 'Chỉ bác sĩ được phân công mới có quyền thao tác chỉ định.'
          }
          onRetry={() => void encounterQuery.refetch()}
        />
      )}

      {!activeEncounterId && !encountersQuery.isLoading && (
        <EmptyState title="Chưa chọn lần khám" description="Vui lòng mở một encounter được phân công." />
      )}

      {encounter && (
        <div className="appointments-split">
          {/* Cột trái: Danh mục xét nghiệm */}
          <section className="patient-panel" aria-label="Danh mục xét nghiệm">
            <div className="reception-section-head">
              <h2 className="patient-panel__title">Danh mục xét nghiệm</h2>
              <span className="public-card__code">Khoản mục LIS</span>
            </div>

            <div className="reception-search-bar">
              <div className="reception-search-bar__input">
                <Input
                  aria-label="Tìm tên xét nghiệm hoặc mã"
                  placeholder="Tìm tên xét nghiệm hoặc mã..."
                  value={catalogSearch}
                  onChange={(e) => setCatalogSearch(e.target.value)}
                />
              </div>
            </div>

            {catalogQuery.isLoading && <Skeleton height="180px" />}

            {catalogQuery.isSuccess && (catalogQuery.data?.length ?? 0) === 0 && (
              <EmptyState title="Không tìm thấy xét nghiệm phù hợp" />
            )}

            <div className="doctor-leaves-list" aria-label="Danh sách danh mục xét nghiệm">
              {(catalogQuery.data ?? []).map((cat) => (
                <div key={cat.testCatalogId} className="reception-availability-card">
                  <div className="reception-availability-card__top">
                    <div>
                      <strong>{cat.testName}</strong>
                      <div className="public-card__meta">
                        {cat.testCode} • {cat.category} • {cat.estimatedMinutes ?? 30} phút •{' '}
                        {cat.priceAmount.toLocaleString('vi-VN')} đ
                      </div>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={addTestMutation.isPending}
                      onClick={() => addTestMutation.mutate(cat)}
                    >
                      + Thêm
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Cột phải: Danh sách chỉ định + Kết quả xét nghiệm */}
          <div className="doctor-diag-right-col">
            <section className="patient-panel" aria-label="Danh sách chỉ định">
              <div className="reception-section-head">
                <div className="doctor-schedules-week-nav">
                  <h2 className="patient-panel__title">Danh sách chỉ định</h2>
                  <StatusBadge label={`${items.length} xét nghiệm`} tone="info" />
                </div>
                <span className="public-card__code">LIS Sync Ready</span>
              </div>

              {orderItemsQuery.isLoading && <Skeleton height="100px" />}

              {items.length === 0 && !orderItemsQuery.isLoading && (
                <EmptyState
                  title="Chưa có xét nghiệm nào được chỉ định"
                  description="Chọn từ Danh mục xét nghiệm bên trái để tạo chỉ định."
                />
              )}

              {items.length > 0 && (
                <div className="history-table-wrap">
                  <table className="history-table">
                    <thead>
                      <tr>
                        <th>Xét nghiệm</th>
                        <th>Trạng thái</th>
                        <th>Thao tác</th>
                      </tr>
                    </thead>
                    <tbody>
                      {items.map((item) => {
                        const meta = ITEM_STATUS_META[item.status];
                        const isSelected = item.testOrderItemId === selectedItem?.testOrderItemId;
                        return (
                          <tr
                            key={item.testOrderItemId}
                            className={isSelected ? 'reception-row--selected' : undefined}
                          >
                            <td>
                              <strong>{item.testNameSnapshot}</strong>
                              <div className="public-card__meta">{item.testCodeSnapshot ?? '—'}</div>
                            </td>
                            <td>
                              <StatusBadge label={meta.label} tone={meta.tone} />
                            </td>
                            <td>
                              <Button
                                type="button"
                                size="sm"
                                variant={isSelected ? 'primary' : 'ghost'}
                                onClick={() => setSelectedItemId(item.testOrderItemId)}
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
              )}

              <div className="auth-card__alert">
                <Alert tone="info">
                  Tích hợp LIS: Các chỉ định sẽ đồng bộ qua máy xét nghiệm / hệ thống LIS phòng khám
                  khi kích hoạt (không giả lập kết quả tự động).
                </Alert>
              </div>
            </section>

            {/* Kết quả xét nghiệm */}
            <section className="patient-panel" aria-label="Kết quả xét nghiệm">
              <div className="reception-section-head">
                <div>
                  <h2 className="patient-panel__title">Kết quả xét nghiệm</h2>
                  {selectedItem && (
                    <p className="public-card__meta">
                      Đang nhập cho: <strong>{selectedItem.testNameSnapshot}</strong> (
                      {selectedItem.testCodeSnapshot ?? '—'})
                    </p>
                  )}
                </div>
                <StatusBadge label="Bác sĩ / KTV Xét nghiệm" tone="neutral" />
              </div>

              {!selectedItem ? (
                <EmptyState title="Chọn một xét nghiệm để xem hoặc nhập kết quả" />
              ) : (
                <form className="reception-walkin-form" onSubmit={handleSaveResult}>
                  {isVerified && (
                    <Alert tone="success">
                      Kết quả đã được xác minh (FINAL), đã khóa chỉnh sửa.
                    </Alert>
                  )}

                  <div className="doctor-encounter-row-2">
                    <FormField id="diag-result-value" label="Chỉ số / kết quả">
                      <Input
                        id="diag-result-value"
                        value={resultValue}
                        disabled={isVerified}
                        onChange={(e) => setResultValue(e.target.value)}
                        placeholder="Ví dụ: 5.4"
                      />
                    </FormField>
                    <FormField
                      id="diag-result-unit"
                      label="Đơn vị"
                      hint={
                        selectedItem.referenceRangeSnapshot
                          ? `Khoảng tham chiếu chuẩn: ${selectedItem.referenceRangeSnapshot}`
                          : undefined
                      }
                    >
                      <Input
                        id="diag-result-unit"
                        value={resultUnit}
                        disabled={isVerified}
                        onChange={(e) => setResultUnit(e.target.value)}
                        placeholder="mmol/L"
                      />
                    </FormField>
                  </div>

                  <FormField id="diag-result-summary" label="Nhận xét / ghi chú">
                    <textarea
                      id="diag-result-summary"
                      className="ui-input doctor-encounter-textarea"
                      rows={3}
                      disabled={isVerified}
                      value={resultSummary}
                      onChange={(e) => setResultSummary(e.target.value)}
                      placeholder="Nhập nhận xét lâm sàng cho kết quả..."
                    />
                  </FormField>

                  {/* Tệp đính kèm */}
                  {activeResult && (
                    <div className="doctor-diag-files" aria-label="Tệp đính kèm kết quả">
                      <div className="notifications-pref-heading">Tệp đính kèm kết quả (PDF/LIS Raw)</div>
                      <div className="doctor-leaves-list">
                        {(filesQuery.data ?? []).map((file) => (
                          <div key={file.fileId} className="reception-availability-card">
                            <div className="reception-availability-card__top">
                              <span>{file.fileName}</span>
                              <span className="public-card__meta">
                                {Math.round(file.sizeBytes / 1024)} KB
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                      {!isVerified && (
                        <div className="reception-search-bar">
                          <div className="reception-search-bar__input">
                            <Input
                              aria-label="Tên tệp đính kèm"
                              placeholder="Ví dụ: KQ_XetNghiem.pdf"
                              value={newFileName}
                              onChange={(e) => setNewFileName(e.target.value)}
                            />
                          </div>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={attachFileMutation.isPending}
                            onClick={handleAttachFile}
                          >
                            + Thêm tệp
                          </Button>
                        </div>
                      )}
                    </div>
                  )}

                  <div className="reception-verify-actions">
                    <StatusBadge
                      label={isVerified ? 'Đã xác minh (FINAL)' : 'Chờ xác minh'}
                      tone={isVerified ? 'success' : 'warning'}
                    />
                    {!isVerified && (
                      <>
                        <Button
                          type="submit"
                          variant="outline"
                          disabled={saveResultMutation.isPending}
                        >
                          Lưu kết quả
                        </Button>
                        {activeResult && (
                          <Button
                            type="button"
                            disabled={verifyResultMutation.isPending}
                            onClick={() => setVerifyOpen(true)}
                          >
                            Xác minh kết quả
                          </Button>
                        )}
                      </>
                    )}
                  </div>
                </form>
              )}
            </section>
          </div>
        </div>
      )}

      {/* Modal confirm verify */}
      <Modal
        open={verifyOpen}
        onClose={() => setVerifyOpen(false)}
        title="Xác nhận xác minh kết quả xét nghiệm"
      >
        <div className="reception-modal-form">
          <Alert tone="warning">
            Sau khi xác minh (FINAL), kết quả xét nghiệm sẽ bị khóa và không thể chỉnh sửa.
          </Alert>
          <div className="reception-verify-actions">
            <Button type="button" variant="outline" onClick={() => setVerifyOpen(false)}>
              Hủy
            </Button>
            <Button
              type="button"
              disabled={verifyResultMutation.isPending}
              onClick={() => verifyResultMutation.mutate()}
            >
              Xác nhận xác minh
            </Button>
          </div>
        </div>
      </Modal>
    </StaffShell>
  );
}
