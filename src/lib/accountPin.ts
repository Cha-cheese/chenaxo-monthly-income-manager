import { createClient } from '@supabase/supabase-js';
import { supabase } from '../lib';

type PinAction = 'status' | 'set' | 'verify' | 'change';

type PinResult = {
    hasPin?: boolean;
    ok?: boolean;
    retryAfterSeconds?: number;
};

function makeError(
    message: string,
    retryAfterSeconds?: number,
): Error & { retryAfterSeconds?: number } {
    const result = new Error(message) as Error & { retryAfterSeconds?: number };
    result.retryAfterSeconds = retryAfterSeconds;
    return result;
}

export async function accountPin(
    action: PinAction,
    values: { pin?: string; newPin?: string } = {},
): Promise<PinResult> {
    if (!supabase) {
        throw new Error('ไม่สามารถเชื่อมต่อระบบได้');
    }

    const { data, error } = await supabase.functions.invoke('pin', {
        body: { action, ...values },
    });

    if (error) {
        let message = 'ไม่สามารถเชื่อมต่อระบบ PIN ได้';
        let retryAfterSeconds: number | undefined;

        try {
            const payload = await error.context?.json();
            if (typeof payload?.error === 'string') message = payload.error;
            if (typeof payload?.retryAfterSeconds === 'number') {
                retryAfterSeconds = payload.retryAfterSeconds;
            }
        } catch {
            // Retain the safe generic message.
        }

        throw makeError(message, retryAfterSeconds);
    }

    return data as PinResult;
}

export async function recoverAccountPin(
    email: string,
    password: string,
    newPin: string,
): Promise<void> {
    const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
    const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

    if (!url || !key) {
        throw new Error('ไม่พบการตั้งค่า Supabase');
    }

    if (!email.trim() || !password) {
        throw new Error('กรุณากรอกอีเมลและรหัสผ่านบัญชี');
    }

    if (!/^\d{6}$/.test(newPin)) {
        throw new Error('PIN ใหม่ต้องเป็นตัวเลข 6 หลัก');
    }

    // A separate non-persistent client keeps the app's existing session untouched.
    const temporaryClient = createClient(url, key, {
        auth: {
            persistSession: false,
            autoRefreshToken: false,
            detectSessionInUrl: false,
        },
    });

    try {
        const { data, error } = await temporaryClient.auth.signInWithPassword({
            email: email.trim(),
            password,
        });

        if (error || !data.session?.access_token) {
            throw new Error('รหัสผ่านบัญชีไม่ถูกต้อง หรือไม่สามารถยืนยันตัวตนได้');
        }

        const response = await fetch(`${url.replace(/\/+$/, '')}/functions/v1/pin`, {
            method: 'POST',
            headers: {
                apikey: key,
                Authorization: `Bearer ${data.session.access_token}`,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                action: 'recover',
                newPin,
            }),
        });

        const payload = await response.json().catch(() => null);

        if (!response.ok) {
            throw makeError(
                typeof payload?.error === 'string'
                    ? payload.error
                    : 'กู้คืน PIN ไม่สำเร็จ กรุณาลองอีกครั้ง',
                typeof payload?.retryAfterSeconds === 'number'
                    ? payload.retryAfterSeconds
                    : undefined,
            );
        }
    } finally {
        // The temporary client never persists the recovery session.
        await temporaryClient.auth.signOut({ scope: 'local' }).catch(() => undefined);
    }
}
