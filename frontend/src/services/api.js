/* الاتصال بالخادم الأصلي عبر /api (نفس منطق Store.api في public/js/store.js). الكوكي HttpOnly يُدار بالمتصفح. */
export async function api(method, url, body) {
  let r;
  try {
    r = await fetch(url, {
      method, credentials: 'same-origin',
      headers: method === 'GET' ? {} : { 'Content-Type': 'application/json' },
      body: method === 'GET' ? undefined : JSON.stringify(body === undefined ? {} : body)
    });
  } catch (e) { throw new Error('تعذّر الاتصال بالخادم'); }
  let j = {};
  try { j = await r.json(); } catch (e) { if (r.ok) throw new Error('تعذّر الاتصال بالخادم'); }   // رد ناقص لا يُعتبر نجاحًا
  if (!r.ok) { const e = new Error(j.error || 'حدث خطأ، حاول مرة أخرى'); e.status = r.status; e.field = j.field; e.needVerify = !!j.needVerify; e.email = j.email || '';
    e.otpDead = !!j.otpDead; e.otpExpired = !!j.otpExpired; e.triesLeft = j.triesLeft; e.retryIn = j.retryIn;   // حالة كود التحقق (3.7.0)
    throw e; }
  return j;
}
