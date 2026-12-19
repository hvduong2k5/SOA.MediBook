import { useEncounterSelection } from './useEncounterSelection';
import { useEffect, useMemo, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError } from '@/api/errors';
import { clinicalApi } from '@/api/endpoints/clinical';
import type {
  CreateTestResultRequest,
  TestCatalogItem,
  TestOrderItem,
  TestResult,
} from '@/api/types';
import {
  Alert,
  AttachmentField,
  Button,
  ConfirmModal,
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
  type BadgeTone,
} from '@/components';
import { useAuth } from '@/features/auth/AuthContext';
import { getNavItemsForRole, getStaffRoleLabel } from '@/features/auth/roles';
import { useRealtime } from '@/features/realtime/RealtimeContext';
import { generateUuid } from '@/lib/correlation';
import { usePageMeta } from '@/lib/seo';
import '../patient/PatientPages.css';
import './DoctorDiagnosticsPage.css';

const ITEM_STATUS_META: Record<TestOrderItem['status'], { label: string; tone: BadgeTone }> = {
  REQUESTED: { label: 'ORDERED', tone: 'info' },
  IN_PROGRESS: { label: 'IN_PROGRESS', tone: 'warning' },
  COMPLETED: { label: 'COMPLETED', tone: 'success' },
  CANCELLED: { label: 'CANCELLED', tone: 'neutral' },
};

type ResultFlag = NonNullable<TestResult['resultData']['flag']>;

function formatDateOnlyVi(iso?: string): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

export function DoctorDiagnosticsPage() {
  const selection = useEncounterSelection();
  return <DoctorDiagnosticsForm key={selection.activeEncounterId} {...selection} />;
}

