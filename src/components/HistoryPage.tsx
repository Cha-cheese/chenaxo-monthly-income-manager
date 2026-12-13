import { useState } from 'react';
import { Activity, ClipboardList } from 'lucide-react';
import { LocalizedContent } from '../i18n';

import ActivityHistory from './ActivityHistory';
import HistoricalEntryPage from './HistoricalEntryPage';

type HistoryTab = 'activity' | 'historical';

export default function HistoryPage() {
    const [activeTab, setActiveTab] = useState<HistoryTab>('activity');

    return (
        <LocalizedContent><div className="history-hub">
            <div className="history-hub-tabs">
                <button
                    type="button"
                    className={`history-hub-tab ${activeTab === 'activity' ? 'active' : ''}`}
                    onClick={() => setActiveTab('activity')}
                >
                    <Activity size={17} />
                    ประวัติทั้งหมด
                </button>

                <button
                    type="button"
                    className={`history-hub-tab ${activeTab === 'historical' ? 'active' : ''}`}
                    onClick={() => setActiveTab('historical')}
                >
                    <ClipboardList size={17} />
                    บันทึกประวัติย้อนหลัง
                </button>
            </div>

            {activeTab === 'activity' ? (
                <ActivityHistory />
            ) : (
                <HistoricalEntryPage />
            )}
        </div></LocalizedContent>
    );
}
