import { useEffect, useState } from 'react';
import { supabase, money } from '../lib';
import { useLanguage, LocalizedContent } from '../i18n';
import {
    ArrowLeft,
    CalendarDays,
    Wallet,
    ReceiptText,
    Pencil,
    Power,
    Trash2
} from 'lucide-react';
import '../styles/member-detail.css';

type Member = {
    id: string;
    nickname: string;
    surname: string;
    notes: string | null;
    amount: number;
    dueDay: number;
    active: boolean;
    createdAt: string;
};

type Bill = {
    id: string;
    billing_month: string;
    amount_due: number;
    due_date: string;
    note: string | null;
};

type Payment = {
    id: string;
    bill_id: string;
    amount: number;
    paid_at: string;
    method: string | null;
    note: string | null;
    voided_at: string | null;
    void_reason: string | null;
};

type BillWithPayments = Bill & {
    paid: number;
    remaining: number;
    payments: Payment[];
};

type HistoricalPayment = {
    amount: number;
    paid_at: string;
    method: string | null;
    note: string | null;
};

type HistoricalRecord = {
    id: string;
    billing_month: string;
    amount_due: number;
    due_date: string;
    payments: HistoricalPayment[];
};

type Props = {
    member: Member;
    onBack: () => void;
    onEdit: (member: Member) => void;
    onToggleActive: (member: Member) => void;
    onDelete: (member: Member) => void;
};

function formatDate(value: string, language: 'th' | 'en') {
    if (!value) return '-';

    return new Date(`${value.slice(0, 10)}T00:00:00`)
        .toLocaleDateString(language === 'th' ? 'th-TH' : 'en-US', {
            day: 'numeric',
            month: 'short',
            year: 'numeric'
        });
}

function formatMonth(value: string, language: 'th' | 'en') {
    return new Date(`${value.slice(0, 10)}T00:00:00`)
        .toLocaleDateString(language === 'th' ? 'th-TH' : 'en-US', {
            month: 'long',
            year: 'numeric'
        });
}

