
import { type FormEvent, type PropsWithChildren, useCallback, useEffect, useRef, useState } from 'react';
import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { NativeBiometric } from '@capgo/capacitor-native-biometric';
import {
    authenticateWithWebAuthn,
    isWebAuthnAvailable,
    isWebAuthnPlatformAuthenticatorAvailable,
    listWebAuthnCredentials,
    registerWebAuthnCredential,
} from '../lib/webauthn';
import { accountPin, recoverAccountPin } from '../lib/accountPin';
import '../styles/mobile-app-lock.css';
import { LocalizedContent } from '../i18n';

type Screen = 'checking' | 'setup' | 'enable-biometric' | 'locked' | 'unlocked';
type Props = PropsWithChildren<{
    userId: string;
    email: string;
    onLogout: () => Promise<void> | void;
}>;

export default function MobileAppLock({ userId, email, onLogout, children }: Props) {
    const native = Capacitor.isNativePlatform();
    const biometricServer = `monthly-income-manager:${userId}:biometric`;
    const webPasskeyDeviceKey = `monthly-income-manager:${userId}:web-passkey-device`;

    type StoredCredential = { username: string; password: string };

    const hasStoredCredential = async (server: string): Promise<boolean> => {
        if (native) {
            const result = await NativeBiometric.isCredentialsSaved({ server });
            return result.isSaved;
        }
        return localStorage.getItem(server) !== null;
    };

    const getStoredCredential = async (server: string): Promise<StoredCredential> => {
        if (native) {
            const result = await NativeBiometric.getCredentials({ server });
            return { username: result.username, password: result.password };
        }
        const raw = localStorage.getItem(server);
        if (!raw) throw new Error('ไม่พบข้อมูล PIN');
        const value = JSON.parse(raw) as Partial<StoredCredential>;
        if (typeof value.username !== 'string' || typeof value.password !== 'string') {
            throw new Error('ข้อมูล PIN ไม่ถูกต้อง');
        }
        return { username: value.username, password: value.password };
    };

    const setStoredCredential = async (
        server: string,
        username: string,
        password: string
    ): Promise<void> => {
        if (native) {
            await NativeBiometric.setCredentials({ server, username, password });
            return;
        }
        localStorage.setItem(server, JSON.stringify({ username, password }));
    };

    const [screen, setScreen] = useState<Screen>('checking');
    const [pin, setPin] = useState('');
    const [pinEntryVisible, setPinEntryVisible] = useState(false);
    const [confirmPin, setConfirmPin] = useState('');
    const [biometricAvailable, setBiometricAvailable] = useState(false);
    const [biometricEnabled, setBiometricEnabled] = useState(false);
    const [webPasskeyRegisteredOnDevice, setWebPasskeyRegisteredOnDevice] = useState(() => {
        if (native || typeof window === 'undefined') return false;
        try {
            const savedId = localStorage.getItem(webPasskeyDeviceKey);
            return !!savedId && savedId !== '1';
        } catch {
            return false;
        }
    });
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const [lockedUntil, setLockedUntil] = useState(0);
    const [pinSettingsOpen, setPinSettingsOpen] = useState(false);
    const [forgotPinConfirmOpen, setForgotPinConfirmOpen] = useState(false);
    const [recoveryPassword, setRecoveryPassword] = useState('');
    const [recoveryNewPin, setRecoveryNewPin] = useState('');
    const [recoveryConfirmPin, setRecoveryConfirmPin] = useState('');
    const [recoveryMessage, setRecoveryMessage] = useState('');
    const [currentPin, setCurrentPin] = useState('');
    const [newPin, setNewPin] = useState('');
    const [confirmNewPin, setConfirmNewPin] = useState('');
    const [settingsMessage, setSettingsMessage] = useState('');
    const pinInputRef = useRef<HTMLInputElement>(null);
    const hasPinRef = useRef(false);
    const screenRef = useRef<Screen>(screen);
    screenRef.current = screen;
    const shouldRelockOnResumeRef = useRef(false);
    const biometricEnabledRef = useRef(false);
    const autoPromptedRef = useRef(false);
    const biometricUnlockRef = useRef<() => Promise<void>>(async () => undefined);

    useEffect(() => {
        biometricEnabledRef.current = biometricEnabled;
    }, [biometricEnabled]);

    const biometricPromptInProgressRef = useRef(false);

    const unlockWithBiometric = useCallback(async () => {
        if (
            (!biometricEnabledRef.current && (native || !webPasskeyRegisteredOnDevice)) ||
            biometricPromptInProgressRef.current
        ) return;

        biometricPromptInProgressRef.current = true;
        setError('');
        setBusy(true);

        try {
            if (native) {
                await NativeBiometric.verifyIdentity({
                    title: 'ปลดล็อก Monthly Income Manager',
                    reason: 'ยืนยันตัวตนเพื่อเข้าใช้งานข้อมูลของคุณ',
                    subtitle: 'ใช้ Face ID, Touch ID หรือวิธีที่อุปกรณ์รองรับ',
                    useFallback: false,
                    maxAttempts: 1
                });
            } else {
                const credentialId = await authenticateWithWebAuthn();

                // Save only the credential that was successfully authenticated.
                try {
                    localStorage.setItem(webPasskeyDeviceKey, credentialId);
                    setWebPasskeyRegisteredOnDevice(true);
                } catch (storageError) {
                    console.warn('Unable to save local Passkey device status:', storageError);
                }

                setBiometricEnabled(true);
                biometricEnabledRef.current = true;
            }

            autoPromptedRef.current = true;
            setPin('');
            setScreen('unlocked');
        } catch (biometricError) {
            console.error('Biometric authentication failed:', biometricError);
            autoPromptedRef.current = true;
            setError('ยืนยันตัวตนไม่สำเร็จ คุณสามารถใช้ PIN 6 หลักแทนได้');
        } finally {
            biometricPromptInProgressRef.current = false;
            setBusy(false);
        }
    }, [native, webPasskeyRegisteredOnDevice, webPasskeyDeviceKey]);
    biometricUnlockRef.current = unlockWithBiometric;

    useEffect(() => {
        let cancelled = false;

        const initialize = async () => {
            try {
                if (native) {
                    const availability = await NativeBiometric.isAvailable({ useFallback: false });
                    if (!cancelled) {
                        setBiometricAvailable(availability.isAvailable);
                    }
                } else {
                    const available = await isWebAuthnPlatformAuthenticatorAvailable();
                    if (!cancelled) setBiometricAvailable(available);
                }

                const pinStatus = await accountPin('status');
                if (cancelled) return;

                if (!pinStatus.hasPin) {
                    hasPinRef.current = false;
                    setScreen('setup');
                    return;
                }

                hasPinRef.current = true;

                let enabled = false;
                if (native) {
                    if (await hasStoredCredential(biometricServer)) {
                        const biometricRecord = await getStoredCredential(biometricServer);
                        enabled = biometricRecord.password === 'enabled';
                    }
                } else if (isWebAuthnAvailable()) {
                    try {
                        const credentials = await listWebAuthnCredentials();

                        // Only enable biometric unlock when this browser
                        // has authenticated a credential saved on this device.
                        const savedId = localStorage.getItem(webPasskeyDeviceKey);

                        const registeredHere = !!savedId
                            && savedId !== '1'
                            && credentials.some((credential) => credential.credential_id === savedId);

                        enabled = registeredHere;

                        if (!cancelled) {
                            setWebPasskeyRegisteredOnDevice(registeredHere);
                        }
                    } catch (credentialError) {
                        console.warn('Unable to list WebAuthn credentials:', credentialError);
                    }
                }

                if (cancelled) return;
                setBiometricEnabled(enabled);
                biometricEnabledRef.current = enabled;
                setScreen('locked');
            } catch (initializationError) {
                console.error('App lock initialization failed:', initializationError);
                if (!cancelled) {
                    setError('ไม่สามารถอ่านข้อมูลความปลอดภัยได้ กรุณาออกจากระบบแล้วเข้าสู่ระบบใหม่');
                    setScreen('locked');
                }
            }
        };

        void initialize();
        return () => { cancelled = true; };
    }, [native, biometricServer, webPasskeyDeviceKey]);


    useEffect(() => {
        if (!lockedUntil || lockedUntil <= Date.now()) return;
        const timeout = window.setTimeout(() => setLockedUntil(0), lockedUntil - Date.now());
        return () => window.clearTimeout(timeout);
    }, [lockedUntil]);

    useEffect(() => {
        if (native) {
            let listener: { remove: () => Promise<void> } | undefined;
            let disposed = false;

            void App.addListener('appStateChange', ({ isActive }) => {
                if (!isActive) {
                    if (biometricPromptInProgressRef.current) return;
                    if (hasPinRef.current && screenRef.current === 'unlocked') {
                        shouldRelockOnResumeRef.current = true;
                    }
                    return;
                }

                if (shouldRelockOnResumeRef.current) {
                    shouldRelockOnResumeRef.current = false;
                    autoPromptedRef.current = false;
                    setPinSettingsOpen(false);
                    setScreen('locked');
                }
            }).then((handle) => {
                if (disposed) void handle.remove();
                else listener = handle;
            }).catch((listenerError) => {
                console.error('Unable to register app lifecycle listener:', listenerError);
            });

            return () => {
                disposed = true;
                if (listener) void listener.remove();
            };
        }

        const onVisibilityChange = () => {
            if (document.visibilityState === 'hidden') {
                if (hasPinRef.current && screenRef.current === 'unlocked') {
                    shouldRelockOnResumeRef.current = true;
                }
                return;
            }

            if (document.visibilityState === 'visible' && shouldRelockOnResumeRef.current) {
                shouldRelockOnResumeRef.current = false;
                setPinSettingsOpen(false);
                setScreen('locked');
            }
        };

        document.addEventListener('visibilitychange', onVisibilityChange);
        return () => document.removeEventListener('visibilitychange', onVisibilityChange);
    }, [native]);

    const setupPin = async (event: FormEvent) => {
        event.preventDefault();
        setError('');
        if (!/^\d{6}$/.test(pin)) {
            setError('กรุณากำหนด PIN เป็นตัวเลข 6 หลัก');
            return;
        }
        if (pin !== confirmPin) {
            setError('PIN ทั้งสองช่องไม่ตรงกัน');
            return;
        }

        setBusy(true);
        try {
            await accountPin('set', { pin });
            hasPinRef.current = true;
            setPin('');
            setConfirmPin('');
            if (biometricAvailable) setScreen('enable-biometric');
            else setScreen('unlocked');
        } catch (setupError) {
            console.error('Unable to set account PIN:', setupError);
            const message = setupError instanceof Error ? setupError.message : '';
            if (message.includes('already exists') || message.includes('409')) {
                try {
                    const status = await accountPin('status');
                    if (status.hasPin) {
                        hasPinRef.current = true;
                        setScreen('locked');
                        setPin('');
                        setConfirmPin('');
                        setError('บัญชีนี้มี PIN อยู่แล้ว กรุณาใช้ PIN เดิมเพื่อปลดล็อก');
                        return;
                    }
                } catch {
                    // Keep the generic error below.
                }
            }
            setError(message || 'ตั้ง PIN ไม่สำเร็จ กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองอีกครั้ง');
        } finally {
            setBusy(false);
        }
    };

    const enableBiometric = async () => {
        setBusy(true);
        setError('');
        try {
            if (native) {
                await NativeBiometric.verifyIdentity({
                    title: 'เปิดใช้การยืนยันตัวตน',
                    reason: 'ยืนยันตัวตนเพื่อเปิดใช้การปลดล็อกแอป',
                    subtitle: 'ใช้ Face ID, Touch ID หรือวิธีที่อุปกรณ์รองรับ',
                    useFallback: false,
                    maxAttempts: 1
                });
                await setStoredCredential(biometricServer, 'biometric', 'enabled');
            } else {
                if (!await isWebAuthnPlatformAuthenticatorAvailable()) {
                    throw new Error('อุปกรณ์นี้ไม่พบระบบยืนยันตัวตนในเครื่อง หรือจำเป็นต้องใช้งานผ่าน HTTPS');
                }
                let credentialId: string;

                try {
                    credentialId = await registerWebAuthnCredential('This device');
                } catch (registrationError) {
                    const errorName =
                        typeof registrationError === 'object' &&
                        registrationError !== null &&
                        'name' in registrationError
                            ? String((registrationError as { name?: unknown }).name ?? '')
                            : '';

                    if (errorName !== 'InvalidStateError') {
                        throw registrationError;
                    }

                    // This authenticator already has a credential.
                    // Verify the existing Passkey instead of registering it again.
                    credentialId = await authenticateWithWebAuthn();
                }

                try {
                    localStorage.setItem(webPasskeyDeviceKey, credentialId);
                    setWebPasskeyRegisteredOnDevice(true);
                } catch (storageError) {
                    console.warn('Unable to save local Passkey device status:', storageError);
                }
            }

            setBiometricEnabled(true);
            biometricEnabledRef.current = true;
            setScreen('unlocked');
        } catch (biometricError) {
            console.error('Unable to enable biometric:', biometricError);
            setError('ยังเปิดใช้ Face ID / Touch ID ไม่สำเร็จ คุณสามารถใช้ PIN และลองอีกครั้งภายหลังได้');
        } finally {
            setBusy(false);
        }
    };

    const unlockWithPin = async (event: FormEvent) => {
        event.preventDefault();
        setError('');
        if (!/^\d{6}$/.test(pin)) {
            setError('กรุณากรอก PIN 6 หลัก');
            return;
        }

        setBusy(true);
        try {
            await accountPin('verify', { pin });
            setPin('');
            setLockedUntil(0);
            setScreen('unlocked');
        } catch (unlockError) {
            const message = unlockError instanceof Error ? unlockError.message : '';
            const retry = (unlockError as Error & { retryAfterSeconds?: number })?.retryAfterSeconds;
            setPin('');
            if (retry && retry > 0) {
                setLockedUntil(Date.now() + retry * 1000);
                setError(`PIN ผิดครบจำนวนครั้ง กรุณาลองใหม่ใน ${retry} วินาที`);
            } else if (message.includes('Incorrect PIN')) {
                setError('PIN ไม่ถูกต้อง กรุณาลองอีกครั้ง');
            } else {
                setError(message || 'ตรวจสอบ PIN ไม่สำเร็จ กรุณาลองใหม่');
            }
        } finally {
            setBusy(false);
        }
    };

    const closePinSettings = () => {
        if (busy) return;
        setPinSettingsOpen(false);
        setCurrentPin('');
        setNewPin('');
        setConfirmNewPin('');
        setError('');
        setSettingsMessage('');
    };

    const changePin = async (event: FormEvent) => {
        event.preventDefault();
        setError('');
        setSettingsMessage('');

        if (!/^\d{6}$/.test(currentPin)) {
            setError('PIN ปัจจุบันต้องเป็นตัวเลข 6 หลัก (ไม่ใช่รหัสผ่านอีเมล)');
            return;
        }
        if (!/^\d{6}$/.test(newPin)) {
            setError('PIN ใหม่ต้องเป็นตัวเลข 6 หลัก');
            return;
        }
        if (newPin !== confirmNewPin) {
            setError('PIN ใหม่ทั้งสองช่องไม่ตรงกัน');
            return;
        }
        if (newPin === currentPin) {
            setError('PIN ใหม่ต้องไม่ซ้ำกับ PIN ปัจจุบัน');
            return;
        }

        setBusy(true);
        try {
            await accountPin('change', { pin: currentPin, newPin });
            setCurrentPin('');
            setNewPin('');
            setConfirmNewPin('');
            setPinSettingsOpen(false);
            setSettingsMessage('เปลี่ยน PIN ของบัญชีเรียบร้อยแล้ว ทุกอุปกรณ์ใช้ PIN ใหม่ได้ทันที');
        } catch (changeError) {
            console.error('Unable to change account PIN:', changeError);
            const message = changeError instanceof Error ? changeError.message : '';
            const retry = (changeError as Error & { retryAfterSeconds?: number })?.retryAfterSeconds;
            if (retry && retry > 0) {
                setError(`กรอก PIN ผิดครบจำนวนครั้ง กรุณารอ ${retry} วินาที`);
            } else if (message.includes('Incorrect PIN')) {
                setError('PIN ปัจจุบันไม่ถูกต้อง');
                setCurrentPin('');
            } else {
                setError(message || 'เปลี่ยน PIN ไม่สำเร็จ กรุณาลองอีกครั้ง');
            }
        } finally {
            setBusy(false);
        }
    };

    const openForgotPinConfirmation = () => {
        if (busy) return;
        setError('');
        setRecoveryMessage('');
        setRecoveryPassword('');
        setRecoveryNewPin('');
        setRecoveryConfirmPin('');
        setPin('');
        setForgotPinConfirmOpen(true);
    };

    const cancelPinRecovery = () => {
        if (busy) return;
        setForgotPinConfirmOpen(false);
        setRecoveryPassword('');
        setRecoveryNewPin('');
        setRecoveryConfirmPin('');
        setRecoveryMessage('');
        setError('');
        setPin('');
    };

    const recoverPin = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (busy) return;

        setError('');
        setRecoveryMessage('');

        if (!recoveryPassword) {
            setError('กรุณากรอกรหัสผ่านบัญชี');
            return;
        }

        if (!/^\d{6}$/.test(recoveryNewPin)) {
            setError('PIN ใหม่ต้องเป็นตัวเลข 6 หลัก');
            return;
        }

        if (recoveryNewPin !== recoveryConfirmPin) {
            setError('PIN ใหม่ทั้งสองช่องไม่ตรงกัน');
            return;
        }

        setBusy(true);
        try {
            await recoverAccountPin(email, recoveryPassword, recoveryNewPin);

            hasPinRef.current = true;
            setPin('');
            setRecoveryPassword('');
            setRecoveryNewPin('');
            setRecoveryConfirmPin('');
            setForgotPinConfirmOpen(false);
            setScreen('locked');
            setError('');
            setRecoveryMessage('ตั้ง PIN ใหม่สำเร็จ กรุณาใช้ PIN ใหม่เพื่อปลดล็อก');
        } catch (recoveryError) {
            console.error('Account PIN recovery failed:', recoveryError);
            setError(
                recoveryError instanceof Error
                    ? recoveryError.message
                    : 'กู้คืน PIN ไม่สำเร็จ กรุณาลองอีกครั้ง'
            );
        } finally {
            setBusy(false);
        }
    };

    if (screen === 'unlocked' && !forgotPinConfirmOpen) {
        return (
            <LocalizedContent>
            <>
                {children}
                <button
                    type="button"
                    className="mobile-lock-settings-trigger"
                    onClick={() => {
                        setError('');
                        setSettingsMessage('');
                        setCurrentPin('');
                        setNewPin('');
                        setConfirmNewPin('');
                        setPinSettingsOpen(true);
                    }}
                    aria-label="ตั้งค่าความปลอดภัยและเปลี่ยน PIN"
                >
                    <span aria-hidden="true">⚙</span>
                    <span>ความปลอดภัย</span>
                </button>
                {settingsMessage && (
                    <div className="mobile-lock-settings-toast" role="status">
                        {settingsMessage}
                        <button type="button" onClick={() => setSettingsMessage('')} aria-label="ปิด">×</button>
                    </div>
                )}
                {pinSettingsOpen && (
                    <div className="mobile-lock-settings-backdrop" role="presentation" onClick={(event) => {
                        if (event.target === event.currentTarget) closePinSettings();
                    }}>
                        <section className="mobile-lock-settings-panel" role="dialog" aria-modal="true" aria-labelledby="mobile-lock-settings-title">
                            <div className="mobile-lock-settings-heading">
                                <div>
                                    <p className="mobile-lock-eyebrow">ACCOUNT SECURITY</p>
                                    <h2 id="mobile-lock-settings-title">เปลี่ยน PIN</h2>
                                </div>
                                <button type="button" className="mobile-lock-settings-close" onClick={closePinSettings} disabled={busy} aria-label="ปิด">×</button>
                            </div>
                            <p className="mobile-lock-description">กรอก PIN 6 หลักของบัญชี ไม่ใช่รหัสผ่านอีเมล การเปลี่ยน PIN จะมีผลกับทุกอุปกรณ์</p>

                            <div className="mobile-lock-settings-divider" />
                            <h3>การปลดล็อกด้วย Face ID / Touch ID</h3>

                            {!native && webPasskeyRegisteredOnDevice && (
                                <p className="mobile-lock-description" role="status">
                                    ✓ เปิดใช้ Face ID / Touch ID บนอุปกรณ์นี้แล้ว
                                </p>
                            )}

                            {!native && !webPasskeyRegisteredOnDevice && biometricEnabled && (
                                <p className="mobile-lock-description">
                                    บัญชีนี้มี Face ID / Touch ID ที่เปิดใช้ไว้แล้ว แต่เบราว์เซอร์นี้ยังไม่พบข้อมูลบนอุปกรณ์นี้ คุณสามารถเปิดใช้ Face ID / Touch ID บนอุปกรณ์นี้ได้
                                </p>
                            )}

                            {!native && biometricAvailable && !webPasskeyRegisteredOnDevice && (
                                <button
                                    className="mobile-lock-primary"
                                    type="button"
                                    onClick={() => void enableBiometric()}
                                    disabled={busy}
                                >
                                    {busy ? 'กำลังเปิดใช้…' : 'เปิดใช้ Face ID / Touch ID'}
                                </button>
                            )}

                            {native && !biometricEnabled && biometricAvailable && (
                                <button
                                    className="mobile-lock-primary"
                                    type="button"
                                    onClick={() => void enableBiometric()}
                                    disabled={busy}
                                >
                                    {busy ? 'กำลังเปิดใช้…' : 'เปิดใช้ Face ID / Touch ID'}
                                </button>
                            )}

                            {!biometricAvailable && !native && !biometricEnabled && (
                                <p className="mobile-lock-description">
                                    อุปกรณ์หรือเบราว์เซอร์นี้ยังไม่รองรับ Passkey หรือจำเป็นต้องใช้งานผ่าน HTTPS
                                </p>
                            )}

                            <div className="mobile-lock-settings-divider" />
                            <form className="mobile-lock-form" onSubmit={changePin}>
                                <label htmlFor="mobile-current-pin">PIN ปัจจุบัน (รหัสเดิมที่ใช้เข้าแอป)</label>
                                <input id="mobile-current-pin" type="password" inputMode="numeric" pattern="[0-9]*" autoComplete="current-password" maxLength={6} value={currentPin} onChange={(event) => setCurrentPin(event.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="••••••" required />
                                <label htmlFor="mobile-new-pin">PIN ใหม่</label>
                                <input id="mobile-new-pin" type="password" inputMode="numeric" pattern="[0-9]*" autoComplete="new-password" maxLength={6} value={newPin} onChange={(event) => setNewPin(event.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="••••••" required />
                                <label htmlFor="mobile-confirm-new-pin">ยืนยัน PIN ใหม่</label>
                                <input id="mobile-confirm-new-pin" type="password" inputMode="numeric" pattern="[0-9]*" autoComplete="new-password" maxLength={6} value={confirmNewPin} onChange={(event) => setConfirmNewPin(event.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="••••••" required />
                                {error && <p className="mobile-lock-error" role="alert">{error}</p>}
                                <button className="mobile-lock-primary" type="submit" disabled={busy}>{busy ? 'กำลังเปลี่ยน PIN…' : 'ยืนยันการเปลี่ยน PIN'}</button>
                            </form>
                            <div className="mobile-lock-settings-divider" />
                            <p className="mobile-lock-settings-recovery">หากจำ PIN ไม่ได้ การออกจากระบบจะไม่รีเซ็ต PIN คุณต้องยืนยันบัญชีผ่านขั้นตอนกู้คืนที่ปลอดภัยก่อนตั้ง PIN ใหม่</p>
                            <button className="mobile-lock-forgot" type="button" onClick={() => { closePinSettings(); openForgotPinConfirmation(); }} disabled={busy}>ลืม PIN? กู้คืนด้วยรหัสผ่านบัญชี</button>
                        </section>
                    </div>
                )}
            </>
            </LocalizedContent>
        );
    }

    if (forgotPinConfirmOpen) {
        return (
            <LocalizedContent>
            <main className="mobile-lock-screen">
                <section className="mobile-lock-card">
                    <div className="mobile-lock-mark">M</div>
                    <p className="mobile-lock-eyebrow">ACCOUNT RECOVERY</p>
                    <h1>กู้คืน PIN</h1>
                    <p className="mobile-lock-description">
                        ยืนยันรหัสผ่านบัญชี Chenaxo ก่อนตั้ง PIN ใหม่
                        การเปลี่ยน PIN จะมีผลกับทุกอุปกรณ์
                    </p>

                    <form className="mobile-lock-form" onSubmit={recoverPin}>
                        <label htmlFor="recovery-account-email">อีเมลบัญชี</label>
                        <input
                            id="recovery-account-email"
                            type="email"
                            value={email}
                            readOnly
                            autoComplete="username"
                        />

                        <label htmlFor="recovery-account-password">รหัสผ่านบัญชี</label>
                        <input
                            id="recovery-account-password"
                            type="password"
                            value={recoveryPassword}
                            onChange={(event) => setRecoveryPassword(event.target.value)}
                            autoComplete="current-password"
                            placeholder="รหัสผ่านบัญชี Chenaxo"
                            required
                        />

                        <label htmlFor="recovery-new-pin">PIN ใหม่ 6 หลัก</label>
                        <input
                            id="recovery-new-pin"
                            type="password"
                            inputMode="numeric"
                            pattern="[0-9]*"
                            maxLength={6}
                            autoComplete="new-password"
                            value={recoveryNewPin}
                            onChange={(event) => setRecoveryNewPin(event.target.value.replace(/\D/g, '').slice(0, 6))}
                            placeholder="••••••"
                            required
                        />

                        <label htmlFor="recovery-confirm-pin">ยืนยัน PIN ใหม่</label>
                        <input
                            id="recovery-confirm-pin"
                            type="password"
                            inputMode="numeric"
                            pattern="[0-9]*"
                            maxLength={6}
                            autoComplete="new-password"
                            value={recoveryConfirmPin}
                            onChange={(event) => setRecoveryConfirmPin(event.target.value.replace(/\D/g, '').slice(0, 6))}
                            placeholder="••••••"
                            required
                        />

                        {error && <p className="mobile-lock-error" role="alert">{error}</p>}

                        <button className="mobile-lock-primary" type="submit" disabled={busy}>
                            {busy ? 'กำลังยืนยันและตั้ง PIN ใหม่…' : 'ยืนยันและตั้ง PIN ใหม่'}
                        </button>
                    </form>

                    <button
                        className="mobile-lock-secondary"
                        type="button"
                        onClick={cancelPinRecovery}
                        disabled={busy}
                    >
                        กลับไปใช้ PIN เดิม
                    </button>

                    <button
                        className="mobile-lock-forgot"
                        type="button"
                        onClick={() => void onLogout()}
                        disabled={busy}
                    >
                        ออกจากระบบแทน
                    </button>
                </section>
            </main>
            </LocalizedContent>
        );
    }

    if (screen === 'checking') {
        return <LocalizedContent><main className="mobile-lock-screen"><section className="mobile-lock-card"><div className="mobile-lock-spinner" /><h1>กำลังตรวจสอบความปลอดภัย</h1><p>Monthly Income Manager</p></section></main></LocalizedContent>;
    }

    if (screen === 'setup') {
        return (
            <LocalizedContent>
            <main className="mobile-lock-screen">
                <section className="mobile-lock-card">
                    <div className="mobile-lock-mark">M</div>
                    <p className="mobile-lock-eyebrow">MONTHLY INCOME MANAGER</p>
                    <h1>ตั้งรหัส PIN</h1>
                    <p className="mobile-lock-description">กำหนด PIN 6 หลักสำหรับบัญชีนี้ โดยใช้ PIN เดียวกันได้ทุกอุปกรณ์</p>
                    <form onSubmit={setupPin} className="mobile-lock-form">
                        <label htmlFor="mobile-pin">PIN 6 หลัก</label>
                        <input ref={pinInputRef} id="mobile-pin" type="password" inputMode="numeric" pattern="[0-9]*" autoComplete="new-password" maxLength={6} value={pin} onChange={(event) => setPin(event.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="••••••" required />
                        <label htmlFor="mobile-pin-confirm">ยืนยัน PIN อีกครั้ง</label>
                        <input id="mobile-pin-confirm" type="password" inputMode="numeric" pattern="[0-9]*" autoComplete="new-password" maxLength={6} value={confirmPin} onChange={(event) => setConfirmPin(event.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="••••••" required />
                        {error && <p className="mobile-lock-error" role="alert">{error}</p>}
                        <button className="mobile-lock-primary" type="submit" disabled={busy}>{busy ? 'กำลังบันทึก…' : 'บันทึก PIN'}</button>
                    </form>
                </section>
            </main>
            </LocalizedContent>
        );
    }

    if (screen === 'enable-biometric') {
        return (
            <LocalizedContent>
            <main className="mobile-lock-screen">
                <section className="mobile-lock-card">
                    <div className="mobile-lock-biometric-icon">◎</div>
                    <p className="mobile-lock-eyebrow">เพิ่มความสะดวกและความปลอดภัย</p>
                    <h1>เปิดใช้ Face ID / Touch ID?</h1>
                    <p className="mobile-lock-description">{native ? 'ใช้ Face ID, Touch ID หรือวิธีที่อุปกรณ์รองรับ' : 'ใช้ Passkey ผ่าน Face ID, Touch ID, Windows Hello หรือวิธียืนยันตัวตนที่อุปกรณ์และเบราว์เซอร์รองรับ'} เพื่อปลดล็อกแอป โดยยังใช้ PIN 6 หลักเป็นวิธีสำรองได้</p>
                    {error && <p className="mobile-lock-error" role="alert">{error}</p>}
                    <button className="mobile-lock-primary" type="button" onClick={enableBiometric} disabled={busy}>{busy ? 'กำลังตรวจสอบ…' : 'เปิดใช้ Face ID / Touch ID'}</button>
                    <button className="mobile-lock-secondary" type="button" onClick={() => setScreen('unlocked')} disabled={busy}>ใช้ PIN อย่างเดียวก่อน</button>
                </section>
            </main>
            </LocalizedContent>
        );
    }

    return (
        <LocalizedContent>
        <main className="mobile-lock-screen">
            <section className="mobile-lock-card">
                <div className="mobile-lock-mark">M</div>
                <p className="mobile-lock-eyebrow">MONTHLY INCOME MANAGER</p>
                <h1>ปลดล็อกแอป</h1>
                <p className="mobile-lock-description">ยืนยันตัวตนเพื่อเข้าถึงข้อมูลรายรับของคุณ</p>
                {recoveryMessage && <p className="mobile-lock-settings-recovery" role="status">{recoveryMessage}</p>}
                {error && <p className="mobile-lock-error" role="alert">{error}</p>}

                {(biometricEnabled || (!native && webPasskeyRegisteredOnDevice)) ? (
                    <button
                        className="mobile-lock-biometric"
                        type="button"
                        onClick={() => void unlockWithBiometric()}
                        disabled={busy}
                    >
                        ◎　เข้าใช้งานด้วย Face ID / Touch ID
                    </button>
                ) : biometricAvailable ? (
                    <button
                        className="mobile-lock-biometric"
                        type="button"
                        onClick={() => void enableBiometric()}
                        disabled={busy}
                    >
                        {busy ? 'กำลังเปิดใช้…' : '＋　เปิดใช้ Face ID / Touch ID'}
                    </button>
                ) : null}

                <button
                    className="mobile-lock-secondary"
                    type="button"
                    onClick={() => setPinEntryVisible((visible) => !visible)}
                    disabled={busy}
                >
                    {pinEntryVisible ? 'ซ่อนช่อง PIN' : 'เข้าใช้งานด้วย PIN 6 หลัก'}
                </button>

                {pinEntryVisible && (
                    <form onSubmit={unlockWithPin} className="mobile-lock-form">
                        <label htmlFor="mobile-pin-unlock">PIN 6 หลัก</label>
                        <input ref={pinInputRef} id="mobile-pin-unlock" type="password" inputMode="numeric" pattern="[0-9]*" autoComplete="current-password" maxLength={6} value={pin} onChange={(event) => setPin(event.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="••••••" required />
                        <button className="mobile-lock-primary" type="submit" disabled={busy || (lockedUntil > Date.now())}>{busy ? 'กำลังตรวจสอบ…' : 'ปลดล็อกด้วย PIN'}</button>
                    </form>
                )}

                <button
                    className="mobile-lock-forgot"
                    type="button"
                    onClick={openForgotPinConfirmation}
                    disabled={busy}
                >
                    ลืม PIN? กู้คืนด้วยรหัสผ่านบัญชี
                </button>
            </section>
        </main>
        </LocalizedContent>
    );
}
