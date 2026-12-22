/* صفحة المباراة: إدخال النتيجة، التأكيد، الاعتراض، الإلغاء، وتقييم الخصم واللاعبين. */
import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../services/api';
import { useI18n } from '../context/I18nContext';
import { useUI } from '../context/UIContext';
import Seo from '../components/Seo';
import { SkeletonPage, LoadError } from '../components/Loading';

const RS = { none: 'مفيش نتيجة', home_submitted: 'نتيجة صاحب الأرض بانتظار تأكيد الضيف', away_submitted: 'نتيجة الضيف بانتظار تأكيد صاحب الأرض', confirmed: 'مؤكدة', disputed: 'عليها خلاف' };

export default function MatchPage() {
  const { id } = useParams(), { t } = useI18n(), { toast } = useUI();
  const [m, setM] = useState(null), [score, setScore] = useState({ home: 0, away: 0 }), [ratings, setRatings] = useState({});
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    try { const r = await api('GET', '/api/community/matches/' + id); setM(r.match); setError(null); }
    catch (e) { setError(e); toast(e.message); }
  }, [id, toast]);
  useEffect(() => { load(); }, [load]);

  const act = async (fn, okMsg) => { try { await fn(); toast(t(okMsg)); await load(); } catch (e) { toast(e.message); } };

  if (error && !m) return <LoadError error={error} onRetry={load} backTo="/community/matches" backLabel="مبارياتي" />;
  if (!m) return <SkeletonPage rows={3} />;
  const captain = m.myCaptain;

  return (
    <>
      <Seo title={t('مباراة')} canonical={'/community/matches/' + m.id} robots="noindex,nofollow" />
      <div className="page-wrap">
        <div className="panel" style={{ padding: '18px', textAlign: 'center' }}>
          <h1 style={{ fontSize: '1.2rem' }} data-no-i18n>{m.homeName} × {m.awayName}</h1>
          <div className="hint">{m.date} · {m.hour}:00 · {m.stadiumName || t('ملعب غير محدد')}</div>
          <div style={{ fontSize: '2rem', fontWeight: 800, margin: '10px 0' }}>{m.homeScore == null ? '—' : m.homeScore + ' - ' + m.awayScore}</div>
          <div className="hint">{t(RS[m.resultStatus] || m.resultStatus)}</div>
        </div>

        {m.status === 'scheduled' && captain && <section className="panel" style={{ padding: '16px', marginTop: '12px' }}>
          <h2 style={{ fontSize: '1rem', marginBottom: '8px' }}>{t('النتيجة')}</h2>
          <div className="form-grid">
            <div className="form-group"><label data-no-i18n>{m.homeName}</label><input type="number" min="0" max="99" value={score.home} onChange={e => setScore({ ...score, home: +e.target.value })} /></div>
            <div className="form-group"><label data-no-i18n>{m.awayName}</label><input type="number" min="0" max="99" value={score.away} onChange={e => setScore({ ...score, away: +e.target.value })} /></div>
          </div>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <button className="btn-primary" onClick={() => act(() => api('POST', '/api/community/matches/' + m.id + '/result', score), 'تم إدخال النتيجة')}>{t('ادخل النتيجة')}</button>
            <button className="btn-secondary" onClick={() => act(() => api('POST', '/api/community/matches/' + m.id + '/confirm'), 'تم التأكيد')}>{t('تأكيد نتيجة الطرف التاني')}</button>
            <button className="btn-secondary" onClick={() => act(() => api('POST', '/api/community/matches/' + m.id + '/dispute'), 'تم')}>{t('اعتراض')}</button>
            <button className="btn-danger" onClick={() => { if (window.confirm(t('إلغاء المباراة؟'))) act(() => api('POST', '/api/community/matches/' + m.id + '/cancel'), 'تم'); }}>{t('إلغاء المباراة')}</button>
          </div>
        </section>}

        {m.resultStatus === 'confirmed' && <section className="panel" style={{ padding: '16px', marginTop: '12px' }}>
          <h2 style={{ fontSize: '1rem', marginBottom: '8px' }}>{t('التقييم')}</h2>
          {m.canRateTeam && <div className="form-group"><label>{t('قيّم الفريق الخصم')}</label>
            <div style={{ display: 'flex', gap: '6px' }}>
              {[1, 2, 3, 4, 5].map(n => <button key={n} className="btn-small btn-secondary" onClick={() => act(() => api('POST', '/api/community/matches/' + m.id + '/rate-team', { score: n }), 'تم التقييم')}>{n}</button>)}
            </div></div>}
          <h3 style={{ fontSize: '.95rem', margin: '10px 0 6px' }}>{t('قيّم اللاعبين')}</h3>
          {m.players.map(p => (
            <div key={p.userId} style={{ display: 'flex', justifyContent: 'space-between', gap: '10px', alignItems: 'center', padding: '6px 0' }}>
              <span data-no-i18n>{p.name}</span>
              <span>{[1, 2, 3, 4, 5].map(n => (
                <button key={n} className={'btn-small ' + ((ratings[p.userId] || (m.myPlayerRatings.find(x => x.userId === p.userId) || {}).score) === n ? 'btn-primary' : 'btn-secondary')}
                  style={{ marginLeft: '4px' }} onClick={() => setRatings({ ...ratings, [p.userId]: n })}>{n}</button>
              ))}</span>
            </div>
          ))}
          <button className="btn-primary" style={{ marginTop: '8px' }} onClick={() => act(() => api('POST', '/api/community/matches/' + m.id + '/rate-players', { ratings: Object.keys(ratings).map(k => ({ userId: +k, score: ratings[k] })) }), 'تم التقييم')}>{t('حفظ تقييم اللاعبين')}</button>
        </section>}

        {m.teamRatings && m.teamRatings.length > 0 && <section className="panel" style={{ padding: '16px', marginTop: '12px' }}>
          <h2 style={{ fontSize: '1rem', marginBottom: '8px' }}>{t('تقييم الفريقين')}</h2>
          <div className="table-wrap"><table className="bookings-table"><thead><tr>
            <th>{t('الفريق')}</th><th>{t('قبل')}</th><th>{t('بعد')}</th><th>{t('الفرق')}</th><th>{t('تقدير الخصم')}</th>
          </tr></thead><tbody>
            {m.teamRatings.map(r => (
              <tr key={r.teamId}>
                <td data-label={t('الفريق')} data-no-i18n>{r.teamId === m.homeTeamId ? m.homeName : m.awayName}</td>
                <td data-label={t('قبل')}>{r.before}</td>
                <td data-label={t('بعد')}>{r.after}</td>
                <td data-label={t('الفرق')}>{r.delta > 0 ? '+' + r.delta : r.delta}</td>
                <td data-label={t('تقدير الخصم')}>{r.peerScore == null ? '—' : r.peerScore + '/5'}</td>
              </tr>
            ))}
          </tbody></table></div>
        </section>}

        <p className="hint" style={{ marginTop: '14px' }}><Link to="/community/matches">{t('كل مبارياتي')}</Link></p>
      </div>
    </>
  );
}
