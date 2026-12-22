/* مجتمع الكورة: لاعبون / فرق / منشورات، بفلاتر على الخادم (مش في المتصفح).
   3.5.0: بحث بتأخير ٣٠٠ مللي (طلب واحد بعد ما تكتب، مش طلب لكل حرف)، ترقيم
   «عرض المزيد» بدل أول ٢٠ صف بس، تقديم على المنشورات من نفس الصفحة، وهيكل تحميل
   وحالة خطأ بدل شاشة واقفة. */
import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../services/api';
import { useI18n } from '../context/I18nContext';
import { useUI } from '../context/UIContext';
import { useLoader } from '../hooks/useLoader';
import { useDebounced } from '../hooks/useDebounced';
import Seo from '../components/Seo';
import { EmptyState } from '../components/FormParts';
import { Skeleton, LoadError } from '../components/Loading';
import { PlayerCard, TeamCard, POSITIONS, LEVELS, FORMATS, DAYS, labelOf, daysText } from '../components/CommunityBits';

const TABS = [['players', 'لاعبون'], ['teams', 'فرق'], ['posts', 'منشورات']];
const PAGE = 20;

export default function Community() {
  const { t } = useI18n(), { toast } = useUI();
  const [sp, setSp] = useSearchParams();
  const tab = sp.get('tab') || 'players';
  const [f, setF] = useState({ position: '', level: '', format: '', area: '', day: '', q: '', kind: '' });
  const set = (k, v) => setF(x => ({ ...x, [k]: v }));
  /* النص بيتأخر ٣٠٠ مللي، والاختيارات (قوايم) بتروح على طول لأنها تغيير واحد */
  const dq = useDebounced(f.q, 300), darea = useDebounced(f.area, 300);

  const params = useCallback(offset => {
    const q = new URLSearchParams();
    ['position', 'level', 'format', 'day'].forEach(k => { if (f[k]) q.set(k, f[k]); });
    if (dq) q.set('q', dq);
    if (darea) q.set('area', darea);
    if (tab === 'posts' && f.kind) q.set('kind', f.kind);
    q.set('limit', PAGE); q.set('offset', offset);
    return q;
  }, [tab, f.position, f.level, f.format, f.day, f.kind, dq, darea]);

  const fetchPage = useCallback(async offset => {
    const q = params(offset).toString();
    if (tab === 'players') { const r = await api('GET', '/api/community/players?' + q); return { rows: r.players, total: r.total }; }
    if (tab === 'teams') { const r = await api('GET', '/api/community/teams?' + q); return { rows: r.teams, total: r.total }; }
    const r = await api('GET', '/api/community/posts?' + q); return { rows: r.posts, total: r.total };
  }, [tab, params]);

  const sig = params(0).toString();
  const { status, data, error, reload } = useLoader(() => fetchPage(0), [sig]);

  const [extra, setExtra] = useState([]), [moreBusy, setMoreBusy] = useState(false);
  const [myTeams, setMyTeams] = useState([]), [applyBusy, setApplyBusy] = useState(0), [pick, setPick] = useState({});
  useEffect(() => { setExtra([]); }, [sig]);   // فلتر جديد = صفحة أولى جديدة

  /* فرقي اللي أنا كابتن فيها: محتاجها عشان أدعي لاعب منشور لفريق */
  useEffect(() => {
    if (tab !== 'posts') return;
    let dead = false;
    api('GET', '/api/community/me/teams')
      .then(r => { if (!dead) setMyTeams((r.teams || []).filter(x => x.myRole === 'captain')); })
      .catch(() => {});
    return () => { dead = true; };
  }, [tab]);

  const rows = ((data && data.rows) || []).concat(extra), total = (data && data.total) || 0;
  const canMore = rows.length < total;

  const loadMore = async () => {
    if (moreBusy || !canMore) return;
    setMoreBusy(true);
    try { const r = await fetchPage(rows.length); setExtra(x => x.concat(r.rows)); }
    catch (e) { toast(e.message); }
    finally { setMoreBusy(false); }
  };

  /* التقديم على منشور: لاعب على منشور فريق، أو كابتن بيدعي لاعب منشور */
  const apply = async p => {
    if (applyBusy) return;
    setApplyBusy(p.id);
    try {
      const body = p.kind === 'looking_for_team' ? { teamId: pick[p.id] || '' } : {};
      if (p.kind === 'looking_for_team' && !body.teamId) { toast(t('اختار فريقك الأول')); setApplyBusy(0); return; }
      await api('POST', '/api/community/posts/' + p.id + '/apply', body);
      toast(t(p.kind === 'players_needed' ? 'تم إرسال طلب الانضمام' : 'تم إرسال الدعوة'));
      await reload();
    } catch (e) { toast(e.message); }
    finally { setApplyBusy(0); }
  };

  return (
    <>
      <Seo title={t('مجتمع الكورة')} description={t('لاقي فريق، لاقي لاعبين، ولاقي خصم للمباراة الجاية.')} canonical="/community" robots="noindex,nofollow" />
      <div className="page-wrap">
        <div className="page-hero" style={{ paddingBottom: '10px' }}>
          <div><p className="section-label">Community</p><h1>{t('مجتمع')} <em>{t('الكورة')}</em></h1></div>
          <p style={{ color: 'var(--text-muted)', maxWidth: '340px', fontSize: '.9rem' }}>{t('لاقي فريق، لاقي لاعبين، ولاقي خصم للمباراة الجاية.')}</p>
        </div>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', margin: '12px 0' }}>
          <Link className="btn-primary" to="/community/me">{t('ملفي وفريقي')}</Link>
          <Link className="btn-secondary" to="/community/challenges">{t('التحديات')}</Link>
          <Link className="btn-secondary" to="/community/matches">{t('مبارياتي')}</Link>
          <Link className="btn-secondary" to="/community/messages">{t('رسايلي')}</Link>
        </div>
        <div className="filter-bar" style={{ marginBottom: '10px' }}>
          {TABS.map(([k, l]) => <button key={k} className={'filter-tab' + (tab === k ? ' active' : '')} onClick={() => setSp({ tab: k })}>{t(l)}</button>)}
        </div>
        <div className="form-grid" style={{ marginBottom: '14px' }}>
          {tab === 'players' && <div className="form-group"><label>{t('المركز')}</label>
            <select value={f.position} onChange={e => set('position', e.target.value)}><option value="">{t('الكل')}</option>
              {POSITIONS.map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</select></div>}
          {tab === 'posts' && <div className="form-group"><label>{t('نوع المنشور')}</label>
            <select value={f.kind} onChange={e => set('kind', e.target.value)}><option value="">{t('الكل')}</option>
              <option value="looking_for_team">{t('بدور على فريق')}</option>
              <option value="players_needed">{t('محتاج لاعبين')}</option></select></div>}
          {tab !== 'teams' && <div className="form-group"><label>{t('المستوى')}</label>
            <select value={f.level} onChange={e => set('level', e.target.value)}><option value="">{t('الكل')}</option>
              {LEVELS.map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</select></div>}
          {tab !== 'posts' && <div className="form-group"><label>{t('الصيغة')}</label>
            <select value={f.format} onChange={e => set('format', e.target.value)}><option value="">{t('الكل')}</option>
              {FORMATS.map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</select></div>}
          {tab === 'teams' && <div className="form-group"><label>{t('المستوى')}</label>
            <select value={f.level} onChange={e => set('level', e.target.value)}><option value="">{t('الكل')}</option>
              {LEVELS.map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</select></div>}
          <div className="form-group"><label>{t('المنطقة')}</label><input value={f.area} onChange={e => set('area', e.target.value)} placeholder={t('مثال: سوهاج')} /></div>
          {tab !== 'teams' && <div className="form-group"><label>{t('اليوم')}</label>
            <select value={f.day} onChange={e => set('day', e.target.value)}><option value="">{t('الكل')}</option>
              {DAYS.map((d, i) => <option key={d} value={i}>{t(d)}</option>)}</select></div>}
          <div className="form-group"><label>{t('بحث')}</label><input value={f.q} onChange={e => set('q', e.target.value)} placeholder={t('اسم')} /></div>
        </div>
        <div className="hint" style={{ marginBottom: '10px' }}>{t('النتائج')}: {total}</div>
        {status === 'error' ? <LoadError error={error} onRetry={reload} backTo="/" backLabel="الرئيسية" />
          : !data ? <Skeleton rows={3} height={96} />
            : rows.length === 0 ? <EmptyState msg={t('مفيش نتائج، جرّب فلتر تاني.')} />
              : <>
                <div className="cards-3">
                  {tab === 'players' && rows.map(p => <PlayerCard key={p.userId} p={p} />)}
                  {tab === 'teams' && rows.map(x => <TeamCard key={x.id} team={x} />)}
                  {tab === 'posts' && rows.map(p => (
                    <div className="panel" key={p.id} style={{ padding: '16px' }}>
                      <div style={{ fontWeight: 700 }}>{t(p.kind === 'players_needed' ? 'محتاج لاعبين' : 'بدور على فريق')}</div>
                      <div className="hint" data-no-i18n>{p.teamName || p.posterName}</div>
                      <div className="hint">{t(labelOf(POSITIONS, p.position))} · {t(labelOf(LEVELS, p.level))} · {t(labelOf(FORMATS, p.format))}</div>
                      <div className="hint">{p.location || '—'} · {daysText(p.daysMask)} · {p.hourFrom}:00–{p.hourTo}:00</div>
                      {p.note && <p className="hint" data-no-i18n>{p.note}</p>}
                      <div className="post-actions">
                        {p.teamId && <Link className="btn-small btn-view" to={'/community/teams/' + p.teamId}>{t('الفريق')}</Link>}
                        {!p.teamId && <Link className="btn-small btn-view" to={'/community/players/' + p.userId}>{t('الملف')}</Link>}
                        {p.mine ? <span className="badge">{t('منشورك')}</span>
                          : p.kind === 'players_needed' ? (
                            <button className="btn-small btn-primary" type="button" disabled={applyBusy === p.id} aria-busy={applyBusy === p.id} onClick={() => apply(p)}>{t('قدّم للفريق')}</button>
                          ) : myTeams.length > 0 ? <>
                            <select aria-label={t('فريقك')} value={pick[p.id] || ''} onChange={e => setPick(x => ({ ...x, [p.id]: e.target.value }))}>
                              <option value="">{t('اختار فريقك')}</option>
                              {myTeams.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
                            </select>
                            <button className="btn-small btn-primary" type="button" disabled={applyBusy === p.id} aria-busy={applyBusy === p.id} onClick={() => apply(p)}>{t('ادعوه لفريقك')}</button>
                          </> : null}
                      </div>
                    </div>
                  ))}
                </div>
                {canMore && <div style={{ marginTop: '14px', textAlign: 'center' }}>
                  <button className="btn-secondary" type="button" disabled={moreBusy} aria-busy={moreBusy} onClick={loadMore}>
                    {moreBusy ? t('جارٍ التحميل…') : t('عرض المزيد')} ({rows.length}/{total})
                  </button>
                </div>}
              </>}
      </div>
    </>
  );
}
