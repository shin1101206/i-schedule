import { useEffect, useState, type FormEvent } from 'react';
import type { User } from '@supabase/supabase-js';
import { AlertTriangle, Loader2, Save, ShieldAlert, X } from 'lucide-react';
import type { Profile, ToastMessage } from '../types/schedule';

interface AccountActionResult {
  ok: boolean;
  error?: string;
  warning?: string;
}

interface AccountModalProps {
  open: boolean;
  user: User;
  profile: Profile | null;
  onClose: () => void;
  onSaveDisplayName: (displayName: string) => Promise<AccountActionResult>;
  onDeleteAccount: () => Promise<AccountActionResult>;
  onNotify: (type: ToastMessage['type'], message: string) => void;
}

function getLoginMethod(user: User): string {
  const providers = new Set<string>();
  if (typeof user.app_metadata.provider === 'string') {
    providers.add(user.app_metadata.provider);
  }
  if (Array.isArray(user.app_metadata.providers)) {
    for (const provider of user.app_metadata.providers) {
      if (typeof provider === 'string') providers.add(provider);
    }
  }
  for (const identity of user.identities ?? []) {
    if (identity.provider) providers.add(identity.provider);
  }

  const labels: Record<string, string> = {
    email: 'Email',
    google: 'Google',
    github: 'GitHub',
    apple: 'Apple',
    facebook: 'Facebook',
  };
  return Array.from(providers, (provider) => labels[provider] ?? provider).join(', ') || 'Email';
}

export function AccountModal({
  open,
  user,
  profile,
  onClose,
  onSaveDisplayName,
  onDeleteAccount,
  onNotify,
}: AccountModalProps) {
  const metadataName = user.user_metadata.display_name;
  const initialDisplayName =
    profile?.display_name ?? (typeof metadataName === 'string' ? metadataName : '');
  const [displayName, setDisplayName] = useState(initialDisplayName);
  const [confirmation, setConfirmation] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isConfirmingDelete, setIsConfirmingDelete] = useState(false);

  useEffect(() => {
    if (!open) return;
    setDisplayName(initialDisplayName);
    setConfirmation('');
    setError(null);
    setIsConfirmingDelete(false);
  }, [initialDisplayName, open]);

  if (!open) return null;

  const handleSave = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    setIsSaving(true);
    try {
      const result = await onSaveDisplayName(displayName);
      if (!result.ok) {
        setError(result.error ?? 'Không thể cập nhật tên hiển thị.');
        return;
      }
      onNotify('success', 'Đã cập nhật tên hiển thị.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể cập nhật tên hiển thị.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async () => {
    setError(null);
    setIsDeleting(true);
    try {
      const result = await onDeleteAccount();
      if (!result.ok) {
        setError(result.error ?? 'Không thể xóa tài khoản.');
        return;
      }
      onNotify(
        result.warning ? 'info' : 'success',
        result.warning ?? 'Tài khoản đã được xóa.'
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể xóa tài khoản.');
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-3 backdrop-blur-[2px] sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="account-modal-title"
      onClick={(event) => {
        if (event.target === event.currentTarget && !isSaving && !isDeleting) onClose();
      }}
    >
      <section className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <header className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
          <div>
            <h2 id="account-modal-title" className="text-base font-bold text-slate-900">
              Tài khoản &amp; Thông tin cá nhân
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">Quản lý thông tin đăng nhập của bạn.</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSaving || isDeleting}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600 disabled:opacity-50"
            aria-label="Đóng"
          >
            <X className="h-5 w-5" />
          </button>
        </header>

        <div className="space-y-5 p-5">
          {error && (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-700"
            >
              {error}
            </div>
          )}

          <form onSubmit={handleSave} className="space-y-3">
            <div>
              <label
                htmlFor="account-display-name"
                className="mb-1.5 block text-sm font-semibold text-slate-700"
              >
                Tên hiển thị
              </label>
              <input
                id="account-display-name"
                type="text"
                autoComplete="name"
                maxLength={100}
                value={displayName}
                onChange={(event) => setDisplayName(event.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-slate-50/50 px-3.5 py-2.5 text-sm text-slate-900 outline-none transition focus:border-indigo-500 focus:bg-white focus:ring-2 focus:ring-indigo-500/15"
                disabled={isSaving || isDeleting}
                required
              />
            </div>
            <button
              type="submit"
              disabled={isSaving || isDeleting || displayName.trim().length < 2}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              Lưu tên
            </button>
          </form>

          <section className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
            <h3 className="text-sm font-semibold text-slate-800">Thông tin tài khoản</h3>
            <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
              <div className="min-w-0">
                <dt className="text-xs font-medium text-slate-500">Email</dt>
                <dd className="mt-1 truncate font-medium text-slate-800">
                  {user.email || 'Không có email'}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-slate-500">Phương thức đăng nhập</dt>
                <dd className="mt-1 font-medium text-slate-800">{getLoginMethod(user)}</dd>
              </div>
            </dl>
          </section>

          <section className="rounded-xl border border-rose-200 bg-rose-50/60 p-4">
            <div className="flex items-start gap-2.5">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
              <div className="min-w-0 flex-1">
                <h3 className="text-sm font-bold text-rose-800">Khu vực nguy hiểm</h3>
                <p className="mt-1 text-xs leading-relaxed text-rose-700">
                  Xóa tài khoản là thao tác vĩnh viễn. Bạn sẽ mất quyền truy cập vào tài khoản và
                  dữ liệu liên quan.
                </p>
                {!isConfirmingDelete ? (
                  <button
                    type="button"
                    onClick={() => {
                      setIsConfirmingDelete(true);
                      setConfirmation('');
                      setError(null);
                    }}
                    disabled={isSaving || isDeleting}
                    className="mt-3 inline-flex items-center gap-2 rounded-lg bg-rose-600 px-3 py-2 text-xs font-bold text-white transition hover:bg-rose-700 disabled:opacity-60"
                  >
                    <AlertTriangle className="h-3.5 w-3.5" />
                    Xóa tài khoản
                  </button>
                ) : (
                  <div className="mt-3 space-y-2.5">
                    <label
                      htmlFor="account-delete-confirmation"
                      className="block text-xs font-semibold text-rose-800"
                    >
                      Nhập chính xác <code className="rounded bg-rose-100 px-1">XOA</code> để xác
                      nhận
                    </label>
                    <input
                      id="account-delete-confirmation"
                      type="text"
                      autoComplete="off"
                      value={confirmation}
                      onChange={(event) => setConfirmation(event.target.value)}
                      className="w-full rounded-lg border border-rose-200 bg-white px-3 py-2 text-sm outline-none focus:border-rose-500 focus:ring-2 focus:ring-rose-500/15"
                      disabled={isDeleting}
                    />
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => void handleDelete()}
                        disabled={confirmation !== 'XOA' || isDeleting || isSaving}
                        className="inline-flex items-center gap-2 rounded-lg bg-rose-600 px-3 py-2 text-xs font-bold text-white transition hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {isDeleting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                        Xác nhận xóa vĩnh viễn
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setIsConfirmingDelete(false);
                          setConfirmation('');
                        }}
                        disabled={isDeleting}
                        className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 transition hover:bg-slate-50 disabled:opacity-50"
                      >
                        Hủy
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </section>
        </div>
      </section>
    </div>
  );
}
