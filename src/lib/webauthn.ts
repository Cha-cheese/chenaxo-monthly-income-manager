import {
    startAuthentication,
    startRegistration,
    type AuthenticationResponseJSON,
    type RegistrationResponseJSON,
} from '@simplewebauthn/browser';
import { supabase } from '../lib';

type RegistrationOptions = Parameters<typeof startRegistration>[0]['optionsJSON'];
type AuthenticationOptions = Parameters<typeof startAuthentication>[0]['optionsJSON'];

export type WebAuthnCredential = {
    credential_id: string;
    label: string;
    device_type: string | null;
    backed_up: boolean;
    created_at: string;
    last_used_at: string | null;
};

async function invoke<T>(body: Record<string, unknown>): Promise<T> {
    if (!supabase) throw new Error('ไม่พบการตั้งค่า Supabase');

    const { data, error } = await supabase.functions.invoke<T>('webauthn', { body });
    if (error) throw error;
    if (!data) throw new Error('ไม่ได้รับข้อมูลตอบกลับจากเซิร์ฟเวอร์');

    const response = data as T & { error?: unknown };
    if (typeof response.error === 'string') throw new Error(response.error);
    return data;
}

export function isWebAuthnAvailable(): boolean {
    return typeof window !== 'undefined'
        && window.isSecureContext
        && typeof window.PublicKeyCredential !== 'undefined';
}

export async function isWebAuthnPlatformAuthenticatorAvailable(): Promise<boolean> {
    if (!isWebAuthnAvailable()) return false;

    try {
        const check = window.PublicKeyCredential
            .isUserVerifyingPlatformAuthenticatorAvailable;

        if (typeof check !== 'function') return false;

        return await check.call(window.PublicKeyCredential);
    } catch {
        return false;
    }
}

export async function registerWebAuthnCredential(label = 'This device'): Promise<void> {
    const result = await invoke<{ options: RegistrationOptions }>({
        action: 'registration-options',
    });
    const response: RegistrationResponseJSON = await startRegistration({
        optionsJSON: result.options,
    });
    const verification = await invoke<{ verified: boolean }>({
        action: 'registration-verify',
        response,
        label,
    });
    if (!verification.verified) throw new Error('การลงทะเบียน Passkey ไม่สำเร็จ');
}

export async function authenticateWithWebAuthn(): Promise<void> {
    const result = await invoke<{ options: AuthenticationOptions }>({
        action: 'authentication-options',
    });
    const response: AuthenticationResponseJSON = await startAuthentication({
        optionsJSON: {
            ...result.options,
            hints: ['client-device'],
        },
    });
    const verification = await invoke<{ verified: boolean }>({
        action: 'authentication-verify',
        response,
    });
    if (!verification.verified) throw new Error('การยืนยัน Passkey ไม่สำเร็จ');
}

export async function listWebAuthnCredentials(): Promise<WebAuthnCredential[]> {
    const result = await invoke<{ credentials: WebAuthnCredential[] }>({
        action: 'credentials-list',
    });
    return result.credentials || [];
}

export async function deleteWebAuthnCredential(credentialId: string): Promise<void> {
    await invoke<{ deleted: boolean }>({
        action: 'credential-delete',
        credentialId,
    });
}
