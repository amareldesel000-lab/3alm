/* صفحة الإشعارات: كل ما يخص حجوزات المستخدم في مكان واحد. */
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../services/api';
import { useI18n } from '../context/I18nContext';
import { useStore } from '../context/StoreContext';
import { useUI } from '../context/UIContext';
import PushOptIn from '../components/PushOptIn';
import NotificationPrefs from '../components/NotificationPrefs';

export default function Notifications() {
  const { t, dateTime: fmt } = useI18n(), store = useStore(), { toast } = useUI();
  const [D, setD] = useState(null);

  const load = useCallback(async () => { try { setD(await api('GET', '/api/notifications')); } catch (e) { toast(e.message); } }, [toast]);
  useEffect(() => { load(); }, [load]);

  const markAll = async () => {
    try { await api('POST', '/api/notifications/read', {}); await load(); store.refresh(); toast('تم تعليم كل الإشعارات كمقروءة'); }
    catch (e) { toast(e.message); }
  };
  const openOne = async n => { if (n.readAt) return; try { await api('POST', '/api/notifications/read', { ids: [n.id] }); await load(); store.refresh(); } catch (e) { /* العرض يكفي */ } };

  const unread = D ? D.unread : 0;
  return (
    <div className="page-wrap narrow">
      <p className="section-label">Notifications</p>
      <div className="section-header" style={{ alignItems: 'center' }}>
        <h1 className="section-title" style={{ fontSize: '2rem' }}>{t('الإشعارات')}{unread > 0 && <span className="badge badge-green" style={{ marginInlineStart: '10px' }}>{unread}</span>}</h1>
        {unread > 0 && <button type="button" className="btn-secondary btn-small" data-notif-readall onClick={markAll}>{t('تعليم الكل كمقروء')}</button>}
      </div>
      <PushOptIn variant="compact" />
      <NotificationPrefs />
      {!D ? <p className="hint">{t('جارٍ التحميل...')}</p>
        : D.items.length === 0 ? <div className="panel"><p className="hint">{t('لا توجد إشعارات.')}</p></div>
          : <div className="notif-list">
            {D.items.map(n => (
              <Link key={n.id} to={n.link || '/'} className={'notif-item' + (n.readAt ? '' : ' unread')} data-notif={n.id} onClick={() => openOne(n)}>
                <div className="notif-head"><b>{t(n.title)}</b>{!n.readAt && <span className="notif-dot" aria-label={t('جديد')}></span>}</div>
                {n.body && <div className="notif-body" data-no-i18n>{n.body}</div>}
                <small className="hint">{fmt(n.createdAt)}</small>
              </Link>))}
          </div>}
    </div>
  );
}
