import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../context/I18nContext';
import { APP_VERSION } from '../config';

/* شريط التحديث: بيظهر لما يكون فيه نسخة جديدة من التطبيق على السيرفر.
   بنكشف النسخة الجديدة بطريقتين: عامل خدمة جديد مستني، أو إن ملف الصفحة اللي على السيرفر
   بيشاور على ملف جافاسكريبت مختلف عن اللي شغال دلوقتي (ده اللي بيحصل مع كل نشر).
   مفيش تحديث تلقائي — المستخدم هو اللي بيدوس "تحديث"، عشان محدش يتقطع في نص حجز.
   لو المتصفح مش داعم عامل الخدمة، ما بيظهرش حاجة وما بيحصلش أي خطأ. */
const CHECK_MS = 15 * 60 * 1000;

const loadedSrc = () => {
  const s = document.querySelector('script[type="module"][src]');
  return s ? s.getAttribute('src') : '';
};

export default function UpdateBar() {
  const { t } = useI18n();
  const [waiting, setWaiting] = useState(null);   // عامل خدمة جديد مستني
  const [stale, setStale] = useState(false);      // فيه ملفات جديدة على السيرفر
  const [busy, setBusy] = useState(false);
  const reloading = useRef(false);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    let reg = null, timer = null, gone = false;

    const look = () => { if (reg && reg.waiting && navigator.serviceWorker.controller) setWaiting(reg.waiting); };

    /* هل الملفات اللي على السيرفر غير اللي شغال دلوقتي؟ */
    const checkFiles = async () => {
      try {
        const r = await fetch('/', { cache: 'no-store' });
        if (!r.ok) return;
        const html = await r.text();
        const m = html.match(/<script[^>]*type="module"[^>]*src="([^"]+)"/);
        if (m && m[1] && m[1] !== loadedSrc()) setStale(true);
      } catch (e) { /* مفيش نت — نجرّب تاني بعدين */ }
    };

    const check = () => {
      checkFiles();
      try { if (reg && reg.update) reg.update().catch(() => {}); } catch (e) { /* المتصفح رافض الفحص دلوقتي */ }
    };

    const onVisible = () => { if (document.visibilityState === 'visible') check(); };
    const onController = () => { if (reloading.current) window.location.reload(); };

    navigator.serviceWorker.addEventListener('controllerchange', onController);
    document.addEventListener('visibilitychange', onVisible);

    (async () => {
      try { reg = await (window.__swRegPromise || navigator.serviceWorker.ready); } catch (e) { reg = null; }
      if (gone) return;
      if (reg) {
        look();
        reg.addEventListener('updatefound', () => {
          const next = reg.installing;
          if (!next) return;
          next.addEventListener('statechange', () => {
            if (next.state === 'installed' && navigator.serviceWorker.controller) setWaiting(next);
          });
        });
      }
      timer = setInterval(check, CHECK_MS);
      check();
    })();

    return () => {
      gone = true;
      if (timer) clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      navigator.serviceWorker.removeEventListener('controllerchange', onController);
    };
  }, []);

  if (!waiting && !stale) return null;

  const apply = () => {
    if (busy) return;
    setBusy(true);
    reloading.current = true;
    if (waiting) {
      try { waiting.postMessage({ type: 'SKIP_WAITING' }); } catch (e) { /* نكمل بالتحميل تحت */ }
      setTimeout(() => { if (reloading.current) window.location.reload(); }, 3000);
    } else {
      window.location.reload();
    }
  };

  return (
    <div className="update-bar" id="updateBar" role="status" aria-live="polite" data-version={APP_VERSION}>
      <i className="fa-solid fa-arrows-rotate"></i>
      <span>{t('فيه تحديث جديد')}</span>
      <button type="button" className="update-bar-btn" id="updateBtn" onClick={apply} disabled={busy}>
        {busy ? t('جارٍ التحديث…') : t('تحديث')}
      </button>
    </div>
  );
}
