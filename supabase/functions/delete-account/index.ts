import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers':
    'authorization, x-client-info, apikey, content-type, x-supabase-api-version',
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

Deno.serve(async (request: Request) => {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  if (request.method !== 'POST') {
    return jsonResponse({ error: 'Chỉ hỗ trợ phương thức POST.' }, 405);
  }

  const authorization = request.headers.get('Authorization');
  if (!authorization?.startsWith('Bearer ') || authorization.slice(7).trim().length === 0) {
    return jsonResponse({ error: 'Thiếu header xác thực Authorization.' }, 401);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  if (!supabaseUrl || !anonKey) {
    console.error('[delete-account] Missing Supabase URL or anon key.');
    return jsonResponse({ error: 'Edge Function chưa được cấu hình.' }, 500);
  }

  const authClient = createClient(supabaseUrl, anonKey, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { headers: { Authorization: authorization } },
  });
  const {
    data: { user },
    error: authError,
  } = await authClient.auth.getUser();

  if (authError || !user) {
    return jsonResponse({ error: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn.' }, 401);
  }

  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!serviceRoleKey) {
    console.error('[delete-account] Missing service role key.');
    return jsonResponse({ error: 'Edge Function chưa được cấu hình để xóa tài khoản.' }, 500);
  }

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  try {
    // Related public rows must reference auth.users with ON DELETE CASCADE.
    const { error: deleteError } = await adminClient.auth.admin.deleteUser(user.id);
    if (deleteError) {
      console.error('[delete-account] Auth user deletion failed:', deleteError.message);
      return jsonResponse({ error: 'Không thể xóa tài khoản hoặc dữ liệu liên quan.' }, 500);
    }
    return jsonResponse({ success: true });
  } catch (error) {
    console.error(
      '[delete-account] Unexpected deletion failure:',
      error instanceof Error ? error.message : 'Unknown error'
    );
    return jsonResponse({ error: 'Không thể xóa tài khoản hoặc dữ liệu liên quan.' }, 500);
  }
});
