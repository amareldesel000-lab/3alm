/* إشراف المجتمع في لوحة التحكم: البلاغات، الفرق واللاعبين، إحصائيات المنصة، وسجل النشاط.
   كل الطلبات على /api/admin/community/* و/api/admin/activity — والخادم بيرفض أي حساب غير مسؤول. */
import { useCallback, useEffect, useState } from 'react';
import { api } from '../services/api';
import { useI18n } from '../context/I18nContext';
import { useUI } from '../context/UIContext';

const REASONS = { harassment: 'تحرش أو إساءة', spam: 'سبام', fake: 'حساب أو فريق وهمي', contact_info: 'نشر بيانات تواصل', other: 'سبب تاني' };
const DECIDE = [['reviewed', 'تمت المراجعة'], ['actioned', 'اتخذت إجراء'], ['dismissed', 'مرفوض']];
const ACTION_LABEL = {
  'team.ban': 'إيقاف فريق', 'team.unban': 'إرجاع فريق', 'player.hide': 'إخفاء لاعب', 'player.show': 'إظهار لاعب',
  'review.hide': 'إخفاء تقييم', 'review.show': 'إظهار تقييم', 'user.suspend': 'إيقاف حساب', 'user.unsuspend': 'تفعيل حساب',
  'user.delete': 'حذف حساب', 'stadium.delete': 'حذف ملعب', 'message.delete': 'حذف رسالة', 'code.create': 'إنشاء كود',
  'code.revoke': 'إلغاء كود'
};

