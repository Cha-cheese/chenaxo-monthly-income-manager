
import { useCallback, useEffect, useMemo, useState } from 'react';
import './styles/auth.css';
import { supabase, money } from './lib';
import {
    LayoutDashboard,
    CalendarDays,
    Users,
    History,
    ReceiptText,
    ChartNoAxesCombined,
    Search,
    Plus,
    ArrowUpRight,
    Wallet,
    Menu,
    LogOut,
    UserRound,
    Mail,
    X,
    ChevronLeft,
    ChevronRight,
    Sun,
    Moon,
    Eye,
    EyeOff
} from 'lucide-react';

import DashboardPage from './components/DashboardPage';
import MemberTable from './components/MemberTable';
import MemberDetailPage from './components/MemberDetailPage';
import BillingPage from './components/BillingPage';
import HistoryPage from './components/HistoryPage';
import ReportPage from './components/ReportPage';
import { useLanguage, type TranslationKey, LocalizedContent } from './i18n';
import MobileAppLock from './components/MobileAppLock';
import MemberImportModal, { type ImportedMember } from './components/MemberImportModal';
import HistoricalEntryPage from './components/HistoricalEntryPage';

type Tab = 'ภาพรวม' | 'ปฏิทิน' | 'สมาชิก' | 'บิลรายเดือน' | 'ประวัติ' | 'รายงาน';

type Member = {
    id: string;
    nickname: string;
    surname: string;
    notes: string | null;
    amount: number;
    dueDay: number;
    active: boolean;
    createdAt: string;
    paymentSummary?: {
        paid: number;
        partial: number;
        overdue: number;
        unpaid: number;
        notDue: number;
        billCount: number;
    };
};

const nav: { label: Tab; icon: any }[] = [
    { label: 'ภาพรวม', icon: LayoutDashboard },
    { label: 'ปฏิทิน', icon: CalendarDays },
    { label: 'สมาชิก', icon: Users },
    { label: 'บิลรายเดือน', icon: ReceiptText },
    { label: 'ประวัติ', icon: History },
    { label: 'รายงาน', icon: ChartNoAxesCombined }
];

const navTranslationKeys: Record<Tab, TranslationKey> = {
    'ภาพรวม': 'overview',
    'ปฏิทิน': 'calendar',
    'สมาชิก': 'members',
    'บิลรายเดือน': 'billing',
    'ประวัติ': 'history',
    'รายงาน': 'reports'
};

function localDateString() {
    const date = new Date();
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');

    return `${year}-${month}-${day}`;
}


function getAuthErrorMessage(error: unknown, language: 'th' | 'en') {
  const message = error instanceof Error ? error.message.toLowerCase() : '';

  const translations: [string[], string, string][] = [
    [
      ['invalid login credentials', 'invalid_credentials'],
      'อีเมลหรือรหัสผ่านไม่ถูกต้อง',
      'Incorrect email or password.'
    ],
    [
      ['email not confirmed', 'email_not_confirmed'],
      'กรุณายืนยันอีเมลก่อนเข้าสู่ระบบ',
      'Please confirm your email before signing in.'
    ],
    [
      ['user already registered'],
      'ไม่สามารถสมัครบัญชีด้วยข้อมูลนี้ได้',
      'Unable to register with these details.'
    ],
    [
      ['password should be at least', 'weak_password'],
      'รหัสผ่านไม่ปลอดภัยหรือสั้นเกินไป',
      'Password is too weak or too short.'
    ],
    [
      ['invalid email'],
      'รูปแบบอีเมลไม่ถูกต้อง',
      'Invalid email address.'
    ],
    [
      ['rate limit', 'too many requests', 'over_email_send_rate_limit'],
      'ส่งคำขอบ่อยเกินไป กรุณารอสักครู่แล้วลองใหม่',
      'Too many requests. Please wait and try again.'
    ],
    [
      ['expired', 'otp_expired', 'invalid token'],
      'ลิงก์หมดอายุหรือไม่ถูกต้อง กรุณาขอลิงก์ใหม่',
      'This link has expired or is invalid. Please request a new one.'
    ]
  ];

  for (const [keywords, thai, english] of translations) {
    if (keywords.some(keyword => message.includes(keyword))) {
      return language === 'th' ? thai : english;
    }
  }

  return language === 'th'
    ? 'เกิดข้อผิดพลาด กรุณาลองใหม่อีกครั้ง'
    : 'Something went wrong. Please try again.';
}


