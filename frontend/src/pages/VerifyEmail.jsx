import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useI18n } from '../context/I18nContext';
import { useStore } from '../context/StoreContext';

/* رابط تأكيد البريد من الرسالة: يفتح الصفحة ثم يؤكد الرمز مرة واحدة. */
export default function VerifyEmail() {
  const { t } = useI18n();
  const store = useStore();
  const { token } = useParams();
  const navigate = useNavigate();
  const [st, setSt] = useState({ state: 'loading' });

  useEffect(() => {
    let alive = true, t;
    store.verifyEmail(token)
      .then(r => {
        if (!alive) return;
        setSt({ state: 'ok', loggedIn: !!(r && r.loggedIn) });
        if (r && r.loggedIn) t = setTimeout(() => navigate('/', { replace: true }), 2400);   // التأكيد بيدخّله حسابك على طول
      })
      .catch(e => { if (alive) setSt({ state: 'err', msg: e.message }); });
    return () => { alive = false; clearTimeout(t); };
  }, [token]); // eslint-disable-line

  return (
    <div className="page-wrap narrow">
      <div className="panel">
        <p className="section-label">Account</p><h1 className="section-title" style={{ marginBottom: '20px' }}>{t('تأكيد البريد الإلكتروني')}</h1>
        {st.state === 'loading' && <p className="hint">{t('جارٍ التحقق من الرابط...')}</p>}
        {st.state === 'ok' && (
          <div className="form-stack">
            <div className="form-msg show ok" role="status">{st.loggedIn ? t('تم تأكيد بريدك الإلكتروني ودخلت حسابك. جارٍ التحويل...') : t('تم تأكيد بريدك الإلكتروني بنجاح. شكرًا لك.')}</div>
            <Link className="btn-primary btn-block" to={st.loggedIn ? '/' : '/login'} style={{ textAlign: 'center' }}>{st.loggedIn ? t('ادخل الموقع الآن') : t('تسجيل الدخول')}</Link>
          </div>
        )}
        {st.state === 'err' && (
          <div className="form-stack">
            <div className="form-msg show err" role="alert">{t(st.msg)}</div>
            <Link className="btn-primary btn-block" to={store.me ? '/profile' : '/login'} style={{ textAlign: 'center' }}>{store.me ? t('اطلب رسالة جديدة من حسابك') : t('تسجيل الدخول')}</Link>
          </div>
        )}
      </div>
    </div>
  );
}
