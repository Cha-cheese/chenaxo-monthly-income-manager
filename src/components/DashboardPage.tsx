import { useEffect, useMemo, useState } from 'react';
import {
    Activity,
    ArrowUpRight,
    CalendarClock,
    CircleCheck,
    Clock3,
    RefreshCw,
    TrendingUp,
    Wallet,
    Users,
    ReceiptText
} from 'lucide-react';
import { supabase, money } from '../lib';
import { useLanguage, type TranslationKey, LocalizedContent } from '../i18n';

type DashboardMember = {
    id: string;
    nickname: string;
    surname: string;
    amount: number;
    active: boolean;
};

type Bill = {
    id: string;
    member_id: string;
    amount_due: number;
    due_date: string;
    nickname: string;
    surname: string;
    paid: number;
    remaining: number;
};

type ActivityLog = {
    id: number;
    action: string;
    entity_table: string;
    new_data: Record<string, any> | null;
    old_data: Record<string, any> | null;
    created_at: string;
};

type ChartRange = '3' | '6' | '12' | 'all';
type PaymentRecord = { id: string; amount: number; paid_at: string; method: string | null; nickname: string; surname: string };

type ChartMonth = {
    key: string;
    label: string;
    total: number;
};

type Props = {
    members: DashboardMember[];
    membersLoading: boolean;
    onQuickPay: () => void;
    onViewMembers: () => void;
};

function localDateString(date = new Date()) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

