# 💇 מערכת ניהול תורים לספר

מערכת שלמה לניהול תורים למספרה — עם עמוד הזמנה ללקוחות, דשבורד ניהול, וחיבור אוטומטי ל-WhatsApp.

## 🌐 גרסאות פעילות

- **גרסת cloud מלאה** (עמוד לקוחות + דשבורד ניהול): https://barber-cloud-five.vercel.app
- **דשבורד בענן:** https://barber-cloud-five.vercel.app/admin (סיסמה: `1001`)
- **גרסה סטטית פשוטה** (לינק ל-WhatsApp): https://barber-booking-lyart.vercel.app

## 📦 מבנה הפרויקט

```
מערכת ספר/
├── src/                    # שרת מקומי (Node.js + Baileys WhatsApp)
│   ├── server.js           # Express + Socket.io + API
│   ├── bot/                # אינטגרציית WhatsApp
│   ├── booking/            # לוגיקת תורים
│   └── utils/              # אחסון JSON
├── public/                 # עמודי HTML (עמוד לקוחות + דשבורד מקומי)
├── vercel-full/            # גרסת cloud מלאה (Vercel serverless)
│   ├── api/                # serverless functions
│   ├── lib/                # store/slots/auth
│   └── public/             # עמודים סטטיים
└── vercel-frontend/        # גרסה סטטית פשוטה (רק לינק ל-WhatsApp)
```

## 🚀 הרצה מקומית

```bash
npm install
npm start
```

- עמוד לקוחות: http://localhost:3100
- דשבורד: http://localhost:3100/admin (סיסמה: `1001`)
- בעמוד הניהול תסרוק את QR של WhatsApp מהטלפון

## ⚙️ הגדרות

`data/settings.json`:
- שעות פתיחה: 09:00-17:00
- אורך תור: 30 דקות (16 תורים ליום)
- ימי עבודה: א-ה
- כל אלה ניתנים לשינוי דרך הדשבורד

## ☁️ פריסת ה-cloud (Vercel)

הגרסה ב-`vercel-full/` נפרסה ל-Vercel. אחסון:
- **ברירת מחדל:** in-memory (הנתונים מתאפסים בכל cold start)
- **לאחסון קבוע:** להפעיל Vercel KV
  1. Vercel Dashboard → פרויקט → Storage → Create → KV
  2. Connect to project → אוטומטית מוסיף env vars
  3. Redeploy

## 📊 ייצוא ל-Excel

בכל דשבורד יש כפתור "📊 ייצא לאקסל" שמוריד `.xlsx` מעוצב עם כל התורים.

## 🔒 סיסמה

ברירת מחדל: `1001`. לשנות: בהגדרות דרך הדשבורד או ב-`data/settings.json`.

## 📱 WhatsApp Bot

- רץ רק בגרסה המקומית (Baileys דורש socket מתמשך)
- אישור אוטומטי ללקוח כשהוא מזמין
- תזכורת שעה לפני התור
- פקודות ללקוחות: "תפריט", "התורים שלי", "בטל תור"