export default function App() {
    const { language, setLanguage, t } = useLanguage();

    // ==============================
    // STATE
    // ==============================

    const [tab, setTab] = useState<Tab>('ภาพรวม');
    const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
    const [profileOpen, setProfileOpen] = useState(false);
    const [quickPay, setQuickPay] = useState(false);
    const [theme, setTheme] = useState<'light' | 'dark'>(() => {
        const saved = localStorage.getItem('monthly-income-theme');
        return saved === 'dark' ? 'dark' : 'light';
    });

    useEffect(() => {
        document.documentElement.dataset.theme = theme;
        localStorage.setItem('monthly-income-theme', theme);
    }, [theme]);

    const [members, setMembers] = useState<Member[]>([]);
    const [recentlyImportedMembers, setRecentlyImportedMembers] = useState<{ nickname: string; surname: string }[]>([]);
    const [query, setQuery] = useState('');
    const [month, setMonth] = useState(new Date());

    type CalendarItem = {
        id: string;
        memberId: string;
        nickname: string;
        surname: string;
        amount: number;
        dueDate: string;
    };

    const [calendarItems, setCalendarItems] = useState<CalendarItem[]>([]);
    const [calendarLoading, setCalendarLoading] = useState(false);
    const [calendarError, setCalendarError] = useState('');

    const [showAdd, setShowAdd] = useState(false);
    const [showImport, setShowImport] = useState(false);
    const [showHistoricalEntry, setShowHistoricalEntry] = useState(false);
    const [importingMembers, setImportingMembers] = useState(false);
    const [showEdit, setShowEdit] = useState(false);
    const [editingMember, setEditingMember] = useState<Member | null>(null);
    const [selectedMember, setSelectedMember] = useState<Member | null>(null);

    const [name, setName] = useState('');
    const [surname, setSurname] = useState('');
    const [notes, setNotes] = useState('');
    const [amount, setAmount] = useState('');
    const [due, setDue] = useState('');

    const [session, setSession] = useState<any>(null);
    useEffect(() => {
        setRecentlyImportedMembers([]);
    }, [session?.user?.id]);
    const [authInitializing, setAuthInitializing] = useState(true);

    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [authError, setAuthError] = useState('');
    const [authNotice, setAuthNotice] = useState('');
    const [authMode, setAuthMode] = useState<
        'login' | 'signup' | 'reset' | 'update-password'
    >('login');
    const [confirmPassword, setConfirmPassword] = useState('');
    const [showPassword, setShowPassword] = useState(false);
    const [showConfirmPassword, setShowConfirmPassword] = useState(false);
    const [loading, setLoading] = useState(false);

    const [membersLoading, setMembersLoading] = useState(false);
    const [membersError, setMembersError] = useState('');

    const [memberSaving, setMemberSaving] = useState(false);
    const [saveMode, setSaveMode] = useState<'add' | 'edit' | null>(null);
    const [memberAction, setMemberAction] = useState<{
        type: 'toggle' | 'delete';
        member: Member;
    } | null>(null);
    const [memberError, setMemberError] = useState('');
    const [bulkMemberSaving, setBulkMemberSaving] = useState(false);


    // ==============================
    // AUTHENTICATION
    // ==============================

   useEffect(() => {
        if (!supabase) {
            setAuthInitializing(false);
            return;
        }

        let active = true;
        const isEmailConfirmation =
            new URLSearchParams(window.location.search).get('email-confirmed') === '1';

        if (isEmailConfirmation) {
            setAuthMode('login');
            setPassword('');
            setConfirmPassword('');
            setAuthError('');
        }

        const {
            data: { subscription }
        } = supabase.auth.onAuthStateChange((event, newSession) => {
            if (!active) return;

                        setSession(newSession);
            setAuthInitializing(false);

            if (event === 'PASSWORD_RECOVERY') {
                setAuthMode('update-password');
                setPassword('');
                setConfirmPassword('');
                setAuthError('');
                setAuthNotice('');
            }
        });

        supabase.auth.getSession()
            .then(({ data, error }) => {
                if (!active) return;

                if (error) {
                    console.error('Get session error:', error);
                    return;
                }

                if (isEmailConfirmation) {
                    setSession(data.session);
                    setAuthMode('login');
                    setPassword('');
                    setConfirmPassword('');
                    window.history.replaceState({}, document.title, window.location.pathname);
                    setAuthNotice(
                        language === 'th'
                            ? 'ยืนยันอีเมลสำเร็จแล้ว กรุณาเข้าสู่ระบบ'
                            : 'Email confirmed. Please sign in.'
                    );
                    return;
                }

                setSession(data.session);
            })
            .catch(error => {
                if (active) console.error('Get session error:', error);
            })
            .finally(() => {
                if (active) setAuthInitializing(false);
            });

        return () => {
            active = false;
            subscription.unsubscribe();
        };
    }, []);

    async function login(e: React.FormEvent) {
        e.preventDefault();

        if (!supabase) {
            setAuthError('ไม่พบการตั้งค่า Supabase');
            return;
        }

        setLoading(true);
        setAuthError('');

        try {
            const { error } = await supabase.auth.signInWithPassword({
                email,
                password
            });

            if (error) throw error;

        } catch (error) {
          setAuthError(getAuthErrorMessage(error, language));
        } finally {
            setLoading(false);
        }
    }

    async function signup(e: React.FormEvent) {
        e.preventDefault();
        if (!supabase) { setAuthError('ไม่พบการตั้งค่า Supabase'); return; }
        if (password.length < 8) { setAuthError('รหัสผ่านต้องมีอย่างน้อย 8 ตัวอักษร'); return; }
        if (password !== confirmPassword) { setAuthError('รหัสผ่านทั้งสองช่องไม่ตรงกัน'); return; }
        setLoading(true); setAuthError(''); setAuthNotice('');
        try {
            const { data, error } = await supabase.auth.signUp({
                email: email.trim(),
                password,
                options: { emailRedirectTo: "https://" + "chenaxo.pages.dev/auth-confirmed.html" }
            });
            if (error) throw error;

            // Supabase returns empty identities for an existing email
            // in configurations that conceal duplicate registrations.
            if (
                data.user &&
                Array.isArray(data.user.identities) &&
                data.user.identities.length === 0
            ) {
                setAuthMode('login');
                setPassword('');
                setConfirmPassword('');
                setShowPassword(false);
                setShowConfirmPassword(false);
                setAuthNotice(
                    language === 'th'
                        ? 'อีเมลนี้มีบัญชีอยู่แล้ว กรุณาเข้าสู่ระบบ หรือเลือก “ลืมรหัสผ่าน” หากจำรหัสผ่านไม่ได้'
                        : 'This email is already registered. Please sign in or use “Forgot password” if needed.'
                );
            } else if (data.session) {
                setAuthNotice(
                    language === 'th'
                        ? 'สมัครสมาชิกสำเร็จ กำลังเข้าสู่ระบบ'
                        : 'Account created successfully. Signing in...'
                );
            } else {
                setAuthNotice(
                    language === 'th'
                        ? 'รับคำขอสมัครสมาชิกแล้ว หากยังไม่ได้ลงทะเบียน ระบบจะส่งอีเมลยืนยันให้ กรุณาตรวจสอบกล่องจดหมายและ Spam'
                        : 'Sign-up request received. If registration is available for this email, a confirmation email will be sent. Please check your inbox and spam folder.'
                );
            }
        } catch (error) {
          setAuthError(getAuthErrorMessage(error, language));
        } finally { setLoading(false); }
    }


async function resetPassword(e: React.FormEvent) {
        e.preventDefault();
        if (!supabase) { setAuthError('ไม่พบการตั้งค่า Supabase'); return; }
        if (!email.trim()) { setAuthError('กรุณากรอกอีเมลก่อน'); return; }
        setLoading(true); setAuthError(''); setAuthNotice('');
        try {
            const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
                redirectTo: "https://" + "chenaxo.pages.dev/"
            });
            if (error) throw error;
            setAuthNotice(
                language === 'th'
                    ? 'ส่งคำขอรีเซ็ตรหัสผ่านแล้ว กรุณาตรวจสอบกล่องจดหมายและ Spam หากไม่พบอีเมล โปรดลองอีกครั้งภายหลัง'
                    : 'Password reset request submitted. Please check your inbox and spam folder. If no email arrives, try again later.'
            );
        } catch (error) {
          setAuthError(getAuthErrorMessage(error, language));
        } finally { setLoading(false); }
    }


