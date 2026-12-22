/* المحادثات: اللاعب يكلّم صاحب الملعب والعكس. بلا WebSocket — تحديث كل 5 ثوانٍ وهي مفتوحة. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../services/api';
import { useI18n } from '../context/I18nContext';
import { useStore } from '../context/StoreContext';
import { useUI } from '../context/UIContext';

export default function Messages() {
  const { t, dateTime: fmt } = useI18n(), store = useStore(), { toast } = useUI();
  const [params] = useSearchParams();
  const [threads, setThreads] = useState([]), [active, setActive] = useState(null), [msgs, setMsgs] = useState([]);
  const [text, setText] = useState(''), [busy, setBusy] = useState(false), [ready, setReady] = useState(false);
  const lastId = useRef(0), box = useRef(null), stick = useRef(true);

  const loadThreads = useCallback(async () => { try { const r = await api('GET', '/api/chat/threads'); setThreads(r.threads); return r.threads; } catch (e) { toast(e.message); return []; } }, [toast]);

  /* أول تحميل: القائمة + فتح محادثة من رابط صفحة الملعب أو الحجز */
  useEffect(() => {
    (async () => {
      const list = await loadThreads();
      const sid = params.get('stadium'), oid = params.get('owner');
      if (sid || oid) {
        try {
          const r = await api('POST', '/api/chat/threads', sid ? { stadiumId: sid } : { ownerId: oid });
          const th = r.thread;
          setThreads(xs => [th, ...xs.filter(x => x.id !== th.id)]);
          setActive(th.id);
        } catch (e) { toast(e.message); }
      } else if (list.length) setActive(list[0].id);
      setReady(true);
    })();
  }, []); // eslint-disable-line

  /* فتح المحادثة: جلب الرسائل + تعليمها كمقروءة */
  useEffect(() => {
    if (!active) return;
    lastId.current = 0; stick.current = true;
    (async () => {
      try {
        const r = await api('GET', '/api/chat/threads/' + active + '/messages');
        setMsgs(r.messages);
        lastId.current = r.messages.length ? r.messages[r.messages.length - 1].id : 0;
        await api('POST', '/api/chat/threads/' + active + '/read', {});
        await loadThreads(); store.refresh();
      } catch (e) { toast(e.message); }
    })();
  }, [active]); // eslint-disable-line

  /* تحديث دوري كل 5 ثوانٍ */
  useEffect(() => {
    if (!active) return;
    const iv = setInterval(async () => {
      if (document.hidden) return;
      try {
        const r = await api('GET', '/api/chat/threads/' + active + '/messages' + (lastId.current ? '?after=' + lastId.current : ''));
        if (r.messages.length) {
          setMsgs(xs => xs.concat(r.messages));
          lastId.current = r.messages[r.messages.length - 1].id;
          await api('POST', '/api/chat/threads/' + active + '/read', {});
          await loadThreads(); store.refresh();
        } else await loadThreads();
      } catch (e) { /* نحاول في الدورة التالية */ }
    }, 5000);
    return () => clearInterval(iv);
  }, [active, loadThreads]); // eslint-disable-line

  useEffect(() => { if (box.current && stick.current) box.current.scrollTop = box.current.scrollHeight; }, [msgs]);

  const send = async e => {
    e.preventDefault();
    const v = text.trim();
    if (!v || busy || !active) return;
    setBusy(true);
    try {
      const r = await api('POST', '/api/chat/threads/' + active + '/messages', { body: v });
      setMsgs(xs => xs.concat([r.message])); lastId.current = r.message.id; setText(''); stick.current = true;
      await loadThreads(); store.refresh();
    } catch (e2) { toast(e2.message); }
    setBusy(false);
  };

  const cur = threads.find(x => x.id === active) || null;
  const mine = store.me;
  return (
    <div className="page-wrap">
      <p className="section-label">Messages</p>
      <h1 className="section-title" style={{ fontSize: '2rem', marginBottom: '14px' }}>{t('الرسائل')}</h1>
      {!ready ? <p className="hint">{t('جارٍ التحميل...')}</p> : (
        <div className="chat-wrap">
          <aside className="chat-list panel">
            <h2 style={{ fontSize: '1rem', marginBottom: '10px' }}>{t('المحادثات')}</h2>
            {threads.length === 0 ? <p className="hint">{t('لا توجد محادثات بعد.')}</p> : threads.map(th => (
              <button key={th.id} type="button" className={'chat-item' + (th.id === active ? ' active' : '')} data-thread={th.id} onClick={() => setActive(th.id)}>
                <div className="chat-item-top"><b data-no-i18n>{mine && mine.role === 'owner' ? th.playerName : th.ownerName}</b>
                  {th.unread > 0 && <span className="badge badge-green">{th.unread}</span>}</div>
                {th.stadiumName && <small className="hint" data-no-i18n>{th.stadiumName}</small>}
                <small className="chat-preview" data-no-i18n>{th.lastBody || t('ابدأ المحادثة')}</small>
              </button>))}
          </aside>
          <section className="panel chat-thread">
            {!cur ? <p className="hint">{t('اختار محادثة من القائمة.')}</p> : <>
              <div className="chat-head">
                <b data-no-i18n>{mine && mine.role === 'owner' ? cur.playerName : cur.ownerName}</b>
                {cur.stadiumName && <small className="hint" data-no-i18n>{cur.stadiumName}</small>}
              </div>
              <div className="chat-msgs" ref={box} onScroll={e => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60; }}>
                {msgs.length === 0 ? <p className="hint">{t('مفيش رسائل لسه. اكتب أول رسالة.')}</p> : msgs.map(m => (
                  <div key={m.id} className={'chat-msg' + (m.mine ? ' mine' : '')}>
                    <div className="chat-bubble" data-no-i18n>{m.body}</div>
                    <small className="hint">{m.mine ? fmt(m.createdAt) : m.senderName + ' — ' + fmt(m.createdAt)}</small>
                  </div>))}
              </div>
              {mine && mine.role === 'admin'
                ? <p className="hint">{t('المسؤول يقرأ المحادثات للمراجعة فقط.')}</p>
                : <form className="chat-form" onSubmit={send}>
                  <input className="chat-input" value={text} maxLength={1000} onChange={e => setText(e.target.value)} placeholder={t('اكتب رسالتك…')} aria-label={t('اكتب رسالتك…')} />
                  <button className="btn-primary" type="submit" disabled={busy || !text.trim()} data-chat-send>{t('إرسال')}</button>
                </form>}
            </>}
          </section>
        </div>)}
      {threads.length === 0 && <p className="hint" style={{ marginTop: '14px' }}>{t('تقدر تبدأ محادثة من صفحة الملعب أو من حجوزاتك.')} <Link to="/stadiums">{t('تصفّح الملاعب')}</Link></p>}
    </div>
  );
}
