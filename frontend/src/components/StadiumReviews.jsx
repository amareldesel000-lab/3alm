/* تقييمات الملعب: المتوسط والتوزيع والتقييمات، ونموذج للتقييم لو اللاعب عنده حجز مؤكد انتهى موعده.
   القراءة عامة لأي زائر، والكتابة بتتحقق على الخادم (حجز مؤكد + نفس الملعب + مرة واحدة). */
import { useCallback, useEffect, useState } from 'react';
import { api } from '../services/api';
import { useI18n } from '../context/I18nContext';
import { useUI } from '../context/UIContext';

const stars = n => '★★★★★'.slice(0, Math.max(0, Math.min(5, Math.round(n)))) + '☆☆☆☆☆'.slice(0, 5 - Math.max(0, Math.min(5, Math.round(n))));
const started = b => Date.parse(b.date + 'T' + String(b.hour).padStart(2, '0') + ':00:00Z') < Date.now();

export default function StadiumReviews({ stadiumId, me }) {
  const { t } = useI18n(), { toast } = useUI();
  const [D, setD] = useState(null), [mine, setMine] = useState([]);
  const [open, setOpen] = useState(false), [rating, setRating] = useState(5), [comment, setComment] = useState(''), [bookingId, setBookingId] = useState(''), [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { setD(await api('GET', '/api/stadiums/' + encodeURIComponent(stadiumId) + '/reviews?limit=20')); } catch (e) { /* الصفحة تكمل بدونها */ }
  }, [stadiumId]);
  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (!me || me.role !== 'user') return;
    api('GET', '/api/bookings/mine').then(r => {
      const list = (r.bookings || []).filter(b => b.stadiumId === stadiumId && b.status === 'confirmed' && started(b));
      setMine(list);
      if (list.length) setBookingId(list[0].id);
    }).catch(() => {});
  }, [me, stadiumId]);

  const submit = async e => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      await api('POST', '/api/stadiums/' + encodeURIComponent(stadiumId) + '/reviews', { bookingId, rating, comment });
      toast('تم تسجيل تقييمك، شكرًا');
      setOpen(false); setComment(''); setRating(5); setMine(l => l.filter(b => b.id !== bookingId)); setBookingId('');
      await load();
    } catch (err) { toast(err.message); }
    setBusy(false);
  };

  if (!D) return null;
  const s = D.summary;
  return (
    <div className="panel" id="stadiumReviews">
      <h2><i className="fa-regular fa-star"></i> {t('تقييمات اللاعبين')} {s.count > 0 && <small className="hint" style={{ marginInlineStart: '8px' }}>{s.avg} / 5 · {s.count} {t('تقييم')}</small>}</h2>
      {s.count > 0 && <p className="review-stars" style={{ fontSize: '1.1rem', margin: '4px 0 12px' }} title={s.avg + '/5'}>{stars(s.avg)}</p>}
      {s.count === 0 && <p className="hint" style={{ marginBottom: '12px' }}>{t('مفيش تقييمات لسه. أول من يلعب هنا يقيّم الملعب.')}</p>}

      {me && me.role === 'user' && mine.length > 0 && (open
        ? <form className="panel" onSubmit={submit} style={{ marginBottom: '14px' }} id="reviewForm">
          <h3 style={{ margin: '0 0 10px', fontSize: '1rem' }}>{t('قيّم الملعب')}</h3>
          {mine.length > 1 && <div className="form-group"><label htmlFor="rvb">{t('الحجز')}</label>
            <select id="rvb" value={bookingId} onChange={e => setBookingId(e.target.value)}>
              {mine.map(b => <option key={b.id} value={b.id}>{b.date + ' — ' + b.hour + ':00'}</option>)}
            </select></div>}
          <div className="form-group"><label htmlFor="rvr">{t('التقييم')}</label>
            <select id="rvr" value={rating} onChange={e => setRating(+e.target.value)}>
              {[5, 4, 3, 2, 1].map(n => <option key={n} value={n}>{stars(n) + '  (' + n + '/5)'}</option>)}
            </select></div>
          <div className="form-group"><label htmlFor="rvc">{t('تعليق (اختياري)')}</label>
            <textarea id="rvc" maxLength="600" rows="3" value={comment} onChange={e => setComment(e.target.value)} placeholder={t('إيه رأيك في الملعب؟ الأرضية، النور، النضافة...')} /></div>
          <div className="modal-actions"><button className="btn-primary" type="submit" disabled={busy}>{t('ابعت التقييم')}</button>
            <button className="btn-secondary" type="button" onClick={() => setOpen(false)}>{t('إلغاء')}</button></div>
        </form>
        : <button className="btn-secondary" type="button" id="writeReview" style={{ marginBottom: '14px' }} onClick={() => setOpen(true)}>{t('قيّم الملعب')}</button>)}

      {D.reviews.length > 0 && <div className="reviews-list">
        {D.reviews.map(r => <div className="review-item" key={r.id} data-review={r.id}>
          <div className="review-head"><b data-no-i18n>{r.name}</b> <span className="review-stars">{stars(r.rating)}</span></div>
          {r.comment && <p className="review-body" data-no-i18n>{r.comment}</p>}
          <small className="hint">{new Date(r.createdAt).toLocaleDateString('ar-EG')}</small>
        </div>)}
      </div>}
    </div>
  );
}
