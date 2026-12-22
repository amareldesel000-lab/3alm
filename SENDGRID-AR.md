# SendGrid — تشغيل الإيميل على 3alm

الخطوات دي بتخليك تطلع مفتاح SendGrid وتحطه في Railway، وبعدها الموقع يبعت إيميلات التأكيد واستعادة كلمة المرور من SendGrid بدل Brevo.

**الوقت:** حوالي 10 دقايق. **التكلفة:** مجاني 100 رسالة يوميًا لمدة 60 يوم، وبعدها لازم خطة مدفوعة.

---

## 1) اعمل حساب

1. افتح https://signup.sendgrid.com
2. سجّل ببريدك (نفس البريد اللي هتبعت منه، مثلًا `almelshabab@gmail.com`).
3. SendGrid هيبعتلك إيميل تفعيل للحساب — اضغط اللينك اللي فيه.
4. أول دخول بيسألك أسئلة عن شركتك وعن حجم الإرسال. جاوب أي حاجة، ومش مهمة للكود.

## 2) فعّل مرسل واحد (Single Sender)

من غير الدومين، SendGrid بيسمحلك تبعت من بريد واحد موثّق بس.

1. من القايمة الشمال: **Settings ← Sender Authentication**.
2. تحت **Single Sender Verification** دوس **Verify a Single Sender**.
3. املأ:
   - **From Name:** `3ALM ELSHABAB`
   - **From Email Address:** البريد اللي هتبعت منه (مثلًا `almelshabab@gmail.com`)
   - **Reply To:** نفس البريد
   - Company وAddress وCountry: أي بيانات صحيحة عندك
4. دوس **Create**.
5. SendGrid هيبعت إيميل فيه زرار **Verify Single Sender**. افتحه من نفس البريد ودوس الزرار. لازم تشوف **Verified**.

من غير الخطوة دي أي إرسال هيرجع بخطأ `The from address does not match a verified Sender Identity`.

## 3) اعمل API Key

1. من القايمة الشمال: **Settings ← API Keys**.
2. دوس **Create API Key**.
3. **API Key Name:** `3alm-railway`.
4. اختار **Restricted Access**، وبعدين فعّل **Mail Send** بس (Full Access لو مش عايز تتدبّس في الإعدادات).
5. دوس **Create & View**.
6. انسخ المفتاح اللي بيبدأ بـ `SG.` — **بيظهر مرة واحدة بس**، لو قفلت الصفحة هتعمل واحد جديد.

## 4) حطه في Railway

1. افتح مشروعك في Railway ← **Variables**.
2. ضيف متغيرين:

| المتغير | القيمة |
|---|---|
| `SENDGRID_API_KEY` | المفتاح اللي بدأ بـ `SG.` |
| `MAIL_FROM` | `3ALM ELSHABAB <نفس البريد اللي وثّقته>` |

مثال `MAIL_FROM`:

```
3ALM ELSHABAB <almelshabab@gmail.com>
```

3. دوس **Deploy** (أو اعمل Redeploy). المتغيرات مش بتتطبق غير بعد نشر جديد.
4. سيب `BREVO_API_KEY` فاضي أو امسحه. لو سايبه بمفتاح شغال، Brevo هياخد الأولوية على SendGrid.

## 5) اتأكد إنه شغال

بعد ما النشر يخلص، افتح **Deploy Logs** ودور على سطر البريد. المفروض تلاقي:

```
[البريد] مفعّل عبر SendGrid (HTTPS) — المرسل: 3ALM ELSHABAB <almelshabab@gmail.com>
```

بعدها جرّب: سجّل حساب جديد ببريد تاني، أو اضغط "نسيت كلمة المرور" على بريد موجود. الرسالة لازم توصل في خلال دقيقة. بص في **Spam** كمان أول مرة.

## 6) لو ظهر خطأ في السجل

السطر بيكون بالشكل ده، وجنبه نص رد SendGrid نفسه:

```
[البريد] فشل الإرسال إلى someone@example.com عبر sendgrid: HTTP 401 — {"errors":[{"message":"..."}]}
```

- **HTTP 401** — المفتاح غلط أو ممسوح. اعمل مفتاح جديد وحطه في Railway.
- **HTTP 403** ونصه `The from address does not match a verified Sender Identity` — البريد اللي في `MAIL_FROM` مش هو اللي وثّقته في خطوة 2. خليهم نفس البريد بالظبط.
- **HTTP 400** ونصه `maximum credits exceeded` — خلصت الـ 100 رسالة بتاعة اليوم. استنى لبكرة أو رقّي الخطة.
- **HTTP 403** ونصه `Sender Identity ... not verified` — التفعيل في خطوة 2 لسه ما اكتملش، افتح إيميل SendGrid ودوس Verify.

## 7) حاجتين لازم تعرفهم

- **الباقة المجانية:** 100 إيميل في اليوم، لمدة 60 يوم من إنشاء الحساب. بعد كده لازم خطة مدفوعة من عندهم. لو الإرسال وقف فجأة بعد شهرين، السبب ده.
- **الإرسال من عنوان Gmail بينزل سبام:** جوجل بترفض أو تحط في السبام أي رسالة بتطلع من `@gmail.com` مش من سيرفرات جوجل، ده قواعد DMARC عندهم مش عيب في الموقع. الحل الحقيقي: دومين خاص بيك (حوالي 10–12 دولار في السنة) وتوثّقه عند SendGrid بدل الـ Single Sender. ساعتها الرسائل بتوصل للإنبوكس، وكمان شكل الموقع يبقى احترافي.

---

## ملاحظة للمطور

`SENDGRID_API_KEY` اختياري. ترتيب المزوّدين في `server/mail.js`: Resend ثم Brevo ثم SendGrid ثم SMTP. المفتاح الفاضي (`SENDGRID_API_KEY=`) لا يُحسب مضبوطًا. للاختبار المحلي في `tests/email.test.js` فيه `SENDGRID_API_URL` بيغيّر العنوان، وده للتجربة بس.
