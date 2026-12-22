/* صفحة الفريق: الأعضاء، الانضمام، ولوحة الكابتن (الطلبات، الدعوات، التعديل، الشعار، الأرشفة)،
   ونموذج تحدي فريق تاني، ومنشور «محتاج لاعبين» (3.5.0).
   التحميل بحالة واضحة: هيكل، بيانات، أو رسالة خطأ بزر إعادة محاولة. */
import { useCallback, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../services/api';
import { useI18n } from '../context/I18nContext';
import { useUI } from '../context/UIContext';
import { useLoader } from '../hooks/useLoader';
import Seo from '../components/Seo';
import { SkeletonPage, LoadError } from '../components/Loading';
import { LevelBadge, LEVELS, FORMATS, POSITIONS, labelOf } from '../components/CommunityBits';

/* تصغير الشعار في المتصفح قبل الرفع (نفس فكرة صور الملاعب) */
function shrink(file) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => {
      const img = new Image();
      img.onload = () => {
        const max = 512, scale = Math.min(1, max / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        resolve(c.toDataURL('image/jpeg', 0.85));
      };
      img.onerror = reject; img.src = fr.result;
    };
    fr.onerror = reject; fr.readAsDataURL(file);
  });
}

export default function TeamPage() {
  const { id } = useParams(), { t } = useI18n(), { toast } = useUI();
  const [message, setMessage] = useState(''), [inviteId, setInviteId] = useState('');
  const [ch, setCh] = useState({ toTeamId: '', date: '', hour: 19, note: '' });
  const [edit, setEdit] = useState(null);
  const [need, setNeed] = useState({ position: '', note: '' });   // منشور «محتاج لاعبين»
  const [busy, setBusy] = useState(false);
  const file = useRef(null);

  /* كل بيانات الصفحة في طلب واحد: الفريق، طلبات الانضمام (للكابتن)، الخصوم، سجل التقييم،
     ومنشور الفريق المفتوح «محتاج لاعبين». */
  const load = useCallback(async () => {
    const r = await api('GET', '/api/community/teams/' + id);
    setEdit({ name: r.team.name, description: r.team.description, location: r.team.location, level: r.team.level, format: r.team.format, size: r.team.size });
    const out = { team: r.team, requests: [], opponents: [], hist: null, post: null };
    if (r.team.myRole === 'captain') {
      out.requests = (await api('GET', '/api/community/teams/' + id + '/requests')).requests;
      const mine = (await api('GET', '/api/community/posts/mine')).posts || [];
      out.post = mine.find(x => x.kind === 'players_needed' && x.teamId === r.team.id && x.status === 'open') || null;
    }
    out.opponents = (await api('GET', '/api/community/opponents?format=' + r.team.format)).teams;
    out.hist = await api('GET', '/api/community/teams/' + id + '/ratings');
    return out;
  }, [id]);

  const { status, data, error, reload } = useLoader(load, [id]);
  const team = data && data.team;
  const requests = (data && data.requests) || [], opponents = (data && data.opponents) || [], post = data && data.post, hist = data && data.hist;

  /* كل زر بيعمل طلب بيتقفل وهو شغال: نقرة مزدوجة ما تعملش طلبين */
  const act = async (fn, okMsg) => {
    if (busy) return;
    setBusy(true);
    try { await fn(); toast(t(okMsg)); await reload(); }
    catch (e) { toast(e.message); }
    finally { setBusy(false); }
  };

  if (status === 'error') return <LoadError error={error} onRetry={reload} backTo="/community" backLabel="رجوع للمجتمع" />;
  if (!team) return <SkeletonPage rows={4} />;

  const captain = team.myRole === 'captain';
  const member = !!team.myRole;

  const createNeed = async e => {
    e.preventDefault();
    await act(() => api('POST', '/api/community/posts', {
      kind: 'players_needed', teamId: team.id, format: team.format, location: team.location,
      position: need.position || null, note: need.note
    }), 'تم النشر');
    setNeed({ position: '', note: '' });
  };

  return (
    <>
      <Seo title={team.name} canonical={'/community/teams/' + team.id} robots="noindex,nofollow" />
      <div className="page-wrap">
        <div className="panel" style={{ padding: '18px', display: 'flex', gap: '14px', alignItems: 'center', flexWrap: 'wrap' }}>
          {team.logo ? <img src={'/' + team.logo} alt="" width="64" height="64" style={{ borderRadius: '12px', objectFit: 'cover' }} />
            : <div className="acct-avatar" style={{ width: 64, height: 64, fontSize: '1.4rem' }}><i className="fa-solid fa-shield-halved"></i></div>}
          <div style={{ flex: 1, minWidth: '200px' }}>
            <h1 style={{ fontSize: '1.3rem' }} data-no-i18n>{team.name}</h1>
            <div className="hint">{t(labelOf(FORMATS, team.format))} · {t(labelOf(LEVELS, team.level))} · {team.rating} {t('نقطة')} · {team.ratedMatches} {t('مباراة محسوبة')}</div>
            <div className="hint"><i className="fa-solid fa-location-dot"></i> {team.location || '—'} · {t('الأعضاء')}: {team.members.length}/{team.size}</div>
          </div>
          <LevelBadge level={team.level} />
        </div>

        {team.description && <p className="hint" style={{ margin: '10px 2px' }} data-no-i18n>{team.description}</p>}

        {!member && <section className="panel" style={{ padding: '16px', marginTop: '12px' }}>
          <h2 style={{ fontSize: '1rem', marginBottom: '8px' }}>{t('انضم للفريق')}</h2>
          {team.myRequest ? <p className="hint">{t(team.myRequest.initiatedBy === 'team' ? 'الفريق دعاك، شوف الدعوة في صفحتك.' : 'طلبك بانتظار رد الكابتن.')}</p>
            : <>
              <div className="form-group"><label>{t('رسالة للكابتن')}</label><input value={message} onChange={e => setMessage(e.target.value)} maxLength="400" /></div>
              <button className="btn-primary" onClick={() => act(() => api('POST', '/api/community/teams/' + team.id + '/requests', { message }), 'تم إرسال الطلب')} disabled={busy} aria-busy={busy}>{t('ابعت طلب انضمام')}</button>
            </>}
        </section>}

        <section className="panel" style={{ padding: '16px', marginTop: '12px' }}>
          <h2 style={{ fontSize: '1rem', marginBottom: '8px' }}>{t('الأعضاء')}</h2>
          <div className="table-wrap"><table className="bookings-table"><thead><tr>
            <th>{t('الاسم')}</th><th>{t('الدور')}</th><th>{t('المركز')}</th><th></th>
          </tr></thead><tbody>
            {team.members.map(m => (
              <tr key={m.userId}>
                <td data-label={t('الاسم')} data-no-i18n>{m.name}</td>
                <td data-label={t('الدور')}>{t(m.role === 'captain' ? 'كابتن' : 'لاعب')}</td>
                <td data-label={t('المركز')}>{t(labelOf(POSITIONS, m.position))}</td>
                <td className="row-actions">
                  {captain && m.role !== 'captain' && <button className="btn-small btn-danger" disabled={busy} onClick={() => act(() => api('DELETE', '/api/community/teams/' + team.id + '/members/' + m.userId), 'تم')}>{t('إخراج')}</button>}
                  {captain && m.role !== 'captain' && <Link className="btn-small btn-view" to={'/community/players/' + m.userId}>{t('الملف')}</Link>}
                </td>
              </tr>
            ))}
          </tbody></table></div>
          {member && !captain && <button className="btn-secondary" style={{ marginTop: '10px' }} disabled={busy} onClick={() => act(() => api('POST', '/api/community/teams/' + team.id + '/leave'), 'تم')}>{t('اسيب الفريق')}</button>}
        </section>

        {captain && <>
          <section className="panel" style={{ padding: '16px', marginTop: '12px' }}>
            <h2 style={{ fontSize: '1rem', marginBottom: '8px' }}>{t('محتاج لاعبين')}</h2>
            {post ? <>
              <p className="hint">{t('منشورك مفتوح')} · {t('محتاج لاعبين')}{post.position ? ' · ' + t(labelOf(POSITIONS, post.position)) : ''}{post.note ? ' · ' + post.note : ''}</p>
              <div className="post-actions">
                <Link className="btn-small btn-view" to="/community?tab=posts">{t('شوفه في المنشورات')}</Link>
                <button className="btn-small btn-secondary" disabled={busy} onClick={() => act(() => api('POST', '/api/community/posts/' + post.id + '/close'), 'تم')}>{t('إغلاق المنشور')}</button>
              </div>
            </> : <>
              <p className="hint">{t('انشر إن فريقك محتاج لاعبين، واللاعبين هيتقدموا من صفحة المنشورات.')}</p>
              <form onSubmit={createNeed} className="form-grid">
                <div className="form-group"><label>{t('المركز المطلوب')}</label>
                  <select value={need.position} onChange={e => setNeed({ ...need, position: e.target.value })}>
                    <option value="">{t('أي مركز')}</option>
                    {POSITIONS.map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}
                  </select></div>
                <div className="form-group"><label>{t('ملاحظة')}</label><input value={need.note} onChange={e => setNeed({ ...need, note: e.target.value })} maxLength="600" placeholder={t('اكتب ملاحظة قصيرة')} /></div>
                <div className="form-group" style={{ alignSelf: 'end' }}><button className="btn-primary" type="submit" disabled={busy} aria-busy={busy}>{t('انشر «محتاج لاعبين»')}</button></div>
              </form>
            </>}
          </section>

          <section className="panel" style={{ padding: '16px', marginTop: '12px' }}>
            <h2 style={{ fontSize: '1rem', marginBottom: '8px' }}>{t('طلبات الانضمام')}</h2>
            {requests.length === 0 ? <p className="hint">{t('مفيش طلبات.')}</p> : requests.map(r => (
              <div key={r.id} className="notif-item" style={{ display: 'flex', justifyContent: 'space-between', gap: '10px', alignItems: 'center' }}>
                <span><b data-no-i18n>{r.name}</b> <span className="hint" data-no-i18n>{r.message}</span></span>
                <span>
                  <button className="btn-small btn-primary" disabled={busy} onClick={() => act(() => api('POST', '/api/community/requests/' + r.id + '/decide', { approve: true }), 'تم')}>{t('قبول')}</button>{' '}
                  <button className="btn-small btn-danger" disabled={busy} onClick={() => act(() => api('POST', '/api/community/requests/' + r.id + '/decide', { approve: false }), 'تم')}>{t('رفض')}</button>
                </span>
              </div>
            ))}
            <div className="form-group" style={{ marginTop: '12px' }}><label>{t('دعوة لاعب برقم حسابه')}</label>
              <div style={{ display: 'flex', gap: '8px' }}>
                <input value={inviteId} onChange={e => setInviteId(e.target.value)} inputMode="numeric" placeholder="123" />
                <button className="btn-secondary" style={{ whiteSpace: 'nowrap' }} disabled={busy} onClick={() => act(() => api('POST', '/api/community/teams/' + team.id + '/invites', { userId: +inviteId }), 'تم إرسال الدعوة')}>{t('دعوة')}</button>
              </div></div>
          </section>

          <section className="panel" style={{ padding: '16px', marginTop: '12px' }}>
            <h2 style={{ fontSize: '1rem', marginBottom: '8px' }}>{t('تحدي فريق')}</h2>
            {opponents.length === 0 ? <p className="hint">{t('مفيش فرق متاحة بنفس الصيغة.')}</p> : <>
              <div className="form-grid">
                <div className="form-group"><label>{t('الفريق الخصم')}</label>
                  <select value={ch.toTeamId} onChange={e => setCh({ ...ch, toTeamId: e.target.value })}>
                    <option value="">{t('اختار')}</option>
                    {opponents.map(o => <option key={o.id} value={o.id}>{o.name} ({o.rating})</option>)}
                  </select></div>
                <div className="form-group"><label>{t('التاريخ')}</label><input type="date" value={ch.date} onChange={e => setCh({ ...ch, date: e.target.value })} /></div>
                <div className="form-group"><label>{t('الساعة')}</label>
                  <select value={ch.hour} onChange={e => setCh({ ...ch, hour: +e.target.value })}>{Array.from({ length: 16 }, (_, i) => i + 8).map(h => <option key={h} value={h}>{h}:00</option>)}</select></div>
                <div className="form-group"><label>{t('ملاحظة')}</label><input value={ch.note} onChange={e => setCh({ ...ch, note: e.target.value })} maxLength="400" /></div>
              </div>
              <button className="btn-primary" disabled={busy} aria-busy={busy} onClick={() => act(() => api('POST', '/api/community/challenges', { fromTeamId: team.id, toTeamId: ch.toTeamId, format: team.format, date: ch.date, hour: ch.hour, note: ch.note }), 'تم إرسال التحدي')}>{t('ابعت التحدي')}</button>
            </>}
          </section>

          <section className="panel" style={{ padding: '16px', marginTop: '12px' }}>
            <h2 style={{ fontSize: '1rem', marginBottom: '8px' }}>{t('إعدادات الفريق')}</h2>
            <div className="form-grid">
              <div className="form-group"><label>{t('اسم الفريق')}</label><input value={edit.name} onChange={e => setEdit({ ...edit, name: e.target.value })} maxLength="40" /></div>
              <div className="form-group"><label>{t('المنطقة')}</label><input value={edit.location} onChange={e => setEdit({ ...edit, location: e.target.value })} maxLength="160" /></div>
              <div className="form-group"><label>{t('المستوى')}</label><select value={edit.level} onChange={e => setEdit({ ...edit, level: e.target.value })}>{LEVELS.map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</select></div>
              <div className="form-group"><label>{t('الصيغة')}</label><select value={edit.format} onChange={e => setEdit({ ...edit, format: e.target.value })}>{FORMATS.map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</select></div>
              <div className="form-group"><label>{t('عدد اللاعبين')}</label><input type="number" min="5" max="16" value={edit.size} onChange={e => setEdit({ ...edit, size: +e.target.value })} /></div>
            </div>
            <div className="form-group"><label>{t('نبذة')}</label><textarea rows="2" value={edit.description} onChange={e => setEdit({ ...edit, description: e.target.value })} maxLength="600" /></div>
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              <button className="btn-primary" disabled={busy} aria-busy={busy} onClick={() => act(() => api('PUT', '/api/community/teams/' + team.id, edit), 'تم الحفظ')}>{t('حفظ')}</button>
              <input ref={file} type="file" accept="image/*" style={{ display: 'none' }} onChange={async e => {
                const f = e.target.files && e.target.files[0]; if (!f) return;
                try { const dataUrl = await shrink(f); await act(() => api('POST', '/api/community/teams/' + team.id + '/logo', { dataUrl }), 'تم رفع الشعار'); }
                catch (err) { toast(err.message); }
              }} />
              <button className="btn-secondary" disabled={busy} onClick={() => file.current && file.current.click()}>{t('تغيير الشعار')}</button>
              <button className="btn-danger" disabled={busy} onClick={() => { if (window.confirm(t('أرشفة الفريق؟ التاريخ بيفضل محفوظ.'))) act(() => api('POST', '/api/community/teams/' + team.id + '/archive'), 'تم'); }}>{t('أرشفة الفريق')}</button>
            </div>
          </section>
        </>}

        <section className="panel" style={{ padding: '16px', marginTop: '12px' }}>
          <h2 style={{ fontSize: '1rem', marginBottom: '8px' }}>{t('سجل التقييم')}</h2>
          {!hist || hist.ratings.length === 0 ? <p className="hint">{t('مفيش مباريات محسوبة لسه.')}</p>
            : <div className="table-wrap"><table className="bookings-table"><thead><tr>
              <th>{t('التاريخ')}</th><th>{t('قبل')}</th><th>{t('بعد')}</th><th>{t('الفرق')}</th><th>{t('تقدير الخصم')}</th>
            </tr></thead><tbody>
              {hist.ratings.map(r => (
                <tr key={r.matchId}>
                  <td data-label={t('التاريخ')}>{r.date} · {r.hour}:00</td>
                  <td data-label={t('قبل')}>{r.before}</td>
                  <td data-label={t('بعد')}>{r.after}</td>
                  <td data-label={t('الفرق')}>{r.delta > 0 ? '+' + r.delta : r.delta}</td>
                  <td data-label={t('تقدير الخصم')}>{r.peerScore == null ? '—' : r.peerScore + '/5'}</td>
                </tr>
              ))}
            </tbody></table></div>}
        </section>
        <p className="hint" style={{ marginTop: '14px' }}><Link to="/community">{t('رجوع للمجتمع')}</Link></p>
      </div>
    </>
  );
}
