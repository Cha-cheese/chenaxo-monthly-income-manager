
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
    ChevronLeft,
    ChevronRight,
    RefreshCw,
    ReceiptText,
    Wallet,
    CircleCheck,
    Clock3,
    X,
    Search
} from 'lucide-react';
import { supabase, money } from '../lib';
import { useLanguage, LocalizedContent } from '../i18n';

type Bill = {
    id: string;
    member_id: string;
    billing_month: string;
    amount_due: number;
    due_date: string;
    note: string | null;
    nickname: string;
    surname: string;
    paid: number;
    remaining: number;
    payments: Payment[];
};

type Payment = {
    id: string;
    amount: number;
    paid_at: string;
    method: string | null;
    note: string | null;
    voided_at: string | null;
    void_reason: string | null;
};

type HistoricalPayment = {
    amount: number;
    paid_at: string;
    method: string | null;
    note: string | null;
};

type HistoricalRecord = {
    id: string;
    member_id: string;
    nickname: string;
    billing_month: string;
    amount_due: number;
    due_date: string;
    payments: HistoricalPayment[];
};

function localDateString() {
    const d = new Date();
    return [
        d.getFullYear(),
        String(d.getMonth() + 1).padStart(2, '0'),
        String(d.getDate()).padStart(2, '0')
    ].join('-');
}

function getMonthStart(value: string) {
    return `${value}-01`;
}

function formatDate(value: string, language: 'th' | 'en') {
    if (!value) return '-';
    return new Date(`${value.slice(0, 10)}T00:00:00`).toLocaleDateString(
        language === 'th' ? 'th-TH' : 'en-US',
        { day: 'numeric', month: 'short', year: 'numeric' }
    );
}

function getStatus(bill: Bill) {
    if (bill.remaining <= 0) {
        return { label: 'ชำระครบ', className: 'bill-paid' };
    }

    if (bill.due_date > localDateString()) {
        return { label: 'ยังไม่ถึงกำหนด', className: 'bill-not-due' };
    }

    if (bill.paid > 0) {
        return { label: 'ชำระบางส่วน', className: 'bill-partial' };
    }

    if (bill.due_date < localDateString()) {
        return { label: 'เกินกำหนด', className: 'bill-overdue' };
    }

    return { label: 'ยังไม่ชำระ', className: 'bill-unpaid' };
}

type BillingPageProps = {
    quickPay?: boolean;
    onQuickPayHandled?: () => void;
};

