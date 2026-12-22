/* خطتي — بطاقة خطط صاحب الملعب: Premium (500 جنيه / 90 يوم، بدون عمولة) و Pay As You Go (عمولة 10%).
   كل الأرقام من الخادم (/api/owner/plan)؛ الصفحة بتعرض بس ومش بتقرر أي مبلغ أو حالة.
   الدفع: بالبطاقة عبر Paymob زي الحجوزات، والتأكيد بييجي من الخادم بعد التحقق من البوابة.
   لو البوابة مش متظبطة على الخادم، الصفحة بتقول كده بوضوح بدل ما تعرض زر ميت، وطلب صاحب الملعب بيفضل مسجّلًا
   عشان الإدارة تفعّله يدويًا لو الفلوس وصلت بطريق تاني. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../services/api';
import { useI18n } from '../context/I18nContext';
import { useUI } from '../context/UIContext';
import { useDialog } from '../context/DialogContext';
import { money } from '../utils/format';

const ROW_STATE = { owed: ['pending', 'مستحقة'], settled: ['confirmed', 'تمت تسويتها'] };

export default function OwnerPlan() {
  const { t, dateTime } = useI18n(), { toast } = useUI(), { confirm } = useDialog();
  const [d, setD] = useState(null), [busy, setBusy] = useState(''), [err, setErr] = useState('');
  const [params, setParams] = useSearchParams();
  const planPay = params.get('planpay');
  const checked = useRef('');

  const load = useCallback(async () => { try { setD(await api('GET', '/api/owner/plan')); setErr(''); } catch (e) { setErr(e.message); } }, []);
  useEffect(() => { load(); }, [load]);

  /* رجوع من Paymob: نسأل الخادم عن حالة الدفعة (الخادم هو اللي يسأل البوابة ويتحقق) وبعدين نعرض الحالة */
  useEffect(() => {
    if (!planPay || checked.current === planPay) return;
    checked.current = planPay;
    let alive = true;
    (async () => {
      for (let i = 0; i < 6 && alive; i++) {
        try {
          const st = await api('POST', '/api/owner/plan/payments/' + encodeURIComponent(planPay) + '/refresh', {});
          if (alive) setD(st);
          if (st && st.premium && st.premium.active) break;
        } catch (e) { if (alive) setErr(e.message); break; }
        await new Promise(r => setTimeout(r, 2500));
      }
      if (alive) { const n = new URLSearchParams(params); n.delete('planpay'); setParams(n, { replace: true }); }
    })();
    return () => { alive = false; };
  }, [planPay]); // eslint-disable-line

  const act = async (key, fn) => {
    if (busy) return; setBusy(key); setErr('');
    try { const r = await fn(); if (r && r.plan) setD(r); await load(); }
    catch (e) { setErr(e.message); await load(); }
    setBusy('');
  };
  const choose = plan => act('choose-' + plan, async () => {
    if (plan === 'payg' && d && d.premium && d.premium.active) {
      if (!(await confirm('هترجع Pay As You Go: عمولة 10% على كل حجز مؤهل. الاشتراك المدفوع هيفضل ساري لحد نهايته. تكمل؟', { title: 'الرجوع لـ Pay As You Go', okLabel: 'رجوع' }))) return null;
    }
    return api('POST', '/api/owner/plan/choose', { plan });
  });
  /* فتح صفحة Paymob: المبلغ من الخادم، وصفحة البطاقة على موقع البوابة */
  const pay = () => act('pay', async () => {
    const r = await api('POST', '/api/owner/plan/checkout', {});
    if (r && r.checkoutUrl) window.location.assign(r.checkoutUrl);
    return r;
  });
  const cancelReq = () => act('cancel', async () => {
    if (!(await confirm('إلغاء طلب الاشتراك؟', { title: 'إلغاء الطلب', okLabel: 'إلغاء الطلب', tone: 'danger' }))) return null;
    return api('POST', '/api/owner/plan/cancel', {});
  });

  if (!d) return <div className="panel" id="ownPlan"><h2>{t('خطتي')}</h2>{err ? <p className="hint warn">{t(err)}</p> : <p className="hint">{t('جاري التحميل...')}</p>}</div>;

  const pr = d.plans.premium, pg = d.plans.payg, pm = d.premium || {}, sub = d.subscription, last = d.lastSubscription;
  const comm = d.commission || { rows: [], periods: [] }, gateway = d.payment || { available: false };
  const isPremium = d.plan === 'premium', sp = sub && sub.payment;

  return (
    <div className="panel" id="ownPlan">
      <h2><i className="fa-solid fa-crown"></i> {t('خطتي')}</h2>
      <p className="hint" style={{ marginBottom: '14px' }}>{t('اختار الخطة اللي تناسب شغلك. تقدر تغيّرها في أي وقت.')}</p>

      <div className="plan-grid" id="planCards">
        <div className={'plan-card' + (isPremium ? ' on' : '')} data-plan="premium">
          <h3>Premium</h3>
          <div className="plan-price">{money(pr.price)} <small>{t('كل ' + pr.days + ' يوم')}</small></div>
          <ul className="plan-list">
            <li>{t('بدون أي عمولة على الحجوزات المؤهلة')}</li>
            <li>{t('فترة 90 يوم تبدأ من يوم الدفع')}</li>
            <li>{t('التجديد بيبدأ بعد نهاية الفترة الحالية')}</li>
          </ul>
          {pm.active && <p className="hint" data-plan-end={pm.endsAt}>{t('ساري حتى')} {dateTime(pm.endsAt)} — {t('فاضل ' + pm.daysLeft + ' يوم')}</p>}
          {!pm.active && pm.endsAt && <p className="hint">{t('آخر فترة انتهت في')} {dateTime(pm.endsAt)}</p>}
          {sub
            ? <span className="status done">{t('طلبك مسجّل')}</span>
            : <button type="button" className="btn-primary btn-small" disabled={!!busy} onClick={() => choose('premium')}>{t(isPremium ? 'تجديد الاشتراك' : 'اشترك في Premium')}</button>}
        </div>

        <div className={'plan-card' + (!isPremium ? ' on' : '')} data-plan="payg">
          <h3>Pay As You Go</h3>
          <div className="plan-price">{pg.rate}% <small>{t('عمولة على كل حجز مؤهل')}</small></div>
          <ul className="plan-list">
            <li>{t('بدون اشتراك دوري ولا مبلغ مقدم')}</li>
            <li>{t('بتدفع عمولة بس على الحجوزات اللي اتدفعت وخلص موعدها')}</li>
            <li>{t('الحجز الملغي أو المتردّد عليه مش عليه عمولة')}</li>
          </ul>
          {!isPremium
            ? <span className="status confirmed">{t('خطتك الحالية')}</span>
            : <button type="button" className="btn-secondary btn-small" disabled={!!busy} onClick={() => choose('payg')}>{t('الرجوع لـ Pay As You Go')}</button>}
        </div>
      </div>

      {err && <div className="field-error" role="alert" style={{ marginTop: '12px' }}>{t(err)}</div>}
      {last && last.status === 'rejected' && <p className="hint warn" style={{ marginTop: '12px' }}>{t('تم رفض طلب الاشتراك')}: {last.rejectReason || '—'}</p>}

      {sub && <>
        <h3 style={{ margin: '22px 0 8px', fontSize: '1rem' }}>{t('طلب اشتراك Premium')}</h3>
        <div className="pay-dest" style={{ marginBottom: '12px' }}>
          <div className="pay-row"><span>{t('المبلغ')}</span><b className="mono">{money(sub.amount)}</b></div>
        </div>
        {sub.status === 'submitted'
          ? <div>
            {/* صف قديم أُرسل بالتحويل اليدوي قبل إقفال الوسائل: بيفضل معروضًا لحد ما الإدارة تقرر */}
            <p className="hint">{t('وصلت بيانات التحويل. بانتظار تأكيد الإدارة، وأول ما تتأكد الفترة تبدأ.')}</p>
            <dl className="pay-dl pay-mini">
              <dt>{t('وسيلة الدفع')}</dt><dd>{t(sub.methodLabel)}</dd>
              <dt>{t('رقم العملية')}</dt><dd><code className="pay-ref" data-no-i18n>{sub.reference}</code></dd>
              <dt>{t('إيصال')}</dt><dd>{sub.hasReceipt ? <a href="/api/owner/plan/receipt" target="_blank" rel="noreferrer">{t('عرض الصورة')}</a> : '—'}</dd>
            </dl>
            <button type="button" className="pay-link" disabled={!!busy} onClick={cancelReq}>{t('إلغاء الطلب')}</button>
          </div>
          : gateway.available
            ? <div>
              {sp && sp.status === 'failed' && <div className="hint warn pay-test" role="alert"><i className="fa-solid fa-circle-exclamation"></i> {t('محاولة الدفع الأخيرة ما نجحتش. تقدر تحاول تاني.')}</div>}
              <p className="hint" style={{ marginBottom: '10px' }}>{t('الدفع بالبطاقة على صفحة Paymob الآمنة. الاشتراك بيتفعّل أوتوماتيك أول ما الدفع يتأكد.')}</p>
              <button className="btn-primary btn-block pay-btn" type="button" id="planPay" disabled={!!busy} aria-busy={busy === 'pay'} onClick={pay}>
                {busy === 'pay' ? <><span className="pay-spinner sm" aria-hidden="true"></span>{t('جاري تحويلك لصفحة الدفع...')}</> : <><i className="fa-solid fa-lock"></i>{' '}{t('ادفع الآن')} · {money(sub.amount)}</>}</button>
              <p className="hint pay-secure"><i className="fa-solid fa-shield-halved"></i> {t('لا نطّلع على بيانات بطاقتك ولا نحفظها.')}</p>
              <button type="button" className="pay-link" disabled={!!busy} onClick={cancelReq}>{t('إلغاء الطلب')}</button>
            </div>
            : <div>
              {/* مفيش زر ميت: نقول الحقيقة، والطلب يفضل مسجّلًا لحد ما الإدارة تفعّله */}
              <div className="hint warn pay-test" id="planPayUnavailable"><i className="fa-solid fa-circle-info"></i> {t('الدفع بالبطاقة غير متاح حاليًا. طلبك محفوظ، والإدارة هتفعّل الاشتراك يدويًا أول ما تستلم المبلغ.')}</div>
              <button type="button" className="pay-link" disabled={!!busy} onClick={cancelReq}>{t('إلغاء الطلب')}</button>
            </div>}
      </>}

      {(!isPremium || comm.rows.length > 0) && <>
        <h3 style={{ margin: '22px 0 8px', fontSize: '1rem' }}>{t('عمولتي')}</h3>
        <div className="admin-grid" id="commKpis">
          <div className="kpi"><div className="kv">{money(comm.owed || 0)}</div><div className="kl">{t('عمولة مستحقة')}</div></div>
          <div className="kpi"><div className="kv">{money((comm.thisPeriod && comm.thisPeriod.owedCents ? comm.thisPeriod.owedCents : 0) / 100)}</div><div className="kl">{t('عمولة الشهر الحالي')}</div></div>
          <div className="kpi"><div className="kv">{money(comm.settled || 0)}</div><div className="kl">{t('اتسوّت خلاص')}</div></div>
        </div>
        <p className="hint" style={{ margin: '10px 0' }}>{t('العمولة 10% على كل حجز مؤهل: مؤكد، خلص موعده، واتدفع فعليًا. الحجز الملغي أو غير المدفوع مش عليه عمولة، والحجز جوّه فترة Premium معفى.')}</p>
        <div className="table-wrap" id="commRows">
          {comm.rows.length
            ? <table className="bookings-table"><thead><tr>{['التاريخ', 'الملعب', 'قيمة الحجز', 'العمولة', 'الحالة'].map(h => <th key={h}>{t(h)}</th>)}</tr></thead><tbody>
              {comm.rows.map(r => <tr key={r.id}>
                <td data-label={t('التاريخ')}>{dateTime(r.slotAt)}</td>
                <td data-label={t('الملعب')} data-no-i18n>{r.stadiumName}</td>
                <td data-label={t('قيمة الحجز')}>{money(r.bookingPrice)}</td>
                <td data-label={t('العمولة')}>{money(r.amount)}</td>
                <td data-label={t('الحالة')}><span className={'status ' + (ROW_STATE[r.status] || ROW_STATE.owed)[0]}>{t((ROW_STATE[r.status] || ROW_STATE.owed)[1])}</span></td>
              </tr>)}
            </tbody></table>
            : <p className="hint">{t('مفيش عمولات لسه. أول حجز مؤهل يخلص موعده هيتسجل هنا.')}</p>}
        </div>
      </>}
    </div>
  );
}
