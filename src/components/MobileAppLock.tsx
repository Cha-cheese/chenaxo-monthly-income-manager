import { type FormEvent, type PropsWithChildren, useCallback, useEffect, useRef, useState } from 'react';
import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { NativeBiometric } from '@capgo/capacitor-native-biometric';
import '../styles/mobile-app-lock.css';

type Screen = 'checking' | 'setup' | 'enable-biometric' | 'locked' | 'unlocked';
type Props = PropsWithChildren<{
    userId: string;
    onLogout: () => Promise<void> | void;
}>;

const PBKDF2_ITERATIONS = 310_000;
const PIN_LENGTH = 6;

function bytesToHex(bytes: Uint8Array): string {
    return Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hex: string): Uint8Array {
    const result = new Uint8Array(hex.length / 2);
    for (let index = 0; index < result.length; index += 1) {
        result[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
    }
    return result;
}

async function hashPin(pin: string, saltHex: string): Promise<string> {
    const key = await crypto.subtle.importKey(
        'raw',
        new TextEncoder().encode(pin),
        'PBKDF2',
        false,
        ['deriveBits']
    );
    const derived = await crypto.subtle.deriveBits(
        {
            name: 'PBKDF2',
            salt: hexToBytes(saltHex),
            iterations: PBKDF2_ITERATIONS,
            hash: 'SHA-256'
        },
        key,
        256
    );
    return bytesToHex(new Uint8Array(derived));
}

function safeEqual(left: string, right: string): boolean {
    if (left.length !== right.length) return false;
    let difference = 0;
    for (let index = 0; index < left.length; index += 1) {
        difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
    }
    return difference === 0;
}

export default function MobileAppLock({ userId, onLogout, children }: Props) {
    const native = Capacitor.isNativePlatform();
    const pinServer = `monthly-income-manager:${userId}:pin`;
    const biometricServer = `monthly-income-manager:${userId}:biometric`;
    const attemptsServer = `monthly-income-manager:${userId}:pin-attempts`;

    const [screen, setScreen] = useState<Screen>(native ? 'checking' : 'unlocked');
    const [pin, setPin] = useState('');
    const [confirmPin, setConfirmPin] = useState('');
    const [biometricAvailable, setBiometricAvailable] = useState(false);
    const [biometricEnabled, setBiometricEnabled] = useState(false);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const [lockedUntil, setLockedUntil] = useState(0);
    const [pinSettingsOpen, setPinSettingsOpen] = useState(false);
    const [forgotPinConfirmOpen, setForgotPinConfirmOpen] = useState(false);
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

    const loadAttemptState = useCallback(async () => {
        try {
            const saved = await NativeBiometric.isCredentialsSaved({ server: attemptsServer });
            if (!saved.isSaved) return { attempts: 0, lockUntil: 0 };
            const data = await NativeBiometric.getCredentials({ server: attemptsServer });
            return {
                attempts: Math.max(0, Number.parseInt(data.username, 10) || 0),
                lockUntil: Math.max(0, Number.parseInt(data.password, 10) || 0)
            };
        } catch {
            return { attempts: 0, lockUntil: 0 };
        }
    }, [attemptsServer]);

    const saveAttemptState = useCallback(async (attempts: number, lockUntilValue: number) => {
        await NativeBiometric.setCredentials({
            server: attemptsServer,
            username: String(attempts),
            password: String(lockUntilValue)
        });
    }, [attemptsServer]);

    const biometricPromptInProgressRef = useRef(false);

    const unlockWithBiometric = useCallback(async () => {
        if (!biometricEnabledRef.current || biometricPromptInProgressRef.current) return;

        biometricPromptInProgressRef.current = true;
        setError('');
        setBusy(true);
        try {
            await NativeBiometric.verifyIdentity({
                title: 'ปลดล็อก Monthly Income Manager',
                reason: 'ยืนยันตัวตนเพื่อเข้าใช้งานข้อมูลของคุณ',
                subtitle: 'ใช้ Face ID, Touch ID หรือลายนิ้วมือ',
                useFallback: false,
                maxAttempts: 1
            });
            autoPromptedRef.current = true;
            await saveAttemptState(0, 0);
            setPin('');
            setScreen('unlocked');
        } catch {
            // Do not auto-prompt again after cancellation or failed recognition.
            // The user can still enter the PIN or manually retry Face ID.
            autoPromptedRef.current = true;
            setError('ยืนยันตัวตนไม่สำเร็จ คุณสามารถใช้ PIN 6 หลักแทนได้');
        } finally {
            biometricPromptInProgressRef.current = false;
            setBusy(false);
        }
    }, [saveAttemptState]);
    biometricUnlockRef.current = unlockWithBiometric;

    useEffect(() => {
        if (!native) return;
        let cancelled = false;

        const initialize = async () => {
            try {
                const availability = await NativeBiometric.isAvailable({ useFallback: false });
                if (!cancelled) setBiometricAvailable(availability.isAvailable && availability.strongBiometryIsAvailable);

                const pinSaved = await NativeBiometric.isCredentialsSaved({ server: pinServer });
                if (cancelled) return;

                if (!pinSaved.isSaved) {
                    hasPinRef.current = false;
                    setScreen('setup');
                    return;
                }

                // Read the stored record to fail closed if the secure vault cannot be read.
                const storedPin = await NativeBiometric.getCredentials({ server: pinServer });
                if (!storedPin.username || !storedPin.password) {
                    throw new Error('ข้อมูล PIN ใน Secure Storage ไม่สมบูรณ์');
                }
                hasPinRef.current = true;

                const biometricSaved = await NativeBiometric.isCredentialsSaved({ server: biometricServer });
                if (biometricSaved.isSaved) {
                    const biometricRecord = await NativeBiometric.getCredentials({ server: biometricServer });
                    const enabled = biometricRecord.password === 'enabled';
                    setBiometricEnabled(enabled);
                    biometricEnabledRef.current = enabled;
                }
                setScreen('locked');
            } catch (initializationError) {
                console.error('Mobile app lock initialization failed:', initializationError);
                setError('ไม่สามารถอ่านข้อมูลความปลอดภัยของอุปกรณ์ได้ กรุณาออกจากระบบแล้วเข้าสู่ระบบใหม่');
                setScreen('locked');
            }
        };

        void initialize();
        return () => { cancelled = true; };
    }, [native, pinServer, biometricServer]);

    useEffect(() => {
        if (screen !== 'locked' || !biometricEnabled || autoPromptedRef.current) return;
        autoPromptedRef.current = true;
        void unlockWithBiometric();
    }, [screen, biometricEnabled, unlockWithBiometric]);

    useEffect(() => {
        if (!lockedUntil || lockedUntil <= Date.now()) return;
        const timeout = window.setTimeout(() => setLockedUntil(0), lockedUntil - Date.now());
        return () => window.clearTimeout(timeout);
    }, [lockedUntil]);

    useEffect(() => {
        if (!native) return;
        let listener: { remove: () => Promise<void> } | undefined;
        let disposed = false;

        void App.addListener('appStateChange', ({ isActive }) => {
            if (!isActive) {
                // iOS may emit inactive while the native Face ID sheet is visible.
                // That transition is part of authentication, not a real app background.
                if (biometricPromptInProgressRef.current) return;

                // Only arm a new lock when the user backgrounds the already-unlocked app.
                // Never reset the auto-prompt guard while the lock screen is visible.
                if (hasPinRef.current && screenRef.current === 'unlocked') {
                    shouldRelockOnResumeRef.current = true;
                }
                return;
            }

            // Resume from a genuine background transition. The locked-screen effect
            // is the sole owner of automatic Face ID prompting.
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
            const salt = bytesToHex(crypto.getRandomValues(new Uint8Array(16)));
            const digest = await hashPin(pin, salt);
            await NativeBiometric.setCredentials({
                server: pinServer,
                username: salt,
                password: digest
            });
            await saveAttemptState(0, 0);
            hasPinRef.current = true;
            setPin('');
            setConfirmPin('');
            if (biometricAvailable) setScreen('enable-biometric');
            else setScreen('unlocked');
        } catch (setupError) {
            console.error('Unable to save app PIN:', setupError);
            setError('บันทึก PIN ใน Secure Storage ไม่สำเร็จ กรุณาลองอีกครั้ง');
        } finally {
            setBusy(false);
        }
    };

    const enableBiometric = async () => {
        setBusy(true);
        setError('');
        try {
            await NativeBiometric.verifyIdentity({
                title: 'เปิดใช้การยืนยันตัวตน',
                reason: 'ยืนยันตัวตนเพื่อเปิดใช้การปลดล็อกแอป',
                subtitle: 'Face ID, Touch ID หรือลายนิ้วมือ',
                useFallback: false,
                maxAttempts: 1
            });
            await NativeBiometric.setCredentials({
                server: biometricServer,
                username: 'biometric',
                password: 'enabled'
            });
            setBiometricEnabled(true);
            biometricEnabledRef.current = true;
            setScreen('unlocked');
        } catch {
            setError('ยังเปิดใช้ Biometric ไม่สำเร็จ คุณสามารถใช้ PIN และเปิด Biometric ภายหลังได้');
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
            const attemptState = await loadAttemptState();
            const now = Date.now();
            if (attemptState.lockUntil > now) {
                setLockedUntil(attemptState.lockUntil);
                setError(`ลองใหม่ได้ใน ${Math.ceil((attemptState.lockUntil - now) / 1000)} วินาที`);
                return;
            }

            const saved = await NativeBiometric.getCredentials({ server: pinServer });
            const candidate = await hashPin(pin, saved.username);
            if (safeEqual(candidate, saved.password)) {
                await saveAttemptState(0, 0);
                setPin('');
                setScreen('unlocked');
                return;
            }

            const nextAttempts = attemptState.lockUntil > 0 ? 1 : attemptState.attempts + 1;
            const nextLockUntil = nextAttempts >= 5 ? now + 60_000 : 0;
            await saveAttemptState(nextAttempts >= 5 ? 0 : nextAttempts, nextLockUntil);
            setLockedUntil(nextLockUntil);
            setPin('');
            setError(nextLockUntil ? 'PIN ไม่ถูกต้อง ใช้ PIN ผิดครบ 5 ครั้ง กรุณารอ 60 วินาที' : 'PIN ไม่ถูกต้อง กรุณาลองอีกครั้ง');
        } catch (unlockError) {
            console.error('PIN verification failed:', unlockError);
            setError('ตรวจสอบ PIN ไม่สำเร็จ กรุณาลองใหม่');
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
            setError(`PIN ปัจจุบันต้องมีตัวเลขครบ ${PIN_LENGTH} หลัก (ใช้ PIN ปลดล็อกแอป ไม่ใช่รหัสผ่านอีเมล)`);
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
            const attemptState = await loadAttemptState();
            const now = Date.now();
            if (attemptState.lockUntil > now) {
                setError(`ลองใหม่ได้ใน ${Math.ceil((attemptState.lockUntil - now) / 1000)} วินาที`);
                return;
            }

            const saved = await NativeBiometric.getCredentials({ server: pinServer });
            const candidate = await hashPin(currentPin, saved.username);
            if (!safeEqual(candidate, saved.password)) {
                const nextAttempts = attemptState.lockUntil > 0 ? 1 : attemptState.attempts + 1;
                const nextLockUntil = nextAttempts >= 5 ? now + 60_000 : 0;
                await saveAttemptState(nextAttempts >= 5 ? 0 : nextAttempts, nextLockUntil);
                setError(nextLockUntil
                    ? 'PIN ปัจจุบันไม่ถูกต้อง ใช้ผิดครบ 5 ครั้ง กรุณารอ 60 วินาที'
                    : 'PIN ปัจจุบันไม่ถูกต้อง');
                setCurrentPin('');
                return;
            }

            const salt = bytesToHex(crypto.getRandomValues(new Uint8Array(16)));
            const digest = await hashPin(newPin, salt);
            await NativeBiometric.setCredentials({
                server: pinServer,
                username: salt,
                password: digest
            });
            await saveAttemptState(0, 0);
            setCurrentPin('');
            setNewPin('');
            setConfirmNewPin('');
            setPinSettingsOpen(false);
            setSettingsMessage('เปลี่ยน PIN เรียบร้อยแล้ว');
        } catch (changeError) {
            console.error('Unable to change app PIN:', changeError);
            setError('เปลี่ยน PIN ไม่สำเร็จ กรุณาลองอีกครั้ง');
        } finally {
            setBusy(false);
        }
    };

    const openForgotPinConfirmation = () => {
        if (busy) return;
        setError('');
        setPin('');
        setForgotPinConfirmOpen(true);
    };

    const forgotPinAndLogout = async () => {
        setBusy(true);
        setError('');
        try {
            // Sign out first. If sign-out fails, keep the existing PIN so the
            // user is not left with an authenticated session and no local lock.
            await onLogout();
            await Promise.all([
                NativeBiometric.deleteCredentials({ server: pinServer }).catch(() => undefined),
                NativeBiometric.deleteCredentials({ server: biometricServer }).catch(() => undefined),
                NativeBiometric.deleteCredentials({ server: attemptsServer }).catch(() => undefined)
            ]);
            hasPinRef.current = false;
        } catch (logoutError) {
            console.error('Forgot PIN sign-out failed:', logoutError);
            setError('ออกจากระบบไม่สำเร็จ กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองอีกครั้ง');
        } finally {
            setBusy(false);
        }
    };

    if (!native) return <>{children}</>;

    if (screen === 'unlocked') {
        return (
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
                            <p className="mobile-lock-description">กรอก PIN 6 หลักที่ใช้ปลดล็อกแอปบนอุปกรณ์นี้ ไม่ใช่รหัสผ่านอีเมล จากนั้นจึงตั้ง PIN ใหม่</p>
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
                            <p className="mobile-lock-settings-recovery">หากจำ PIN ปัจจุบันไม่ได้ ให้เลือกออกจากระบบ แล้วเข้าสู่ระบบด้วยบัญชีของคุณเพื่อกำหนด PIN ใหม่</p>
                            <button className="mobile-lock-forgot" type="button" onClick={() => { closePinSettings(); openForgotPinConfirmation(); }} disabled={busy}>ลืม PIN? ออกจากระบบเพื่อยืนยันบัญชี</button>
                        </section>
                    </div>
                )}
            </>
        );
    }

    if (forgotPinConfirmOpen) {
        return (
            <main className="mobile-lock-screen">
                <section className="mobile-lock-card">
                    <div className="mobile-lock-mark">M</div>
                    <p className="mobile-lock-eyebrow">ACCOUNT RECOVERY</p>
                    <h1>ยืนยันการออกจากระบบ</h1>
                    <p className="mobile-lock-description">ระบบจะออกจากบัญชีนี้และลบ PIN กับการตั้งค่า Biometric ที่บันทึกไว้ในอุปกรณ์ หลังจากนั้นคุณต้องเข้าสู่ระบบด้วยอีเมลและรหัสผ่านบัญชีอีกครั้ง เพื่อตั้ง PIN ใหม่</p>
                    {error && <p className="mobile-lock-error" role="alert">{error}</p>}
                    <button className="mobile-lock-primary" type="button" onClick={() => void forgotPinAndLogout()} disabled={busy}>{busy ? 'กำลังออกจากระบบ…' : 'ยืนยันออกจากระบบ'}</button>
                    <button className="mobile-lock-secondary" type="button" onClick={() => { if (busy) return; setForgotPinConfirmOpen(false); setError(''); setPin(''); }} disabled={busy}>กลับไปใช้ PIN เดิม</button>
                </section>
            </main>
        );
    }

    if (screen === 'checking') {
        return <main className="mobile-lock-screen"><section className="mobile-lock-card"><div className="mobile-lock-spinner" /><h1>กำลังตรวจสอบความปลอดภัย</h1><p>Monthly Income Manager</p></section></main>;
    }

    if (screen === 'setup') {
        return (
            <main className="mobile-lock-screen">
                <section className="mobile-lock-card">
                    <div className="mobile-lock-mark">M</div>
                    <p className="mobile-lock-eyebrow">MONTHLY INCOME MANAGER</p>
                    <h1>ตั้งรหัส PIN</h1>
                    <p className="mobile-lock-description">กำหนด PIN 6 หลักสำหรับปลดล็อกแอปบนอุปกรณ์นี้</p>
                    <form onSubmit={setupPin} className="mobile-lock-form">
                        <label htmlFor="mobile-pin">PIN 6 หลัก</label>
                        <input ref={pinInputRef} id="mobile-pin" type="password" inputMode="numeric" pattern="[0-9]*" autoComplete="new-password" maxLength={6} value={pin} onChange={(event) => setPin(event.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="••••••" required />
                        <label htmlFor="mobile-pin-confirm">ยืนยัน PIN อีกครั้ง</label>
                        <input id="mobile-pin-confirm" type="password" inputMode="numeric" pattern="[0-9]*" autoComplete="new-password" maxLength={6} value={confirmPin} onChange={(event) => setConfirmPin(event.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="••••••" required />
                        {error && <p className="mobile-lock-error" role="alert">{error}</p>}
                        <button className="mobile-lock-primary" type="submit" disabled={busy}>{busy ? 'กำลังบันทึก…' : 'บันทึก PIN'}</button>
                    </form>
                    <p className="mobile-lock-footnote">PIN จะถูกเก็บใน Secure Storage ของอุปกรณ์ ไม่เก็บเป็นข้อความธรรมดา</p>
                </section>
            </main>
        );
    }

    if (screen === 'enable-biometric') {
        return (
            <main className="mobile-lock-screen">
                <section className="mobile-lock-card">
                    <div className="mobile-lock-biometric-icon">◎</div>
                    <p className="mobile-lock-eyebrow">เพิ่มความสะดวกและความปลอดภัย</p>
                    <h1>เปิดใช้ Biometric?</h1>
                    <p className="mobile-lock-description">ใช้ Face ID, Touch ID หรือลายนิ้วมือเพื่อปลดล็อกแอป โดยยังใช้ PIN 6 หลักเป็นวิธีสำรองได้</p>
                    {error && <p className="mobile-lock-error" role="alert">{error}</p>}
                    <button className="mobile-lock-primary" type="button" onClick={enableBiometric} disabled={busy}>{busy ? 'กำลังตรวจสอบ…' : 'เปิดใช้ Biometric'}</button>
                    <button className="mobile-lock-secondary" type="button" onClick={() => setScreen('unlocked')} disabled={busy}>ใช้ PIN อย่างเดียวก่อน</button>
                </section>
            </main>
        );
    }

    return (
        <main className="mobile-lock-screen">
            <section className="mobile-lock-card">
                <div className="mobile-lock-mark">M</div>
                <p className="mobile-lock-eyebrow">MONTHLY INCOME MANAGER</p>
                <h1>ปลดล็อกแอป</h1>
                <p className="mobile-lock-description">ยืนยันตัวตนเพื่อเข้าถึงข้อมูลรายรับของคุณ</p>
                {biometricEnabled && <button className="mobile-lock-biometric" type="button" onClick={() => void unlockWithBiometric()} disabled={busy}>◎　ปลดล็อกด้วย Face ID / ลายนิ้วมือ</button>}
                <form onSubmit={unlockWithPin} className="mobile-lock-form">
                    <label htmlFor="mobile-pin-unlock">PIN 6 หลัก</label>
                    <input ref={pinInputRef} id="mobile-pin-unlock" type="password" inputMode="numeric" pattern="[0-9]*" autoComplete="current-password" maxLength={6} value={pin} onChange={(event) => setPin(event.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="••••••" required />
                    {error && <p className="mobile-lock-error" role="alert">{error}</p>}
                    <button className="mobile-lock-primary" type="submit" disabled={busy || (lockedUntil > Date.now())}>{busy ? 'กำลังตรวจสอบ…' : 'ปลดล็อกด้วย PIN'}</button>
                </form>
                <button className="mobile-lock-forgot" type="button" onClick={openForgotPinConfirmation} disabled={busy}>ลืม PIN? ออกจากระบบเพื่อตั้งใหม่</button>
            </section>
        </main>
    );
}
