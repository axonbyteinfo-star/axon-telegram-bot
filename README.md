# ربات آکسون (Axon) — دستیار فارسی خبر، قیمت و کانال تلگرام

## ۱. نام پروژه
ربات آکسون (Axon Telegram Bot)

## ۲. مشخصات دانشجو
- نام و نام خانوادگی: **امیرحسین رازقی**
- شماره دانشجویی: **04121129705023**
- درس: مهندسی نرم‌افزار

## ۳. معرفی
آکسون یک ربات تلگرام است که اخبار فناوری، قیمت ارز و طلا، ابزار مدیریت کانال و محتوای قرآن/دعا را در یک چت فارسی کنار هم قرار می‌دهد. روی Cloudflare Workers اجرا می‌شود و برای خلاصه‌سازی از مدل‌های Gemini استفاده می‌کند.

## ۴. تعریف مسئله
کاربر فارسی‌زبان برای خبر، قیمت بازار و مدیریت کانال باید بین چند سایت و اپ جابه‌جا شود و بسیاری از ابزارها فارسی نیستند یا پولی‌اند.

## ۵. کاربران هدف
دانشجویان و علاقه‌مندان فناوری، کاربران بازار ارز و طلا، مدیران کانال تلگرام، و ادمین ربات.

## ۶. قابلیت‌ها
- دروازه‌ی رمز و پنل مدیریت
- اخبار و آموزش فناوری
- جستجوی خبر با موضوع آزاد (چند منبع + لینک)
- قیمت لحظه‌ای ارز، طلا و سکه با به‌روزرسانی خودکار و صفحه‌ی وب زنده
- کانال هوشمند (تحلیل، پست، گزارش هفتگی)
- قرآن و دعا با معنی و صوت

## ۷. ابزارها و فناوری‌ها
JavaScript، Cloudflare Workers (+ Cron)، Workers KV، D1، Telegram Bot API، Google Gemini API، RSS، Mermaid (نمودار)، HTML/CSS (دمو و طراحی)

## ۸. تصاویر
| منو | قیمت | جستجوی خبر |
|---|---|---|
| ![](designs/homepage.png) | ![](designs/price.png) | ![](designs/news-search.png) |

ورود: ![](designs/login.png) — کانال هوشمند: ![](designs/channel-ai.png) — مدیریت: ![](designs/dashboard.png) — قرآن: ![](designs/quran.png)

معماری: ![](designs/architecture-diagram.png)

## ۹. نحوه‌ی اجرای دمو
1. این مخزن را دانلود کن (Code ← Download ZIP).
2. فایل `demo/demo-files/chat-demo.html` را با دوبار کلیک در مرورگر باز کن.
3. رمز نمونه `demo` را بفرست و از دکمه‌ها استفاده کن (سناریو: `demo/demo-scenario.md`).

اجرای واقعی ربات (اختیاری): `src/source-code/worker.js` را در Cloudflare Worker بگذار و `BOT_TOKEN`، `GEMINI_KEYS` و رمزها را فقط در بخش Secrets بساز. هیچ کلیدی در این مخزن نیست.

## ۱۰. لینک دمو
**[https://axonbyteinfo-star.github.io/axon-telegram-bot/]**

## ساختار مخزن
```
README.md
docs/        requirements.md, similar-systems.md, architecture.md, architecture.pdf, project-report.pdf
designs/     homepage.png, login.png, dashboard.png, price.png, news-search.png, channel-ai.png, quran.png
demo/        demo-files/chat-demo.html, price-live.html ; demo-scenario.md
src/         source-code/worker.js
```
