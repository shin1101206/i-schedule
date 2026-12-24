// Supabase Edge Function: parse-schedule
// Deploy: supabase functions deploy parse-schedule
// Secret: supabase secrets set GROQ_API_KEY=your_groq_key
// Optional fallback: supabase secrets set GEMINI_API_KEY=your_gemini_key

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

type Visibility = 'private' | 'group';
type EventStatus = 'busy' | 'free' | 'tentative';

interface ParseRequestBody {
  text?: unknown;
  current_date?: unknown;
  timezone?: unknown;
  action?: unknown;
  goal?: unknown;
  duration_minutes?: unknown;
  preferred_period?: unknown;
  week_start?: unknown;
  free_slots?: unknown;
  min_date?: unknown;
  current_time?: unknown;
}

interface ParsedScheduleItem {
  title: string;
  visibility: Visibility;
  status: EventStatus;
  is_recurring: boolean;
  day_of_week: number | null;
  specific_date: string | null;
  start_time: string;
  end_time: string;
  confidence: number;
}

interface ParseResponseBody {
  items: ParsedScheduleItem[];
  warnings: string[];
  clarification_needed: string | null;
}

const MAX_TEXT_LENGTH = 300;
const SUGGESTION_END_LIMIT_MINUTES = 22 * 60;
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 15;
const userRateBuckets = new Map<string, number[]>();

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-supabase-api-version',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...CORS_HEADERS,
      'Content-Type': 'application/json; charset=utf-8',
    },
  });
}

function checkRateLimit(userId: string): boolean {
  const now = Date.now();
  const timestamps = (userRateBuckets.get(userId) ?? []).filter(
    (ts) => now - ts < RATE_LIMIT_WINDOW_MS
  );
  if (timestamps.length >= RATE_LIMIT_MAX_REQUESTS) {
    userRateBuckets.set(userId, timestamps);
    return false;
  }
  timestamps.push(now);
  userRateBuckets.set(userId, timestamps);
  return true;
}

function buildSystemPrompt(currentDate: string, timezone: string): string {
  return `Bạn là trợ lý trích xuất lịch bận tiếng Việt cho ứng dụng "Lịch Bận Nhóm Theo Tuần".
Ngữ cảnh hiện tại:
- current_date: ${currentDate} (định dạng YYYY-MM-DD)
- timezone: ${timezone}
- Quy ước day_of_week: 1 = Thứ 2, 2 = Thứ 3, 3 = Thứ 4, 4 = Thứ 5, 5 = Thứ 6, 6 = Thứ 7, 7 = Chủ Nhật.

Nhiệm vụ: Phân tích câu tiếng Việt tự nhiên thành JSON THUẦN (không bọc markdown, không giải thích ngoài JSON) đúng schema sau:
{
  "items": [
    {
      "title": string,
      "visibility": "private" | "group",
      "status": "busy" | "free" | "tentative",
      "is_recurring": boolean,
      "day_of_week": number | null,
      "specific_date": "YYYY-MM-DD" | null,
      "start_time": "HH:mm",
      "end_time": "HH:mm",
      "confidence": number
    }
  ],
  "warnings": string[],
  "clarification_needed": string | null
}

Quy tắc bắt buộc:
1. Chỉ trả về JSON hợp lệ theo schema trên.
2. Nếu người dùng nhắc "lịch riêng", "cá nhân", "bí mật" -> visibility = "private". Nếu nhắc "công khai", "nhóm", "họp nhóm" -> visibility = "group". Mặc định là "private".
3. Nếu nhắc "rảnh" -> status = "free". Nếu nhắc "có thể", "dự kiến", "chưa chắc" -> status = "tentative". Mặc định là "busy".
4. Nếu nhắc "hàng tuần", "mỗi tuần", "thứ ... tuần nào cũng" -> is_recurring = true, điền day_of_week (1..7) và bắt buộc specific_date = null.
5. Nếu là 1 ngày cụ thể trong tuần này/tuần sau -> is_recurring = false, tính chính xác specific_date dựa trên current_date (${currentDate}), và bắt buộc day_of_week = null.
6. Chuẩn hóa giờ sang 24h "HH:mm" (VD: "7h20" -> "07:20", "8h50" -> "08:50", "tối 7h" -> "19:00").
7. Nếu thiếu giờ kết thúc hoặc mơ hồ sáng/tối (VD chỉ ghi "7h họp" không nói sáng hay tối), vẫn cố gắng ước lượng hợp lý trong items nếu đủ ngữ cảnh nhưng PHẢI thêm cảnh báo tiếng Việt ngắn vào warnings VÀ đặt câu hỏi ngắn trong clarification_needed (nếu cần người dùng xác nhận lại).
8. Nếu câu hoàn toàn thiếu thông tin giờ hoặc không hiểu được, trả items: [], warnings: [...], clarification_needed: "câu hỏi ngắn để người dùng bổ sung".
9. confidence nằm trong khoảng [0, 1].`;
}

