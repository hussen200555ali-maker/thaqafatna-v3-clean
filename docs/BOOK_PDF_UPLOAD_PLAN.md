# خطة: رفع كتب حقيقية (PDF) وعرضها داخل الموقع

> الحالة: **خطة فقط — لم يُنفَّذ أي كود بعد.** أُنشئت 2026-11-30 بعد موافقة المستخدم على الخيارات أدناه.
> الهدف: تحويل «إضافة كتاب» من إدخال بيانات وصفية فقط إلى إضافة **ملف PDF حقيقي** يُخزَّن في Vercel Blob ويُقرأ داخل الموقع.

## 1) القرارات المتفق عليها

| القرار | القيمة |
|---|---|
| صيغة الملف | PDF فقط |
| طريقة القراءة | عرض الملف الأصلي مدمجًا داخل صفحة الكتاب (`iframe`/`object`) + رابط فتح/تنزيل |
| مكان التخزين | Vercel Blob (خدمة ملفات مستقلة عن Postgres) |
| وحدة الرفع | ملف واحد لكل كتاب (لا ملف لكل فصل) |
| الحد الأقصى | 25 ميغابايت للملف |
| الكتب العشرة الحالية | تبقى كما هي، مع إضافة أزرار رفع/استبدال/حذف ملف لها |
| مصادقة الإدارة | **تبقى معطّلة** بطلب صريح من المستخدم — لا تُعاد دون طلب جديد |
| متغير البيئة المطلوب | `BLOB_READ_WRITE_TOKEN` يضيفه المستخدم في Vercel Production |

> تحذير أمني صريح: بما أن مصادقة الإدارة معطّلة، فإن نقطة رفع الملفات ستكون متاحة لأي زائر.
> المستخدم اختار ذلك مع علمه به. سيُطبَّق **الحد الأدنى من الضوابط التقنية** (PDF فقط، 25MB، مسار ثابت، سجل تدقيق)،
> لكنها لا تُغني عن المصادقة. يُنصح بشدة بإعادة التفعيل لاحقًا.

## 2) لماذا ليس رفعًا عبر Route Handler عادي؟

Vercel Functions تقبل جسم طلب حتى **4.5MB** افتراضيًا (20MiB في تجربة عامة بشرط إعدادات خاصة).
لذلك لا يكفي إرسال ملف 25MB عبر `multipart/form-data` إلى route handler.

الحل المعتمد: **رفع مباشر من المتصفح إلى Vercel Blob** عبر `@vercel/blob/client` (`upload()` + `handleUpload`)،
ثم استدعاء نقطة «ربط الملف بالكتاب» برابط قصير فقط. الملف لا يمر عبر الـ serverless function إطلاقًا.

## 3) البنية المستهدفة

```
المتصفح (أدارة الكتب)
   │ 1) handleUpload → يطلب رمز رفع من /api/admin/books/upload-token
   │ 2) upload() → يرفع PDF مباشرة إلى Vercel Blob
   │ 3) POST /api/admin/books/[id]/file/attach { url, pathname }
   ▼
Vercel Blob: books/<bookId>/<random>.pdf   (access: public)
   │
   └─► قاعدة Postgres: Book.fileUrl, fileName, fileSize, mimeType, uploadedAt, checksum

الموقع العام:
GET /api/library/books/[id] → يُعيد fileUrl للكتب المنشورة فقط
LibraryView → <iframe src={fileUrl}> + رابط فتح تبويب جديد
```

## 4) تغييرات قاعدة البيانات (إضافة فقط)

ملف ترحيل جديد: `prisma/migrations/20261130000000_book_pdf_files/migration.sql`

```sql
ALTER TABLE "Book" ADD COLUMN "fileUrl" TEXT;
ALTER TABLE "Book" ADD COLUMN "fileName" TEXT;
ALTER TABLE "Book" ADD COLUMN "fileSize" INTEGER;
ALTER TABLE "Book" ADD COLUMN "mimeType" TEXT;
ALTER TABLE "Book" ADD COLUMN "fileUploadedAt" TIMESTAMP(3);
ALTER TABLE "Book" ADD COLUMN "fileChecksum" TEXT;
```

- لا تعديل ولا حذف لأي عمود أو صف موجود.
- لا تُخزَّن البايتات داخل Postgres إطلاقًا.
- `shapeBook` في `src/lib/admin/library.ts` والأنواع في `admin-types.ts` و`library-types.ts` تُوسَّعFields اختيارية.
- التراجع: `git revert` للكود؛ الأعمدة تبقى فارغة وغير مؤثرة. حذف الأعمدة اختياري ولا يتم إلا بعد نسخة احتياطية.