async function updatePassword(e: React.FormEvent) {
    e.preventDefault();

    if (!supabase) {
        setAuthError('ไม่พบการตั้งค่า Supabase');
        return;
    }

    if (password.length < 8) {
        setAuthError(
        language === 'th'
            ? 'รหัสผ่านต้องมีอย่างน้อย 8 ตัวอักษร'
            : 'Password must be at least 8 characters.'
        );
        return;
    }

    if (password !== confirmPassword) {
        setAuthError(
        language === 'th'
            ? 'รหัสผ่านทั้งสองช่องไม่ตรงกัน'
            : 'Passwords do not match.'
        );
        return;
    }

    setLoading(true);
    setAuthError('');
    setAuthNotice('');

    try {
        const { error } = await supabase.auth.updateUser({
        password
        });

        if (error) throw error;

        await supabase.auth.signOut({ scope: 'local' });

        setSession(null);
        setPassword('');
        setConfirmPassword('');
        setAuthMode('login');

        setAuthNotice(
        language === 'th'
            ? 'เปลี่ยนรหัสผ่านสำเร็จ กรุณาเข้าสู่ระบบด้วยรหัสผ่านใหม่'
            : 'Password updated. Please sign in with your new password.'
        );
    } catch (error) {
        setAuthError(getAuthErrorMessage(error, language));
    } finally {
        setLoading(false);
    }
    }

    async function logout() {
        // Forgot PIN must return to a clean login screen on this device.
        // Use local scope so other signed-in devices are not logged out.
        if (supabase) {
            const { error } = await supabase.auth.signOut({ scope: 'local' });
            if (error) throw error;
        }
        setSession(null);
        setMembers([]);
        setEmail('');
        setPassword('');
        setConfirmPassword('');
        setAuthMode('login');
        setAuthError('');
        setAuthNotice('');
    }


    // ==============================
    // LOAD MEMBERS FROM SUPABASE
    // ==============================

    const loadMembers = useCallback(async (): Promise<boolean> => {
        if (!supabase || !session) return false;

        setMembersLoading(true);
        setMembersError('');

        try {
            const today = localDateString();

            // Load members
            const {
                data: memberRows,
                error: memberLoadError
            } = await supabase
                .from('members')
                .select('id, nickname, surname, notes, active, created_at')
                .order('created_at', { ascending: true });

            if (memberLoadError) throw memberLoadError;

            // Load current billing settings
            const {
                data: billingRows,
                error: billingError
            } = await supabase
                .from('member_billing_settings')
                .select('member_id, monthly_amount, due_day, effective_from, effective_to')
                .order('effective_from', { ascending: false });

            if (billingError) throw billingError;

            // Payment status is calculated only from real bills and non-voided payments.
            const [
                { data: billRows, error: billError },
                { data: paymentRows, error: paymentError },
                { data: historicalRows, error: historicalError }
            ] = await Promise.all([
                supabase
                    .from('monthly_bills')
                    .select('id, member_id, amount_due, due_date'),
                supabase
                    .from('payments')
                    .select('bill_id, amount, voided_at'),
                supabase
                    .from('historical_records')
                    .select('member_id, amount_due, due_date, payments')
            ]);

            if (billError) throw billError;
            if (paymentError) throw paymentError;
            if (historicalError) throw historicalError;

            const paidByBill: Record<string, number> = {};
            for (const payment of paymentRows ?? []) {
                if (payment.voided_at) continue;
                paidByBill[payment.bill_id] =
                    (paidByBill[payment.bill_id] ?? 0) + Number(payment.amount);
            }

            const summaryByMember: Record<string, {
                paid: number;
                partial: number;
                overdue: number;
                unpaid: number;
                notDue: number;
                billCount: number;
            }> = {};

            for (const bill of billRows ?? []) {
                const summary = summaryByMember[bill.member_id] ??= {
                    paid: 0,
                    partial: 0,
                    overdue: 0,
                    unpaid: 0,
                    notDue: 0,
                    billCount: 0
                };
                summary.billCount += 1;

                const due = Number(bill.amount_due);
                const paid = Math.round((paidByBill[bill.id] ?? 0) * 100) / 100;
                const balance = Math.round((due - paid) * 100) / 100;

                if (balance <= 0) {
                    summary.paid += 1;
                } else if (bill.due_date > today) {
                    summary.notDue += 1;
                } else if (bill.due_date < today) {
                    summary.overdue += 1;
                } else if (paid > 0) {
                    summary.partial += 1;
                } else {
                    summary.unpaid += 1;
                }
            }

            // Historical bills count toward member payment status,
            // but remain excluded from actual income and reports.
            for (const record of historicalRows ?? []) {
                const summary = summaryByMember[record.member_id] ??= {
                    paid: 0,
                    partial: 0,
                    overdue: 0,
                    unpaid: 0,
                    notDue: 0,
                    billCount: 0
                };

                summary.billCount += 1;

                const due = Number(record.amount_due);
                const paid = (Array.isArray(record.payments) ? record.payments : [])
                    .reduce((sum, payment) => sum + Number(payment.amount || 0), 0);
                const balance = Math.round((due - paid) * 100) / 100;

                if (balance <= 0) {
                    summary.paid += 1;
                } else if (record.due_date < today) {
                    summary.overdue += 1;
                } else if (record.due_date > today) {
                    summary.notDue += 1;
                } else if (paid > 0) {
                    summary.partial += 1;
                } else {
                    summary.unpaid += 1;
                }
            }

            // Match billing settings with members
            const billingByMember: Record<string, {
                monthly_amount: number;
                due_day: number;
                effective_from: string;
                effective_to: string | null;
            }> = {};

            for (const row of billingRows ?? []) {
                const existing = billingByMember[row.member_id];

                const isCurrent =
                    row.effective_from <= today &&
                    (!row.effective_to || row.effective_to >= today);

                const existingIsCurrent = existing &&
                    existing.effective_from <= today &&
                    (!existing.effective_to || existing.effective_to >= today);

                const isFuture = row.effective_from > today;
                const existingIsFuture = existing && existing.effective_from > today;

                const shouldReplace =
                    !existing ||
                    (isCurrent && !existingIsCurrent) ||
                    (!isCurrent && !existingIsCurrent && (
                        (isFuture && (!existingIsFuture ||
                            row.effective_from < existing.effective_from)) ||
                        (!isFuture && !existingIsFuture &&
                            row.effective_from > existing.effective_from)
                    ));

                if (shouldReplace) {
                    billingByMember[row.member_id] = {
                        monthly_amount: Number(row.monthly_amount),
                        due_day: Number(row.due_day),
                        effective_from: row.effective_from,
                        effective_to: row.effective_to
                    };
                }
            }

            const result: Member[] = (memberRows ?? []).map((row) => {
                const billing = billingByMember[row.id];

                return {
                    id: row.id,
                    nickname: row.nickname,
                    surname: row.surname,
                    notes: row.notes,
                    amount: billing?.monthly_amount ?? 0,
                    dueDay: billing?.due_day ?? 1,
                    active: row.active,
                    createdAt: row.created_at,
                    paymentSummary: summaryByMember[row.id] ?? {
                        paid: 0, partial: 0, overdue: 0, unpaid: 0,
                        notDue: 0, billCount: 0
                    }
                };
            });

            setMembers(result);
            return true;

        } catch (error) {
            console.error('Load members error:', error);

            setMembersError(
                error instanceof Error
                    ? error.message
                    : 'ไม่สามารถโหลดข้อมูลสมาชิกได้'
            );
            return false;

        } finally {
            setMembersLoading(false);
        }
    }, [session]);


    // Load members after login
    useEffect(() => {
        if (session) {
            void loadMembers();
        } else {
            setMembers([]);
        }
    }, [session, loadMembers]);

    // Automatically ensure bills for the current month after login
useEffect(() => {
    if (!supabase || !session) return;

    let cancelled = false;

    async function ensureMonthlyBills() {
        const today = new Date();

        const monthStart = [
            today.getFullYear(),
            String(today.getMonth() + 1).padStart(2, '0'),
            '01'
        ].join('-');

        const { error } = await supabase!.rpc(
            'ensure_monthly_bills',
            { p_billing_month: monthStart }
        );

        if (error) {
            console.error('Automatic bill creation error:', error);
            return;
        }

        if (!cancelled) {
            await loadMembers();
        }
    }

    void ensureMonthlyBills();

    return () => {
        cancelled = true;
    };
}, [session, loadMembers]);

// ==============================
// LOAD CALENDAR DATA
// Show actual monthly bills only

useEffect(() => {
    if (!supabase || !session) {
        setCalendarItems([]);
        setCalendarLoading(false);
        return;
    }

    let cancelled = false;

    async function loadCalendar() {
        if (!supabase) return;

        setCalendarLoading(true);
        setCalendarError('');

        try {
            const year = month.getFullYear();
            const monthIndex = month.getMonth();

            const monthStart =
                `${year}-${String(monthIndex + 1).padStart(2, '0')}-01`;

            // Fetch actual bills for the selected billing month
            const { data: billRows, error: billError } = await supabase
                .from('monthly_bills')
                .select('id, member_id, amount_due, due_date')
                .eq('billing_month', monthStart)
                .order('due_date', { ascending: true });

            if (billError) throw billError;

            const bills = billRows ?? [];

            if (bills.length === 0) {
                if (!cancelled) {
                    setCalendarItems([]);
                }
                return;
            }

            // Fetch member names belonging to actual bills only
            const memberIds = [
                ...new Set(bills.map(bill => bill.member_id))
            ];

            const { data: memberRows, error: memberError } = await supabase
                .from('members')
                .select('id, nickname, surname')
                .in('id', memberIds);

            if (memberError) throw memberError;

            const memberMap = new Map(
                (memberRows ?? []).map(member => [
                    member.id,
                    {
                        nickname: member.nickname,
                        surname: member.surname
                    }
                ])
            );

            const result: CalendarItem[] = bills.map(bill => {
                const member = memberMap.get(bill.member_id);

                return {
                    id: bill.id,
                    memberId: bill.member_id,
                    nickname: member?.nickname ?? 'ไม่พบชื่อสมาชิก',
                    surname: member?.surname ?? '',
                    amount: Number(bill.amount_due),
                    dueDate: bill.due_date
                };
            });

            if (!cancelled) {
                setCalendarItems(result);
            }

        } catch (error) {
            console.error('Load calendar error:', error);

            if (!cancelled) {
                setCalendarError(
                    error instanceof Error
                        ? error.message
                        : 'ไม่สามารถโหลดข้อมูลปฏิทินได้'
                );
            }

        } finally {
            if (!cancelled) {
                setCalendarLoading(false);
            }
        }
    }

    void loadCalendar();

    return () => {
        cancelled = true;
    };
}, [session, month, members]);


