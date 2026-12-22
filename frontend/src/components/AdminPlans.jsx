/* خطط أصحاب الملاعب — قسم في لوحة التحكم: كل صاحب ملعب وخطته، العمولة المستحقة والمسوّاة،
   وطابور طلبات اشتراك Premium. الدفع بقى بالبطاقة عبر Paymob وبيتفعّل لوحده من الـ webhook،
   والزر اليدوي باقي للحالات اللي الفلوس فيها وصلت بره البوابة.
   كل البيانات من /api/admin/plans؛ القرارات بتتحفظ في الخادم بس. */
import { useCallback, useEffect, useState } from 'react';
import { api } from '../services/api';
import { useI18n } from '../context/I18nContext';
import { useUI } from '../context/UIContext';
import { useDialog } from '../context/DialogContext';
import { money } from '../utils/format';

const SUB_STATE = { awaiting: ['pending', 'لم يُرسل التحويل'], submitted: ['pending', 'بانتظار التأكيد'], paid: ['confirmed', 'مدفوع'], rejected: ['cancelled', 'مرفوض'], cancelled: ['cancelled', 'ملغي'] };

export default function AdminPlans() {
  const { t, dateTime } = useI18n(), { toast } = useUI(), { confirm } = useDialog();
  const [d, setD] = useState(null), [busy, setBusy] = useState(''), [err, setErr] = useState('');
  const [rej, setRej] = useState(null), [reason, setReason] = useState('');

  const load = useCallback(async () => {
    try { setD(await api('GET', '/api/admin/plans')); setErr(''); }
    catch (e) { setErr(e.message); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const run = async (key, fn, msg) => {
    if (busy) return; setBusy(key);
    try { const r = await fn(); if (r && r.state) setD(r.state); else await load(); if (msg) toast(msg); setRej(null); setReason(''); }
    catch (e) { toast(e.message); await load(); }
    setBusy('');
  };
  const confirmSub = id => run('c-' + id, () => api('POST', '/api/admin/plans/subscriptions/' + id + '/confirm', {}), 'تم تفعيل الاشتراك');
  const rejectSub = id => run('r-' + id, () => api('POST', '/api/admin/plans/subscriptions/' + id + '/reject', { reason }), 'تم رفض الطلب');
  const settle = o => run('s-' + o.id, async () => {
    if (!(await confirm(t('تسجيل العمولة المستحقة كمدفوعة للمنصة؟')))) return null;
    return api('POST', '/api/admin/plans/commissions/settle', { ownerId: o.id });
  }, 'تمت تسوية العمولة');
  if (!d) return <section className="admin-section" id="sec-plans"><h2><i className="fa-solid fa-crown"></i>{t(' خطط أصحاب الملاعب')}</h2><div className="panel">{err ? <p className="hint warn">{t(err)}</p> : <p className="hint">{t('جاري التحميل...')}</p>}</div></section>;

  const T = d.totals || {}, GW = d.gateway || { available: false };
  const st = s => SUB_STATE[s] || SUB_STATE.awaiting;
  return (
    <section className="admin-section" id="sec-plans">
      <h2><i className="fa-solid fa-crown"></i>{t(' خطط أصحاب الملاعب')}</h2>
      <div className="admin-grid" id="planKpis">
        <div className="kpi"><div className="kv">{money((T.owedCents || 0) / 100)}</div><div className="kl">{t('عمولات مستحقة')}</div></div>
        <div className="kpi"><div className="kv">{money((T.settledCents || 0) / 100)}</div><div className="kl">{t('عمولات اتسوّت')}</div></div>
        <div className="kpi"><div className="kv">{T.premium || 0}</div><div className="kl">{t('ملّاك Premium')}</div></div>
        <div className="kpi"><div className="kv">{T.payg || 0}</div><div className="kl">{t('ملّاك Pay As You Go')}</div></div>
      </div>

      <div className="panel"><h3>{t('طلبات اشتراك Premium')}</h3>
        <div className={'hint ' + (GW.available ? '' : 'warn')} id="planGateway" style={{ marginBottom: '10px' }}>
          <i className={'fa-solid ' + (GW.available ? 'fa-circle-check' : 'fa-circle-info')}></i>{' '}
          {GW.available ? t('بوابة Paymob مفعّلة (' + (GW.mode === 'live' ? 'إنتاج' : 'اختبار') + '): الاشتراك بيتفعّل لوحده أول ما الدفع يتأكد.') : t('بوابة Paymob مش متظبطة على الخادم: مفيش دفع بالبطاقة دلوقتي، والاشتراكات بتتفعّل يدويًا بس.')}
        </div>
        <p className="hint" style={{ marginBottom: '12px' }}>{t('لو الدفع جه من Paymob بيتفعّل لوحده. زر «تم استلام المبلغ» للحالات اللي الفلوس فيها وصلت بره البوابة: الفترة تبدأ من لحظة التأكيد و٩٠ يوم. الرفض بيرجّع صاحب الملعب لـ Pay As You Go.')}</p>
        <div className="table-wrap" id="planQueue">
          {(d.queue || []).length
            ? <table className="bookings-table"><thead><tr>{['صاحب الملعب', 'المبلغ', 'الوسيلة', 'الدفع', 'الحالة', ''].map(h => <th key={h}>{t(h)}</th>)}</tr></thead><tbody>
                {d.queue.map(x => <tr key={x.id}>
                  <td data-label={t('صاحب الملعب')} data-no-i18n>{x.ownerName}<br /><small className="hint mono">{x.ownerEmail}</small></td>
                  <td data-label={t('المبلغ')}>{money(x.amount)}</td>
                  <td data-label={t('الوسيلة')}>{x.methodLabel ? t(x.methodLabel) : <small className="hint">{t('لم يبدأ الدفع')}</small>}</td>
                  <td data-label={t('الدفع')}>{x.payment
                    ? <div className="payq-meta"><span className={'status ' + (x.payment.status === 'paid' ? 'confirmed' : 'pending')}>{t(x.payment.status === 'paid' ? 'مدفوع' : x.payment.status === 'failed' ? 'فشل الدفع' : 'بانتظار الدفع')}</span><small className="hint">{t('عبر Paymob')}</small></div>
                    : x.reference
                      ? <div className="payq-meta"><span className="payq-ref" dir="ltr" data-no-i18n>{x.reference}</span>{x.hasReceipt && <a href={'/api/admin/plans/subscriptions/' + x.id + '/receipt'} target="_blank" rel="noreferrer">{t('صورة الإيصال')}</a>}</div>
                      : <small className="hint">{t('لم يبدأ الدفع')}</small>}</td>
                  <td data-label={t('الحالة')}><span className={'status ' + st(x.status)[0]}>{t(st(x.status)[1])}</span>{x.submittedAt && <><br /><small className="hint">{dateTime(x.submittedAt)}</small></>}</td>
                  <td className="actions" data-label="">{rej === x.id
                    ? <div className="payq-actions"><input className="pay-input" style={{ minWidth: '160px' }} maxLength={200} value={reason} onChange={e => setReason(e.target.value)} placeholder={t('سبب الرفض')} autoFocus />
                        <button type="button" className="btn-danger" disabled={busy === 'r-' + x.id} onClick={() => rejectSub(x.id)}>{t('تأكيد الرفض')}</button>
                        <button type="button" className="btn-secondary btn-small" onClick={() => { setRej(null); setReason(''); }}>{t('تراجع')}</button></div>
                    : <div className="payq-actions">
                        <button type="button" className="btn-primary" style={{ padding: '9px 14px', fontSize: '.8rem' }} disabled={busy === 'c-' + x.id || !x.method} onClick={() => confirmSub(x.id)}>{t('تم استلام المبلغ')}</button>
                        <button type="button" className="btn-danger" onClick={() => { setRej(x.id); setReason(''); }}>{t('رفض')}</button></div>}</td>
                </tr>)}
              </tbody></table>
            : <p className="hint">{t('مفيش طلبات اشتراك معلّقة.')}</p>}
        </div>
      </div>

      <div className="panel"><h3>{t('خطط الملّاك والعمولات')}</h3>
        <div className="table-wrap" id="planOwners">
          {(d.owners || []).length
            ? <table className="bookings-table"><thead><tr>{['صاحب الملعب', 'الخطة', 'نهاية Premium', 'عمولة مستحقة', 'اتسوّت', ''].map(h => <th key={h}>{t(h)}</th>)}</tr></thead><tbody>
                {d.owners.map(o => <tr key={o.id}>
                  <td data-label={t('صاحب الملعب')} data-no-i18n>{o.name}<br /><small className="hint mono">{o.email}</small></td>
                  <td data-label={t('الخطة')}><span className={'status ' + (o.premiumActive ? 'confirmed' : 'done')}>{o.premiumActive ? 'Premium' : t('Pay As You Go')}</span></td>
                  <td data-label={t('نهاية Premium')}>{o.premiumActive ? <>{dateTime(o.premiumEndsAt)}<br /><small className="hint">{t('(فاضل ' + o.premiumDaysLeft + ' يوم)')}</small></> : '—'}</td>
                  <td data-label={t('عمولة مستحقة')}><b>{money(o.owed)}</b>{o.waivedCount > 0 && <><br /><small className="hint">{t('معفى: ') + o.waivedCount}</small></>}</td>
                  <td data-label={t('اتسوّت')}>{money(o.settled)}</td>
                  <td className="actions" data-label="">{o.owedCents > 0
                    ? <button type="button" className="btn-secondary btn-small" disabled={busy === 's-' + o.id} onClick={() => settle(o)}>{t('تسوية العمولة')}</button>
                    : <small className="hint">{t('مفيش مستحق')}</small>}</td>
                </tr>)}
              </tbody></table>
            : <p className="hint">{t('لا يوجد أصحاب ملاعب مسجلون بعد.')}</p>}
        </div>
      </div>

      {(d.recent || []).length > 0 && <div className="panel"><h3>{t('آخر قرارات الاشتراك')}</h3>
        <div className="table-wrap" id="planRecent">
          <table className="bookings-table"><thead><tr>{['صاحب الملعب', 'المبلغ', 'الحالة', 'القرار'].map(h => <th key={h}>{t(h)}</th>)}</tr></thead><tbody>
            {d.recent.map(x => <tr key={x.id}>
              <td data-label={t('صاحب الملعب')} data-no-i18n>{x.ownerName}</td>
              <td data-label={t('المبلغ')}>{money(x.amount)}</td>
              <td data-label={t('الحالة')}><span className={'status ' + st(x.status)[0]}>{t(st(x.status)[1])}</span>{x.rejectReason && <><br /><small className="hint" data-no-i18n>{x.rejectReason}</small></>}</td>
              <td data-label={t('القرار')}>{x.decidedAt ? dateTime(x.decidedAt) : '—'}{x.status === 'paid' && x.endsAt ? <><br /><small className="hint">{t('ينتهي')} {dateTime(x.endsAt)}</small></> : null}</td>
            </tr>)}
          </tbody></table>
        </div></div>}
    </section>
  );
}
