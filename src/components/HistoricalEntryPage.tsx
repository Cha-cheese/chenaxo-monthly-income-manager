
import { useEffect, useState } from 'react';
import {
    History,
    Plus,
    Trash2,
    Save,
    RefreshCw,
    UserRound,
    CalendarDays,
    Wallet,
} from 'lucide-react';
import { supabase, money, dueDateForMonth } from '../lib';
import { useLanguage, LocalizedContent } from '../i18n';
import '../styles/history.css';

type Member = {
    id: string;
    nickname: string;
    surname: string;
};

type PaymentDraft = {
    id: string;
    amount: string;
    paidAt: string;
    method: string;
    note: string;
};

type MonthDraft = {
    id: string;
    billingMonth: string;
    amountDue: string;
    dueDate: string;
    payments: PaymentDraft[];
};

function localDateString() {
    const date = new Date();
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

function monthString(date: Date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    return `${year}-${month}`;
}

function isValidDate(value: string): boolean {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;

    const [year, month, day] = value.split('-').map(Number);
    const date = new Date(year, month - 1, day);

    return (
        date.getFullYear() === year &&
        date.getMonth() === month - 1 &&
        date.getDate() === day
    );
}

function createId() {
    return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function createMonthDraft(month: string): MonthDraft {
    const date = new Date(`${month}T12:00:00`);
    const dueDate = dueDateForMonth(
    date.getFullYear(),
    date.getMonth(),
    31
);

    return {
        id: createId(),
        billingMonth: month,
        amountDue: '',
        dueDate,
        payments: [],
    };
}

function createPaymentDraft(): PaymentDraft {
    return {
        id: createId(),
        amount: '',
        paidAt: localDateString(),
        method: 'เงินสด',
        note: '',
    };
}

function shiftMonth(month: string, offset: number): string {
    const [year, monthNumber] = month.split('-').map(Number);
    const date = new Date(year, monthNumber - 1 + offset, 1);

    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

function shiftDate(dateString: string, offset: number): string {
    if (!dateString) return '';

    const [year, month, day] = dateString.split('-').map(Number);
    const target = new Date(year, month - 1 + offset, 1);
    const lastDay = new Date(
        target.getFullYear(),
        target.getMonth() + 1,
        0
    ).getDate();

    target.setDate(Math.min(day, lastDay));

    return [
        target.getFullYear(),
        String(target.getMonth() + 1).padStart(2, '0'),
        String(target.getDate()).padStart(2, '0'),
    ].join('-');
}

export default function HistoryPage() {
    const { language } = useLanguage();
    const [members, setMembers] = useState<Member[]>([]);
    const [memberId, setMemberId] = useState('');
    const [records, setRecords] = useState<MonthDraft[]>([]);
    const [startMonth, setStartMonth] = useState(monthString(new Date()));
    const [loadingMembers, setLoadingMembers] = useState(true);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const [message, setMessage] = useState('');

    useEffect(() => {
        async function loadMembers() {
            setLoadingMembers(true);

            if (!supabase) {
                setError('ยังไม่ได้เชื่อมต่อฐานข้อมูล กรุณาตรวจสอบการตั้งค่า Supabase');
                setLoadingMembers(false);
                return;
            }

            const { data, error } = await supabase
                .from('members')
                .select('id, nickname, surname')
                .order('nickname');

            if (error) {
                setError(error.message);
            } else {
                setMembers(data ?? []);
            }

            setLoadingMembers(false);
        }

        void loadMembers();
    }, []);

    function addMonth() {
    let nextMonth: string;

    if (records.length === 0) {
        nextMonth = startMonth;
    } else {
        const latestMonth = records.reduce(
            (latest, record) =>
                record.billingMonth > latest
                    ? record.billingMonth
                    : latest,
            records[0].billingMonth
        );

        const date = new Date(`${latestMonth}T12:00:00`);
        date.setMonth(date.getMonth() + 1);
        nextMonth = monthString(date);
    }

    if (records.some(record => record.billingMonth === nextMonth)) {
        setError('เดือนนี้ถูกเพิ่มแล้ว');
        return;
    }

    setRecords(current => [
        ...current,
        createMonthDraft(nextMonth),
    ].sort((a, b) => a.billingMonth.localeCompare(b.billingMonth)));

    setError('');
    setMessage('');
}

    function updateMonth(
        id: string,
        field: 'amountDue' | 'dueDate',
        value: string
    ) {
        setRecords(current =>
            current.map(record =>
                record.id === id
                    ? { ...record, [field]: value }
                    : record
            )
        );
    }

    function removeMonth(id: string) {
        setRecords(current => current.filter(record => record.id !== id));
    }

    function addPayment(monthId: string) {
        setRecords(current =>
            current.map(record =>
                record.id === monthId
                    ? {
                        ...record,
                        payments: [...record.payments, createPaymentDraft()],
                    }
                    : record
            )
        );
    }

    function updatePayment(
        monthId: string,
        paymentId: string,
        field: keyof Omit<PaymentDraft, 'id'>,
        value: string
    ) {
        setRecords(current =>
            current.map(record =>
                record.id === monthId
                    ? {
                        ...record,
                        payments: record.payments.map(payment =>
                            payment.id === paymentId
                                ? { ...payment, [field]: value }
                                : payment
                        ),
                    }
                    : record
            )
        );
    }

    function removePayment(monthId: string, paymentId: string) {
        setRecords(current =>
            current.map(record =>
                record.id === monthId
                    ? {
                        ...record,
                        payments: record.payments.filter(
                            payment => payment.id !== paymentId
                        ),
                    }
                    : record
            )
        );
    }


async function saveRecords() {
    setError('');
    setMessage('');

    if (!memberId) {
        setError('กรุณาเลือกสมาชิก');
        return;
    }

    if (records.length === 0) {
        setError('กรุณาเพิ่มข้อมูลอย่างน้อยหนึ่งเดือน');
        return;
    }

    // ตรวจสอบเดือนซ้ำในรายการที่กำลังกรอก
    const months = records.map(record => record.billingMonth);
    const uniqueMonths = new Set(months);

    if (uniqueMonths.size !== months.length) {
        setError('พบเดือนซ้ำในรายการ กรุณาตรวจสอบอีกครั้ง');
        return;
    }

    // ตรวจสอบข้อมูลแต่ละเดือน
    for (const record of records) {
        const amountDue = Number(record.amountDue);

        const totalPaid = Math.round(
            record.payments.reduce(
                (sum, payment) => sum + Number(payment.amount),
                0
            ) * 100
        ) / 100;

        if (
            record.amountDue.trim() === '' ||
            !Number.isFinite(amountDue) ||
            amountDue < 0
        ) {
            setError('กรุณาระบุยอดเรียกเก็บให้ถูกต้องทุกเดือน');
            return;
        }

        if (
            !isValidDate(record.dueDate) ||
            record.dueDate.slice(0, 7) !== record.billingMonth.slice(0, 7)
        ) {
            setError('วันครบกำหนดต้องเป็นวันที่ถูกต้องและอยู่ภายในเดือนที่เลือก');
            return;
        }

        for (const payment of record.payments) {
            const amount = Number(payment.amount);

            if (
                payment.amount.trim() === '' ||
                !Number.isFinite(amount) ||
                amount <= 0
            ) {
                setError('จำนวนเงินที่รับชำระต้องมากกว่า 0 บาท');
                return;
            }

            if (!isValidDate(payment.paidAt)) {
                setError('กรุณาตรวจสอบวันที่รับชำระ');
                return;
            }

            if (!payment.method.trim()) {
                setError('กรุณาเลือกวิธีชำระเงิน');
                return;
            }
        }

        if (totalPaid > Math.round(amountDue * 100) / 100) {
            setError(`ยอดชำระรวมเกินยอดเรียกเก็บ เดือน ${record.billingMonth}`);
            return;
        }
    }

    if (!supabase) {
        setError('ยังไม่ได้เชื่อมต่อฐานข้อมูล กรุณาตรวจสอบการตั้งค่า Supabase');
        return;
    }

    setSaving(true);

    try {
        // ตรวจสอบว่ามีบิลของสมาชิกคนนี้ในเดือนที่เลือกอยู่แล้วหรือไม่
        const { data: existingBills, error: checkError } = await supabase
            .from('historical_records')
            .select('billing_month')
            .eq('member_id', memberId)
            .in(
                'billing_month',
                months.map(month => `${month.slice(0, 7)}-01`)
            );

        if (checkError) {
            setError(`ตรวจสอบบิลเดิมไม่สำเร็จ: ${checkError.message}`);
            return;
        }

        if (existingBills && existingBills.length > 0) {
            const duplicateMonths = existingBills
                .map(bill =>
                    new Date(`${bill.billing_month}T12:00:00`)
                        .toLocaleDateString(language === 'th' ? 'th-TH' : 'en-US', {
                            month: 'long',
                            year: 'numeric',
                        })
                );

            setError(
                `มีบิลของสมาชิกคนนี้อยู่แล้วในเดือน: ${duplicateMonths.join(', ')}`
            );
            return;
        }

        const payload = records.map(record => ({
            billing_month: `${record.billingMonth.slice(0, 7)}-01`,
            amount_due: Number(record.amountDue),
            due_date: record.dueDate,
            payments: record.payments.map(payment => ({
                amount: Number(payment.amount),
                paid_at: `${payment.paidAt}T12:00:00+07:00`,
                method: payment.method,
                note: payment.note.trim() || null,
            })),
        }));

        const { data, error: saveError } = await supabase.rpc(
            'save_historical_records',
            {
                p_member_id: memberId,
                p_records: payload,
            }
        );

        if (saveError) {
            setError(saveError.message);
            return;
        }

        setMessage(`บันทึกข้อมูลอ้างอิงย้อนหลังสำเร็จ ${data} เดือน (ยอดชำระย้อนหลังจะถูกรวมในรายได้จริง)`);
        setRecords([]);
        setMemberId('');
        window.dispatchEvent(new Event('chenaxo:data-changed'));

        } catch {
            setError('เกิดข้อผิดพลาดระหว่างบันทึกข้อมูล กรุณาลองอีกครั้ง');
        } finally {
            setSaving(false);
        }
    }


    const totalBills = records.reduce(
        (sum, record) => sum + Number(record.amountDue || 0),
        0
    );

    const totalPayments = records.reduce(
        (sum, record) => sum + record.payments.reduce(
            (paymentSum, payment) => paymentSum + Number(payment.amount || 0),
            0
        ),
        0
    );

    return (
        <LocalizedContent><section className="history-page">
            <div className="history-heading">
                <div>
                    <h2><History size={23} /> ข้อมูลย้อนหลัง</h2>
                </div>
            </div>

            {error && <div className="history-alert error">{error}</div>}
            {message && <div className="history-alert success">{message}</div>}

            <section className="history-panel">
                <div className="history-panel-title">
                    <UserRound size={19} />
                    <h3>เลือกสมาชิก</h3>
                </div>

                <select
                    className="history-select"
                    value={memberId}
                    onChange={event => {
                        setMemberId(event.target.value);
                        setError('');
                        setMessage('');
                    }}
                    disabled={loadingMembers}
                >
                    <option value="">
                        {loadingMembers ? 'กำลังโหลดสมาชิก...' : 'เลือกสมาชิกที่ต้องการบันทึก'}
                    </option>
                    {members.map(member => (
                        <option key={member.id} value={member.id}>
                            {member.nickname} {member.surname}
                        </option>
                    ))}
                </select>
            </section>

            <section className="history-panel">
                                <div className="history-start-month">
                    <label htmlFor="history-start-month">
                        เดือนเริ่มต้นที่ต้องการบันทึก
                    </label>
                    <input
                        id="history-start-month"
                        type="month"
                        className="history-select"
                        value={startMonth}
                        onChange={event => {
                            const newMonth = event.target.value;
                            if (!newMonth) return;

                            const [oldYear, oldMonth] = startMonth.split('-').map(Number);
                            const [newYear, newMonthNumber] = newMonth.split('-').map(Number);

                            const offset =
                                (newYear - oldYear) * 12 + (newMonthNumber - oldMonth);

                            setStartMonth(newMonth);

                            setRecords(current =>
                                current.map(record => ({
                                    ...record,
                                    billingMonth: shiftMonth(record.billingMonth, offset),
                                    dueDate: shiftDate(record.dueDate, offset),
                                })).sort((a, b) =>
                                    a.billingMonth.localeCompare(b.billingMonth)
                                )
                            );

                            setError('');
                            setMessage('');
                        }}
                    />
                </div>
                <div className="history-panel-heading">
                    <div className="history-panel-title">
                        <CalendarDays size={19} />
                        <h3>รายการย้อนหลังรายเดือน</h3>
                    </div>

                    <button
                        type="button"
                        className="history-add-button"
                        onClick={addMonth}
                    >
                        <Plus size={16} /> เพิ่มเดือน
                    </button>
                </div>

                {records.length === 0 ? (
                    <div className="history-empty">
                        <CalendarDays size={30} />
                        <p>ยังไม่มีรายการย้อนหลัง</p>
                        <span>กด “เพิ่มเดือน” เพื่อเริ่มบันทึกข้อมูล</span>
                    </div>
                ) : (
                    <div className="history-records">
                        {records.map(record => (
                            <article className="history-month-card" key={record.id}>
                                <div className="history-month-heading">
                                    <div>
                                        <h4>
                                            {new Date(`${record.billingMonth}T12:00:00`)
                                                .toLocaleDateString(language === 'th' ? 'th-TH' : 'en-US', {
                                                    month: 'long',
                                                    year: 'numeric',
                                                })}
                                        </h4>
                                        <span>เดือนที่เลือกสำหรับบันทึกย้อนหลัง</span>
                                    </div>

                                    <button
                                        type="button"
                                        className="history-remove-button"
                                        onClick={() => removeMonth(record.id)}
                                        aria-label="ลบเดือนนี้"
                                    >
                                        <Trash2 size={17} />
                                    </button>
                                </div>

                                <div className="history-fields">
                                    <label>
                                        ยอดเรียกเก็บ (บาท)
                                        <input
                                            type="number"
                                            min="0"
                                            step="0.01"
                                            value={record.amountDue}
                                            onChange={event =>
                                                updateMonth(record.id, 'amountDue', event.target.value)
                                            }
                                            placeholder="เช่น 800"
                                        />
                                    </label>

                                    <label>
                                        วันครบกำหนด
                                        <input
                                            type="date"
                                            value={record.dueDate}
                                            onChange={event =>
                                                updateMonth(record.id, 'dueDate', event.target.value)
                                            }
                                        />
                                    </label>
                                </div>

                                <div className="history-payments-heading">
                                    <h5>รายการรับชำระ</h5>
                                    <button
                                        type="button"
                                        onClick={() => addPayment(record.id)}
                                    >
                                        <Plus size={15} /> เพิ่มรายการชำระ
                                    </button>
                                </div>

                                {record.payments.length === 0 ? (
                                    <p className="history-no-payment">
                                        ยังไม่มีรายการชำระในเดือนนี้
                                    </p>
                                ) : (
                                    record.payments.map(payment => (
                                        <div className="history-payment-card" key={payment.id}>
                                            <div className="history-fields">
                                                <label>
                                                    จำนวนเงิน (บาท)
                                                    <input
                                                        type="number"
                                                        min="0.01"
                                                        step="0.01"
                                                        value={payment.amount}
                                                        onChange={event =>
                                                            updatePayment(record.id, payment.id, 'amount', event.target.value)
                                                        }
                                                        placeholder="จำนวนเงิน"
                                                    />
                                                </label>

                                                <label>
                                                    วันที่รับชำระ
                                                    <input
                                                        type="date"
                                                        value={payment.paidAt}
                                                        onChange={event =>
                                                            updatePayment(record.id, payment.id, 'paidAt', event.target.value)
                                                        }
                                                    />
                                                </label>

                                                <label>
                                                    วิธีชำระ
                                                    <select
                                                        value={payment.method}
                                                        onChange={event =>
                                                            updatePayment(record.id, payment.id, 'method', event.target.value)
                                                        }
                                                    >
                                                        <option value="เงินสด">เงินสด</option>
                                                        <option value="โอนเงิน">โอนเงิน</option>
                                                        <option value="อื่น ๆ">อื่น ๆ</option>
                                                    </select>
                                                </label>

                                                <label>
                                                    หมายเหตุ (ไม่บังคับ)
                                                    <input
                                                        value={payment.note}
                                                        onChange={event =>
                                                            updatePayment(record.id, payment.id, 'note', event.target.value)
                                                        }
                                                        placeholder="รายละเอียดเพิ่มเติม"
                                                    />
                                                </label>
                                            </div>

                                            <button
                                                type="button"
                                                className="history-remove-payment"
                                                onClick={() => removePayment(record.id, payment.id)}
                                            >
                                                <Trash2 size={15} /> ลบรายการชำระ
                                            </button>
                                        </div>
                                    ))
                                )}

                                <div className="history-month-total">
                                    <span>ยอดชำระรวม</span>
                                    <b>{money(record.payments.reduce(
                                        (sum, payment) => sum + Number(payment.amount || 0),
                                        0
                                    ))}</b>
                                </div>
                            </article>
                        ))}
                    </div>
                )}
            </section>

            <section className="history-summary">
                <div>
                    <Wallet size={19} />
                    <span>ยอดเรียกเก็บรวม</span>
                    <b>{money(totalBills)}</b>
                </div>
                <div>
                    <Wallet size={19} />
                    <span>ยอดรับชำระรวม</span>
                    <b>{money(totalPayments)}</b>
                </div>
                <div>
                    <Wallet size={19} />
                    <span>ยอดคงเหลือรวม</span>
                    <b>{money(totalBills - totalPayments)}</b>
                </div>
            </section>

            <div className="history-actions">
                <button
                    type="button"
                    className="history-save-button"
                    onClick={saveRecords}
                    disabled={saving || records.length === 0 || !memberId}
                >
                    {saving
                        ? <RefreshCw size={17} className="history-spin" />
                        : <Save size={17} />
                    }
                    {saving ? 'กำลังบันทึก...' : 'ตรวจสอบและบันทึกข้อมูล'}
                </button>
            </div>
        </section></LocalizedContent>
    );
}