async function importMembers(rows: ImportedMember[]) {
    const makeMessage = (en: string, th: string) =>
        language === 'en' ? en : th;

    if (!supabase) {
        return {
            importedRows: [],
            status: 'error' as const,
            message: makeMessage('Database connection not found.', 'ไม่พบการเชื่อมต่อฐานข้อมูล')
        };
    }

    setImportingMembers(true);
    setMemberError('');

    const importedRows: ImportedMember[] = [];
    const failed: string[] = [];

    try {
        for (const row of rows) {
            try {
                const { data: memberId, error } = await supabase.rpc('import_member_with_first_bill', {
                    p_batch_id: row.batchId,
                    p_request_id: row.requestId,
                    p_nickname: row.nickname.trim(),
                    p_surname: row.surname.trim(),
                    p_notes: row.notes.trim(),
                    p_monthly_amount: row.amount,
                    p_due_day: row.dueDay,
                    p_effective_from: row.effectiveFrom
                });

                if (error) throw error;
                if (!memberId) throw new Error(makeMessage('Member ID was not returned.', 'ไม่พบรหัสสมาชิก'));

                importedRows.push(row);
                setRecentlyImportedMembers(current => [
                    ...current,
                    { nickname: row.nickname, surname: row.surname }
                ]);
            } catch (e) {
                failed.push(`${row.nickname} ${row.surname}: ${
                    e instanceof Error ? e.message : makeMessage('Save failed', 'บันทึกไม่สำเร็จ')
                }`);
            }
        }

        const refreshed = importedRows.length === 0 ? true : await loadMembers();
        let status: 'success' | 'warning' | 'error' =
            failed.length === 0 ? 'success' : importedRows.length > 0 ? 'warning' : 'error';

        const parts: string[] = [];
        if (importedRows.length) {
            parts.push(makeMessage(
                `Saved or verified ${importedRows.length} members.`,
                `บันทึกหรือยืนยันสมาชิกสำเร็จ ${importedRows.length} รายการ`
            ));
        }
        if (failed.length) {
            parts.push(makeMessage(
                `${failed.length} failed: ${failed.slice(0, 3).join(' | ')}`,
                `ไม่สำเร็จ ${failed.length} รายการ: ${failed.slice(0, 3).join(' | ')}`
            ));
        }
        if (!refreshed) {
            status = 'warning';
            parts.push(makeMessage(
                'Members were saved, but the list could not be refreshed.',
                'บันทึกข้อมูลแล้ว แต่โหลดรายชื่อสมาชิกใหม่ไม่สำเร็จ'
            ));
        }

        if (status === 'success' && importedRows.length && refreshed) {
            setShowImport(false);
        }

        return {
            importedRows,
            status,
            message: parts.length ? parts.join(' ') :
                makeMessage('No members were imported.', 'ไม่มีสมาชิกที่ถูกนำเข้า')
        };
    } catch (e) {
        const detail = e instanceof Error ? e.message :
            makeMessage('Unknown error', 'เกิดข้อผิดพลาดที่ไม่ทราบสาเหตุ');
        return {
            importedRows,
            status: importedRows.length ? 'warning' as const : 'error' as const,
            message: makeMessage(`Import failed: ${detail}`, `นำเข้าไม่สำเร็จ: ${detail}`)
        };
    } finally {
        setImportingMembers(false);
    }
}

// ADD MEMBER
    // ==============================

        function addMember(e: React.FormEvent) {
        e.preventDefault();

        if (!supabase) {
            setMemberError('ไม่พบการเชื่อมต่อฐานข้อมูล');
            return;
        }

        if (!name.trim() || !amount || !due) return;

        const monthlyAmount = Number(amount);
        const dueDay = Number(due);

        if (!Number.isFinite(monthlyAmount) || monthlyAmount < 0) {
            setMemberError('กรุณาระบุค่าบริการให้ถูกต้อง');
            return;
        }

        if (!Number.isInteger(dueDay) || dueDay < 1 || dueDay > 31) {
            setMemberError('วันครบกำหนดต้องอยู่ระหว่าง 1–31');
            return;
        }

        setMemberError('');
        setSaveMode('add');
    }



    // ==============================
    // MEMBER MANAGEMENT
    // ==============================

    function openEditMember(member: Member) {
        setEditingMember(member);
        setName(member.nickname);
        setSurname(member.surname);
        setNotes(member.notes ?? '');
        setAmount(String(member.amount));
        setDue(String(member.dueDay));
        setMemberError('');
        setShowEdit(true);
    }

    function saveMemberChanges(e: React.FormEvent) {
        e.preventDefault();

        if (!supabase || !editingMember) return;

        const monthlyAmount = Number(amount);
        const dueDay = Number(due);

        if (!name.trim()) {
            setMemberError('กรุณาระบุชื่อเล่น');
            return;
        }

        if (!Number.isFinite(monthlyAmount) || monthlyAmount < 0) {
            setMemberError('กรุณาระบุค่าบริการให้ถูกต้อง');
            return;
        }

        if (!Number.isInteger(dueDay) || dueDay < 1 || dueDay > 31) {
            setMemberError('วันครบกำหนดต้องอยู่ระหว่าง 1–31');
            return;
        }

        setMemberError('');
        setSaveMode('edit');
    }


