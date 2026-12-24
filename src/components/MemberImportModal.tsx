import { useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import * as mammoth from 'mammoth';
import * as pdfjsLib from 'pdfjs-dist';
import pdfjsWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { X, Upload, Download, FileSpreadsheet } from 'lucide-react';
import { useLanguage } from '../i18n';
import { supabase } from '../lib';

export type ImportedMember = {
  nickname: string;
  surname: string;
  amount: number;
  dueDay: number;
  notes: string;
  batchId: string;
  requestId: string;
  effectiveFrom: string;
  sourceRowIndex: number;
};

type Field = 'nickname' | 'surname' | 'amount' | 'dueDay' | 'notes';
type RawRow = unknown[];

type Props = {
  existingMembers: { nickname: string; surname: string }[];
  recentlyImportedMembers: { nickname: string; surname: string }[];
  onClose: () => void;
  onImport: (rows: ImportedMember[]) => Promise<{
    importedRows: ImportedMember[];
    status: 'success' | 'warning' | 'error';
    message: string;
  }>;
  importing: boolean;
  userId: string;
};

const fields: Field[] = ['nickname', 'surname', 'amount', 'dueDay', 'notes'];

function nextMonthStartDate() {
  const now = new Date();
  const nextMonth = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  return `${nextMonth.getFullYear()}-${String(nextMonth.getMonth() + 1).padStart(2, '0')}-01`;
}

const labels: Record<Field, [string, string]> = {
  nickname: ['ชื่อเล่น', 'Nickname'],
  surname: ['นามสกุล', 'Surname'],
  amount: ['ค่าบริการต่อเดือน', 'Monthly amount'],
  dueDay: ['วันครบกำหนด', 'Due day'],
  notes: ['หมายเหตุ', 'Notes'],
};

const aliases: Record<Field, string[]> = {
  nickname: [
    'ชื่อเล่น', 'ชื่อ', 'ชื่อลูกค้า', 'ชื่อสมาชิก', 'ชื่อลูกบ้าน',
    'ชื่อผู้เช่า', 'ชื่อผู้พัก', 'ชื่อผู้ใช้บริการ', 'ชื่อจริง',
    'nickname', 'nick name', 'first name', 'firstname',
    'member name', 'customer name', 'tenant name',
    'resident name', 'given name', 'full name', 'name'
  ],
  surname: [
    'นามสกุล', 'สกุล', 'นามสกุลลูกค้า', 'นามสกุลสมาชิก',
    'surname', 'last name', 'lastname', 'family name'
  ],
  amount: [
    'ค่าบริการต่อเดือน', 'ค่าบริการ / เดือน', 'ค่าบริการ',
    'ค่าห้อง', 'ค่าเช่า', 'ค่าเช่าห้อง', 'ค่าเช่ารายเดือน',
    'ราคา/เดือน', 'ราคาต่อเดือน', 'ราคา', 'จำนวนเงิน',
    'ยอดรายเดือน', 'ยอดชำระ', 'ยอดเงิน', 'รายเดือน',
    'monthly amount', 'monthly fee', 'monthly price',
    'monthly rent', 'rental fee', 'rent amount',
    'amount per month', 'amount', 'price', 'fee',
    'rate', 'rent', 'charge', 'payment'
  ],
  dueDay: [
    'วันครบกำหนด', 'วันครบกำหนดชำระ', 'วันชำระ',
    'วันที่ชำระ', 'กำหนดชำระ', 'วันที่ครบกำหนด',
    'วันที่ต้องชำระ', 'วันที่จ่าย', 'วันที่เก็บเงิน',
    'วันเก็บเงิน', 'due day', 'due_day', 'due date',
    'payment day', 'payment date', 'billing day',
    'billing date', 'collection day', 'day'
  ],
  notes: [
    'หมายเหตุ', 'รายละเอียด', 'บันทึก', 'เพิ่มเติม',
    'รายละเอียดเพิ่มเติม', 'ข้อมูลเพิ่มเติม',
    'notes', 'note', 'description', 'remark',
    'remarks', 'details', 'comment', 'comments'
  ],
};

function normalize(value: unknown) {
  return String(value ?? '')
    .normalize('NFKC')
    .replace(/^\\uFEFF/, '')
    .toLocaleLowerCase()
    .replace(/[\s_\-./\\()[\]{}:：,，'"“”]+/g, '')
    .trim();
}

function aliasScore(header: string, field: Field): number {
  const value = normalize(header);
  if (!value) return 0;

  const candidates = aliases[field].map(normalize);

  if (candidates.includes(value)) return 100;

  let best = 0;
  for (const alias of candidates) {
    if (alias.length < 3) continue;

    if (value.startsWith(alias) || value.endsWith(alias)) {
      best = Math.max(best, 82);
    } else if (value.includes(alias)) {
      best = Math.max(best, 75);
    } else if (alias.includes(value) && value.length >= 4) {
      best = Math.max(best, 65);
    }
  }

  return best;
}

function autoMap(headers: string[]): Record<Field, string> {
  const result = {} as Record<Field, string>;
  const used = new Set<number>();

  for (const field of fields) {
    let bestIndex = -1;
    let bestScore = 0;

    headers.forEach((header, index) => {
      if (used.has(index)) return;

      const score = aliasScore(header, field);
      if (score > bestScore) {
        bestScore = score;
        bestIndex = index;
      }
    });

    result[field] = bestScore >= 65 && bestIndex >= 0
      ? headers[bestIndex]
      : '';

    if (bestIndex >= 0 && bestScore >= 65) {
      used.add(bestIndex);
    }
  }

  return result;
}

function findHeaderRow(data: RawRow[]): number {
  let bestIndex = 0;
  let bestScore = 0;

  data.slice(0, 50).forEach((row, index) => {
    const values = row.map(value => String(value ?? '').trim()).filter(Boolean);
    if (!values.length) return;

    let recognizedFields = 0;
    let totalScore = 0;

    for (const field of fields) {
      const fieldScore = Math.max(
        0,
        ...values.map(value => aliasScore(value, field))
      );

      if (fieldScore >= 65) {
        recognizedFields++;
        totalScore += fieldScore;
      }
    }

    // Prefer rows that resemble a table header rather than report titles.
    const score =
      recognizedFields * 100 +
      totalScore / 100 +
      Math.min(values.length, 10) * 0.1;

    if (score > bestScore) {
      bestScore = score;
      bestIndex = index;
    }
  });

  return bestScore >= 100 ? bestIndex : 0;
}

function normalizeMemberName(value: unknown) {
  return String(value ?? '')
    .normalize('NFKC')
    .trim()
    .replace(/\s+/g, ' ')
    .toLocaleLowerCase();
}

function memberKey(nickname: unknown, surname: unknown) {
  return `${normalizeMemberName(nickname)}|${normalizeMemberName(surname)}`;
}


function parseNumber(value: unknown): number {
  if (typeof value === 'number') return value;
  if (value === null || value === undefined) return NaN;

  let cleaned = String(value)
    .normalize('NFKC')
    .replace(/[\u00A0\s]/g, '')
    .replace(/[฿$€£¥]/g, '')
    .replace(/บาท|THB/gi, '')
    .trim();

  if (!cleaned) return NaN;

  const negative = /^\(.*\)$/.test(cleaned);
  cleaned = cleaned.replace(/[()]/g, '');

  // Thai/English common format: 1,200.50
  // European format: 1.200,50
  if (/^-?\d{1,3}(\.\d{3})+,\d+$/.test(cleaned)) {
    cleaned = cleaned.replace(/\./g, '').replace(',', '.');
  } else {
    cleaned = cleaned.replace(/,/g, '');
  }

  const result = Number(cleaned);
  if (!Number.isFinite(result)) return NaN;

  return negative ? -Math.abs(result) : result;
}

function parseDueDay(value: unknown): number {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.getDate();
  }

  if (typeof value === 'number' && Number.isFinite(value)) {
    // A small integer is most likely an already supplied day of month.
    if (Number.isInteger(value) && value >= 1 && value <= 31) {
      return value;
    }

    // Excel serial date.
    if (value > 31 && value < 2958466) {
      const date = XLSX.SSF.parse_date_code(value);
      if (date?.d) return date.d;
    }
  }

  const text = String(value ?? '').normalize('NFKC').trim();
  if (!text) return NaN;

  // A plain day number, e.g. 5 or 25.
  if (/^\d{1,2}$/.test(text)) {
    const day = Number(text);
    return day >= 1 && day <= 31 ? day : NaN;
  }

  // ISO date: yyyy-mm-dd
  const iso = text.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (iso) {
    const day = Number(iso[3]);
    const month = Number(iso[2]);
    return month >= 1 && month <= 12 && day >= 1 && day <= 31
      ? day : NaN;
  }

  // Thai/English date: dd/mm/yyyy or dd-mm-yyyy
  const local = text.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
  if (local) {
    const day = Number(local[1]);
    const month = Number(local[2]);
    return month >= 1 && month <= 12 && day >= 1 && day <= 31
      ? day : NaN;
  }

  return NaN;
}


async function readDocxMatrix(data: ArrayBuffer): Promise<RawRow[]> {
  const result = await mammoth.convertToHtml({ arrayBuffer: data });
  const document = new DOMParser().parseFromString(result.value, 'text/html');
  const matrix: RawRow[] = [];

  for (const table of Array.from(document.querySelectorAll('table'))) {
    for (const row of Array.from(table.rows)) {
      const cells = Array.from(row.cells).map(cell =>
        (cell.textContent ?? '').replace(/\s+/g, ' ').trim()
      );
      if (cells.some(Boolean)) matrix.push(cells);
    }
  }

  // If the document has no tables, try extracting tabular text.
  if (!matrix.length) {
    const raw = await mammoth.extractRawText({ arrayBuffer: data });
    const lines = raw.value.split(/\r?\n/).map(line => line.trim()).filter(Boolean);

    for (const line of lines) {
      const cells = line.includes('\t')
        ? line.split('\t').map(value => value.trim())
        : line.split(/\s{2,}/).map(value => value.trim());

      matrix.push(cells);
    }
  }

  if (!matrix.length) {
    throw new Error('ไม่พบตารางหรือข้อความในไฟล์ Word');
  }

  return matrix;
}

async function readPdfMatrix(data: ArrayBuffer): Promise<RawRow[]> {
  pdfjsLib.GlobalWorkerOptions.workerSrc = pdfjsWorker;

  const pdf = await pdfjsLib.getDocument({
    data: new Uint8Array(data),
  }).promise;

  const matrix: RawRow[] = [];

  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
    const page = await pdf.getPage(pageNumber);
    const content = await page.getTextContent();

    const items = content.items
      .filter(item => 'str' in item && 'transform' in item)
      .map(item => {
        const value = item as {
          str: string;
          transform: number[];
          width: number;
        };

        return {
          text: value.str.trim(),
          x: value.transform[4],
          y: value.transform[5],
          width: value.width,
        };
      })
      .filter(item => item.text);

    items.sort((a, b) => b.y - a.y || a.x - b.x);

    const lines: { y: number; items: typeof items }[] = [];

    for (const item of items) {
      let line = lines.find(existing => Math.abs(existing.y - item.y) <= 3);

      if (!line) {
        line = { y: item.y, items: [] };
        lines.push(line);
      }

      line.items.push(item);
    }

    lines.sort((a, b) => b.y - a.y);

    for (const line of lines) {
      line.items.sort((a, b) => a.x - b.x);

      const cells: string[] = [];
      let current = '';
      let previousEnd = Number.NEGATIVE_INFINITY;

      for (const item of line.items) {
        if (current && item.x - previousEnd > 24) {
          cells.push(current.trim());
          current = item.text;
        } else {
          current += (current ? ' ' : '') + item.text;
        }

        previousEnd = item.x + item.width;
      }

      if (current.trim()) cells.push(current.trim());
      if (cells.length) matrix.push(cells);
    }
  }



  if (!matrix.length) {
    throw new Error(
      'ไม่พบข้อความใน PDF หากเป็นไฟล์สแกนภาพ ต้องใช้ OCR ก่อน'
    );
  }

  return matrix;
}

async function readImportWorkbook(
  file: File,
  data: ArrayBuffer
): Promise<XLSX.WorkBook> {
  const extension = file.name.split('.').pop()?.toLowerCase();

  if (extension === 'docx' || extension === 'pdf') {
    const matrix = extension === 'docx'
      ? await readDocxMatrix(data)
      : await readPdfMatrix(data);

    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      book,
      XLSX.utils.aoa_to_sheet(matrix),
      extension === 'docx' ? 'Word' : 'PDF'
    );

    return book;
  }

  return XLSX.read(data, {
    type: 'array',
    cellDates: true,
    raw: false,
  });
}