## 5) المراحل التنفيذية

### المرحلة 1 — البنية الأساسية (لا سلوك جديد للمستخدم)
1. `bun add @vercel/blob`.
2. إضافة الحقول إلى `schema.prisma` والترحيل أعلاه وتشغيل `prisma generate`.
3. ملف `src/lib/book-file.ts`:
   - `BOOK_FILE_MAX_BYTES = 25 * 1024 * 1024`
   - `assertPdf(file)` — يفحص الحجم، الامتداد، وتوقيع `%PDF-` في أول بايتات.
   - `buildBookPath(bookId)` — يُنتج `books/<bookId>/` فقط (لا يقبل مسارًا من العميل).
   - `normalizeBlobUrl(url)` — يتحقق أن الرابط من نطاق Blob الخاص بالمشروع ويبدأ بالمسار المتوقع.
   - `isBlobConfigured()` — يقرأ `BLOB_READ_WRITE_TOKEN` ويعيد `false` بأمان إذا غاب.
4. فحوص وحدات نقية للحجم/الـ magic/المسار (لا تحتاج قاعدة ولا Blob).

**المخرج:** المشروع يبنى، الترحيل آمن، لا تغيير في الواجهة.

### المرحلة 2 — نقاط API
1. `POST /api/admin/books/upload-token`
   - يستخدم `handleUpload` من `@vercel/blob/client`.
   - `onBeforeGenerateToken(pathname)` يسمح فقط بـ `books/*` و`application/pdf`، ويضع `bookId` في `tokenPayload`.
   - **لا يتحقق من جلسة إدارة** (قرار المستخدم)، لكنه يمنع المسارات العشوائية.
   - إذا غاب `BLOB_READ_WRITE_TOKEN` → `503` برسالة واضحة: « Storage غير مُعدّ؛ أضف BLOB_READ_WRITE_TOKEN في Vercel ».
   - `onUploadCompleted` يُسجّل الحدث فقط؛ التحديث النهائي يتم في الخطوة التالية.
2. `POST /api/admin/books/[id]/file/attach`
   - يستقبل `{ url, pathname }` من المتصفح بعد اكتمال الرفع.
   - يتحقق: الكتاب موجود، الرابط من نطاق Blob، المسار يبدأ بـ `books/<bookId>/`،
     و`HEAD(url)` يعيد `application/pdf` و`content-length ≤ 25MB`.
   - يحسب SHA-256 من الرابط/المسار للتدقيق (لا من الملف كاملًا لتجنب تنزيله مجددًا).
   - يُحدّث حقول `Book`، ويحذف Blob القديم إن وُجد، ويعيد الكتاب مُشكَّلًا.
   - فشل تحديث قاعدة البيانات بعد الرفع → يحذف Blob الجديد (تعويض) ويعيد 500.
3. `DELETE /api/admin/books/[id]/file`
   - يُفرغ حقول الملف ويحذف كائن Blob، ويكون idempotent إن لم يكن هناك ملف.
4. تعديل `DELETE /api/admin/books/[id]`
   - يحذفBlob المرتبط قبل/بعد حذف الصفوف، تفاديًا لكائنات يتيمة.
5. سجل التدقيق: `logAdminAction` من العميل عند رفع/استبدال/حذف ملف، بنفس نمط باقي صفحات الإدارة.

### المرحلة 3 — واجهة الإدارة (صفحة الكتب)
1. حوار «كتاب جديد»:
   - حقل اختياري `ملف PDF (اختياري، حتى 25MB)` بجانب الحقول الحالية.
   - عند الحفظ:
     1. `POST /api/admin/books` كالعادة → نحصل على `book.id`.
     2. إن اختير ملف: `upload()` مباشرة إلى Blob ثم `attach`.
     3. إن فشل الرفع وحده: الكتاب يُضاف ونظهر رسالة تحذير «أُضيف الكتاب لكن فشل رفع الملف — يمكنك رفعه لاحقًا من التحرير».
2. حوار «تحرير»:
   - يعرض الملف الحالي: الاسم، الحجم، تاريخ الرفع، رابط «فتح الملف».
   - أزرار: «استبدال الملف» و«حذف الملف».
3. حالات واضحة: `جارٍ الرفع…`، شريط تقدم إن وفّرته الحزمة، تعطيل الأزرار أثناء العمل، toast للنجاح/الفشل.
4. فحص حجم/nominal type في المتصفح قبل الرفع لتجنب طلب فاشل.

### المرحلة 4 — الموقع العام
1. `GET /api/library` و`GET /api/library/books/[id]` يُضيفان بيانات الملف للكتب المنشورة فقط:
   ```json
   "file": { "url": "...", "name": "...", "size": 12345, "uploadedAt": "..." }
   ```
