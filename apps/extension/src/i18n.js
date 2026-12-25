const en = {
  signIn: 'Sign in', signInTitle: 'Sign in to IST Creative Hub', signInHint: 'Use your company account. No Magnific account is needed.', email: 'Work e-mail', password: 'Password',
  codeTitle: 'Two-step verification', code: 'Code from your authenticator app', verify: 'Verify', signOut: 'Sign out', expired: 'Your session ended. Sign in again.',
  loading: 'Loading…', failed: 'Something went wrong', offline: 'The server could not be reached. Check your connection and try again.',
  homeTitle: 'Open an image first', homeHint: 'Open an image page on magnific.com, then click this icon.', orPaste: 'Or paste the image link', open: 'Open', ready: 'Approved, ready to download',
  notItem: 'This is not the page of a single image. Open the image itself, then try again.', manual: 'Envato items are requested in IST Creative Hub and downloaded with your own seat.', openHub: 'Open IST Creative Hub',
  project: 'Project', noProject: 'No project', why: 'What will it be used for?', download: 'Download', request: 'Request download', working: 'Working…', again: 'Download again',
  duplicate: 'You already requested this image recently. Downloading again may be counted again.', cost: (n) => `Estimated cost: ${n} credits`, attribution: 'credit the author', noCredits: (company) => `${company} has no credits yet, so this account cannot download. Ask an administrator to add credits to ${company}, or sign in with another account.`, addCredits: 'Add credits',
  noPermission: 'Your role cannot request downloads.',
  saved: '✓ Download started', savedHint: 'The file is in your Downloads folder and its licence is recorded.', pending: 'Sent for approval', pendingHint: 'Once it is approved, click this icon again to download it.', recorded: 'Your request is recorded',
  policyTitle: 'Usage policy', agree: 'I have read and accept this policy', accept: 'Accept and continue', changePassword: 'Change your temporary password first',
};
const ar = {
  signIn: 'تسجيل الدخول', signInTitle: 'سجّل الدخول إلى IST Creative Hub', signInHint: 'استخدم حساب الشركة. لا حاجة إلى حساب في Magnific.', email: 'البريد الإلكتروني للعمل', password: 'كلمة المرور',
  codeTitle: 'التحقق بخطوتين', code: 'الرمز من تطبيق المصادقة', verify: 'تحقّق', signOut: 'تسجيل الخروج', expired: 'انتهت الجلسة. سجّل الدخول من جديد.',
  loading: 'جارٍ التحميل…', failed: 'حدث خطأ', offline: 'تعذّر الوصول إلى الخادم. تحقق من الاتصال وحاول من جديد.',
  homeTitle: 'افتح صورة أولًا', homeHint: 'افتح صفحة الصورة في magnific.com ثم اضغط هذه الأيقونة.', orPaste: 'أو الصق رابط الصورة', open: 'فتح', ready: 'تمت الموافقة، جاهزة للتنزيل',
  notItem: 'هذه ليست صفحة صورة واحدة. افتح الصورة نفسها ثم حاول من جديد.', manual: 'تُطلب عناصر Envato من IST Creative Hub وتُنزّل بمقعدك الخاص.', openHub: 'فتح IST Creative Hub',
  project: 'المشروع', noProject: 'بدون مشروع', why: 'فيمَ ستُستخدم؟', download: 'تنزيل', request: 'طلب تنزيل', working: 'جارٍ التنفيذ…', again: 'تنزيل مرة أخرى',
  duplicate: 'سبق أن طلبت هذه الصورة مؤخرًا. قد يُحتسب التنزيل مرة أخرى.', cost: (n) => `التكلفة التقديرية: ${n} رصيد`, attribution: 'يلزم ذكر المؤلف', noCredits: (company) => `لا يوجد رصيد لشركة ${company} بعد، لذلك لا يمكن لهذا الحساب التنزيل. اطلب من المسؤول إضافة رصيد لها، أو سجّل الدخول بحساب آخر.`, addCredits: 'إضافة رصيد',
  noPermission: 'دورك لا يتيح طلب التنزيل.',
  saved: '✓ بدأ التنزيل', savedHint: 'الملف في مجلد التنزيلات، وسُجّلت رخصته.', pending: 'أُرسل الطلب للموافقة', pendingHint: 'بعد الموافقة اضغط هذه الأيقونة من جديد لتنزيل الصورة.', recorded: 'سُجّل طلبك',
  policyTitle: 'سياسة الاستخدام', agree: 'قرأت هذه السياسة وأوافق عليها', accept: 'موافقة ومتابعة', changePassword: 'غيّر كلمة المرور المؤقتة أولًا',
};

export function translator(locale) {
  const lang = /^ar/i.test(locale ?? '') ? 'ar' : 'en';
  const dict = lang === 'ar' ? ar : en;
  const t = (key, arg) => (typeof dict[key] === 'function' ? dict[key](arg) : (dict[key] ?? key));
  t.lang = lang;
  return t;
}