export default function MemberDetailPage({
    member,
    onBack,
    onEdit,
    onToggleActive,
    onDelete
}: Props) {
    const { language } = useLanguage();
    const [bills, setBills] = useState<BillWithPayments[]>([]);
    const [historicalRecords, setHistoricalRecords] = useState<HistoricalRecord[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');

    useEffect(() => {
        let cancelled = false;

        async function loadHistory() {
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
                    .select('id,billing_month,amount_due,due_date,note')
                    .eq('member_id', member.id)
                    .order('billing_month', { ascending: false });

                if (billError) throw billError;

                const rows = billRows ?? [];
                const billIds = rows.map(bill => bill.id);

                let paymentRows: Payment[] = [];

                if (billIds.length > 0) {
                    const { data, error: paymentError } = await supabase
                        .from('payments')
                        .select('id,bill_id,amount,paid_at,method,note,voided_at,void_reason')
                        .in('bill_id', billIds)
                        .order('paid_at', { ascending: false });

                    if (paymentError) throw paymentError;

                    paymentRows = (data ?? []) as Payment[];
                }

                const result: BillWithPayments[] = rows.map(bill => {
                    const payments = paymentRows.filter(
                        payment => payment.bill_id === bill.id
                    );

                    const paid = payments
                        .filter(payment => !payment.voided_at)
                        .reduce(
                            (sum, payment) => sum + Number(payment.amount),
                            0
                        );

                    const amountDue = Number(bill.amount_due);

                    return {
                        ...bill,
                        amount_due: amountDue,
                        paid,
                        remaining: Math.max(0, amountDue - paid),
                        payments
                    };
                });

                const { data: historicalRows, error: historicalError } = await supabase
                    .from('historical_records')
                    .select('id,billing_month,amount_due,due_date,payments')
                    .eq('member_id', member.id)
                    .order('billing_month', { ascending: false });

                if (historicalError) throw historicalError;

                const historicalResult: HistoricalRecord[] = (historicalRows ?? []).map(row => ({
                    ...row,
                    amount_due: Number(row.amount_due),
                    payments: Array.isArray(row.payments) ? row.payments : []
                }));

                if (!cancelled) {
                    setBills(result);
                    setHistoricalRecords(historicalResult);
                }
            } catch (err) {
                if (!cancelled) {
                    setError(
                        err instanceof Error
                            ? err.message
                            : 'ไม่สามารถโหลดประวัติสมาชิกได้'
                    );
                }
            } finally {
                if (!cancelled) setLoading(false);
            }
        }

        void loadHistory();

        return () => {
            cancelled = true;
        };
    }, [member.id]);

    const totalDue = bills.reduce((sum, bill) => sum + bill.amount_due, 0);
    const totalPaid = bills.reduce((sum, bill) => sum + bill.paid, 0);
    const totalRemaining = bills.reduce(
        (sum, bill) => sum + bill.remaining,
        0
    );

    function getStatus(bill: BillWithPayments) {
        if (bill.remaining <= 0) {
            return { label: 'ชำระครบแล้ว', className: 'paid' };
        }

        const today = new Date().toLocaleDateString('en-CA');

        if (bill.due_date > today) {
            return { label: 'ยังไม่ถึงกำหนด', className: 'not-due' };
        }

        if (bill.paid > 0) {
            return { label: 'ชำระบางส่วน', className: 'partial' };
        }

        if (bill.due_date < today) {
            return { label: 'เกินกำหนด', className: 'overdue' };
        }

        return { label: 'ยังไม่ชำระ', className: 'unpaid' };
    }

    return (
        <LocalizedContent><div className="member-detail">
            <button
                type="button"
                className="member-detail-back"
                onClick={onBack}
            >
                <ArrowLeft size={17} />
                กลับไปหน้ารายชื่อสมาชิก
            </button>

            <section className="member-detail-profile">
                <div className="member-detail-avatar">
                    {member.nickname?.[0] ?? '?'}
                </div>

                <div className="member-detail-identity">
                    <div className="member-detail-name-row">
                        <h2><span data-no-translate="true">{member.nickname} {member.surname}</span></h2>

                        <span className={`member-detail-active ${member.active ? 'is-active' : 'is-inactive'}`}>
                            {member.active ? 'ใช้งาน' : 'ปิดใช้งาน'}
                        </span>
                    </div>

                    <p>ข้อมูลรายละเอียดสมาชิก</p>
                </div>

                <div className="member-detail-actions">
<button
                        type="button"
                        className="member-detail-action edit"
                        onClick={() => onEdit(member)}
                    >
                        <Pencil size={16} />
                        แก้ไขข้อมูล
                    </button>

                    <button
                        type="button"
                        className="member-detail-action toggle"
                        onClick={() => onToggleActive(member)}
                    >
                        <Power size={16} />
                        {member.active ? 'ปิดใช้งาน' : 'เปิดใช้งาน'}
                    </button>

                    <button
                        type="button"
                        className="member-detail-action delete"
                        onClick={() => onDelete(member)}
                    >
                        <Trash2 size={16} />
                        ลบสมาชิก
                    </button>
                </div>
            </section>

            <section className="member-detail-info-grid">
                <div className="member-detail-info">
                    <span><Wallet size={16} /> ค่าบริการปัจจุบัน</span>
                    <strong>{money(member.amount)}</strong>
                    <small>ต่อเดือน</small>
                </div>

                <div className="member-detail-info">
                    <span><CalendarDays size={16} /> วันครบกำหนด</span>
                    <strong>{language === 'th' ? `วันที่ ${member.dueDay}` : `Day ${member.dueDay}`}</strong>
                    <small>ของทุกเดือน</small>
                </div>

                <div className="member-detail-info">
                    <span><ReceiptText size={16} /> จำนวนบิลทั้งหมด</span>
                    <strong>{bills.length}</strong>
                    <small>เดือน</small>
                </div>
            </section>

            {member.notes && (
                <section className="member-detail-notes">
                    <h3>หมายเหตุสมาชิก</h3>
                    <p data-no-translate="true">{member.notes}</p>
                </section>
            )}

            <section className="member-detail-history">
                <div className="member-detail-section-head">
                    <div>
                        <h3>ประวัติบิลและการชำระเงิน</h3>
                        <p>ข้อมูลย้อนหลังจากฐานข้อมูลทั้งหมด</p>
                    </div>
                </div>

                {loading ? (
                    <p className="member-detail-message">กำลังโหลดประวัติ...</p>
                ) : error ? (
                    <p className="member-detail-error">{error}</p>
                ) : bills.length === 0 && historicalRecords.length === 0 ? (
                    <p className="member-detail-message">
                        ยังไม่มีประวัติบิลของสมาชิกคนนี้
                    </p>
                ) : (
                    <>
                        <div className="member-detail-summary">
                            <div>
                                <span>ยอดเรียกเก็บรวม</span>
                                <strong>{money(totalDue)}</strong>
                            </div>
                            <div>
                                <span>รับชำระแล้ว</span>
                                <strong className="summary-paid">{money(totalPaid)}</strong>
                            </div>
                            <div>
                                <span>ยอดคงเหลือ</span>
                                <strong className="summary-remaining">{money(totalRemaining)}</strong>
                            </div>
                        </div>

                        <div className="member-detail-bills">
                            {bills.map(bill => {
                                const status = getStatus(bill);

                                return (
                                    <article className={`member-detail-bill status-${status.className}`} key={bill.id}>
                                        <div className="member-detail-bill-head">
                                            <div>
                                                <h4>{formatMonth(bill.billing_month, language)}</h4>
                                                <span>ครบกำหนด {formatDate(bill.due_date, language)}</span>
                                            </div>

                                            <span className={`member-detail-status ${status.className}`}>
                                                {status.label}
                                            </span>
                                        </div>

                                        <div className="member-detail-amounts">
                                            <div>
                                                <span>ยอดบิล</span>
                                                <strong>{money(bill.amount_due)}</strong>
                                            </div>
                                            <div>
                                                <span>ชำระแล้ว</span>
                                                <strong>{money(bill.paid)}</strong>
                                            </div>
                                            <div>
                                                <span>คงเหลือ</span>
                                                <strong>{money(bill.remaining)}</strong>
                                            </div>
                                        </div>

                                        {bill.note && (
                                            <p className="member-detail-bill-note">
                                                หมายเหตุบิล: <span data-no-translate="true">{bill.note}</span>
                                            </p>
                                        )}

                                        {bill.payments.length > 0 && (
                                            <div className="member-detail-payments">
                                                <h5>รายการชำระเงิน</h5>

                                                {bill.payments.map(payment => (
                                                    <div className={`member-detail-payment ${payment.voided_at ? 'is-voided' : ''}`} key={payment.id}>
                                                        <div>
                                                            <strong>{money(Number(payment.amount))}</strong>
                                                            <span>{formatDate(payment.paid_at, language)}</span>
                                                        </div>

                                                        <div className="member-detail-payment-meta">
                                                            {payment.voided_at ? (
                                                                <span className="voided-label">ยกเลิกแล้ว</span>
                                                            ) : (
                                                                <span>{payment.method || 'ไม่ระบุวิธีชำระ'}</span>
                                                            )}

                                                            {payment.note && (
                                                                <small data-no-translate="true">{payment.note}</small>
                                                            )}

                                                            {payment.void_reason && (
                                                                <small>เหตุผลที่ยกเลิก: <span data-no-translate="true">{payment.void_reason}</span></small>
                                                            )}
                                                        </div>
                                                    </div>
                                                ))}
                                            </div>
                                        )}
                                    </article>
                                );
                            })}
                        </div>
                    </>
                )}

                {historicalRecords.length > 0 && (
                    <div className="member-detail-historical">
                        <div className="member-detail-historical-head">
                            <div>
                                <h3>ข้อมูลอ้างอิงย้อนหลัง</h3>
                                <p>ข้อมูลที่บันทึกไว้เพื่อใช้อ้างอิง ไม่รวมในยอดบิลและรายรับจริง</p>
                            </div>
                            <span>{historicalRecords.length} เดือน</span>
                        </div>

                        {historicalRecords.map(record => {
                            const payments = record.payments ?? [];
                            const paid = payments.reduce(
                                (sum, payment) => sum + Number(payment.amount || 0),
                                0
                            );

                            return (
                                <article className="member-detail-historical-card" key={record.id}>
                                    <div className="member-detail-bill-head">
                                        <div>
                                            <h4>{formatMonth(record.billing_month, language)}</h4>
                                            <span>ครบกำหนด {formatDate(record.due_date, language)}</span>
                                        </div>
                                        <span className="member-detail-historical-label">ข้อมูลย้อนหลัง</span>
                                    </div>

                                    <div className="member-detail-amounts">
                                        <div>
                                            <span>ยอดเรียกเก็บ</span>
                                            <strong>{money(record.amount_due)}</strong>
                                        </div>
                                        <div>
                                            <span>รับชำระตามประวัติ</span>
                                            <strong>{money(paid)}</strong>
                                        </div>
                                        <div>
                                            <span>ยอดคงเหลือตามประวัติ</span>
                                            <strong>{money(Math.max(0, record.amount_due - paid))}</strong>
                                        </div>
                                    </div>

                                    {payments.length > 0 && (
                                        <div className="member-detail-payments">
                                            <h5>รายการรับชำระย้อนหลัง</h5>
                                            {payments.map((payment, index) => (
                                                <div className="member-detail-payment" key={`${record.id}-${index}`}>
                                                    <div>
                                                        <strong>{money(Number(payment.amount))}</strong>
                                                        <span>{formatDate(payment.paid_at, language)}</span>
                                                    </div>
                                                    <div className="member-detail-payment-meta">
                                                        <span>{payment.method || 'ไม่ระบุวิธีชำระ'}</span>
                                                        {payment.note && (
                                                            <small data-no-translate="true">{payment.note}</small>
                                                        )}
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                </article>
                            );
                        })}
                    </div>
                )}
            </section>
        </div></LocalizedContent>
    );
}
