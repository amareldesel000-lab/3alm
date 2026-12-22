import { useEffect, useState } from 'react';
import { api } from '../services/api';
import { useI18n } from '../context/I18nContext';
import { useUI } from '../context/UIContext';

/* إعدادات الدفع لهذا الملعب: الدفع بالبطاقة (Paymob) فقط — تشغيله أو إيقافه.
   تشغيله: اللاعب يدفع بالبطاقة قبل تأكيد الحجز، والحجز ما بيتأكدش غير بعد ما البوابة تأكد الدفع.
   إيقافه: الحجز يتأكد فورًا ويدفع اللاعب في الملعب. */
export default function PaySettings({ s, base, onSaved }) {
  const { t } = useI18n(), { toast } = useUI();
  const ps = s.paySettings, init = () => ({ pm: ps.paymob.on });
  const [f, setF] = useState(init), [err, setErr] = useState({}), [busy, setBusy] = useState(false);
  useEffect(() => { setF(init()); setErr({}); }, [s.id, s.paySettings]); // eslint-disable-line
  async function save(e) {
    e.preventDefault(); if (busy) return; setBusy(true); setErr({});
    try { const r = await api('PUT', base, { paymob: { on: f.pm } }); onSaved(r.stadium); toast('تم حفظ إعدادات الدفع'); }
    catch (x) { setErr({ [x.field || 'all']: x.message }); }
    setBusy(false);
  }
  return (
    <form onSubmit={save} noValidate>
      <h2>{t('إعدادات الدفع')}</h2>
      <p className="hint" style={{ marginBottom: '14px' }}>{t(f.pm ? 'اللاعب هيدفع بالبطاقة قبل تأكيد الحجز، والحجز ما بيتأكدش غير بعد ما البوابة تأكد الدفع.' : 'الدفع الإلكتروني مقفول لهذا الملعب: الحجز يتأكد فورًا ويدفع اللاعب في الملعب.')}</p>
      <div className="payset-card"><h4><i className="fa-regular fa-credit-card"></i> {t('بطاقة / محفظة (Paymob)')}</h4>
        {ps.paymob.available
          ? <label className="payset-on"><input type="checkbox" checked={f.pm} onChange={e => setF({ ...f, pm: e.target.checked })} /> {t('تفعيل الدفع بالبطاقة (Paymob) لهذا الملعب')}</label>
          : <p className="hint">{t('الدفع بالبطاقة غير مفعّل على الخادم (PAYMENTS_ENABLED). يفعّله مدير المنصة من إعدادات الاستضافة.')}</p>}
        <p className="hint" style={{ marginTop: '10px' }}>{t('الفلوس بتتحصّل من البطاقة مباشرة على حساب المنصة، واللاعب بياخد إيصال Paymob. مفيش تحويل يدوي ولا صورة إيصال.')}</p>
      </div>
      {err.all && <div className="field-error" role="alert">{t(err.all)}</div>}
      <button className="btn-primary" type="submit" disabled={busy} style={{ marginTop: '14px' }}>{t('حفظ إعدادات الدفع')}</button>
    </form>
  );
}
