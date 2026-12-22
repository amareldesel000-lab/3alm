/* عرض تجريبي لصفحات الدفع — لمراجعة الموقع بدون حساب وبدون أي خصم أو حجز حقيقي.
   الصفحة كلها محلية: مفيش أي طلب للـ API، ومفيش أي عملية تُنشئ حجزًا أو تحرّك فلوس.
   تُستخدم فيها أرقام بطاقات اختبار Paymob الرسمية (developers.paymob.com ← Test Credentials). */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useI18n } from '../context/I18nContext';
import { CONFIG } from '../config';
import { money } from '../utils/format';

const DEMO = {
  bookingId: 'BK-DEMO0001',
  stadium: { name: 'ملعب النور (بيانات تجريبية)', location: 'سوهاج — حي غرب' },
  date: '2026-12-18',
  hour: 20,
  duration: 1,
  price: 100
};
const CARDS = [
  { brand: 'Mastercard', number: '5123 4567 8901 2346', cvv: '123', exp: '01 / 39' },
  { brand: 'Mastercard', number: '5123 4500 0000 0008', cvv: '123', exp: '01 / 39' },
  { brand: 'Visa', number: '4111 1111 1111 1111', cvv: '123', exp: '01 / 39' }
];
const ICON = { card: 'fa-regular fa-credit-card' };

