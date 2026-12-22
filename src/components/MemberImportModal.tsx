import { useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import { X, Upload, Download, FileSpreadsheet } from 'lucide-react';
import { useLanguage } from '../i18n';

export type ImportedMember = {
  nickname: string;
  surname: string;
  amount: number;
  dueDay: number;
  notes: string;
};

type Props = {
  existingMembers: { nickname: string; surname: string }[];
  onClose: () => void;
  onImport: (rows: ImportedMember[]) => Promise<void>;
  importing: boolean;
};

export default function MemberImportModal({
  existingMembers, onClose, onImport, importing
}: Props) {
  const { language } = useLanguage();
  const en = language === 'en';
  const [rows, setRows] = useState<ImportedMember[]>([]);
  const [fileName, setFileName] = useState('');
  const [error, setError] = useState('');

  const checked = useMemo(() => rows.map((r, i) => {
    const issues: string[] = [];
    if (!r.nickname.trim()) issues.push(en ? 'Nickname is required' : 'ไม่มีชื่อเล่น');
    if (!Number.isFinite(r.amount) || r.amount < 0)
      issues.push(en ? 'Invalid monthly amount' : 'ค่าบริการไม่ถูกต้อง');
    if (!Number.isInteger(r.dueDay) || r.dueDay < 1 || r.dueDay > 31)
      issues.push(en ? 'Due day must be 1–31' : 'วันครบกำหนดต้องเป็น 1–31');

    const key = `${r.nickname.trim()} ${r.surname.trim()}`.toLocaleLowerCase();
    if (existingMembers.some(m =>
      `${m.nickname} ${m.surname}`.trim().toLocaleLowerCase() === key
    )) issues.push(en ? 'Name already exists in this account' : 'มีชื่อซ้ำในบัญชี');

    if (rows.some((other, j) => j !== i &&
      `${other.nickname.trim()} ${other.surname.trim()}`.toLocaleLowerCase() === key
    )) issues.push(en ? 'Duplicate name in this file' : 'ชื่อซ้ำในไฟล์');

    return { ...r, issues };
  }), [rows, existingMembers, en]);

  const validRows = checked.filter(r => r.issues.length === 0);

  async function readFile(file?: File) {
    if (!file) return;
    setError('');
    setFileName(file.name);

    try {
      const data = await file.arrayBuffer();
      const workbook = XLSX.read(data, { type: 'array' });
      const sheet = workbook.Sheets[workbook.SheetNames[0]];
      const raw = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });

      const normalized = raw.map((r) => {
        const pick = (...keys: string[]) => {
          const key = Object.keys(r).find(k => keys.includes(k.trim().toLowerCase()));
          return key ? r[key] : '';
        };

        return {
          nickname: String(pick('ชื่อเล่น', 'nickname', 'ชื่อ')).trim(),
          surname: String(pick('นามสกุล', 'surname')).trim(),
          amount: String(pick(
            'ค่าบริการต่อเดือน', 'ค่าบริการ / เดือน', 'monthly amount', 'amount'
          )).trim() === '' ? NaN : Number(pick(
            'ค่าบริการต่อเดือน', 'ค่าบริการ / เดือน', 'monthly amount', 'amount'
          )),
          dueDay: Number(pick('วันครบกำหนด', 'due day', 'due_day')),
          notes: String(pick('หมายเหตุ', 'notes')).trim()
        };
      }).filter(r => r.nickname || r.surname || r.amount || r.dueDay || r.notes);

      if (!normalized.length) {
        throw new Error(en
          ? 'No data found, or the column headers do not match the template.'
          : 'ไม่พบข้อมูลในไฟล์ หรือหัวคอลัมน์ไม่ตรงกับไฟล์ตัวอย่าง');
      }
      setRows(normalized);
    } catch (e) {
      setRows([]);
      setError(e instanceof Error
        ? e.message
        : (en ? 'Unable to read the file.' : 'อ่านไฟล์ไม่สำเร็จ'));
    }
  }

  function downloadTemplate() {
    const data = en
      ? [{
          'Nickname': 'Somchai',
          'Surname': 'Jaidee',
          'Monthly Amount': 500,
          'Due Day': 5,
          'Notes': ''
        }]
      : [{
          'ชื่อเล่น': 'สมชาย',
          'นามสกุล': 'ใจดี',
          'ค่าบริการต่อเดือน': 500,
          'วันครบกำหนด': 5,
          'หมายเหตุ': ''
        }];

    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, en ? 'Members' : 'สมาชิก');
    XLSX.writeFile(wb, 'chenaxo-member-import-template.xlsx');
  }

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
                ? 'Supports Excel (.xlsx) and CSV · Data is imported only into your signed-in account'
                : 'รองรับ Excel (.xlsx) และ CSV · ข้อมูลจะเข้าเฉพาะบัญชีที่เข้าสู่ระบบ'}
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
            <Upload size={16}/> {en ? 'Choose Excel / CSV File' : 'เลือกไฟล์ Excel / CSV'}
            <input type="file" accept=".xlsx,.xls,.csv" hidden disabled={importing}
              onChange={e => {
                const file = e.target.files?.[0];
                e.currentTarget.value = '';
                void readFile(file);
              }}/>
          </label>
        </div>

        {fileName && <p className="muted"><FileSpreadsheet size={15}/> {fileName}</p>}
        {error && <p className="error">{error}</p>}

        {checked.length > 0 && <>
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
                {checked.map((r, i) => <tr key={i}>
                  <td>{r.nickname} {r.surname}</td>
                  <td>{Number.isFinite(r.amount) ? r.amount.toLocaleString(en ? 'en-US' : 'th-TH') : '-'}</td>
                  <td>{r.dueDay || '-'}</td>
                  <td>
                    {r.issues.length
                      ? <span className="error">{r.issues.join(', ')}</span>
                      : <span className="status active-status">{en ? 'Ready to import' : 'พร้อมนำเข้า'}</span>}
                  </td>
                </tr>)}
              </tbody>
            </table>
          </div>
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
            disabled={!validRows.length || importing}
            onClick={() => onImport(validRows.map(({ issues, ...r }) => r))}>
            {importing
              ? (en ? 'Importing…' : 'กำลังนำเข้า…')
              : (en ? `Import ${validRows.length} Members` : `นำเข้า ${validRows.length} รายการ`)}
          </button>
        </div>
      </div>
    </div>
  );
}