async function confirmSaveMember() {
    if (!supabase || !saveMode) return;
    if (saveMode === 'edit' && !editingMember) return;

    const monthlyAmount = Number(amount);
    const dueDay = Number(due);

    setMemberSaving(true);
    setMemberError('');

    try {
        if (saveMode === 'add') {
            const today = localDateString();
            const [year, month] = today.split('-').map(Number);
            const nextMonth = new Date(year, month, 1);

            const effectiveFrom = [
                nextMonth.getFullYear(),
                String(nextMonth.getMonth() + 1).padStart(2, '0'),
                '01'
            ].join('-');

            const { data: memberId, error } = await supabase.rpc(
                'create_member_with_first_bill',
                {
                    p_nickname: name.trim(),
                    p_surname: surname.trim(),
                    p_notes: notes.trim(),
                    p_monthly_amount: monthlyAmount,
                    p_due_day: dueDay,
                    p_effective_from: effectiveFrom
                }
            );

            if (error) throw error;
            if (!memberId) throw new Error('ไม่พบรหัสสมาชิก');

            setShowAdd(false);

        } else {
            const { error } = await supabase.rpc(
                'update_member_with_billing',
                {
                    p_member_id: editingMember!.id,
                    p_nickname: name.trim(),
                    p_surname: surname.trim(),
                    p_notes: notes.trim(),
                    p_monthly_amount: monthlyAmount,
                    p_due_day: dueDay,
                    p_effective_from: localDateString()
                }
            );

            if (error) throw error;

            setShowEdit(false);
            setEditingMember(null);
        }

        await loadMembers();

        if (saveMode === 'edit' && editingMember) {
            setSelectedMember({
                ...editingMember,
                nickname: name.trim(),
                surname: surname.trim(),
                notes: notes.trim() || null,
                amount: monthlyAmount,
                dueDay
            });
        }

        setName('');
        setSurname('');
        setNotes('');
        setAmount('');
        setDue('');
        setSaveMode(null);

    } catch (error) {
        console.error('Save member error:', error);

        setMemberError(
            error instanceof Error
                ? error.message
                : 'ไม่สามารถบันทึกข้อมูลสมาชิกได้'
        );
    } finally {
        setMemberSaving(false);
    }
}


    function toggleMemberActive(member: Member) {
        setMemberError('');
        setMemberAction({ type: 'toggle', member });
    }

    function deleteMember(member: Member) {
        setMemberError('');
        setMemberAction({ type: 'delete', member });
    }

    async function confirmMemberAction() {
        if (!supabase || !memberAction) return;

        const { type, member } = memberAction;

        setMemberSaving(true);
        setMemberError('');

        try {
            if (type === 'toggle') {
                const { error } = await supabase.rpc(
                    'set_member_active',
                    {
                        p_member_id: member.id,
                        p_active: !member.active
                    }
                );

                if (error) throw error;
            } else {
                const { error } = await supabase.rpc(
                    'delete_member_permanently',
                    {
                        p_member_id: member.id
                    }
                );

                if (error) throw error;
            }

            if (type === 'toggle') {
                setSelectedMember({
                    ...member,
                    active: !member.active
                });
            } else {
                setSelectedMember(null);
            }

            await loadMembers();
            setMemberAction(null);

        } catch (error) {
            console.error('Member action error:', error);

            const message =
                typeof error === 'object' &&
                error !== null &&
                'message' in error
                    ? String(error.message)
                    : 'ไม่สามารถดำเนินการได้';

            setMemberError(message);
        } finally {
            setMemberSaving(false);
        }
    }

    async function bulkMemberAction(
        action: 'deactivate' | 'activate' | 'delete',
        memberIds: string[]
    ) {
        if (!supabase || memberIds.length === 0 || bulkMemberSaving) return;

        const selected = members.filter(member => memberIds.includes(member.id));
        if (!selected.length) return;

        const actionText = action === 'deactivate'
            ? 'ปิดใช้งาน'
            : action === 'activate'
                ? 'เปิดใช้งาน'
                : 'ลบถาวร';

        const warning = action === 'delete'
            ? '\n\nลบได้เฉพาะสมาชิกที่ไม่เคยมีประวัติชำระเงินจริง บิลที่ยังไม่ชำระจะถูกลบพร้อมสมาชิก'
            : '\nข้อมูลบิลและประวัติการชำระเงินเดิมจะยังคงอยู่';

        if (!window.confirm(`ยืนยัน${actionText}สมาชิก ${selected.length} รายชื่อ?${warning}`)) return;

        setBulkMemberSaving(true);
        setMembersError('');
        let succeeded = 0;
        const failures: string[] = [];

        try {
            for (const member of selected) {
                const result = action === 'delete'
                    ? await supabase.rpc('delete_member_permanently', {
                        p_member_id: member.id
                    })
                    : await supabase.rpc('set_member_active', {
                        p_member_id: member.id,
                        p_active: action === 'activate'
                    });

                if (result.error) {
                    failures.push(`${member.nickname}: ${result.error.message}`);
                } else {
                    succeeded += 1;
                    if (selectedMember?.id === member.id) setSelectedMember(null);
                }
            }

            await loadMembers();

            if (failures.length) {
                setMembersError(language === 'en'
                    ? `${actionText} completed for ${succeeded} member(s); ${failures.length} failed: ${failures.slice(0, 3).join(' | ')}`
                    : `${actionText}สำเร็จ ${succeeded} รายชื่อ ไม่สำเร็จ ${failures.length} รายชื่อ: ${failures.slice(0, 3).join(' | ')}`);
            }
        } catch (error) {
            setMembersError(error instanceof Error ? error.message : (language === 'en'
                ? `Unable to ${actionText} member(s).`
                : `ไม่สามารถ${actionText}สมาชิกได้`));
        } finally {
            setBulkMemberSaving(false);
        }
    }

    // ==============================
    // FILTER AND SUMMARY
    // ==============================

    const filtered = useMemo(() => {
        return members.filter((m) =>
            (m.nickname + ' ' + m.surname)
                .toLowerCase()
                .includes(query.toLowerCase())
        );
    }, [members, query]);

    const dashboardActiveMembers = members.filter((m) => m.active);
    const monthlyServiceTotal = dashboardActiveMembers.reduce(
        (sum, m) => sum + m.amount,
        0
    );


    // ==============================
    // CALENDAR
    // ==============================

    const monthTitle = month.toLocaleDateString(language === 'th' ? 'th-TH' : 'en-US', {
        month: 'long',
        year: 'numeric'
    });

    const days = new Date(
        month.getFullYear(),
        month.getMonth() + 1,
        0
    ).getDate();

    const offset = (
        new Date(
            month.getFullYear(),
            month.getMonth(),
            1
        ).getDay() + 6
    ) % 7;


    // ==============================
    // LOGIN SCREEN
    // ==============================

    if (!supabase) {
        return (
            <LocalizedContent>
                <main className="login-wrap">
                    <div className="login-card">
                        <h1>ไม่พบการตั้งค่า Supabase</h1>
                        <p className="muted">
                            กรุณาตรวจสอบการตั้งค่าเชื่อมต่อระบบ แล้วลองใหม่อีกครั้ง
                        </p>
                    </div>
                </main>
            </LocalizedContent>
        );
    }

    if (authInitializing) {
        return (
            <LocalizedContent>
                <main className="login-wrap">
                    <div className="login-card">
                        <p className="muted" role="status">
                            {language === 'th'
                                ? 'กำลังตรวจสอบการเข้าสู่ระบบ…'
                                : 'Checking your session…'}
                        </p>
                    </div>
                </main>
            </LocalizedContent>
        );
    }

    if (!session || authMode === 'update-password') {
        const submitAuth =
            authMode === 'signup' ? signup :
            authMode === 'reset' ? resetPassword :
            authMode === 'update-password' ? updatePassword :
            login;
        return (
            <LocalizedContent><main className="login-wrap">
                <form className="login-card" onSubmit={submitAuth}>
                    <div className="login-language-switch" role="group" aria-label="Select language">
                        <button
                            type="button"
                            className={language === 'th' ? 'active' : ''}
                            aria-pressed={language === 'th'}
                            onClick={() => setLanguage('th')}
                        >ไทย</button>
                        <span>|</span>
                        <button
                            type="button"
                            className={language === 'en' ? 'active' : ''}
                            aria-pressed={language === 'en'}
                            onClick={() => setLanguage('en')}
                        >English</button>
                    </div>
                    <div className="brand-mark login-brand-image">
                        <img src="/brand/monthly-income-manager-icon.png" alt="CHENAXO Mascot" />
                    </div>
                    <p className="eyebrow">MONTHLY INCOME MANAGER</p>
                    <h1>
                        {authMode === 'signup' ? t('authSignupTitle') :
                        authMode === 'reset' ? t('authResetTitle') :
                        authMode === 'update-password' ?
                            (language === 'th' ? 'ตั้งรหัสผ่านใหม่' : 'Set New Password') :
                        t('authWelcome')}
                    </h1>
                    <p className="muted">
                        {authMode === 'signup' ? t('authSignupDescription') :
                        authMode === 'reset' ? t('authResetDescription') :
                        authMode === 'update-password' ?
                            (language === 'th'
                                ? 'กรอกรหัสผ่านใหม่ที่ต้องการใช้งาน'
                                : 'Enter your new password.') :
                        t('authWelcomeDescription')}
                    </p>
                    {authMode !== 'update-password' && (
                    <label>
                        {t('authEmail')}
                        <input
                                            type="email"
                                            inputMode="email"
                                            enterKeyHint={authMode === 'reset' ? 'go' : 'next'}
                                            autoCapitalize="none"
                                            autoCorrect="off"
                                            spellCheck={false}
                                            value={email}
                                            onChange={(e) => setEmail(e.target.value)}
                                            autoComplete={authMode === 'login' ? 'off' : 'email'}
                                            required
                                        />
                    </label>
                )}
                     {authMode !== 'reset' && (
                        <label>
                            {authMode === 'update-password'
                                ? (language === 'th' ? 'รหัสผ่านใหม่' : 'New Password')
                                : t('authPassword')}
                            <div className="login-password-field">
                                <input
                                    type={showPassword ? 'text' : 'password'}
                                    enterKeyHint="go"
                                    value={password}
                                    onChange={(e) => setPassword(e.target.value)}
                                    autoComplete={
                                        authMode === 'login' ? 'current-password' : 'new-password'
                                    }
                                    minLength={
                                        authMode === 'signup' || authMode === 'update-password'
                                            ? 8 : undefined
                                    }
                                    required
                                />
                                <button
                                    type="button"
                                    className="login-password-toggle"
                                    onClick={() => setShowPassword(value => !value)}
                                    aria-label={showPassword ? (language === 'th' ? 'ซ่อนรหัสผ่าน' : 'Hide password') : (language === 'th' ? 'แสดงรหัสผ่าน' : 'Show password')}
                                    aria-pressed={showPassword}
                                >
                                    {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                                </button>
                            </div>
                        </label>
                    )}

                    {(authMode === 'signup' || authMode === 'update-password') && (
                        <label>
                            {t('authConfirmPassword')}
                            <div className="login-password-field">
                                <input
                                    type={showConfirmPassword ? 'text' : 'password'}
                                    enterKeyHint="go"
                                    value={confirmPassword}
                                    onChange={(e) => setConfirmPassword(e.target.value)}
                                    autoComplete="new-password"
                                    minLength={8}
                                    required
                                />
                                <button
                                    type="button"
                                    className="login-password-toggle"
                                    onClick={() => setShowConfirmPassword(value => !value)}
                                    aria-label={showConfirmPassword ? (language === 'th' ? 'ซ่อนรหัสผ่าน' : 'Hide password') : (language === 'th' ? 'แสดงรหัสผ่าน' : 'Show password')}
                                    aria-pressed={showConfirmPassword}
                                >
                                    {showConfirmPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                                </button>
                            </div>
                        </label>
                    )}
                    {authError && <p className="error">{authError}</p>}
                    {authNotice && <p className="auth-notice" role="status">{authNotice}</p>}
                    <button className="primary full" disabled={loading}>
                         {loading ? t('authProcessing') :
                            authMode === 'signup' ? t('authSignup') :
                            authMode === 'reset' ? t('authSendReset') :
                            authMode === 'update-password' ?
                                (language === 'th' ? 'บันทึกรหัสผ่านใหม่' : 'Save New Password') :
                            t('authLogin')}
                    </button>
                    <div className="auth-links">
                        {authMode === 'login' && <>
                            <button type="button" onClick={() => { setAuthMode('signup'); setAuthError(''); setAuthNotice(''); }}>{t('authCreateAccount')}</button>
                            <button type="button" onClick={() => { setAuthMode('reset'); setAuthError(''); setAuthNotice(''); }}>{t('authForgotPassword')}</button>
                        </>}
                        {authMode !== 'login' && <button type="button" onClick={() => { setAuthMode('login'); setAuthError(''); setAuthNotice(''); }}>{t('authBackToLogin')}</button>}
                    </div>
                 </form>
            </main></LocalizedContent>
        );
    }

    // ==============================
    // MAIN APPLICATION
    // ==============================

    return (
        <MobileAppLock key={session.user.id} userId={session.user.id} email={session.user.email ?? ''} onLogout={logout}>
        <LocalizedContent><div className="app-shell">

            {/* SIDEBAR */}

            {mobileMenuOpen && (
                <button
                    className="mobile-menu-backdrop"
                    type="button"
                    aria-label="ปิดเมนู"
                    onClick={() => setMobileMenuOpen(false)}
                />
            )}

            <aside id="app-sidebar" className={`sidebar${mobileMenuOpen ? ' is-open' : ''}`}>

                <div className="brand">
                    <div className="brand-mark sidebar-brand-image">
                        <img
                            src="/brand/monthly-income-manager-icon.png"
                            alt="CHENAXO Mascot"
                        />
                    </div>

                    <div>
                        <b>Monthly Income</b>
                        <small>MANAGER</small>
                    </div>
                </div>

                <div className="side-label">{t('mainMenu')}</div>

                <nav>
                    {nav.map(({ label, icon: Icon }) => (
                        <button
                            key={label}
                            className={
                                tab === label
                                    ? 'nav-item active'
                                    : 'nav-item'
                            }
                            onClick={() => {
                                setTab(label);
                                // Close the drawer after navigation on touch devices.
                                setMobileMenuOpen(false);
                            }}
                        >
                            <Icon size={18} />
                            <span>{t(navTranslationKeys[label])}</span>
                            {tab === label && <i />}
                        </button>
                    ))}
                </nav>

                <div className="sidebar-bottom">
                    <button className="nav-item" onClick={() => {
                        setMobileMenuOpen(false);
                        logout();
                    }}>
                        <LogOut size={18} />
                        <span>{t('logout')}</span>
                    </button>

                </div>
            </aside>


            {/* MAIN CONTENT */}

            <main className="main">

                {/* TOPBAR */}

                <header className="topbar">

                    <button
                        className="mobile-menu"
                        type="button"
                        onClick={() => setMobileMenuOpen(open => !open)}
                        aria-label={mobileMenuOpen ? 'ปิดเมนู' : 'เปิดเมนู'}
                        aria-expanded={mobileMenuOpen}
                        aria-controls="app-sidebar"
                    >
                        <Menu />
                    </button>

                    <div>
                        <span className="breadcrumb">Workspace</span>
                        <b>{t(navTranslationKeys[tab])}</b>
                    </div>

                    <div className="top-actions">

                        <button
                            className="icon-btn theme-toggle"
                            type="button"
                            onClick={() => setTheme(current =>
                                current === 'light' ? 'dark' : 'light'
                            )}
                            title={theme === 'light' ? 'เปิดโหมดกลางคืน' : 'เปิดโหมดสว่าง'}
                            aria-label={theme === 'light' ? 'เปิดโหมดกลางคืน' : 'เปิดโหมดสว่าง'}
                        >
                            {theme === 'light' ? <Moon size={18} /> : <Sun size={18} />}
                        </button>

                        <div className="language-switch" role="group" aria-label="Language">
                            <button
                                type="button"
                                className={language === 'th' ? 'active' : ''}
                                onClick={() => setLanguage('th')}
                                aria-pressed={language === 'th'}
                            >TH</button>
                            <button
                                type="button"
                                className={language === 'en' ? 'active' : ''}
                                onClick={() => setLanguage('en')}
                                aria-pressed={language === 'en'}
                            >EN</button>
                        </div>


                        <span className="today">
                            {new Date().toLocaleDateString(language === 'th' ? 'th-TH' : 'en-US', {
                                weekday: 'short',
                                day: 'numeric',
                                month: 'short',
                                year: 'numeric'
                            })}
                        </span>
<div className="profile-menu-container">
                            <button
                                type="button"
                                className="avatar profile-trigger"
                                onClick={() => setProfileOpen(open => !open)}
                                aria-label="ดูโปรไฟล์ของฉัน"
                                aria-expanded={profileOpen}
                                aria-haspopup="dialog"
                                title="โปรไฟล์ของฉัน"
                            >
                                {(session?.user?.user_metadata?.full_name || session?.user?.user_metadata?.name || session?.user?.email || 'U').toString().trim().charAt(0).toUpperCase()}
                            </button>
                            {profileOpen && (
                                <>
                                    <button
                                        type="button"
                                        className="profile-popover-backdrop"
                                        aria-label="ปิดโปรไฟล์"
                                        onClick={() => setProfileOpen(false)}
                                    />
                                    <section className="profile-popover" role="dialog" aria-label="โปรไฟล์ของฉัน">
                                        <div className="profile-popover-header">
                                            <div>
                                                <strong>โปรไฟล์ของฉัน</strong>
                                                <small>ข้อมูลบัญชีที่กำลังใช้งาน</small>
                                            </div>
                                            <button type="button" className="profile-close" onClick={() => setProfileOpen(false)} aria-label="ปิด">
                                                <X size={17} />
                                            </button>
                                        </div>
                                        <div className="profile-info-row">
                                            <UserRound size={17} />
                                            <div>
                                                <small>ชื่อผู้ใช้</small>
                                                <strong>{session?.user?.user_metadata?.full_name || session?.user?.user_metadata?.name || session?.user?.user_metadata?.display_name || session?.user?.email?.split('@')[0] || '—'}</strong>
                                            </div>
                                        </div>
                                        <div className="profile-info-row">
                                            <Mail size={17} />
                                            <div>
                                                <small>อีเมลที่เข้าสู่ระบบ</small>
                                                <strong className="profile-email">{session?.user?.email || 'ไม่พบอีเมล'}</strong>
                                            </div>
                                        </div>
                                    </section>
                                </>
                            )}
                        </div>

                    </div>
                </header>


                <div className="content">

                    {/* WELCOME */}

                    <section className="welcome-row">

                        <div>
                            <p className="eyebrow">
                                ภาพรวมการจัดเก็บรายรับ
                            </p>

                            {tab !== 'ภาพรวม' && <h1>{tab}</h1>}
                        </div>

                        {tab === 'สมาชิก' && (
                    <div className="member-header-actions">
                    <button
                        type="button"
                        className="primary"
                        onClick={() => setShowHistoricalEntry(true)}
                    >
                        <History size={17} /> เพิ่มประวัติย้อนหลัง
                    </button>
                    <button type="button" className="primary" onClick={() => setShowImport(true)}>
                        <Users size={17} /> นำเข้าสมาชิก
                    </button>
                    <button
                        className="primary"
                        onClick={() => {
                            setMemberError('');
                            setShowAdd(true);
                        }}
                    >
                        <Plus size={17} /> เพิ่มสมาชิก
                    </button>
                    </div>
                    )}

                    </section>


                    {/* DASHBOARD */}

                    {tab === 'ภาพรวม' && (
                        <>
                            <DashboardPage
                                members={members}
                                membersLoading={membersLoading}
                                onQuickPay={() => setQuickPay(true)}
                                onViewMembers={() => setTab('สมาชิก')}
                            />

                            <div className="dashboard-quick-pay-host">
                                <BillingPage
                                    quickPay={quickPay}
                                    onQuickPayHandled={() => setQuickPay(false)}
                                />
                            </div>
                        </>
                    )}

                                        {/* MEMBERS */}

                    {tab === 'สมาชิก' && (
                        showHistoricalEntry ? (
                            <section className="panel">
                                <div className="panel-head">
                                    <div>
                                        <h3>เพิ่มข้อมูลย้อนหลัง</h3>
                                        <p>ข้อมูลอ้างอิงเท่านั้น ไม่เปลี่ยนยอดบิลหรือยอดรับเงินจริง</p>
                                    </div>
                                    <button
                                        type="button"
                                        className="primary"
                                        onClick={() => setShowHistoricalEntry(false)}
                                    >
                                        <ChevronLeft size={16} /> กลับหน้าสมาชิก
                                    </button>
                                </div>
                                <HistoricalEntryPage />
                            </section>
                        ) : selectedMember ? (
                            <MemberDetailPage
                                member={selectedMember}
                                onBack={() => {
                                    setShowHistoricalEntry(false);
                                    setSelectedMember(null);
                                }}
                                onEdit={openEditMember}
                                onToggleActive={toggleMemberActive}
                                onDelete={deleteMember}
                            />
                        ) : (
                            <section className="panel member-panel">

                                <div className="panel-head">
                                    <div>
                                        <h3>รายชื่อสมาชิก</h3>
                                        <p>
                                            {members.length} รายชื่อ · ข้อมูลจากฐานข้อมูล
                                        </p>
                                    </div>

                                    <div className="searchbox">
                                        <Search size={16} />
                                        <input
                                            placeholder="ค้นหาชื่อสมาชิก…"
                                            value={query}
                                            onChange={(e) => setQuery(e.target.value)}
                                        />
                                    </div>
                                </div>

                                {membersError && (
                                    <p className="error">{membersError}</p>
                                )}

                                {membersLoading ? (
                                    <p className="muted">กำลังโหลดข้อมูลสมาชิก...</p>
                                ) : (
                                    <MemberTable
                                        rows={filtered}
                                        onView={setSelectedMember}
                                        onBulkAction={bulkMemberAction}
                                        bulkSaving={bulkMemberSaving}
                                    />
                                )}
                            </section>
                        )
                    )}


                    {/* CALENDAR */}

                    {tab === 'ปฏิทิน' && (
                        <section className="panel calendar-panel">

                            <div className="panel-head">

                                <div>
                                    <h3>ปฏิทินกำหนดชำระ</h3>
                                    <p>เลือกเดือนเพื่อตรวจสอบวันครบกำหนดของสมาชิก</p>
                                </div>

                                <div className="month-switch">

                                    <button
                                        onClick={() => setMonth(
                                            new Date(
                                                month.getFullYear(),
                                                month.getMonth() - 1,
                                                1
                                            )
                                        )}
                                    >
                                        <ChevronLeft />
                                    </button>

                                    <b>{monthTitle}</b>

                                    <button
                                        onClick={() => setMonth(
                                            new Date(
                                                month.getFullYear(),
                                                month.getMonth() + 1,
                                                1
                                            )
                                        )}
                                    >
                                        <ChevronRight />
                                    </button>

                                </div>

                            </div>

                            {calendarLoading && (
                                <p className="muted">กำลังโหลดข้อมูลปฏิทิน...</p>
                            )}

                            {calendarError && (
                                <p className="error">{calendarError}</p>
                            )}

                            <div className="calendar-grid">

                                {['จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.', 'อา.'].map((d) => (
                                    <b className="weekday" key={d}>{d}</b>
                                ))}

                                {Array.from({ length: offset }, (_, i) => (
                                    <div key={'e' + i} />
                                ))}

                                {Array.from({ length: days }, (_, i) => {

                                    const day = i + 1;

                                    const people = calendarItems.filter((item) => {
                                        return Number(item.dueDate.slice(-2)) === day;
                                    });

                                    return (
                                        <div
                                            key={day}
                                            className={
                                                'calendar-day ' +
                                                (people.length ? 'has-due' : '')
                                            }
                                        >

                                            <span>{day}</span>

                                            {people.slice(0, 2).map((p) => (
    <small key={p.id}>
        <button
            type="button"
            className="calendar-member-link"
            aria-label={`เปิดรายละเอียดสมาชิก ${p.nickname} ${p.surname}`}
            onClick={() => {
                const member = members.find((item) => item.id === p.memberId);

                if (!member) {
                    console.error('ไม่พบสมาชิกสำหรับ calendar item:', p.memberId);
                    return;
                }

                setSelectedMember(member);
                setQuery('');
                setTab('สมาชิก');
            }}
        >
            <span data-no-translate="true">{p.nickname}</span>
        </button>
        {' · '}{money(p.amount)}
    </small>
))}

                                            {people.length > 2 && (
                                                <small>และอีก {people.length - 2} รายการ</small>
                                            )}

                                        </div>
                                    );
                                })}

                            </div>

                            <p className="calendar-note">
                                <i className="dot orange-dot" />
                                วันครบกำหนด · วันที่ 29–31 จะปรับเป็นวันสุดท้ายของเดือนโดยอัตโนมัติ
                            </p>

                        </section>
                    )}

                    {/* BILLING */}

                    {tab === 'บิลรายเดือน' && (
                        <BillingPage
                            quickPay={quickPay}
                            onQuickPayHandled={() => setQuickPay(false)}
                        />
                    )}

                    {/* HISTORY */}
                    {tab === 'ประวัติ' && (
                        <HistoryPage />
                    )}

                    {/* REPORTS */}

                    {tab === 'รายงาน' && <ReportPage />}


                    <footer>
                        Monthly Income Manager
                        <span>
                            · Development preview 0.1 · ข้อมูลสมาชิกเชื่อมต่อฐานข้อมูล
                        </span>
                    </footer>

                </div>
            </main>



            {showImport && (
                <MemberImportModal
                    existingMembers={members}
                    recentlyImportedMembers={recentlyImportedMembers}
                    onClose={() => setShowImport(false)}
                    onImport={importMembers}
                    importing={importingMembers}
                    userId={session?.user?.id ?? ''}
                />
            )}

            {/* ADD MEMBER MODAL */}

            {showAdd && (
                <div className="modal-backdrop">
                    <form
                        className="modal"
                        onClick={(e) => e.stopPropagation()}
                        onSubmit={addMember}
                    >
                        <div className="panel-head">
                            <div>
                                <h3>เพิ่มสมาชิก</h3>
                                <p>กรอกข้อมูลสมาชิกและค่าบริการรายเดือน</p>
                            </div>

                            <button
                                type="button"
                                className="close"
                                disabled={memberSaving}
                                onClick={() => setShowAdd(false)}
                            >
                                ×
                            </button>
                        </div>

                        <label>
                            ชื่อเล่น
                            <input
                                value={name}
                                onChange={(e) => setName(e.target.value)}
                                required
                            />
                        </label>

                        <label>
                            นามสกุล
                            <input
                                value={surname}
                                onChange={(e) => setSurname(e.target.value)}
                            />
                        </label>

                        <label>
                            หมายเหตุ (ไม่บังคับ)
                            <textarea
                                value={notes}
                                onChange={(e) => setNotes(e.target.value)}
                                placeholder="รายละเอียดเพิ่มเติมเกี่ยวกับสมาชิก"
                                rows={3}
                            />
                        </label>

                        <label>
                            ค่าบริการรายเดือน (บาท)
                            <input
                                type="number"
                                min="0"
                                step="0.01"
                                value={amount}
                                onChange={(e) => setAmount(e.target.value)}
                                required
                            />
                        </label>

                        <label>
                            วันครบกำหนด (1–31)
                            <input
                                type="number"
                                min="1"
                                max="31"
                                step="1"
                                value={due}
                                onChange={(e) => setDue(e.target.value)}
                                required
                            />
                        </label>

                        <p className="hint">
                            หากกำหนดวันที่ 29–31 ระบบจะใช้วันสุดท้ายของเดือนเมื่อเดือนนั้นไม่มีวันที่กำหนด
                        </p>

                        {memberError && (
                            <p className="error">{memberError}</p>
                        )}

                        <button
                            className="primary full"
                            disabled={memberSaving}
                        >
                            {memberSaving ? 'กำลังบันทึก...' : 'บันทึกสมาชิก'}
                        </button>
                    </form>
                </div>
            )}

            {/* EDIT MEMBER MODAL */}

            {showEdit && editingMember && (
                <div className="modal-backdrop">
                    <form
                        className="modal"
                        onClick={(e) => e.stopPropagation()}
                        onSubmit={saveMemberChanges}
                    >
                        <div className="panel-head">
                            <div>
                                <h3>แก้ไขข้อมูลสมาชิก</h3>
                                <p>แก้ไขข้อมูลส่วนตัวและค่าบริการ</p>
                            </div>

                            <button
                                type="button"
                                className="close"
                                disabled={memberSaving}
                                onClick={() => {
                                    setShowEdit(false);
                                    setEditingMember(null);
                                }}
                            >
                                ×
                            </button>
                        </div>

                        <label>
                            ชื่อเล่น
                            <input
                                value={name}
                                onChange={(e) => setName(e.target.value)}
                                required
                            />
                        </label>

                        <label>
                            นามสกุล
                            <input
                                value={surname}
                                onChange={(e) => setSurname(e.target.value)}
                            />
                        </label>

                        <label>
                            หมายเหตุ (ไม่บังคับ)
                            <textarea
                                value={notes}
                                onChange={(e) => setNotes(e.target.value)}
                                placeholder="รายละเอียดเพิ่มเติมเกี่ยวกับสมาชิก"
                                rows={3}
                            />
                        </label>

                        <label>
                            ค่าบริการรายเดือน (บาท)
                            <input
                                type="number"
                                min="0"
                                step="0.01"
                                value={amount}
                                onChange={(e) => setAmount(e.target.value)}
                                required
                            />
                        </label>

                        <label>
                            วันครบกำหนด (1–31)
                            <input
                                type="number"
                                min="1"
                                max="31"
                                step="1"
                                value={due}
                                onChange={(e) => setDue(e.target.value)}
                                required
                            />
                        </label>

                        <p className="hint">
                            หากเปลี่ยนค่าบริการหรือวันครบกำหนด จะเริ่มใช้ตั้งแต่วันที่แก้ไข โดยไม่เปลี่ยนประวัติบิลเดิม
                        </p>

                        {memberError && (
                            <p className="error">{memberError}</p>
                        )}

                        <button
                            className="primary full"
                            disabled={memberSaving}
                        >
                            {memberSaving ? 'กำลังบันทึก...' : 'บันทึกการแก้ไข'}
                        </button>
                    </form>
                </div>
            )}

                        {/* SAVE CONFIRMATION MODAL */}
            {saveMode && (
                <div className="modal-backdrop">
                    <div className={`modal save-confirm-modal ${saveMode === 'edit' ? 'edit-confirm-modal' : ''}`}>
                        <div className="panel-head">
                            <div>
                                <h3>
                                    {saveMode === 'add'
                                        ? 'ยืนยันการเพิ่มสมาชิก'
                                        : 'ยืนยันการแก้ไขข้อมูล'}
                                </h3>
                                <p>กรุณาตรวจสอบข้อมูลก่อนบันทึก</p>
                            </div>
                        </div>

                        <div className="confirm-details">
                            <p>ชื่อสมาชิก: <strong>{name} {surname}</strong></p>
                            <p>หมายเหตุ: <strong>{notes || '-'}</strong></p>
                            <p>ค่าบริการ: <strong>{money(Number(amount))} บาท/เดือน</strong></p>
                            <p>{language === 'th' ? <>วันครบกำหนด: <strong>วันที่ {due}</strong></> : <>Due date: <strong>Day {due}</strong></>}</p>
                        </div>

                        <div className="modal-actions">
                            <button
                                type="button"
                                className="secondary"
                                disabled={memberSaving}
                                onClick={() => setSaveMode(null)}
                            >
                                {language === 'en' ? 'Cancel' : 'ยกเลิก'}
                            </button>

                            <button
                                type="button"
                                className="primary"
                                disabled={memberSaving}
                                onClick={confirmSaveMember}
                            >
                                {memberSaving ? 'กำลังบันทึก...' : 'ยืนยันบันทึก'}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* MEMBER ACTION CONFIRMATION */}
            {memberAction && (
                <div className="modal-backdrop">
                    <div className="modal member-action-modal">
                        <div className="panel-head">
                            <div>
                                <h3>
                                    {language === 'en'
                                        ? (memberAction.type === 'delete'
                                            ? 'Confirm Member Deletion'
                                            : memberAction.member.active
                                                ? 'Confirm Member Deactivation'
                                                : 'Confirm Member Activation')
                                        : (memberAction.type === 'delete'
                                            ? 'ยืนยันการลบสมาชิก'
                                            : memberAction.member.active
                                                ? 'ยืนยันปิดใช้งานสมาชิก'
                                                : 'ยืนยันเปิดใช้งานสมาชิก')}
                                </h3>

                                <p>
                                    {language === 'en'
                                        ? (memberAction.type === 'delete'
                                            ? 'This action cannot be undone.'
                                            : 'Please review before confirming.')
                                        : (memberAction.type === 'delete'
                                            ? 'การลบไม่สามารถย้อนกลับได้'
                                            : 'กรุณาตรวจสอบก่อนยืนยัน')}
                                </p>
                            </div>
                        </div>

                        <div className="confirm-details">
                            <p>
                                {language === 'en' ? 'Member:' : 'สมาชิก:'}
                                <strong>
                                    <span data-no-translate="true">{memberAction.member.nickname} {memberAction.member.surname}</span>
                                </strong>
                            </p>

                            {memberAction.type === 'delete' ? (
                                <p>
                                    {language === 'en'
                                        ? 'Members with payment history cannot be permanently deleted. Unpaid bills do not prevent deletion.'
                                        : 'ไม่สามารถลบสมาชิกที่เคยมีประวัติชำระเงินจริงได้ ส่วนบิลที่ยังไม่ชำระจะถูกลบพร้อมสมาชิก'}
                                </p>
                            ) : (
                                <p>
                                    {language === 'en' ? 'New status:' : 'สถานะใหม่:'}
                                    <strong>
                                        {language === 'en'
                                            ? (memberAction.member.active ? ' Deactivated' : ' Active')
                                            : (memberAction.member.active ? ' ปิดใช้งาน' : ' เปิดใช้งาน')}
                                    </strong>
                                </p>
                            )}
                        </div>

                        {memberError && (
                            <p className="error">{memberError}</p>
                        )}

                        <div className="modal-actions">
                            <button
                                type="button"
                                className="secondary"
                                disabled={memberSaving}
                                onClick={() => {
                                    setMemberAction(null);
                                    setMemberError('');
                                }}
                            >
                                ยกเลิก
                            </button>

                            <button
                                type="button"
                                className={memberAction.type === 'delete' ? 'primary danger' : 'primary'}
                                disabled={memberSaving}
                                onClick={confirmMemberAction}
                            >
                                {memberSaving
                                    ? (language === 'en' ? 'Processing...' : 'กำลังดำเนินการ...')
                                    : (language === 'en' ? 'Confirm' : 'ยืนยัน')}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div></LocalizedContent>
        </MobileAppLock>
    );
}