function monthKey(date: Date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

function monthLabel(date: Date, language: string) {
    return date.toLocaleDateString(language === 'th' ? 'th-TH' : 'en-US', {
        month: 'short',
        year: '2-digit'
    });
}

function formatDate(value: string, language: string) {
    if (!value) return '-';

    return new Date(`${value.slice(0, 10)}T00:00:00`).toLocaleDateString(
        language === 'th' ? 'th-TH' : 'en-US',
        { day: 'numeric', month: 'short', year: 'numeric' }
    );
}

function formatActivityDate(value: string, language: string) {
    return new Date(value).toLocaleString(language === 'th' ? 'th-TH' : 'en-US', {
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit'
    });
}

function getActivityTitle(log: ActivityLog, t: (key: TranslationKey) => string) {
    const data = log.new_data ?? log.old_data ?? {};

    if (log.entity_table === 'payments') {
        if (data.voided_at) return t('dashboardPaymentVoided');
        if (log.action === 'INSERT') return t('dashboardPaymentRecorded');
        return t('dashboardPaymentEdited');
    }

    if (log.entity_table === 'members') {
        if (log.action === 'INSERT') return t('dashboardMemberAdded');
        if (log.action === 'DELETE') return t('dashboardMemberDeleted');
        return t('dashboardMemberEdited');
    }

    if (log.entity_table === 'monthly_bills') {
        return log.action === 'INSERT' ? t('dashboardBillCreated') : t('dashboardBillEdited');
    }

    if (log.entity_table === 'member_billing_settings') {
        return t('dashboardBillingChanged');
    }

    return t('dashboardSystemActivity');
}

function getActivityDescription(log: ActivityLog, t: (key: TranslationKey) => string) {
    const data = log.new_data ?? log.old_data ?? {};
    const name = `${data.nickname ?? ''} ${data.surname ?? ''}`.trim();
    const amount = Number(data.amount ?? data.amount_due);
    const amountText = Number.isFinite(amount) && amount > 0
        ? money(amount)
        : '';

    if (log.entity_table === 'payments') {
        return [name, amountText].filter(Boolean).join(' · ') || t('dashboardPaymentChanged');
    }

    return name || t('dashboardDataChanged');
}

export default function DashboardPage({
    members,
    membersLoading,
    onQuickPay,
    onViewMembers
}: Props) {
    const { language, t } = useLanguage();
    const [bills, setBills] = useState<Bill[]>([]);
    const [activities, setActivities] = useState<ActivityLog[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [chartRange, setChartRange] = useState<ChartRange>('6');
    const [chartData, setChartData] = useState<ChartMonth[]>([]);
    const [chartLoading, setChartLoading] = useState(true);
    const [allOutstanding, setAllOutstanding] = useState<Bill[]>([]);
    const [outstandingLoading, setOutstandingLoading] = useState(true);
    const [paymentMode, setPaymentMode] = useState<'all' | 'month' | 'range'>('all');
    const [paymentFrom, setPaymentFrom] = useState(monthKey(new Date()));
    const [paymentTo, setPaymentTo] = useState(monthKey(new Date()));
    const [paymentRecords, setPaymentRecords] = useState<PaymentRecord[]>([]);
    const [paymentTotal, setPaymentTotal] = useState(0);
    const [paymentsLoading, setPaymentsLoading] = useState(true);
    const [paymentError, setPaymentError] = useState('');
    const [dataVersion, setDataVersion] = useState(0);

    useEffect(() => {
        const refresh = () => setDataVersion((value) => value + 1);
        window.addEventListener('chenaxo:data-changed', refresh);
        return () => window.removeEventListener('chenaxo:data-changed', refresh);
    }, []);

    const now = new Date();
    const today = localDateString(now);
    const currentMonthStart = `${monthKey(now)}-01`;
    const currentMonthTitle = now.toLocaleDateString(language === 'th' ? 'th-TH' : 'en-US', {
        month: 'long',
        year: 'numeric'
    });

    useEffect(() => {
        let cancelled = false;

        async function loadOverview() {
            if (!supabase) {
                setError(t('dashboardSupabaseMissing'));
                setLoading(false);
                return;
            }

            setLoading(true);
            setError('');

            try {
                const { data: billRows, error: billError } = await supabase
                    .from('monthly_bills')
                    .select('id,member_id,amount_due,due_date')
                    .eq('billing_month', currentMonthStart)
                    .order('due_date', { ascending: true });

                if (billError) throw billError;

                const rows = billRows ?? [];
                const { data: historicalRows, error: historicalError } = await supabase
                    .from('historical_records')
                    .select('id,member_id,amount_due,due_date,payments')
                    .eq('billing_month', currentMonthStart);
                if (historicalError) throw historicalError;
                const historical = historicalRows ?? [];

                const billIds = rows.map((bill) => bill.id);
                const memberIds = [...new Set([
                    ...rows.map((bill) => bill.member_id),
                    ...historical.map((bill) => bill.member_id)
                ])];

                let memberMap = new Map<string, { nickname: string; surname: string }>();

                if (memberIds.length) {
                    const { data: memberRows, error: memberError } = await supabase
                        .from('members')
                        .select('id,nickname,surname')
                        .in('id', memberIds);

                    if (memberError) throw memberError;

                    memberMap = new Map(
                        (memberRows ?? []).map((member) => [
                            member.id,
                            {
                                nickname: member.nickname,
                                surname: member.surname
                            }
                        ])
                    );
                }

                let paymentRows: {
                    bill_id: string;
                    amount: number;
                    voided_at: string | null;
                }[] = [];

                if (billIds.length) {
                    const { data, error: paymentError } = await supabase
                        .from('payments')
                        .select('bill_id,amount,voided_at')
                        .in('bill_id', billIds);

                    if (paymentError) throw paymentError;
                    paymentRows = (data ?? []) as typeof paymentRows;
                }

                const result: Bill[] = [
                    ...rows.map((row) => {
                        const paid = paymentRows
                            .filter((payment) => payment.bill_id === row.id && !payment.voided_at)
                            .reduce((sum, payment) => sum + Number(payment.amount), 0);
                        const member = memberMap.get(row.member_id);
                        const amountDue = Number(row.amount_due);
                        return {
                            ...row,
                            amount_due: amountDue,
                            nickname: member?.nickname ?? t('dashboardUnknownMember'),
                            surname: member?.surname ?? '',
                            paid,
                            remaining: Math.max(0, amountDue - paid)
                        };
                    }),
                    ...historical.map((row) => {
                        const paid = (Array.isArray(row.payments) ? row.payments : [])
                            .reduce((sum: number, payment: any) => sum + Number(payment.amount || 0), 0);
                        const member = memberMap.get(row.member_id);
                        const amountDue = Number(row.amount_due);
                        return {
                            id: row.id,
                            member_id: row.member_id,
                            amount_due: amountDue,
                            due_date: row.due_date,
                            nickname: member?.nickname ?? t('dashboardUnknownMember'),
                            surname: member?.surname ?? '',
                            paid,
                            remaining: Math.max(0, amountDue - paid)
                        };
                    })
                ];
                let recentLogs: ActivityLog[] = [];

                const { data: logRows, error: logError } = await supabase
                    .from('audit_logs')
                    .select('id,action,entity_table,new_data,old_data,created_at')
                    .order('created_at', { ascending: false })
                    .limit(5);

                if (!logError) {
                    recentLogs = (logRows ?? []) as ActivityLog[];
                }

                if (!cancelled) {
                    setBills(result);
                    setActivities(recentLogs);
                }
            } catch (err) {
                if (!cancelled) {
                    setError(
                        err instanceof Error
                            ? err.message
                            : t('dashboardLoadError')
                    );
                }
            } finally {
                if (!cancelled) setLoading(false);
            }
        }

        void loadOverview();

        return () => {
            cancelled = true;
        };
    }, [currentMonthStart, dataVersion]);

    useEffect(() => {
        let cancelled = false;
        async function loadAllOutstanding() {
            if (!supabase) { setOutstandingLoading(false); return; }
            setOutstandingLoading(true);
            try {
                const allBills: { id: string; member_id: string; amount_due: number; due_date: string }[] = [];
                for (let offset = 0; ; offset += 1000) {
                    const { data, error: billError } = await supabase.from('monthly_bills')
                        .select('id,member_id,amount_due,due_date')
                        .order('due_date', { ascending: true })
                        .range(offset, offset + 999);
                    if (billError) throw billError;
                    const page = (data ?? []) as typeof allBills;
                    allBills.push(...page);
                    if (page.length < 1000) break;
                }

                const { data: historicalRows, error: historicalError } = await supabase
                    .from('historical_records')
                    .select('id,member_id,amount_due,due_date,payments');
                if (historicalError) throw historicalError;
                const historical = historicalRows ?? [];

                const paidByBill = new Map<string, number>();
                for (let offset = 0; offset < allBills.length; offset += 400) {
                    const ids = allBills.slice(offset, offset + 400).map((bill) => bill.id);
                    if (!ids.length) continue;
                    const { data, error: paymentError } = await supabase.from('payments')
                        .select('bill_id,amount,voided_at')
                        .in('bill_id', ids)
                        .is('voided_at', null);
                    if (paymentError) throw paymentError;
                    (data ?? []).forEach((payment: any) => paidByBill.set(
                        payment.bill_id,
                        (paidByBill.get(payment.bill_id) ?? 0) + Number(payment.amount)
                    ));
                }

                const memberIds = [...new Set([
                    ...allBills.map((bill) => bill.member_id),
                    ...historical.map((bill) => bill.member_id)
                ])];
                const memberMap = new Map<string, { nickname: string; surname: string }>();
                for (let offset = 0; offset < memberIds.length; offset += 400) {
                    const ids = memberIds.slice(offset, offset + 400);
                    const { data, error: memberError } = await supabase.from('members')
                        .select('id,nickname,surname').in('id', ids);
                    if (memberError) throw memberError;
                    (data ?? []).forEach((member: any) => memberMap.set(member.id, member));
                }

                const outstanding = [
                    ...allBills.map((bill) => {
                        const paid = paidByBill.get(bill.id) ?? 0;
                        const member = memberMap.get(bill.member_id);
                        return {
                            ...bill,
                            amount_due: Number(bill.amount_due),
                            paid,
                            remaining: Math.max(0, Number(bill.amount_due) - paid),
                            nickname: member?.nickname ?? t('dashboardUnknownMember'),
                            surname: member?.surname ?? ''
                        };
                    }),
                    ...historical.map((bill) => {
                        const paid = (Array.isArray(bill.payments) ? bill.payments : [])
                            .reduce((sum: number, payment: any) => sum + Number(payment.amount || 0), 0);
                        const member = memberMap.get(bill.member_id);
                        return {
                            id: bill.id,
                            member_id: bill.member_id,
                            amount_due: Number(bill.amount_due),
                            due_date: bill.due_date,
                            paid,
                            remaining: Math.max(0, Number(bill.amount_due) - paid),
                            nickname: member?.nickname ?? t('dashboardUnknownMember'),
                            surname: member?.surname ?? ''
                        };
                    })
                ].filter((bill) => bill.remaining > 0 && bill.due_date < today)
                 .sort((a, b) => a.due_date.localeCompare(b.due_date));

                if (!cancelled) setAllOutstanding(outstanding);
            } catch (err) {
                if (!cancelled) console.error('Dashboard outstanding balances error:', err);
            } finally {
                if (!cancelled) setOutstandingLoading(false);
            }
        }
        void loadAllOutstanding();
        return () => { cancelled = true; };
    }, [dataVersion, today]);

    useEffect(() => {
        let cancelled = false;
        async function loadPaymentRecords() {
            if (!supabase) { setPaymentsLoading(false); return; }
            setPaymentsLoading(true); setPaymentError('');
            try {
                if (paymentMode !== 'all' && (!paymentFrom || (paymentMode === 'range' && (!paymentTo || paymentFrom > paymentTo)))) {
                    throw new Error(t('dashboardInvalidMonthRange'));
                }
                const start = paymentMode !== 'all' ? new Date(`${paymentFrom}-01T00:00:00`) : null;
                const end = paymentMode !== 'all'
                    ? new Date(`${paymentMode === 'month' ? paymentFrom : paymentTo}-01T00:00:00`)
                    : null;
                if (end) end.setMonth(end.getMonth() + 1);

                const rows: { id: string; bill_id: string; amount: number; paid_at: string; method: string | null }[] = [];
                for (let offset = 0; ; offset += 1000) {
                    let query = supabase.from('payments')
                        .select('id,bill_id,amount,paid_at,method')
                        .is('voided_at', null);

                    if (start && end) {
                        query = query.gte('paid_at', start.toISOString()).lt('paid_at', end.toISOString());
                    }

                    const { data, error: queryError } = await query
                        .order('paid_at', { ascending: false }).range(offset, offset + 999);
                    if (queryError) throw queryError;
                    const page = (data ?? []) as typeof rows; rows.push(...page);
                    if (page.length < 1000) break;
                }
                const billIds = [...new Set(rows.map((row) => row.bill_id))];
                const billMember = new Map<string, string>();
                for (let offset = 0; offset < billIds.length; offset += 400) {
                    const { data, error: billError } = await supabase.from('monthly_bills')
                        .select('id,member_id').in('id', billIds.slice(offset, offset + 400));
                    if (billError) throw billError;
                    (data ?? []).forEach((bill: any) => billMember.set(bill.id, bill.member_id));
                }
                const { data: historicalRows, error: historicalError } = await supabase
                    .from('historical_records')
                    .select('id,member_id,payments');
                if (historicalError) throw historicalError;
                const historical = historicalRows ?? [];

                const memberIds = [...new Set([
                    ...billMember.values(),
                    ...historical.map((record) => record.member_id)
                ])];
                const memberNames = new Map<string, { nickname: string; surname: string }>();
                for (let offset = 0; offset < memberIds.length; offset += 400) {
                    const { data, error: memberError } = await supabase.from('members')
                        .select('id,nickname,surname').in('id', memberIds.slice(offset, offset + 400));
                    if (memberError) throw memberError;
                    (data ?? []).forEach((member: any) => memberNames.set(member.id, member));
                }
                const result = [
                    ...rows.map((row) => {
                        const member = memberNames.get(billMember.get(row.bill_id) ?? '');
                        return {
                            ...row,
                            amount: Number(row.amount),
                            nickname: member?.nickname ?? t('dashboardUnknownMember'),
                            surname: member?.surname ?? ''
                        };
                    }),
                    ...historical.flatMap((record) =>
                        (Array.isArray(record.payments) ? record.payments : [])
                            .filter((payment: any) => {
                                if (!start || !end) return true;
                                const paidAt = new Date(payment.paid_at);
                                return paidAt >= start && paidAt < end;
                            })
                            .map((payment: any, index: number) => {
                                const member = memberNames.get(record.member_id);
                                return {
                                    id: `${record.id}-${index}`,
                                    bill_id: record.id,
                                    amount: Number(payment.amount || 0),
                                    paid_at: payment.paid_at,
                                    method: payment.method ?? null,
                                    nickname: member?.nickname ?? t('dashboardUnknownMember'),
                                    surname: member?.surname ?? ''
                                };
                            })
                    )
                ].sort((a, b) => b.paid_at.localeCompare(a.paid_at));

                if (!cancelled) {
                    setPaymentRecords(result);
                    setPaymentTotal(result.reduce((sum, row) => sum + row.amount, 0));
                }
            } catch (err) {
                if (!cancelled) { setPaymentRecords([]); setPaymentTotal(0); setPaymentError(err instanceof Error ? err.message : t('dashboardLoadError')); }
            } finally { if (!cancelled) setPaymentsLoading(false); }
        }
        void loadPaymentRecords();
        return () => { cancelled = true; };
    }, [paymentMode, paymentFrom, paymentTo, language, dataVersion]);

    useEffect(() => {
        let cancelled = false;

        async function loadChart() {
            if (!supabase) {
                setChartLoading(false);
                return;
            }

            setChartLoading(true);

            try {
                const startDate = chartRange === 'all'
                    ? null
                    : new Date(
                        now.getFullYear(),
                        now.getMonth() - Number(chartRange) + 1,
                        1
                    );

                const paymentRows: { amount: number; paid_at: string }[] = [];

                for (let offset = 0; ; offset += 1000) {
                    let query = supabase
                        .from('payments')
                        .select('amount,paid_at,voided_at')
                        .is('voided_at', null)
                        .order('paid_at', { ascending: true })
                        .range(offset, offset + 999);

                    if (startDate) {
                        query = query.gte('paid_at', startDate.toISOString());
                    }

                    const { data, error: paymentError } = await query;

                    if (paymentError) throw paymentError;

                    const page = (data ?? []) as {
                        amount: number;
                        paid_at: string;
                        voided_at: string | null;
                    }[];

                    paymentRows.push(
                        ...page.map((payment) => ({
                            amount: Number(payment.amount),
                            paid_at: payment.paid_at
                        }))
                    );

                    if (page.length < 1000) break;
                }

                for (let offset = 0; ; offset += 1000) {
                    const { data: historicalRows, error: historicalError } = await supabase
                        .from('historical_records')
                        .select('id,payments')
                        .order('billing_month', { ascending: true })
                        .order('id', { ascending: true })
                        .range(offset, offset + 999);

                    if (historicalError) throw historicalError;

                    const page = historicalRows ?? [];

                    page.forEach((record) => {
                        (Array.isArray(record.payments) ? record.payments : []).forEach((payment: any) => {
                            const paidAt = String(payment.paid_at || '');
                            const amount = Number(payment.amount || 0);

                            if (!paidAt || !Number.isFinite(amount) || amount <= 0) return;

                            const paidDate = new Date(paidAt);
                            if (Number.isNaN(paidDate.getTime())) return;
                            if (startDate && paidDate < startDate) return;

                            paymentRows.push({
                                amount,
                                paid_at: paidAt
                            });
                        });
                    });

                    if (page.length < 1000) break;
                }

                const totals = new Map<string, number>();

                paymentRows.forEach((payment) => {
                    const date = new Date(payment.paid_at);
                    const key = monthKey(date);
                    totals.set(key, (totals.get(key) ?? 0) + payment.amount);
                });

                let firstMonth: Date;

                if (chartRange === 'all' && paymentRows.length) {
                    const earliest = paymentRows.reduce((min, payment) => {
                        return payment.paid_at < min ? payment.paid_at : min;
                    }, paymentRows[0].paid_at);

                    const earliestDate = new Date(earliest);
                    firstMonth = new Date(
                        earliestDate.getFullYear(),
                        earliestDate.getMonth(),
                        1
                    );
                } else {
                    const count = chartRange === 'all' ? 6 : Number(chartRange);
                    firstMonth = new Date(
                        now.getFullYear(),
                        now.getMonth() - count + 1,
                        1
                    );
                }

                const months: ChartMonth[] = [];
                const cursor = new Date(firstMonth.getFullYear(), firstMonth.getMonth(), 1);
                const last = new Date(now.getFullYear(), now.getMonth(), 1);

                while (cursor <= last) {
                    const key = monthKey(cursor);
                    months.push({
                        key,
                        label: monthLabel(cursor, language),
                        total: totals.get(key) ?? 0
                    });
                    cursor.setMonth(cursor.getMonth() + 1);
                }

                if (!cancelled) setChartData(months);
            } catch (err) {
                if (!cancelled) {
                    setChartData([]);
                    console.error('Dashboard chart error:', err);
                }
            } finally {
                if (!cancelled) setChartLoading(false);
            }
        }

        void loadChart();

        return () => {
            cancelled = true;
        };
    }, [chartRange, language, dataVersion]);

    const totals = useMemo(() => ({
        due: bills.reduce((sum, bill) => sum + bill.amount_due, 0),
        paid: bills.reduce((sum, bill) => sum + bill.paid, 0),
        remaining: bills.reduce((sum, bill) => sum + bill.remaining, 0),
        count: bills.length
    }), [bills]);

    const statusCounts = useMemo(() => {
        const result = {
            paid: 0,
            partial: 0,
            unpaid: 0,
            overdue: 0
        };

        bills.forEach((bill) => {
            if (bill.remaining <= 0) {
                result.paid += 1;
            } else if (bill.paid > 0) {
                result.partial += 1;
            } else if (bill.due_date < today) {
                result.overdue += 1;
            } else {
                result.unpaid += 1;
            }
        });

        return result;
    }, [bills, today]);

    const upcomingBills = useMemo(() => allOutstanding.slice(0, 6), [allOutstanding]);

    const activeMembers = useMemo(
        () => members.filter((member) => member.active),
        [members]
    );

    const chartMax = Math.max(1, ...chartData.map((item) => item.total));
    const paidPercent = totals.due > 0
        ? Math.min(100, (totals.paid / totals.due) * 100)
        : 0;

    return (
        <LocalizedContent><div className="overview-page">
            <section className="overview-payment-banner">
                <div className="overview-payment-copy">
                    <span className="overview-eyebrow">PAYMENT CENTER</span>
                    <h2>{t('dashboardManageIncome')}</h2>
                    <p>{t('dashboardDescription')}</p>
                </div>

                <button
                    type="button"
                    className="overview-pay-button"
                    onClick={onQuickPay}
                >
                    <Wallet size={20} />
                    {t('dashboardRecordPayment')}
                </button>
            </section>

            {error && (
                <div className="overview-error">
                    {error}
                    <button type="button" onClick={() => window.location.reload()}>
                        {t('dashboardReload')}
                    </button>
                </div>
            )}

            <div className="overview-section-heading">
                <div>
                    <h2>{t('dashboardMonthlySummary')}</h2>
                    <p>{currentMonthTitle} · {t('dashboardRealBillData')}</p>
                </div>
                <span className="overview-live-label">
                    <span />
                    {t('dashboardLiveUpdate')}
                </span>
            </div>

            <section className="overview-stat-grid">
                <article className="overview-stat-card">
                    <div className="overview-stat-top">
                        <span>{t('dashboardExpected')}</span>
                        <span className="overview-stat-icon blue"><ReceiptText size={19} /></span>
                    </div>
                    <strong>{loading ? '—' : money(totals.due)}</strong>
                    <small>{totals.count} {t('dashboardBillsThisMonth')}</small>
                </article>

                <article className="overview-stat-card">
                    <div className="overview-stat-top">
                        <span>{t('dashboardReceived')}</span>
                        <span className="overview-stat-icon green"><CircleCheck size={19} /></span>
                    </div>
                    <strong className="overview-green">{loading ? '—' : money(totals.paid)}</strong>
                    <small>{t('dashboardExcludeVoided')}</small>
                </article>

                <article className="overview-stat-card">
                    <div className="overview-stat-top">
                        <span>{t('dashboardOutstanding')}</span>
                        <span className="overview-stat-icon orange"><Clock3 size={19} /></span>
                    </div>
                    <strong className="overview-orange">
                        {outstandingLoading ? '—' : money(allOutstanding.reduce((sum, bill) => sum + bill.remaining, 0))}
                    </strong>
                    <small>{t('dashboardRemaining')}</small>
                </article>


    <button
        type="button"
        className="overview-stat-card overview-stat-card-button"
        onClick={onViewMembers}
        aria-label={t('dashboardGoMembers')}
    >
        <div className="overview-stat-top">
            <span>{t('dashboardActiveMembers')}</span>
            <span className="overview-stat-icon purple"><Users size={19} /></span>
        </div>
        <strong>{membersLoading ? '—' : `${activeMembers.length} ${t('dashboardPeople')}`}</strong>
        <small>{t('dashboardOfAllMembers')} {members.length} {t('dashboardPeople')}</small>
    </button>

            </section>

            <section className="overview-main-grid">
                <article className="overview-card overview-chart-card">
                    <div className="overview-card-heading">
                        <div>
                            <h3><TrendingUp size={18} /> {t('dashboardIncomeTrend')}</h3>
                            <p>{t('dashboardPaymentDate')}</p>
                        </div>

                        <select
                            value={chartRange}
                            onChange={(event) => setChartRange(event.target.value as ChartRange)}
                            aria-label="{t('dashboardChartRange')}"
                        >
                            <option value="3">3 {t('dashboardMonths')}</option>
                            <option value="6">6 {t('dashboardMonths')}</option>
                            <option value="12">12 {t('dashboardMonths')}</option>
                            <option value="all">{t('dashboardAll')}</option>
                        </select>
                    </div>

                    {chartLoading ? (
                        <div className="overview-chart-empty">
                            <RefreshCw className="overview-spin" size={20} />
                            {t('dashboardLoadingChart')}
                        </div>
                    ) : chartData.length === 0 ? (
                        <div className="overview-chart-empty">
                            {t('dashboardNoPayments')}
                        </div>
                    ) : (
                        <>
                            <div className="overview-chart-scroll">
                                <div className="overview-chart">
                                    {chartData.map((item) => {
                                        const height = item.total > 0
                                            ? Math.max(5, (item.total / chartMax) * 145)
                                            : 3;

                                        return (
                                            <div className="overview-chart-column" key={item.key}>
                                                <span className="overview-chart-value">
                                                    {item.total > 0
                                                        ? new Intl.NumberFormat(language === 'th' ? 'th-TH' : 'en-US', {
                                                            notation: 'compact',
                                                            maximumFractionDigits: 1
                                                        }).format(item.total)
                                                        : ''}
                                                </span>
                                                <div className="overview-chart-track">
                                                    <div
                                                        className={`overview-chart-bar ${item.total > 0 ? 'has-value' : ''}`}
                                                        style={{ height: `${height}px` }}
                                                        title={`${item.label}: ${money(item.total)}`}
                                                    />
                                                </div>
                                                <span className="overview-chart-label">{item.label}</span>
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>
                            <div className="overview-chart-legend">
                                <span />
                                {t('dashboardRecordedIncome')}
                            </div>
                        </>
                    )}
                </article>

                <article className="overview-card overview-status-card">
                    <div className="overview-card-heading">
                        <div>
                            <h3><Activity size={18} /> {t('dashboardPaymentStatus')}</h3>
                            <p>{t('dashboardMonthlyBillStatus')}</p>
                        </div>
                    </div>

                    {loading ? (
                        <div className="overview-chart-empty">{t('dashboardLoading')}</div>
                    ) : bills.length === 0 ? (
                        <div className="overview-chart-empty">
                            {t('dashboardNoBills')}
                            <small>{t('dashboardCreateBillsFirst')}</small>
                        </div>
                    ) : (
                        <>
                            <div className="overview-progress-track">
                                <div
                                    className="overview-progress-fill"
                                    style={{ width: `${paidPercent}%` }}
                                />
                            </div>
                            <div className="overview-progress-caption">
                                <strong>{paidPercent.toFixed(0)}%</strong>
                                <span>{t('dashboardCollectionProgress')}</span>
                            </div>

                            <div className="overview-status-list">
                                <div>
                                    <span className="overview-status-dot paid" />
                                    <span>{t('dashboardPaid')}</span>
                                    <strong>{statusCounts.paid}</strong>
                                </div>
                                <div>
                                    <span className="overview-status-dot partial" />
                                    <span>{t('dashboardPartial')}</span>
                                    <strong>{statusCounts.partial}</strong>
                                </div>
                                <div>
                                    <span className="overview-status-dot unpaid" />
                                    <span>{t('dashboardUnpaid')}</span>
                                    <strong>{statusCounts.unpaid}</strong>
                                </div>
                                <div>
                                    <span className="overview-status-dot overdue" />
                                    <span>{t('dashboardOverdue')}</span>
                                    <strong>{statusCounts.overdue}</strong>
                                </div>
                            </div>
                        </>
                    )}
                </article>
            </section>

            <section className="overview-main-grid overview-lower-grid">
                <article className="overview-card">
                    <div className="overview-card-heading">
                        <div>
                            <h3><CalendarClock size={18} /> {t('dashboardAllOutstandingTitle')}</h3>
                            <p>{t('dashboardAllOutstandingDescription')}</p>
                        </div>
                        <span className="overview-count-pill">{money(allOutstanding.reduce((sum, bill) => sum + bill.remaining, 0))}</span>
                    </div>

                    {outstandingLoading ? (
                        <div className="overview-list-empty">{t('dashboardLoading')}</div>
                    ) : allOutstanding.length === 0 ? (
                        <div className="overview-list-empty">
                            <CircleCheck size={23} />
                            {t('dashboardNoOutstanding')}
                        </div>
                    ) : (
                        <div className="overview-due-list">
                            {upcomingBills.map((bill) => {
                                const overdue = bill.due_date < today;

                                return (
                                    <div className="overview-due-row" key={bill.id}>
                                        <div className="overview-due-avatar">
                                            {(bill.nickname || '?').slice(0, 1)}
                                        </div>
                                        <div className="overview-due-info">
                                            <strong data-no-translate="true">{bill.nickname} {bill.surname}</strong>
                                            <small>{t('dashboardDueDate')} {formatDate(bill.due_date, language)}</small>
                                        </div>
                                        <div className="overview-due-balance">
                                            <strong>{money(bill.remaining)}</strong>
                                            <span className={overdue ? 'overdue' : 'due-soon'}>
                                                {overdue ? t('dashboardOverdue') : t('dashboardDueSoon')}
                                            </span>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </article>



                <article className="overview-card">
                    <div className="overview-card-heading">
                        <div>
                            <h3><Activity size={18} /> {t('dashboardRecentActivity')}</h3>
                            <p>{t('dashboardRecentActivityDescription')}</p>
                        </div>
                    </div>

                    {activities.length === 0 ? (
                        <div className="overview-list-empty">
                            {t('dashboardNoActivity')}
                        </div>
                    ) : (
                        <div className="overview-activity-list">
                            {activities.slice(0, 5).map((item) => (
                                <div className="overview-activity-row" key={item.id}>
                                    <span className="overview-activity-icon">
                                        {item.entity_table === 'payments'
                                            ? <Wallet size={16} />
                                            : item.entity_table === 'members'
                                                ? <Users size={16} />
                                                : <ReceiptText size={16} />}
                                    </span>
                                    <div>
                                        <strong>{getActivityTitle(item, t)}</strong>
                                        <small>{getActivityDescription(item, t)}</small>
                                        <time>{formatActivityDate(item.created_at, language)}</time>
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}

                    <button
                        type="button"
                        className="overview-text-link"
                        onClick={onViewMembers}
                    >
                        {t('dashboardViewMembers')}
                        <ArrowUpRight size={15} />
                    </button>
                </article>
            </section>

        </div></LocalizedContent>
    );
}
