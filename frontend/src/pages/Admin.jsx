/* لوحة المسؤول. كل البيانات من /api/admin/* والخادم يرفض أي حساب غير مسؤول. */
import { Children, cloneElement, useCallback, useEffect, useRef, useState } from 'react';
import { useI18n } from '../context/I18nContext';
import { useStore } from '../context/StoreContext';
import { useUI } from '../context/UIContext';
import { useDialog } from '../context/DialogContext';
import { useValidation, R } from '../hooks/useValidation';
import { Field, FormMessage } from '../components/FormParts';
import StadiumForm from '../components/StadiumForm';
import PayQueue from '../components/PayQueue';
import CancelRequests from '../components/CancelRequests';
import AdminCommunity from '../components/AdminCommunity';
import AdminPlans from '../components/AdminPlans';
import PaySettings from '../components/PaySettings';
import { imgUrl, money } from '../utils/format';

const STATE = { active: ['confirmed', 'غير مستخدم'], used: ['done', 'تم استخدامه'], revoked: ['cancelled', 'ملغى'], expired: ['cancelled', 'منتهي الصلاحية'] };
const ROLE = { admin: 'مسؤول', owner: 'صاحب ملعب', user: 'مستخدم' };
const CODE_RULES = { label: [R.required, R.min(3)], days: [R.required, x => +x >= 1 && +x <= 90 ? '' : 'مدة الصلاحية من 1 إلى 90 يومًا'] };
const PAGE_SIZE = 12;   // عدد الصفوف في كل صفحة في كل جداول لوحة التحكم

/* حقل يلتقط حدث change الأصلي (عند مغادرة الحقل/Enter) وليس كل ضغطة مفتاح، كما في الأصل */
function CommitInput({ onCommit, ...props }) {
  const ref = useRef(), cb = useRef(onCommit); cb.current = onCommit;
  useEffect(() => { const el = ref.current, h = e => cb.current(e.target); el.addEventListener('change', h); return () => el.removeEventListener('change', h); }, []);
  return <input ref={ref} {...props} />;
}

function Table({ head, rows, empty }) {
  const { t } = useI18n();
  if (!rows.length) return <p className="hint">{t(empty)}</p>;
  // نضيف عنوان كل عمود إلى خلاياه (data-label) حتى تظهر الجداول كبطاقات على الموبايل
  const labeled = rows.map((tr, ri) => (
    <tr key={tr.key || ri}>
      {Children.map(tr.props.children, (td, ci) =>
        td && td.type === 'td'
          ? cloneElement(td, { 'data-label': head[ci] ? t(head[ci]) : '' })
          : td)}
    </tr>
  ));
  return <table className="bookings-table"><thead><tr>{head.map((h, i) => <th key={i}>{t(h)}</th>)}</tr></thead><tbody>{labeled}</tbody></table>;
}

/* شريط التنقل بين الصفحات: «السابق» / «التالي» ورقم الصفحة والإجمالي. يختفي تمامًا لو فيه صفحة واحدة. */
function Pager({ meta, onPage }) {
  const { t } = useI18n();
  if (!meta || meta.pages <= 1) return null;
  return (
    <div className="pager" role="navigation" aria-label={t('التنقل بين الصفحات')}>
      <button type="button" className="btn-secondary btn-small" data-page-prev="" disabled={meta.page <= 1} onClick={() => onPage(meta.page - 1)}>{t('السابق')}</button>
      <span className="pager-info" data-page-now={meta.page}>{t('صفحة ') + meta.page + t(' من ') + meta.pages}</span>
      <button type="button" className="btn-secondary btn-small" data-page-next="" disabled={meta.page >= meta.pages} onClick={() => onPage(meta.page + 1)}>{t('التالي')}</button>
      <span className="pager-total">{t('الإجمالي: ') + meta.total + t(' صف')}</span>
    </div>
  );
}

