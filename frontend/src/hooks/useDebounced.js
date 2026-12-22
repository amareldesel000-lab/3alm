/* تأخير قيمة ٣٠٠ مللي: البحث في المجتمع بيسأل الخادم، فمن غير التأخير كل حرف
   بيتعملّه طلب لوحده والنتايج بتيجي متلخبطة. الاختيارات (قوايم) مش محتاجة تأخير. */
import { useEffect, useState } from 'react';

export function useDebounced(value, ms = 300) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return v;
}
