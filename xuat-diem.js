// Xuất điểm ra Excel: Đã nộp / Chưa nộp / Tất cả.
// Cần nạp thư viện SheetJS (biến XLSX) trước file này.
//
// students:    [{ id, name, className }]           -> toàn bộ học sinh được giao đề
// submissions: [{ studentId, score, submittedAt }] -> bài đã nộp của ĐÚNG đề đang xuất

function locDanhSach(loai, students, submissions) {
  // Mỗi học sinh lấy lần nộp có điểm cao nhất
  const baiNop = new Map();
  for (const s of submissions) {
    const cu = baiNop.get(s.studentId);
    if (!cu || s.score > cu.score) baiNop.set(s.studentId, s);
  }

  return students
    .filter(hs =>
      loai === 'tatca' ? true :
      loai === 'danop' ? baiNop.has(hs.id) : !baiNop.has(hs.id))
    .map((hs, i) => {
      const bai = baiNop.get(hs.id);
      return {
        'STT': i + 1,
        'Họ và tên': hs.name,
        'Lớp': hs.className,
        'Trạng thái': bai ? 'Đã nộp' : 'Chưa nộp',
        'Điểm': bai ? bai.score : '',
        'Thời gian nộp': bai && bai.submittedAt
          ? new Date(bai.submittedAt).toLocaleString('vi-VN') : ''
      };
    });
}

function xuatDiem(loai, students, submissions) {
  const rows = locDanhSach(loai, students, submissions);
  if (rows.length === 0) {
    alert('Không có học sinh nào trong danh sách này.');
    return;
  }
  const ten = { danop: 'da-nop', chuanop: 'chua-nop', tatca: 'tat-ca' }[loai];
  const sheet = XLSX.utils.json_to_sheet(rows);
  sheet['!cols'] = [6, 28, 10, 12, 8, 22].map(wch => ({ wch }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, sheet, 'Diem');
  XLSX.writeFile(wb, `diem-${ten}.xlsx`);
}

if (typeof module !== 'undefined') module.exports = { locDanhSach, xuatDiem };
