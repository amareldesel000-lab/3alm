/* مبارياتي: كل مباريات فرقي مع حالتها. */
import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../services/api';
import { useI18n } from '../context/I18nContext';
import { useUI } from '../context/UIContext';
import Seo from '../components/Seo';
import { EmptyState } from '../components/FormParts';
import { Skeleton, LoadError } from '../components/Loading';

const ST = { scheduled: ['مجدولة', 'badge badge-yellow'], played: ['اتلعبت', 'badge badge-green'], cancelled: ['ملغية', 'badge'] };
const RS = { none: '—', home_submitted: 'نتيجة مستنية تأكيد', away_submitted: 'نتيجة مستنية تأكيد', confirmed: 'مؤكدة', disputed: 'عليها خلاف' };

export default function Matches() {
  const { t } = useI18n(), { toast } = useUI();
  const [sp, setSp] = useSearchParams();
  const status = sp.get('status') || '';
  const [rows, setRows] = useState([]), [busy, setBusy] = useState(true), [error, setError] = useState(null);

  const load = useCallback(async () => {
    setBusy(true);
    try { setRows((await api('GET', '/api/community/matches' + (status ? '?status=' + status : ''))).matches); setError(null); }
    catch (e) { setError(e); toast(e.message); }
    setBusy(false);
  }, [status, toast]);
  useEffect(() => { load(); }, [load]);

  return (
    <>
      <Seo title={t('مبارياتي')} canonical="/community/matches" robots="noindex,nofollow" />
      <div className="page-wrap">
        <h1 style={{ marginBottom: '12px' }}>{t('مبارياتي')}</h1>
        <div className="filter-bar" style={{ marginBottom: '12px' }}>
          {[['', 'الكل'], ['scheduled', 'مجدولة'], ['played', 'اتلعبت'], ['cancelled', 'ملغية']].map(([k, l]) => (
            <button key={k} className={'filter-tab' + (status === k ? ' active' : '')} onClick={() => setSp(k ? { status: k } : {})}>{t(l)}</button>
          ))}
        </div>
        {error && rows.length === 0 ? <LoadError error={error} onRetry={load} backTo="/community" backLabel="رجوع للمجتمع" />
          : busy ? <Skeleton rows={4} height={52} />
            : rows.length === 0 ? <EmptyState msg={t('مفيش مباريات لسه.')} />
            : <div className="table-wrap"><table className="bookings-table"><thead><tr>
              <th>{t('المباراة')}</th><th>{t('الموعد')}</th><th>{t('النتيجة')}</th><th>{t('الحالة')}</th><th></th>
            </tr></thead><tbody>
              {rows.map(m => (
                <tr key={m.id}>
                  <td data-label={t('المباراة')} data-no-i18n>{m.homeName} × {m.awayName}</td>
                  <td data-label={t('الموعد')}>{m.date} · {m.hour}:00</td>
                  <td data-label={t('النتيجة')}>{m.homeScore == null ? '—' : m.homeScore + ' - ' + m.awayScore} <span className="hint">{t(RS[m.resultStatus] || '')}</span></td>
                  <td data-label={t('الحالة')}><span className={ST[m.status] ? ST[m.status][1] : 'badge'}>{t(ST[m.status] ? ST[m.status][0] : m.status)}</span></td>
                  <td className="row-actions"><Link className="btn-small btn-view" to={'/community/matches/' + m.id}>{t('التفاصيل')}</Link></td>
                </tr>
              ))}
            </tbody></table></div>}
      </div>
    </>
  );
}
