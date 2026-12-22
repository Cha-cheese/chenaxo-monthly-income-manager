import { useCallback, useEffect, useMemo, useState } from 'react';
import {
    Activity,
    Pencil,
    X,
    Save,
    ArrowDownLeft,
    ArrowUpRight,
    Ban,
    ChevronDown,
    ChevronUp,
    Clock3,
    FileText,
    LoaderCircle,
    RefreshCw,
    Search,
    Settings,
    UserRound,
    Users,
    Wallet,
} from 'lucide-react';

import { supabase, money } from '../lib';
import { useLanguage, LocalizedContent } from '../i18n';
import '../styles/activity-history.css';

type AuditLog = {
    id: number;
    actor: string | null;
    action: string;
    entity_table: string;
    entity_id: string | null;
    old_data: Record<string, any> | null;
    new_data: Record<string, any> | null;
    reason: string | null;
    created_at: string;
};

type Member = {
    id: string;
    nickname: string;
    surname: string;
};

type Admin = {
    user_id: string;
    email: string;
};

type Bill = {
    id: string;
    member_id: string;
};

type PaymentRecord = {
    id: string;
    bill_id: string;
    amount: number;
    paid_at: string;
    method: string | null;
    note: string | null;
    voided_at: string | null;
    void_reason: string | null;
};

type BillOption = {
    id: string;
    member_id: string;
    billing_month: string;
    amount_due: number;
    due_date: string;
};

type ActivityItem = AuditLog & {
    memberName: string;
    actorName: string;
    category: string;
    title: string;
    description: string;
    amount: number | null;
    isVoided: boolean;
    voidReason: string | null;
};

const PAGE_SIZE = 100;

function getMemberId(log: AuditLog): string | null {
    const data = log.new_data ?? log.old_data;
    if (!data) return null;

    if (log.entity_table === 'members') {
        return log.entity_id ?? data.id ?? null;
    }

    return data.member_id ?? null;
}

function getBillId(log: AuditLog): string | null {
    const data = log.new_data ?? log.old_data;
    if (log.entity_table === 'payments') {
        return data?.bill_id ?? null;
    }
    return null;
}

function getMemberName(
    log: AuditLog,
    members: Map<string, Member>,
    billMembers: Map<string, string>
): string {
    const directId = getMemberId(log);
    const billId = getBillId(log);
    const memberId = directId ?? (billId ? billMembers.get(billId) : null);

    if (memberId) {
        const member = members.get(memberId);
        if (member) {
            return `${member.nickname} ${member.surname}`.trim();
        }
    }

    // กรณีสมาชิกถูกลบ ให้ใช้ชื่อจาก snapshot ที่บันทึกไว้
    const snapshots = [log.new_data, log.old_data];

    for (const data of snapshots) {
        if (data?.nickname || data?.surname) {
            return `${data.nickname ?? ''} ${data.surname ?? ''}`.trim();
        }
    }

    return 'ไม่พบข้อมูลสมาชิก';
}

