/* حالة تحميل واحدة للصفحات اللي بتجيب بيانات من الخادم.
   المشكلة اللي بيحلها: الصفحات كانت بتعرض «جارٍ التحميل…» طول ما البيانات null،
   ولو الطلب فشل (401 أو 404 أو الشبكة قطعت) بتفضل على نفس السطر للأبد. هنا الفشل
   بيبقى حالة واضحة (error) برسالة وإعادة محاولة.
   وكمان: آخر طلب يفوز — رد قديم متأخر ما يكتبش فوق أحدث واحد (زي StoreContext.refresh). */
import { useCallback, useEffect, useRef, useState } from 'react';

export function useLoader(fn, deps = []) {
  const [state, setState] = useState({ status: 'loading', data: null, error: null });
  const seq = useRef(0);
  const fnRef = useRef(fn);
  fnRef.current = fn;                       // آخر دالة، من غير ما نعيد تشغيل الـeffect كل رسمة
  const sig = JSON.stringify(deps);         // مفتاح التبعيات: بيتغيّر بس لما القيم تتغيّر

  const run = useCallback(async () => {
    const id = ++seq.current;
    setState(s => ({ status: 'loading', data: s.data, error: null }));   // بنسيب البيانات القديمة لحد ما الجديدة توصل
    try {
      const data = await fnRef.current();
      if (id === seq.current) setState({ status: 'ready', data, error: null });
      return data;
    } catch (e) {
      if (id === seq.current) setState({ status: 'error', data: null, error: e });
      return null;
    }
  }, []);

  useEffect(() => { run(); }, [run, sig]);

  const setData = useCallback(d => setState({ status: 'ready', data: d, error: null }), []);
  return { status: state.status, data: state.data, error: state.error, reload: run, setData };
}
