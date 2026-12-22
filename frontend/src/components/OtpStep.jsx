import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../context/I18nContext';

/* خطوة كود التحقق بعد كلمة المرور (3.7.0).
   البريد ظاهر عشان اللاعب يتأكد إنه صح، 5 أرقام بس، إعادة إرسال بعدّاد،
   وأخطاء واضحة. الحقل numeric عشان كيبورد الموبايل يفتح على الأرقام. */
export default function OtpStep({ email, resendIn, onVerify, onResend, onBack }) {
  const { t } = useI18n();
  const [code, setCode] = useState('');
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(Number(resendIn) > 0 ? Number(resendIn) : 60);
  const [rb, setRb] = useState(false);
  const box = useRef(null);

  useEffect(() => { if (box.current) box.current.focus(); }, []);
  useEffect(() => {   // العدّاد: ثانية كل مرة لحد ما يخلص
    if (wait <= 0) return undefined;
    const id = setInterval(() => setWait(w => (w > 0 ? w - 1 : 0)), 1000);
    return () => clearInterval(id);
  }, [wait]);

  async function submit(e) {
    e.preventDefault();
    if (busy) return;
    if (!/^\d{5}$/.test(code)) { setErr('اكتب الأرقام الخمسة اللي في الرسالة'); return; }
    setBusy(true); setErr(''); setNote('');
    try { await onVerify(code); }
    catch (e2) {
      setBusy(false);
      setErr(e2.message || 'الكود غير صحيح');
      if (e2.otpDead || e2.otpExpired) setWait(0);   // الكود مات: نفتح إعادة الإرسال على طول
    }
  }

  async function resend() {
    if (rb || busy || wait > 0) return;
    setRb(true); setErr(''); setNote('');
    try {
      const r = await onResend();
      setWait(Number(r && r.resendIn) > 0 ? Number(r.resendIn) : 60);
      setNote('تم إرسال كود جديد على بريدك.');
      setCode('');
      if (box.current) box.current.focus();
    } catch (e2) {
      setErr(e2.message || 'تعذّر إرسال الكود');
      if (e2.retryIn) setWait(Number(e2.retryIn));
    }
    setRb(false);
  }

  return (
    <div className="otp-block">
      <p className="hint">{t('بعتنالك كود من 5 أرقام على بريدك. اكتبه عشان تكمّل الدخول.')}</p>
      <p className="otp-email" dir="ltr">{email}</p>
      <form className="form-stack" noValidate onSubmit={submit}>
        <div className={'form-group' + (err ? ' invalid' : '')}>
          <label htmlFor="otpcode">{t('كود التحقق')}</label>
          <input id="otpcode" ref={box} className="otp-input" type="text" inputMode="numeric" pattern="[0-9]*" placeholder="•••••"
            autoComplete="one-time-code" maxLength={5} dir="ltr" value={code} aria-invalid={err ? 'true' : 'false'}
            onChange={e => { setCode(e.target.value.replace(/\D/g, '').slice(0, 5)); if (err) setErr(''); }} />
          <div className="field-error" role="alert">{err ? t(err) : ''}</div>
        </div>
        <button className="btn-primary btn-block" type="submit" disabled={busy || code.length !== 5}>{t('تأكيد الدخول')}</button>
        <div className="otp-foot">
          <button type="button" className="btn-secondary btn-block" disabled={rb || wait > 0} onClick={resend}>
            {wait > 0 ? t('إعادة الإرسال بعد') + ' ' + wait + ' ' + t('ثانية') : t('إعادة إرسال الكود')}
          </button>
          {onBack && <button type="button" className="btn-secondary btn-block" onClick={onBack} disabled={busy}>{t('رجوع')}</button>}
        </div>
        {note && <p className="hint" role="status">{t(note)}</p>}
      </form>
    </div>
  );
}
