/**
 * Chuyển thông báo lỗi phổ biến từ Supabase/Auth/Postgres sang tiếng Việt ngắn gọn.
 */
export function translateSupabaseError(error: unknown, fallback = 'Đã xảy ra lỗi. Vui lòng thử lại.'): string {
  if (!error) return fallback;

  const message =
    typeof error === 'string'
      ? error
      : error instanceof Error
        ? error.message
        : typeof error === 'object' && 'message' in error && typeof error.message === 'string'
          ? error.message
          : fallback;

  const normalized = message.toLowerCase();

  if (normalized.includes('invalid login credentials')) {
    return 'Email hoặc mật khẩu không đúng.';
  }
  if (normalized.includes('email not confirmed')) {
    return 'Email chưa được xác nhận. Vui lòng kiểm tra hộp thư.';
  }
  if (normalized.includes('user already registered')) {
    return 'Email này đã được đăng ký.';
  }
  if (normalized.includes('password should be at least')) {
    return 'Mật khẩu cần tối thiểu 6 ký tự.';
  }
  if (normalized.includes('invalid email')) {
    return 'Định dạng email không hợp lệ.';
  }
  if (normalized.includes('rate limit') || normalized.includes('too many requests')) {
    return 'Bạn thao tác quá nhanh. Vui lòng đợi ít giây.';
  }
  if (normalized.includes('group not found') || normalized.includes('invalid invite code')) {
    return 'Mã mời không hợp lệ hoặc nhóm không tồn tại.';
  }
  if (normalized.includes('already a member') || normalized.includes('already joined')) {
    return 'Bạn đã là thành viên của nhóm này.';
  }
  if (normalized.includes('jwt expired')) {
    return 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.';
  }
  if (normalized.includes('network') || normalized.includes('failed to fetch')) {
    return 'Không thể kết nối máy chủ. Kiểm tra mạng hoặc cấu hình Supabase.';
  }

  return message || fallback;
}