export default function AdminCommunity() {
  const { t, dateTime: fmt } = useI18n(), { toast } = useUI();
  const [stats, setStats] = useState(null);
  const [reports, setReports] = useState(null), [rStatus, setRStatus] = useState('open');
  const [teams, setTeams] = useState(null), [tq, setTq] = useState('');
  const [players, setPlayers] = useState(null), [pq, setPq] = useState('');
  const [log, setLog] = useState(null), [lAction, setLAction] = useState(''), [busy, setBusy] = useState('');

  const loadStats = useCallback(async () => { try { setStats(await api('GET', '/api/admin/community/stats')); } catch (e) { /* نتجاهل */ } }, []);
  const loadReports = useCallback(async () => { try { setReports((await api('GET', '/api/admin/community/reports?limit=50&status=' + rStatus)).reports || []); } catch (e) { setReports([]); } }, [rStatus]);
  const loadTeams = useCallback(async () => { try { setTeams((await api('GET', '/api/admin/community/teams?limit=30&q=' + encodeURIComponent(tq))).teams || []); } catch (e) { setTeams([]); } }, [tq]);
  const loadPlayers = useCallback(async () => { try { setPlayers((await api('GET', '/api/admin/community/players?limit=30&q=' + encodeURIComponent(pq))).players || []); } catch (e) { setPlayers([]); } }, [pq]);
  const loadLog = useCallback(async () => { try { setLog((await api('GET', '/api/admin/activity?limit=40' + (lAction ? '&action=' + encodeURIComponent(lAction) : ''))).items || []); } catch (e) { setLog([]); } }, [lAction]);

  useEffect(() => { loadStats(); loadReports(); loadTeams(); loadPlayers(); loadLog(); }, [loadStats, loadReports, loadTeams, loadPlayers, loadLog]);

  const run = async (key, fn, msg) => {
    if (busy) return; setBusy(key);
    try { await fn(); if (msg) toast(msg); await Promise.all([loadStats(), loadReports(), loadTeams(), loadPlayers(), loadLog()]); }
    catch (e) { toast(e.message); }
    setBusy('');
  };

  const decide = (id, status) => run('rep' + id, () => api('POST', '/api/admin/community/reports/' + id + '/decide', { status }), 'تم تسجيل القرار');
  const setTeam = (id, ban) => run('tm' + id, () => api('POST', '/api/admin/community/teams/' + id + (ban ? '/ban' : '/unban'), { reason: ban ? 'قرار إداري' : '' }), ban ? 'تم إيقاف الفريق' : 'تم إرجاع الفريق');
  const setPlayer = (id, hide) => run('pl' + id, () => api('POST', '/api/admin/community/players/' + id + (hide ? '/hide' : '/show'), {}), hide ? 'تم إخفاء الملف' : 'تم إظهار الملف');

  const kpis = stats ? [
    [stats.players, 'لاعبين'], [stats.teams, 'فرق'], [stats.played, 'مباريات اتلعبت'],
    [stats.challenges, 'تحديات'], [stats.messages, 'رسايل المجتمع'], [stats.reportsOpen, 'بلاغات مفتوحة'],
    [stats.reviews, 'تقييمات ملاعب'], [stats.jobsPending, 'تذكيرات مجدولة']
  ] : [];

  return (
    <>
      <section className="admin-section" id="sec-community"><h2><i className="fa-solid fa-people-group"></i>{t(' إحصائيات المجتمع')}</h2>
        <div className="panel"><div className="admin-grid" id="cmKpis">{(kpis.length ? kpis : [[0, 'لاعبين']]).map((k, i) => <div className="kpi" key={i}><div className="kv">{k[0]}</div><div className="kl">{t(k[1])}</div></div>)}</div></div>
      </section>

      <section className="admin-section" id="sec-reports"><h2><i className="fa-solid fa-flag"></i>{t(' بلاغات المجتمع')}</h2>
        <div className="panel">
          <div className="tabs" id="repTabs">{['open', 'reviewed', 'actioned', 'dismissed', 'all'].map(x => <button key={x} type="button" className={'filter-tab' + (rStatus === x ? ' active-tab' : '')} data-rs={x} onClick={() => setRStatus(x)}>{t({ open: 'مفتوحة', reviewed: 'تمت المراجعة', actioned: 'اتخذت إجراء', dismissed: 'مرفوضة', all: 'الكل' }[x])}</button>)}</div>
          {!reports ? <p className="hint">{t('جارٍ التحميل...')}</p> : reports.length === 0 ? <p className="hint">{t('مفيش بلاغات في القسم ده.')}</p>
            : <div className="table-wrap"><table className="bookings-table"><thead><tr>{['النوع', 'الهدف', 'السبب', 'التفاصيل', 'المُبلِّغ', 'التاريخ', 'الحالة', ''].map(h => <th key={h}>{t(h)}</th>)}</tr></thead><tbody>
              {reports.map(r => <tr key={r.id} data-report={r.id}>
                <td data-label={t('النوع')}>{t({ user: 'لاعب', team: 'فريق', message: 'رسالة' }[r.targetType] || r.targetType)}</td>
                <td data-label={t('الهدف')}><small className="mono">{r.targetId}</small></td>
                <td data-label={t('السبب')}>{t(REASONS[r.reason] || r.reason)}</td>
                <td data-label={t('التفاصيل')} data-no-i18n>{r.details || '—'}</td>
                <td data-label={t('المُبلِّغ')} data-no-i18n>{r.reporterName}</td>
                <td data-label={t('التاريخ')}><small>{fmt(r.createdAt)}</small></td>
                <td data-label={t('الحالة')}><span className={'status ' + (r.status === 'open' ? 'pending' : 'confirmed')}>{t({ open: 'مفتوح', reviewed: 'مراجعة', actioned: 'إجراء', dismissed: 'مرفوض' }[r.status] || r.status)}</span></td>
                <td className="actions" data-label="">{r.status === 'open' && DECIDE.map(([k, l]) => <button key={k} type="button" className={k === 'dismissed' ? 'btn-secondary btn-small' : 'btn-danger btn-small'} disabled={busy === 'rep' + r.id} data-decide={k} onClick={() => decide(r.id, k)}>{t(l)}</button>)}</td>
              </tr>)}</tbody></table></div>}
        </div>
      </section>

      <section className="admin-section" id="sec-teams"><h2><i className="fa-solid fa-shield-halved"></i>{t(' إشراف الفرق')}</h2>
        <div className="panel">
          <div className="form-group" style={{ maxWidth: '320px' }}><label htmlFor="tq">{t('بحث باسم الفريق أو المنطقة')}</label>
            <input id="tq" value={tq} onChange={e => setTq(e.target.value)} placeholder={t('اكتب للبحث...')} /></div>
          {!teams ? <p className="hint">{t('جارٍ التحميل...')}</p> : teams.length === 0 ? <p className="hint">{t('مفيش فرق مطابقة.')}</p>
            : <div className="table-wrap"><table className="bookings-table"><thead><tr>{['الفريق', 'الكابتن', 'المستوى', 'الأعضاء', 'مباريات', 'بلاغات', 'الحالة', ''].map(h => <th key={h}>{t(h)}</th>)}</tr></thead><tbody>
              {teams.map(x => <tr key={x.id} data-team={x.id}>
                <td data-label={t('الفريق')} data-no-i18n>{x.name}<br /><small className="hint mono">{x.id}</small></td>
                <td data-label={t('الكابتن')} data-no-i18n>{x.captainName}</td>
                <td data-label={t('المستوى')}>{x.rating} · {t({ beginner: 'مبتدئ', average: 'متوسط', strong: 'قوي' }[x.level] || x.level)}</td>
                <td data-label={t('الأعضاء')}>{x.members}</td>
                <td data-label={t('مباريات')}>{x.matches}</td>
                <td data-label={t('بلاغات')}>{x.openReports}</td>
                <td data-label={t('الحالة')}><span className={'status ' + (x.status === 'banned' ? 'cancelled' : 'confirmed')}>{t({ active: 'نشط', banned: 'موقوف', archived: 'مؤرشف' }[x.status] || x.status)}</span></td>
                <td className="actions" data-label=""><button type="button" className={x.status === 'banned' ? 'btn-secondary btn-small' : 'btn-danger btn-small'} disabled={busy === 'tm' + x.id} data-team-act={x.status === 'banned' ? 'unban' : 'ban'} onClick={() => setTeam(x.id, x.status !== 'banned')}>{t(x.status === 'banned' ? 'إرجاع' : 'إيقاف')}</button></td>
              </tr>)}</tbody></table></div>}
        </div>
      </section>

      <section className="admin-section" id="sec-players"><h2><i className="fa-solid fa-user-shield"></i>{t(' إشراف اللاعبين')}</h2>
        <div className="panel">
          <div className="form-group" style={{ maxWidth: '320px' }}><label htmlFor="pq">{t('بحث بالاسم أو البريد')}</label>
            <input id="pq" value={pq} onChange={e => setPq(e.target.value)} placeholder={t('اكتب للبحث...')} /></div>
          {!players ? <p className="hint">{t('جارٍ التحميل...')}</p> : players.length === 0 ? <p className="hint">{t('مفيش لاعبين مطابقين.')}</p>
            : <div className="table-wrap"><table className="bookings-table"><thead><tr>{['اللاعب', 'البريد', 'المركز', 'الفرق', 'بلاغات', 'الملف', ''].map(h => <th key={h}>{t(h)}</th>)}</tr></thead><tbody>
              {players.map(x => <tr key={x.id} data-player={x.id}>
                <td data-label={t('اللاعب')} data-no-i18n>{x.name}</td>
                <td data-label={t('البريد')} dir="ltr">{x.email}</td>
                <td data-label={t('المركز')}>{x.position ? t({ gk: 'حارس', def: 'دفاع', mid: 'وسط', fwd: 'هجوم' }[x.position]) : '—'}</td>
                <td data-label={t('الفرق')}>{x.teams}</td>
                <td data-label={t('بلاغات')}>{x.openReports}</td>
                <td data-label={t('الملف')}><span className={'status ' + (x.hidden ? 'cancelled' : 'confirmed')}>{t(x.hidden ? 'مخفي' : 'ظاهر')}</span></td>
                <td className="actions" data-label=""><button type="button" className={x.hidden ? 'btn-secondary btn-small' : 'btn-danger btn-small'} disabled={busy === 'pl' + x.id} data-player-act={x.hidden ? 'show' : 'hide'} onClick={() => setPlayer(x.id, !x.hidden)}>{t(x.hidden ? 'إظهار' : 'إخفاء')}</button></td>
              </tr>)}</tbody></table></div>}
        </div>
      </section>

      <section className="admin-section" id="sec-activity"><h2><i className="fa-solid fa-clipboard-list"></i>{t(' سجل النشاط')}</h2>
        <div className="panel">
          <div className="form-group" style={{ maxWidth: '320px' }}><label htmlFor="la">{t('نوع الإجراء')}</label>
            <select id="la" value={lAction} onChange={e => setLAction(e.target.value)}>
              <option value="">{t('كل الإجراءات')}</option>
              {Object.entries(ACTION_LABEL).map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}
            </select></div>
          {!log ? <p className="hint">{t('جارٍ التحميل...')}</p> : log.length === 0 ? <p className="hint">{t('السجل فاضي.')}</p>
            : <div className="table-wrap"><table className="bookings-table"><thead><tr>{['الإجراء', 'من', 'الهدف', 'التفاصيل', 'الوقت'].map(h => <th key={h}>{t(h)}</th>)}</tr></thead><tbody>
              {log.map(x => <tr key={x.id} data-log={x.id}>
                <td data-label={t('الإجراء')}>{t(ACTION_LABEL[x.action] || x.action)}</td>
                <td data-label={t('من')} data-no-i18n>{x.actorName}</td>
                <td data-label={t('الهدف')}><small className="mono">{x.targetType ? x.targetType + ' · ' + x.targetId : '—'}</small></td>
                <td data-label={t('التفاصيل')}><small className="hint mono" data-no-i18n>{x.meta || '—'}</small></td>
                <td data-label={t('الوقت')}><small>{fmt(x.createdAt)}</small></td>
              </tr>)}</tbody></table></div>}
        </div>
      </section>
    </>
  );
}
