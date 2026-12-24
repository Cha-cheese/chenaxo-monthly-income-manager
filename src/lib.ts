import { createClient } from '@supabase/supabase-js';
const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
const isEmailConfirmationCallback =
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('email-confirmed') === '1';

export const supabase = url && key ? createClient(url, key, {
    auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: !isEmailConfirmationCallback,
    },
}) : null;
export function dueDateForMonth(year:number, monthIndex:number, dueDay:number): string {
  const last = new Date(year, monthIndex + 1, 0).getDate();
  const day = Math.min(Math.max(1, dueDay), last);
  return `${year}-${String(monthIndex+1).padStart(2,'0')}-${String(day).padStart(2,'0')}`;
}
export const money = (n:number) => new Intl.NumberFormat(typeof document !== 'undefined' && document.documentElement.lang === 'en' ? 'en-US' : 'th-TH',{style:'currency',currency:'THB',maximumFractionDigits:2}).format(n);
