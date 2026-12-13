import { money } from '../lib';
import { useLanguage, LocalizedContent } from '../i18n';

type Member = {
  id: string;
  nickname: string;
  surname: string;
  notes: string | null;
  amount: number;
  dueDay: number;
  active: boolean;
};

type MemberTableProps = {
  rows: Member[];
  onView?: (member: Member) => void;
};

export default function MemberTable({ rows, onView }: MemberTableProps) {
  const { language } = useLanguage();
  return (
    <LocalizedContent><div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>สมาชิก</th>
            <th>ค่าบริการ / เดือน</th>
            <th>วันครบกำหนด</th>
            <th>สถานะสมาชิก</th>
          </tr>
        </thead>

        <tbody>
          {rows.map((m) => (
            <tr key={m.id}>
              <td>
                <div className="table-person">
                  <div className="person-avatar">
                    {m.nickname[0]}
                  </div>

                  <div>
                    <button
                      type="button"
                      className="member-name-button"
                      onClick={() => onView?.(m)}
                      disabled={!onView}
                    >
                      <span data-no-translate="true">{m.nickname} {m.surname}</span>
                    </button>

                    {m.notes && (
                      <div className="muted" data-no-translate="true">{m.notes}</div>
                    )}
                  </div>
                </div>
              </td>

              <td>{money(m.amount)}</td>
              <td>{language === 'th' ? `วันที่ ${m.dueDay}` : `Day ${m.dueDay}`}</td>

              <td>
                <span className={`status ${m.active ? 'active-status' : ''}`}>
                  {m.active ? 'ใช้งาน' : 'ปิดใช้งาน'}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {!rows.length && (
        <p className="muted no-results">ไม่พบสมาชิกที่ค้นหา</p>
      )}
    </div></LocalizedContent>
  );
}
