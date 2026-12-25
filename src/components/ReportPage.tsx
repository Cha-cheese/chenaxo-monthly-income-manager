import { useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import html2canvas from 'html2canvas-pro';
import { jsPDF } from 'jspdf';
import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import {
    CalendarRange,
    Download,
    FileSpreadsheet,
    FileText,
    RefreshCw,
    Wallet,
    ReceiptText,
    CircleCheck,
    Clock3,
    Users,
} from 'lucide-react';
import { supabase } from '../lib';
import { useLanguage, translateVisibleText, LocalizedContent } from '../i18n';
import '../styles/report.css';

type Bill = {
    id: string;
    member_id: string;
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

type HistoricalRecord = {
    id: string;
    member_id: string;
    billing_month: string;
    amount_due: number;
    due_date: string;
    payments: Array<{
        id?: string;
        amount: number;
        paid_at: string;
        method?: string | null;
        note?: string | null;
    }> | null;
};

type Member = {
    id: string;
    nickname: string;
    surname: string;
};

type BillReport = Bill & {
    memberName: string;
    paid: number;
    remaining: number;
    status: string;
};

type TransactionReport = Payment & {
    memberName: string;
    billingMonth: string;
};

const PAGE_SIZE = 1000;

const money = (value: number) =>
    new Intl.NumberFormat(typeof document !== 'undefined' && document.documentElement.lang === 'en' ? 'en-US' : 'th-TH', {
        style: 'currency',
        currency: 'THB',
        maximumFractionDigits: 2,
    }).format(value || 0);

const monthString = (date: Date) =>
    `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;

const monthStart = (value: string) => `${value}-01`;

const monthEnd = (value: string) => {
    const [year, month] = value.split('-').map(Number);
    return `${year}-${String(month).padStart(2, '0')}-${new Date(year, month, 0).getDate()}`;
};

const dateOnly = (value: string) => value.slice(0, 10);

const inRange = (value: string, start: string, endExclusive: string) =>
    value >= start && value < endExclusive;

function getPresetRange(preset: string) {
    const now = new Date();
    const current = new Date(now.getFullYear(), now.getMonth(), 1);
    let start = new Date(current);
    const end = monthString(current);

    if (preset === '3') start.setMonth(start.getMonth() - 2);
    if (preset === '6') start.setMonth(start.getMonth() - 5);
    if (preset === 'quarter') {
        start = new Date(current.getFullYear(), Math.floor(current.getMonth() / 3) * 3, 1);
    }
    if (preset === 'year') start = new Date(current.getFullYear(), 0, 1);

    return { start: monthString(start), end };
}

async function fetchBills(endMonth: string): Promise<Bill[]> {
    const rows: Bill[] = [];

    for (let offset = 0; ; offset += PAGE_SIZE) {
        const { data, error } = await supabase!
            .from('monthly_bills')
            .select('id,member_id,billing_month,amount_due,due_date,note')
            .lte('billing_month', monthStart(endMonth))
            .order('billing_month', { ascending: true })
            .range(offset, offset + PAGE_SIZE - 1);

        if (error) throw error;

        const page = (data || []) as Bill[];
        rows.push(...page);
        if (page.length < PAGE_SIZE) break;
    }

    return rows;
}

async function fetchHistoricalRecords(endMonth: string): Promise<HistoricalRecord[]> {
    const rows: HistoricalRecord[] = [];
    for (let offset = 0; ; offset += PAGE_SIZE) {
        const { data, error } = await supabase!
            .from('historical_records')
            .select('id,member_id,billing_month,amount_due,due_date,payments')
            .lte('billing_month', monthStart(endMonth))
            .order('billing_month', { ascending: true })
            .range(offset, offset + PAGE_SIZE - 1);
        if (error) throw error;
        const page = (data || []) as HistoricalRecord[];
        rows.push(...page);
        if (page.length < PAGE_SIZE) break;
    }
    return rows;
}

async function fetchPayments(billIds: string[]): Promise<Payment[]> {
    const result: Payment[] = [];

    for (let i = 0; i < billIds.length; i += 500) {
        const ids = billIds.slice(i, i + 500);

        for (let offset = 0; ; offset += PAGE_SIZE) {
            const { data, error } = await supabase!
                .from('payments')
                .select('id,bill_id,amount,paid_at,method,note,voided_at,void_reason')
                .in('bill_id', ids)
                .order('paid_at', { ascending: true })
                .range(offset, offset + PAGE_SIZE - 1);

            if (error) throw error;

            const page = (data || []) as Payment[];
            result.push(...page);
            if (page.length < PAGE_SIZE) break;
        }
    }

    return result;
}

async function fetchMembers(memberIds: string[]): Promise<Member[]> {
    const result: Member[] = [];

    for (let i = 0; i < memberIds.length; i += 500) {
        const ids = memberIds.slice(i, i + 500);
        const { data, error } = await supabase!
            .from('members')
            .select('id,nickname,surname')
            .in('id', ids);

        if (error) throw error;
        result.push(...((data || []) as Member[]));
    }

    return result;
}

export default function ReportPage() {
    const { language } = useLanguage();
    const todayMonth = monthString(new Date());

    const [preset, setPreset] = useState('month');
    const [customStart, setCustomStart] = useState(todayMonth);
    const [customEnd, setCustomEnd] = useState(todayMonth);
    const [bills, setBills] = useState<Bill[]>([]);
    const [payments, setPayments] = useState<Payment[]>([]);
    const [members, setMembers] = useState<Member[]>([]);
    const [dataVersion, setDataVersion] = useState(0);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');

    const presetRange = getPresetRange(preset);
    const rangeStart = preset === 'custom' ? customStart : presetRange.start;
    const rangeEnd = preset === 'custom' ? customEnd : presetRange.end;
    const effectiveStart = preset === 'all' && bills.length
        ? bills.reduce((earliest, bill) =>
            bill.billing_month < earliest ? bill.billing_month : earliest,
            bills[0].billing_month
        ).slice(0, 7)
        : rangeStart;

    const loadReport = async () => {
        if (!supabase) {
            setError('ยังไม่ได้ตั้งค่า Supabase');
            setLoading(false);
            return;
        }

        if (!rangeStart || !rangeEnd || rangeStart > rangeEnd) {
            setError('กรุณาตรวจสอบช่วงวันที่ที่เลือก');
            return;
        }

        setLoading(true);
        setError('');

        try {
            // Load all bills up to the report end month so old unpaid bills
            // are included in the outstanding balance.
            // Load current data for accurate outstanding balances.
            const currentMonth = monthString(new Date());
            const [normalBills, historicalRecords] = await Promise.all([
                fetchBills(currentMonth),
                fetchHistoricalRecords(currentMonth),
            ]);

            const historicalBills: Bill[] = historicalRecords.map((record) => ({
                id: record.id,
                member_id: record.member_id,
                billing_month: record.billing_month,
                amount_due: Number(record.amount_due),
                due_date: record.due_date,
                note: null,
            }));

            const allBills = [...normalBills, ...historicalBills];
            const billIds = normalBills.map((bill) => bill.id);
            const memberIds = [...new Set(allBills.map((bill) => bill.member_id))];

            const [normalPayments, allMembers] = await Promise.all([
                billIds.length ? fetchPayments(billIds) : Promise.resolve([]),
                memberIds.length ? fetchMembers(memberIds) : Promise.resolve([]),
            ]);

            const historicalPayments: Payment[] = historicalRecords.flatMap((record) =>
                (Array.isArray(record.payments) ? record.payments : []).map((payment, index) => ({
                    id: payment.id || `${record.id}-${index}`,
                    bill_id: record.id,
                    amount: Number(payment.amount) || 0,
                    paid_at: payment.paid_at,
                    method: payment.method || null,
                    note: payment.note || null,
                    voided_at: null,
                    void_reason: null,
                }))
            );

            setBills(allBills);
            setPayments([...normalPayments, ...historicalPayments]);
            setMembers(allMembers);
        } catch (err) {
            console.error('Report loading error:', err);
            setError(err instanceof Error ? err.message : 'ไม่สามารถโหลดรายงานได้');
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        const handleDataChanged = () => setDataVersion((version) => version + 1);
        window.addEventListener('chenaxo:data-changed', handleDataChanged);
        return () => window.removeEventListener('chenaxo:data-changed', handleDataChanged);
    }, []);

    useEffect(() => {
        void loadReport();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [rangeStart, rangeEnd, dataVersion]);

    const report = useMemo(() => {
        const memberMap = new Map(members.map((member) => [
            member.id,
            `${member.nickname} ${member.surname}`.trim(),
        ]));

        const startDate = monthStart(effectiveStart);
        const endExclusive = `${monthEnd(rangeEnd)}T23:59:59.999`;
        const todayDate = new Date();
        const today = `${todayDate.getFullYear()}-${String(todayDate.getMonth() + 1).padStart(2, '0')}-${String(todayDate.getDate()).padStart(2, '0')}`;

        const paymentsByBill = new Map<string, Payment[]>();
        payments.forEach((payment) => {
            const list = paymentsByBill.get(payment.bill_id) || [];
            list.push(payment);
            paymentsByBill.set(payment.bill_id, list);
        });

        const allBillRows: BillReport[] = bills.map((bill) => {
            const billPayments = paymentsByBill.get(bill.id) || [];
            const paid = billPayments
                .filter((payment) => !payment.voided_at && dateOnly(payment.paid_at) <= today)
                .reduce((sum, payment) => sum + Number(payment.amount), 0);
            const remaining = Math.max(0, Number(bill.amount_due) - paid);
            const dueDate = dateOnly(bill.due_date);

            let status = 'ยังไม่ชำระ';
            if (remaining <= 0) status = 'ชำระครบ';
            else if (paid > 0) status = 'ชำระบางส่วน';
            else if (dueDate < today) status = 'เกินกำหนด';

            return {
                ...bill,
                memberName: memberMap.get(bill.member_id) || 'ไม่พบข้อมูลสมาชิก',
                paid,
                remaining,
                status,
            };
        });

        const periodBills = allBillRows.filter((bill) =>
            bill.billing_month >= startDate && bill.billing_month <= monthStart(rangeEnd)
        );

        const periodTransactions: TransactionReport[] = payments
            .filter((payment) => inRange(payment.paid_at, startDate, endExclusive))
            .map((payment) => {
                const bill = bills.find((item) => item.id === payment.bill_id);
                return {
                    ...payment,
                    memberName: bill ? memberMap.get(bill.member_id) || 'ไม่พบข้อมูลสมาชิก' : 'ไม่พบข้อมูลสมาชิก',
                    billingMonth: bill?.billing_month || '-',
                };
            })
            .sort((a, b) => b.paid_at.localeCompare(a.paid_at));

        const cancelledTransactions: TransactionReport[] = payments
            .filter((payment) =>
                payment.voided_at &&
                inRange(payment.voided_at, startDate, endExclusive)
            )
            .map((payment) => {
                const bill = bills.find((item) => item.id === payment.bill_id);
                return {
                    ...payment,
                    memberName: bill ? memberMap.get(bill.member_id) || 'ไม่พบข้อมูลสมาชิก' : 'ไม่พบข้อมูลสมาชิก',
                    billingMonth: bill?.billing_month || '-',
                };
            })
            .sort((a, b) => (b.voided_at || '').localeCompare(a.voided_at || ''));

        const received = periodTransactions
            .filter((payment) => !payment.voided_at)
            .reduce((sum, payment) => sum + Number(payment.amount), 0);

        const outstandingRows = allBillRows.filter((bill) =>
            bill.remaining > 0 && dateOnly(bill.due_date) < today
        );
        const outstanding = outstandingRows.reduce((sum, bill) => sum + bill.remaining, 0);
        const billed = periodBills.reduce((sum, bill) => sum + Number(bill.amount_due), 0);
        const periodPaid = periodBills.reduce((sum, bill) => sum + bill.paid, 0);

        return {
            periodBills,
            periodTransactions,
            cancelledTransactions,
            outstandingRows,
            billed,
            received,
            outstanding,
            periodPaid,
            memberCount: new Set(periodBills.map((bill) => bill.member_id)).size,
            billCount: periodBills.length,
        };
    }, [bills, payments, members, effectiveStart, rangeEnd]);

    // Shared export data for both Excel and CSV.
    const summary = [
        { รายการ: 'ช่วงรายงาน', ค่า: `${effectiveStart} ถึง ${rangeEnd}` },
        { รายการ: 'ยอดเรียกเก็บตามเดือนบิล', ค่า: report.billed },
        { รายการ: 'ยอดรับเงินจริงตามวันที่รับชำระ', ค่า: report.received },
        { รายการ: 'ยอดชำระของบิลในช่วงรายงาน', ค่า: report.periodPaid },
        { รายการ: 'ยอดค้างชำระ ณ ปัจจุบัน (เฉพาะเกินกำหนด)', ค่า: report.outstanding },
        { รายการ: 'จำนวนสมาชิก', ค่า: report.memberCount },
        { รายการ: 'จำนวนบิล', ค่า: report.billCount },
    ];

    const billDetails = report.periodBills.map((bill) => ({
        เดือนที่เรียกเก็บ: bill.billing_month,
        สมาชิก: bill.memberName,
        วันครบกำหนด: bill.due_date,
        ยอดเรียกเก็บ: Number(bill.amount_due),
        ยอดชำระสะสม: bill.paid,
        คงเหลือ: bill.remaining,
        สถานะ: bill.status,
        หมายเหตุ: bill.note || '',
    }));

    const statement = report.periodTransactions.map((payment) => ({
        วันที่รับชำระ: payment.paid_at,
        สมาชิก: payment.memberName,
        เดือนของบิล: payment.billingMonth,
        วิธีชำระ: payment.method || '',
        จำนวนเงิน: Number(payment.amount),
        สถานะ: payment.voided_at ? 'ยกเลิกรายการ' : 'รับชำระแล้ว',
        หมายเหตุ: payment.note || '',
    }));

    const outstanding = report.outstandingRows.map((bill) => ({
        เดือนของบิล: bill.billing_month,
        สมาชิก: bill.memberName,
        วันครบกำหนด: bill.due_date,
        ยอดเรียกเก็บ: Number(bill.amount_due),
        ยอดชำระแล้ว: bill.paid,
        ยอดค้าง: bill.remaining,
        สถานะ: bill.status,
    }));

    const cancelled = report.cancelledTransactions.map((payment) => ({
        วันที่ยกเลิก: payment.voided_at || '',
        วันที่รับชำระเดิม: payment.paid_at,
        สมาชิก: payment.memberName,
        เดือนของบิล: payment.billingMonth,
        วิธีชำระ: payment.method || '',
        จำนวนเงิน: Number(payment.amount),
        เหตุผลที่ยกเลิก: payment.void_reason || '',
        หมายเหตุ: payment.note || '',
    }));

    const exportSections: {
        name: string;
        rows: Record<string, unknown>[];
    }[] = [
        { name: 'Summary', rows: summary },
        { name: 'Bill Details', rows: billDetails },
        { name: 'Transaction Statement', rows: statement },
        { name: 'Outstanding', rows: outstanding },
        { name: 'Cancelled Transactions', rows: cancelled },
    ];

    const localizedExportSections = language === 'th' ? exportSections : exportSections.map(({ name, rows }) => ({
        name,
        rows: rows.map((row) => Object.fromEntries(Object.entries(row).map(([key, value]) => {
            const translatedKey = translateVisibleText(key, language);
            if (key === 'สถานะ' && typeof value === 'string') {
                return [translatedKey, translateVisibleText(value, language)];
            }
            if (key === 'วิธีชำระ' && typeof value === 'string') {
                return [translatedKey, translateVisibleText(value, language)];
            }
            if (key === 'ค่า' && typeof value === 'string') {
                return [translatedKey, translateVisibleText(value, language)];
            }
            return [translatedKey, value];
        }))),
    }));

    const exportExcel = async () => {

        try {
            const wb = XLSX.utils.book_new();

            localizedExportSections.forEach(({ name, rows }) => {
                const sheet = XLSX.utils.json_to_sheet(rows);
                XLSX.utils.book_append_sheet(wb, sheet, name);
            });

            const excelData = XLSX.write(wb, {
                bookType: 'xlsx',
                type: 'array',
                compression: true,
            });

            const blob = new Blob([excelData], {
                type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            });

            const fileName = `Monthly-Income-Report-${effectiveStart}-to-${rangeEnd}.xlsx`;

            if (Capacitor.isNativePlatform()) {
                const base64 = await new Promise<string>((resolve, reject) => {
                    const reader = new FileReader();
                    reader.onload = () => {
                        const result = String(reader.result || '');
                        const commaIndex = result.indexOf(',');
                        if (commaIndex < 0) {
                            reject(new Error('ไม่สามารถแปลงไฟล์ Excel ได้'));
                            return;
                        }
                        resolve(result.slice(commaIndex + 1));
                    };
                    reader.onerror = () => reject(reader.error);
                    reader.readAsDataURL(blob);
                });

                const savedFile = await Filesystem.writeFile({
                    path: fileName,
                    data: base64,
                    directory: Directory.Cache,
                });

                await Share.share({
                    title: 'Monthly Income Report',
                    text: language === 'en' ? 'Monthly Income Manager Report' : 'รายงานรายรับ Monthly Income Manager',
                    url: savedFile.uri,
                    dialogTitle: language === 'en' ? 'Export or Save Excel Report' : 'ส่งออกหรือบันทึกรายงาน Excel',
                });
                return;
            }

            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = fileName;
            document.body.appendChild(link);
            link.click();
            link.remove();
            window.setTimeout(() => URL.revokeObjectURL(url), 3000);
        } catch (error) {
            console.error('Excel export failed:', error);
            alert(language === 'en' ? 'Unable to export Excel. Please try again.' : 'ไม่สามารถส่งออก Excel ได้ กรุณาลองอีกครั้ง');
        }
    };


    const exportPdf = async () => {

        try {
            const element = document.querySelector('.report-page') as HTMLElement | null;

            if (!element) {
                alert(language === 'en' ? 'No report data found to generate the PDF.' : 'ไม่พบข้อมูลรายงานสำหรับสร้าง PDF');
                return;
            }

            await document.fonts.ready;

            const safeBreaks: number[] = [];
            let clonedPageWidth = 1200;

            const canvas = await html2canvas(element, {
                scale: 1.5,
                backgroundColor: '#ffffff',
                useCORS: true,
                logging: false,
                windowWidth: 1280,
                onclone: (clonedDocument) => {
                    const clonedPage = clonedDocument.querySelector('.report-page') as HTMLElement | null;

                    if (clonedPage) {
                        clonedPage.style.width = '1200px';
                        clonedPage.style.maxWidth = 'none';
                        clonedPage.style.minWidth = '1200px';
                        clonedPage.style.margin = '0';
                        clonedPage.style.color = '#111111';
                        clonedPage.style.background = '#ffffff';
                    }

                    clonedDocument.querySelectorAll(
                        '.report-actions, .report-presets, .report-custom-range'
                    ).forEach((node) => {
                        (node as HTMLElement).style.display = 'none';
                    });

                    clonedDocument.querySelectorAll(
                        '.report-table-wrap'
                    ).forEach((node) => {
                        (node as HTMLElement).style.overflow = 'visible';
                    });

                    clonedDocument.querySelectorAll(
                        '.report-table'
                    ).forEach((node) => {
                        (node as HTMLElement).style.whiteSpace = 'normal';
                    });

                    clonedDocument.querySelectorAll(
                        '.panel, .report-card, .report-kpi'
                    ).forEach((node) => {
                        const item = node as HTMLElement;
                        item.style.background = '#ffffff';
                        item.style.color = '#111111';
                        item.style.boxShadow = 'none';
                    });
                    if (clonedPage) {
                        clonedPageWidth = clonedPage.scrollWidth || 1200;
                        const pageTop = clonedPage.getBoundingClientRect().top;

                        clonedPage.querySelectorAll(
                            '.report-section-heading, .report-table tbody tr, .report-footnote'
                        ).forEach((node) => {
                            const element = node as HTMLElement;

                            // ข้ามแถวแรกของตาราง เพื่อไม่ให้หัวข้อแยกจากข้อมูล
                            if (
                                element.matches('.report-table tbody tr') &&
                                !element.previousElementSibling
                            ) {
                                return;
                            }

                            const rect = element.getBoundingClientRect();
                            const y = rect.top - pageTop;
                            if (y > 0) safeBreaks.push(y);
                        });
                    }
                },
            });

            const pdf = new jsPDF({
                orientation: 'landscape',
                unit: 'mm',
                format: 'a4',
                compress: true,
            });

            const pageWidth = 297;
            const pageHeight = 210;
            const margin = 5;
            const contentWidth = pageWidth - margin * 2;
            const contentHeight = pageHeight - margin * 2;

            const targetPageHeight = Math.floor(
                canvas.width * contentHeight / contentWidth
            );
            const scale = canvas.width / clonedPageWidth;
            const breakPoints = safeBreaks
                .map((y) => Math.round(y * scale))
                .sort((a, b) => a - b);

            let sourceY = 0;
            let pageIndex = 0;

            while (sourceY < canvas.height) {
                const targetEnd = Math.min(
                    sourceY + targetPageHeight,
                    canvas.height
                );

                let sliceEnd = targetEnd;

                // เลื่อนรอยต่อไปยังจุดปลอดภัยที่ใกล้ขอบหน้ากระดาษที่สุด
                if (targetEnd < canvas.height) {
                    const minimumEnd = sourceY + targetPageHeight * 0.65;
                    const candidates = breakPoints.filter(
                        (point) => point >= minimumEnd && point <= targetEnd
                    );

                    if (candidates.length > 0) {
                        sliceEnd = candidates[candidates.length - 1];
                    }
                }

                const sliceHeight = Math.max(1, sliceEnd - sourceY);
                const pageCanvas = document.createElement('canvas');
                pageCanvas.width = canvas.width;
                pageCanvas.height = sliceHeight;

                const context = pageCanvas.getContext('2d');

                if (!context) {
                    throw new Error(language === 'en' ? 'Unable to create the PDF image.' : 'ไม่สามารถสร้างภาพ PDF ได้');
                }

                context.fillStyle = '#ffffff';
                context.fillRect(0, 0, pageCanvas.width, pageCanvas.height);

                context.drawImage(
                    canvas,
                    0,
                    sourceY,
                    canvas.width,
                    sliceHeight,
                    0,
                    0,
                    canvas.width,
                    sliceHeight
                );

                const imageData = pageCanvas.toDataURL('image/jpeg', 0.92);
                const imageHeight = contentWidth * sliceHeight / canvas.width;

                if (pageIndex > 0) {
                    pdf.addPage('a4', 'landscape');
                }

                pdf.addImage(
                    imageData,
                    'JPEG',
                    margin,
                    margin,
                    contentWidth,
                    imageHeight,
                    undefined,
                    'FAST'
                );

                sourceY += sliceHeight;
                pageIndex += 1;
            }

            pdf.setProperties({
                title: `Monthly Income Report ${effectiveStart} to ${rangeEnd}`,
                subject: 'Monthly Income Manager Report',
                creator: 'Monthly Income Manager',
            });

            const blob = pdf.output('blob');
            const fileName = `Monthly-Income-Report-${effectiveStart}-to-${rangeEnd}.pdf`;

            if (Capacitor.isNativePlatform()) {
                const base64 = await new Promise<string>((resolve, reject) => {
                    const reader = new FileReader();

                    reader.onload = () => {
                        const result = String(reader.result || '');
                        const commaIndex = result.indexOf(',');

                        if (commaIndex < 0) {
                            reject(new Error('ไม่สามารถแปลงไฟล์ PDF ได้'));
                            return;
                        }

                        resolve(result.slice(commaIndex + 1));
                    };

                    reader.onerror = () => reject(reader.error);
                    reader.readAsDataURL(blob);
                });

                const savedFile = await Filesystem.writeFile({
                    path: fileName,
                    data: base64,
                    directory: Directory.Cache,
                });

                await Share.share({
                    title: 'Monthly Income Report PDF',
                    text: language === 'en' ? 'Monthly Income Manager Report' : 'รายงานรายรับ Monthly Income Manager',
                    url: savedFile.uri,
                    dialogTitle: language === 'en' ? 'Save or Share PDF Report' : 'บันทึกหรือแชร์รายงาน PDF',
                });

                return;
            }

            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = fileName;
            document.body.appendChild(link);
            link.click();
            link.remove();
            window.setTimeout(() => URL.revokeObjectURL(url), 3000);
        } catch (error) {
            console.error('PDF export failed:', error);
            const detail = error instanceof Error
                ? error.message
                : String(error);
            alert(language === 'en' ? `Unable to export PDF: ${detail}` : `ไม่สามารถส่งออก PDF ได้: ${detail}`);
        }
    };

    const presetOptions = [
        { value: 'month', label: 'เดือนนี้' },
        { value: '3', label: '3 เดือน' },
        { value: '6', label: '6 เดือน' },
        { value: 'quarter', label: 'ไตรมาสนี้' },
        { value: 'year', label: 'ปีนี้' },
        { value: 'custom', label: 'กำหนดเอง' },
        { value: 'all', label: 'ทั้งหมด' },
    ];

    // "All" starts at the earliest available bill.
    const displayStart = effectiveStart;

    return (
        <LocalizedContent><section className="report-page">
            <div className="report-header">
                <div>
                    <h2>รายงานรายรับ</h2>
                    <p>สรุปรายรับ รายการชำระเงิน และยอดค้างชำระ</p>
                </div>
                <div className="report-actions">
                    <button className="report-button secondary" onClick={() => void loadReport()} disabled={loading}>
                        <RefreshCw size={16} className={loading ? 'report-spinning' : ''} />
                        รีเฟรช
                    </button>
                    <button className="report-button secondary" type="button" onClick={() => {

                        void exportPdf();
                    }} disabled={loading}>
                        <FileText size={16} />
                        ส่งออก PDF
                    </button>
                    <button className="report-button primary" type="button" onClick={() => {

                        void exportExcel();
                    }} disabled={loading}>
                        <FileSpreadsheet size={16} />
                        ส่งออก Excel
                    </button>
                </div>
            </div>

            <div className="report-filter panel">
                <div className="report-filter-title">
                    <CalendarRange size={18} />
                    <strong>ช่วงเวลาของรายงาน</strong>
                </div>
                <div className="report-presets">
                    {presetOptions.map((option) => (
                        <button
                            key={option.value}
                            className={`report-preset ${preset === option.value ? 'active' : ''}`}
                            onClick={() => setPreset(option.value)}
                        >
                            {option.label}
                        </button>
                    ))}
                </div>
                {preset === 'custom' && (
                    <div className="report-custom-range">
                        <label>
                            ตั้งแต่เดือน
                            <input
                                type="month"
                                value={customStart}
                                max={customEnd}
                                onChange={(event) => setCustomStart(event.target.value)}
                            />
                        </label>
                        <label>
                            ถึงเดือน
                            <input
                                type="month"
                                value={customEnd}
                                min={customStart}
                                onChange={(event) => setCustomEnd(event.target.value)}
                            />
                        </label>
                    </div>
                )}
                <div className="report-range-caption">
                    {language === 'th' ? `แสดงข้อมูล ${displayStart} ถึง ${rangeEnd}` : `Showing data from ${displayStart} to ${rangeEnd}`}
                </div>
            </div>

            {error && <div className="report-error">{error}</div>}

            {loading ? (
                <div className="report-loading panel">กำลังรวบรวมข้อมูลรายงาน...</div>
            ) : (
                <>
                    <div className="report-kpis">
                        <div className="report-kpi panel">
                            <div className="report-kpi-icon blue"><ReceiptText size={20} /></div>
                            <span>ยอดเรียกเก็บในช่วงรายงาน</span>
                            <strong>{money(report.billed)}</strong>
                            <small>{report.billCount.toLocaleString(language === 'th' ? 'th-TH' : 'en-US')} บิล</small>
                        </div>
                        <div className="report-kpi panel">
                            <div className="report-kpi-icon green"><Wallet size={20} /></div>
                            <span>ยอดรับเงินจริงในช่วงรายงาน</span>
                            <strong>{money(report.received)}</strong>
                            <small>นับตามวันที่รับชำระ</small>
                        </div>
                        <div className="report-kpi panel">
                            <div className="report-kpi-icon orange"><Clock3 size={20} /></div>
                            <span>ยอดค้างชำระ ณ ปัจจุบัน</span>
                            <strong>{money(report.outstanding)}</strong>
                            <small>เฉพาะบิลที่เกินกำหนดและยังมียอดคงเหลือ</small>
                        </div>
                        <div className="report-kpi panel">
                            <div className="report-kpi-icon purple"><Users size={20} /></div>
                            <span>สมาชิกในช่วงรายงาน</span>
                            <strong>{report.memberCount.toLocaleString(language === 'th' ? 'th-TH' : 'en-US')}</strong>
                            <small>สมาชิกที่มีบิลในช่วงนี้</small>
                        </div>
                    </div>

                    <div className="report-card panel">
                        <div className="report-section-heading">
                            <div>
                                <h3><ReceiptText size={18} /> รายละเอียดบิล</h3>
                                <p>ยอดเรียกเก็บและยอดชำระ แยกตามเดือนของบิล</p>
                            </div>
                            <span>{report.periodBills.length.toLocaleString(language === 'th' ? 'th-TH' : 'en-US')} รายการ</span>
                        </div>
                        <div className="report-table-wrap">
                            <table className="report-table">
                                <thead>
                                    <tr>
                                        <th>เดือน</th><th>สมาชิก</th><th>ครบกำหนด</th>
                                        <th className="number">เรียกเก็บ</th><th className="number">ชำระแล้ว</th>
                                        <th className="number">คงเหลือ</th><th>สถานะ</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {report.periodBills.map((bill) => (
                                        <tr key={bill.id}>
                                            <td>{bill.billing_month.slice(0, 7)}</td>
                                            <td data-no-translate="true">{bill.memberName}</td>
                                            <td>{bill.due_date}</td>
                                            <td className="number">{money(Number(bill.amount_due))}</td>
                                            <td className="number">{money(bill.paid)}</td>
                                            <td className="number">{money(bill.remaining)}</td>
                                            <td><span className={`report-status ${bill.remaining <= 0 ? 'paid' : bill.paid > 0 ? 'partial' : bill.status === 'เกินกำหนด' ? 'overdue' : 'unpaid'}`}>{bill.status}</span></td>
                                        </tr>
                                    ))}
                                    {!report.periodBills.length && <tr><td colSpan={7} className="report-empty">ไม่มีบิลในช่วงเวลานี้</td></tr>}
                                </tbody>
                            </table>
                        </div>
                    </div>

                    <div className="report-card panel">
                        <div className="report-section-heading">
                            <div>
                                <h3><Wallet size={18} /> รายการรับชำระ (Statement)</h3>
                                <p>เรียงตามวันที่รับเงินจริง ไม่ใช่เดือนของบิล</p>
                            </div>
                            <strong>{money(report.received)}</strong>
                        </div>
                        <div className="report-table-wrap">
                            <table className="report-table">
                                <thead>
                                    <tr><th>วันที่รับชำระ</th><th>สมาชิก</th><th>เดือนของบิล</th><th>วิธีชำระ</th><th className="number">จำนวนเงิน</th><th>สถานะ</th></tr>
                                </thead>
                                <tbody>
                                    {report.periodTransactions.map((payment) => (
                                        <tr key={payment.id}>
                                            <td>{new Date(payment.paid_at).toLocaleString(language === 'th' ? 'th-TH' : 'en-US')}</td>
                                            <td data-no-translate="true">{payment.memberName}</td>
                                            <td>{payment.billingMonth.slice(0, 7)}</td>
                                            <td>{payment.method || '-'}</td>
                                            <td className="number">{money(Number(payment.amount))}</td>
                                            <td><span className={`report-status ${payment.voided_at ? 'voided' : 'paid'}`}>{payment.voided_at ? 'ยกเลิก' : 'รับชำระแล้ว'}</span></td>
                                        </tr>
                                    ))}
                                    {!report.periodTransactions.length && <tr><td colSpan={6} className="report-empty">ไม่มีรายการรับชำระในช่วงเวลานี้</td></tr>}
                                </tbody>
                            </table>
                        </div>
                    </div>

                    <div className="report-card panel">
                        <div className="report-section-heading">
                            <div>
                                <h3><Clock3 size={18} /> รายการค้างชำระ</h3>
                                <p>บิลทั้งหมดจนถึงสิ้นช่วงรายงาน รวมยอดค้างจากเดือนก่อนหน้า</p>
                            </div>
                            <strong>{money(report.outstanding)}</strong>
                        </div>
                        <div className="report-table-wrap">
                            <table className="report-table">
                                <thead>
                                    <tr><th>เดือนของบิล</th><th>สมาชิก</th><th>ครบกำหนด</th><th className="number">เรียกเก็บ</th><th className="number">ชำระแล้ว</th><th className="number">ยอดค้าง</th><th>สถานะ</th></tr>
                                </thead>
                                <tbody>
                                    {report.outstandingRows.map((bill) => (
                                        <tr key={bill.id}>
                                            <td>{bill.billing_month.slice(0, 7)}</td>
                                            <td data-no-translate="true">{bill.memberName}</td>
                                            <td>{bill.due_date}</td>
                                            <td className="number">{money(Number(bill.amount_due))}</td>
                                            <td className="number">{money(bill.paid)}</td>
                                            <td className="number">{money(bill.remaining)}</td>
                                            <td><span className={`report-status ${bill.paid > 0 ? 'partial' : bill.status === 'เกินกำหนด' ? 'overdue' : 'unpaid'}`}>{bill.status}</span></td>
                                        </tr>
                                    ))}
                                    {!report.outstandingRows.length && <tr><td colSpan={7} className="report-empty">ไม่มีรายการค้างชำระ</td></tr>}
                                </tbody>
                            </table>
                        </div>
                    </div>

                    {report.cancelledTransactions.length > 0 && (
<div className="report-card panel">
                        <div className="report-section-heading">
                            <div>
                                <h3><CircleCheck size={18} /> รายการที่ยกเลิก</h3>
                                <p>แสดงตามวันที่ยกเลิกรายการ เพื่อใช้ตรวจสอบย้อนหลัง</p>
                            </div>
                            <span>{report.cancelledTransactions.length.toLocaleString(language === 'th' ? 'th-TH' : 'en-US')} รายการ</span>
                        </div>
                        <div className="report-table-wrap">
                            <table className="report-table">
                                <thead>
                                    <tr><th>วันที่ยกเลิก</th><th>วันที่รับชำระเดิม</th><th>สมาชิก</th><th>เดือนของบิล</th><th className="number">จำนวนเงิน</th><th>เหตุผล</th></tr>
                                </thead>
                                <tbody>
                                    {report.cancelledTransactions.map((payment) => (
                                        <tr key={payment.id}>
                                            <td>{payment.voided_at ? new Date(payment.voided_at).toLocaleString(language === 'th' ? 'th-TH' : 'en-US') : '-'}</td>
                                            <td>{new Date(payment.paid_at).toLocaleString(language === 'th' ? 'th-TH' : 'en-US')}</td>
                                            <td data-no-translate="true">{payment.memberName}</td>
                                            <td>{payment.billingMonth.slice(0, 7)}</td>
                                            <td className="number">{money(Number(payment.amount))}</td>
                                            <td data-no-translate="true">{payment.void_reason || '-'}</td>
                                        </tr>
                                    ))}
                                    {!report.cancelledTransactions.length && <tr><td colSpan={6} className="report-empty">ไม่มีรายการยกเลิกในช่วงเวลานี้</td></tr>}
                                </tbody>
                            </table>
                        </div>
                    </div>

                    )}
<p className="report-footnote">
                        หมายเหตุ: รายงานคำนวณจากสถานะข้อมูลปัจจุบันในระบบ ไม่ใช่ภาพบันทึกสถานะย้อนหลัง ณ วันนั้น
                        รายการชำระที่ถูกยกเลิกจะไม่นับเป็นรายรับ
                    </p>
                </>
            )}
        </section></LocalizedContent>
    );
}
