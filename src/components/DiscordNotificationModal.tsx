import { useEffect, useState, type FormEvent } from 'react';
import { Bell, Check, Eye, EyeOff, Loader2, Save, Send, X } from 'lucide-react';
import { getSupabaseClient } from '../lib/supabase';
import type { ToastMessage } from '../types/schedule';

interface GroupNotificationSettings {
  group_id: string;
  discord_webhook_url: string;
  notify_enabled: boolean;
  notify_on_change: boolean;
  remind_before_minutes: number[];
  daily_digest_enabled: boolean;
  daily_digest_time: string;
}

interface DiscordNotifierResponse {
  success?: boolean;
  error?: string;
  message?: string;
  code?: number | string;
}

interface DiscordNotificationModalProps {
  open: boolean;
  groupId: string;
  groupName: string;
  onClose: () => void;
  onNotify: (type: ToastMessage['type'], message: string) => void;
}

const DEFAULT_SETTINGS: Omit<GroupNotificationSettings, 'group_id'> = {
  discord_webhook_url: '',
  notify_enabled: false,
  notify_on_change: false,
  remind_before_minutes: [15],
  daily_digest_enabled: false,
  daily_digest_time: '07:00',
};

const REMINDER_OPTIONS = [5, 15, 30, 60];
const DISCORD_WEBHOOK_PREFIX = 'https://discord.com/api/webhooks/';

function getRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)
    : null;
}

function getFailureMessage(
  status: number | undefined,
  code: number | string | undefined,
  detail?: string
): string {
  if (String(code) === '50027') {
    return 'Webhook Discord không hợp lệ (mã 50027). Hãy kiểm tra URL và token webhook.';
  }
  if (status === 400) return 'Discord từ chối yêu cầu (HTTP 400). Hãy kiểm tra URL webhook.';
  if (status === 401) return 'Webhook không được xác thực (HTTP 401). Hãy kiểm tra URL webhook.';
  if (status === 404) return 'Không tìm thấy webhook (HTTP 404). Hãy kiểm tra URL webhook.';
  if (status === 500) return 'Máy chủ Discord gặp lỗi (HTTP 500). Vui lòng thử lại.';
  return detail || 'Không thể gửi tin nhắn thử tới Discord. Vui lòng kiểm tra webhook.';
}

