import { useI18n } from '../context/I18nContext';
import { hasCoords, gmapsLink } from '../utils/map';

/* زر الموقع: رابط عادي يفتح موقع الملعب على خرائط جوجل في تبويب جديد.
   لا يظهر إن لم تُحدَّد إحداثيات (لا رابط مكسور). */
export default function MapButton({ s, className = '' }) {
  const { t } = useI18n();
  if (!hasCoords(s)) return null;
  return <a className={'map-btn ' + className} href={gmapsLink(s.lat, s.lng)} target="_blank" rel="noopener noreferrer" aria-label={t('فتح الموقع على خرائط جوجل')} title={t('فتح الموقع على خرائط جوجل')} onClick={e => e.stopPropagation()}>
    <i className="fa-solid fa-map-location-dot" aria-hidden="true"></i> Google Maps</a>;
}
