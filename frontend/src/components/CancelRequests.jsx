import { useCallback, useEffect, useState } from 'react';
import { api } from '../services/api';
import { useI18n } from '../context/I18nContext';
import { useUI } from '../context/UIContext';
import { money } from '../utils/format';

/* طلبات الإلغاء داخل آخر 24 ساعة قبل الموعد: اللاعب ما يقدرش يلغي بنفسه، فبيبعت طلب.
   صاحب الملعب (أو المسؤول) يوافق باسترداد كامل، أو يخصم مبلغًا يحدده هو. لا توجد نسبة ثابتة. */
export default function CancelRequests({ base, onChange }) {
  const { t, hourLabel, dateLabel } = useI18n(), { toast } = useUI();
  const [rows, setRows] = useState(null), [busy, setBusy] = useState('');
  const [ded, setDed] = useState(null), [amount, setAmount] = useState(''), [note, setNote] = useState('');

  const load = useCallback(async () => {
    try { const r = await api('GET', base + '/cancel-requests'); setRows(r.requests || []); } catch (e) { /* نعيد المحاولة في الدورة التالية */ }
  }, [base]);
  useEffect(() => { load(); const id = setInterval(() => { if (!document.hidden) load(); }, 15000); return () => clearInterval(id); }, [load]);

  const run = async (id, body, msg) => {
    if (busy) return; setBusy(id);
    try { await api('POST', base + '/bookings/' + encodeURIComponent(id) + '/cancel-request', body); toast(msg); setDed(null); setAmount(''); setNote(''); await load(); onChange && onChange(); }
    catch (e) { toast(e.message); await load(); }
    setBusy('');
  };

  if (!rows) return null;
  return (
    <div className="panel" id="cancelRequests">
      <h2><i className="fa-regular fa-circle-xmark"></i> {t('طلبات إلغاء')} {rows.length > 0 && <span className="status pending" style={{ marginInlineStart: '8px' }}>{rows.length}</span>}</h2>
      <p className="hint" style={{ marginBottom: '12px' }}>{t('طلبات من لاعبين داخل آخر 24 ساعة قبل الموعد. وافق باسترداد كامل، أو حدّد مبلغ خصم (من صفر لسعر الحجز) ويسترد الباقي.')}</p>
      {rows.length === 0 ? <p className="hint">{t('لا توجد طلبات إلغاء حاليًا.')}</p> : <div className="table-wrap"><table className="bookings-table"><thead><tr>
        {['الموعد', 'العميل', 'المبلغ', 'سبب الطلب', 'باقي على الموعد', ''].map(h => <th key={h}>{t(h)}</th>)}</tr></thead><tbody>
        {rows.map(x => <tr key={x.bookingId}>
          <td data-label={t('الموعد')}><b data-no-i18n>{x.stadiumName}</b><br />{dateLabel(x.date) + ' ' + hourLabel(x.hour)}<br /><small className="mono">{x.bookingId}</small></td>
          <td data-label={t('العميل')} data-no-i18n>{x.name}<br /><small dir="ltr" className="hint">{x.phone}</small></td>
          <td data-label={t('المبلغ')}><b>{money(x.price)}</b></td>
          <td data-label={t('سبب الطلب')}>{x.reason ? <span data-no-i18n>{x.reason}</span> : <small className="hint">{t('بدون سبب')}</small>}</td>
          <td data-label={t('باقي على الموعد')}><small className="hint mono">{t(x.hoursLeft + ' ساعة')}</small></td>
          <td className="actions" data-label="">
            {ded === x.bookingId
              ? <div className="payq-actions" style={{ flexWrap: 'wrap' }}>
                <input className="pay-input" style={{ minWidth: '120px' }} type="number" min="0" max={x.price} inputMode="numeric" value={amount} onChange={e => setAmount(e.target.value)} placeholder={t('مبلغ الخصم')} aria-label={t('مبلغ الخصم')} autoFocus />
                <input className="pay-input" style={{ minWidth: '160px' }} maxLength={200} value={note} onChange={e => setNote(e.target.value)} placeholder={t('ملاحظة (اختياري)')} aria-label={t('ملاحظة (اختياري)')} />
                <button type="button" className="btn-primary" style={{ padding: '9px 14px', fontSize: '.8rem' }} disabled={busy === x.bookingId} data-deduct={x.bookingId} onClick={() => run(x.bookingId, { action: 'deduct', amount: +amount, note }, 'تم الإلغاء مع الخصم')}>{t('تأكيد الخصم والإلغاء')}</button>
                <button type="button" className="btn-secondary btn-small" onClick={() => { setDed(null); setAmount(''); setNote(''); }}>{t('تراجع')}</button>
              </div>
              : <div className="payq-actions">
                <button type="button" className="btn-primary" style={{ padding: '9px 14px', fontSize: '.8rem' }} disabled={busy === x.bookingId} data-approve={x.bookingId} onClick={() => run(x.bookingId, { action: 'approve' }, 'تمت الموافقة واسترداد كامل')}>{t('موافقة واسترداد كامل')}</button>
                <button type="button" className="btn-danger" style={{ padding: '9px 14px', fontSize: '.8rem' }} disabled={busy === x.bookingId} data-ded={x.bookingId} onClick={() => { setDed(x.bookingId); setAmount(''); setNote(''); }}>{t('خصم مبلغ')}</button>
              </div>}
          </td>
        </tr>)}
      </tbody></table></div>}
    </div>
  );
}
