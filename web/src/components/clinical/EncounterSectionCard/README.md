# EncounterSectionCard

Section shell generic cho các màn hình workspace lần khám: tiêu đề section,
nút hành động ở header (ví dụ "+ Thêm triệu chứng"), nội dung chính (form
nhập) và vùng danh sách với các trạng thái loading / error / empty thống nhất.

Component không chứa field, API hay dữ liệu nghiệp vụ — trang sở hữu form,
query và mutation, chỉ truyền trạng thái list xuống.

## Cách dùng

```tsx
<EncounterSectionCard
  id="enc-section-symptoms"
  title="Triệu chứng (Symptoms)"
  action={
    <Button type="button" variant="outline" size="sm" onClick={startNew}>
      + Thêm triệu chứng
    </Button>
  }
  isListLoading={query.isLoading}
  hasListError={query.isError}
  listErrorText="Không thể tải danh sách triệu chứng."
  onListRetry={() => void query.refetch()}
  isListEmpty={(query.data ?? []).length === 0}
  emptyText="Chưa có triệu chứng nào."
  listLabel="Danh sách triệu chứng"
  listChildren={(query.data ?? []).map((item) => (
    <div key={item.id}>...</div>
  ))}
>
  {/* form nhập liệu */}
</EncounterSectionCard>
```

`title`/`action` không bắt buộc: bỏ qua `title` khi card là subsection nằm
trong section nhóm lớn hơn (ví dụ chẩn đoán + ghi chú). `id` dùng làm anchor
cho chip lọc/điều hướng. Phân tách trực quan giữa các card anh em do layout
trang sở hữu (border/gap), không nằm trong component.
