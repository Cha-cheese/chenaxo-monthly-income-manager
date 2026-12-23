import { createClient } from 'npm:@supabase/supabase-js@2';
import { argon2id } from 'npm:hash-wasm@4.13.0';

const URL = Deno.env.get('SUPABASE_URL') ?? '';
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const PEPPER = Deno.env.get('PIN_PEPPER') ?? '';

const ALLOWED_ORIGINS = new Set([
    'https://chenaxo.pages.dev',
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    'capacitor://localhost',
    'http://localhost',
]);

function corsHeaders(origin: string | null): Record<string, string> {
    const headers: Record<string, string> = {
        'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Vary': 'Origin',
    };

    if (origin && ALLOWED_ORIGINS.has(origin)) {
        headers['Access-Control-Allow-Origin'] = origin;
    }

    return headers;
}

function response(
    body: unknown,
    status = 200,
    origin: string | null = null,
): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: {
            ...corsHeaders(origin),
            'Content-Type': 'application/json',
            'Cache-Control': 'no-store',
        },
    });
}

function validPin(value: unknown): value is string {
    return typeof value === 'string' && /^\d{6}$/.test(value);
}

function constantTimeEqual(a: string, b: string): boolean {
    if (a.length !== b.length) return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++) {
        diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
    }
    return diff === 0;
}

function randomSalt(): Uint8Array {
    return crypto.getRandomValues(new Uint8Array(16));
}