function isValidTimeHHmm(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

function isValidISODate(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function normalizeTimeHHmm(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const match = value.trim().match(/^([01]?\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?$/);
  if (!match) return null;
  return `${match[1].padStart(2, '0')}:${match[2]}`;
}

function getTimeMinutes(value: string): number {
  const [hour, minute] = value.split(':').map(Number);
  return hour * 60 + minute;
}

function getVietnamDateString(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function extractJsonObject(raw: string): Record<string, unknown> {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    return JSON.parse(candidate) as Record<string, unknown>;
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start >= 0 && end > start) {
      return JSON.parse(candidate.slice(start, end + 1)) as Record<string, unknown>;
    }
    throw new Error('Phản hồi từ AI không phải JSON hợp lệ.');
  }
}

function sanitizePlanResponse(rawObj: Record<string, unknown>, freeSlots: Array<Record<string, unknown>>): {
  plans: Array<{ label: string; date: string; day_of_week: number; start_time: string; end_time: string; reason: string; agenda_hint: string }>;
  note: string | null;
} {
  const plans: Array<{ label: string; date: string; day_of_week: number; start_time: string; end_time: string; reason: string; agenda_hint: string }> = [];

  for (const entry of Array.isArray(rawObj.plans) ? rawObj.plans : []) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const date = typeof obj.date === 'string' ? obj.date : '';
    const startTime = normalizeTimeHHmm(obj.start_time);
    const endTime = normalizeTimeHHmm(obj.end_time);
    if (!isValidISODate(date) || !startTime || !endTime) continue;
    if (getTimeMinutes(endTime) > SUGGESTION_END_LIMIT_MINUTES) continue;
    if (getTimeMinutes(endTime) <= getTimeMinutes(startTime)) continue;

    const slot = freeSlots.find((item) =>
      item.date === date &&
      typeof item.start_time === 'string' &&
      typeof item.end_time === 'string' &&
      getTimeMinutes(startTime) >= getTimeMinutes(item.start_time) &&
      getTimeMinutes(endTime) <= getTimeMinutes(item.end_time)
    );
    if (!slot) continue;

    const rawDow = typeof obj.day_of_week === 'number' ? obj.day_of_week : 1;
    plans.push({
      label: typeof obj.label === 'string' && obj.label.trim() ? obj.label.trim() : 'Phương án',
      date,
      day_of_week: rawDow >= 1 && rawDow <= 7 ? rawDow : 1,
      start_time: startTime,
      end_time: endTime,
      reason: typeof obj.reason === 'string' ? obj.reason.trim() : '',
      agenda_hint: typeof obj.agenda_hint === 'string' ? obj.agenda_hint.trim() : '',
    });
  }

  return {
    plans,
    note: typeof rawObj.note === 'string' && rawObj.note.trim() ? rawObj.note.trim() : null,
  };
}

function sanitizeResponse(rawObj: Record<string, unknown>): ParseResponseBody {
  const warnings: string[] = Array.isArray(rawObj.warnings)
    ? rawObj.warnings.filter((w): w is string => typeof w === 'string' && w.trim().length > 0)
    : [];

  const clarification_needed =
    typeof rawObj.clarification_needed === 'string' && rawObj.clarification_needed.trim().length > 0
      ? rawObj.clarification_needed.trim()
      : null;

  const rawItems = Array.isArray(rawObj.items) ? rawObj.items : [];
  const items: ParsedScheduleItem[] = [];

  for (const entry of rawItems) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;

    const title = typeof obj.title === 'string' && obj.title.trim() ? obj.title.trim() : 'Lịch bận';
    const visibility: Visibility = obj.visibility === 'group' ? 'group' : 'private';
    const status: EventStatus =
      obj.status === 'free' || obj.status === 'tentative' ? obj.status : 'busy';
    const is_recurring = Boolean(obj.is_recurring);

    let dowNum =
      typeof obj.day_of_week === 'number' && Number.isInteger(obj.day_of_week)
        ? obj.day_of_week
        : null;
    let day_of_week = dowNum !== null && dowNum >= 1 && dowNum <= 7 ? dowNum : null;
    let specific_date = isValidISODate(obj.specific_date) ? obj.specific_date : null;

    if (is_recurring) {
      specific_date = null;
      if (day_of_week === null) {
        day_of_week = 1;
        warnings.push(`Không xác định được thứ cho lịch "${title}", đã tạm chọn Thứ 2.`);
      }
    } else {
      day_of_week = null;
    }

    let start_time = normalizeTimeHHmm(obj.start_time) ?? '08:00';
    let end_time = normalizeTimeHHmm(obj.end_time) ?? '09:00';

    if (!normalizeTimeHHmm(obj.start_time) || !normalizeTimeHHmm(obj.end_time)) {
      warnings.push(`Khung giờ của "${title}" chưa đầy đủ, đã tạm điền ${start_time}–${end_time}.`);
    }
    if (getTimeMinutes(end_time) <= getTimeMinutes(start_time)) {
      warnings.push(`Giờ kết thúc của "${title}" chưa lớn hơn giờ bắt đầu, vui lòng kiểm tra lại.`);
      const nextTotal = getTimeMinutes(start_time) + 60;
      if (nextTotal <= 24 * 60 - 1) {
        end_time = `${String(Math.floor(nextTotal / 60)).padStart(2, '0')}:${String(nextTotal % 60).padStart(2, '0')}`;
      } else if (getTimeMinutes(start_time) < 24 * 60 - 1) {
        end_time = '23:59';
      } else {
        start_time = '22:59';
        end_time = '23:59';
      }
    }

    const rawConf = typeof obj.confidence === 'number' ? obj.confidence : 0.7;
    const confidence = Math.max(0, Math.min(1, Number(rawConf.toFixed(2))));

    items.push({
      title,
      visibility,
      status,
      is_recurring,
      day_of_week,
      specific_date,
      start_time,
      end_time,
      confidence,
    });
  }

  return {
    items,
    warnings: Array.from(new Set(warnings)),
    clarification_needed,
  };
}

