import { useI18n } from '../context/I18nContext';
import { useStore } from '../context/StoreContext';
import { useValidation, R } from '../hooks/useValidation';
import { Field, FormMessage } from '../components/FormParts';
import { POLICY } from '../config';

const RULES = { name: [R.required, R.min(3)], email: [R.required, R.email], subject: [R.required, R.min(3)], message: [R.required, R.min(10)] };

export default function Contact() {
  const { t } = useI18n();
  const { me: u, addMessage } = useStore();
  const v = useValidation(RULES, true);
  /* أرقام التواصل من policy.json — كل رقم رابط اتصال مباشر (tel:) */
  const phones = (POLICY.supportPhones || (POLICY.supportPhone ? [POLICY.supportPhone] : [])).filter(Boolean);

  async function submit(e) {
    e.preventDefault();
    const r = v.validate(), btn = e.currentTarget.querySelector('button[type=submit]');
    if (!r.ok) return v.message('err', 'يرجى تصحيح الحقول المحددة');
    btn.disabled = true;
    try {
      await addMessage({ name: r.data.name.trim(), email: r.data.email.trim(), subject: r.data.subject.trim(), message: r.data.message.trim() });
      Array.from(v.ref.current.elements).forEach(x => { if (x.name) x.value = ''; });   // كما في الأصل: تفريغ الحقول (حتى المعبّأة تلقائيًا)
      v.clearValid(); v.message('ok', 'تم إرسال رسالتك بنجاح، شكرًا لتواصلك معنا');
    } catch (err) { v.serverError(err); }
    btn.disabled = false;
  }

  return (
    <div className="page-wrap mid">
      <p className="section-label">Contact</p><h1 className="section-title" style={{ fontSize: '2rem', marginBottom: '8px' }}>{t('تواصل معنا')}</h1>
      <p className="hint" style={{ marginBottom: '16px' }}>{t('لأي استفسار عن الحجز أو إضافة ملعبك للمنصة، راسلنا وسنرد في أقرب وقت.')}</p>
      <div className="panel" style={{ marginBottom: '20px' }}>
        <dl className="pay-dl" style={{ margin: 0 }}>
          <dt>{t('البريد الإلكتروني')}</dt><dd><a href={'mailto:' + POLICY.supportEmail} dir="ltr">{POLICY.supportEmail}</a></dd>
          <dt>{t('الهاتف')}</dt>
          <dd>
            {phones.length
              ? <span className="contact-phones">{phones.map(ph => <a key={ph} className="contact-phone" href={'tel:' + ph} dir="ltr"><i className="fa-solid fa-phone" aria-hidden="true"></i>{ph}</a>)}</span>
              : t('[يُضاف رقم الهاتف — لم يُحدَّد بعد]')}
          </dd>
          <dt>{t('العنوان')}</dt><dd>{POLICY.supportAddress}</dd>
        </dl>
      </div>
      <div className="panel"><form id="contactForm" ref={v.ref} className="form-grid" noValidate onSubmit={submit}>
        <Field v={v} name="name" label="الاسم" id="cname"><input id="cname" name="name" autoComplete="name" defaultValue={u ? u.name : ''} {...v.input('name')} /></Field>
        <Field v={v} name="email" label="البريد الإلكتروني" id="cemail"><input id="cemail" name="email" type="email" dir="ltr" autoComplete="email" defaultValue={u ? u.email : ''} {...v.input('email')} /></Field>
        <Field v={v} name="subject" label="الموضوع" id="csubject" full><input id="csubject" name="subject" {...v.input('subject')} /></Field>
        <Field v={v} name="message" label="الرسالة" id="cmsg" full><textarea id="cmsg" name="message" rows="6" {...v.input('message')} /></Field>
        <div className="full"><button className="btn-primary" type="submit">{t('إرسال الرسالة')}</button></div>
        <p className="hint full" id="contactNote"></p>
        <FormMessage v={v} />
      </form></div>
    </div>
  );
}