function getActivityInfo(log: AuditLog): {
    category: string;
    title: string;
    description: string;
    amount: number | null;
    isVoided: boolean;
    voidReason: string | null;
} {
    const data = log.new_data ?? log.old_data ?? {};
    const isVoided = log.entity_table === 'payments'
        && log.action === 'UPDATE'
        && Boolean(data.voided_at);

    const amount = typeof data.amount === 'number'
        ? data.amount
        : typeof data.amount_due === 'number'
            ? data.amount_due
            : null;

    if (log.entity_table === 'payments') {
        if (isVoided) {
            return {
                category: 'payments',
                title: 'ยกเลิกการชำระเงิน',
                description: `ยกเลิกรายการชำระเงิน ${amount !== null ? money(amount) : ''}`,
                amount,
                isVoided: true,
                voidReason: data.void_reason ?? log.reason,
            };
        }

        if (log.action === 'INSERT') {
            return {
                category: 'payments',
                title: 'รับชำระเงิน',
                description: `บันทึกรับเงิน ${amount !== null ? money(amount) : ''}`,
                amount,
                isVoided: false,
                voidReason: null,
            };
        }

        return {
            category: 'payments',
            title: 'แก้ไขรายการชำระเงิน',
            description: `มีการเปลี่ยนแปลงข้อมูลการชำระเงิน`,
            amount,
            isVoided: false,
            voidReason: null,
        };
    }

    if (log.entity_table === 'members') {
        const title = log.action === 'INSERT'
            ? 'เพิ่มสมาชิก'
            : log.action === 'DELETE'
                ? 'ลบสมาชิก'
                : 'แก้ไขข้อมูลสมาชิก';

        return {
            category: 'members',
            title,
            description: 'มีการเปลี่ยนแปลงข้อมูลสมาชิก',
            amount: null,
            isVoided: false,
            voidReason: null,
        };
    }

    if (log.entity_table === 'monthly_bills') {
        return {
            category: 'bills',
            title: log.action === 'INSERT'
                ? 'สร้างบิลรายเดือน'
                : 'แก้ไขบิลรายเดือน',
            description: `ยอดบิล ${amount !== null ? money(amount) : ''}`,
            amount,
            isVoided: false,
            voidReason: null,
        };
    }

    if (log.entity_table === 'member_billing_settings') {
        return {
            category: 'settings',
            title: log.action === 'INSERT'
                ? 'ตั้งค่ารายเดือน'
                : log.action === 'DELETE'
                    ? 'ลบการตั้งค่ารายเดือน'
                    : 'แก้ไขการตั้งค่ารายเดือน',
            description: 'มีการเปลี่ยนแปลงยอดหรือวันครบกำหนดชำระ',
            amount,
            isVoided: false,
            voidReason: null,
        };
    }

    return {
        category: 'other',
        title: 'กิจกรรมอื่น',
        description: `${log.action} ${log.entity_table}`,
        amount: null,
        isVoided: false,
        voidReason: null,
    };
}

function formatDate(value: string, language: 'th' | 'en'): string {
    return new Date(value).toLocaleString(language === 'th' ? 'th-TH' : 'en-US', {
        dateStyle: 'medium',
        timeStyle: 'short',
    });
}

const fieldLabels: Record<string, string> = {
    nickname: 'ชื่อเล่น',
    surname: 'นามสกุล',
    active: 'สถานะสมาชิก',
    joined_on: 'วันที่เริ่มเป็นสมาชิก',
    notes: 'หมายเหตุ',
    amount: 'ยอดเงิน',
    amount_due: 'ยอดเรียกเก็บ',
    due_date: 'วันครบกำหนด',
    billing_month: 'เดือนที่เรียกเก็บ',
    paid_at: 'วันที่ชำระ',
    method: 'ช่องทางชำระ',
    note: 'หมายเหตุ',
    void_reason: 'เหตุผลที่ยกเลิก',
    due_day: 'วันที่ครบกำหนดประจำเดือน',
    effective_from: 'เริ่มใช้ตั้งแต่',
    effective_to: 'สิ้นสุดวันที่',
};

function formatValue(key: string, value: any): string {
    if (value === null || value === undefined || value === '') {
        return '—';
    }

    if (key === 'active') {
        return value ? 'ใช้งาน' : 'ปิดใช้งาน';
    }

    if (['amount', 'amount_due'].includes(key)) {
        return typeof value === 'number' ? money(value) : String(value);
    }

    if (typeof value === 'boolean') {
        return value ? 'ใช่' : 'ไม่ใช่';
    }

    if (typeof value === 'object') {
        return JSON.stringify(value);
    }

    return String(value);
}

function getChangedFields(log: AuditLog) {
    const oldData = log.old_data ?? {};
    const newData = log.new_data ?? {};

    const ignored = [
        'id',
        'member_id',
        'bill_id',
        'created_by',
        'created_at',
        'updated_at',
        'voided_at',
    ];

    const keys = Array.from(
        new Set([...Object.keys(oldData), ...Object.keys(newData)])
    ).filter(key => !ignored.includes(key));

    return keys
        .filter(key => JSON.stringify(oldData[key]) !== JSON.stringify(newData[key]))
        .map(key => ({
            key,
            label: fieldLabels[key] ?? key,
            oldValue: formatValue(key, oldData[key]),
            newValue: formatValue(key, newData[key]),
        }));
}

