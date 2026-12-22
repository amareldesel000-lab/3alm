/* ملفي وفريقي: تعديل ملف اللاعب، إنشاء فريق، منشور «بدور على فريق»، الدعوات، ومنشوراتي. */
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../services/api';
import { useI18n } from '../context/I18nContext';
import { useUI } from '../context/UIContext';
import Seo from '../components/Seo';
import { EmptyState } from '../components/FormParts';
import { SkeletonPage, LoadError } from '../components/Loading';
import { AvailabilityPicker, POSITIONS, LEVELS, FORMATS, TeamCard, daysText } from '../components/CommunityBits';

export default function MyCommunity() {
  const { t } = useI18n(), { toast } = useUI();
  const [p, setP] = useState(null), [teams, setTeams] = useState([]), [invites, setInvites] = useState([]), [posts, setPosts] = useState([]);
  const [busy, setBusy] = useState(false), [error, setError] = useState(null);
  const [teamForm, setTeamForm] = useState({ name: '', location: '', level: 'average', format: '7', size: 7 });
  const [postNote, setPostNote] = useState('');

  const load = useCallback(async () => {
    try {
      const [me, mine, myPosts] = await Promise.all([api('GET', '/api/community/me'), api('GET', '/api/community/me/teams'), api('GET', '/api/community/posts/mine')]);
      setP(me.player); setTeams(mine.teams); setInvites(mine.invites); setPosts(myPosts.posts); setError(null);
    } catch (e) { setError(e); toast(e.message); }
  }, [toast]);
  useEffect(() => { load(); }, [load]);

  const save = async patch => {
    setBusy(true);
    try { const r = await api('PUT', '/api/community/me', Object.assign({}, p, patch)); setP(r.player); toast(t('تم الحفظ')); }
    catch (e) { toast(e.message); }
    setBusy(false);
  };
  const decide = async (id, approve) => {
    try { await api('POST', '/api/community/requests/' + id + '/decide', { approve }); await load(); toast(t('تم')); }
    catch (e) { toast(e.message); }
  };
  const createTeam = async e => {
    e.preventDefault();
    try { const r = await api('POST', '/api/community/teams', teamForm); await load(); toast(t('تم إنشاء الفريق')); window.location.assign('/community/teams/' + r.team.id); }
    catch (err) { toast(err.message); }
  };
  const createPost = async e => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      await api('POST', '/api/community/posts', { kind: 'looking_for_team', position: p.position, level: p.level, format: p.format, location: p.location, daysMask: p.daysMask, hourFrom: p.hourFrom, hourTo: p.hourTo, note: postNote });
      setPostNote(''); await load(); toast(t('تم النشر'));
    } catch (err) { toast(err.message); }
    finally { setBusy(false); }
  };
  const closePost = async id => {
    if (busy) return;
    setBusy(true);
    try { await api('POST', '/api/community/posts/' + id + '/close'); await load(); toast(t('تم')); }
    catch (e) { toast(e.message); }
    finally { setBusy(false); }
  };

  if (error && !p) return <LoadError error={error} onRetry={load} backTo="/community" backLabel="رجوع للمجتمع" />;
  if (!p) return <SkeletonPage rows={3} />;
  return (
    <>
      <Seo title={t('ملفي وفريقي')} canonical="/community/me" robots="noindex,nofollow" />
      <div className="page-wrap">
        <h1 style={{ marginBottom: '14px' }}>{t('ملفي وفريقي')}</h1>

        <section className="panel" style={{ padding: '18px', marginBottom: '16px' }}>
          <h2 style={{ fontSize: '1.05rem', marginBottom: '10px' }}>{t('ملف اللاعب')}</h2>
          <div className="form-grid">
            <div className="form-group"><label>{t('المركز')}</label>
              <select value={p.position || ''} onChange={e => save({ position: e.target.value || null })}>
                <option value="">{t('غير محدد')}</option>{POSITIONS.map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</select></div>
            <div className="form-group"><label>{t('المستوى')}</label>
              <select value={p.level} onChange={e => save({ level: e.target.value })}>{LEVELS.map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</select></div>
            <div className="form-group"><label>{t('الصيغة')}</label>
              <select value={p.format} onChange={e => save({ format: e.target.value })}>{FORMATS.map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</select></div>
            <div className="form-group"><label>{t('المنطقة')}</label>
              <input defaultValue={p.location} onBlur={e => save({ location: e.target.value })} placeholder={t('مثال: سوهاج')} /></div>
          </div>
          <AvailabilityPicker daysMask={p.daysMask} hourFrom={p.hourFrom} hourTo={p.hourTo} onChange={patch => save(patch)} />
          <div className="form-group"><label>{t('نبذة')}</label>
            <textarea defaultValue={p.bio} rows="2" onBlur={e => save({ bio: e.target.value })} maxLength="600" /></div>
          <div style={{ display: 'flex', gap: '14px', flexWrap: 'wrap' }}>
            <label className="hint"><input type="checkbox" checked={!!p.looking} onChange={e => save({ looking: e.target.checked })} /> {t('بدور على فريق')}</label>
            <label className="hint"><input type="checkbox" checked={p.visibility === 'public'} onChange={e => save({ visibility: e.target.checked ? 'public' : 'hidden' })} /> {t('ملفي ظاهر للبحث')}</label>
          </div>
          {busy && <div className="hint">{t('جارٍ الحفظ…')}</div>}
          <p className="hint" style={{ marginTop: '8px' }}>{t('التفرغ')}: {daysText(p.daysMask)}</p>
        </section>

        <section className="panel" style={{ padding: '18px', marginBottom: '16px' }}>
          <h2 style={{ fontSize: '1.05rem', marginBottom: '10px' }}>{t('فرقي')}</h2>
          {teams.length === 0 ? <EmptyState msg={t('مفيش فرق لسه.')} /> : <div className="cards-3">{teams.map(x => <TeamCard key={x.id} team={x} extra={<div className="hint">{t(x.myRole === 'captain' ? 'أنت الكابتن' : 'عضو')}</div>} />)}</div>}
          <h3 style={{ fontSize: '.95rem', margin: '14px 0 8px' }}>{t('أنشئ فريق')}</h3>
          <form onSubmit={createTeam} className="form-grid">
            <div className="form-group"><label>{t('اسم الفريق')}</label><input value={teamForm.name} onChange={e => setTeamForm({ ...teamForm, name: e.target.value })} required minLength="3" maxLength="40" /></div>
            <div className="form-group"><label>{t('المنطقة')}</label><input value={teamForm.location} onChange={e => setTeamForm({ ...teamForm, location: e.target.value })} /></div>
            <div className="form-group"><label>{t('المستوى')}</label><select value={teamForm.level} onChange={e => setTeamForm({ ...teamForm, level: e.target.value })}>{LEVELS.map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</select></div>
            <div className="form-group"><label>{t('الصيغة')}</label><select value={teamForm.format} onChange={e => setTeamForm({ ...teamForm, format: e.target.value })}>{FORMATS.map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</select></div>
            <div className="form-group"><label>{t('عدد اللاعبين')}</label><input type="number" min="5" max="16" value={teamForm.size} onChange={e => setTeamForm({ ...teamForm, size: +e.target.value })} /></div>
            <div className="form-group" style={{ alignSelf: 'end' }}><button className="btn-primary" type="submit">{t('إنشاء')}</button></div>
          </form>
        </section>

        <section className="panel" style={{ padding: '18px', marginBottom: '16px' }}>
          <h2 style={{ fontSize: '1.05rem', marginBottom: '10px' }}>{t('دعوات الفرق')}</h2>
          {invites.length === 0 ? <p className="hint">{t('مفيش دعوات.')}</p> : invites.map(i => (
            <div key={i.id} className="notif-item" style={{ display: 'flex', justifyContent: 'space-between', gap: '10px', alignItems: 'center' }}>
              <span data-no-i18n>{i.teamName}</span>
              <span><button className="btn-small btn-primary" onClick={() => decide(i.id, true)}>{t('قبول')}</button>{' '}
                <button className="btn-small btn-danger" onClick={() => decide(i.id, false)}>{t('رفض')}</button></span>
            </div>
          ))}
        </section>

        <section className="panel" style={{ padding: '18px' }}>
          <h2 style={{ fontSize: '1.05rem', marginBottom: '10px' }}>{t('منشوراتي')}</h2>
          {posts.length === 0 ? <p className="hint">{t('مفيش منشورات.')}</p> : posts.map(x => (
            <div key={x.id} className="notif-item" style={{ display: 'flex', justifyContent: 'space-between', gap: '10px', alignItems: 'center' }}>
              <span>{t(x.kind === 'players_needed' ? 'محتاج لاعبين' : 'بدور على فريق')} · {x.status === 'open' ? t('مفتوح') : t('مقفول')}</span>
              {x.status === 'open' && <button className="btn-small btn-secondary" disabled={busy} onClick={() => closePost(x.id)}>{t('إغلاق')}</button>}
            </div>
          ))}
          <form onSubmit={createPost} style={{ marginTop: '12px' }}>
            <div className="form-group"><label>{t('انشر «بدور على فريق»')}</label>
              <input value={postNote} onChange={e => setPostNote(e.target.value)} placeholder={t('اكتب ملاحظة قصيرة')} maxLength="600" /></div>
            <button className="btn-secondary" type="submit" disabled={busy} aria-busy={busy}>{t('نشر')}</button>
          </form>
          <p className="hint" style={{ marginTop: '8px' }}><Link to="/community">{t('تصفّح الفرق واللاعبين')}</Link></p>
        </section>
      </div>
    </>
  );
}
