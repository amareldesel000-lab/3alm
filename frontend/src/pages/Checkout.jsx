import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../services/api';
import { useI18n } from '../context/I18nContext';
import { useStore } from '../context/StoreContext';
import { useUI } from '../context/UIContext';
import { BookingSummary, PayState, mmss, useAuthRedirect, useCountdown, useDetail } from '../components/PaymentParts';
import { money } from '../utils/format';
import { CONFIG } from '../config';

/* صفحة الدفع: الدفع بالبطاقة عبر Paymob فقط. كل البيانات والمبلغ والحالة من الخادم؛ الصفحة لا تقرر "مدفوع" أبدًا.
   - البوابة مفعّلة: زر واحد يحوّل العميل لصفحة Paymob المستضافة (بيانات البطاقة لا تمر بموقعنا).
   - البوابة مش متظبطة على الخادم: مفيش زر ميت. الصفحة بتقول بوضوح إن الدفع بالبطاقة مش متاح دلوقتي،
     وإن الموعد لسه محجوز بالعدّاد، وبعد انتهاء المهلة بيتحرر لوحده.
   - وضع التجربة (demo) للمسؤول فقط، وبيظهر بس لما مفيش وسيلة حقيقية. */
const ICON = { paymob: 'fa-regular fa-credit-card', demo: 'fa-solid fa-flask' };

