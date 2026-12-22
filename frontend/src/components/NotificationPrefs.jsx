/* تفضيلات الإشعارات: المستخدم بيختار يستقبل إيه. التغيير بيتحفظ فورًا على الخادم.
   إشعارات الأمان والحساب (تأكيد البريد، كلمة السر) مش ضمن الفئات دي — بتوصل دايمًا. */
import { useCallback, useEffect, useState } from 'react';
import { api } from '../services/api';
import { useI18n } from '../context/I18nContext';
import { useUI } from '../context/UIContext';

const CATS = [
  ['booking', 'الحجوزات والدفع', 'تأكيد الحجز، الإلغاء، ونتيجة الدفع.'],
  ['reminder', 'التذكيرات', 'تذكير قبل المباراة بساعة.'],
  ['community', 'المجتمع والمباريات', 'دعوات الفرق، طلبات الانضمام، التحديات، ونتائج المباريات.'],
  ['message', 'الرسايل', 'رسالة جديدة من لاعب أو كابتن فريق.']
];

export default function NotificationPrefs() {
  const { t } = useI18n(), { toast } = useUI();
  const [prefs, setPrefs] = useState(null), [busy, setBusy] = useState('');

  const load = useCallback(async () => {
    try { setPrefs((await api('GET', '/api/notifications/prefs')).prefs); } catch (e) { /* الشاشة تفضل زي ما هي */ }
  }, []);
  useEffect(() => { load(); }, [load]);

  const flip = async key => {
    if (busy || !prefs) return;
    setBusy(key);
    const next = Object.assign({}, prefs, { [key]: !prefs[key] });
    setPrefs(next);                                  // تحديث فوري، والتراجع لو الخادم رفض
    try { const r = await api('POST', '/api/notifications/prefs', { [key]: next[key] }); setPrefs(r.prefs); toast('تم حفظ تفضيلات الإشعارات'); }
    catch (e) { setPrefs(prefs); toast(e.message); }
    setBusy('');
  };

  if (!prefs) return null;
  return (
    <div className="panel" id="notifPrefs">
      <h2><i className="fa-regular fa-bell"></i> {t('تفضيلات الإشعارات')}</h2>
      <p className="hint" style={{ marginBottom: '12px' }}>{t('اختار اللي يوصلك. إشعارات الأمان والحساب بتوصل دايمًا.')}</p>
      <div className="prefs-list">
        {CATS.map(([key, label, hint]) => (
          <label key={key} className="pref-row" data-pref={key}>
            <input type="checkbox" checked={!!prefs[key]} disabled={busy === key} onChange={() => flip(key)} />
            <span>
              <b>{t(label)}</b>
              <small className="hint" style={{ display: 'block' }}>{t(hint)}</small>
            </span>
          </label>
        ))}
      </div>
    </div>
  );
}