2. `src/components/library/library-view.tsx`:
   - إن وُجد `book.file.url`: عرض `<iframe src=... title="قراءة الكتاب">` بارتفاع مناسب + رابط «فتح في تبويب جديد» + رابط تنزيل.
   - إن لم يوجد: يبقى قارئ الفصول الحالي كما هو تمامًا (الكتب العشرة الحالية).
   - الفصول تُعتبر نصًا احتياطيًا اختياريًا، لا تُحذف.
3. لا `dangerouslySetInnerHTML`، لا تشغيل HTML من الملف، لا تحويل PDF إلى نص في هذه المرحلة.

### المرحلة 5 — التحقق والنشر
محليًا (بلا قاعدة ولا Blob):
- `bun run typecheck` + `bun run lint` + `bun x next build`.
- اختبارات وحدات لـ `assertPdf` و`buildBookPath` و`normalizeBlobUrl`.

بعد النشر على Vercel (بعد إضافة المتغير):
- رفع PDF صغير تجريبي من واجهة «كتاب جديد» والتحقق:
  - الرابط يعيد `200` و`Content-Type: application/pdf`.
  - حقول الملف ظهرت في `GET /api/admin/books`.
  - `GET /api/library/books/[id]` يُعيد الرابط، وصفحة المكتبة تعرض الـ iframe.
  - استبدال الملف → الرابط القديم يعيد 404.
  - حذف الملف → الحقول تُفرَّغ والرابط 404.
  - حذف الكتاب → لا يبقى كائن Blob.
- رفض: ملف >25MB، ملف باسم `.pdf` لكن محتواه نص، MIME غير PDF → 400 بلا تعديل قاعدة ولا Blob.
- كتاب مسودة لا يظهر في API العام (السلوك الحالي محفوظ).
- حذف كتاب الاختبار وكائنه بعد الاختبار.

## 6) خطة التراجع
- كل مرحلة commit مستقل ورسائل تبدأ بـ `feat:` أو `fix:`.
- تراجع سريع: `git revert <SHA>` ثم `push origin main`؛ Vercel يعيد النشر تلقائيًا.
- تراجع فوري بدون git: Vercel → Deployments → نشر سابق → **Promote to Production**.
- الترحيل إضافة أعمدة فقط؛ لا حاجة لحذفها عند التراجع عن الكود.
-إن أُريد تنظيف قاعدة لاحقًا (بعد نسخة احتياطية):
  ```sql
  ALTER TABLE "Book"
    DROP COLUMN IF EXISTS "fileChecksum",
    DROP COLUMN IF EXISTS "fileUploadedAt",
    DROP COLUMN IF EXISTS "mimeType",
    DROP COLUMN IF EXISTS "fileSize",
    DROP COLUMN IF EXISTS "fileName",
    DROP COLUMN IF EXISTS "fileUrl";
  ```
- تفاصيل الإجراءات العامة في `docs/ROLLBACK.md`.

## 7) قيود ومخاطر معروفة
1. **الإدارة مفتوحة بلا كلمة مرور** أثناء التنفيذ — أي زائر يستطيع رفع/استبدال/حذف ملف كتاب. قرار المستخدم، موثّق هنا.
2. Blob بصلاحية `public` → أي شخص يحصل على الرابط يستطيع قراءة الملف، حتى لو كان الكتاب مسودة. هذا مقبول حاليًا وفق قرار الإدارة المفتوحة؛ الترقية إلى خاصة + روابط موقّعة متاحة لاحقًا.
3. 25MB تعمل فقط لأن الرفع مباشر إلى Blob؛ لو رُفع عبر function لفشل بـ 413 عند 4.5MB.
4. لا يمكن اختبار `onUploadCompleted`/الرفع الحقيقي محليًا بدون نفق (ngrok) لأن Vercel لا يستطيع الوصول لـ localhost؛ لذلك يعتمد التحقق على الموقع المنشور.
5. لا استخراج نص ولا OCR من PDF في هذه الخطة؛ ملف PDF يُعرض كما هو.
6. المتصفحات تختلف في عرض PDF داخل `iframe`؛ رابط «فتح في تبويب جديد» هو الضمان البديل.

## 8) ما لا يدخل في هذه الخطة
- تحويل PDF إلى فصول نصية داخل قارئ الموقع.
- رفع صور صفحات أو EPUB/Word أو OCR.
- تفعيل مصادقة الإدارة (بانتظار طلب صريح من المستخدم).
- تغيير الكتب العشرة الحالية أو حذف محتواها النصي.
