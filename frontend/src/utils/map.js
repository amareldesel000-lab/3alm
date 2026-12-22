/* روابط خرائط جوجل — بدون أي مكتبة وبدون مفتاح API، ولا أي خريطة مدمجة في الصفحة.
   الموقع بيتفتح في تبويب جديد على خرائط جوجل عند إحداثيات الملعب. */
export const hasCoords = s => !!s && typeof s.lat === 'number' && typeof s.lng === 'number' && Number.isFinite(s.lat) && Number.isFinite(s.lng);
export const gmapsLink = (lat, lng) => 'https://www.google.com/maps?q=' + lat + ',' + lng;
/* قبول رقم من نص حر؛ null إن لم يكن رقمًا صالحًا */
export const num = v => { if (typeof v === 'number') return Number.isFinite(v) ? v : null; const x = String(v == null ? '' : v).trim(); return x !== '' && Number.isFinite(+x) ? +x : null; };
export const latOk = v => { const n = num(v); return n !== null && n >= -90 && n <= 90; };
export const lngOk = v => { const n = num(v); return n !== null && n >= -180 && n <= 180; };
