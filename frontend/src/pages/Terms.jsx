/* الشروط والأحكام — صفحة عامة (بدون تسجيل دخول).
   أرقام سياسة الاسترداد تأتي من policy.json (نفس الملف الذي يقرأه الخادم ويطبّق السياسة فعليًا). */
import { Link } from 'react-router-dom';
import { useI18n } from '../context/I18nContext';
import { CONFIG, POLICY } from '../config';

const H = CONFIG.cancelHoursBefore, D = CONFIG.refundWorkingDays;

export default function Terms() {
  const { t, EN } = useI18n();
  const L = (ar, en) => (EN ? en : ar);   // نصوص فيها أرقام السياسة (تتغير من policy.json)
  const mail = POLICY.supportEmail;
  return (
    <div className="page-wrap narrow">
      <div className="panel legal" id="terms">
        <p className="section-label">Terms of Use</p>
        <h1 className="section-title">{t('الشروط والأحكام')}</h1>
        <p className="hint">{t('آخر تحديث: ديسمبر 2026')}</p>

        <h2>{t('استخدام المنصة')}</h2>
        <p>{t('باستخدامك الموقع، أنت بتوافق على الشروط دي. لو مش موافق، من فضلك متستخدمش المنصة.')}</p>

        <h2>{t('الحساب')}</h2>
        <p>{t('لازم تسجّل حساب ببيانات صحيحة، وتأكد بريدك الإلكتروني قبل الحجز. أنت مسؤول عن الحفاظ على كلمة المرور وعن أي استخدام لحسابك.')}</p>

        <h2>{t('الحجز والدفع')}</h2>
        <ul>
          <li>{t('الحجز بيتأكد بعد إتمام الدفع وتأكيد صاحب الملعب.')}</li>
          <li>{t('السعر المعروض للساعة، وأي رسوم إضافية بيحددها صاحب الملعب.')}</li>
          <li>{t('الدفع بالبطاقة بيتم على صفحة Paymob الآمنة. المنصة لا تطّلع على بيانات بطاقتك ولا تحفظها، والمبلغ بيتحصّل من البطاقة مباشرة.')}</li>
          <li>{t('الدفع الإلكتروني على المنصة بالبطاقة فقط. مفيش تحويل يدوي ولا إرسال إيصالات، ومفيش أي مبلغ بيتحصّل خارج البوابة.')}</li>
          <li>{t('كل صاحب ملعب بيقدر يوقف الدفع الإلكتروني لملعبه؛ وقتها الحجز بيتأكد فورًا ويدفع اللاعب في الملعب.')}</li>
        </ul>

        <h2>{t('الإلغاء')}</h2>
        <p>{L('قبل الموعد بـ ' + H + ' ساعة أو أكثر: تلغي الحجز بنفسك من صفحة «حجوزاتي» ويترجع المبلغ كامل. داخل آخر ' + H + ' ساعة: مفيش إلغاء مباشر، بتبعت طلب إلغاء لصاحب الملعب من نفس الصفحة وهو اللي يقرر. التفاصيل في «سياسة الاسترداد» تحت.',
          'More than ' + H + ' hours before the slot: you cancel it yourself from “My bookings” and the full amount is refunded. Inside the last ' + H + ' hours there is no direct cancellation: you send a cancellation request to the pitch owner from the same page and the owner decides. Details are in the refund policy below.')}</p>

        <h2 id="refund">{t('سياسة الاسترداد')}</h2>
        <ul>
          <li><b>{L('إلغاء قبل الموعد بـ ' + H + ' ساعة أو أكثر:', 'Cancelling ' + H + ' hours or more before the slot:')}</b> {L('تلغي الحجز بنفسك من «حجوزاتي» ويترجع المبلغ كامل.', 'You cancel it yourself from “My bookings” and the full amount is refunded.')}</li>
          <li><b>{L('إلغاء داخل آخر ' + H + ' ساعة قبل الموعد:', 'Cancelling inside the last ' + H + ' hours:')}</b> {L('مفيش إلغاء مباشر. بتبعت «طلب إلغاء» لصاحب الملعب من صفحة «حجوزاتي»، والحجز بيفضل مؤكدًا لحد ما يرد.', 'There is no direct cancellation. You send a cancellation request to the pitch owner from “My bookings”, and the booking stays confirmed until the owner replies.')}</li>
          <li><b>{t('قرار صاحب الملعب:')}</b> {L('صاحب الملعب يوافق باسترداد كامل، أو يخصم مبلغًا يحدده هو (مفيش نسبة ثابتة) ويترجع لك الباقي. لو مفيش اتفاق، الطلب بيفضل معلّقًا والحجز زي ما هو.', 'The pitch owner either approves with a full refund, or sets a deduction of their own choosing (there is no fixed percentage) and the rest is refunded to you. If you do not reach an agreement, the request stays pending and the booking is unchanged.')}</li>
          <li><b>{t('لو صاحب الملعب ألغى الحجز:')}</b> {t('استرداد كامل دائمًا، أيًّا كان وقت الإلغاء.')}</li>
          <li><b>{t('لو الإدارة ألغت الحجز:')}</b> {t('استرداد كامل دائمًا.')}</li>
          <li><b>{t('طريقة الاسترداد:')}</b> {L('بيرجع على نفس البطاقة اللي دفعت خلال ' + D + ' أيام عمل من تأكيد الإلغاء.', 'It goes back to the same card you paid with within ' + D + ' working days of the cancellation being confirmed.')}</li>
          <li><b>{t('حجز لم يكتمل دفعه:')}</b> {t('لو الحجز لسه بانتظار الدفع، إلغاؤه مجاني ومفيش أي مبلغ مستحق.')}</li>
        </ul>
        <p className="hint">{t('كل استرداد بيتسجّل على الحجز نفسه، وبيظهر للاعب في «حجوزاتي» ولصاحب الملعب في لوحة المدفوعات، ويتعلّم «تم الاسترداد» بعد ما يتحوّل المبلغ.')}</p>

        <h2>{t('مسؤولية صاحب الملعب')}</h2>
        <p>{t('صاحب الملعب مسؤول عن حالة الملعب ونظافته وجاهزيته في الموعد، وعن صحة بياناته وأسعاره. المنصة بتوفر الحجز والتواصل فقط.')}</p>

        <h2>{t('سلوك المستخدم')}</h2>
        <p>{t('ممنوع استخدام المنصة في أي غرض غير قانوني، أو نشر محتوى مسيء، أو محاولة الوصول لحسابات الآخرين أو تعطيل الموقع.')}</p>

        <h2>{t('تعليق الحساب')}</h2>
        <p>{t('من حقنا نوقف أو نحذف أي حساب يخالف الشروط أو يستخدم المنصة بشكل مسيء.')}</p>

        <h2>{t('حدود المسؤولية')}</h2>
        <p>{t('بنعمل على إن الخدمة شغالة طول الوقت، بس ممكن يحصل توقف مؤقت للصيانة أو لأسباب خارجة عن إرادتنا. المنصة غير مسؤولة عن أي خلاف بين اللاعب وصاحب الملعب بخصوص الموعد أو المبلغ.')}</p>

        <h2>{t('تعديل الشروط')}</h2>
        <p>{t('ممكن نحدّث الشروط، وأي تعديل بيصبح ساري من تاريخ نشره على الصفحة دي.')}</p>

        <h2>{t('القانون المطبق')}</h2>
        <p>{t('الشروط دي خاضعة لقوانين جمهورية مصر العربية.')}</p>

        <h2>{t('التواصل')}</h2>
        <p>{t('لأي استفسار: ')}<a href={'mailto:' + mail} dir="ltr">{mail}</a></p>

        <p className="form-foot"><Link to="/privacy">{t('سياسة الخصوصية')}</Link> · <Link to="/">{t('الرئيسية')}</Link></p>
      </div>
    </div>
  );
}