export default function DemoCheckout() {
  const { EN } = useI18n();
  const L = (ar, en) => (EN ? en : ar);
  const [step, setStep] = useState('pick');          // pick → card → done
  const [card, setCard] = useState({ number: CARDS[0].number, name: 'Test Account', exp: CARDS[0].exp, cvv: CARDS[0].cvv });
  const [busy, setBusy] = useState(false);

  const pay = () => { setBusy(true); setTimeout(() => { setBusy(false); setStep('done'); }, 900); };   // محاكاة فقط

  return (
    <div className="page-wrap mid">
      <p className="section-label">Demo</p>
      <h1 className="section-title" style={{ fontSize: '2rem', marginBottom: '8px' }}>{L('عرض تجريبي لصفحة الدفع', 'Demo checkout')}</h1>
      <div className="hint warn pay-test" style={{ marginBottom: '18px' }}>
        <i className="fa-solid fa-flask"></i>{' '}
        {L('دي صفحة عرض للمراجعة فقط: البيانات تجريبية، ولا يتم إنشاء أي حجز، ولا يتم خصم أي مبلغ من أي بطاقة.', 'This page is for review only: the data is sample data, no booking is created and no money is charged to any card.')}
      </div>

      <div className="book-layout pay-layout">
        <div className="panel pay-summary">
          <div className="pay-stadium">
            <div><h3>{L(DEMO.stadium.name, 'Al-Nour pitch (sample data)')}</h3><p className="hint"><i className="fa-solid fa-location-dot"></i> {L(DEMO.stadium.location, 'Sohag — West district')}</p></div>
          </div>
          <dl className="pay-dl">
            <dt>{L('رقم الحجز', 'Booking number')}</dt><dd><code className="pay-ref">{DEMO.bookingId}</code></dd>
            <dt>{L('التاريخ', 'Date')}</dt><dd dir="ltr">{DEMO.date}</dd>
            <dt>{L('وقت البداية', 'Start time')}</dt><dd dir="ltr">{DEMO.hour}:00</dd>
            <dt>{L('وقت النهاية', 'End time')}</dt><dd dir="ltr">{DEMO.hour + DEMO.duration}:00</dd>
            <dt>{L('المدة', 'Duration')}</dt><dd>{L(DEMO.duration + ' ساعة', DEMO.duration + ' hour')}</dd>
            <dt>{L('حالة الدفع', 'Payment status')}</dt><dd>{step === 'done' ? L('مدفوع (تجريبي)', 'Paid (demo)') : L('بانتظار الدفع', 'Awaiting payment')}</dd>
          </dl>
          <div className="pay-total"><span>{L('الإجمالي', 'Total')}</span><b>{money(DEMO.price)}</b></div>
        </div>

        <aside className="panel summary pay-aside">
          <h3>{L('الدفع', 'Payment')}</h3>
          <div className="total"><span>{L('المبلغ المطلوب', 'Amount due')}</span><b>{money(DEMO.price)}</b></div>

          {step === 'done' ? <>
            <div className="pay-state ok"><i className="fa-solid fa-circle-check"></i><h3>{L('تم الدفع (تجريبي)', 'Payment complete (demo)')}</h3>
              <p className="hint">{L('في الموقع الحقيقي بيتأكد الحجز هنا ويظهر في «حجوزاتي». مفيش أي حجز اتعمل في العرض ده.', 'On the real site the booking is confirmed here and shows up in “My bookings”. No booking was created in this demo.')}</p></div>
            <button className="btn-secondary btn-block" type="button" onClick={() => setStep('pick')}>{L('إعادة العرض', 'Restart demo')}</button>
          </> : step === 'card' ? <>
            <p className="pay-step"><b>2</b> {L('بيانات البطاقة (صفحة Paymob في الموقع الحقيقي)', 'Card details (Paymob’s page on the real site)')}</p>
            <label className="pay-label" htmlFor="dnum">{L('رقم البطاقة', 'Card number')}</label>
            <input id="dnum" className="pay-input" dir="ltr" value={card.number} onChange={e => setCard({ ...card, number: e.target.value })} autoComplete="off" />
            <label className="pay-label" htmlFor="dname">{L('الاسم على البطاقة', 'Name on card')}</label>
            <input id="dname" className="pay-input" dir="ltr" value={card.name} onChange={e => setCard({ ...card, name: e.target.value })} autoComplete="off" />
            <div style={{ display: 'flex', gap: '10px' }}>
              <div style={{ flex: 1 }}><label className="pay-label" htmlFor="dexp">{L('تاريخ الانتهاء', 'Expiry')}</label>
                <input id="dexp" className="pay-input" dir="ltr" value={card.exp} onChange={e => setCard({ ...card, exp: e.target.value })} autoComplete="off" /></div>
              <div style={{ flex: 1 }}><label className="pay-label" htmlFor="dcvv">CVV</label>
                <input id="dcvv" className="pay-input" dir="ltr" value={card.cvv} onChange={e => setCard({ ...card, cvv: e.target.value })} autoComplete="off" /></div>
            </div>
            <button className="btn-primary btn-block pay-btn" type="button" disabled={busy} onClick={pay}>
              {busy ? <><span className="pay-spinner sm" aria-hidden="true"></span>{L('جاري تحويلك لصفحة الدفع...', 'Redirecting you to the payment page…')}</> : <><i className="fa-solid fa-lock"></i>{' '}{L('ادفع الآن', 'Pay now')} · {money(DEMO.price)}</>}
            </button>
            <p className="hint pay-secure"><i className="fa-solid fa-shield-halved"></i> {L('في الموقع الحقيقي الدفع بيتم على صفحة Paymob الآمنة، والمنصة لا تطّلع على بيانات البطاقة ولا تحفظها.', 'On the real site the payment happens on Paymob’s secure page. The platform never sees or stores your card details.')}</p>
            <button className="pay-link" type="button" onClick={() => setStep('pick')}>{L('تراجع', 'Back')}</button>
          </> : <> 

            <p className="pay-step"><b>1</b> {L('اختر وسيلة الدفع', 'Choose a payment method')}</p>
            <div className="pay-methods">
              <button type="button" className="pay-method" onClick={() => setStep('card')}><i className={ICON.card}></i><span>{L('بطاقة / محفظة (Paymob)', 'Card / wallet (Paymob)')}</span></button>
            </div>
            <p className="hint">{L('في الموقع الحقيقي الدفع بالبطاقة بس: صاحب الملعب يقدر يوقف الدفع الإلكتروني لملعبه، وقتها الحجز يتأكد ويدفع اللاعب في الملعب.', 'On the real site card payment is the only online method: a pitch owner can switch online payment off, and then bookings confirm immediately and the player pays at the pitch.')}</p>
          </>}
        </aside>
      </div>

      <div className="panel" style={{ marginTop: '20px' }}>
        <h3 style={{ marginBottom: '10px' }}>{L('بطاقات اختبار Paymob (وضع الاختبار)', 'Paymob test cards (test mode)')}</h3>
        <div className="table-wrap"><table className="bookings-table"><thead><tr><th>{L('النوع', 'Type')}</th><th>{L('الرقم', 'Number')}</th><th>{L('التاريخ', 'Date')}</th><th>CVV</th></tr></thead>
          <tbody>{CARDS.map(c => <tr key={c.number}><td>{c.brand}</td><td dir="ltr"><code>{c.number}</code></td><td dir="ltr">{c.exp}</td><td dir="ltr">{c.cvv}</td></tr>)}</tbody>
        </table></div>
        <p className="hint">{L('محفظة موبايل تجريبية: 01010101010 — كود المحفظة 123456 وOTP 123456. المصدر: توثيق Paymob الرسمي (Test Credentials).', 'Test mobile wallet: 01010101010, wallet PIN 123456, OTP 123456. Source: Paymob’s official Test Credentials page.')}</p>
        <p className="hint">{L('الاسترداد في الموقع الحقيقي: كامل قبل الموعد بـ ' + CONFIG.cancelHoursBefore + ' ساعة أو أكثر، وبيتحوّل بنفس وسيلة الدفع خلال ' + CONFIG.refundWorkingDays + ' أيام عمل.', 'Refunds on the real site: full refund when cancelling ' + CONFIG.cancelHoursBefore + ' hours or more before the slot, paid back through the same method within ' + CONFIG.refundWorkingDays + ' working days.')}</p>
        <p className="hint">{L('الدفع في الموقع الحقيقي بيتطلب تسجيل دخول وحجزًا فعليًا. الصفحة دي بديل للمراجعة فقط.', 'On the real site paying requires signing in and an actual booking. This page is a review-only stand-in.')} <Link to="/terms">{L('سياسة الاسترداد في الشروط', 'Refund policy in the terms')}</Link></p>
      </div>
    </div>
  );
}
