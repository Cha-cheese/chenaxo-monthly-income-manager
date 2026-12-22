import { useMemo, useState } from 'react';
import { money } from '../lib';
import { useLanguage, LocalizedContent } from '../i18n';
import { Archive, ListChecks, X, UserRoundCheck, Trash2 } from 'lucide-react';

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

type BulkAction = 'deactivate' | 'activate' | 'delete';
type SortMode = 'oldest' | 'newest' | 'name' | 'due';

type MemberTableProps = {
  rows: Member[];
  onView?: (member: Member) => void;
  onBulkAction?: (action: BulkAction, memberIds: string[]) => void;
  bulkSaving?: boolean;
};


function paymentStatuses(member: Member) {
  const s = member.paymentSummary ?? {
    paid: 0,
    partial: 0,
    overdue: 0,
    unpaid: 0,
    notDue: 0,
    billCount: 0
  };

  if (!s.billCount) {
    return [{ text: 'ยังไม่มีบิล', className: 'neutral' }];
  }

  if (s.overdue > 0) {
    return [{ text: 'เกินกำหนด', className: 'overdue' }];
  }

  if (s.unpaid > 0) {
    return [{ text: 'ยังไม่ชำระ', className: 'unpaid' }];
  }

  if (s.partial > 0) {
    return [{ text: 'ชำระบางส่วน', className: 'partial' }];
  }

  if (s.notDue > 0) {
    return [{ text: 'ยังไม่ถึงกำหนด', className: 'not-due' }];
  }

  return [{ text: 'ชำระครบ', className: 'paid' }];
}