function DoctorDiagnosticsForm({
  activeEncounterId, assignedEncounters, encountersQuery,
}: ReturnType<typeof useEncounterSelection>) {
  usePageMeta(
    'Chỉ định & kết quả xét nghiệm',
    'Bác sĩ chỉ định xét nghiệm từ danh mục, nhập và xác minh kết quả xét nghiệm.',
  );

  const { user, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { status: realtimeStatus, lastSyncAt } = useRealtime();

  const [catalogSearch, setCatalogSearch] = useState('');
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);

  // Result form state
  const [resultValue, setResultValue] = useState('');
  const [resultUnit, setResultUnit] = useState('');
  const [resultReferenceRange, setResultReferenceRange] = useState('');
  const [resultFlag, setResultFlag] = useState<ResultFlag | ''>('');
  const [resultSummary, setResultSummary] = useState('');
  const [storedFile, setStoredFile] = useState<File | null>(null);
  const [objectStorageKey, setObjectStorageKey] = useState('');
  const [verifyOpen, setVerifyOpen] = useState(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'danger'; text: string } | null>(
    null,
  );

  // Load assigned encounters to resolve active encounter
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
  const orderById = useMemo(
    () => new Map(orders.map((order) => [order.testOrderId, order])),
    [orders],
  );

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
      setResultReferenceRange(
        activeResult.resultData?.referenceRange ?? selectedItem?.referenceRangeSnapshot ?? '',
      );
      setResultFlag(activeResult.resultData?.flag ?? '');
      setResultSummary(activeResult.resultSummary ?? '');
    } else if (selectedItem) {
      setResultValue('');
      setResultUnit(selectedItem.unitSnapshot ?? '');
      setResultReferenceRange(selectedItem.referenceRangeSnapshot ?? '');
      setResultFlag('');
      setResultSummary('');
    }
  }, [activeResult, selectedItem]);

  useEffect(() => {
    setObjectStorageKey('');
    setStoredFile(null);
  }, [activeResult?.testResultId]);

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

      }
      const createdItem = await clinicalApi.createTestOrderItem(
        targetOrderId,
        { testCatalogId: cat.testCatalogId },
        generateUuid(),
      );
      setSelectedOrderId(targetOrderId);
      return createdItem;
    },
    onSuccess: (createdItem) => {
      setSelectedItemId(createdItem.testOrderItemId);
      setFeedback({
        tone: 'success',
        text: `Đã thêm chỉ định ${createdItem.testNameSnapshot} (${createdItem.testCodeSnapshot ?? ''}).`,
      });
      void queryClient.invalidateQueries({ queryKey: ['clinical', 'test-orders', activeEncounterId] });
      queryClient.setQueryData<TestOrderItem[]>(['clinical', 'test-order-items', createdItem.testOrderId],
        (previous = []) => [...previous.filter((item) => item.testOrderItemId !== createdItem.testOrderItemId), createdItem]);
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
      const payloadData: CreateTestResultRequest['resultData'] = {
        value: resultValue.trim(),
        unit: resultUnit.trim() || undefined,
        referenceRange: resultReferenceRange.trim() || undefined,
        ...(resultFlag ? { flag: resultFlag } : {}),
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
      setVerifyError(null);
      setFeedback({
        tone: 'success',
        text: 'Đã xác minh kết quả xét nghiệm (FINAL). Kết quả đã khóa chỉnh sửa.',
      });
      void queryClient.invalidateQueries({ queryKey: ['clinical', 'test-results'] });
      void queryClient.invalidateQueries({ queryKey: ['clinical', 'test-order-items'] });
    },
    onError: (err) => {
      // Keep the confirmation popup open and surface the error inside it.
      setVerifyError(err instanceof ApiError ? err.message : 'Không thể xác minh kết quả.');
    },
  });

  const attachFileMutation = useMutation({
    mutationFn: () =>
      clinicalApi.createDiagnosticFile(
        activeResult!.testResultId,
        {
          fileName: storedFile!.name,
          objectStorageKey: objectStorageKey.trim(),
          contentType: storedFile!.type || 'application/dicom',
          fileSizeBytes: storedFile!.size,
        },
        generateUuid(),
      ),
    onSuccess: () => {
      setObjectStorageKey('');
      setStoredFile(null);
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
      setFeedback({ tone: 'danger', text: 'Vui lòng nhập giá trị xét nghiệm.' });
      return;
    }
    saveResultMutation.mutate();
  };

  const handleAttachFile = () => {
    if (!activeResult) return;
    if (!storedFile || !objectStorageKey.trim()) {
      setFeedback({ tone: 'danger', text: 'Chọn tệp đối chiếu và nhập khóa lưu trữ.' });
      return;
    }
    if (storedFile.size < 1 || storedFile.size > 10 * 1024 * 1024 ||
        !(['application/pdf', 'image/png', 'image/jpeg', 'application/dicom'].includes(storedFile.type) ||
          (!storedFile.type && /\.dcm$/i.test(storedFile.name)))) {
      setFeedback({ tone: 'danger', text: 'Chỉ nhận PDF, PNG, JPEG hoặc DICOM, tối đa 10 MB và không rỗng.' });
      return;
    }
    attachFileMutation.mutate();
  };

  const handleOpenVerify = () => {
    setVerifyError(null);
    setVerifyOpen(true);
  };

  const handleCloseVerify = () => {
    if (verifyResultMutation.isPending) return;
    setVerifyOpen(false);
    setVerifyError(null);
  };

  const handleEncounterChange = (nextEncounterId: string) => {
    if (!nextEncounterId || nextEncounterId === activeEncounterId) return;
    setSelectedOrderId(null);
    setSelectedItemId(null);
    setVerifyOpen(false);
    setVerifyError(null);
    setFeedback(null);
    navigate(`/doctor/encounters/${nextEncounterId}/diagnostics`);
  };

  const handleOrderRowKeyDown = (e: KeyboardEvent<HTMLTableRowElement>, itemId: string) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      setSelectedItemId(itemId);
    }
  };

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  const navItems = user ? getNavItemsForRole(user, location.pathname, activeEncounterId) : [];
  const encounter = encounterQuery.data;

  const encounterOptions = assignedEncounters.map((enc) => ({
    value: enc.id,
    label: `${enc.encounterCode ?? enc.id.slice(0, 8)} • ${enc.patientName ?? 'Bệnh nhân'} (${enc.status})`,
  }));
  if (
    activeEncounterId &&
    !assignedEncounters.some((enc) => enc.id === activeEncounterId)
  ) {
    encounterOptions.unshift({
      value: activeEncounterId,
      label: `${encounter?.encounterCode ?? activeEncounterId.slice(0, 8)} • ${encounter?.patientName ?? 'Bệnh nhân'}`,
    });
  }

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
          encounterOptions.length > 0 && (
            <div className="diag__encounter-filter">
              <FormField id="diag-encounter-select" label="Encounter được phân công">
                <Select
                  id="diag-encounter-select"
                  aria-label="Encounter được phân công"
                  value={activeEncounterId}
                  onChange={(e) => handleEncounterChange(e.target.value)}
                  options={encounterOptions}
                />
              </FormField>
            </div>
          )
        }
      />

      {feedback && (
        <div className="diag__feedback">
          <Alert tone={feedback.tone}>{feedback.text}</Alert>
        </div>
      )}

      {encounterQuery.isLoading && activeEncounterId && (
        <div className="diag__loading">
          <Skeleton height="220px" />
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
        <div className="diag__layout">
          {/* Cột trái: Danh mục xét nghiệm */}
          <section className="diag__panel" aria-label="Danh mục xét nghiệm">
            <div className="diag__panel-head">
              <h2 className="diag__panel-title">Danh mục xét nghiệm</h2>
            </div>

            <div className="diag__search">
              <Input
                aria-label="Tìm tên xét nghiệm hoặc mã"
                placeholder="Tìm tên xét nghiệm hoặc mã..."
                value={catalogSearch}
                onChange={(e) => setCatalogSearch(e.target.value)}
              />
            </div>

            {catalogQuery.isLoading && <Skeleton height="180px" />}

            {catalogQuery.isError && (
              <ErrorState
                title="Không thể tải danh mục xét nghiệm"
                description={
                  catalogQuery.error instanceof ApiError
                    ? catalogQuery.error.message
                    : 'Vui lòng thử lại sau.'
                }
                onRetry={() => void catalogQuery.refetch()}
              />
            )}

            {catalogQuery.isSuccess && (catalogQuery.data?.length ?? 0) === 0 && (
              <EmptyState title="Không tìm thấy xét nghiệm phù hợp" />
            )}

            <div className="diag__catalog-list" aria-label="Danh sách danh mục xét nghiệm">
              {(catalogQuery.data ?? []).map((cat) => (
                <div key={cat.testCatalogId} className="diag__catalog-item">
                  <div className="diag__catalog-item-main">
                    <div>
                      <strong>{cat.testName}</strong>
                      <div className="diag__meta">
                        {cat.testCode} • {cat.category} • {cat.estimatedMinutes ? `${cat.estimatedMinutes} phút` : 'Chưa có thời gian dự kiến'} •{' '}
                        {cat.priceAmount == null ? 'Chưa có giá' : `${cat.priceAmount.toLocaleString('vi-VN')} đ`}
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
          <div className="diag__right-col">
            <section className="diag__panel" aria-label="Danh sách chỉ định">
              <div className="diag__panel-head">
                <h2 className="diag__panel-title">Danh sách chỉ định</h2>
                <div className="diag__panel-head-side">
                  <StatusBadge label={`${items.length} xét nghiệm`} tone="info" />
                </div>
              </div>

              {orderItemsQuery.isLoading && <Skeleton height="100px" />}

              {ordersQuery.isError && (
                <ErrorState
                  title="Không thể tải danh sách chỉ định"
                  description={
                    ordersQuery.error instanceof ApiError
                      ? ordersQuery.error.message
                      : 'Vui lòng thử lại sau.'
                  }
                  onRetry={() => void ordersQuery.refetch()}
                />
              )}

              {items.length === 0 && !orderItemsQuery.isLoading && (
                <EmptyState
                  title="Chưa có xét nghiệm nào được chỉ định"
                  description="Chọn từ Danh mục xét nghiệm bên trái để tạo chỉ định."
                />
              )}

              {items.length > 0 && (
                <div className="diag__table-wrap">
                  <table className="diag__table">
                    <thead>
                      <tr>
                        <th>Mã</th>
                        <th>Xét nghiệm</th>
                        <th>Ngày</th>
                        <th>Trạng thái</th>
                      </tr>
                    </thead>
                    <tbody>
                      {items.map((item) => {
                        const meta = ITEM_STATUS_META[item.status];
                        const isSelected = item.testOrderItemId === selectedItem?.testOrderItemId;
                        const itemDate = formatDateOnlyVi(
                          item.createdAt ?? orderById.get(item.testOrderId)?.orderedAt,
                        );
                        return (
                          <tr
                            key={item.testOrderItemId}
                            className={`diag__row${isSelected ? ' diag__row--selected' : ''}`}
                            data-selected={isSelected || undefined}
                            tabIndex={0}
                            onClick={() => setSelectedItemId(item.testOrderItemId)}
                            onKeyDown={(e) => handleOrderRowKeyDown(e, item.testOrderItemId)}
                          >
                            <td className="diag__row-code">{item.testCodeSnapshot ?? '—'}</td>
                            <td>
                              <span className="diag__row-name">{item.testNameSnapshot}</span>
                            </td>
                            <td>{itemDate}</td>
                            <td>
                              <StatusBadge label={meta.label} tone={meta.tone} />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* Kết quả xét nghiệm */}
            <section className="diag__panel" aria-label="Kết quả xét nghiệm">
              <div className="diag__panel-head">
                <h2 className="diag__panel-title">Kết quả xét nghiệm</h2>
                {selectedItem?.testCodeSnapshot && (
                  <StatusBadge label={selectedItem.testCodeSnapshot} tone="neutral" />
                )}
              </div>

              {!selectedItem ? (
                <EmptyState title="Chọn một xét nghiệm để xem hoặc nhập kết quả" />
              ) : resultsQuery.isLoading ? (
                <Skeleton height="180px" />
              ) : (
                <form className="diag__form" onSubmit={handleSaveResult}>
                  {isVerified && (
                    <Alert tone="success">
                      Kết quả đã được xác minh (FINAL), đã khóa chỉnh sửa.
                    </Alert>
                  )}

                  {resultsQuery.isError && (
                    <Alert tone="danger">
                      {resultsQuery.error instanceof ApiError
                        ? resultsQuery.error.message
                        : 'Không thể tải kết quả xét nghiệm.'}
                    </Alert>
                  )}

                  <div className="diag__result-grid">
                    <FormField id="diag-result-value" label="Giá trị">
                      <Input
                        id="diag-result-value"
                        value={resultValue}
                        disabled={isVerified}
                        onChange={(e) => setResultValue(e.target.value)}
                        placeholder="Nhập giá trị"
                      />
                    </FormField>
                    <FormField id="diag-result-unit" label="Đơn vị">
                      <Input
                        id="diag-result-unit"
                        value={resultUnit}
                        disabled={isVerified}
                        onChange={(e) => setResultUnit(e.target.value)}
                        placeholder="Nhập đơn vị"
                      />
                    </FormField>
                    <FormField id="diag-result-reference-range" label="Khoảng tham chiếu">
                      <Input
                        id="diag-result-reference-range"
                        value={resultReferenceRange}
                        disabled={isVerified}
                        onChange={(e) => setResultReferenceRange(e.target.value)}
                        placeholder="Nhập khoảng tham chiếu"
                      />
                    </FormField>
                    <FormField id="diag-result-flag" label="Trạng thái">
                      <Select
                        id="diag-result-flag"
                        value={resultFlag}
                        disabled={isVerified}
                        onChange={(e) => setResultFlag(e.target.value as ResultFlag | '')}
                        placeholder="Chọn trạng thái"
                        options={[
                          { value: 'NORMAL', label: 'Bình thường' },
                          { value: 'HIGH', label: 'Cao' },
                          { value: 'LOW', label: 'Thấp' },
                        ]}
                      />
                    </FormField>
                  </div>

                  <FormField id="diag-result-summary" label="Nhận xét chuyên môn">
                    <textarea
                      id="diag-result-summary"
                      className="ui-input diag__textarea"
                      rows={3}
                      disabled={isVerified}
                      value={resultSummary}
                      onChange={(e) => setResultSummary(e.target.value)}
                      placeholder="Nhập nhận xét chuyên môn cho kết quả..."
                    />
                  </FormField>

                  {filesQuery.isError && (
                    <Alert tone="danger">
                      {filesQuery.error instanceof ApiError
                        ? filesQuery.error.message
                        : 'Không thể tải tệp đính kèm.'}
                    </Alert>
                  )}

                  {activeResult && !isVerified && (
                    <FormField id="diag-file" label="Tệp đối chiếu"
                      hint="Chỉ liên kết tệp đã có trên kho. Chọn bản sao để lấy tên, loại và dung lượng. Nội dung tệp không được tải lên.">
                      <Input type="file" id="diag-file" accept=".pdf,.png,.jpg,.jpeg,.dcm"
                        key={activeResult.testResultId}
                        onChange={(e) => {
                          setStoredFile(e.target.files?.[0] ?? null);
                          e.target.value = '';
                        }} />
                      {storedFile && <span>{storedFile.name} · {storedFile.size} byte</span>}
                    </FormField>
                  )}
                  <AttachmentField
                    title="Tệp đính kèm"
                    items={(filesQuery.data ?? []).map((file) => ({
                      id: file.fileId,
                      label: file.fileName,
                      meta: `${Math.round(file.sizeBytes / 1024)} KB`,
                    }))}
                    emptyText="Chưa có tệp đính kèm."
                    isLoading={filesQuery.isLoading}
                    fileName={objectStorageKey}
                    onFileNameChange={setObjectStorageKey}
                    onAttach={handleAttachFile}
                    attachLabel="Liên kết tệp"
                    fileNameLabel="Khóa lưu trữ"
                    fileNamePlaceholder="Nhập khóa tệp trên kho lưu trữ"
                    disabled={isVerified || !activeResult || attachFileMutation.isPending}
                    showAttachControls={!isVerified}
                    hint={
                      !activeResult && !isVerified
                        ? 'Lưu kết quả trước khi đính kèm tệp.'
                        : undefined
                    }
                  />

                  <Alert tone="info">
                    Kiểm tra thông tin xét nghiệm trước khi xác minh kết quả.
                  </Alert>

                  <div className="diag__footer">
                    <StatusBadge
                      label={isVerified ? 'Đã xác minh (FINAL)' : 'Chờ xác minh'}
                      tone={isVerified ? 'success' : 'warning'}
                    />
                    {!isVerified && (
                      <div className="diag__footer-actions">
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
                            onClick={handleOpenVerify}
                          >
                            Xác minh kết quả
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                </form>
              )}
            </section>
          </div>
        </div>
      )}

      <ConfirmModal
        open={verifyOpen}
        onClose={handleCloseVerify}
        title="Xác nhận xác minh kết quả xét nghiệm"
        confirmLabel="Xác nhận xác minh"
        confirmLoading={verifyResultMutation.isPending}
        onConfirm={() => verifyResultMutation.mutate()}
        error={verifyError}
      >
        <Alert tone="warning">
          Sau khi xác minh (FINAL), kết quả xét nghiệm sẽ bị khóa và không thể chỉnh sửa.
        </Alert>
      </ConfirmModal>
    </StaffShell>
  );
}
