# حفظ تراخيص مرساة بشكل دائم (Firestore)

## المشكلة
أكواد التفعيل كانت تُحفظ في ملف `.mersaa-license.json` على خادم AI Studio،
وقرص الخادم مؤقت: كل نشر جديد يبدأ بسجل فارغ (0 أكواد، 0 أجهزة)، فتضيع
تراخيص العملاء مع كل تحديث.

## الحل
الخادم يحفظ سجل التراخيص في Firestore (مستند `licenseStore/main`) في
مشروع التراخيص المستقل `marsaa-licenses` وقاعدته `(default)`، عبر حساب
خدمة (Service Account) من نفس المشروع. **ممنوع** استخدام مشروع أو قاعدة
بيانات المحل (`perfect-summit-0c43l` / `ai-studio-959fc173-…`) للتراخيص:
خلطهما يجعل كودًا مولّدًا ظاهرًا في سجل المالك ومرفوضًا عند التفعيل.
الملف المحلي نسخة مؤقتة فقط. الأكواد تظل مشفّرة (hashed) كما هي.

## خطوات الإعداد (مرة واحدة)
1. افتح [Firebase Console](https://console.firebase.google.com) واختر مشروع
   `marsaa-licenses` (مش مشروع المحل).
2. ⚙️ إعدادات المشروع ← «حسابات الخدمة» (Service accounts) ←
   «إنشاء مفتاح خاص جديد» (Generate new private key) ← نزّل ملف JSON.
   **هذا الملف سرّي: لا ترفعه على GitHub ولا تبعته لأي حد، ولا تبعت
   قيمته في الشات أبدًا.**
3. في AI Studio، افتح إعدادات المشروع ← Secrets (الأسرار) وتأكد من
   وجود الأسرار الثلاثة دي بالأسماء دي بالظبط:
   - `FIREBASE_SERVICE_ACCOUNT_JSON` = محتوى ملف JSON كاملًا كما هو
     (أو مرمّزًا Base64).
   - `FIREBASE_PROJECT_ID` = `marsaa-licenses`
   - `FIRESTORE_DATABASE_ID` = `(default)`
4. انشر من جديد (مزامنة ونشر من AI Studio).
5. للتأكد من غير ما تكشف أي قيمة سرية: افتح
   `https://nashargroup-200666.ai.studio/api/license/status` وتأكد أن
   `licenseStorage` فيها: `durable: true`،
   `serviceAccountConfigured: true`،
   `projectIdSecretConfigured: true`،
   `databaseIdSecretConfigured: true`،
   `targetProject: "marsaa-licenses"`،
   `targetDatabase: "(default)"`، و`firestoreLoaded: true`.
   لو `targetProject` أو `targetDatabase` غير كده، صحّح السرّين في
   AI Studio بنفسك وأعد النشر — ما تبعتش أي قيم في الشات.

## ملاحظات
- من غير حساب الخدمة يفضل البرنامج شغالًا بالملف المحلي، لكن التراخيص
  **هتضيع مع كل نشر**، وهيظهر `durable: false` في الحالة.
- توليد الكود يتحقق بقراءة المستند الدائم بعد الكتابة: لو الكود مش
  موجود فيه فعلًا، التوليد يرد 503 ومش بيظهر كود وهمي.
- بديل لملف المفتاح: `GOOGLE_APPLICATION_CREDENTIALS` يشير لمسار ملف JSON.
- حساب الخدمة يحتاج صلاحية قراءة/كتابة Firestore في مشروع
  `marsaa-licenses` (الدور الافتراضي لحساب خدمة Firebase يكفي).
