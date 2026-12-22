/* ملف لاعب: بياناته وفرقه، وزر يفتح محادثة معاه. مفيش أي بيانات اتصال خاصة.
   3.5.0: التحميل بقى بحالة واضحة — هيكل تحميل، وبعدين بيانات، ولو الطلب فشل
   (لاعب مش موجود، أو الجلسة انتهت) بتظهر رسالة وزر إعادة محاولة بدل ما الصفحة
   تفضل على «جارٍ التحميل…» للأبد. */
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../services/api';
import { useI18n } from '../context/I18nContext';
import { useUI } from '../context/UIContext';
import { useLoader } from '../hooks/useLoader';
import Seo from '../components/Seo';
import { SkeletonPage, LoadError } from '../components/Loading';
import { LevelBadge, POSITIONS, LEVELS, FORMATS, labelOf, daysText, hoursText } from '../components/CommunityBits';

export default function PlayerPage() {
  const { id } = useParams(), { t } = useI18n(), { toast } = useUI(), nav = useNavigate();
  const { status, data, error, reload } = useLoader(() => api('GET', '/api/community/players/' + id), [id]);
  const [busy, setBusy] = useState(false);

  const message = async () => {
    if (busy) return;
    setBusy(true);
    try { const r = await api('POST', '/api/community/conversations', { userId: data.player.userId }); nav('/community/messages?c=' + r.conversation.id); }
    catch (e) { toast(e.message); }
    finally { setBusy(false); }
  };

  if (status === 'error') return <LoadError error={error} onRetry={reload} backTo="/community" backLabel="رجوع للمجتمع" />;
  const p = data && data.player;
  if (!p) return <SkeletonPage rows={3} />;

  return (
    <>
      <Seo title={p.name} canonical={'/community/players/' + p.userId} robots="noindex,nofollow" />
      <div className="page-wrap">
        <div className="panel" style={{ padding: '18px', display: 'flex', gap: '14px', alignItems: 'center', flexWrap: 'wrap' }}>
          {p.avatar ? <img src={'/' + p.avatar} alt="" width="64" height="64" style={{ borderRadius: '50%', objectFit: 'cover' }} />
            : <div className="acct-avatar" style={{ width: 64, height: 64, fontSize: '1.4rem' }}>{p.name.trim().charAt(0)}</div>}
          <div style={{ flex: 1, minWidth: '200px' }}>
            <h1 style={{ fontSize: '1.3rem' }} data-no-i18n>{p.name}</h1>
            <div className="hint">{t(labelOf(POSITIONS, p.position))} · {t(labelOf(LEVELS, p.level))} · {t(labelOf(FORMATS, p.format))}</div>
            <div className="hint"><i className="fa-solid fa-location-dot"></i> {p.location || '—'} · {t('التفرغ')}: {daysText(p.daysMask)} · {hoursText(p.hourFrom, p.hourTo)}</div>
          </div>
          <LevelBadge level={p.level} />
        </div>
        {p.bio && <p className="hint" style={{ margin: '10px 2px' }} data-no-i18n>{p.bio}</p>}
        {p.looking && <p><span className="badge badge-green">{t('بدور على فريق')}</span></p>}
        <section className="panel" style={{ padding: '16px', marginTop: '12px' }}>
          <h2 style={{ fontSize: '1rem', marginBottom: '8px' }}>{t('فرقه')}</h2>
          {p.teams.length === 0 ? <p className="hint">{t('مفيش فرق.')}</p> : p.teams.map(x => (
            <div key={x.id} className="notif-item" style={{ display: 'flex', justifyContent: 'space-between', gap: '10px' }}>
              <span data-no-i18n>{x.name}</span><Link className="btn-small btn-view" to={'/community/teams/' + x.id}>{t('الفريق')}</Link>
            </div>
          ))}
        </section>
        <div style={{ display: 'flex', gap: '8px', marginTop: '12px', flexWrap: 'wrap' }}>
          <button className="btn-primary" onClick={message} disabled={busy} aria-busy={busy}>{t('ابعت رسالة')}</button>
          <Link className="btn-secondary" to="/community">{t('رجوع للمجتمع')}</Link>
        </div>
      </div>
    </>
  );
}
