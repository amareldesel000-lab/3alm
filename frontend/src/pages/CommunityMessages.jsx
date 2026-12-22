/* رسايل المجتمع: قائمة المحادثات + المحادثة نفسها + إرسال + حظر وإبلاغ.
   بلا WebSocket في الواجهة: تحديث كل 5 ثوانٍ زي صفحة رسايل الملاعب، فلو الشبكة
   منعت الـsocket الموقع شغال عادي. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../services/api';
import { useI18n } from '../context/I18nContext';
import { useStore } from '../context/StoreContext';
import { useUI } from '../context/UIContext';
import Seo from '../components/Seo';
import { EmptyState } from '../components/FormParts';

export default function CommunityMessages() {
  const { t, dateTime: fmt } = useI18n(), { toast } = useUI(), { refresh } = useStore();
  const [sp] = useSearchParams();
  const [convs, setConvs] = useState([]), [active, setActive] = useState(+sp.get('c') || 0), [msgs, setMsgs] = useState([]);
  const [text, setText] = useState(''), [ready, setReady] = useState(false);
  const box = useRef(null);

  const loadConvs = useCallback(async () => {
    try { const r = await api('GET', '/api/community/conversations'); setConvs(r.conversations); return r.conversations; }
    catch (e) { toast(e.message); return []; }
  }, [toast]);

  const loadMsgs = useCallback(async id => {
    if (!id) return;
    try {
      const r = await api('GET', '/api/community/conversations/' + id + '/messages');
      setMsgs(r.messages);
      await api('POST', '/api/community/conversations/' + id + '/read', {});
    } catch (e) { toast(e.message); }
  }, [toast]);

  useEffect(() => {
    (async () => { const list = await loadConvs(); if (!active && list.length) setActive(list[0].id); setReady(true); })();
  }, []); // eslint-disable-line
  useEffect(() => { if (active) loadMsgs(active); }, [active, loadMsgs]);
  useEffect(() => {
    const iv = setInterval(() => { if (!document.hidden && active) loadMsgs(active); }, 5000);
    return () => clearInterval(iv);
  }, [active, loadMsgs]);
  useEffect(() => { if (box.current) box.current.scrollTop = box.current.scrollHeight; }, [msgs]);

  const send = async e => {
    e.preventDefault();
    if (!text.trim()) return;
    try { await api('POST', '/api/community/conversations/' + active + '/messages', { body: text }); setText(''); await loadMsgs(active); await loadConvs(); refresh(); }
    catch (err) { toast(err.message); }
  };
  const block = async () => {
    const other = (convs.find(c => c.id === active) || {}).withIds || [];
    if (!other.length) return;
    try { await api('POST', '/api/community/blocks', { userId: other[0] }); toast(t('تم الحظر')); }
    catch (e) { toast(e.message); }
  };
  const report = async () => {
    const other = (convs.find(c => c.id === active) || {}).withIds || [];
    if (!other.length) return;
    try { await api('POST', '/api/community/reports', { targetType: 'user', targetId: String(other[0]), reason: 'harassment' }); toast(t('تم إرسال البلاغ')); }
    catch (e) { toast(e.message); }
  };

  return (
    <>
      <Seo title={t('رسايلي')} canonical="/community/messages" robots="noindex,nofollow" />
      <div className="page-wrap">
        <h1 style={{ marginBottom: '12px' }}>{t('رسايلي')}</h1>
        {!ready ? <p className="hint">{t('جارٍ التحميل…')}</p>
          : convs.length === 0 ? <EmptyState msg={t('مفيش محادثات لسه.')}><Link className="btn-primary" to="/community">{t('تصفّح المجتمع')}</Link></EmptyState>
            : <div className="chat-wrap">
              <aside className="chat-list">
                {convs.map(c => (
                  <button key={c.id} className={'chat-item' + (c.id === active ? ' active' : '')} onClick={() => setActive(c.id)}>
                    <div className="chat-item-top"><b data-no-i18n>{c.withName}</b>{c.unread > 0 && <span className="nav-badge">{c.unread}</span>}</div>
                    <div className="chat-preview" data-no-i18n>{c.lastBody || '—'}</div>
                  </button>
                ))}
              </aside>
              <section className="chat-thread">
                <div className="chat-head" style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', alignItems: 'center' }}>
                  <b data-no-i18n>{(convs.find(c => c.id === active) || {}).withName || ''}</b>
                  <span><button className="btn-small btn-secondary" onClick={block}>{t('حظر')}</button>{' '}
                    <button className="btn-small btn-danger" onClick={report}>{t('إبلاغ')}</button></span>
                </div>
                <div className="chat-msgs" ref={box}>
                  {msgs.map(m => (
                    <div key={m.id} className={'chat-msg' + (m.mine ? ' mine' : '')}>
                      <div className="chat-bubble" data-no-i18n>{m.body}</div>
                      <div className="hint">{fmt(m.createdAt)}</div>
                    </div>
                  ))}
                </div>
                <form className="chat-form" onSubmit={send}>
                  <input className="chat-input" value={text} onChange={e => setText(e.target.value)} placeholder={t('اكتب رسالة…')} maxLength="1000" />
                  <button className="btn-primary" type="submit">{t('إرسال')}</button>
                </form>
              </section>
            </div>}
      </div>
    </>
  );
}
