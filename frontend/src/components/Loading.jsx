/* حالات التحميل والخطأ المشتركة: هيكل تحميل (skeleton) وحالة خطأ برسالة وإعادة محاولة.
   الاتنين بيستخدموا t() عشان يظهروا بالإنجليزي في الوضع الإنجليزي. */
import { Link } from 'react-router-dom';
import { useI18n } from '../context/I18nContext';

/* هيكل تحميل: صفوف رمادية بتلمع بدل سطر «جارٍ التحميل…» الواقف */
export function Skeleton({ rows = 3, height = 76, className = '' }) {
  return (
    <div className={'skel-list ' + className} aria-hidden="true" role="presentation" data-skeleton>
      {Array.from({ length: rows }, (_, i) => <div className="skel" key={i} style={{ height }} />)}
    </div>
  );
}

/* هيكل صفحة كاملة: عنوان + بطاقة + صفوف */
export function SkeletonPage({ rows = 3 }) {
  return (
    <div className="page-wrap" aria-busy="true" data-skeleton>
      <div className="skel skel-title" />
      <Skeleton rows={rows} height={96} />
    </div>
  );
}

/* حالة خطأ واضحة: بتقول إيه اللي حصل وبتدّي طريق للرجوع أو إعادة المحاولة */
export function LoadError({ error, onRetry, backTo = '/community', backLabel = 'رجوع للمجتمع' }) {
  const { t } = useI18n();
  const status = error && error.status;
  const msg = status === 401 ? 'لازم تسجّل دخول عشان تشوف الصفحة دي.'
    : status === 403 ? 'الصفحة دي مش متاحة لحسابك.'
      : status === 404 ? 'الحاجة اللي بتدور عليها مش موجودة أو اتشالت.'
        : (error && error.message) || 'تعذّر التحميل، جرّب تاني.';
  return (
    <div className="page-wrap">
      <div className="panel load-error" role="alert" data-load-error>
        <i className="fa-solid fa-triangle-exclamation" aria-hidden="true"></i>
        <p>{t(msg)}</p>
        <div className="load-error-actions">
          {onRetry && <button className="btn-primary" type="button" onClick={onRetry}>{t('حاول تاني')}</button>}
          {backTo && <Link className="btn-secondary" to={backTo}>{t(backLabel)}</Link>}
        </div>
      </div>
    </div>
  );
}
