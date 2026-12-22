/* عناصر مشتركة لصفحات المجتمع: التسميات العربية، شارة المستوى، بطاقة لاعب، بطاقة فريق،
   واختيار التفرغ (٧ أيام + من ساعة إلى ساعة). النصوص عربية والمفاتيح إنجليزية زي باقي
   المشروع، والترجمة من dictionary.js. */
import { Link } from 'react-router-dom';
import { useI18n } from '../context/I18nContext';

export const DAYS = ['السبت', 'الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة'];
export const POSITIONS = [['gk', 'حارس'], ['def', 'دفاع'], ['mid', 'وسط'], ['fwd', 'هجوم']];
export const LEVELS = [['beginner', 'مبتدئ'], ['average', 'متوسط'], ['strong', 'قوي']];
export const FORMATS = [['5', '5 ضد 5'], ['7', '7 ضد 7'], ['11', '11 ضد 11']];
export const labelOf = (list, v) => (list.find(x => x[0] === v) || [null, '—'])[1];
export const daysText = mask => DAYS.filter((d, i) => ((mask == null ? 127 : mask) & (1 << i))).join('، ') || '—';
export const hoursText = (a, b) => (a == null ? '—' : a + ':00 – ' + b + ':00');

export function LevelBadge({ level }) {
  const { t } = useI18n();
  const cls = level === 'strong' ? 'badge badge-green' : level === 'beginner' ? 'badge badge-yellow' : 'badge';
  return <span className={cls}>{t(labelOf(LEVELS, level))}</span>;
}

export function PlayerCard({ p }) {
  const { t } = useI18n();
  return (
    <div className="panel" style={{ padding: '16px' }}>
      <div style={{ display: 'flex', gap: '12px', alignItems: 'center' }}>
        {p.avatar ? <img src={'/' + p.avatar} alt="" width="44" height="44" style={{ borderRadius: '50%', objectFit: 'cover' }} />
          : <div className="acct-avatar">{p.name.trim().charAt(0)}</div>}
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 700 }} data-no-i18n>{p.name}</div>
          <div className="hint">{t(labelOf(POSITIONS, p.position))} · {t(labelOf(LEVELS, p.level))} · {t(labelOf(FORMATS, p.format))}</div>
        </div>
      </div>
      <div className="hint" style={{ marginTop: '10px' }}><i className="fa-solid fa-location-dot"></i> {p.location || '—'}</div>
      <div className="hint">{t('التفرغ')}: {daysText(p.daysMask)} · {hoursText(p.hourFrom, p.hourTo)}</div>
      {p.bio && <p className="hint" style={{ marginTop: '6px' }} data-no-i18n>{p.bio}</p>}
      {p.looking && <span className="badge badge-green">{t('بدور على فريق')}</span>}
      <div style={{ marginTop: '10px' }}><Link className="btn-small btn-view" to={'/community/players/' + p.userId}>{t('الملف')}</Link></div>
    </div>
  );
}

export function TeamCard({ team, extra }) {
  const { t } = useI18n();
  return (
    <div className="panel" style={{ padding: '16px' }}>
      <div style={{ display: 'flex', gap: '12px', alignItems: 'center' }}>
        {team.logo ? <img src={'/' + team.logo} alt="" width="44" height="44" style={{ borderRadius: '10px', objectFit: 'cover' }} />
          : <div className="acct-avatar"><i className="fa-solid fa-shield-halved"></i></div>}
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 700 }} data-no-i18n>{team.name}</div>
          <div className="hint">{t(labelOf(FORMATS, team.format))} · {t(labelOf(LEVELS, team.level))} · {team.rating} {t('نقطة')}</div>
        </div>
      </div>
      <div className="hint" style={{ marginTop: '10px' }}><i className="fa-solid fa-location-dot"></i> {team.location || '—'}</div>
      {team.members !== undefined && <div className="hint">{t('الأعضاء')}: {team.members} / {team.size}</div>}
      {extra}
      <div style={{ marginTop: '10px' }}><Link className="btn-small btn-view" to={'/community/teams/' + team.id}>{t('الفريق')}</Link></div>
    </div>
  );
}

export function AvailabilityPicker({ daysMask, hourFrom, hourTo, onChange }) {
  const { t } = useI18n();
  const mask = daysMask == null ? 127 : daysMask;
  const toggle = i => onChange({ daysMask: mask ^ (1 << i) });
  return (
    <>
      <div className="form-group"><label>{t('أيام التفرغ')}</label>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
          {DAYS.map((d, i) => (
            <button type="button" key={d} className={'filter-tab' + (mask & (1 << i) ? ' active' : '')} onClick={() => toggle(i)}>{t(d)}</button>
          ))}
        </div>
      </div>
      <div className="form-grid">
        <div className="form-group"><label>{t('من ساعة')}</label>
          <select value={hourFrom} onChange={e => onChange({ hourFrom: +e.target.value })}>
            {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{h}:00</option>)}
          </select></div>
        <div className="form-group"><label>{t('إلى ساعة')}</label>
          <select value={hourTo} onChange={e => onChange({ hourTo: +e.target.value })}>
            {Array.from({ length: 24 }, (_, i) => i + 1).map(h => <option key={h} value={h}>{h}:00</option>)}
          </select></div>
      </div>
    </>
  );
}