export default function MemberTable({
  rows,
  onView,
  onBulkAction,
  bulkSaving = false
}: MemberTableProps) {
  const { language } = useLanguage();
  const [sortMode, setSortMode] = useState<SortMode>('oldest');
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const filteredRows = rows;

  const sortedRows = useMemo(() => [...filteredRows].sort((a, b) => {
    // Inactive members always stay at the bottom, independent of sort mode.
    if (a.active !== b.active) return a.active ? -1 : 1;

    if (sortMode === 'newest') {
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    }
    if (sortMode === 'name') {
      return `${a.nickname} ${a.surname}`.localeCompare(
        `${b.nickname} ${b.surname}`,
        language === 'th' ? 'th' : 'en'
      );
    }
    if (sortMode === 'due') {
      return a.dueDay - b.dueDay || new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
    }
    return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
  }), [filteredRows, sortMode, language]);

  const visibleIds = sortedRows.map(member => member.id);
  const selectedVisible = sortedRows.filter(member => selectedIds.includes(member.id));
  const selectedActive = selectedVisible.filter(member => member.active);
  const selectedInactive = selectedVisible.filter(member => !member.active);
  const allVisibleSelected = visibleIds.length > 0 && visibleIds.every(id => selectedIds.includes(id));

  function toggleOne(id: string) {
    setSelectedIds(current =>
      current.includes(id) ? current.filter(item => item !== id) : [...current, id]
    );
  }

  function toggleAll() {
    setSelectedIds(current => allVisibleSelected
      ? current.filter(id => !visibleIds.includes(id))
      : [...new Set([...current, ...visibleIds])]
    );
  }

  function closeSelectionMode() {
    setSelectionMode(false);
    setSelectedIds([]);
  }

  return (
    <LocalizedContent>
      <div className="member-table-tools">
        <div className="member-sort-control">
          <label htmlFor="member-sort">เรียงตาม</label>
          <select
            id="member-sort"
            value={sortMode}
            onChange={event => setSortMode(event.target.value as SortMode)}
          >
            <option value="oldest">สมาชิกที่เพิ่มก่อน</option>
            <option value="newest">สมาชิกที่เพิ่มล่าสุด</option>
            <option value="name">ชื่อสมาชิก ก–ฮ</option>
            <option value="due">วันครบกำหนด</option>
          </select>
        </div>

        <div className="member-management-actions">
          {!selectionMode ? (
            <button
              type="button"
              className="secondary member-manage-toggle"
              onClick={() => setSelectionMode(true)}
            >
              <ListChecks size={16} /> {language === 'en' ? 'Manage Members' : 'จัดการสมาชิก'}
            </button>
          ) : (
            <>
              {selectedActive.length > 0 && (
                <button
                  type="button"
                  className="secondary member-bulk-action"
                  disabled={bulkSaving}
                  onClick={() => onBulkAction?.('deactivate', selectedActive.map(m => m.id))}
                >
                  <Archive size={16} />
                  {language === 'en' ? `Deactivate (${selectedActive.length})` : `ปิดใช้งาน (${selectedActive.length})`}
                </button>
              )}
              {selectedInactive.length > 0 && (
                <button
                  type="button"
                  className="secondary member-bulk-action"
                  disabled={bulkSaving}
                  onClick={() => onBulkAction?.('activate', selectedInactive.map(m => m.id))}
                >
                  <UserRoundCheck size={16} />
                  {language === 'en' ? `Activate (${selectedInactive.length})` : `เปิดใช้งาน (${selectedInactive.length})`}
                </button>
              )}
              {selectedVisible.length > 0 && (
                <button
                  type="button"
                  className="danger member-bulk-action"
                  disabled={bulkSaving}
                  onClick={() => onBulkAction?.('delete', selectedVisible.map(m => m.id))}
                >
                  <Trash2 size={16} />
                  {language === 'en' ? `Delete permanently (${selectedVisible.length})` : `ลบถาวร (${selectedVisible.length})`}
                </button>
              )}
              <button
                type="button"
                className="member-manage-toggle"
                onClick={closeSelectionMode}
                disabled={bulkSaving}
              >
                <X size={16} /> {language === 'en' ? 'Cancel' : 'ยกเลิก'}
              </button>
            </>
          )}
        </div>
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              {selectionMode && (
                <th className="member-select-cell">
                  <input
                    aria-label="เลือกสมาชิกทั้งหมดในรายการ"
                    type="checkbox"
                    checked={allVisibleSelected}
                    onChange={toggleAll}
                  />
                </th>
              )}
              <th>สมาชิก</th>
              <th>ค่าบริการ / เดือน</th>
              <th>วันครบกำหนด</th>
              <th>สถานะการชำระ</th>
              <th>สถานะสมาชิก</th>
            </tr>
          </thead>
          <tbody>
            {sortedRows.map(member => {
              const statuses = paymentStatuses(member);
              return (
                <tr key={member.id}>
                  {selectionMode && (
                    <td className="member-select-cell">
                      <input
                        aria-label={`เลือก ${member.nickname} ${member.surname}`}
                        type="checkbox"
                        checked={selectedIds.includes(member.id)}
                        onChange={() => toggleOne(member.id)}
                      />
                    </td>
                  )}
                  <td>
                    <div className="table-person">
                      <div className="person-avatar">{member.nickname[0]}</div>
                      <div>
                        <button
                          type="button"
                          className="member-name-button"
                          onClick={() => onView?.(member)}
                          disabled={!onView}
                        >
                          <span data-no-translate="true">{member.nickname} {member.surname}</span>
                        </button>
                        {member.notes && (
                          <div className="muted" data-no-translate="true">{member.notes}</div>
                        )}
                      </div>
                    </div>
                  </td>
                  <td>{money(member.amount)}</td>
                  <td>{language === 'th' ? `วันที่ ${member.dueDay}` : `Day ${member.dueDay}`}</td>
                  <td>
                    <div className="member-payment-status-list">
                      {statuses.map(status => (
                        <span key={status.className} className={`member-payment-status ${status.className}`}>
                          {status.text}
                        </span>
                      ))}
                    </div>
                  </td>
                  <td>
                    <span className={`status ${member.active ? 'active-status' : ''}`}>
                      {member.active ? 'ใช้งาน' : 'ปิดใช้งาน'}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!sortedRows.length && (
          <p className="muted no-results">ยังไม่มีรายชื่อสมาชิก</p>
        )}
      </div>

      {selectionMode && (
        <p className="muted member-selection-note">
          เลือกสมาชิกเพื่อเปิดใช้งาน ปิดใช้งาน หรือลบถาวรได้ การลบจะผ่านการตรวจสอบประวัติการเงินจากฐานข้อมูลก่อนเสมอ
        </p>
      )}
    </LocalizedContent>
  );
}
