/* إشعارات المتصفح (Web Push) في الواجهة: كشف الدعم، الاشتراك، الإلغاء، والتجربة.
   نفس الاشتراك بيخدم الموقع في تاب عادي والموقع المتثبت على الشاشة الرئيسية،
   لأن الاتنين بيستخدموا نفس عامل الخدمة (/sw.js) بنفس النطاق. */
import { api } from './api';

const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isStandalone = () => (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;

/* هل المتصفح ده يقدر يستقبل إشعارات؟ */
export function support() {
  if (!window.isSecureContext) return { ok: false, reason: 'insecure' };
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    /* آيفون/آيباد: الإشعارات بتشتغل بس بعد التثبيت على الشاشة الرئيسية (iOS 16.4+) */
    return { ok: false, reason: isIOS() && !isStandalone() ? 'ios-install' : 'unsupported' };
  }
  return { ok: true, reason: '' };
}

const b64u = buf => {
  const b = new Uint8Array(buf), s = btoa(String.fromCharCode.apply(null, b));
  return s.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const fromB64u = s => {
  const t = String(s).replace(/-/g, '+').replace(/_/g, '/'), pad = t + '='.repeat((4 - t.length % 4) % 4);
  const raw = atob(pad), out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
};

async function registration() {
  if (!('serviceWorker' in navigator)) return null;
  try {
    const reg = await navigator.serviceWorker.getRegistration('/');
    if (reg) return reg;
    return await navigator.serviceWorker.register('/sw.js');
  } catch (e) { return null; }
}

/* لو فيه نسخة جديدة من عامل الخدمة مستنية التفعيل (شريط «فيه تحديث جديد»)،
   نفعّلها هنا وقت تفعيل الإشعارات — لأن الاشتراك محتاج عامل خدمة فيه معالج push. */
async function freshWorker(reg) {
  try { await reg.update(); } catch (e) { /* بدون إنترنت مثلًا: نكمل بالنسخة الحالية */ }
  if (reg.waiting && navigator.serviceWorker.controller) {
    reg.waiting.postMessage({ type: 'SKIP_WAITING' });
    await new Promise(r => {
      const t = setTimeout(r, 4000);
      navigator.serviceWorker.addEventListener('controllerchange', () => { clearTimeout(t); r(); }, { once: true });
    });
  }
  return navigator.serviceWorker.ready;
}

/* الحالة الحالية على الجهاز ده */
export async function state() {
  const s = support();
  if (!s.ok) return { status: 'unsupported', reason: s.reason };
  if (Notification.permission === 'denied') return { status: 'denied' };
  const reg = await registration();
  if (!reg) return { status: 'unsupported', reason: 'no-sw' };
  const sub = await reg.pushManager.getSubscription().catch(() => null);
  return sub ? { status: 'subscribed', endpoint: sub.endpoint } : { status: 'available' };
}

/* تفعيل الإشعارات على الجهاز ده */
export async function enable() {
  const s = support();
  if (!s.ok) throw new Error(s.reason === 'ios-install' ? 'ضيف الموقع للشاشة الرئيسية الأول' : 'المتصفح ده مش بيدعم الإشعارات');
  const perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
  if (perm !== 'granted') throw new Error(perm === 'denied' ? 'المتصفح رفض الإشعارات' : 'لازم توافق على الإشعارات');
  const cfg = await api('GET', '/api/push/config');
  if (!cfg.enabled || !cfg.publicKey) throw new Error('الإشعارات مش مفعّلة على السيرفر');
  const reg0 = await registration();
  if (!reg0) throw new Error('تعذّر تحميل عامل الخدمة');
  const reg = await freshWorker(reg0);
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromB64u(cfg.publicKey) });
  await api('POST', '/api/push/subscribe', {
    endpoint: sub.endpoint,
    keys: { p256dh: b64u(sub.getKey('p256dh')), auth: b64u(sub.getKey('auth')) },
    ua: navigator.userAgent
  });
  return sub;
}

/* إيقاف الإشعارات على الجهاز ده (وباقي أجهزته لو حصل اشتراك من غير endpoint) */
export async function disable() {
  const reg = await registration();
  const sub = reg ? await reg.pushManager.getSubscription().catch(() => null) : null;
  try { await api('POST', '/api/push/unsubscribe', sub ? { endpoint: sub.endpoint } : {}); } catch (e) { /* الخادم هيتظبط مع أول مزامنة */ }
  if (sub) { try { await sub.unsubscribe(); } catch (e) { /* خلاص */ } }
}

/* مزامنة صامتة عند فتح الموقع: لو الجهاز مشترك فعلًا، نتأكد إن السيرفر عنده نفس الاشتراك
   (بعد مسح قاعدة البيانات أو تغيير المفاتيح). مفيش أي طلب إذن هنا. */
export async function sync() {
  if (Notification.permission !== 'granted') return false;
  const reg = await registration();
  if (!reg) return false;
  const sub = await reg.pushManager.getSubscription().catch(() => null);
  if (!sub) return false;
  try {
    await api('POST', '/api/push/subscribe', {
      endpoint: sub.endpoint,
      keys: { p256dh: b64u(sub.getKey('p256dh')), auth: b64u(sub.getKey('auth')) },
      ua: navigator.userAgent
    });
    return true;
  } catch (e) { return false; }
}

export const sendTest = () => api('POST', '/api/push/test', {});