export default function Checkout() {
  const { bookingId } = useParams();
  const redirect = useAuthRedirect();
  const { t, EN } = useI18n(), store = useStore(), { toast } = useUI(), nav = useNavigate();
  const { loading, error, status, data, load } = useDetail('/api/payments/booking/' + encodeURIComponent(bookingId));
  const [busy, setBusy] = useState(false), [err, setErr] = useState(''), [ask, setAsk] = useState(false);
  const [askReq, setAskReq] = useState(false), [reqReason, setReqReason] = useState(''), [reqBusy, setReqBusy] = useState(false);
  const left = useCountdown(data ? data.holdSecondsLeft : 0, () => load().catch(() => {}));
  if (redirect) return redirect;
  const wrap = body => <div className="page-wrap mid"><p className="section-label">Checkout</p><h1 className="section-title" style={{ fontSize: '2rem', marginBottom: '24px' }}>{t('إتمام الدفع')}</h1>{body}</div>;
  if (loading || error || !data) return wrap(<PayState loading={loading} error={error} status={status} />);
  const { booking: b, payment: pm } = data, mn = data.manual, methods = data.methods || {}, keys = Object.keys(methods);
  const confirmed = b.status === 'confirmed', cancelled = b.status === 'cancelled', submitted = !!mn && mn.status === 'submitted',
    chosen = keys.includes('paymob') ? 'paymob' : (keys.includes('demo') ? 'demo' : '');

  const act = async fn => { if (busy) return; setBusy(true); setErr(''); try { await fn(); } catch (e) { setErr(e.message); load().catch(() => {}); } setBusy(false); };
  const cancelBooking = async () => {
    setAsk(false);
    try { await api('POST', '/api/bookings/' + encodeURIComponent(b.id) + '/cancel'); await store.refresh(); toast('تم إلغاء الحجز'); nav('/my-booking'); }
    catch (e) {
      /* داخل آخر 24 ساعة: الخادم بيرفض الإلغاء الذاتي ويطلب إرسال طلب لصاحب الملعب */
      if (e.field === 'cancelRequest') { setAskReq(true); return; }
      setErr(e.message);
    }
  };
  const sendCancelRequest = async () => {
    if (reqBusy) return; setReqBusy(true);
    try { await store.cancelRequest(b.id, reqReason); toast('طلبك اتبعت لصاحب الملعب'); setAskReq(false); await load(); }
    catch (e) { setErr(e.message); }
    setReqBusy(false);
  };
  async function payNow() {
    if (busy) return; setBusy(true); setErr('');
    try { const r = await api('POST', '/api/payments/checkout', { bookingId: b.id }); window.location.assign(r.checkoutUrl); }   // المبلغ يحسبه الخادم؛ البطاقة لا تمر بموقعنا
    catch (e) { setErr(e.message); setBusy(false); load().catch(() => {}); }
  }

  const demoPay = () => act(async () => { await api('POST', '/api/payments/booking/' + encodeURIComponent(b.id) + '/demo-pay', {}); toast('تم الدفع التجريبي وتأكيد الحجز'); store.refresh(); await load(); });
  let aside;
  if (confirmed) aside = <><div className="pay-state ok"><i className="fa-solid fa-circle-check"></i><h3>{t('تم استلام الدفع وتأكيد حجزك')}</h3><p className="hint">{t('نراك في الملعب!')}</p></div><Link className="btn-primary btn-block" to={pm && pm.status === 'paid' ? '/payment/success/' + pm.id : '/my-booking'}>{t(pm && pm.status === 'paid' ? 'عرض تفاصيل الدفع' : 'حجوزاتي')}</Link></>;
  else if (cancelled) aside = <><div className="pay-state bad"><i className="fa-solid fa-circle-xmark"></i><h3>{t('هذا الحجز ملغي')}</h3><p className="hint" data-no-i18n>{t(b.cancelReason || 'تم إلغاء الحجز')}</p></div>
    <Link className="btn-primary btn-block" to={'/booking?stadium=' + encodeURIComponent(data.stadium.id)}>{t('احجز موعدًا جديدًا')}</Link></>;
  else if (submitted) aside = <>
    <div className="pay-state wait"><i className="fa-regular fa-hourglass-half"></i><h3>{t('بانتظار تأكيد المالك')}</h3>
      <p className="hint">{t('وصلت بيانات التحويل. سيؤكد المالك الاستلام ويتحوّل الحجز إلى مؤكد. الموعد محجوز لك خلال هذه المدة.')}</p></div>
    <dl className="pay-dl pay-mini"><dt>{t('وسيلة الدفع')}</dt><dd>{t(mn.methodLabel)}</dd><dt>{t('رقم العملية')}</dt><dd><code className="pay-ref" data-no-i18n>{mn.reference}</code></dd>
      <dt>{t('إيصال')}</dt><dd>{mn.hasReceipt ? <a href={'/api/payments/booking/' + encodeURIComponent(b.id) + '/receipt'} target="_blank" rel="noreferrer">{t('عرض الصورة')}</a> : '—'}</dd></dl>
    <button className="pay-link" type="button" disabled={busy} onClick={() => setAsk(true)}>{t('إلغاء الحجز')}</button></>;
  else if (mn && mn.status === 'rejected') aside = <><div className="pay-state bad"><i className="fa-solid fa-circle-xmark"></i><h3>{t('رفض المالك التحويل')}</h3><p className="hint" data-no-i18n>{mn.rejectReason}</p></div>
    <Link className="btn-primary btn-block" to={'/booking?stadium=' + encodeURIComponent(data.stadium.id)}>{t('احجز موعدًا جديدًا')}</Link></>;
  else if (!data.live) aside = <><div className="pay-state bad"><i className="fa-regular fa-clock"></i><h3>{t('انتهت مهلة الدفع')}</h3><p className="hint">{t('تم تحرير الموعد. احجز موعدًا جديدًا.')}</p></div>
    <Link className="btn-primary btn-block" to={'/booking?stadium=' + encodeURIComponent(data.stadium.id)}>{t('احجز موعدًا جديدًا')}</Link></>;
  else if (!keys.length) aside = <>
    {/* الحجز محجوز فعلًا بس مفيش وسيلة دفع متاحة: مفيش زر دفع ميت، وقول الحقيقة بوضوح */}
    <div className="pay-state wait" id="payUnavailable"><i className="fa-solid fa-circle-info"></i><h3>{t('الدفع بالبطاقة غير متاح حاليًا')}</h3>
      <p className="hint">{t('الموقع لسه مش موصّل ببوابة الدفع، فمفيش أي مبلغ اتخصم منك.')}</p>
      <p className="hint">{t('الموعد محجوز لك لحد')} <b className="mono">{mmss(left)}</b> {t('ولو مفيش دفع قبل كده هيتحرر تلقائيًا.')}</p></div>
    <Link className="btn-secondary btn-block" to="/contact">{t('تواصل معنا')}</Link>
    <button className="pay-link" type="button" disabled={busy} onClick={() => setAsk(true)}>{t('إلغاء الحجز')}</button></>;
  else aside = <>
    <p className="pay-step"><b>1</b> {t('اختر وسيلة الدفع')}</p>
    <div className="pay-methods">{keys.map(k => <button type="button" key={k} disabled={busy} className={'pay-method' + (chosen === k ? ' on' : '')} aria-pressed={chosen === k}><i className={ICON[k]}></i><span>{t(methods[k].label)}</span></button>)}</div>
    {chosen === 'paymob' && <>
      <p className="pay-step"><b>2</b> {t('ادفع على صفحة Paymob الآمنة')}</p>
      <button className="btn-primary btn-block pay-btn" type="button" id="payNow" disabled={busy} aria-busy={busy} onClick={payNow}>
        {busy ? <><span className="pay-spinner sm" aria-hidden="true"></span>{t('جاري تحويلك لصفحة الدفع...')}</> : <><i className="fa-solid fa-lock"></i>{' '}{t('ادفع الآن')} · {money(b.price)}</>}</button>
      <p className="hint pay-secure"><i className="fa-solid fa-shield-halved"></i> {t('الدفع يتم على صفحة Paymob الآمنة. لا نطّلع على بيانات بطاقتك ولا نحفظها.')}</p></>}
    {chosen === 'demo' && <>
      <div className="hint warn pay-test"><i className="fa-solid fa-flask"></i> {t('وضع تجريبي: لم يتم ربط وسيلة دفع حقيقية بعد. الضغط على الزر يؤكد الحجز بدون خصم أي مبلغ.')}</div>
      <button className="btn-primary btn-block pay-btn" type="button" id="demoPay" disabled={busy} aria-busy={busy} onClick={demoPay}><i className="fa-solid fa-lock"></i>{' '}{t('ادفع الآن')} · {money(b.price)}</button></>}
    {chosen && <button className="pay-link" type="button" disabled={busy} onClick={() => setAsk(true)}>{t('إلغاء الحجز')}</button>}
  </>;

  return (
    <>
      {wrap(<>
        {/* تنبيه وضع الاختبار: للمسؤول فقط ولا يظهر أبدًا للزوار أو اللاعبين */}
        {data.mode === 'test' && methods.paymob && !confirmed && store.me && store.me.role === 'admin' && <div className="hint warn pay-test"><i className="fa-solid fa-flask"></i> {t('وضع تجريبي (Sandbox): لن يتم خصم أي مبلغ حقيقي. استخدم بطاقة اختبار من Paymob.')}</div>}
        {b.status === 'pending_payment' && data.holdSecondsLeft > 0 && <div className="pay-hold"><i className="fa-regular fa-clock"></i> {t('الموعد محجوز لك لمدة')} <b className="mono">{mmss(left)}</b> {t(submitted ? 'لمراجعة المالك' : 'لإتمام الدفع')}</div>}
        <div className="book-layout pay-layout">
          <BookingSummary d={data} />
          <aside className="panel summary pay-aside">
            <h3>{t('الدفع')}</h3>
            <div className="total"><span>{t('المبلغ المطلوب')}</span><b>{money(b.price)}</b></div>
            {err && (confirmed || cancelled || submitted || !chosen) && <div className="field-error pay-error" role="alert">{t(err)}</div>}
            {aside}
          </aside>
        </div>
      </>)}
      <div className={'modal-overlay' + (askReq ? ' open' : '')}><div className="modal" role="dialog" aria-modal="true"><h3>{t('طلب إلغاء الحجز')}</h3>
        <p className="hint">{t('قبل الموعد بأقل من ' + CONFIG.cancelHoursBefore + ' ساعة مفيش إلغاء مباشر: الطلب بيتبعت لصاحب الملعب، وهو اللي يوافق باسترداد كامل أو يخصم مبلغ.')}</p>
        <label className="pay-label" htmlFor="chkReqReason">{t('سبب الإلغاء (اختياري)')}</label>
        <textarea id="chkReqReason" className="pay-input" rows="3" maxLength={200} value={reqReason} onChange={e => setReqReason(e.target.value)} />
        <div className="modal-actions"><button className="btn-cancel" type="button" onClick={() => setAskReq(false)}>{t('تراجع')}</button><button className="btn-confirm" type="button" disabled={reqBusy} onClick={sendCancelRequest}>{t('ابعت الطلب')}</button></div></div></div>
      <div className={'modal-overlay' + (ask ? ' open' : '')}><div className="modal" role="dialog" aria-modal="true"><h3>{t('إلغاء الحجز؟')}</h3><p className="hint">{EN ? 'The slot will be released. Cancelling ' + CONFIG.cancelHoursBefore + ' hours or more before the slot gets a full refund; later than that gets no refund.' : 'سيتم تحرير الموعد. الإلغاء قبل الموعد بـ ' + CONFIG.cancelHoursBefore + ' ساعة أو أكثر: استرداد كامل. أقل من كده: بدون استرداد.'}</p>
        <div className="modal-actions"><button className="btn-cancel" type="button" onClick={() => setAsk(false)}>{t('تراجع')}</button><button className="btn-confirm" type="button" onClick={cancelBooking}>{t('نعم، ألغِ الحجز')}</button></div></div></div>
    </>
  );
}
