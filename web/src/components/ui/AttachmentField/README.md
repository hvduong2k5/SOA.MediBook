# AttachmentField

Khối tệp đính kèm dùng chung cho form: tiêu đề, danh sách tệp đã đính kèm
(nhãn + meta như dung lượng), trạng thái loading/rỗng và hàng nhập tên tệp
kèm nút tải lên. Component chỉ hiển thị — caller sở hữu mutation đính kèm
và truyền `disabled`/`showAttachControls` theo trạng thái nghiệp vụ
(ví dụ: chưa lưu bản ghi chính, hoặc đã khóa sửa).

```tsx
<AttachmentField
  title="Tệp đính kèm"
  items={files.map((f) => ({ id: f.fileId, label: f.fileName, meta: `${f.sizeKb} KB` }))}
  fileName={fileName}
  onFileNameChange={setFileName}
  onAttach={() => attachMutation.mutate()}
  attachDisabled={attachMutation.isPending}
/>
```