async function callGroq(
  apiKey: string,
  systemPrompt: string,
  userText: string
): Promise<string> {
  const model = Deno.env.get('GROQ_MODEL')?.trim() || 'openai/gpt-oss-120b';
  const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model,
      temperature: 0.1,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userText },
      ],
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Groq API lỗi (${res.status}): ${errText.slice(0, 200)}`);
  }

  const data = (await res.json()) as {
    choices?: { message?: { content?: string } }[];
  };
  const content = data.choices?.[0]?.message?.content;
  if (!content) throw new Error('Groq API không trả về nội dung.');
  return content;
}

async function callGemini(
  apiKey: string,
  systemPrompt: string,
  userText: string
): Promise<string> {
  const model = Deno.env.get('GEMINI_MODEL')?.trim() || 'gemini-2.0-flash';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents: [{ role: 'user', parts: [{ text: userText }] }],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: 'application/json',
      },
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Gemini API lỗi (${res.status}): ${errText.slice(0, 200)}`);
  }

  const data = (await res.json()) as {
    candidates?: { content?: { parts?: { text?: string }[] } }[];
  };
  const content = data.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!content) throw new Error('Gemini API không trả về nội dung.');
  return content;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Chỉ hỗ trợ phương thức POST.' }, 405);
  }

  // Kiểm tra Authorization header
  const authHeader = req.headers.get('Authorization');
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return jsonResponse({ error: 'Thiếu header xác thực Authorization.' }, 401);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY');
  if (!supabaseUrl || !supabaseAnonKey) {
    return jsonResponse({ error: 'Thiếu biến môi trường Supabase trên Edge Function.' }, 500);
  }

  const supabase = createClient(supabaseUrl, supabaseAnonKey, {
    global: { headers: { Authorization: authHeader } },
  });
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return jsonResponse({ error: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn.' }, 401);
  }

  if (!checkRateLimit(user.id)) {
    return jsonResponse(
      { error: 'Bạn thao tác quá nhanh. Vui lòng đợi ít giây rồi thử lại.' },
      429
    );
  }

  let body: ParseRequestBody;
  try {
    body = (await req.json()) as ParseRequestBody;
  } catch {
    return jsonResponse({ error: 'Dữ liệu JSON gửi lên không hợp lệ.' }, 400);
  }

  const text = typeof body.text === 'string' ? body.text.trim() : '';
  if (body.action !== 'suggest_plan' && !text) {
    return jsonResponse({ error: 'Vui lòng nhập nội dung lịch cần phân tích.' }, 400);
  }
  if (body.action !== 'suggest_plan' && text.length > MAX_TEXT_LENGTH) {
    return jsonResponse(
      { error: `Nội dung vượt quá giới hạn ${MAX_TEXT_LENGTH} ký tự.` },
      400
    );
  }

  const currentDate = isValidISODate(body.current_date)
    ? body.current_date
    : getVietnamDateString();
  const timezone =
    typeof body.timezone === 'string' && body.timezone.trim()
      ? body.timezone.trim()
      : 'Asia/Ho_Chi_Minh';

  const groqKey = Deno.env.get('GROQ_API_KEY')?.trim();
  const geminiKey = Deno.env.get('GEMINI_API_KEY')?.trim();

  if (!groqKey && !geminiKey) {
    return jsonResponse(
      {
        error:
          'Edge Function chưa được cấu hình GROQ_API_KEY hoặc GEMINI_API_KEY (dùng supabase secrets set).',
      },
      503
    );
  }

  const systemPrompt = buildSystemPrompt(currentDate, timezone);

  try {
    if (body.action === 'suggest_plan') {
      const goal = typeof body.goal === 'string' ? body.goal.trim().slice(0, 300) : '';
      const duration = typeof body.duration_minutes === 'number'
        ? body.duration_minutes
        : Number(body.duration_minutes);
      const preferred = typeof body.preferred_period === 'string'
        ? body.preferred_period
        : 'linh hoạt';
      const weekStart = isValidISODate(body.week_start) ? body.week_start : currentDate;
      const freeSlots = Array.isArray(body.free_slots)
        ? body.free_slots.filter((slot): slot is Record<string, unknown> =>
            Boolean(slot) && typeof slot === 'object'
          )
        : [];
      const minDate = isValidISODate(body.min_date) ? body.min_date : currentDate;
      const currentTime =
        typeof body.current_time === 'string' &&
        /^([01]?\d|2[0-3]):[0-5]\d$/.test(body.current_time)
          ? body.current_time
          : '00:00';

      if (!goal || !Number.isFinite(duration) || duration < 30 || duration > 480) {
        return jsonResponse({ error: 'Goal và duration_minutes không hợp lệ.' }, 400);
      }

      const planPrompt = `Bạn là trợ lý xếp kế hoạch cho lịch nhóm Việt Nam.
Chỉ trả về JSON thuần đúng schema:
{"plans":[{"label":"string","date":"YYYY-MM-DD","day_of_week":1,"start_time":"HH:mm","end_time":"HH:mm","reason":"string","agenda_hint":"string"}],"note":"string | null"}
week_start: ${weekStart}
timezone: Asia/Ho_Chi_Minh
min_date: ${minDate}
current_time: ${currentTime}
goal: ${goal}
duration_minutes: ${duration}
preferred_period: ${preferred}
free_slots: ${JSON.stringify(freeSlots)}
Quy tắc:
- Tuyệt đối không đề xuất bất kỳ date < min_date.
- Nếu date == min_date, chỉ đề xuất end_time > current_time.
- Không đề xuất ngày/quá khứ hoặc khung giờ đã kết thúc trong ngày hôm nay.
- Không đề xuất khung giờ kết thúc sau 22:00; end_time phải <= 22:00.
- Chỉ chọn start_time/end_time nằm hoàn toàn trong một free_slot.
- Thời lượng đúng gần bằng duration_minutes.
- Ưu tiên preferred_period, không được bịa lịch ngoài danh sách rảnh.
- Không gồm title hoặc dữ liệu riêng tư.
- day_of_week: 1=Thứ 2, 7=Chủ Nhật.
- reason và agenda_hint bắt buộc viết bằng tiếng Việt tự nhiên, ngắn gọn, dễ đọc.
- reason và agenda_hint phải hoàn toàn bằng tiếng Việt, tuyệt đối không dùng từ/cụm tiếng Anh như "Leisure", "Team bonding", "Relaxed outing", "Visit a cafe or park".
- Ví dụ reason: "Khung giờ này có nhiều thành viên rảnh và phù hợp buổi chiều."
- Ví dụ agenda_hint: "Trao đổi tiến độ dự án và thống nhất công việc tuần tới."
- Trả tối đa 3 phương án.`;

      let rawContent: string;
      if (groqKey) {
        rawContent = await callGroq(groqKey, planPrompt, goal);
      } else if (geminiKey) {
        rawContent = await callGemini(geminiKey, planPrompt, goal);
      } else {
        return jsonResponse({ error: 'Edge Function chưa được cấu hình GROQ_API_KEY.' }, 503);
      }

      const parsedObj = extractJsonObject(rawContent);
      return jsonResponse(sanitizePlanResponse(parsedObj, freeSlots), 200);
    }

    let rawContent: string;
    if (groqKey) {
      try {
        rawContent = await callGroq(groqKey, systemPrompt, text);
      } catch (groqErr) {
        if (geminiKey) {
          console.warn('[parse-schedule] Groq thất bại, fallback sang Gemini:', groqErr);
          rawContent = await callGemini(geminiKey, systemPrompt, text);
        } else {
          throw groqErr;
        }
      }
    } else {
      rawContent = await callGemini(geminiKey!, systemPrompt, text);
    }

    const parsedObj = extractJsonObject(rawContent);
    const normalized = sanitizeResponse(parsedObj);
    return jsonResponse(normalized, 200);
  } catch (err) {
    console.error('[parse-schedule] Lỗi xử lý AI:', err);
    return jsonResponse(
      { error: 'Không thể phân tích câu lệnh lúc này. Vui lòng thử lại.' },
      502
    );
  }
});