export default function BillingPage({
    quickPay = false,
    onQuickPayHandled
}: BillingPageProps) {
    const { language } = useLanguage();
    const [month, setMonth] = useState(() => {
        const d = new Date();
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    });

    const [bills, setBills] = useState<Bill[]>([]);
    const [historicalRecords, setHistoricalRecords] = useState<HistoricalRecord[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [message, setMessage] = useState('');

    const [quickPayOpen, setQuickPayOpen] = useState(false);
    const [quickPayQuery, setQuickPayQuery] = useState('');

    const [selectedBill, setSelectedBill] = useState<Bill | null>(null);
    const [paymentAmount, setPaymentAmount] = useState('');
    const [paymentDate, setPaymentDate] = useState(localDateString());
    const [paymentMethod, setPaymentMethod] = useState('เงินสด');
    const [paymentNote, setPaymentNote] = useState('');
    const [savingPayment, setSavingPayment] = useState(false);

    const monthStart = useMemo(() => getMonthStart(month), [month]);

    const monthTitle = useMemo(() => {
        const [year, m] = month.split('-').map(Number);
        return new Date(year, m - 1, 1).toLocaleDateString(language === 'th' ? 'th-TH' : 'en-US', {
            month: 'long',
            year: 'numeric'
        });
    }, [month, language]);

    const loadBills = useCallback(async () => {
        if (!supabase) {
            setError('ไม่พบการตั้งค่า Supabase');
            setLoading(false);
            return;
        }

        setLoading(true);
        setError('');

        try {
            const { data: billRows, error: billError } = await supabase
                .from('monthly_bills')
                .select('id,member_id,billing_month,amount_due,due_date,note')
                .eq('billing_month', monthStart)
                .order('due_date', { ascending: true });

            if (billError) throw billError;

            const rows = billRows ?? [];
            const memberIds = [...new Set(rows.map((b) => b.member_id))];
            const billIds = rows.map((b) => b.id);

            let memberMap = new Map<string, { nickname: string; surname: string }>();

            if (memberIds.length) {
                const { data: memberRows, error: memberError } = await supabase
                    .from('members')
                    .select('id,nickname,surname')
                    .in('id', memberIds);

                if (memberError) throw memberError;

                memberMap = new Map(
                    (memberRows ?? []).map((m) => [
                        m.id,
                        { nickname: m.nickname, surname: m.surname }
                    ])
                );
            }

            let paymentRows: Payment[] = [];

            if (billIds.length) {
                const { data, error: paymentError } = await supabase
                    .from('payments')
                    .select('id,bill_id,amount,paid_at,method,note,voided_at,void_reason')
                    .in('bill_id', billIds)
                    .order('paid_at', { ascending: false });

                if (paymentError) throw paymentError;
                paymentRows = (data ?? []) as (Payment & { bill_id: string })[];
            }

            const result: Bill[] = rows.map((row) => {
                const payments = paymentRows.filter(
                    (p) => (p as Payment & { bill_id: string }).bill_id === row.id
                );

                const paid = payments
                    .filter((p) => !p.voided_at)
                    .reduce((sum, p) => sum + Number(p.amount), 0);

                const member = memberMap.get(row.member_id);

                return {
                    ...row,
                    amount_due: Number(row.amount_due),
                    nickname: member?.nickname ?? 'ไม่พบชื่อสมาชิก',
                    surname: member?.surname ?? '',
                    paid,
                    remaining: Math.max(0, Number(row.amount_due) - paid),
                    payments
                };
            });

            const { data: historicalRows, error: historicalError } = await supabase
                .from('historical_records')
                .select('id,member_id,billing_month,amount_due,due_date,payments')
                .eq('billing_month', monthStart)
                .order('due_date', { ascending: true });

            if (historicalError) throw historicalError;

            const historicalMemberIds = [
                ...new Set((historicalRows ?? []).map(row => row.member_id))
            ];

            let historicalMemberMap = new Map<string, { nickname: string; surname: string }>();

            if (historicalMemberIds.length > 0) {
                const { data: historicalMembers, error: historicalMembersError } = await supabase
                    .from('members')
                    .select('id,nickname,surname')
                    .in('id', historicalMemberIds);

                if (historicalMembersError) throw historicalMembersError;

                historicalMemberMap = new Map(
                    (historicalMembers ?? []).map(member => [
                        member.id,
                        { nickname: member.nickname, surname: member.surname }
                    ])
                );
            }

            const historicalResult: HistoricalRecord[] = (historicalRows ?? []).map(row => {
                const member = historicalMemberMap.get(row.member_id);

                return {
                    ...row,
                    nickname: member
                        ? `${member.nickname} ${member.surname || ''}`.trim()
                        : 'ไม่พบชื่อสมาชิก',
                    amount_due: Number(row.amount_due),
                    payments: Array.isArray(row.payments) ? row.payments : []
                };
            });

            setBills(result);
            setHistoricalRecords(historicalResult);
        } catch (err) {
            const message = err instanceof Error ? err.message : 'ไม่สามารถโหลดข้อมูลบิลได้';
            setError(message);
        } finally {
            setLoading(false);
        }
    }, [monthStart]);

    useEffect(() => {
        void loadBills();
    }, [loadBills]);

    useEffect(() => {
        if (quickPay) {
            setQuickPayQuery('');
            setQuickPayOpen(true);
            onQuickPayHandled?.();
        }
    }, [quickPay, onQuickPayHandled]);

    const totals = useMemo(() => ({
        count: bills.length,
        due: bills.reduce((sum, b) => sum + b.amount_due, 0),
        paid: bills.reduce((sum, b) => sum + b.paid, 0),
        remaining: bills.reduce((sum, b) => sum + b.remaining, 0)
    }), [bills]);

    const quickPayBills = useMemo(() => {
        const keyword = quickPayQuery.trim().toLowerCase();

        return bills.filter((bill) => {
            const hasBalance = bill.remaining > 0;
            const fullName = `${bill.nickname} ${bill.surname}`.toLowerCase();
            return hasBalance && (!keyword || fullName.includes(keyword));
        });
    }, [bills, quickPayQuery]);

    function openPayment(bill: Bill) {
        setSelectedBill(bill);
        setPaymentAmount(bill.remaining > 0 ? String(bill.remaining) : '');
        setPaymentDate(localDateString());
        setPaymentMethod('เงินสด');
        setPaymentNote('');
    }

    async function savePayment() {
        if (!supabase || !selectedBill) return;

        const amount = Number(paymentAmount);

        if (!Number.isFinite(amount) || amount <= 0) {
            setError('กรุณากรอกยอดชำระให้ถูกต้อง');
            return;
        }

        if (amount > selectedBill.remaining) {
            setError('ยอดชำระมากกว่ายอดคงเหลือ');
            return;
        }

        setSavingPayment(true);
        setError('');

        try {
            const { error: paymentError } = await supabase.rpc('record_payment', {
                p_bill_id: selectedBill.id,
                p_amount: amount,
                p_paid_at: new Date(`${paymentDate}T12:00:00`).toISOString(),
                p_method: paymentMethod,
                p_note: paymentNote.trim() || null
            });

            if (paymentError) throw paymentError;

            setSelectedBill(null);
            setMessage('บันทึกรับชำระเรียบร้อยแล้ว');
            await loadBills();
        } catch (err) {
            setError(err instanceof Error ? err.message : 'บันทึกการชำระไม่สำเร็จ');
        } finally {
            setSavingPayment(false);
        }
    }

    function changeMonth(offset: number) {
        const [year, m] = month.split('-').map(Number);
        const next = new Date(year, m - 1 + offset, 1);
        setMonth(`${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}`);
        setMessage('');
        setError('');
    }

    return (
        <LocalizedContent><div className="billing-page">
            <section className="stat-grid billing-stats">
                <div className="stat-card">
                    <div className="stat-icon blue"><ReceiptText size={19} /></div>
                    <span>จำนวนบิล</span>
                    <strong>{totals.count} รายการ</strong>
                    <small>ประจำเดือน {monthTitle}</small>
                </div>

                <div className="stat-card">
                    <div className="stat-icon purple"><Wallet size={19} /></div>
                    <span>ยอดเรียกเก็บ</span>
                    <strong>{money(totals.due)}</strong>
                    <small>ยอดรวมตามบิลทั้งหมด</small>
                </div>

                <div className="stat-card">
                    <div className="stat-icon green"><CircleCheck size={19} /></div>
                    <span>รับชำระแล้ว</span>
                    <strong>{money(totals.paid)}</strong>
                    <small>ไม่นับรายการที่ยกเลิก</small>
                </div>

                <div className="stat-card">
                    <div className="stat-icon orange"><Clock3 size={19} /></div>
                    <span>ยอดคงเหลือ</span>
                    <strong>{money(totals.remaining)}</strong>
                    <small>ยอดที่ยังเรียกเก็บได้</small>
                </div>
            </section>

            <section className="panel billing-panel">
                <div className="panel-head billing-head">
                    <div>
                        <h3>บิลประจำเดือน</h3>
                        <p>ตรวจสอบยอดเรียกเก็บและบันทึกการรับชำระ</p>
                    </div>

                    <div className="billing-controls">
                        <div className="month-switch">
                            <button type="button" onClick={() => changeMonth(-1)}>
                                <ChevronLeft />
                            </button>

                            <b>{monthTitle}</b>

                            <button type="button" onClick={() => changeMonth(1)}>
                                <ChevronRight />
                            </button>
                        </div>

                        <input
                            className="billing-month-input"
                            type="month"
                            value={month}
                            onChange={(e) => {
                                setMonth(e.target.value);
                                setMessage('');
                                setError('');
                            }}
                        />

                    </div>
                </div>

                {error && <p className="billing-alert billing-error">{error}</p>}
                {message && <p className="billing-alert billing-success">{message}</p>}

                {loading ? (
                    <p className="muted billing-loading">กำลังโหลดข้อมูลบิล...</p>
                ) : bills.length === 0 ? (
                    <div className="billing-empty">
                        <ReceiptText size={32} />
                        <h3>ยังไม่มีบิลในเดือนนี้</h3>
                        <p>ระบบจะสร้างบิลให้อัตโนมัติเมื่อถึงรอบเดือน</p>
                    </div>
                ) : (
                    <div className="table-wrap">
                        <table className="billing-table">
                            <thead>
                                <tr>
                                    <th>สมาชิก</th>
                                    <th>วันครบกำหนด</th>
                                    <th>ยอดเรียกเก็บ</th>
                                    <th>ชำระแล้ว</th>
                                    <th>คงเหลือ</th>
                                    <th>สถานะ</th>
                                    <th>จัดการ</th>
                                </tr>
                            </thead>
                            <tbody>
                                {bills.map((bill) => {
                                    const status = getStatus(bill);

                                    return (
                                        <tr key={bill.id}>
                                            <td>
                                                <b data-no-translate="true">{bill.nickname} {bill.surname}</b>
                                            </td>
                                            <td>{formatDate(bill.due_date, language)}</td>
                                            <td>{money(bill.amount_due)}</td>
                                            <td>{money(bill.paid)}</td>
                                            <td className="billing-remaining">{money(bill.remaining)}</td>
                                            <td>
                                                <span className={`bill-status ${status.className}`}>
                                                    {status.label}
                                                </span>
                                            </td>
                                            <td>
                                                <button
                                                    type="button"
                                                    className="billing-pay-button"
                                                    disabled={bill.remaining <= 0}
                                                    onClick={() => openPayment(bill)}
                                                >
                                                    รับชำระ
                                                </button>
                                                <button
                                                    type="button"
                                                    className="billing-detail-button"
                                                    onClick={() => setSelectedBill(bill)}
                                                >
                                                    รายละเอียด
                                                </button>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                )}

                <div className="billing-footer">
                    <span>{language === 'th' ? `แสดง ${bills.length} บิล` : `Showing ${bills.length} bills`}</span>
                    <button type="button" onClick={() => void loadBills()} disabled={loading}>
                        <RefreshCw size={14} /> รีเฟรชข้อมูล
                    </button>
                </div>
            </section>

            <section className="panel billing-panel billing-historical-panel">
                <div className="panel-head billing-head">
                    <div>
                        <h3>ข้อมูลอ้างอิงย้อนหลัง</h3>
                        <p>ประวัติของเดือน {monthTitle} แยกจากบิลและยอดรับชำระจริง</p>
                    </div>
                    <span className="billing-historical-count">{historicalRecords.length} รายการ</span>
                </div>

                {loading ? (
                    <p className="muted billing-loading">กำลังโหลดข้อมูลย้อนหลัง...</p>
                ) : historicalRecords.length === 0 ? (
                    <div className="billing-empty">
                        <ReceiptText size={28} />
                        <h3>ไม่มีข้อมูลย้อนหลังในเดือนนี้</h3>
                    </div>
                ) : (
                    <div className="table-wrap">
                        <table className="billing-table">
                            <thead>
                                <tr>
                                    <th>สมาชิก</th>
                                    <th>วันครบกำหนด</th>
                                    <th>ยอดเรียกเก็บย้อนหลัง</th>
                                    <th>รับชำระตามประวัติ</th>
                                    <th>คงเหลือตามประวัติ</th>
                                    <th>รายการรับชำระ</th>
                                </tr>
                            </thead>
                            <tbody>
                                {historicalRecords.map(record => {
                                    const payments = record.payments ?? [];
                                    const paid = payments.reduce(
                                        (sum, payment) => sum + Number(payment.amount || 0), 0
                                    );

                                    return (
                                        <tr key={record.id}>
                                            <td>
                                                <b data-no-translate="true">{record.nickname}</b>
                                                <div className="billing-historical-tag">ข้อมูลย้อนหลัง</div>
                                            </td>
                                            <td>{formatDate(record.due_date, language)}</td>
                                            <td>{money(record.amount_due)}</td>
                                            <td>{money(paid)}</td>
                                            <td>{money(Math.max(0, record.amount_due - paid))}</td>
                                            <td>
                                                {payments.length === 0 ? '-' : (
                                                    <div className="billing-historical-payments">
                                                        {payments.map((payment, index) => (
                                                            <div key={`${record.id}-${index}`}>
                                                                <b>{money(Number(payment.amount))}</b>
                                                                <small>
                                                                    {formatDate(payment.paid_at, language)}
                                                                    {' · '}
                                                                    {payment.method || 'ไม่ระบุวิธี'}
                                                                </small>
                                                                {payment.note && (
                                                                    <small data-no-translate="true">{payment.note}</small>
                                                                )}
                                                            </div>
                                                        ))}
                                                    </div>
                                                )}
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                )}
            </section>

            {quickPayOpen && (
                <div className="modal-backdrop">
                    <div className="modal billing-modal quick-pay-modal">
                        <div className="billing-modal-head">
                            <div>
                                <h3>เลือกสมาชิกเพื่อรับชำระ</h3>
                                <p>{language === 'th' ? `บิลประจำเดือน ${monthTitle}` : `Monthly bill for ${monthTitle}`}</p>
                            </div>

                            <button
                                type="button"
                                className="close"
                                onClick={() => setQuickPayOpen(false)}
                                aria-label="ปิด"
                            >
                                <X />
                            </button>
                        </div>

                        <label className="quick-pay-search">
                            <Search size={18} />
                            <input
                                type="search"
                                value={quickPayQuery}
                                onChange={(e) => setQuickPayQuery(e.target.value)}
                                placeholder="พิมพ์ชื่อสมาชิกเพื่อค้นหา"
                                autoFocus
                            />
                        </label>

                        {loading ? (
                            <p className="muted billing-loading">กำลังโหลดบิล...</p>
                        ) : bills.length === 0 ? (
                            <div className="billing-empty quick-pay-empty">
                                <ReceiptText size={30} />
                                <h3>ยังไม่มีบิลของเดือนนี้</h3>
                                <p>ระบบจะสร้างบิลให้อัตโนมัติเมื่อถึงรอบเดือน</p>
                            </div>
                        ) : quickPayBills.length === 0 ? (
                            <div className="billing-empty quick-pay-empty">
                                <Search size={28} />
                                <h3>
                                    {quickPayQuery.trim()
                                        ? 'ไม่พบสมาชิกที่มียอดค้างตามคำค้นหา'
                                        : 'ไม่มีสมาชิกที่มียอดค้าง'}
                                </h3>
                                <p>
                                    {quickPayQuery.trim()
                                        ? 'ลองตรวจสอบชื่อหรือนามสกุลอีกครั้ง'
                                        : 'บิลของเดือนนี้ชำระครบแล้ว'}
                                </p>
                            </div>
                        ) : (
                            <div className="quick-pay-list">
                                {quickPayBills.map((bill) => (
                                    <button
                                        type="button"
                                        className="quick-pay-member"
                                        key={bill.id}
                                        onClick={() => {
                                            setQuickPayOpen(false);
                                            openPayment(bill);
                                        }}
                                    >
                                        <span className="quick-pay-member-info">
                                            <b data-no-translate="true">{bill.nickname} {bill.surname}</b>
                                            <small>
                                                {language === 'th' ? `ชำระแล้ว ${money(bill.paid)} จาก ${money(bill.amount_due)}` : `Paid ${money(bill.paid)} of ${money(bill.amount_due)}`}
                                            </small>
                                        </span>
                                        <span className="quick-pay-balance">
                                            <small>ยอดคงเหลือ</small>
                                            <b>{money(bill.remaining)}</b>
                                        </span>
                                    </button>
                                ))}
                            </div>
                        )}

                        <div className="quick-pay-footer">
                            <span>{quickPayBills.length} รายการที่มียอดค้าง</span>
                            <button
                                type="button"
                                className="billing-detail-button"
                                onClick={() => setQuickPayOpen(false)}
                            >
                                ปิด
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {selectedBill && (
                <div className="modal-backdrop">
                    <div className="modal billing-modal">
                        <div className="billing-modal-head">
                            <div>
                                <h3 data-no-translate="true">{selectedBill.nickname} {selectedBill.surname}</h3>
                                <p>{language === 'th' ? `บิลประจำเดือน ${monthTitle}` : `Monthly bill for ${monthTitle}`}</p>
                            </div>
                            <button
                                type="button"
                                className="close"
                                onClick={() => setSelectedBill(null)}
                            >
                                <X />
                            </button>
                        </div>

                        <div className="billing-detail-summary">
                            <div>
                                <span>ยอดเรียกเก็บ</span>
                                <b>{money(selectedBill.amount_due)}</b>
                            </div>
                            <div>
                                <span>ชำระแล้ว</span>
                                <b>{money(selectedBill.paid)}</b>
                            </div>
                            <div>
                                <span>คงเหลือ</span>
                                <b>{money(selectedBill.remaining)}</b>
                            </div>
                        </div>

                        <h4 className="billing-section-title">ประวัติการชำระ</h4>

                        {selectedBill.payments.length === 0 ? (
                            <p className="muted">ยังไม่มีรายการรับชำระ</p>
                        ) : (
                            <div className="billing-payment-list">
                                {selectedBill.payments.map((payment) => (
                                    <div className="billing-payment-row" key={payment.id}>

                        <div>
                            <b>{money(Number(payment.amount))}</b>
                            <small>
                                {new Date(payment.paid_at).toLocaleDateString(language === 'th' ? 'th-TH' : 'en-US')}
                                {' · '}
                                {payment.method || 'ไม่ระบุวิธี'}
                            </small>

                            {payment.note && (
                                <small className="billing-payment-note">
                                    หมายเหตุ: <span data-no-translate="true">{payment.note}</span>
                                </small>
                            )}

                            {payment.voided_at && (
                                <small className="billing-voided">
                                    ยกเลิกแล้ว: {payment.void_reason}
                                </small>
                            )}
                        </div>

                                        <span className={payment.voided_at ? 'billing-voided' : 'billing-payment-ok'}>
                                            {payment.voided_at ? 'ยกเลิก' : 'รับแล้ว'}
                                        </span>
                                    </div>
                                ))}
                            </div>
                        )}

                        {selectedBill.remaining > 0 && (
                            <>
                                <h4 className="billing-section-title">บันทึกรับชำระ</h4>

                                <label className="billing-field">
                                    จำนวนเงิน
                                    <input
                                        type="number"
                                        min="0.01"
                                        max={selectedBill.remaining}
                                        step="0.01"
                                        value={paymentAmount}
                                        onChange={(e) => setPaymentAmount(e.target.value)}
                                        placeholder="ระบุจำนวนเงิน"
                                    />
                                </label>

                                <label className="billing-field">
                                    วันที่รับชำระ
                                    <input
                                        type="date"
                                        value={paymentDate}
                                        onChange={(e) => setPaymentDate(e.target.value)}
                                    />
                                </label>

                                <label className="billing-field">
                                    วิธีชำระ
                                    <select
                                        value={paymentMethod}
                                        onChange={(e) => setPaymentMethod(e.target.value)}
                                    >
                                        <option value="เงินสด">เงินสด</option>
                                        <option value="โอนเงิน">โอนเงิน</option>
                                        <option value="อื่น ๆ">อื่น ๆ</option>
                                    </select>
                                </label>

                                <label className="billing-field">
                                    หมายเหตุ (ไม่บังคับ)
                                    <input
                                        value={paymentNote}
                                        onChange={(e) => setPaymentNote(e.target.value)}
                                        placeholder="รายละเอียดเพิ่มเติม"
                                    />
                                </label>

                                <button
                                    type="button"
                                    className="primary full"
                                    onClick={savePayment}
                                    disabled={savingPayment}
                                >
                                    {savingPayment ? 'กำลังบันทึก...' : 'บันทึกการชำระ'}
                                </button>
                            </>
                        )}

                        {selectedBill.remaining <= 0 && (
                            <p className="billing-paid-message">
                                <CircleCheck size={17} /> บิลนี้ชำระครบแล้ว
                            </p>
                        )}
                    </div>
                </div>
            )}
        </div></LocalizedContent>
    );
}
