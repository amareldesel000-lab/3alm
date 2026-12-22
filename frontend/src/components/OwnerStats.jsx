/* إحصائيات صاحب الملعب + تقييمات اللاعبين لملاعبه.
   كل الأرقام من /api/owner/stats و/api/owner/reviews، والخادم مقيّد بحساب المالك الحالي. */
import { useCallback, useEffect, useState } from 'react';
import { api } from '../services/api';
import { useI18n } from '../context/I18nContext';
import { money } from '../utils/format';

const PERIODS = [[7, '٧ أيام'], [30, '٣٠ يوم'], [90, '٩٠ يوم']];
const stars = n => '★★★★★'.slice(0, Math.max(0, Math.min(5, Math.round(n)))) + '☆☆☆☆☆'.slice(0, 5 - Math.max(0, Math.min(5, Math.round(n))));

export default function OwnerStats() {
  const { t } = useI18n();
  const [days, setDays] = useState(30), [D, setD] = useState(null), [R, setR] = useState(null), [err, setErr] = useState('');

  const load = useCallback(async () => {
    try {
      const [a, b] = await Promise.all([api('GET', '/api/owner/stats?days=' + days), api('GET', '/api/owner/reviews')]);
      setD(a); setR(b); setErr('');
    } catch (e) { setErr(e.message); }
  }, [days]);
  useEffect(() => { load(); }, [load]);

  if (err) return <div className="panel"><p className="hint">{t('تعذّر تحميل الإحصائيات: ')}{err}</p></div>;
  if (!D) return <div className="panel"><p className="hint">{t('جارٍ التحميل...')}</p></div>;

  const maxRev = Math.max(1, ...D.daily.map(x => x.revenue));
  const kpis = [
    [money(D.totals.revenue), 'إيراد الفترة'],
    [D.totals.bookings, 'حجوزات مؤكدة'],
    [D.totals.cancelled, 'حجوزات ملغية'],
    [D.totals.avgTicket ? money(D.totals.avgTicket) : '—', 'متوسط الحجز'],
    [D.occupancy.pct + '%', 'نسبة الإشغال'],
    [D.totals.upcoming, 'حجوزات قادمة'],
    [R && R.avg ? R.avg + ' / 5' : '—', 'متوسط تقييم اللاعبين']
  ];

  return (
    <>
      <div className="panel" id="ownerStats">
        <div className="section-header" style={{ alignItems: 'center', marginBottom: '10px' }}>
          <h2 style={{ margin: 0 }}><i className="fa-solid fa-chart-column"></i> {t('إحصائيات الإيرادات والحجوزات')}</h2>
          <div className="tabs" id="statTabs">{PERIODS.map(([d, l]) => <button key={d} type="button" className={'filter-tab' + (days === d ? ' active-tab' : '')} data-days={d} onClick={() => setDays(d)}>{t(l)}</button>)}</div>
        </div>
        <div className="admin-grid" id="statKpis">{kpis.map((k, i) => <div className="kpi" key={i}><div className="kv">{k[0]}</div><div className="kl">{t(k[1])}</div></div>)}</div>
        <p className="hint" style={{ marginTop: '10px' }}>{t('الإيراد = مجموع أسعار الحجوزات المؤكدة في الفترة. نسبة الإشغال = الساعات المحجوزة ÷ الساعات المتاحة لملاعبك.')}</p>

        <h3 style={{ margin: '18px 0 8px', fontSize: '1rem' }}>{t('الإيراد يوم بيوم')}</h3>
        <div className="stat-bars" id="revBars">
          {D.daily.map(x => (
            <div className="stat-bar" key={x.date} title={x.date + ' — ' + money(x.revenue) + ' — ' + x.bookings + ' ' + t('حجز')}>
              <div className="stat-bar-fill" style={{ height: Math.max(2, Math.round((x.revenue / maxRev) * 100)) + '%' }} />
              <span className="stat-bar-lbl">{x.date.slice(8)}</span>
            </div>
          ))}
        </div>

        {D.topHours.length > 0 && <>
          <h3 style={{ margin: '18px 0 8px', fontSize: '1rem' }}>{t('أكتر الساعات حجزًا')}</h3>
          <div className="table-wrap"><table className="bookings-table"><thead><tr>{['الساعة', 'عدد الحجوزات', 'الإيراد'].map(h => <th key={h}>{t(h)}</th>)}</tr></thead>
            <tbody>{D.topHours.map(h => <tr key={h.hour}><td data-label={t('الساعة')}>{h.hour}:00</td><td data-label={t('عدد الحجوزات')}>{h.bookings}</td><td data-label={t('الإيراد')}>{money(h.revenue)}</td></tr>)}</tbody></table></div>
        </>}

        {D.byStadium.length > 0 && <>
          <h3 style={{ margin: '18px 0 8px', fontSize: '1rem' }}>{t('ملعب ملعب')}</h3>
          <div className="table-wrap"><table className="bookings-table"><thead><tr>{['الملعب', 'حجوزات', 'إيراد', 'ملغية', 'تقييم', 'عدد التقييمات'].map(h => <th key={h}>{t(h)}</th>)}</tr></thead>
            <tbody>{D.byStadium.map(x => <tr key={x.id}>
              <td data-label={t('الملعب')} data-no-i18n>{x.name}</td>
              <td data-label={t('حجوزات')}>{x.bookings}</td>
              <td data-label={t('إيراد')}>{money(x.revenue)}</td>
              <td data-label={t('ملغية')}>{x.cancelled}</td>
              <td data-label={t('تقييم')}>{x.reviews.avg ? x.reviews.avg + ' / 5' : '—'}</td>
              <td data-label={t('عدد التقييمات')}>{x.reviews.count}</td>
            </tr>)}</tbody></table></div>
        </>}
      </div>

      <div className="panel" id="ownerReviews">
        <h2><i className="fa-regular fa-star"></i> {t('تقييمات اللاعبين')}{R && R.total > 0 && <span className="badge badge-green" style={{ marginInlineStart: '8px' }}>{R.total}</span>}</h2>
        <p className="hint" style={{ marginBottom: '12px' }}>{t('تقييمات من لاعبين حجزوا ولعبوا فعلاً. بتظهر للزوار في صفحة الملعب.')}</p>
        {!R || R.stadiums.every(x => x.reviews.length === 0)
          ? <p className="hint">{t('مفيش تقييمات لسه.')}</p>
          : R.stadiums.filter(x => x.reviews.length > 0).map(st => (
            <div key={st.stadiumId} style={{ marginBottom: '18px' }}>
              <h3 style={{ margin: '6px 0', fontSize: '.98rem' }} data-no-i18n>{st.stadiumName} <small className="hint">{st.summary.avg ? '· ' + st.summary.avg + ' / 5 (' + st.summary.count + ')' : ''}</small></h3>
              <div className="reviews-list">
                {st.reviews.map(r => (
                  <div className={'review-item' + (r.hidden ? ' hidden' : '')} key={r.id} data-review={r.id}>
                    <div className="review-head"><b data-no-i18n>{r.name}</b> <span className="review-stars" title={r.rating + '/5'}>{stars(r.rating)}</span>{r.hidden && <span className="status cancelled">{t('مخفي')}</span>}</div>
                    {r.comment && <p className="review-body" data-no-i18n>{r.comment}</p>}
                    <small className="hint">{new Date(r.createdAt).toLocaleDateString('ar-EG')}</small>
                  </div>))}
              </div>
            </div>
          ))}
      </div>
    </>
  );
}
