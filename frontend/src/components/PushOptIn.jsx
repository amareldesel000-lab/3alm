/* زر تفعيل إشعارات المتصفح — بيظهر بس على الأجهزة اللي تقدر تستقبل إشعارات،
   وبيختفي خالص على الأجهزة اللي مفيش أمل (متصفح قديم أو آيفون غير مثبّت).
   variant="panel": بلوك كامل في صفحة «حسابي».
   variant="compact": سطر صغير في صفحة «الإشعارات» — يظهر بس لو الإشعارات متاحة ولسه مش مفعّلة. */
import { useCallback, useEffect, useState } from 'react';
import { useI18n } from '../context/I18nContext';
import { useUI } from '../context/UIContext';
import { support, state as readState, enable, disable, sync, sendTest } from '../services/push';

export default function PushOptIn({ variant = 'panel' }) {
  const { t } = useI18n(), { toast } = useUI();
  const [st, setSt] = useState({ status: 'loading' });
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');

  const refresh = useCallback(async () => { setSt(await readState()); }, []);
  useEffect(() => {
    let alive = true;
    (async () => { const s = await readState(); if (alive) setSt(s); if (s.status === 'subscribed') sync(); })();
    return () => { alive = false; };
  }, []);

  const turnOn = async () => {
    setBusy(true); setNote('');
    try { await enable(); await refresh(); toast('تم تفعيل الإشعارات على الجهاز ده'); }
    catch (e) { setNote(e.message || 'تعذّر تفعيل الإشعارات'); }
    finally { setBusy(false); }
  };
  const turnOff = async () => {
    setBusy(true); setNote('');
    try { await disable(); await refresh(); toast('تم إيقاف الإشعارات على الجهاز ده'); }
    catch (e) { setNote(e.message || 'تعذّر إيقاف الإشعارات'); }
    finally { setBusy(false); }
  };
  const tryIt = async () => {
    setBusy(true); setNote('');
    try { const r = await sendTest(); toast(r.sent > 0 ? 'اتبعتت التجربة، شوف الإشعار' : 'الخادم بعت بس الجهاز مردّش — جرّب تقفل المتصفح وتفتحه'); }
    catch (e) { setNote(e.message || 'تعذّر إرسال التجربة'); }
    finally { setBusy(false); }
  };

  if (st.status === 'loading') return null;
  if (st.status === 'unsupported') return null;                 // مفيش دعم: مفيش أي حاجة تظهر
  if (variant === 'compact' && st.status !== 'available') return null;

  const why = st.status === 'denied'
    ? 'المتصفح رافض إشعارات الموقع ده. افتح إعدادات الموقع من أيقونة القفل جنب العنوان، سمّح بالإشعارات، وبعدين جرّب تاني.'
    : st.reason === 'ios-install'
      ? 'على الآيفون الإشعارات بتشتغل بعد ما تضيف الموقع للشاشة الرئيسية: من سفاري دوس «مشاركة» ثم «إضافة إلى الشاشة الرئيسية»، وافتحه من الأيقونة اللي اتضافت.'
      : '';

  if (variant === 'compact') {
    return (
      <div className="panel" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
        <p className="hint" style={{ margin: 0 }}>{t('عايز الإشعارات توصلك على موبايلك حتى لو الموقع مقفول؟')}</p>
        <button type="button" className="btn-secondary btn-small" onClick={turnOn} disabled={busy}>{busy ? t('جارٍ التفعيل…') : t('تفعيل إشعارات الموبايل')}</button>
      </div>
    );
  }

  return (
    <div className="panel" id="pushPanel">
      <h2>{t('إشعارات الموبايل')}</h2>
      <p className="hint">
        {t('خلي عالم الشباب يبعتلك إشعار على موبايلك أو الكمبيوتر أول ما يحصل حاجة في حجزك: تأكيد الحجز، استلام الدفع، رد صاحب الملعب على طلب الإلغاء، وتذكير قبل المباراة. الإشعار بيوصل حتى لو الموقع مقفول.')}
      </p>
      {st.status === 'subscribed'
        ? <>
          <p className="hint" style={{ color: 'var(--green, #00e676)' }}>✓ {t('الإشعارات مفعّلة على الجهاز ده.')}</p>
          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
            <button type="button" className="btn-secondary btn-small" onClick={tryIt} disabled={busy}>{t('ابعت تجربة')}</button>
            <button type="button" className="btn-danger btn-small" onClick={turnOff} disabled={busy}>{t('إيقاف الإشعارات على الجهاز ده')}</button>
          </div>
        </>
        : <>
          {why && <p className="hint">{t(why)}</p>}
          {st.status !== 'denied' && <button type="button" className="btn-primary" onClick={turnOn} disabled={busy}>{busy ? t('جارٍ التفعيل…') : t('تفعيل الإشعارات')}</button>}
        </>}
      {note && <p className="hint" style={{ color: 'var(--red, #ff5252)', marginTop: '10px' }}>{t(note)}</p>}
      <p className="hint" style={{ marginTop: '12px', opacity: '.75' }}>
        {t('آيفون: الإشعارات بتشتغل بس بعد تثبيت الموقع على الشاشة الرئيسية — مش في تاب سفاري العادي.')}
      </p>
    </div>
  );
}