export default function MemberImportModal({
  existingMembers, recentlyImportedMembers, onClose, onImport, importing, userId,
}: Props) {
  const { language } = useLanguage();
  const en = language === 'en';

  const [fileName, setFileName] = useState('');
  const [workbook, setWorkbook] = useState<XLSX.WorkBook | null>(null);
  const [sheetNames, setSheetNames] = useState<string[]>([]);
  const [selectedSheet, setSelectedSheet] = useState('');
  const [sourceFileHash, setSourceFileHash] = useState('');

  const [sheetData, setSheetData] = useState<RawRow[]>([]);
  const [headerRow, setHeaderRow] = useState(1);
  const [mapping, setMapping] = useState<Record<Field, string>>({
    nickname: '', surname: '', amount: '', dueDay: '', notes: '',
  });
  const [error, setError] = useState('');
  const [importFeedback, setImportFeedback] = useState('');
  const [importFeedbackStatus, setImportFeedbackStatus] = useState<'success' | 'warning' | 'error'>('success');
  const [completedNames, setCompletedNames] = useState<{ nickname: string; surname: string }[]>([]);
  const [batchInfo, setBatchInfo] = useState<{
    fileHash: string;
    batchId: string;
    effectiveFrom: string;
    requestIds: Record<string, string>;
    completedRequestIds: string[];
    mappingSignature: string;
    headerRow: number;
    mapping: Record<Field, string>;
  } | null>(null);

  const [serverCompletedRequestIds, setServerCompletedRequestIds] = useState<string[]>([]);
  const [requestLookupLoading, setRequestLookupLoading] = useState(false);
  const [requestLookupError, setRequestLookupError] = useState('');
  const [lookupVersion, setLookupVersion] = useState(0);
  const [verifiedBatchId, setVerifiedBatchId] = useState('');

  function saveBatch(next: NonNullable<typeof batchInfo>) {
    setBatchInfo(next);
    localStorage.setItem(
      `chenaxo-member-import:${userId}:${next.fileHash}`,
      JSON.stringify(next)
    );
  }

  const mappingSignature = JSON.stringify({ headerRow, mapping });
  const requestLookupReady = Boolean(
    batchInfo?.batchId && verifiedBatchId === batchInfo.batchId
  );

  useEffect(() => {
    let active = true;
    const batchId = batchInfo?.batchId;

    setServerCompletedRequestIds([]);
    setRequestLookupError('');
    setVerifiedBatchId('');

    if (!batchId || !userId) {
      setRequestLookupLoading(false);
      return () => { active = false; };
    }

    setRequestLookupLoading(true);

    async function lookupCompletedRequests() {
      try {
        if (!supabase) {
          throw new Error('Supabase connection is unavailable.');
        }

        const { data, error } = await supabase
          .from('member_import_requests')
          .select('request_id')
          .eq('owner_id', userId)
          .eq('batch_id', batchId);

        if (error) throw error;

        if (active) {
          setServerCompletedRequestIds(
            (data ?? []).map(item => item.request_id)
          );
          setVerifiedBatchId(batchId ?? '');
        }
      } catch (e) {
        if (active) {
          setRequestLookupError(
            e instanceof Error ? e.message : 'Unable to verify import history.'
          );
        }
      } finally {
        if (active) setRequestLookupLoading(false);
      }
    }

    void lookupCompletedRequests();
    return () => { active = false; };
  }, [batchInfo?.batchId, userId, lookupVersion]);

  function startNewBatch() {
    if (!batchInfo || importing) return;
    const requestIds: Record<string, string> = {};
    sheetData.forEach((_, index) => {
      if (index >= headerRow) requestIds[String(index)] = crypto.randomUUID();
    });
    saveBatch({
      fileHash: batchInfo.fileHash,
      batchId: crypto.randomUUID(),
      effectiveFrom: nextMonthStartDate(),
      requestIds,
      completedRequestIds: [],
      mappingSignature,
      headerRow,
      mapping: { ...mapping },
    });
    setCompletedNames([]);
    setImportFeedback('');
    setImportFeedbackStatus('success');
  }

  const headers = useMemo(() => {
    if (!sheetData.length) return [];
    const row = sheetData[headerRow - 1] ?? [];
    const maxColumns = Math.max(...sheetData.map(r => r.length), 0);
    return Array.from({ length: maxColumns }, (_, index) => {
      const value = String(row[index] ?? '').trim();
      return value || `Column ${XLSX.utils.encode_col(index)}`;
    });
  }, [sheetData, headerRow]);

  const rows = useMemo<ImportedMember[]>(() => {
    if (!sheetData.length || !headers.length) return [];

    const columnIndex = (field: Field) => {
      const selected = normalize(mapping[field]);
      return selected ? headers.findIndex(header => normalize(header) === selected) : -1;
    };

    const indexes = Object.fromEntries(
      fields.map(field => [field, columnIndex(field)])
    ) as Record<Field, number>;

    return sheetData.slice(headerRow).map((row, dataIndex) => {
      const get = (field: Field) => {
        const index = indexes[field];
        return index >= 0 ? row[index] : '';
      };

      const sourceRowIndex = headerRow + dataIndex;
      return {
        nickname: String(get('nickname') ?? '').trim(),
        surname: String(get('surname') ?? '').trim(),
        amount: parseNumber(get('amount')),
        dueDay: parseDueDay(get('dueDay')) ,
        notes: String(get('notes') ?? '').trim(),
        sourceRowIndex,
        batchId: batchInfo?.batchId ?? '',
        requestId: batchInfo?.requestIds[String(sourceRowIndex)] ?? '',
        effectiveFrom: batchInfo?.effectiveFrom ?? '',
      };
    }).filter(row =>
      row.nickname || row.surname || Number.isFinite(row.amount) ||
      Number.isFinite(row.dueDay) || row.notes
    );
  }, [sheetData, headerRow, headers, mapping, batchInfo]);

  const checked = useMemo(() => {
    const namesMayMatch = (
      nicknameA: unknown,
      surnameA: unknown,
      nicknameB: unknown,
      surnameB: unknown
    ) => {
      const nickA = normalizeMemberName(nicknameA);
      const nickB = normalizeMemberName(nicknameB);
      const surA = normalizeMemberName(surnameA);
      const surB = normalizeMemberName(surnameB);

      return Boolean(
        nickA &&
        nickA === nickB &&
        (surA === surB || !surA || !surB)
      );
    };

    return rows.map((row, index) => {
      const issues: string[] = [];
      const hasStableRequest = Boolean(
        row.batchId &&
        row.requestId &&
        batchInfo?.mappingSignature === mappingSignature
      );
      const isServerCompleted = Boolean(
        row.requestId &&
        serverCompletedRequestIds.includes(row.requestId)
      );

      if (!hasStableRequest) {
        issues.push(en
          ? 'Batch or column mapping changed. Start a new import batch.'
          : 'ชุดนำเข้าหรือการจับคู่คอลัมน์เปลี่ยนไป กรุณาเริ่มชุดนำเข้าใหม่');
      }

      if (!row.nickname) issues.push(en ? 'Nickname is required' : 'ไม่มีชื่อเล่น');
      if (!Number.isFinite(row.amount) || row.amount < 0)
        issues.push(en ? 'Invalid monthly amount' : 'ค่าบริการไม่ถูกต้อง');
      if (!Number.isInteger(row.dueDay) || row.dueDay < 1 || row.dueDay > 31)
        issues.push(en ? 'Due day must be 1–31' : 'วันครบกำหนดต้องเป็น 1–31');

      if (row.nickname) {
        const alreadyCompleted =
          !isServerCompleted && (
            completedNames.some(member =>
              namesMayMatch(row.nickname, row.surname, member.nickname, member.surname)
            ) ||
            recentlyImportedMembers.some(member =>
              namesMayMatch(row.nickname, row.surname, member.nickname, member.surname)
            )
          );

        const alreadyExists = !isServerCompleted && existingMembers.some(member =>
          namesMayMatch(row.nickname, row.surname, member.nickname, member.surname)
        );

        const duplicateInFile = rows.some((other, otherIndex) =>
          otherIndex !== index &&
          namesMayMatch(row.nickname, row.surname, other.nickname, other.surname)
        );

        if (alreadyCompleted) {
          issues.push(en
            ? 'Already imported or possibly duplicated in this session'
            : 'นำเข้าแล้วหรืออาจซ้ำในรอบนี้');
        } else if (alreadyExists) {
          issues.push(en
            ? 'Name already exists or may match an existing member'
            : 'มีชื่อซ้ำหรืออาจตรงกับสมาชิกเดิมในบัญชี');
        }

        if (duplicateInFile) {
          issues.push(en
            ? 'Duplicate or possibly matching name in this file'
            : 'ชื่อซ้ำหรืออาจเป็นคนเดียวกันในไฟล์');
        }
      }

      return { ...row, issues };
    });
  }, [
    rows, existingMembers, recentlyImportedMembers, completedNames,
    batchInfo, serverCompletedRequestIds, mappingSignature, en
  ]);

  const validRows = checked.filter(row => row.issues.length === 0);

  async function handleImport() {
    if (
      importing ||
      requestLookupLoading ||
      requestLookupError ||
      !requestLookupReady ||
      !batchInfo ||
      !validRows.length
    ) return;

    setImportFeedback('');
    setImportFeedbackStatus('success');

    try {
      const result = await onImport(validRows);

      if (result.status !== 'success') {
        setLookupVersion(value => value + 1);
      }

      if (result.importedRows.length) {
        setServerCompletedRequestIds(current => [
          ...new Set([
            ...current,
            ...result.importedRows.map(row => row.requestId),
          ]),
        ]);

        setCompletedNames(current => {
          const next = [...current];
          for (const row of result.importedRows) {
            if (!next.some(member =>
              normalizeMemberName(member.nickname) === normalizeMemberName(row.nickname) &&
              normalizeMemberName(member.surname) === normalizeMemberName(row.surname)
            )) {
              next.push({ nickname: row.nickname, surname: row.surname });
            }
          }
          return next;
        });
      }

      if (result.importedRows.length && batchInfo) {
        const completed = new Set(batchInfo.completedRequestIds);
        result.importedRows.forEach(row => completed.add(row.requestId));
        saveBatch({
          ...batchInfo,
          completedRequestIds: [...completed],
        });
      }

      setImportFeedbackStatus(result.status);
      setImportFeedback(result.message);
    } catch (e) {
      setLookupVersion(value => value + 1);
      setImportFeedbackStatus('error');
      setImportFeedback(
        e instanceof Error ? e.message : (en ? 'Import failed.' : 'นำเข้าไม่สำเร็จ')
      );
    }
  }

  async function loadWorksheet(
    book: XLSX.WorkBook,
    sheetName: string,
    originalFileHash: string
  ) {
    const sheet = book.Sheets[sheetName];
    if (!sheet) throw new Error(en ? 'Worksheet not found.' : 'ไม่พบแผ่นงาน');

    const matrix = XLSX.utils.sheet_to_json<RawRow>(sheet, {
      header: 1,
      defval: '',
      raw: false,
      blankrows: false,
    });

    if (!matrix.length) {
      throw new Error(en ? 'The selected worksheet is empty.' : 'แผ่นงานนี้ไม่มีข้อมูล');
    }

    // Each worksheet gets its own stable batch namespace.
    const sheetIdentity = `${originalFileHash}:${sheetName}`;
    const digest = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(sheetIdentity)
    );
    const fileHash = Array.from(new Uint8Array(digest))
      .map(value => value.toString(16).padStart(2, '0')).join('');
    const storageKey = `chenaxo-member-import:${userId}:${fileHash}`;

    const detected = findHeaderRow(matrix);
    const maxColumns = Math.max(...matrix.map(row => row.length), 0);
    const detectedHeaders = Array.from({ length: maxColumns }, (_, index) => {
      const value = String(matrix[detected]?.[index] ?? '').trim();
      return value || `Column ${XLSX.utils.encode_col(index)}`;
    });
    const detectedMapping = autoMap(detectedHeaders);

    setSelectedSheet(sheetName);
    setSheetData(matrix);
    setHeaderRow(detected + 1);
    setMapping(detectedMapping);
    setServerCompletedRequestIds([]);
    setCompletedNames([]);
    setImportFeedback('');

    let saved: any = null;
    try {
      saved = JSON.parse(localStorage.getItem(storageKey) || 'null');
    } catch {
      saved = null;
    }

    if (
      saved?.batchId &&
      saved?.fileHash === fileHash &&
      saved?.requestIds &&
      typeof saved.requestIds === 'object'
    ) {
      const restoredBatch = {
        fileHash,
        batchId: saved.batchId,
        effectiveFrom: /^\d{4}-\d{2}-01$/.test(saved.effectiveFrom)
          ? saved.effectiveFrom : nextMonthStartDate(),
        requestIds: saved.requestIds,
        completedRequestIds: Array.isArray(saved.completedRequestIds)
          ? saved.completedRequestIds : [],
        mappingSignature: saved.mappingSignature ?? JSON.stringify({
          headerRow: saved.headerRow ?? detected + 1,
          mapping: saved.mapping ?? detectedMapping,
        }),
        headerRow: saved.headerRow ?? detected + 1,
        mapping: saved.mapping ?? detectedMapping,
      };
      localStorage.setItem(storageKey, JSON.stringify(restoredBatch));
      setBatchInfo(restoredBatch);
      setHeaderRow(saved.headerRow ?? detected + 1);
      setMapping(saved.mapping ?? detectedMapping);
    } else {
      const requestIds: Record<string, string> = {};
      matrix.forEach((_, index) => {
        if (index > detected) requestIds[String(index)] = crypto.randomUUID();
      });

      const next = {
        fileHash,
        batchId: crypto.randomUUID(),
        effectiveFrom: nextMonthStartDate(),
        requestIds,
        completedRequestIds: [],
        mappingSignature: JSON.stringify({
          headerRow: detected + 1,
          mapping: detectedMapping,
        }),
        headerRow: detected + 1,
        mapping: detectedMapping,
      };

      localStorage.setItem(storageKey, JSON.stringify(next));
      setBatchInfo(next);
    }
  }

  async function readFile(file?: File) {
    if (!file) return;

    setError('');
    setSheetData([]);
    setBatchInfo(null);
    setFileName(file.name);

    try {
      const data = await file.arrayBuffer();
      if (!userId) {
        throw new Error(en ? 'Account session is unavailable.' : 'ไม่พบข้อมูลบัญชีผู้ใช้');
      }
      if (!crypto?.subtle) {
        throw new Error(en ? 'Secure file hashing is unavailable.' : 'ไม่สามารถตรวจสอบไฟล์อย่างปลอดภัยได้');
      }

      const digest = await crypto.subtle.digest('SHA-256', data);
      const fileHash = Array.from(new Uint8Array(digest))
        .map(value => value.toString(16).padStart(2, '0')).join('');

      const book = await readImportWorkbook(file, data);

      if (!book.SheetNames.length) {
        throw new Error(en ? 'No worksheet found in this file.' : 'ไม่พบแผ่นงานในไฟล์นี้');
      }

      setWorkbook(book);
      setSheetNames(book.SheetNames);
      setSourceFileHash(fileHash);

      await loadWorksheet(book, book.SheetNames[0], fileHash);
    } catch (e) {
      setWorkbook(null);
      setSheetNames([]);
      setSelectedSheet('');
      setSheetData([]);
      setBatchInfo(null);
      setError(e instanceof Error
        ? e.message
        : (en ? 'Unable to read this file.' : 'อ่านไฟล์ไม่สำเร็จ'));
    }
  }

  async function changeSheet(sheetName: string) {
    if (!workbook || !sourceFileHash || importing) return;

    try {
      setError('');
      setBatchInfo(null);
      await loadWorksheet(workbook, sheetName, sourceFileHash);
    } catch (e) {
      setError(e instanceof Error
        ? e.message
        : (en ? 'Unable to read worksheet.' : 'อ่านแผ่นงานไม่สำเร็จ'));
    }
  }

  function changeHeaderRow(value: string) {
    const next = Math.max(1, Math.min(sheetData.length, Number(value) || 1));
    setHeaderRow(next);

    const maxColumns = Math.max(...sheetData.map(row => row.length), 0);
    const nextHeaders = Array.from({ length: maxColumns }, (_, index) => {
      const value = String(sheetData[next - 1]?.[index] ?? '').trim();
      return value || `Column ${XLSX.utils.encode_col(index)}`;
    });
    setMapping(autoMap(nextHeaders));
  }

  function downloadTemplate() {
    const data = en
      ? [{ 'Nickname': 'Somchai', 'Surname': 'Jaidee', 'Monthly Amount': 500, 'Due Day': 5, 'Notes': '' }]
      : [{ 'ชื่อเล่น': 'สมชาย', 'นามสกุล': 'ใจดี', 'ค่าบริการต่อเดือน': 500, 'วันครบกำหนด': 5, 'หมายเหตุ': '' }];

    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, en ? 'Members' : 'สมาชิก');
    XLSX.writeFile(wb, 'chenaxo-member-import-template.xlsx');
  }

  const supported = '.xlsx,.xls,.xlsm,.xlsb,.csv,.tsv,.txt,.ods,.fods,.xml,.html,.htm,.dif,.slk,.dbf,.docx,.pdf';

  return (
    <div className="modal-backdrop" onMouseDown={e => {
      if (e.target === e.currentTarget && !importing) onClose();
    }}>
      <div className="modal member-import-modal" role="dialog"
        aria-modal="true" aria-labelledby="member-import-title">
        <div className="panel-head">
          <div>
            <h3 id="member-import-title">
              {en ? 'Import Members from File' : 'นำเข้าสมาชิกจากไฟล์'}
            </h3>
            <p>
              {en
                ? 'Select a data file to import. Columns can be matched automatically or entered manually.'
                : 'เลือกไฟล์ข้อมูลที่ต้องการนำเข้าสู่ระบบ สามารถจับคู่คอลัมน์อัตโนมัติหรือระบุชื่อคอลัมน์เองได้'}
            </p>
          </div>
          <button type="button" className="close" onClick={onClose} disabled={importing}>
            <X />
          </button>
        </div>

        <div className="import-actions">
          <button type="button" className="secondary" onClick={downloadTemplate}>
            <Download size={16}/> {en ? 'Download Template' : 'ดาวน์โหลดไฟล์ตัวอย่าง'}
          </button>
          <label className="primary import-file-label">
            <Upload size={16}/> {en ? 'Choose File' : 'เลือกไฟล์'}
            <input type="file" accept={supported} hidden disabled={importing}
              onChange={e => {
                const file = e.currentTarget.files?.[0];
                e.currentTarget.value = '';
                void readFile(file);
              }}/>
          </label>
        </div>

        <p className="muted import-format-hint">
          {en
            ? 'Select a data file that you want to import into the system.'
            : 'เลือกไฟล์ข้อมูลที่ต้องการนำเข้าสู่ระบบ'}
        </p>

        {fileName && <p className="muted"><FileSpreadsheet size={15}/> {fileName}</p>}
        {sheetNames.length > 1 && (
          <label className="import-header-row">
            {en ? 'Worksheet' : 'เลือกแผ่นงาน (Sheet)'}
            <select
              value={selectedSheet}
              onChange={e => void changeSheet(e.target.value)}
              disabled={importing}
            >
              {sheetNames.map(name => (
                <option key={name} value={name}>{name}</option>
              ))}
            </select>
          </label>
        )}

        {error && <p className="error">{error}</p>}
        {requestLookupLoading && (
          <p className="muted">
            {en ? 'Checking previous import requests...' : 'กำลังตรวจสอบประวัติการนำเข้า...'}
          </p>
        )}
        {requestLookupError && (
          <div className="error">
            <p>
              {en
                ? 'Cannot verify previous imports. Import is paused to prevent duplicates.'
                : 'ตรวจสอบประวัติการนำเข้าไม่ได้ จึงหยุดนำเข้าเพื่อป้องกันข้อมูลซ้ำ'}
              {' '}{requestLookupError}
            </p>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setLookupVersion(value => value + 1)}
              disabled={requestLookupLoading || importing}
            >
              {en ? 'Retry status check' : 'ตรวจสอบอีกครั้ง'}
            </button>
          </div>
        )}
        {importFeedback && (
          <p className={`import-feedback import-feedback-${importFeedbackStatus}`} role="status">
            {importFeedback}
          </p>
        )}

        {sheetData.length > 0 && <>
          <div className="import-mapping">
            <div className="import-mapping-heading">
              <strong>{en ? 'Column matching' : 'จับคู่คอลัมน์'}</strong>
              <span className="muted">
                {en
                  ? 'Type the source column name or select one from the list.'
                  : 'พิมพ์ชื่อคอลัมน์จากไฟล์ หรือเลือกจากรายการได้'}
              </span>
            </div>

            <label className="import-header-row">
              {en ? 'Header row number' : 'แถวหัวตาราง'}
              <input type="number" min="1" max={sheetData.length}
                value={headerRow}
                onChange={e => changeHeaderRow(e.target.value)}
                disabled={importing}/>
            </label>

            <div className="import-mapping-grid">
              {fields.map(field => (
                <label key={field} className="import-map-field">
                  <span>{labels[field][en ? 1 : 0]}{field !== 'notes' ? ' *' : ''}</span>
                  <input
                    type="text"
                    list="import-source-columns"
                    value={mapping[field]}
                    placeholder={en ? 'Type source column name' : 'พิมพ์ชื่อคอลัมน์ต้นทาง'}
                    onChange={e => setMapping(current => ({
                      ...current,
                      [field]: e.target.value,
                    }))}
                    disabled={importing}
                  />
                </label>
              ))}
              <datalist id="import-source-columns">
                {headers.map((header, index) => (
                  <option key={`${index}-${header}`} value={header}/>
                ))}
              </datalist>
            </div>
            <p className="muted">
              {en
                ? 'Required: Nickname, Monthly Amount and Due Day. Surname and Notes are optional.'
                : 'จำเป็นต้องจับคู่: ชื่อเล่น ค่าบริการต่อเดือน และวันครบกำหนด ส่วนนามสกุลและหมายเหตุเป็นข้อมูลเสริม'}
            </p>
            <button type="button" className="btn btn-secondary"
              onClick={startNewBatch} disabled={!batchInfo || importing}>
              {en ? 'Start a new import batch' : 'เริ่มชุดนำเข้าใหม่'}
            </button>
          </div>

          <p>
            {en
              ? `${checked.length} found · ${validRows.length} ready to import · ${checked.length - validRows.length} with issues`
              : `พบ ${checked.length} รายการ · นำเข้าได้ ${validRows.length} รายการ · มีปัญหา ${checked.length - validRows.length} รายการ`}
          </p>

          <div className="table-wrap import-preview">
            <table>
              <thead><tr>
                <th>{en ? 'Name' : 'ชื่อ'}</th>
                <th>{en ? 'Monthly Amount' : 'ค่าบริการ'}</th>
                <th>{en ? 'Due Day' : 'วันครบกำหนด'}</th>
                <th>{en ? 'Validation' : 'ผลตรวจ'}</th>
              </tr></thead>
              <tbody>
                {checked.slice(0, 100).map((row, index) => (
                  <tr key={index}>
                    <td>{row.nickname} {row.surname}</td>
                    <td>{Number.isFinite(row.amount)
                      ? row.amount.toLocaleString(en ? 'en-US' : 'th-TH')
                      : '-'}</td>
                    <td>{Number.isFinite(row.dueDay) ? row.dueDay : '-'}</td>
                    <td>
                      {row.issues.length
                        ? <span className="error">{row.issues.join(', ')}</span>
                        : <span className="status active-status">{en ? 'Ready to import' : 'พร้อมนำเข้า'}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {checked.length > 100 && <p className="muted">
            {en ? 'Preview shows the first 100 rows.' : 'แสดงตัวอย่าง 100 รายการแรก'}
          </p>}

          <p className="muted">
            {en
              ? 'Imported members will be billed starting from the next monthly cycle. No historical payment records will be created.'
              : 'สมาชิกที่นำเข้าจะเริ่มคิดค่าบริการตั้งแต่รอบเดือนถัดไป และจะไม่สร้างประวัติชำระเงินย้อนหลัง'}
          </p>
        </>}

        <div className="modal-actions">
          <button type="button" className="secondary" onClick={onClose} disabled={importing}>
            {en ? 'Cancel' : 'ยกเลิก'}
          </button>
          <button type="button" className="primary"
            disabled={
              !validRows.length ||
              importing ||
              requestLookupLoading ||
              requestLookupError !== '' ||
              !requestLookupReady
            }
            onClick={() => void handleImport()}>
            {importing
              ? (en ? 'Importing…' : 'กำลังนำเข้า…')
              : (en ? `Import ${validRows.length} Members` : `นำเข้า ${validRows.length} รายการ`)}
          </button>
        </div>
      </div>
    </div>
  );
}