export function DiscordNotificationModal({
  open,
  groupId,
  groupName,
  onClose,
  onNotify,
}: DiscordNotificationModalProps) {
  const [settings, setSettings] = useState(DEFAULT_SETTINGS);
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isTesting, setIsTesting] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [hasStoredWebhook, setHasStoredWebhook] = useState(false);
  const [showWebhook, setShowWebhook] = useState(false);

  useEffect(() => {
    if (!open) return;

    let isCurrent = true;
    setSettings(DEFAULT_SETTINGS);
    setLoadError(null);
    setHasStoredWebhook(false);
    setShowWebhook(false);
    setIsLoading(true);

    const loadSettings = async () => {
      try {
        const { data, error } = await getSupabaseClient()
          .from('group_notification_settings')
          .select(
            'group_id, discord_webhook_url, notify_enabled, notify_on_change, remind_before_minutes, daily_digest_enabled, daily_digest_time'
          )
          .eq('group_id', groupId)
          .maybeSingle();

        if (error) throw new Error(error.message);
        if (!isCurrent) return;

        const row = data as Partial<GroupNotificationSettings> | null;
        const webhookUrl = row?.discord_webhook_url ?? '';
        setSettings({
          ...DEFAULT_SETTINGS,
          discord_webhook_url: webhookUrl,
          notify_enabled: row?.notify_enabled ?? false,
          notify_on_change: row?.notify_on_change ?? false,
          remind_before_minutes: Array.isArray(row?.remind_before_minutes)
            ? row.remind_before_minutes
            : [15],
          daily_digest_enabled: row?.daily_digest_enabled ?? false,
          daily_digest_time: row?.daily_digest_time ?? '07:00',
        });
        setHasStoredWebhook(Boolean(webhookUrl));
      } catch (error) {
        if (!isCurrent) return;
        const message =
          error instanceof Error ? error.message : 'Không thể tải cài đặt thông báo Discord.';
        setLoadError(message);
        onNotify('error', `Không thể tải cài đặt Discord: ${message}`);
      } finally {
        if (isCurrent) setIsLoading(false);
      }
    };

    void loadSettings();
    return () => {
      isCurrent = false;
    };
  }, [groupId, onNotify, open]);

  if (!open) return null;

  const validateWebhook = (): string | null => {
    const url = settings.discord_webhook_url.trim();
    if (url && !url.startsWith(DISCORD_WEBHOOK_PREFIX)) {
      return `URL webhook phải bắt đầu bằng ${DISCORD_WEBHOOK_PREFIX}`;
    }
    if (settings.notify_enabled && !url) {
      return 'Hãy nhập URL webhook Discord trước khi bật thông báo.';
    }
    return null;
  };

  const handleTest = async () => {
    const url = settings.discord_webhook_url.trim();
    if (!url || !url.startsWith(DISCORD_WEBHOOK_PREFIX)) {
      onNotify('error', `URL webhook không hợp lệ. URL phải bắt đầu bằng ${DISCORD_WEBHOOK_PREFIX}`);
      return;
    }

    setIsTesting(true);
    try {
      const { data, error } = await getSupabaseClient().functions.invoke<DiscordNotifierResponse>(
        'discord-notifier',
        { body: { mode: 'test', webhookUrl: url } }
      );

      if (error) {
        let status: number | undefined;
        let code: number | string | undefined;
        let detail = error.message;
        const context = getRecord(error)?.context;
        if (context instanceof Response) {
          status = context.status;
          try {
            const payload = getRecord(await context.clone().json());
            const payloadCode = payload?.code;
            if (typeof payloadCode === 'number' || typeof payloadCode === 'string') {
              code = payloadCode;
            }
            if (typeof payload?.message === 'string') detail = payload.message;
            if (typeof payload?.error === 'string') detail = payload.error;
          } catch {
            // The response may not contain JSON; its HTTP status still identifies the failure.
          }
        }
        onNotify('error', getFailureMessage(status, code, detail));
        return;
      }

      if (data?.success === false || data?.error) {
        onNotify('error', getFailureMessage(undefined, data.code, data.error ?? data.message));
        return;
      }

      onNotify('success', data?.message || 'Đã gửi tin nhắn thử tới Discord thành công.');
    } catch (error) {
      onNotify(
        'error',
        error instanceof Error
          ? getFailureMessage(undefined, undefined, error.message)
          : 'Không thể gửi tin nhắn thử tới Discord. Vui lòng kiểm tra webhook.'
      );
    } finally {
      setIsTesting(false);
    }
  };

  const handleSave = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const validationError = validateWebhook();
    if (validationError) {
      onNotify('error', validationError);
      return;
    }

    setIsSaving(true);
    try {
      const { error } = await getSupabaseClient()
        .from('group_notification_settings')
        .upsert(
          {
            ...settings,
            group_id: groupId,
            discord_webhook_url: settings.discord_webhook_url.trim(),
          },
          { onConflict: 'group_id' }
        );
      if (error) throw new Error(error.message);
      onNotify('success', 'Đã lưu cài đặt thông báo Discord.');
      onClose();
    } catch (error) {
      onNotify(
        'error',
        error instanceof Error
          ? `Không thể lưu cài đặt Discord: ${error.message}`
          : 'Không thể lưu cài đặt Discord.'
      );
    } finally {
      setIsSaving(false);
    }
  };

  const isBusy = isLoading || isSaving || isTesting;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-3 backdrop-blur-[2px] sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="discord-settings-title"
      onClick={(event) => {
        if (event.target === event.currentTarget && !isBusy) onClose();
      }}
    >
      <section className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <header className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
          <div>
            <h2 id="discord-settings-title" className="flex items-center gap-2 text-base font-bold text-slate-900">
              <Bell className="h-4 w-4 text-indigo-600" />
              Cài đặt thông báo Discord
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">Áp dụng cho nhóm {groupName}.</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isBusy}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600 disabled:opacity-50"
            aria-label="Đóng"
          >
            <X className="h-5 w-5" />
          </button>
        </header>

        <form onSubmit={handleSave} className="space-y-5 p-5">
          {loadError && (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-700"
            >
              Không thể tải cài đặt: {loadError}
            </div>
          )}

          <div className="flex items-center justify-between gap-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-800">Bật thông báo Discord</h3>
              <p className="mt-0.5 text-xs text-slate-500">Cho phép gửi thông báo tới webhook của nhóm.</p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={settings.notify_enabled}
              aria-label="Bật thông báo Discord"
              disabled={isBusy}
              onClick={() =>
                setSettings((current) => ({ ...current, notify_enabled: !current.notify_enabled }))
              }
              className={`relative h-6 w-11 shrink-0 rounded-full transition disabled:cursor-not-allowed disabled:opacity-60 ${
                settings.notify_enabled ? 'bg-indigo-600' : 'bg-slate-300'
              }`}
            >
              <span
                className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition ${
                  settings.notify_enabled ? 'left-5.5' : 'left-0.5'
                }`}
              />
            </button>
          </div>

          <div>
            <label htmlFor="discord-webhook-url" className="mb-1.5 block text-sm font-semibold text-slate-700">
              URL webhook Discord
            </label>
            <div className="flex gap-2">
              <input
                id="discord-webhook-url"
                type={hasStoredWebhook && !showWebhook ? 'password' : 'url'}
                autoComplete="off"
                value={settings.discord_webhook_url}
                onChange={(event) =>
                  setSettings((current) => ({
                    ...current,
                    discord_webhook_url: event.target.value,
                  }))
                }
                placeholder="https://discord.com/api/webhooks/..."
                disabled={isBusy}
                className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50/50 px-3.5 py-2.5 text-sm text-slate-900 outline-none transition focus:border-indigo-500 focus:bg-white focus:ring-2 focus:ring-indigo-500/15 disabled:opacity-60"
              />
              {hasStoredWebhook && (
                <button
                  type="button"
                  onClick={() => setShowWebhook((current) => !current)}
                  disabled={isBusy}
                  aria-label={showWebhook ? 'Ẩn URL webhook' : 'Hiện URL webhook'}
                  title={showWebhook ? 'Ẩn URL webhook' : 'Hiện URL webhook'}
                  className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-200 text-slate-600 transition hover:bg-slate-50 disabled:opacity-50"
                >
                  {showWebhook ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              )}
            </div>
            <p className="mt-1.5 text-xs text-slate-500">
              URL phải bắt đầu bằng {DISCORD_WEBHOOK_PREFIX}
            </p>
          </div>

          <fieldset>
            <legend className="text-sm font-semibold text-slate-700">Nhắc trước lịch</legend>
            <div className="mt-2 flex flex-wrap gap-2">
              {REMINDER_OPTIONS.map((minutes) => {
                const selected = settings.remind_before_minutes.includes(minutes);
                return (
                  <button
                    key={minutes}
                    type="button"
                    aria-pressed={selected}
                    disabled={isBusy}
                    onClick={() =>
                      setSettings((current) => ({
                        ...current,
                        remind_before_minutes: selected
                          ? current.remind_before_minutes.filter((value) => value !== minutes)
                          : [...current.remind_before_minutes, minutes].sort((a, b) => a - b),
                      }))
                    }
                    className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition disabled:opacity-50 ${
                      selected
                        ? 'border-indigo-200 bg-indigo-50 text-indigo-700'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    {selected && <Check className="h-3.5 w-3.5" />}
                    {minutes} phút
                  </button>
                );
              })}
            </div>
          </fieldset>

          <div className="flex items-center justify-between gap-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-800">Báo khi thêm/sửa/hủy lịch</h3>
              <p className="mt-0.5 text-xs text-slate-500">Gửi thông báo khi lịch nhóm thay đổi.</p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={settings.notify_on_change}
              aria-label="Báo khi thêm, sửa hoặc hủy lịch"
              disabled={isBusy}
              onClick={() =>
                setSettings((current) => ({
                  ...current,
                  notify_on_change: !current.notify_on_change,
                }))
              }
              className={`relative h-6 w-11 shrink-0 rounded-full transition disabled:cursor-not-allowed disabled:opacity-60 ${
                settings.notify_on_change ? 'bg-indigo-600' : 'bg-slate-300'
              }`}
            >
              <span
                className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition ${
                  settings.notify_on_change ? 'left-5.5' : 'left-0.5'
                }`}
              />
            </button>
          </div>

          <footer className="flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-4">
            <button
              type="button"
              onClick={() => void handleTest()}
              disabled={isBusy}
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-indigo-200 bg-white px-4 py-2.5 text-sm font-semibold text-indigo-700 transition hover:bg-indigo-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isTesting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              Test gửi Discord
            </button>
            <button
              type="submit"
              disabled={isBusy || Boolean(loadError)}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              Lưu cài đặt
            </button>
          </footer>
        </form>
      </section>
    </div>
  );
}