function toDateInput(value: string): string {
    const date = new Date(value);
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

function monthLabel(value: string, language: 'th' | 'en'): string {
    return new Date(`${value.slice(0, 10)}T12:00:00`).toLocaleDateString(language === 'th' ? 'th-TH' : 'en-US', {
        month: 'long',
        year: 'numeric',
    });
}

export default function ActivityHistory() {
    const { language } = useLanguage();
    const [logs, setLogs] = useState<ActivityItem[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [search, setSearch] = useState('');
    const [filter, setFilter] = useState('all');
    const [expanded, setExpanded] = useState<number[]>([]);
    const [payments, setPayments] = useState<Map<string, PaymentRecord>>(new Map());
    const [billOptions, setBillOptions] = useState<BillOption[]>([]);
    const [editingPayment, setEditingPayment] = useState<PaymentRecord | null>(null);
    const [editBillId, setEditBillId] = useState('');
    const [editAmount, setEditAmount] = useState('');
    const [editDate, setEditDate] = useState('');
    const [editMethod, setEditMethod] = useState('');
    const [editNote, setEditNote] = useState('');
    const [savingEdit, setSavingEdit] = useState(false);
    const [editError, setEditError] = useState('');


    const loadActivity = useCallback(async () => {
        if (!supabase) {
            setError('ไม่สามารถเชื่อมต่อฐานข้อมูลได้');
            setLoading(false);
            return;
        }

        setLoading(true);
        setError('');

        try {
            const { data: auditData, error: auditError } = await supabase
                .from('audit_logs')
                .select('id, actor, action, entity_table, entity_id, old_data, new_data, reason, created_at')
                .order('created_at', { ascending: false })
                .limit(PAGE_SIZE);

            if (auditError) throw auditError;

            const auditRows = (auditData ?? []) as AuditLog[];

            const paymentIds = Array.from(new Set(
                auditRows
                    .filter(log => log.entity_table === 'payments' && log.entity_id)
                    .map(log => log.entity_id as string)
            ));

            if (paymentIds.length > 0) {
                const { data: paymentData, error: paymentError } = await supabase
                    .from('payments')
                    .select('id, bill_id, amount, paid_at, method, note, voided_at, void_reason')
                    .in('id', paymentIds);

                if (paymentError) throw paymentError;

                setPayments(new Map(
                    ((paymentData ?? []) as PaymentRecord[]).map(payment => [payment.id, payment])
                ));
            } else {
                setPayments(new Map());
            }

            const { data: allBills, error: allBillsError } = await supabase
                .from('monthly_bills')
                .select('id, member_id, billing_month, amount_due, due_date')
                .order('billing_month', { ascending: false })
                .limit(5000);

            if (allBillsError) throw allBillsError;
            setBillOptions((allBills ?? []) as BillOption[]);



            if (auditRows.length === 0) {
                setLogs([]);
                setLoading(false);
                return;
            }

            const memberIds = new Set<string>();
            const billIds = new Set<string>();
            const actorIds = new Set<string>();

            auditRows.forEach(log => {
                const memberId = getMemberId(log);
                const billId = getBillId(log);

                if (memberId) memberIds.add(memberId);
                if (billId) billIds.add(billId);
                if (log.actor) actorIds.add(log.actor);
            });

            let bills: Bill[] = [];
            let members: Member[] = [];
            let admins: Admin[] = [];

            if (billIds.size > 0) {
                const { data, error } = await supabase
                    .from('monthly_bills')
                    .select('id, member_id')
                    .in('id', Array.from(billIds));

                if (error) throw error;
                bills = (data ?? []) as Bill[];
            }

            bills.forEach(bill => memberIds.add(bill.member_id));

            if (memberIds.size > 0) {
                const { data, error } = await supabase
                    .from('members')
                    .select('id, nickname, surname')
                    .in('id', Array.from(memberIds));

                if (error) throw error;
                members = (data ?? []) as Member[];
            }

            if (actorIds.size > 0) {
                const { data, error } = await supabase
                    .from('admin_users')
                    .select('user_id, email')
                    .in('user_id', Array.from(actorIds));

                if (error) throw error;
                admins = (data ?? []) as Admin[];
            }

            const memberMap = new Map(members.map(member => [member.id, member]));
            const billMemberMap = new Map(bills.map(bill => [bill.id, bill.member_id]));
            const adminMap = new Map(admins.map(admin => [admin.user_id, admin.email]));

            const items: ActivityItem[] = auditRows.map(log => {
                const info = getActivityInfo(log);

                return {
                    ...log,
                    memberName: getMemberName(log, memberMap, billMemberMap),
                    actorName: log.actor
                        ? adminMap.get(log.actor) ?? 'ผู้ดูแลระบบ'
                        : 'ระบบ',
                    ...info,
                };
            });

            setLogs(items);
        } catch (err: any) {
            console.error('Load activity error:', err);
            setError(err?.message ?? 'ไม่สามารถโหลดประวัติได้');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        loadActivity();
    }, [loadActivity]);

    function startEditPayment(payment: PaymentRecord) {
        setEditingPayment(payment);
        setEditBillId(payment.bill_id);
        setEditAmount(String(payment.amount));
        setEditDate(toDateInput(payment.paid_at));
        setEditMethod(payment.method ?? '');
        setEditNote(payment.note ?? '');
        setEditError('');
    }

    function closeEditPayment() {
        if (savingEdit) return;
        setEditingPayment(null);
        setEditError('');
    }

    async function saveEditedPayment() {
        if (!supabase || !editingPayment) return;

        const amount = Number(editAmount);
        if (!Number.isFinite(amount) || amount <= 0) {
            setEditError('กรุณาระบุยอดเงินที่มากกว่า 0');
            return;
        }
        if (!editDate || !editBillId) {
            setEditError('กรุณาระบุวันที่ชำระและบิล');
            return;
        }

        setSavingEdit(true);
        setEditError('');

        try {
            const paidAt = new Date(`${editDate}T12:00:00`).toISOString();
            const { error } = await supabase.rpc('update_payment', {
                p_payment_id: editingPayment.id,
                p_bill_id: editBillId,
                p_amount: amount,
                p_paid_at: paidAt,
                p_method: editMethod.trim() || null,
                p_note: editNote.trim() || null,
            });

            if (error) throw error;

            setEditingPayment(null);
            await loadActivity();
        } catch (err: any) {
            console.error('Update payment error:', err);
            setEditError(err?.message ?? 'ไม่สามารถบันทึกการแก้ไขได้');
        } finally {
            setSavingEdit(false);
        }
    }

    const filteredLogs = useMemo(() => {
        const keyword = search.trim().toLowerCase();

        return logs.filter(log => {
            const matchesFilter = filter === 'all' || log.category === filter;

            const matchesSearch = !keyword || [
                log.memberName,
                log.actorName,
                log.title,
                log.description,
                log.voidReason ?? '',
            ].some(value => value.toLowerCase().includes(keyword));

            return matchesFilter && matchesSearch;
        });
    }, [logs, search, filter]);

    function toggleExpanded(id: number) {
        setExpanded(current =>
            current.includes(id)
                ? current.filter(item => item !== id)
                : [...current, id]
        );
    }

    function getIcon(log: ActivityItem) {
        if (log.isVoided) return <Ban size={18} />;

        switch (log.category) {
            case 'payments':
                return <Wallet size={18} />;
            case 'members':
                return <Users size={18} />;
            case 'bills':
                return <FileText size={18} />;
            case 'settings':
                return <Settings size={18} />;
            default:
                return <Activity size={18} />;
        }
    }

    return (
        <LocalizedContent><div className="activity-history">
            <div className="activity-history-heading">
                <div>
                    <h2><Activity size={23} /> ประวัติทั้งหมด</h2>
                    <p>รายการกิจกรรมและการเปลี่ยนแปลงที่ระบบบันทึกไว้</p>
                </div>

                <button
                    type="button"
                    className="activity-refresh-button"
                    onClick={loadActivity}
                    disabled={loading}
                    title="โหลดข้อมูลใหม่"
                >
                    <RefreshCw size={16} className={loading ? 'activity-spin' : ''} />
                    รีเฟรช
                </button>
            </div>

            <div className="activity-toolbar">
                <div className="activity-search">
                    <Search size={18} />
                    <input
                        type="search"
                        value={search}
                        onChange={event => setSearch(event.target.value)}
                        placeholder="ค้นหาชื่อสมาชิกหรือรายการ..."
                    />
                </div>

                <select
                    className="activity-filter"
                    value={filter}
                    onChange={event => setFilter(event.target.value)}
                    aria-label="กรองประเภทกิจกรรม"
                >
                    <option value="all">กิจกรรมทั้งหมด</option>
                    <option value="payments">การชำระเงิน</option>
                    <option value="members">ข้อมูลสมาชิก</option>
                    <option value="bills">บิลรายเดือน</option>
                    <option value="settings">การตั้งค่า</option>
                </select>
            </div>

            <div className="activity-list-panel">
                <div className="activity-list-header">
                    <div>
                        <h3>รายการกิจกรรม</h3>
                        <span>{language === 'th' ? `แสดง ${filteredLogs.length} จาก ${logs.length} รายการล่าสุด` : `Showing ${filteredLogs.length} of ${logs.length} recent records`}</span>
                    </div>
                    <Clock3 size={19} />
                </div>

                {loading ? (
                    <div className="activity-state">
                        <LoaderCircle size={28} className="activity-spin" />
                        <p>กำลังโหลดประวัติ...</p>
                    </div>
                ) : error ? (
                    <div className="activity-state activity-error">
                        <p>โหลดข้อมูลไม่สำเร็จ</p>
                        <span>{error}</span>
                        <button type="button" onClick={loadActivity}>ลองอีกครั้ง</button>
                    </div>
                ) : filteredLogs.length === 0 ? (
                    <div className="activity-state">
                        <Activity size={30} />
                        <p>ไม่พบรายการกิจกรรม</p>
                        <span>ลองเปลี่ยนคำค้นหาหรือตัวกรอง</span>
                    </div>
                ) : (
                    <div className="activity-list">
                        {filteredLogs.map(log => {
                            const isOpen = expanded.includes(log.id);
                            const changes = getChangedFields(log);

                            return (
                                <article className={`activity-item activity-item-${log.category}`} key={log.id}>
                                    <button
                                        type="button"
                                        className="activity-item-main"
                                        onClick={() => toggleExpanded(log.id)}
                                        aria-expanded={isOpen}
                                    >
                                        <span className={`activity-icon activity-icon-${log.category} ${log.isVoided ? 'is-voided' : ''}`}>
                                            {getIcon(log)}
                                        </span>

                                        <span className="activity-item-content">
                                            <span className="activity-item-topline">
                                                <strong>{log.title}</strong>
                                                <span className={`activity-tag ${log.isVoided ? 'is-voided' : `tag-${log.category}`}`}>
                                                    {log.isVoided ? 'ยกเลิก' : log.category === 'payments' ? 'การเงิน' : log.category === 'members' ? 'สมาชิก' : log.category === 'bills' ? 'บิล' : log.category === 'settings' ? 'ตั้งค่า' : 'อื่น ๆ'}
                                                </span>
                                            </span>

                                            <span className="activity-member">
                                                <UserRound size={14} />
                                                <span data-no-translate="true">{log.memberName}</span>
                                            </span>

                                            <span className="activity-description">
                                                {log.description}
                                            </span>

                                            <span className="activity-meta">
                                                <span>{formatDate(log.created_at, language)}</span>
                                                <span>โดย <span data-no-translate="true">{log.actorName}</span></span>
                                            </span>
                                        </span>

                                        <span className="activity-item-end">
                                            {log.amount !== null && (
                                                <strong className={log.isVoided ? 'activity-amount-voided' : ''}>
                                                    {money(log.amount)}
                                                </strong>
                                            )}
                                            {isOpen ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
                                        </span>
                                    </button>

                                    {isOpen && (
                                        <div className="activity-detail">
                                            {log.voidReason && (
                                                <div className="activity-void-reason">
                                                    <strong>เหตุผลที่ยกเลิก:</strong> <span data-no-translate="true">{log.voidReason}</span>
                                                </div>
                                            )}

                                            <div className="activity-detail-heading">
                                                รายละเอียดการเปลี่ยนแปลง
                                            </div>

                                            {changes.length === 0 ? (
                                                <p className="activity-no-changes">
                                                    ไม่มีข้อมูลเปรียบเทียบก่อนและหลัง
                                                </p>
                                            ) : (
                                                <div className="activity-change-list">
                                                    {changes.map(change => (
                                                        <div className="activity-change-row" key={change.key}>
                                                            <strong>{change.label}</strong>
                                                            <div className="activity-change-values">
                                                                <span className="activity-old-value" data-no-translate={['notes', 'note', 'void_reason', 'nickname', 'surname'].includes(change.key) ? 'true' : undefined}>{change.oldValue}</span>
                                                                <ArrowDownLeft size={14} />
                                                                <span className="activity-new-value" data-no-translate={['notes', 'note', 'void_reason', 'nickname', 'surname'].includes(change.key) ? 'true' : undefined}>{change.newValue}</span>
                                                            </div>
                                                        </div>
                                                    ))}
                                                </div>
                                            )}

                                            {log.entity_table === 'payments' && log.entity_id && payments.has(log.entity_id) && !payments.get(log.entity_id)?.voided_at && (
                                                <div className="activity-edit-actions">
                                                    <button
                                                        type="button"
                                                        className="activity-edit-button"
                                                        onClick={() => {
                                                            const payment = payments.get(log.entity_id!);
                                                            if (payment) startEditPayment(payment);
                                                        }}
                                                    >
                                                        <Pencil size={15} />
                                                        แก้ไขรายการชำระเงิน
                                                    </button>
                                                </div>
                                            )}

                                            <div className="activity-detail-footer">
                                                <span>รหัสรายการ: {log.id}</span>
                                                <span>{log.action} · {log.entity_table}</span>
                                            </div>
                                        </div>
                                    )}
                                </article>
                            );
                        })}
                    </div>
                )}
            </div>
            {editingPayment && (
                <div className="activity-edit-backdrop" onMouseDown={event => {
                    if (event.target === event.currentTarget) closeEditPayment();
                }}>
                    <section className="activity-edit-modal" role="dialog" aria-modal="true" aria-labelledby="activity-edit-title">
                        <div className="activity-edit-modal-heading">
                            <div>
                                <h3 id="activity-edit-title">แก้ไขรายการชำระเงิน</h3>
                                <p>แก้ไขข้อมูลการรับชำระเงินย้อนหลัง</p>
                            </div>
                            <button type="button" className="activity-edit-close" onClick={closeEditPayment} disabled={savingEdit} aria-label="ปิด">
                                <X size={19} />
                            </button>
                        </div>

                        <div className="activity-edit-form">
                            <label>
                                บิล / เดือนที่เรียกเก็บ
                                <select value={editBillId} onChange={event => setEditBillId(event.target.value)}>
                                    {billOptions
                                        .filter(bill => bill.id === editingPayment.bill_id || bill.member_id === (billOptions.find(item => item.id === editingPayment.bill_id)?.member_id ?? ''))
                                        .map(bill => (
                                            <option key={bill.id} value={bill.id}>
                                                {monthLabel(bill.billing_month, language)} · ยอดบิล {money(bill.amount_due)}
                                            </option>
                                        ))}
                                </select>
                            </label>

                            <label>
                                ยอดเงินที่ชำระ
                                <input type="number" min="0.01" step="0.01" value={editAmount} onChange={event => setEditAmount(event.target.value)} />
                            </label>

                            <label>
                                วันที่ชำระ
                                <input type="date" value={editDate} onChange={event => setEditDate(event.target.value)} />
                            </label>

                            <label>
                                ช่องทางชำระ
                                <select value={editMethod} onChange={event => setEditMethod(event.target.value)}>
                                    <option value="">ไม่ระบุ</option>
                                    <option value="cash">เงินสด</option>
                                    <option value="transfer">โอนเงิน</option>
                                    <option value="other">อื่น ๆ</option>
                                </select>
                            </label>

                            <label className="activity-edit-full">
                                หมายเหตุ
                                <textarea rows={3} value={editNote} onChange={event => setEditNote(event.target.value)} placeholder="เพิ่มหมายเหตุ (ถ้ามี)" />
                            </label>
                        </div>

                        {editError && <p className="activity-edit-error">{editError}</p>}

                        <div className="activity-edit-modal-actions">
                            <button type="button" className="activity-edit-cancel" onClick={closeEditPayment} disabled={savingEdit}>ยกเลิก</button>
                            <button type="button" className="activity-edit-save" onClick={saveEditedPayment} disabled={savingEdit}>
                                {savingEdit ? <LoaderCircle size={16} className="activity-spin" /> : <Save size={16} />}
                                {savingEdit ? 'กำลังบันทึก...' : 'บันทึกการแก้ไข'}
                            </button>
                        </div>
                    </section>
                </div>
            )}

        </div></LocalizedContent>
    );
}