function toHex(bytes: Uint8Array): string {
    return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

function validStoredHash(hash: unknown, salt: unknown): hash is string {
    return typeof hash === 'string'
        && /^[0-9a-f]{64}$/.test(hash)
        && typeof salt === 'string'
        && /^[0-9a-f]{32}$/.test(salt);
}

function fromHex(hex: string): Uint8Array {
    const result = new Uint8Array(hex.length / 2);
    for (let i = 0; i < result.length; i++) {
        result[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    }
    return result;
}

async function makeHash(pin: string, salt: Uint8Array): Promise<string> {
    return await argon2id({
        password: `${pin}:${PEPPER}`,
        salt,
        parallelism: 1,
        iterations: 3,
        memorySize: 19456,
        hashLength: 32,
        outputType: 'hex',
    });
}

function passwordRecentlyVerified(claims: Record<string, unknown>): boolean {
    const now = Math.floor(Date.now() / 1000);
    const authTime = Number(claims.auth_time);
    const sessionId = claims.session_id;

    if (!Number.isFinite(authTime) || authTime > now + 30 || now - authTime > 300) {
        return false;
    }

    if (typeof sessionId !== 'string' || sessionId.length < 10) {
        return false;
    }

    const amr = claims.amr;
    if (!Array.isArray(amr)) return false;

    return amr.some((entry) => {
        if (!entry || typeof entry !== 'object') return false;
        const item = entry as Record<string, unknown>;
        const timestamp = Number(item.timestamp);
        return item.method === 'password'
            && Number.isFinite(timestamp)
            && timestamp <= now + 30
            && now - timestamp <= 300;
    });
}

Deno.serve(async (req) => {
    const origin = req.headers.get('Origin');

    if (origin && !ALLOWED_ORIGINS.has(origin)) {
        return response({ error: 'Origin not allowed' }, 403, null);
    }

    if (req.method === 'OPTIONS') {
        return new Response('ok', { headers: corsHeaders(origin) });
    }

    if (req.method !== 'POST') {
        return response({ error: 'Method not allowed' }, 405, origin);
    }

    if (!URL || !ANON_KEY || !SERVICE_KEY || PEPPER.length < 32) {
        return response({ error: 'PIN service is not configured' }, 500, origin);
    }

    try {
        const authorization = req.headers.get('Authorization') ?? '';
        const match = authorization.match(/^Bearer\s+(.+)$/i);
        const token = match?.[1];

        if (!token) {
            return response({ error: 'Authentication required' }, 401, origin);
        }

        const authClient = createClient(URL, ANON_KEY, {
            auth: {
                persistSession: false,
                autoRefreshToken: false,
                detectSessionInUrl: false,
            },
        });

        const [{ data: userData, error: userError }, { data: claimsData, error: claimsError }] =
            await Promise.all([
                authClient.auth.getUser(token),
                authClient.auth.getClaims(token),
            ]);

        if (userError || !userData.user || claimsError || !claimsData?.claims) {
            return response({ error: 'Session is invalid. Please sign in again.' }, 401, origin);
        }

        const claims = claimsData.claims as Record<string, unknown>;
        const userId = userData.user.id;

        if (claims.sub !== userId) {
            return response({ error: 'Session is invalid.' }, 401, origin);
        }

        const admin = createClient(URL, SERVICE_KEY, {
            auth: {
                persistSession: false,
                autoRefreshToken: false,
                detectSessionInUrl: false,
            },
        });

        const body = await req.json();
        const action = body?.action;

        if (action === 'recover') {
            if (!passwordRecentlyVerified(claims)) {
                return response({
                    error: 'กรุณายืนยันรหัสผ่านบัญชีอีกครั้งก่อนกู้คืน PIN',
                }, 401, origin);
            }

            if (!validPin(body.newPin)) {
                return response({ error: 'New PIN must contain 6 digits' }, 400, origin);
            }

            const sessionId = claims.session_id as string;

            const { data: existingPin, error: existingPinError } = await admin
                .from('user_app_pins')
                .select('last_recovery_session_id')
                .eq('user_id', userId)
                .maybeSingle();

            if (existingPinError) throw existingPinError;
            if (!existingPin) {
                return response({ error: 'PIN has not been set for this account' }, 404, origin);
            }
            if (existingPin.last_recovery_session_id === sessionId) {
                return response({
                    error: 'PIN recovery has already been used in this session. Please sign in again.',
                }, 409, origin);
            }

            const { data: recoveryGate, error: recoveryGateError } = await admin
                .rpc('pin_begin_recovery_attempt', { p_user_id: userId })
                .single();

            if (recoveryGateError) throw recoveryGateError;

            if (!recoveryGate?.allowed) {
                return response({
                    error: 'มีการกู้ PIN หลายครั้งเกินไป กรุณารอสักครู่แล้วลองใหม่',
                    retryAfterSeconds: recoveryGate?.retry_after_seconds ?? 900,
                }, 429, origin);
            }

            const salt = randomSalt();
            const passwordHash = await makeHash(body.newPin, salt);

            const { data, error } = await admin.rpc('pin_recover', {
                p_user_id: userId,
                p_session_id: sessionId,
                p_new_hash: passwordHash,
                p_new_salt: toHex(salt),
            });

            if (error) throw error;

            if (data !== true) {
                return response({
                    error: 'ไม่สามารถกู้ PIN ด้วยเซสชันนี้ได้ กรุณาเข้าสู่ระบบใหม่แล้วลองอีกครั้ง',
                }, 409, origin);
            }

            return response({ ok: true }, 200, origin);
        }

        if (action === 'status') {
            const { data, error } = await admin
                .from('user_app_pins')
                .select('user_id')
                .eq('user_id', userId)
                .maybeSingle();

            if (error) throw error;
            return response({ hasPin: Boolean(data) }, 200, origin);
        }

        if (action === 'set') {
            if (!validPin(body.pin)) {
                return response({ error: 'PIN must contain 6 digits' }, 400, origin);
            }

            const { data: existingPin, error: existingPinError } = await admin
                .from('user_app_pins')
                .select('user_id')
                .eq('user_id', userId)
                .maybeSingle();

            if (existingPinError) throw existingPinError;
            if (existingPin) {
                return response({
                    error: 'An account PIN already exists. Verify it or change it.',
                }, 409, origin);
            }

            const salt = randomSalt();
            const passwordHash = await makeHash(body.pin, salt);

            const { data: created, error: createError } = await admin.rpc('pin_create', {
                p_user_id: userId,
                p_password_hash: passwordHash,
                p_salt: toHex(salt),
            });

            if (createError) throw createError;

            if (created !== true) {
                return response({
                    error: 'An account PIN already exists. Verify it or change it.',
                }, 409, origin);
            }

            return response({ ok: true }, 200, origin);
        }

        if (action === 'verify' || action === 'change') {
            if (!validPin(body.pin)) {
                return response({ error: 'PIN must contain 6 digits' }, 400, origin);
            }

            if (action === 'change' && !validPin(body.newPin)) {
                return response({ error: 'New PIN must contain 6 digits' }, 400, origin);
            }

            if (action === 'change' && body.pin === body.newPin) {
                return response({
                    error: 'New PIN must differ from current PIN',
                }, 400, origin);
            }

            const { data: gate, error: gateError } = await admin
                .rpc('pin_begin_attempt', { p_user_id: userId })
                .single();

            if (gateError) throw gateError;

            if (!gate?.allowed) {
                return response({
                    error: 'Too many attempts. Please try again later.',
                    retryAfterSeconds: gate?.retry_after_seconds ?? 60,
                }, 429, origin);
            }

            const { data: saved, error: readError } = await admin
                .from('user_app_pins')
                .select('password_hash, salt')
                .eq('user_id', userId)
                .maybeSingle();

            if (readError) throw readError;
            if (!saved) {
                return response({ error: 'PIN has not been set for this account' }, 404, origin);
            }

            if (!validStoredHash(saved.password_hash, saved.salt)) {
                throw new Error('Stored PIN format is invalid');
            }

            const candidate = await makeHash(body.pin, fromHex(saved.salt));

            if (!constantTimeEqual(candidate, saved.password_hash)) {
                const retry = gate?.retry_after_seconds;

                return response({
                    error: 'Incorrect PIN',
                    ...(typeof retry === 'number' && retry > 0
                        ? { retryAfterSeconds: retry }
                        : {}),
                }, 401, origin);
            }

            if (action === 'change') {
                const salt = randomSalt();
                const passwordHash = await makeHash(body.newPin, salt);

                const { data: updated, error: updateError } = await admin.rpc('pin_update_hash', {
                    p_user_id: userId,
                    p_expected_hash: saved.password_hash,
                    p_new_hash: passwordHash,
                    p_new_salt: toHex(salt),
                });

                if (updateError) throw updateError;

                if (updated !== true) {
                    return response({
                        error: 'PIN changed on another device. Please verify the latest PIN.',
                    }, 409, origin);
                }
            } else {
                const { error: resetError } = await admin.rpc('pin_reset_attempts', {
                    p_user_id: userId,
                });
                if (resetError) throw resetError;
            }

            return response({ ok: true }, 200, origin);
        }

        return response({ error: 'Unknown action' }, 400, origin);
    } catch (error) {
        console.error(
            'PIN function error:',
            error instanceof Error ? error.message : 'Unknown error',
        );
        return response({
            error: 'PIN service error. Please try again.',
        }, 500, origin);
    }
});
