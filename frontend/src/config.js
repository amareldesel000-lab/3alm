/* إعدادات الواجهة فقط (كانت window.CONFIG في public/js/data.js).
   سياسة الإلغاء والاسترداد وعنوان الدعم تأتي من policy.json في جذر المشروع — نفس الملف يقرأه الخادم،
   فأي تعديل في رقم واحد هناك ينعكس على الموقع كله ونصوصه. */
import policy from '../../policy.json';

export const POLICY = policy;

export const APP_VERSION = '3.7.2';   // رقم نسخة الواجهة — بيظهر في شريط التحديث

export const CONFIG = {
  cancelHoursBefore: policy.freeCancellationHours,   // إلغاء مجاني واسترداد كامل قبل الموعد بهذه الساعات
  refundWorkingDays: policy.refundWorkingDays,       // مدة إعادة المبلغ بأيام العمل
  maxDaysAhead: 60,
  maxDuration: 3,
  currency: 'EGP'
};
