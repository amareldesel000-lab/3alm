/* التحديات: الوارد والصادر، مع قبول/رفض/إلغاء وفتح المباراة. */
import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../services/api';
import { useI18n } from '../context/I18nContext';
import { useUI } from '../context/UIContext';
import Seo from '../components/Seo';
import { EmptyState } from '../components/FormParts';
import { Skeleton, LoadError } from '../components/Loading';
import { LEVELS, labelOf } from '../components/CommunityBits';

const STATUS = { pending: ['بانتظار الرد', 'badge badge-yellow'], accepted: ['مقبول', 'badge badge-green'], rejected: ['مرفوض', 'badge badge-red'], cancelled: ['ملغي', 'badge'], expired: ['منتهي', 'badge'] };

export default function Challenges() {
  const { t } = useI18n(), { toast } = useUI();
  const [sp, setSp] = useSearchParams();
  const box = sp.get('box') || 'in';
  const [rows, setRows] = useState([]), [busy, setBusy] = useState(true), [error, setError] = useState(null);

  const load = useCallback(async () => {
    setBusy(true);
    try { setRows((await api('GET', '/api/community/challenges?box=' + box)).challenges); setError(null); }
    catch (e) { setError(e); toast(e.message); }
    setBusy(false);
  }, [box, toast]);
  useEffect(() => { load(); }, [load]);

  const act = async (id, what) => {
    try { const r = await api('POST', '/api/community/challenges/' + id + '/' + what); toast(t('تم')); await load(); if (r.matchId) window.location.assign('/community/matches/' + r.matchId); }
    catch (e) { toast(e.message); }
  };

  return (
    <>
      <Seo title={t("التحديات")} canonical="/community/challenges" robots="noindex,nofollow" />
      <div className="page-wrap">
        <h1 style={{ marginBottom: '12px' }}>{t('التحديات')}</h1>
        <div className="filter-bar" style={{ marginBottom: '12px' }}>
          <button className={'filter-tab' + (box === 'in' ? ' active' : '')} onClick={() => setSp({ box: 'in' })}>{t('وارد')}</button>
          <button className={'filter-tab' + (box === 'out' ? ' active' : '')} onClick={() => setSp({ box: 'out' })}>{t('صادر')}</button>
          <Link className="btn-secondary" to="/community/me">{t('ابعت تحدي من صفحة الفريق')}</Link>
        </div>
        {error && rows.length === 0 ? <LoadError error={error} onRetry={load} backTo="/community" backLabel="رجوع للمجتمع" />
          : busy ? <Skeleton rows={4} height={52} />
            : rows.length === 0 ? <EmptyState msg={t('مفيش تحديات هنا.')} />
            : <div className="table-wrap"><table className="bookings-table"><thead><tr>
              <th>{t('من')}</th><th>{t('إلى')}</th><th>{t('الموعد')}</th><th>{t('المستوى')}</th><th>{t('الحالة')}</th><th></th>
            </tr></thead><tbody>
              {rows.map(c => (
                <tr key={c.id}>
                  <td data-label={t('من')} data-no-i18n>{c.fromName}</td>
                  <td data-label={t('إلى')} data-no-i18n>{c.toName}</td>
                  <td data-label={t('الموعد')}>{c.date} · {c.hour}:00</td>
                  <td data-label={t('المستوى')}>{t(labelOf(LEVELS, c.level))}</td>
                  <td data-label={t('الحالة')}><span className={STATUS[c.status] ? STATUS[c.status][1] : 'badge'}>{t(STATUS[c.status] ? STATUS[c.status][0] : c.status)}</span></td>
                  <td className="row-actions">
                    {c.status === 'pending' && box === 'in' && <><button className="btn-small btn-primary" onClick={() => act(c.id, 'accept')}>{t('قبول')}</button>{' '}
                      <button className="btn-small btn-danger" onClick={() => act(c.id, 'reject')}>{t('رفض')}</button></>}
                    {c.status === 'pending' && box === 'out' && <button className="btn-small btn-secondary" onClick={() => act(c.id, 'cancel')}>{t('إلغاء')}</button>}
                    {c.matchId && <Link className="btn-small btn-view" to={'/community/matches/' + c.matchId}>{t('المباراة')}</Link>}
                  </td>
                </tr>
              ))}
            </tbody></table></div>}
      </div>
    </>
  );
}