export default function Admin() {
  const { t, hourLabel, loc, dateTime: fmt } = useI18n();
  const store = useStore(), { api } = store;
  const { toast } = useUI(), { confirm } = useDialog();
  const [D, setD] = useState(null), [loadN, setLoadN] = useState(0);
  /* صفحة مستقلة لكل جدول: 12 صفًا في الصفحة، والترقيم في الخادم */
  const [pg, setPg] = useState({ bookings: 1, users: 1, owners: 1, stadiums: 1, messages: 1, payments: 1, codesActive: 1, codesUsed: 1, codesDead: 1 });
  const pgRef = useRef(pg); pgRef.current = pg;
  const goPage = (k, n) => setPg(x => Object.assign({}, x, { [k]: Math.max(1, n) }));
  const [editId, setEditId] = useState(null), [editVer, setEditVer] = useState(0);
  const [reveal, setReveal] = useState(null);
  const codeV = useValidation(CODE_RULES);
  const editBox = useRef(null);
  const fail = e => toast(e.message);

  const load = useCallback(async () => {
    const p = pgRef.current;
    const qs = '?size=' + PAGE_SIZE + '&' + Object.keys(p).map(k => 'p_' + k + '=' + p[k]).join('&');
    const r = await api('GET', '/api/admin/overview' + qs);
    const fix = {};
    for (const k of Object.keys(p)) { const m = r.pages && r.pages[k]; if (m && p[k] > m.pages) fix[k] = m.pages; }
    if (Object.keys(fix).length) { setPg(x => Object.assign({}, x, fix)); return; }   // لو اتحذف آخر صف في الصفحة نرجع لآخر صفحة موجودة
    setD(r); setLoadN(n => n + 1);
  }, [api]);
  useEffect(() => { load().catch(fail); }, [pg]); // eslint-disable-line
  useEffect(() => {
    const i = setInterval(() => { if (!document.hidden && (!document.activeElement || document.activeElement.tagName !== 'INPUT')) load().catch(() => {}); }, 30000);
    return () => clearInterval(i);
  }, [load]);
  useEffect(() => { if (editVer && editBox.current) editBox.current.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, [editVer]);

  const run = fn => async (...a) => { try { await fn(...a); } catch (err) { fail(err); } };
  const openEdit = id => { setEditId(id); setEditVer(v => v + 1); };

  async function createCode(e) {
    e.preventDefault();
    const r = codeV.validate(); if (!r.ok) return;
    try {
      const x = await api('POST', '/api/admin/codes', { label: r.data.label.trim(), days: parseInt(r.data.days, 10) });
      setReveal({ title: 'تم إنشاء الكود', ...x }); codeV.ref.current.elements.label.value = ''; codeV.setError('label', ''); await load();
    } catch (err) { codeV.serverError(err); }
  }
  async function copyCode() {
    try { await navigator.clipboard.writeText(reveal.code); toast('تم نسخ الكود'); }
    catch (e) { const el = document.getElementById('codeText'), s = getSelection(), rg = document.createRange(); rg.selectNodeContents(el); s.removeAllRanges(); s.addRange(rg); toast('حدّد الكود وانسخه يدويًا'); }
  }
  const act = {
    /* حذف حساب نهائيًا: لاعب، أو صاحب ملعب (يُرفض لو عنده ملاعب إلا بالخيار الصريح «مع ملاعبه»). */
    delUser: run(async u => {
      const id = u.id, owned = u.role === 'owner' ? (u.stadiums || 0) : 0;
      let withStadiums = false;
      if (owned > 0) {
        const r = await confirm(t('صاحب الملعب عنده ') + owned + t(' ملعب. احذف الملاعب الأول أو انقلها، وبعدها احذفه. أو من الخيار التاني احذفه مع كل ملاعبه.'),
          { tone: 'danger', title: 'صاحب الملعب عنده ملاعب', okLabel: 'احذف الحساب فقط', extraLabel: 'احذف الحساب وكل ملاعبه' });
        if (!r) return;
        if (r === 'extra') {
          if (!(await confirm(t('هتحذف ') + u.name + t(' وكل ملاعبه (') + owned + t(') مع كل حجوزاتهم ومواعيدهم نهائيًا. مفيش رجوع.'),
            { tone: 'danger', title: 'حذف صاحب الملعب وملاعبه', okLabel: 'احذف الكل نهائي' }))) return;
          withStadiums = true;
        }
      } else if (u.role === 'owner') {
        if (!(await confirm(t('حذف حساب صاحب الملعب ') + u.name + t(' نهائيًا؟ مفيش ملاعب على حسابه. مفيش رجوع.'), { tone: 'danger', title: 'حذف صاحب ملعب', okLabel: 'حذف نهائي' }))) return;
      } else if (!(await confirm('حذف هذا الحساب نهائيًا؟ سيُحذف معه حجوزاته ومواعيده وسجل ثقته، ويصبح البريد متاحًا للتسجيل من جديد. لا يمكن التراجع.', { tone: 'danger', title: 'حذف حساب', okLabel: 'حذف نهائي' }))) return;
      await api('DELETE', '/api/admin/users/' + id, withStadiums ? { withStadiums: true } : undefined);
      toast(withStadiums ? 'تم حذف الحساب وملاعبه' : 'تم حذف الحساب'); await load(); store.refresh();
    }),
    delStadium: run(async s => {
      if (!(await confirm(t('هتحذف ملعب ') + s.name + t(' نهائيًا مع ') + (s.bookings || 0) + t(' حجز. مفيش رجوع.'), { tone: 'danger', title: 'حذف ملعب', okLabel: 'حذف نهائي' }))) return;
      await api('DELETE', '/api/admin/stadiums/' + encodeURIComponent(s.id));
      toast('تم حذف الملعب'); if (editId === s.id) setEditId(null); await load(); store.refresh();
    }),
    sus: run(async id => { if (!(await confirm('إيقاف هذا الحساب؟ سيُسجَّل خروجه فورًا وتُخفى ملاعبه عن الجمهور.', { tone: 'danger', title: 'إيقاف حساب', okLabel: 'إيقاف الحساب' }))) return; await api('POST', '/api/admin/users/' + id + '/suspend'); toast('تم إيقاف الحساب'); await load(); store.refresh(); }),
    unsus: run(async id => { await api('POST', '/api/admin/users/' + id + '/unsuspend'); toast('تم تفعيل الحساب'); await load(); store.refresh(); }),
    revoke: run(async id => { if (!(await confirm('إلغاء هذا الكود؟ لن يمكن استخدامه بعد ذلك.', { tone: 'danger', title: 'إلغاء كود', okLabel: 'إلغاء الكود' }))) return; await api('POST', '/api/admin/codes/' + id + '/revoke'); toast('تم إلغاء الكود'); await load(); }),
    replace: run(async id => { if (!(await confirm('إنشاء كود بديل؟ سيُلغى الكود القديم إن كان ما زال صالحًا.', { title: 'كود بديل', okLabel: 'إنشاء الكود' }))) return; const x = await api('POST', '/api/admin/codes/' + id + '/replace', { days: 7 }); setReveal({ title: 'تم إنشاء الكود البديل', ...x }); await load(); window.location.hash = '#sec-codes'; }),
    cancel: run(async id => { if (!(await confirm('إلغاء هذا الحجز؟ سيُحرَّر الموعد فورًا.', { tone: 'danger', title: 'إلغاء حجز', okLabel: 'إلغاء الحجز' }))) return; await store.cancelBooking(id); toast('تم إلغاء الحجز'); await load(); }),
    delMsg: run(async id => { if (!(await confirm('حذف هذه الرسالة؟', { tone: 'danger', title: 'حذف رسالة', okLabel: 'حذف' }))) return; await api('DELETE', '/api/admin/messages/' + id); await load(); }),
    delImg: run(async p => { if (!(await confirm('حذف هذه الصورة؟', { tone: 'danger', title: 'حذف صورة', okLabel: 'حذف' }))) return; await api('DELETE', '/api/admin/stadiums/' + encodeURIComponent(editId) + '/images', { path: p }); await load(); store.refresh(); setEditVer(v => v + 1); })
  };
  const patchStadium = async (id, body, okMsg) => {
    try { await api('PATCH', '/api/admin/stadiums/' + id, body); toast(okMsg); store.refresh(); } catch (err) { fail(err); await load(); }
  };
  async function saveEdit(body) { await api('PUT', '/api/admin/stadiums/' + encodeURIComponent(editId), body); await load(); store.refresh(); setEditVer(v => v + 1); }

  if (!D) return <div className="page-wrap"><p className="section-label">Admin</p><h1 className="section-title" style={{ fontSize: '2rem', marginBottom: '6px' }}>{t('لوحة التحكم')}</h1></div>;

  /* أرقام النظرة العامة من الخادم (على كل البيانات)، مش من الصفحة الحالية */
  const S = D.stats || {};
  const codesActive = D.codesActive || (D.codes || []).filter(c => c.state === 'active');
  const codesUsed = D.codesUsed || (D.codes || []).filter(c => c.state === 'used');
  const codesDead = D.codesDead || (D.codes || []).filter(c => c.state === 'revoked' || c.state === 'expired');
  const P = k => <Pager meta={D.pages && D.pages[k]} onPage={n => goPage(k, n)} />;
  const kpis = [[S.bookings, 'إجمالي الحجوزات'], [S.confirmed, 'حجوزات مؤكدة'], [(S.bookings || 0) - (S.confirmed || 0), 'حجوزات ملغية'], [money(S.value || 0), 'قيمة الحجوزات المؤكدة'],
    [S.players, 'مستخدمون مسجّلون'], [S.owners, 'أصحاب ملاعب'], [S.activeCodes, 'أكواد غير مستخدمة'], [S.suspended, 'حسابات موقوفة'], [S.messages, 'رسائل تواصل']];
  const masked = c => <span className="mono">{'OWN-••••-••••-' + c.hint}</span>;
  const badge = s => <span className={'status ' + STATE[s][0]}>{t(STATE[s][1])}</span>;
  const stBadge = u => u.status === 'suspended' ? <span className="status cancelled">{t('موقوف')}</span> : <span className="status confirmed">{t('نشط')}</span>;
  const stBtn = u => u.role === 'admin' ? null : (
    <div className="row-actions">
      {u.status === 'suspended'
        ? <button className="btn-secondary btn-small" data-unsus={u.id} onClick={() => act.unsus(u.id)}>{t('تفعيل الحساب')}</button>
        : <button className="btn-danger btn-small" data-sus={u.id} onClick={() => act.sus(u.id)}>{t('إيقاف الحساب')}</button>}
      {u.role !== 'admin' && <button className="btn-danger btn-small" data-deluser={u.id} onClick={() => act.delUser(u)}>{t('حذف الحساب')}</button>}
    </div>);
  const replaceBtn = c => <button className="btn-secondary btn-small" data-replace={c.id} onClick={() => act.replace(c.id)}>{t('كود بديل')}</button>;
  const es = editId && D.stadiums.find(x => x.id === editId);

  return (
    <div className="page-wrap">
      <p className="section-label">Admin</p><h1 className="section-title" style={{ fontSize: '2rem', marginBottom: '6px' }}>{t('لوحة التحكم')}</h1>
      <p className="hint" style={{ marginBottom: '18px' }}>{t('كل الأرقام محسوبة من بيانات قاعدة البيانات الفعلية.')}</p>
      <nav className="admin-nav" aria-label={t('أقسام لوحة التحكم')}>
        {[['overview', 'نظرة عامة'], ['codes', 'أكواد أصحاب الملاعب'], ['owners', 'أصحاب الملاعب'], ['plans', 'خطط أصحاب الملاعب'], ['bookings', 'الحجوزات'], ['payq', 'تأكيد الدفع'], ['stadiums', 'الملاعب'], ['users', 'المستخدمون'], ['community', 'المجتمع'], ['reports', 'بلاغات المجتمع'], ['teams', 'الفرق'], ['players', 'اللاعبون'], ['activity', 'سجل النشاط'], ['messages', 'الرسائل']]
          .map(x => <a key={x[0]} className="filter-tab" href={'#sec-' + x[0]}>{t(x[1])}</a>)}
      </nav>
      <section className="admin-section" id="sec-overview"><div className="admin-grid" id="kpis">{kpis.map((k, i) => <div className="kpi" key={i}><div className="kv">{k[0]}</div><div className="kl">{t(k[1])}</div></div>)}</div></section>

      <section className="admin-section" id="sec-codes"><h2><i className="fa-solid fa-key"></i>{t(' أكواد أصحاب الملاعب')}</h2>
        <div className="panel"><h3>{t('إنشاء كود تفعيل جديد')}</h3>
          <form id="codeForm" ref={codeV.ref} className="form-grid" noValidate onSubmit={createCode}>
            <Field v={codeV} name="label" label="اسم صاحب الملعب / ملاحظة التحقق" id="clabel"><input id="clabel" name="label" placeholder={t('مثال: أحمد علي — تم التحقق هاتفيًا')} {...codeV.input('label')} /></Field>
            <Field v={codeV} name="days" label="مدة الصلاحية (بالأيام)" id="cdays"><input id="cdays" name="days" type="number" min="1" max="90" defaultValue="7" {...codeV.input('days')} /></Field>
            <div className="full"><button className="btn-primary" type="submit">{t('إنشاء كود جديد')}</button></div>
            <FormMessage v={codeV} />
          </form>
          <div id="newCode">{reveal && <div className="code-reveal"><b>{t(reveal.title)}</b><code className="code-big" id="codeText">{reveal.code}</code>
            <p className="hint warn" style={{ marginBottom: '10px' }}>{t('انسخ الكود الآن وسلّمه لصاحب الملعب بعد التحقق من بياناته. لن يظهر كاملًا مرة أخرى. ينتهي في ') + fmt(reveal.expiresAt) + '.'}</p>
            <button type="button" className="btn-primary btn-small" id="copyCode" onClick={copyCode}>{t('نسخ الكود')}</button></div>}</div></div>
        <div className="panel"><h3>{t('أكواد لم تُستخدم بعد')}</h3><div className="table-wrap" id="codesActive">
          <Table head={['الكود', 'لصالح / ملاحظة', 'الحالة', 'تاريخ الإنشاء', 'ينتهي في', '']} empty="لا توجد أكواد غير مستخدمة." rows={codesActive.map(c =>
            <tr key={c.id}><td>{masked(c)}</td><td data-no-i18n>{c.label}</td><td>{badge(c.state)}</td><td>{fmt(c.createdAt)}</td><td>{fmt(c.expiresAt)}</td>
              <td className="actions"><button className="btn-danger" data-revoke={c.id} onClick={() => act.revoke(c.id)}>{t('إلغاء الكود')}</button>{replaceBtn(c)}</td></tr>)} /></div>{P('codesActive')}</div>
        <div className="panel"><h3>{t('أكواد مستخدمة')}</h3><div className="table-wrap" id="codesUsed">
          <Table head={['الكود', 'لصالح / ملاحظة', 'الحساب الذي استخدمه', 'تاريخ الاستخدام']} empty="لا توجد أكواد مستخدمة بعد." rows={codesUsed.map(c =>
            <tr key={c.id}><td>{masked(c)}</td><td data-no-i18n>{c.label}</td><td data-no-i18n>{c.usedBy.name}<br /><small className="hint mono">{c.usedBy.email}</small></td><td>{fmt(c.usedAt)}</td></tr>)} /></div>{P('codesUsed')}</div>
        <div className="panel"><h3>{t('أكواد ملغاة أو منتهية')}</h3><div className="table-wrap" id="codesDead">
          <Table head={['الكود', 'لصالح / ملاحظة', 'الحالة', 'ينتهي في', '']} empty="لا توجد أكواد ملغاة أو منتهية." rows={codesDead.map(c =>
            <tr key={c.id}><td>{masked(c)}</td><td data-no-i18n>{c.label}</td><td>{badge(c.state)}</td><td>{fmt(c.expiresAt)}</td><td>{c.replacedBy ? <small className="hint">{t('تم إصدار بديل')}</small> : replaceBtn(c)}</td></tr>)} /></div>{P('codesDead')}</div>
      </section>

      <section className="admin-section" id="sec-owners"><h2><i className="fa-solid fa-store"></i>{t(' أصحاب الملاعب المسجلون')}</h2><div className="panel"><div className="table-wrap" id="adminOwners">        <Table head={['الاسم', 'البريد', 'الهاتف', 'الملاعب', 'كود التفعيل', 'تاريخ التسجيل', 'الحالة', '']} empty="لا يوجد أصحاب ملاعب مسجلون بعد." rows={D.owners.map(o =>
          <tr key={o.id}><td data-no-i18n>{o.name}</td><td dir="ltr">{o.email}</td><td dir="ltr">{o.phone}</td><td data-no-i18n>{o.stadiums || '—'}</td><td>{o.codeHint ? <span className="mono">{'…' + o.codeHint}</span> : '—'}</td><td>{fmt(o.createdAt)}</td><td>{stBadge(o)}</td><td>{stBtn({ id: o.id, role: 'owner', status: o.status })}</td></tr>)} /></div>{P('owners')}</div></section>

      <AdminPlans />

      <section className="admin-section" id="sec-bookings"><h2><i className="fa-solid fa-calendar-days"></i>{t(' الحجوزات')}</h2><div className="panel"><div className="table-wrap" id="adminBookings">
        <Table head={['رقم الحجز', 'الملعب', 'العميل', 'الموبايل', 'الموعد', 'السعر', 'الحالة', '']} empty="لا توجد حجوزات بعد." rows={D.bookings.map(b => {
          const c = store.canCancel(b, { role: 'admin' });
          return <tr key={b.id}><td><small className="mono">{b.id}</small></td><td>{t(b.stadiumName)}</td><td data-no-i18n>{b.name}<br /><small className="hint mono">{b.userEmail || ''}</small></td><td dir="ltr">{b.phone}</td>
            <td>{t(b.date + ' ' + hourLabel(b.hour) + ' (' + b.duration + 'س)')}</td><td>{money(b.price)}</td>
            <td><span className={'status ' + (b.status === 'confirmed' ? 'confirmed' : b.status === 'pending_payment' ? 'pending' : 'cancelled')}>{t(b.status === 'confirmed' ? 'مؤكد' : b.status === 'pending_payment' ? 'بانتظار الدفع' : b.status === 'expired' ? 'انتهت مهلة الدفع' : 'ملغي')}</span></td>
            <td>{c.ok && <button className="btn-danger" data-cb={b.id} onClick={() => act.cancel(b.id)}>{t('إلغاء')}</button>}</td></tr>;
        })} /></div>{P('bookings')}</div></section>

      <section className="admin-section" id="sec-cancelreq"><CancelRequests base="/api/admin" onChange={load} /></section>
      <section className="admin-section" id="sec-payq"><PayQueue base="/api/admin" onChange={load} /></section>

      {((D.pages && D.pages.payments ? D.pages.payments.total : (D.payments || []).length) > 0) && <section className="admin-section" id="sec-payments"><h2><i className="fa-solid fa-credit-card"></i>{t(' المدفوعات')}</h2><div className="panel"><div className="table-wrap" id="adminPayments">
        <Table head={['رقم الدفعة', 'رقم الحجز', 'العميل', 'المبلغ', 'الحالة', 'ملاحظة مراجعة']} empty="" rows={D.payments.map(p => <tr key={p.id}><td><small className="mono">{p.id}</small></td><td><small className="mono">{p.bookingId}</small></td><td dir="ltr">{p.userEmail}</td><td>{money(p.amount)}</td>
          <td><span className={'status pay-' + p.status}>{t({ pending: 'بانتظار الدفع', paid: 'مدفوع', failed: 'فشل الدفع', cancelled: 'ملغي', expired: 'انتهت المهلة', refunded: 'مسترد' }[p.status])}</span></td><td>{p.reviewNote ? <small className="hint warn mono">{p.reviewNote}</small> : '—'}</td></tr>)} /></div>{P('payments')}</div></section>}

      <section className="admin-section" id="sec-stadiums"><h2><i className="fa-solid fa-futbol"></i>{t(' الملاعب')}</h2><div className="panel"><div className="table-wrap" id="adminStadiums">
        <Table head={['الملعب', 'صاحب الملعب', 'الموقع', 'السعر/ساعة', 'متاح للحجز', 'منشور', 'حجوزات مؤكدة', '']} empty="" rows={D.stadiums.map(s => {
          const k = s.id + ':' + loadN;
          return <tr key={s.id}><td data-no-i18n>{s.name}</td><td {...(s.ownerName ? { 'data-no-i18n': '' } : {})}>{s.ownerName || t('المنصة')}</td><td data-no-i18n>{loc(s)}</td>
            <td><CommitInput key={k + 'p'} className="inline-input" type="number" min="1" defaultValue={s.price} data-price={s.id} aria-label={t('سعر ') + s.name}
              onCommit={el => { const v = parseInt(el.value, 10); if (v > 0) patchStadium(s.id, { price: v }, 'تم تحديث السعر'); else { toast('أدخل سعرًا صحيحًا'); load().catch(fail); } }} /></td>
            <td><label><input key={k + 'b'} type="checkbox" data-bk={s.id} defaultChecked={s.bookable} onChange={e => patchStadium(s.id, { bookable: e.target.checked }, 'تم التحديث')} />{t(' نعم')}</label></td>
            <td><label><input key={k + 'u'} type="checkbox" data-pub={s.id} defaultChecked={s.published} onChange={e => patchStadium(s.id, { published: e.target.checked }, 'تم التحديث')} />{t(' نعم')}</label></td>
            <td>{s.confirmed || 0}</td><td><div className="row-actions"><button className="btn-secondary btn-small" data-edit={s.id} onClick={() => openEdit(s.id)}>{t('تعديل')}</button><button className="btn-danger btn-small" data-delstadium={s.id} onClick={() => act.delStadium(s)}>{t('حذف')}</button></div></td></tr>;
        })} /></div>{P('stadiums')}
        <div className="panel" id="adminEdit" ref={editBox} hidden={!es} style={undefined}>{es && <>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', marginBottom: '14px' }}><h3 style={{ margin: 0 }}>{t('تعديل بيانات الملعب — ')}<span data-no-i18n>{es.name}</span></h3><button type="button" className="btn-secondary btn-small" data-aclose="1" onClick={() => setEditId(null)}>{t('إغلاق')}</button></div>
          <StadiumForm stadium={es} formId="adminEditForm" version={editVer} onSave={saveEdit} />
          {es.paySettings && <div style={{ marginTop: '22px' }}><PaySettings s={es} base={'/api/admin/stadiums/' + encodeURIComponent(es.id) + '/payment'} onSaved={() => { load(); store.refresh(); }} /></div>}
          <h3 style={{ margin: '22px 0 10px' }}>{t('صور الملعب')}</h3>
          {es.images.length ? <div className="thumbs">{es.images.map(p => <div className="thumb" key={p}><img src={imgUrl(p)} alt="" /><button type="button" data-adel={p} aria-label={t('حذف')} onClick={() => act.delImg(p)}>×</button></div>)}</div> : <p className="hint">{t('لا توجد صور.')}</p>}
        </>}</div></div></section>

      <section className="admin-section" id="sec-users"><h2><i className="fa-solid fa-users"></i>{t(' المستخدمون')}</h2><div className="panel"><div className="table-wrap" id="adminUsers">
        <Table head={['الاسم', 'البريد', 'الموبايل', 'الدور', 'تاريخ التسجيل', 'عدد الحجوزات', 'الحالة', '']} empty="لا يوجد مستخدمون." rows={D.users.map(u =>
          <tr key={u.id}><td data-no-i18n>{u.name}</td><td dir="ltr">{u.email}</td><td dir="ltr">{u.phone || '—'}</td><td>{t(ROLE[u.role])}</td><td>{fmt(u.createdAt)}</td><td>{u.bookings}</td><td>{stBadge(u)}</td><td>{stBtn(u)}</td></tr>)} /></div>{P('users')}</div></section>

      <AdminCommunity />
      <section className="admin-section" id="sec-messages"><h2><i className="fa-regular fa-envelope"></i>{t(' رسائل التواصل')}</h2><div className="panel" id="adminMessages">
        {D.messages.length ? D.messages.map(m =>
          <div className="msg-item" key={m.id}><div style={{ display: 'flex', justifyContent: 'space-between', gap: '10px' }}><div><h4 data-no-i18n>{m.subject}</h4><small data-no-i18n>{m.name + ' — '}<span dir="ltr">{m.email}</span>{' — ' + fmt(m.createdAt)}</small></div><button className="btn-danger" data-dm={m.id} onClick={() => act.delMsg(m.id)}>{t('حذف')}</button></div><p data-no-i18n>{m.message}</p></div>)
          : <p className="hint">{t('لا توجد رسائل.')}</p>}
        {P('messages')}
      </div></section>
    </div>
  );
}
