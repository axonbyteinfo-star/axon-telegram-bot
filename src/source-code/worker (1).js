// @ts-nocheck — هشدارهای بی‌اهمیت ویرایشگر (VS Code) را خاموش می‌کند
// ربات خبری، آموزشی و گیت‌هاب — نسخه Cloudflare Worker (یک فایل)
//
// جریان کار:
//   دکمه/دستور یا cron ← جمع‌آوری (RSS خبری، RSS آموزشی، جستجوی GitHub)
//   ← Gemini بهترین‌ها را انتخاب می‌کند ← متن + عکس ← Gemini پست فارسی می‌نویسد
//   ← پیش‌نویس برای ادمین ← دکمه ✅ ← انتشار در کانال
//
// متغیرهای لازم (Variables and Secrets):
//   TELEGRAM_BOT_TOKEN, ADMIN_ID, CHANNEL_ID, AI_API_KEY, WEBHOOK_SECRET
// سرویس‌های جایگزین هوش مصنوعی (اختیاری): AI2_BASE_URL, AI2_API_KEY, AI2_MODEL, AI2_NAME (و همین‌طور AI3_ و AI4_)،
//   یا اتصال Workers AI با نام متغیر AI (+ CF_AI_MODEL)، AI_TIMEOUT_MS
// رمز دسترسی (اختیاری ولی پیشنهادی): ACCESS_PASSWORD (Secret)، USER_DAILY_LIMIT (سقف پیش‌فرض روزانه‌ی کاربران)
// اختیاری: AI_MODEL, AI_REASONING, POSTS_PER_RUN, EDU_PER_RUN, APPS_PER_RUN, GITHUB_PER_RUN, IRAN_PER_RUN,
//          CRON_KINDS, CHANNEL_SIGNATURE, GITHUB_TOKEN, UNSPLASH_ACCESS_KEY
// اتصال (Binding) لازم: یک KV Namespace با نام متغیر KV

const DEFAULT_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/openai/";
const DEFAULT_MODEL = "gemini-3-flash-preview";
const DEFAULT_SIGNATURE = "@Axon_byte";
const CAPTION_LIMIT = 1024; // محدودیت تلگرام برای کپشن عکس
const UA = "Mozilla/5.0 (compatible; TechNewsBot/1.0)";

// منابع RSS. kind: news = خبر، edu = آموزشی. هر منبعی خواستی اضافه کن.
const FEEDS = [
  { kind: "news", name: "Hacker News", lang: "en", url: "https://hnrss.org/frontpage" },
  { kind: "news", name: "TechCrunch", lang: "en", url: "https://techcrunch.com/feed/" },
  { kind: "news", name: "The Verge", lang: "en", url: "https://www.theverge.com/rss/index.xml" },
  { kind: "news", name: "Ars Technica", lang: "en", url: "https://feeds.arstechnica.com/arstechnica/index" },
  { kind: "news", name: "MIT Technology Review", lang: "en", url: "https://www.technologyreview.com/feed/" },
  { kind: "news", name: "heise online", lang: "de", url: "https://www.heise.de/rss/heise-atom.xml" },
  { kind: "news", name: "Habr", lang: "ru", url: "https://habr.com/ru/rss/articles/" },
  { kind: "news", name: "LeMagIT", lang: "fr", url: "https://www.lemagit.fr/rss/ALL.xml" },
  { kind: "edu", name: "freeCodeCamp", lang: "en", url: "https://www.freecodecamp.org/news/rss/" },
  { kind: "edu", name: "Real Python", lang: "en", url: "https://realpython.com/atom.xml" },
  { kind: "edu", name: "Hugging Face Blog", lang: "en", url: "https://huggingface.co/blog/feed.xml" },
  { kind: "edu", name: "KDnuggets", lang: "en", url: "https://www.kdnuggets.com/feed" },
  { kind: "edu", name: "Simon Willison", lang: "en", url: "https://simonwillison.net/atom/everything/" },
  // اپ و نرم‌افزار (گوشی و سیستم)
  { kind: "apps", name: "MakeUseOf", lang: "en", url: "https://www.makeuseof.com/feed/" },
  { kind: "apps", name: "How-To Geek", lang: "en", url: "https://www.howtogeek.com/feed/" },
  { kind: "apps", name: "Android Authority", lang: "en", url: "https://www.androidauthority.com/feed/" },
  { kind: "apps", name: "9to5Google", lang: "en", url: "https://9to5google.com/feed/" },
  { kind: "apps", name: "9to5Mac", lang: "en", url: "https://9to5mac.com/feed/" },
  { kind: "apps", name: "gHacks", lang: "en", url: "https://www.ghacks.net/feed/" },
  // اخبار ایران: ترکیبی از رسانه‌های داخلی و خارجی با دیدگاه‌های متفاوت
  { kind: "iran", name: "BBC فارسی", lang: "fa", url: "https://feeds.bbci.co.uk/persian/rss.xml" },
  { kind: "iran", name: "DW فارسی", lang: "fa", url: "https://rss.dw.com/xml/rss-per-all" },
  { kind: "iran", name: "یورونیوز فارسی", lang: "fa", url: "https://parsi.euronews.com/rss?level=theme&name=news" },
  { kind: "iran", name: "رادیو زمانه", lang: "fa", url: "https://www.radiozamaneh.com/feed/" },
  { kind: "iran", name: "IranWire", lang: "en", url: "https://iranwire.com/en/feed/" },
  { kind: "iran", name: "Tehran Times", lang: "en", url: "https://www.tehrantimes.com/rss" },
  { kind: "iran", name: "IRNA English", lang: "en", url: "https://en.irna.ir/rss" },
  { kind: "iran", name: "Mehr News", lang: "en", url: "https://en.mehrnews.com/rss" },
];

// سه نوع محتوا
const KIND = {
  news: {
    icon: "📰",
    label: "اخبار",
    focus: "important, novel news about technology, AI, software, hardware and security",
    note: "This is a news item.",
  },
  edu: {
    icon: "📚",
    label: "آموزش",
    focus: "practical educational tutorials and explainers about programming, computer science, AI and tech skills (teach something useful; no news, no ads)",
    note: "This is an educational article: explain what the reader will learn and the main takeaway.",
  },
  github: {
    icon: "🧰",
    label: "گیت‌هاب",
    focus: "GitHub repositories that help create images, video or other content with AI: prompt collections or libraries, image-generation prompt tools, content-creation and generative-AI tools; prefer real, useful projects with a clear description",
    note: "This is a GitHub repository. Explain what it does, who it is useful for and how to get started, using only the description/README.",
  },
  apps: {
    icon: "📱",
    label: "اپ و نرم‌افزار",
    focus: "useful apps and software for phone (Android/iOS) and computer (Windows/Mac/Linux/web): productivity, utilities, AI apps, free or open-source tools that help in daily life (not company news, not ads)",
    note: "This is about a useful app or software. Explain what it does and how it helps in daily life, and mention platforms and price only if the text says so.",
  },
  iran: {
    icon: "🇮🇷",
    label: "خبر ایران",
    focus: "important news about Iran (economy, society, science and technology, culture, environment, politics); pick a balanced mix of different sources and topics, avoid duplicates and rumors",
    note: "This is a news item about Iran. Use neutral, factual wording; attribute claims to the source (e.g. «به گزارش ...»); no loaded adjectives or opinions; if the piece is an opinion, say so.",
  },
};

// ---------------------------------------------------------------- منوی ربات (نسخه ۶: همه‌چیز پنل)
const MENU_BTN = "🏠 منوی اصلی";
// برچسب‌های قدیمی هم کار می‌کنند، برای کسانی که هنوز کیبورد قدیمی روی گوشی‌شان مانده
const L = {
  news: "📰 اخبار",
  edu: "📚 آموزش",
  apps: "📱 اپ و نرم‌افزار",
  github: "🧰 گیت‌هاب",
  iran: "🇮🇷 خبر ایران",
  all: "🚀 همه‌چیز",
  digest: "📝 خلاصه تکنولوژی",
  iran_digest: "📝 خلاصه ایران",
  fun: "😄 سرگرمی و داستان",
  mychannel: "📣 کانال من",
  panel: "👥 پنل مدیریت",
  help: "ℹ️ راهنما",
};
const BUTTONS = { ...Object.fromEntries(Object.entries(L).map(([k, v]) => [v, k])), [MENU_BTN]: "menu" };

// دستورها هنوز کار می‌کنند، ولی کاربر لازم نیست آن‌ها را بلد باشد؛ همه‌چیز در پنل است
const COMMANDS = {
  "/start": "menu", "/menu": "menu", "/help": "help",
  "/news": "news", "/learn": "edu", "/apps": "apps", "/github": "github", "/iran": "iran",
  "/all": "all", "/fetch": "all",
  "/digest": "digest", "/iran_digest": "iran_digest",
  "/fun": "fun", "/joke": "joke", "/funny": "humor", "/story": "story", "/novel": "novel",
  "/mychannel": "mychannel", "/panel": "admin", "/users": "admin",
  "/daily": "daily", "/quran": "quran", "/dua": "dua", "/team": "team", "/topics": "topics", "/stats": "stats", "/ai": "aistat",
  "/diag": "diag", "/price": "price", "/prices": "price", "/gold": "price", "/dollar": "price",
};
const ADMIN_ONLY = new Set(["admin", "panel", "stats", "aistat", "diag"]);
const PANEL_ACTIONS = new Set(["menu", "help", "price", "fun", "daily", "quran", "dua", "team", "admin", "panel", "topics", "stats", "aistat"]);
const CONTENT_ACTIONS = new Set(["news", "edu", "apps", "github", "iran", "all", "digest", "iran_digest"]);

// فقط یک دکمه‌ی ثابت پایین صفحه؛ بقیه‌ی کارها با دکمه‌های داخل پیام (پنل)
const keyboardFor = (_isAdmin) => ({
  keyboard: [[{ text: MENU_BTN }]],
  resize_keyboard: true,
  is_persistent: true,
});

const BACK_MAIN = [{ text: "⬅️ منوی اصلی", callback_data: "pn:main" }];
const faNum = (n) => String(n).replace(/\d/g, (d) => "۰۱۲۳۴۵۶۷۸۹"[d]);

// متن «تیم اجرایی». اگر متن دیگری می‌خواهی، متغیر TEAM_TEXT را در Cloudflare بساز
function teamText(env) {
  const body = env.TEAM_TEXT ? esc(env.TEAM_TEXT) : `گروه فناوری و تکنولوژی آکسون\n${esc(signature(env))}`;
  return `👨‍💻 <b>تیم اجرایی</b>\n\n${body}`;
}

// ---------- راهنما: هر پنل یک صفحه‌ی جدا
const HELP_TOPICS = {
  content: ["📰 اخبار و آموزش",
    "از «منوی اصلی» ← «📰 اخبار و آموزش» را بزن.\n\n" +
    "• اخبار / آموزش / اپ / گیت‌هاب / خبر ایران: هر مورد یک پیام جدا با عکس و متن فارسی.\n" +
    "• همه‌چیز: چهار بخش اول یک‌جا.\n" +
    "• خلاصه: یک پیام مرتب از چند خبر.\n\n" +
    "کمی صبر کن، ساخت هر پست حدود نیم دقیقه طول می‌کشد. هر کاربر سقف روزانه دارد."],
  fun: ["😄 سرگرمی",
    "از «منوی اصلی» ← «😄 سرگرمی».\n\n" +
    "• جوک و مطلب خنده‌دار: همین‌طور یا با موضوع دلخواه.\n" +
    "• داستان کوتاه: موضوعش را می‌نویسی.\n" +
    "• رمان: موضوع بنویس یا اسم یک رمان؛ فقط رمان‌های دامنه‌ی عمومی بخش‌به‌بخش خوانده می‌شوند."],
  daily: ["🌅 پیام‌های روزانه",
    "از «منوی اصلی» ← «🌅 پیام‌های روزانه».\n\n" +
    "۱) یکی از «صبح بخیر»، «شب بخیر» یا «انگیزشی» را بزن.\n" +
    "۲) سبک یا موضوع را انتخاب کن.\n" +
    "۳) پیام آماده می‌شود. اگر کانالت را وصل کرده باشی، دکمه‌ی «ارسال به کانالم» می‌آید.\n" +
    "۴) از «🔄 یکی دیگر» پیام جدید بگیر.\n\n" +
    "امضای پیام همان آیدی کانال توست."],
  quran: ["📖 قرآن",
    "از «منوی اصلی» ← «📖 قرآن».\n\n" +
    "• «📚 جزءها»: ۳۰ جزء را می‌بینی، هرکدام را بزنی متن عربی همان جزء فرستاده می‌شود.\n" +
    "• «📖 سوره‌ها»: فهرست ۱۱۴ سوره؛ هر سوره صفحه‌صفحه با ترجمه‌ی فارسی و دکمه‌ی بعدی/قبلی.\n" +
    "• «🔎 سوره یا آیه‌ی خاص»: بنویس مثلاً «۲:۲۵۵» یا «بقره ۲۵۵» یا «یاسین ۱-۱۰» یا «آیت الکرسی».\n" +
    "• دکمه‌ی «🔊 صوت»: برای هر آیه اول خوانش عربی و بعد صوت ترجمه‌ی فارسی می‌آید (۴ آیه در هر بار).\n\n" +
    "متن قرآن از یک سرویس معتبر قرآنی گرفته می‌شود، نه از حافظه‌ی هوش مصنوعی."],
  dua: ["🤲 دعا",
    "از «منوی اصلی» ← «🤲 دعا».\n\n" +
    "• «📜 دعاهای قرآنی»: دعاهایی که در خود قرآن آمده، با متن، ترجمه و صوت.\n" +
    "• «🔎 جستجوی نام دعا»: اسم دعا را بنویس. اگر در کتابخانه باشد متن، صوت (یا لینک صوت) و در صورت وجود صوت ترجمه‌ی فارسی می‌آید.\n" +
    "• «🗂 کتابخانه»: دعاهایی که ادمین اضافه کرده (مثل کمیل و ندبه).\n\n" +
    "اگر دعایی نبود، درخواستت به ادمین می‌رسد تا از منبع معتبر اضافه کند. متن دعاها را هوش مصنوعی از خودش نمی‌نویسد، چون ممکن است غلط باشد."],
  search: ["🔎 جستجوی خبر با موضوع",
    "از «منوی اصلی» ← «🔎 جستجوی خبر با موضوع».\n\n" +
    "۱) موضوع را بنویس. مثال: «قیمت دلار» یا «هوش مصنوعی در آموزش».\n" +
    "۲) ربات خبرهای ۷ روز اخیر را از چند منبع فارسی و انگلیسی پیدا می‌کند.\n" +
    "۳) یک گزارش می‌گیری: خلاصه‌ی ماجرا، دیدگاه‌های مختلف منابع، بخش‌های نامشخص و لینک هر منبع.\n\n" +
    "ربات فقط تیتر خبرها را می‌خواند، نه متن کامل. برای جزئیات روی لینک منبع بزن."],
  topics: ["⭐️ موضوع‌های من",
    "از «منوی اصلی» ← «⭐️ موضوع‌های من».\n\n" +
    "۱) «➕ افزودن موضوع» را بزن و اسم موضوع را بنویس (مثلاً «هوش مصنوعی» یا «قیمت طلا»). تا ۱۰ موضوع می‌شود.\n" +
    "۲) هر وقت خواستی روی اسم موضوع بزن تا خبرهایش از چند منبع بیاید.\n" +
    "۳) «📰 خبر همه‌ی موضوع‌ها» همه را یک‌جا می‌گردد.\n" +
    "۴) 🗑 موضوع را حذف می‌کند.\n\n" +
    "بعد از هر «جستجوی خبر» هم دکمه‌ی «⭐️ ذخیره‌ی موضوع» می‌آید."],
  price: ["💰 قیمت ارز و طلا",
    "از «منوی اصلی» ← «💰 قیمت ارز و طلا» (یا دستور /price).\n\n" +
    "• قیمت دلار، یورو، تتر، طلا، سکه و چند رمزارز را نشان می‌دهد. فلش 🔺🔻 یعنی تغییر نسبت به قیمت قبلی.\n" +
    "• «🔄 تازه‌سازی»: قیمت را دوباره می‌گیرد.\n" +
    "• «🔴 به‌روزرسانی خودکار»: همین پیام چند ساعت خودش با تغییر قیمت عوض می‌شود.\n" +
    "• «📣 ارسال به کانالم»: قیمت‌ها را با امضای کانالت می‌فرستد. «📌 ارسال زنده» همان پست کانال را هم خودکار به‌روز نگه می‌دارد.\n\n" +
    "قیمت‌ها از tgju گرفته می‌شود و حدود هر ۳۰ دقیقه عوض می‌شود. تقریبی‌اند و برای معامله کافی نیستند."],
  cai: ["📊 کانال هوشمند",
    "اول از «📣 کانال من» کانالت را وصل کن (کانال باید عمومی باشد).\n\n" +
    "۱) «🔍 تحلیل پست‌های کانال»: ۵۰ پست آخر را می‌خواند و موضوع، لحن و ساختار پست‌هایت را می‌فهمد.\n" +
    "۲) «✍️ یک پست جدید»: یک پست هم‌سبک کانالت برایت می‌نویسد. با دکمه‌ی «ارسال به کانالم» منتشرش کن.\n" +
    "۳) «📰 اخبار مهم امروز»، «🎯 اخبار موضوع کانال» و «⭐️ اخبار موضوع‌های من»: خبرهای روز را به سبک کانالت پست می‌کند.\n۴) «⏰ ارسال روزانه»: ساعت و نوع محتوا را انتخاب کن (چندتا را می‌شود زد) تا هر روز پیش‌نویس‌هایش برایت بیاید. چیزی بدون تأیید تو در کانال منتشر نمی‌شود.\n۵) «📅 گزارش هفتگی»: آمار ۷ روز اخیر کانال (تعداد پست، بازدید، بهترین ساعت) را حساب می‌کند و هوش مصنوعی تحلیل و برنامه‌ی هفته‌ی بعد را می‌نویسد. در «⏰ ارسال روزانه» می‌توانی خودکار هر هفته برایت بیاید.\n\nهرچندبار بخواهی می‌توانی محتوا بگیری، تا سقف روزانه‌ای که ادمین به تو داده.\n\n" +
    "پیش‌نویس را قبل از انتشار بخوان، چون هوش مصنوعی ممکن است اشتباه کند."],
  channel: ["📣 کانال من",
    "«📣 کانال من» را بزن و ربات را مدیر کانالت کن، بعد آیدی کانال را بفرست.\n\n" +
    "بعد از اتصال: پست‌ها با امضای کانالت می‌آیند و با دکمه‌ی «ارسال به کانالم» همان‌جا منتشر می‌شوند. همین برای پیام‌های روزانه هم کار می‌کند.\n\n🎬 کلیپ: فایل ویدیو (یا گیف) را مستقیم برای ربات بفرست؛ متن زیر آن می‌شود کپشن و امضای کانالت اضافه می‌شود. پیش‌نویس می‌آید و با «ارسال به کانالم» منتشر می‌شود. با لینک مستقیم mp4 هم می‌شود: /clip لینک | متن"],
};

function helpMain(env, isAdmin) {
  const rows = [
    [{ text: "📰 اخبار و آموزش", callback_data: "pn:hp:content" }, { text: "😄 سرگرمی", callback_data: "pn:hp:fun" }],
    [{ text: "🌅 پیام‌های روزانه", callback_data: "pn:hp:daily" }, { text: "📖 قرآن", callback_data: "pn:hp:quran" }],
    [{ text: "🤲 دعا", callback_data: "pn:hp:dua" }, { text: "📣 کانال من", callback_data: "pn:hp:channel" }],
    [{ text: "🔎 جستجوی خبر", callback_data: "pn:hp:search" }, { text: "⭐️ موضوع‌های من", callback_data: "pn:hp:topics" }],
    [{ text: "📊 کانال هوشمند", callback_data: "pn:hp:cai" }, { text: "💰 قیمت ارز و طلا", callback_data: "pn:hp:price" }],
  ];
  if (isAdmin) rows.push([{ text: "🔐 راهنمای مدیریت", callback_data: "pn:hp:admin" }]);
  rows.push([{ text: "👨‍💻 تیم اجرایی", callback_data: "pn:team" }], BACK_MAIN);
  return {
    text: `ℹ️ <b>راهنما</b>\n\nربات ${esc(signature(env))}\nهمه‌ی کارها با دکمه‌هاست و لازم نیست دستوری حفظ کنی. با «${MENU_BTN}» هر وقت خواستی به منو برمی‌گردی.\n\nبرای آموزش هر بخش، آن را بزن:\n\n${teamText(env)}`,
    markup: { inline_keyboard: rows },
  };
}

function helpAdmin() {
  return [
    "🔐 <b>راهنمای مدیریت</b>",
    "",
    "• 👥 مدیریت (در منوی اصلی): لیست کاربران، تغییر سقف روزانه، حذف.",
    "• 📈 آمار استفاده: هر کاربر امروز و دیروز چند پیام و دستور داده.",
    "• 🧠 وضعیت AI: کدام کلید و مدل آماده یا در استراحت است.",
    "• /diag: هر منبع خبر و قیمت را از روی خود Cloudflare امتحان می‌کند و نشان می‌دهد کدام کار می‌کند.",
    "• /invite 3 10 ← ۳ رمز یک‌بارمصرف با سقف روزانه‌ی ۱۰",
    "• /limit شناسه عدد ← تغییر سقف (۰ = نامحدود)",
    "• /revoke شناسه ← حذف دسترسی",
    "",
    "🤲 کتابخانه‌ی دعا:",
    "• /adddua عنوان | متن دعا | لینک صوت | منبع | لینک صوت ترجمه‌ی فارسی (همه‌ی بعد از متن اختیاری‌اند)",
    "• /duas ← فهرست دعاها با شناسه",
    "• /deldua شناسه ← حذف دعا",
    "متن دعا را فقط از منبع معتبر کپی کن.",
    "",
    "پیش‌نویس‌های تو در کانال اصلی (CHANNEL_ID) منتشر می‌شوند.",
  ].join("\n");
}

async function setCommands(env) {
  try {
    await tg(env, "setMyCommands", {
      commands: [
        { command: "menu", description: "منوی اصلی" },
        { command: "daily", description: "پیام صبح بخیر، شب بخیر، انگیزشی" },
        { command: "quran", description: "قرآن: جزء، سوره، آیه" },
        { command: "price", description: "قیمت ارز، طلا و سکه" },
        { command: "dua", description: "دعا با متن و صوت" },
        { command: "help", description: "راهنما" },
        { command: "team", description: "تیم اجرایی" },
      ],
    });
  } catch (e) {
    console.log("setMyCommands failed:", e.message);
  }
}

// ---------------------------------------------------------------- ورودی‌ها
export default {
  // تلگرام وقتی پیام می‌آید اینجا درخواست می‌فرستد (webhook)
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    ctx.waitUntil(rememberOrigin(env, url.origin)); // آدرس Worker برای دکمه‌ی صفحه‌ی زنده‌ی قیمت

    // صفحه‌ی زنده‌ی قیمت‌ها (بدون هوش مصنوعی؛ خودش هر ۳۰ ثانیه به‌روز می‌شود)
    if (url.pathname === "/prices") return new Response(PRICE_PAGE, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
    if (url.pathname === "/api/prices") {
      try {
        return new Response(JSON.stringify(priceJson(await fetchPrices(env))), { headers: { "content-type": "application/json", "cache-control": "public, max-age=20", "access-control-allow-origin": "*" } });
      } catch (_) {
        return new Response(JSON.stringify({ error: true }), { status: 503, headers: { "content-type": "application/json" } });
      }
    }

    // یک بار این آدرس را در مرورگر باز کن تا webhook تنظیم شود
    if (url.pathname === "/setup") {
      if (url.searchParams.get("key") !== env.WEBHOOK_SECRET) {
        return new Response("forbidden", { status: 403 });
      }
      try {
        const data = await tg(env, "setWebhook", {
          url: `${url.origin}/webhook`,
          secret_token: env.WEBHOOK_SECRET,
          allowed_updates: ["message", "callback_query"],
        });
        await setCommands(env);
        return new Response(JSON.stringify(data));
      } catch (e) {
        return new Response(`error: ${e.message}`, { status: 500 });
      }
    }

    if (url.pathname === "/webhook" && request.method === "POST") {
      if (request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== env.WEBHOOK_SECRET) {
        return new Response("forbidden", { status: 403 });
      }
      const update = await request.json();
      // سریع جواب می‌دهیم و کار اصلی در پس‌زمینه انجام می‌شود
      ctx.waitUntil(handleUpdate(update, env));
      return new Response("ok");
    }

    return new Response("Tech news bot is running.");
  },

  // زمان‌بندی خودکار (Cron Trigger)
  async scheduled(event, env, ctx) {
    ctx.waitUntil(priceLiveTick(env).catch((e) => console.log("price tick failed:", e.message))); // پیام‌های قیمت زنده
    // Cron مخصوص قیمت (پیش‌فرض هر ۳۰ دقیقه) فقط قیمت را به‌روز می‌کند، نه اخبار را
    if (event && event.cron && event.cron === (env.PRICE_CRON || "*/30 * * * *")) return;
    const kinds = (env.CRON_KINDS || "news,edu,apps,github").split(",").map((s) => s.trim()).filter((k) => KIND[k]);
    ctx.waitUntil(runPipeline(env, kinds).catch((e) => notifyError(env, e)));
    ctx.waitUntil(dailyChannelDrafts(env).catch((e) => notifyError(env, e))); // پیش‌نویس روزانه‌ی کانال هوشمند
    ctx.waitUntil(weeklyAuto(env).catch((e) => notifyError(env, e))); // گزارش هفتگی خودکار
  },
};

// اگر کار از حد مجاز Cloudflare طولانی‌تر شد، به‌جای سکوت، پیام خطا می‌فرستیم
const withDeadline = (p, ms = 27000) =>
  Promise.race([
    p,
    new Promise((_, rej) =>
      setTimeout(() => rej(new Error("زمان تمام شد (محدودیت Cloudflare). یک بخش را جدا امتحان کن یا تعداد پست‌ها را کم کن.")), ms)
    ),
  ]);

async function handleUpdate(update, env) {
  let errChat = null;
  let isAdmin = false;
  try {
    if (update.callback_query) {
      const m = update.callback_query.message;
      errChat = m && m.chat ? m.chat.id : null;
      isAdmin = update.callback_query.from.id === Number(env.ADMIN_ID);
      return await handleCallback(env, update.callback_query);
    }
    const msg = update.message;
    if (!msg || !msg.from) return;
    const uid = msg.from.id;
    const chat = msg.chat.id;
    errChat = chat;
    isAdmin = uid === Number(env.ADMIN_ID);
    if (!isAdmin && msg.chat.type !== "private") return; // غیرادمین فقط در چت خصوصی
    const clipFile = msg.video || msg.animation || (msg.document && /^video\//.test(msg.document.mime_type || "") ? msg.document : null);
    if (clipFile && msg.chat.type === "private") return await handleClipMessage(env, msg, clipFile, isAdmin); // ویدیو ← پیش‌نویس کلیپ برای کانال
    const text = (msg.text || "").trim();
    if (!text) return;

    // قفل رمز: کسی که هنوز وارد نشده فقط می‌تواند رمز بفرستد
    let rec = null;
    if (!isAdmin) {
      rec = await getUser(env, uid);
      if (!rec) return await gate(env, msg, text);
    }
    if (!isAdmin) await trackUse(env, msg.from, text.startsWith("/") || BUTTONS[text] ? "c" : "m");

    const cmd = text.split(/[\s@]/)[0].toLowerCase();
    const arg = text.startsWith("/") ? text.replace(/^\S+\s*/, "").trim() : "";

    if (isAdmin && (await adminCommand(env, chat, cmd, text))) return;
    if (cmd === "/clip") {
      const cm = arg.match(/^(https:\/\/\S+)\s*\|?\s*([\s\S]*)$/);
      if (!cm) return await say(env, chat, "این‌طور بفرست:\n/clip https://…/video.mp4 | متن زیر کلیپ\nیا خود فایل ویدیو را برای ربات بفرست تا پیش‌نویس کلیپ بسازد.");
      return await clipDraft(env, chat, uid, cm[1], cm[2], isAdmin, rec);
    }

    let action = BUTTONS[text] || COMMANDS[cmd];
    if (action && ADMIN_ONLY.has(action) && !isAdmin) action = null;
    if (!action) {
      if (text.startsWith("/")) {
        await say(env, chat, "این دستور را نمی‌شناسم. «🏠 منوی اصلی» را بزن.");
        return;
      }
      // پیام معمولی: شاید جواب سؤالی است که ربات پرسیده (موضوع داستان، آیدی کانال، سوره، اسم دعا ...)
      const pending = await env.KV.get(`ask:${uid}`);
      if (pending) {
        await env.KV.delete(`ask:${uid}`);
        return await handleAnswer(env, msg, pending, text, isAdmin, rec);
      }
      return await showPanel(env, chat, "main", "", isAdmin, rec); // هر پیام نامربوط: منو را نشان بده
    }
    return await runAction(env, chat, uid, action, arg, isAdmin, rec);
  } catch (e) {
    await notifyError(env, e);
    if (!isAdmin && errChat) {
      const busyMsg = "🤖 هوش مصنوعی الان شلوغ است (محدودیت یا فشار روی سرویس گوگل). یکی دو دقیقه بعد دوباره امتحان کن.";
      try { await say(env, errChat, e && e.busy ? busyMsg : "⚠️ مشکلی پیش آمد. کمی بعد دوباره امتحان کن."); } catch (_) {}
    }
  }
}

// هر کاری که از دستور، دکمه‌ی پایین صفحه یا دکمه‌ی داخل پنل بیاید همین‌جا اجرا می‌شود
async function runAction(env, chat, uid, action, arg, isAdmin, rec, cq = null) {
  if (action === "panel") action = "admin";
  if (PANEL_ACTIONS.has(action)) {
    if (action === "menu") {
      if (isAdmin) await setCommands(env);
      await say(env, chat, "👋 سلام! از منوی زیر یک بخش را انتخاب کن.", { reply_markup: keyboardFor(isAdmin) });
    }
    return showPanel(env, chat, action === "menu" ? "main" : action, "", isAdmin, rec, cq);
  }
  if (action === "mychannel") return startChannel(env, chat, uid, isAdmin, rec);
  if (action === "diag" && isAdmin) return withDeadline(diagReport(env, chat));
  if (["joke", "humor", "story", "novel"].includes(action)) return funEntry(env, chat, uid, action, arg, isAdmin, rec);
  if (!CONTENT_ACTIONS.has(action)) return;

  // سقف روزانه برای کاربران عادی، تا سهمیه‌ی هوش مصنوعی تمام نشود
  if (!isAdmin && !(await takeQuota(env, uid, rec))) {
    return say(env, chat, "⏳ سهمیه‌ی امروزت تمام شد. فردا دوباره امتحان کن.");
  }

  if (action === "digest" || action === "iran_digest") {
    const kind = action === "digest" ? "news" : "iran";
    await say(env, chat, `در حال خواندن منابع (${KIND[kind].label})… ⏳`);
    const html = await withDeadline(makeDigest(env, kind, sigFor(env, rec)));
    return say(env, chat, html || "خبری پیدا نشد.", html ? HTML : {});
  }

  const kinds = action === "all" ? ["news", "edu", "apps", "github"] : [action];
  const names = kinds.map((k) => KIND[k].label).join("، ");
  await say(env, chat, `در حال آماده‌سازی (${names})… ⏳`);
  await withDeadline(runPipeline(env, kinds, chat));
}


// ---------------------------------------------------------------- کاربران و رمز دسترسی
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // ۳۱ نویسه، بدون حروف شبیه هم (I L O 0 1)
function randomChars(n) {
  let out = "";
  while (out.length < n) {
    for (const b of crypto.getRandomValues(new Uint8Array(n * 2))) {
      if (b < 248 && out.length < n) out += CODE_ALPHABET[b % 31]; // 248 = 31×8، برای یکنواخت بودن
    }
  }
  return out;
}
const makeCode = () => `AXON-${randomChars(4)}-${randomChars(4)}-${randomChars(4)}`;
const normalizeCode = (t) => {
  const c = t.toUpperCase().replace(/\s+/g, "");
  return /^AXON-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(c) ? c : null;
};

const defaultLimit = (env) => Number(env.USER_DAILY_LIMIT ?? 15);
const sigFor = (env, rec) => (rec && rec.channel && rec.channel.username ? `@${rec.channel.username}` : signature(env));

// رکورد کاربر: {name, via, at, limit, channel:{id,username,title}}
async function getUser(env, uid) {
  const raw = await env.KV.get(`user:${uid}`);
  if (raw === null) return null;
  try {
    const r = JSON.parse(raw);
    return r && typeof r === "object" ? r : { via: "password" };
  } catch (_) {
    return { via: "password" };
  }
}

async function saveUser(env, uid, rec) {
  await env.KV.put(`user:${uid}`, JSON.stringify(rec), {
    metadata: {
      name: (rec.name || "").slice(0, 60),
      via: rec.via || "password",
      limit: rec.limit ?? null,
      ch: rec.channel ? rec.channel.username : null,
      at: rec.at || 0,
    },
  });
}

// سقف روزانه برای هر کاربر. limit=0 یعنی نامحدود؛ null یعنی پیش‌فرض (USER_DAILY_LIMIT یا ۱۵)
async function takeQuota(env, uid, rec) {
  const limit = rec && rec.limit != null ? Number(rec.limit) : defaultLimit(env);
  if (!limit) return true;
  const key = `rl:${uid}:${new Date().toISOString().slice(0, 10)}`;
  const used = Number((await env.KV.get(key)) || 0);
  if (used >= limit) return false;
  await env.KV.put(key, String(used + 1), { expirationTtl: 172800 });
  return true;
}

// کاربر وارد‌نشده: فقط رمز می‌پذیریم. بعد از ۵ اشتباه، یک ساعت قفل می‌شود
async function gate(env, msg, text) {
  const uid = msg.from.id;
  const chat = msg.chat.id;
  if (text.startsWith("/")) return say(env, chat, "🔐 برای استفاده از ربات، رمز دسترسی را همین‌جا بفرست.");

  const failKey = `fail:${uid}`;
  const fails = Number((await env.KV.get(failKey)) || 0);
  if (fails >= 5) return say(env, chat, "⛔ تلاش‌های ناموفق زیاد بود. یک ساعت دیگر دوباره امتحان کن.");

  let via = null;
  let limit = null;
  if (env.ACCESS_PASSWORD && text === env.ACCESS_PASSWORD) {
    via = "password";
  } else {
    const code = normalizeCode(text);
    const raw = code ? await env.KV.get(`code:${code}`) : null;
    if (raw !== null) {
      await env.KV.delete(`code:${code}`); // یک‌بارمصرف
      via = "code";
      try { const j = JSON.parse(raw); if (j && j.limit != null) limit = Number(j.limit); } catch (_) {}
    }
  }

  // پیامی که رمز توشه را پاک می‌کنیم (اگر تلگرام اجازه بدهد)
  tg(env, "deleteMessage", { chat_id: chat, message_id: msg.message_id }).catch(() => {});

  if (!via) {
    await env.KV.put(failKey, String(fails + 1), { expirationTtl: 3600 });
    return say(env, chat, `❌ رمز درست نیست. (${fails + 1} از ۵)`);
  }

  await env.KV.delete(failKey);
  const name = [msg.from.first_name, msg.from.last_name].filter(Boolean).join(" ") + (msg.from.username ? ` @${msg.from.username}` : "");
  const rec = { name: name.slice(0, 60), via, at: Date.now(), limit, channel: null };
  await saveUser(env, uid, rec);
  await say(env, chat, "✅ خوش آمدی!", { reply_markup: keyboardFor(false) });
  await showPanel(env, chat, "main", "", false, rec);
  try {
    await say(env, Number(env.ADMIN_ID), `🔔 کاربر جدید: ${name} (${uid}) با ${via === "code" ? "رمز یک‌بارمصرف" : "رمز ثابت"} وارد شد.`);
  } catch (_) {}
}

// ---------------------------------------------------------------- دستورهای مدیریت (فقط ادمین)
async function adminCommand(env, chat, cmd, text) {
  const parts = text.split(/\s+/);
  if (await duaAdminCommand(env, chat, cmd, text)) return true;
  if (cmd === "/invite") {
    const n = Math.min(Math.max(parseInt(parts[1], 10) || 1, 1), 10);
    const limit = /^\d+$/.test(parts[2] || "") ? Number(parts[2]) : null;
    const codes = [];
    for (let i = 0; i < n; i++) {
      const c = makeCode();
      await env.KV.put(`code:${c}`, JSON.stringify({ at: Date.now(), limit }), { expirationTtl: 30 * 86400 });
      codes.push(c);
    }
    const lim = limit === null ? `پیش‌فرض (${defaultLimit(env) || "نامحدود"})` : limit === 0 ? "نامحدود" : String(limit);
    await say(
      env, chat,
      `🎟 ${n} رمز یک‌بارمصرف (۳۰ روز اعتبار)\nسقف روزانه‌ی هر نفر: ${lim}\n\n${codes.map((c) => `<code>${c}</code>`).join("\n")}\n\nهر رمز را فقط به یک نفر بده. با زدن روی رمز کپی می‌شود.\nبعداً از «${L.panel}» می‌توانی سقف را عوض کنی.`,
      HTML
    );
    return true;
  }
  if (cmd === "/revoke" || cmd === "/limit") {
    const target = (parts[1] || "").replace(/\D/g, "");
    if (!target) {
      await say(env, chat, cmd === "/limit" ? "مثال: /limit 123456789 20 (۰ = نامحدود)" : "مثال: /revoke 123456789");
      return true;
    }
    if (cmd === "/revoke") {
      await env.KV.delete(`user:${target}`);
      await say(env, chat, `✅ دسترسی ${target} حذف شد.`);
      return true;
    }
    const rec = await getUser(env, target);
    if (!rec) {
      await say(env, chat, "این شناسه در لیست کاربران نیست.");
      return true;
    }
    if (!/^\d+$/.test(parts[2] || "")) {
      await say(env, chat, "عدد سقف را بنویس. مثال: /limit 123456789 20");
      return true;
    }
    rec.limit = Number(parts[2]);
    await saveUser(env, target, rec);
    await say(env, chat, `✅ سقف روزانه‌ی ${target}: ${rec.limit === 0 ? "نامحدود" : rec.limit}`);
    return true;
  }
  return false;
}

// ---------------------------------------------------------------- پنل مدیریت
const limitText = (env, md) => {
  const lim = md.limit == null ? defaultLimit(env) : md.limit;
  return lim === 0 ? "نامحدود" : String(lim);
};

async function renderPanel(env) {
  const list = await env.KV.list({ prefix: "user:", limit: 20 });
  const rows = [];
  const lines = [];
  list.keys.forEach((k, i) => {
    const uid = k.name.slice(5);
    const md = k.metadata || {};
    lines.push(
      `${i + 1}. ${esc(md.name || "؟")} — <code>${esc(uid)}</code>\n    سقف روزانه: ${limitText(env, md)} • ${md.via === "code" ? "رمز یک‌بارمصرف" : "رمز ثابت"}${md.ch ? ` • کانال: @${esc(md.ch)}` : ""}`
    );
    rows.push([
      { text: `🔢 سقف: ${(md.name || uid).slice(0, 16)}`, callback_data: `ad:lim:${uid}` },
      { text: "🗑 حذف", callback_data: `ad:del:${uid}` },
    ]);
  });
  const head = list.keys.length ? `👥 <b>پنل مدیریت</b> (${list.keys.length} کاربر)\n\n${lines.join("\n\n")}` : "👥 <b>پنل مدیریت</b>\n\nهنوز کاربری وارد نشده.";
  return {
    text: `${head}\n\n🎟 ساخت رمز: /invite 3 10 (۳ رمز، سقف روزانه‌ی ۱۰ تا)`,
    markup: { inline_keyboard: [...rows, [btn("📈 آمار استفاده", "pn:stats:0"), btn("🧠 وضعیت AI", "pn:aistat")], BACK_MAIN] },
  };
}

async function sendPanel(env, chat) {
  const p = await renderPanel(env);
  return say(env, chat, p.text, { ...HTML, reply_markup: p.markup });
}

const editMsg = (env, cq, text, markup) =>
  tg(env, "editMessageText", { chat_id: cq.message.chat.id, message_id: cq.message.message_id, text, ...HTML, reply_markup: markup });

async function editPanel(env, cq) {
  const p = await renderPanel(env);
  return editMsg(env, cq, p.text, p.markup);
}

async function adminCallback(env, cq, rest) {
  const [act, uid, extra] = rest;
  await tg(env, "answerCallbackQuery", { callback_query_id: cq.id });
  if (act === "back" || !/^\d+$/.test(uid || "")) return editPanel(env, cq);
  const rec = await getUser(env, uid);
  if (!rec) return editPanel(env, cq); // قبلاً حذف شده

  const who = esc(rec.name || uid);
  if (act === "lim") {
    const mk = (n, label) => ({ text: label || String(n), callback_data: `ad:set:${uid}:${n}` });
    return editMsg(
      env, cq,
      `🔢 سقف روزانه‌ی <b>${who}</b>\nالان: ${limitText(env, rec)}\n\nیکی را انتخاب کن (یا با /limit ${uid} عدد دلخواه):`,
      { inline_keyboard: [[mk(5), mk(10), mk(20)], [mk(50), mk(100), mk(0, "♾ نامحدود")], [{ text: "↩️ برگشت", callback_data: "ad:back" }]] }
    );
  }
  if (act === "set") {
    rec.limit = Math.max(0, Number(extra) || 0);
    await saveUser(env, uid, rec);
    return editPanel(env, cq);
  }
  if (act === "del") {
    return editMsg(env, cq, `🗑 دسترسی <b>${who}</b> (<code>${uid}</code>) حذف شود؟`, {
      inline_keyboard: [[{ text: "✅ بله، حذف شود", callback_data: `ad:delok:${uid}` }, { text: "↩️ نه", callback_data: "ad:back" }]],
    });
  }
  if (act === "delok") {
    await env.KV.delete(`user:${uid}`);
    try { await say(env, Number(uid), "دسترسی‌ات به ربات توسط ادمین قطع شد."); } catch (_) {}
    return editPanel(env, cq);
  }
}

// ---------------------------------------------------------------- کانال شخصی کاربر
class UserError extends Error {}

async function startChannel(env, chat, uid, isAdmin, rec) {
  if (isAdmin) {
    return say(env, chat, `تو ادمین هستی و پست‌هایت در کانال اصلی (${env.CHANNEL_ID}) منتشر می‌شود. این بخش برای کاربران است.`);
  }
  if (!rec || rec.via !== "code") {
    return say(env, chat, "اتصال کانال فقط برای کسانی است که با رمز یک‌بارمصرف وارد شده‌اند.");
  }
  if (rec.channel) {
    return say(
      env, chat,
      `📣 کانال متصل: <b>${esc(rec.channel.title)}</b>\n🔗 https://t.me/${esc(rec.channel.username)}\nامضای پست‌ها: @${esc(rec.channel.username)}`,
      { ...HTML, reply_markup: { inline_keyboard: [[{ text: "🔄 تغییر کانال", callback_data: "ch:change" }, { text: "🗑 جدا کردن", callback_data: "ch:detach" }]] } }
    );
  }
  return askChannel(env, chat, uid);
}

async function askChannel(env, chat, uid) {
  let bot = "ربات";
  try { bot = "@" + (await tg(env, "getMe", {})).result.username; } catch (_) {}
  await env.KV.put(`ask:${uid}`, "channel", { expirationTtl: 900 });
  return say(
    env, chat,
    `📣 <b>اتصال کانال خودت</b>\n\n۱) کانالت باید <b>عمومی</b> باشد (آیدی داشته باشد).\n۲) ${esc(bot)} را به‌عنوان <b>مدیر</b> کانالت اضافه کن و اجازه‌ی <b>Post Messages</b> بده.\n۳) آیدی کانال را همین‌جا بفرست. مثال: <code>@mychannel</code>\n\nبعد از اتصال، زیر هر پست امضای کانالت می‌آید و دکمه‌ی «📣 ارسال به کانالم» می‌گیری. فقط اگر مدیر آن کانال باشی اجازه‌ی اتصال داری.`,
    HTML
  );
}

async function linkChannel(env, uid, raw) {
  const m =
    raw.match(/t\.me\/([A-Za-z][A-Za-z0-9_]{4,31})/) ||
    raw.match(/@([A-Za-z][A-Za-z0-9_]{4,31})/) ||
    raw.match(/^([A-Za-z][A-Za-z0-9_]{4,31})$/);
  if (!m) throw new UserError("آیدی کانال را مثل @mychannel بفرست.");
  const username = m[1];
  if (env.CHANNEL_ID && `@${username}`.toLowerCase() === String(env.CHANNEL_ID).toLowerCase()) {
    throw new UserError("این کانال اصلی ربات است و فقط ادمین می‌تواند در آن منتشر کند. کانال خودت را بفرست.");
  }
  let chat;
  try { chat = (await tg(env, "getChat", { chat_id: `@${username}` })).result; }
  catch (_) { throw new UserError("این کانال را پیدا نکردم. آیدی را درست بنویس و مطمئن شو کانال عمومی است."); }
  if (chat.type !== "channel") throw new UserError("این آیدی یک کانال نیست.");

  const botId = Number(env.TELEGRAM_BOT_TOKEN.split(":")[0]);
  let me;
  try { me = (await tg(env, "getChatMember", { chat_id: chat.id, user_id: botId })).result; }
  catch (_) { throw new UserError("ربات را هنوز مدیر کانال نکرده‌ای. اول مدیرش کن و دوباره آیدی را بفرست."); }
  if (me.status !== "administrator" || me.can_post_messages === false) {
    throw new UserError("ربات مدیر کانال نیست یا اجازه‌ی Post Messages ندارد. دسترسی را بده و دوباره بفرست.");
  }

  let you;
  try { you = (await tg(env, "getChatMember", { chat_id: chat.id, user_id: uid })).result; }
  catch (_) { throw new UserError("نتوانستم مدیر بودنت را در این کانال بررسی کنم."); }
  if (!["creator", "administrator"].includes(you.status)) {
    throw new UserError("تو مدیر این کانال نیستی، پس نمی‌توانی آن را وصل کنی.");
  }
  return { id: chat.id, username: chat.username || username, title: chat.title || username };
}

async function finishChannel(env, chat, uid, text, rec) {
  try {
    const info = await linkChannel(env, uid, text);
    rec.channel = info;
    await saveUser(env, uid, rec);
    return say(
      env, chat,
      `✅ کانال <b>${esc(info.title)}</b> وصل شد.\n🔗 لینک: https://t.me/${esc(info.username)}\n✍️ امضای پست‌ها: @${esc(info.username)}\n\nاز این به بعد زیر هر پست دکمه‌ی «📣 ارسال به کانالم» و «❌ رد» می‌بینی و خودت تصمیم می‌گیری پست در کانالت منتشر شود یا نه.`,
      HTML
    );
  } catch (e) {
    if (e instanceof UserError) {
      await env.KV.put(`ask:${uid}`, "channel", { expirationTtl: 900 }); // دوباره فرصت بده
      return say(env, chat, `❌ ${e.message}`);
    }
    throw e;
  }
}

async function channelCallback(env, cq, act, uid, rec) {
  await tg(env, "answerCallbackQuery", { callback_query_id: cq.id });
  if (!rec || rec.via !== "code") return;
  if (act === "detach") {
    rec.channel = null;
    await saveUser(env, uid, rec);
    return editMsg(env, cq, "🗑 کانال جدا شد. از این به بعد پست‌ها با امضای پیش‌فرض و بدون دکمه‌ی ارسال می‌آیند.", { inline_keyboard: [] });
  }
  if (act === "change") return askChannel(env, cq.message.chat.id, uid);
}

// ---------------------------------------------------------------- دکمه‌های زیر پیام‌ها
const answer = (env, cq, text, alert = false) =>
  tg(env, "answerCallbackQuery", { callback_query_id: cq.id, text, show_alert: alert });

async function handleCallback(env, cq) {
  const uid = cq.from.id;
  const isAdmin = uid === Number(env.ADMIN_ID);
  const rec = isAdmin ? null : await getUser(env, uid);
  if (!isAdmin && !rec) return answer(env, cq, "اجازه نداری.", true);
  if (!isAdmin && !String(cq.data || "").startsWith("pn:")) await trackUse(env, cq.from, "c");

  const [ns, ...rest] = (cq.data || "").split(":");
  if (["pn", "ac", "dm", "qr", "du", "ns", "ca", "ts", "pr"].includes(ns)) return panelCallback(env, cq, ns, rest, isAdmin, rec);
  if (ns === "ad") return isAdmin ? adminCallback(env, cq, rest) : answer(env, cq, "اجازه نداری.", true);
  if (ns === "ch") return channelCallback(env, cq, rest[0], uid, rec);
  if (ns === "fn") {
    await answer(env, cq);
    return funEntry(env, cq.message.chat.id, uid, rest[0], "", isAdmin, rec);
  }
  if (ns === "nv") return novelCallback(env, cq, rest, isAdmin, rec);
  if (ns === "ok" || ns === "no") return draftCallback(env, cq, ns, rest[0], isAdmin, rec);
}

async function draftCallback(env, cq, action, id, isAdmin, rec) {
  const raw = await env.KV.get(`draft:${id}`);
  if (!raw) return answer(env, cq, "این پیش‌نویس دیگر وجود ندارد.");
  const draft = JSON.parse(raw);
  const owner = draft.owner || 0; // 0 = پیش‌نویس ادمین
  if (owner ? cq.from.id !== owner : !isAdmin) return answer(env, cq, "اجازه نداری.", true);

  if (action === "ok") {
    let target = env.CHANNEL_ID;
    if (owner) {
      if (!rec || !rec.channel) return answer(env, cq, "اول کانالت را وصل کن (📣 کانال من).", true);
      target = rec.channel.id;
      try { // هنوز مدیر کانال باشد
        const st = (await tg(env, "getChatMember", { chat_id: target, user_id: owner })).result.status;
        if (!["creator", "administrator"].includes(st)) throw new Error("not admin");
      } catch (_) {
        return answer(env, cq, "دیگر مدیر آن کانال نیستی یا ربات دسترسی ندارد.", true);
      }
    }
    try {
      if (draft.video) await sendClip(env, target, draft.video, draft.caption);
      else await sendPost(env, target, draft.image, draft.caption);
    } catch (e) {
      return answer(env, cq, `ارسال نشد: ${String(e.message).slice(0, 150)}`, true);
    }
    await answer(env, cq, "منتشر شد ✅");
  } else {
    await answer(env, cq, "رد شد ❌");
  }
  await env.KV.delete(`draft:${id}`);
  await tg(env, "editMessageReplyMarkup", {
    chat_id: cq.message.chat.id,
    message_id: cq.message.message_id,
    reply_markup: { inline_keyboard: [] },
  });
}

// ---------------------------------------------------------------- کلیپ (ویدیو)
// کلیپ با لینک مستقیم https (تلگرام تا ۲۰ مگابایت را از لینک می‌گیرد) یا با file_id ویدیویی که کاربر برای ربات فرستاده
async function sendClip(env, chatId, video, caption, markup) {
  const extra = markup ? { reply_markup: markup } : {};
  caption = String(caption || "");
  if (caption.length <= CAPTION_LIMIT) {
    return tg(env, "sendVideo", { chat_id: chatId, video, caption, parse_mode: "HTML", supports_streaming: true, ...extra });
  }
  await tg(env, "sendVideo", { chat_id: chatId, video, supports_streaming: true });
  return tg(env, "sendMessage", { chat_id: chatId, text: caption, parse_mode: "HTML", link_preview_options: { is_disabled: true }, ...extra });
}

// پیش‌نویس کلیپ برای کانال (ادمین یا کاربری که کانال وصل کرده)؛ با «انتشار» همان کلیپ با امضا در کانال می‌رود
async function clipDraft(env, chat, uid, video, rawCaption, isAdmin, rec) {
  if (!chanOf(env, isAdmin, rec)) return say(env, chat, "برای فرستادن کلیپ به کانال، اول کانالت را وصل کن (📣 کانال من).");
  const caption = [esc(String(rawCaption || "").trim().slice(0, 800)), esc(sigFor(env, rec))].filter(Boolean).join("\n\n");
  const id = crypto.randomUUID().replace(/-/g, "").slice(0, 8);
  await env.KV.put(`draft:${id}`, JSON.stringify({ image: null, video, caption, owner: isAdmin ? 0 : uid }), { expirationTtl: 7 * 86400 });
  const rows = [[btn(isAdmin ? "✅ انتشار" : "📣 ارسال به کانالم", `ok:${id}`), btn("❌ رد", `no:${id}`)]];
  try {
    return await sendClip(env, chat, video, caption, { inline_keyboard: rows });
  } catch (e) {
    await env.KV.delete(`draft:${id}`);
    return say(env, chat, `⚠️ کلیپ را نتوانستم بفرستم: ${String(e.message).slice(0, 120)}\nلینک باید مستقیم (https و فایل mp4 تا ۲۰ مگابایت) باشد. یا خود فایل ویدیو را برای ربات بفرست.`);
  }
}

async function handleClipMessage(env, msg, clip, isAdmin) {
  const uid = msg.from.id, chat = msg.chat.id;
  let rec = null;
  if (!isAdmin) {
    rec = await getUser(env, uid);
    if (!rec) return; // وارد نشده
    await trackUse(env, msg.from, "m");
  }
  return clipDraft(env, chat, uid, clip.file_id, msg.caption || "", isAdmin, rec);
}

// پیش‌نویس متنی (جوک، طنز): ادمین و کاربرِ دارای کانال دکمه‌ی انتشار می‌گیرند
async function sendTextDraft(env, chat, html, isAdmin, rec, extraRow = null) {
  const rows = [];
  if (isAdmin || (rec && rec.channel)) {
    const id = crypto.randomUUID().replace(/-/g, "").slice(0, 8);
    await env.KV.put(`draft:${id}`, JSON.stringify({ image: null, caption: html, owner: isAdmin ? 0 : chat }), { expirationTtl: 7 * 86400 });
    rows.push([
      { text: isAdmin ? "✅ انتشار" : "📣 ارسال به کانالم", callback_data: `ok:${id}` },
      { text: "❌ رد", callback_data: `no:${id}` },
    ]);
  }
  if (extraRow) rows.push(extraRow);
  return say(env, chat, html, rows.length ? { ...HTML, reply_markup: { inline_keyboard: rows } } : HTML);
}

// ---------------------------------------------------------------- پنل سرگرمی: جوک، طنز، داستان، رمان
const NUM = ["1️⃣", "2️⃣", "3️⃣", "4️⃣", "5️⃣"];

function sendFunPanel(env, chat) {
  const p = panelFun();
  return say(env, chat, p.text, { ...HTML, reply_markup: p.markup });
}

async function funEntry(env, chat, uid, mode, arg, isAdmin, rec) {
  if ((mode === "story" || mode === "novel") && !arg) {
    await env.KV.put(`ask:${uid}`, mode, { expirationTtl: 900 });
    return say(
      env, chat,
      mode === "story"
        ? "📖 موضوع داستان را بنویس. مثال: «دزدی که عاشق کتاب شد» یا «ماجرای یک ربات تنها»"
        : "📚 موضوع رمان را بنویس (مثلاً «عاشقانه در جنگ» یا «معمایی در کتابخانه»)\nیا اسم یک رمان واقعی را بفرست تا معرفی‌اش کنم و اگر در دامنه‌ی عمومی بود، بخش‌به‌بخش با ترجمه‌ی فارسی بخوانی."
    );
  }
  return runFun(env, chat, uid, mode, arg, isAdmin, rec);
}

async function handleAnswer(env, msg, mode, text, isAdmin, rec) {
  const chat = msg.chat.id;
  const uid = msg.from.id;
  if (mode === "channel") return finishChannel(env, chat, uid, text, rec || { via: "code" });
  if (mode === "quran") return quranAsk(env, chat, uid, text, isAdmin, rec);
  if (mode === "dua") return duaAsk(env, chat, uid, text, isAdmin, rec);
  if (mode === "newssearch") return runNewsSearch(env, chat, uid, text, isAdmin, rec);
  if (mode === "addtopic") return topicAnswer(env, chat, uid, text, isAdmin, rec);
  return runFun(env, chat, uid, mode, text, isAdmin, rec);
}

async function runFun(env, chat, uid, mode, topic, isAdmin, rec) {
  if (!isAdmin && !(await takeQuota(env, uid, rec))) {
    return say(env, chat, "⏳ سهمیه‌ی امروزت تمام شد. فردا دوباره امتحان کن.");
  }
  topic = String(topic || "").slice(0, 200);
  await say(env, chat, mode === "novel" ? "در حال جستجو… 🔎" : "در حال نوشتن… ✍️");
  const sig = sigFor(env, rec);
  await withDeadline(
    mode === "joke" ? genJokes(env, chat, topic, sig, isAdmin, rec)
    : mode === "humor" ? genHumor(env, chat, topic, sig, isAdmin, rec)
    : mode === "story" ? genStory(env, chat, topic, sig)
    : genNovel(env, chat, topic, sig)
  );
}

const SAFE_RULES = "Original content only. Suitable for a general audience: no explicit sexual content, no graphic violence, no hate, no jokes based on ethnic, religious, gender or regional stereotypes, no politics.";

async function genJokes(env, chat, topic, sig, isAdmin, rec) {
  const prompt = `Write 3 short, witty, original jokes in natural Persian${topic ? ` about: "${topic}"` : ""}.
${SAFE_RULES}
Each joke 1-4 sentences. Reply ONLY with JSON: {"items":["...","...","..."]}`;
  const data = extractJson(await ask(env, prompt, 2500));
  const items = (data.items || []).slice(0, 3);
  if (!items.length) throw new Error("جوکی ساخته نشد");
  const html = `😂 <b>جوک${topic ? ` — ${esc(topic)}` : ""}</b>\n\n${items.map((t, i) => `${NUM[i]} ${esc(t)}`).join("\n\n")}\n\n${esc(sig)}`;
  return sendTextDraft(env, chat, html, isAdmin, rec);
}

async function genHumor(env, chat, topic, sig, isAdmin, rec) {
  const prompt = `Write one short humorous piece in natural Persian${topic ? ` about: "${topic}"` : " (a funny observation about daily life, technology or work)"}.
${SAFE_RULES}
Under 700 characters. Reply ONLY with JSON: {"title_fa":"...","text_fa":"..."}`;
  const data = extractJson(await ask(env, prompt, 2500));
  const html = `🤣 <b>${esc(data.title_fa)}</b>\n\n${esc(data.text_fa)}\n\n${esc(sig)}`;
  return sendTextDraft(env, chat, html, isAdmin, rec);
}

// تکه‌تکه کردن متن بلند برای محدودیت ۴۰۹۶ حرفی تلگرام
function splitText(text, max = 3500) {
  const parts = [];
  let cur = "";
  for (const para of text.split(/\n+/)) {
    if (cur && (cur + "\n\n" + para).length > max) { parts.push(cur); cur = para; }
    else cur = cur ? cur + "\n\n" + para : para;
  }
  if (cur) parts.push(cur);
  return parts;
}

async function genStory(env, chat, topic, sig) {
  const prompt = `Write an original Persian short story (about 450-550 words) on this theme: "${topic}".
It needs a clear title, a vivid opening, a small twist and a satisfying ending. ${SAFE_RULES}
Output format: the FIRST line is the title only (no quotes, no markdown). Then a blank line. Then the story in plain paragraphs (no markdown).`;
  const out = (await ask(env, prompt, 5000)).trim();
  const [first, ...rest] = out.split("\n");
  const title = first.replace(/^[#*\s"«]+|[*"»\s]+$/g, "");
  const parts = splitText(rest.join("\n").trim() || out);
  for (let i = 0; i < parts.length; i++) {
    const head = i === 0 ? `📖 <b>${esc(title)}</b>\n\n` : "";
    const foot = i === parts.length - 1 ? `\n\n${esc(sig)}` : "";
    await say(env, chat, head + esc(parts[i]) + foot, HTML);
  }
}

// ---- رمان: معرفی بر اساس موضوع/اسم؛ متن کامل فقط برای آثار دامنه‌ی عمومی (Project Gutenberg)
async function genNovel(env, chat, text, sig) {
  const prompt = `The user wrote (in Persian or another language): "${text}".
It is either the name of a real novel (or its author), or a theme/genre/mood they want to read about.
Reply ONLY with JSON:
{"mode":"title"|"topic","books":[{"title_fa":"","title_en":"","author":"","year":"","summary_fa":"","why_fa":""}]}
Rules:
- mode "title": exactly 1 book (the one they named). mode "topic": up to 4 real, well-known novels that match the theme.
- Only REAL existing books. If unsure a book exists, leave it out.
- title_en: the English title as listed by Project Gutenberg or Wikipedia, Latin letters only.
- summary_fa: 2 sentences in Persian IN YOUR OWN WORDS (never quote the book, no spoilers of the ending).
- why_fa: one Persian sentence on why it fits the request.`;
  const data = extractJson(await ask(env, prompt, 3500));
  const books = (data.books || []).slice(0, data.mode === "title" ? 1 : 4);
  if (!books.length) return say(env, chat, "رمان مناسبی پیدا نکردم. موضوع را کمی دقیق‌تر بنویس.");

  const found = await Promise.all(books.map(findPublicDomain));
  for (let i = 0; i < books.length; i++) {
    const b = books[i];
    const pd = found[i];
    const lines = [
      `📚 <b>${esc(b.title_fa || b.title_en)}</b>${b.title_en ? ` (${esc(b.title_en)})` : ""}`,
      `✍️ ${esc(b.author)}${b.year ? ` • ${esc(b.year)}` : ""}`,
      "",
      esc(b.summary_fa),
      b.why_fa ? `💡 ${esc(b.why_fa)}` : "",
      "",
      pd
        ? `✅ این اثر در دامنه‌ی عمومی است. متن اصلی: https://www.gutenberg.org/ebooks/${pd.id}\nمی‌توانی بخش‌به‌بخش با ترجمه‌ی فارسی (ترجمه‌ی ماشینی) بخوانی:`
        : "©️ این اثر (یا ترجمه‌اش) احتمالاً هنوز مشمول کپی‌رایت است، پس متن کامل را نمی‌فرستم. از کتابفروشی، کتابخانه یا ناشر قانونی تهیه‌اش کن.",
    ];
    if (i === books.length - 1) lines.push("", esc(sig));
    await say(env, chat, lines.filter((l, j) => l !== "" || lines[j - 1] !== "").join("\n"), {
      ...HTML,
      ...(pd ? { reply_markup: { inline_keyboard: [[{ text: "📖 شروع خواندن", callback_data: `nv:${pd.id}:0` }]] } } : {}),
    });
  }
}

// فقط اگر Gutendex بگوید کپی‌رایت ندارد (copyright === false). ادعای مدل ملاک نیست
async function findPublicDomain(book) {
  try {
    const last = String(book.author || "").split(/[ ,]+/).filter(Boolean).pop() || "";
    const q = `${book.title_en || ""} ${last}`.trim();
    if (!book.title_en || !q) return null;
    const r = await fetch(`https://gutendex.com/books/?search=${encodeURIComponent(q)}`, {
      headers: { "User-Agent": UA }, signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) return null;
    const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
    const want = norm(book.title_en).slice(0, 14);
    if (!want) return null;
    const hit = ((await r.json()).results || []).find((x) => x.copyright === false && norm(x.title).includes(want));
    return hit ? { id: hit.id, title: hit.title } : null;
  } catch (_) {
    return null;
  }
}

async function novelCallback(env, cq, rest, isAdmin, rec) {
  const uid = cq.from.id;
  const chat = cq.message.chat.id;
  const id = Number(rest[0]);
  const part = Math.max(0, Number(rest[1]) || 0);
  await tg(env, "answerCallbackQuery", { callback_query_id: cq.id });
  if (!id) return;
  if (!isAdmin && !(await takeQuota(env, uid, rec))) {
    return say(env, chat, "⏳ سهمیه‌ی امروزت تمام شد. فردا دوباره امتحان کن.");
  }
  try {
    await withDeadline(sendNovelPart(env, chat, id, part, sigFor(env, rec)));
  } catch (e) {
    await notifyError(env, e);
    if (!isAdmin) await say(env, chat, "⚠️ نشد این بخش را بیاورم. کمی بعد دوباره امتحان کن.");
  }
}

async function sendNovelPart(env, chat, id, part, sig) {
  // دوباره از Gutendex می‌پرسیم که واقعاً دامنه‌ی عمومی است
  const meta = await (await fetch(`https://gutendex.com/books/${id}`, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(8000) })).json();
  if (meta.copyright !== false) return say(env, chat, "این اثر در دامنه‌ی عمومی نیست و متنش را نمی‌فرستم.");

  let raw = "";
  for (const u of [`https://www.gutenberg.org/cache/epub/${id}/pg${id}.txt`, `https://www.gutenberg.org/files/${id}/${id}-0.txt`]) {
    const r = await fetch(u, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(15000) });
    if (r.ok) { raw = await r.text(); break; }
  }
  if (!raw) throw new Error("متن کتاب از Gutenberg گرفته نشد");

  // حذف سرصفحه و پاورقی Gutenberg
  const s = raw.indexOf("*** START OF");
  const e = raw.lastIndexOf("*** END OF");
  const body = raw.slice(s >= 0 ? raw.indexOf("\n", s) + 1 : 0, e > 0 ? e : undefined).trim();

  // مرز بخش‌ها: تابعی قطعی از موقعیت، تا بخش n+1 دقیقاً از جایی شروع شود که n تمام شده
  const SIZE = 1800;
  const boundary = (x) => {
    if (x >= body.length) return body.length;
    const a = body.indexOf("\n\n", x);
    const b = body.indexOf("\r\n\r\n", x);
    const p = a < 0 ? b : b < 0 ? a : Math.min(a, b);
    if (p !== -1 && p - x <= 1000) return p + (body[p] === "\r" ? 4 : 2);
    const q = body.indexOf(". ", x + 300);
    if (q !== -1 && q - x <= 1500) return q + 2;
    return Math.min(x + 1200, body.length);
  };
  const start = part === 0 ? 0 : boundary(part * SIZE);
  if (start >= body.length) return say(env, chat, `🎉 «${esc(meta.title)}» تمام شد.`, HTML);
  const end = boundary((part + 1) * SIZE);
  const chunk = body.slice(start, end).trim();
  const total = Math.ceil(body.length / SIZE);

  const fa = await ask(
    env,
    `Translate the following excerpt from the public-domain novel "${meta.title}" into fluent, literary Persian. Keep the paragraphs. Output ONLY the translation, no notes.\n\n${chunk}`,
    4500
  );
  const nav = [];
  if (part > 0) nav.push({ text: "⏮ قبلی", callback_data: `nv:${id}:${part - 1}` });
  if (end < body.length) nav.push({ text: "⏭ بعدی", callback_data: `nv:${id}:${part + 1}` });
  await say(
    env, chat,
    `📖 <b>${esc(meta.title)}</b> — بخش ${part + 1} از حدود ${total}\n\n${esc(fa.trim().slice(0, 3600))}\n\n<i>ترجمه‌ی ماشینی از متن دامنه‌ی عمومی</i>\n${esc(sig)}`,
    { ...HTML, ...(nav.length ? { reply_markup: { inline_keyboard: [nav] } } : {}) }
  );
}

// ---------------------------------------------------------------- پنل‌ها (منوی دکمه‌ای)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const btn = (text, data) => ({ text, callback_data: data });

function panelFun() {
  return {
    text: "😄 <b>سرگرمی</b>\n\nیکی را انتخاب کن:",
    markup: { inline_keyboard: [
      [btn("😂 جوک", "fn:joke"), btn("🤣 مطلب خنده‌دار", "fn:humor")],
      [btn("📖 داستان کوتاه", "fn:story"), btn("📚 رمان", "fn:novel")],
      BACK_MAIN,
    ] },
  };
}

async function buildPanel(env, name, arg, isAdmin, rec, chatId = 0) {
  if (name === "main") {
    const rows = [
      [btn("📰 اخبار و آموزش", "pn:content"), btn("🔎 جستجوی خبر", "ns:ask")],
      [btn("💰 قیمت ارز و طلا", "pn:price")],
      [btn("⭐️ موضوع‌های من", "pn:topics"), btn("😄 سرگرمی", "pn:fun")],
      [btn("🌅 پیام‌های روزانه", "pn:daily"), btn("📖 قرآن", "pn:quran")],
      [btn("🤲 دعا", "pn:dua"), btn("📣 کانال من", "ac:mychannel")],
      [btn("📊 کانال هوشمند", "pn:cai"), btn("ℹ️ راهنما", "pn:help")],
      [btn("👨‍💻 تیم اجرایی", "pn:team")],
    ];
    if (isAdmin) rows.push([btn("👥 مدیریت", "pn:admin")]);
    return { text: `🏠 <b>منوی اصلی</b>\n\nیک بخش را انتخاب کن:`, markup: { inline_keyboard: rows } };
  }
  if (name === "price") {
    const hasCh = !!chanOf(env, isAdmin, rec);
    const webUrl = await priceWebUrl(env);
    try {
      return { text: priceText(await fetchPrices(env), null), markup: priceMarkup(arg === "L", hasCh, webUrl) };
    } catch (e) {
      console.log("price failed:", e.message);
      return { text: "😔 الان نتوانستم قیمت‌ها را بگیرم. چند دقیقه بعد دوباره بزن.", markup: priceMarkup(false, hasCh, webUrl) };
    }
  }
  if (name === "content") {
    return {
      text: "📰 <b>اخبار و آموزش</b>\n\nیک مورد را بزن. هر کدام کمی طول می‌کشد.",
      markup: { inline_keyboard: [
        [btn(L.news, "ac:news"), btn(L.edu, "ac:edu")],
        [btn(L.apps, "ac:apps"), btn(L.github, "ac:github")],
        [btn(L.iran, "ac:iran"), btn(L.all, "ac:all")],
        [btn(L.digest, "ac:digest"), btn(L.iran_digest, "ac:iran_digest")],
        BACK_MAIN,
      ] },
    };
  }
  if (name === "fun") return panelFun();
  if (name === "daily") {
    return {
      text: "🌅 <b>پیام‌های روزانه</b>\n\nپیام آماده برای کانال یا دوستانت. یکی را انتخاب کن:",
      markup: { inline_keyboard: [
        [btn("🌅 صبح بخیر", "pn:dk:morning"), btn("🌙 شب بخیر", "pn:dk:night")],
        [btn("💪 انگیزشی", "pn:dk:motiv")],
        BACK_MAIN,
      ] },
    };
  }
  if (name === "dk") {
    const k = DAILY[arg];
    if (!k) return buildPanel(env, "daily", "", isAdmin, rec);
    const rows = [];
    const opts = Object.entries(k.opts);
    for (let i = 0; i < opts.length; i += 2) {
      rows.push(opts.slice(i, i + 2).map(([key, o]) => btn(o.label, `dm:${arg}:${key}`)));
    }
    rows.push([btn("⬅️ برگشت", "pn:daily")]);
    return { text: `${k.emoji} <b>${k.title}</b>\n\n${k.ask}`, markup: { inline_keyboard: rows } };
  }
  if (name === "quran") {
    return {
      text: "📖 <b>قرآن</b>\n\nمتن از سرویس معتبر قرآنی گرفته می‌شود.",
      markup: { inline_keyboard: [
        [btn("📚 جزءها (۳۰ جزء)", "pn:qjuz"), btn("📖 سوره‌ها", "pn:qsur:1")],
        [btn("🔎 سوره یا آیه‌ی خاص", "qr:ask")],
        BACK_MAIN,
      ] },
    };
  }
  if (name === "qjuz") {
    const rows = [];
    for (let i = 1; i <= 30; i += 5) {
      rows.push([0, 1, 2, 3, 4].map((d) => btn(`${faNum(i + d)}`, `qr:j:${i + d}`)));
    }
    rows.push([btn("⬅️ قرآن", "pn:quran")]);
    return { text: "📚 <b>جزءها</b>\n\nشماره‌ی جزء را بزن:", markup: { inline_keyboard: rows } };
  }
  if (name === "qsur") {
    const per = 20;
    const pages = Math.ceil(SURAHS.length / per);
    const pg = Math.min(Math.max(parseInt(arg, 10) || 1, 1), pages);
    const rows = [];
    const slice = SURAHS.slice((pg - 1) * per, pg * per);
    for (let i = 0; i < slice.length; i += 2) {
      rows.push(slice.slice(i, i + 2).map((s, j) => {
        const n = (pg - 1) * per + i + j + 1;
        return btn(`${faNum(n)}. ${s[0]}`, `qr:p:${n}:1`);
      }));
    }
    const nav = [];
    if (pg > 1) nav.push(btn("⏮ قبلی", `pn:qsur:${pg - 1}`));
    nav.push(btn(`${faNum(pg)}/${faNum(pages)}`, "pn:qsur:" + pg));
    if (pg < pages) nav.push(btn("⏭ بعدی", `pn:qsur:${pg + 1}`));
    rows.push(nav, [btn("⬅️ قرآن", "pn:quran")]);
    return { text: "📖 <b>سوره‌ها</b>\n\nسوره را بزن:", markup: { inline_keyboard: rows } };
  }
  if (name === "dua") {
    return {
      text: "🤲 <b>دعا</b>\n\nدعا را از فهرست انتخاب کن یا اسمش را بنویس. متن دعا همراه با صوت (یا لینک صوت) می‌آید.",
      markup: { inline_keyboard: [
        [btn("📜 دعاهای قرآنی", "pn:dseed")],
        [btn("🗂 کتابخانه‌ی دعاها", "pn:dlib"), btn("🔎 جستجوی نام دعا", "du:ask")],
        BACK_MAIN,
      ] },
    };
  }
  if (name === "dseed") {
    const rows = [];
    DUA_SEED.forEach((d, i) => {
      if (i % 2 === 0) rows.push([]);
      rows[rows.length - 1].push(btn(d.title.slice(0, 30), `du:q:${i}`));
    });
    rows.push([btn("⬅️ دعا", "pn:dua")]);
    return { text: "📜 <b>دعاهای قرآنی</b>\n\nدعاهایی که در خود قرآن آمده‌اند:", markup: { inline_keyboard: rows } };
  }
  if (name === "dlib") {
    const items = await duaLibrary(env);
    const rows = items.slice(0, 40).map((d) => [btn(d.title.slice(0, 40), `du:k:${d.id}`)]);
    rows.push([btn("🔎 جستجوی نام دعا", "du:ask")], [btn("⬅️ دعا", "pn:dua")]);
    return {
      text: items.length
        ? "🗂 <b>کتابخانه‌ی دعاها</b>\n\nدعایی را انتخاب کن:"
        : "🗂 <b>کتابخانه‌ی دعاها</b>\n\nهنوز دعایی اضافه نشده. ادمین می‌تواند با /adddua اضافه کند. اسم دعا را از «جستجو» بفرست تا به ادمین برسد.",
      markup: { inline_keyboard: rows },
    };
  }
  if (name === "topics") {
    const uid = isAdmin ? Number(env.ADMIN_ID) : chatId;
    const list = await getTopics(env, uid);
    const rows = list.map((t, i) => [btn(`📰 ${t}`.slice(0, 40), `ts:g:${i}`), btn("🗑", `ts:d:${i}`)]);
    rows.push([btn("➕ افزودن موضوع", "ts:add")]);
    if (list.length > 1) rows.push([btn("📰 خبر همه‌ی موضوع‌ها", "ts:all")]);
    rows.push(BACK_MAIN);
    return {
      text: list.length
        ? `⭐️ <b>موضوع‌های من</b> (${faNum(list.length)} از ${faNum(MAX_TOPICS)})\n\nروی هر موضوع بزنی، خبرهایش از چند منبع و دیدگاه می‌آید. 🗑 حذفش می‌کند.`
        : "⭐️ <b>موضوع‌های من</b>\n\nهنوز موضوعی ثبت نکرده‌ای. با «➕ افزودن موضوع» اسم موضوع را بنویس (مثلاً «هوش مصنوعی» یا «قیمت طلا»).",
      markup: { inline_keyboard: rows },
    };
  }
  if (name === "stats" && isAdmin) return statsPanel(env, arg);
  if (name === "aistat" && isAdmin) {
    return { text: aiStatusText(env), markup: { inline_keyboard: [[btn("🔄 تازه‌سازی", "pn:aistat")], [btn("👥 مدیریت", "pn:admin")]] } };
  }
  if (name === "cai" || name === "cah") {
    const ch = chanOf(env, isAdmin, rec);
    if (!ch) {
      return { text: "📊 <b>کانال هوشمند</b>\n\nاول کانالت را وصل کن (📣 کانال من).", markup: { inline_keyboard: [[btn("📣 کانال من", "ac:mychannel")], BACK_MAIN] } };
    }
    const uid = isAdmin ? Number(env.ADMIN_ID) : chatId;
    const c = await getCai(env, uid);
    if (name === "cah") {
      const modes = new Set(c.modes && c.modes.length ? c.modes : ["post"]);
      const tick = (m) => (modes.has(m) ? "✅ " : "⬜ ");
      const hrs = [8, 10, 12, 15, 18, 21];
      return {
        text: `⏰ <b>ارسال خودکار روزانه</b>\n\nهر روز بعد از ساعتی که انتخاب می‌کنی، پیش‌نویس‌ها برایت می‌آید (به وقت ایران). چیزی بدون تأیید تو منتشر نمی‌شود.\n\nوضعیت: ${c.hour == null ? "خاموش" : `ساعت ${faNum(c.hour)}`}\n\nچه محتوایی بیاید؟ (چندتا را می‌توانی بزنی)\nهرکدام یک پیش‌نویس جدا می‌شود.\n\nتوجه: ارسال با زمان‌بندی Cron انجام می‌شود، پس ممکن است چند ساعت دیرتر برسد.`,
        markup: { inline_keyboard: [
          [btn(`${tick("post")}✍️ ${MODE_LABEL.post}`, "ca:m:post")],
          [btn(`${tick("all")}📰 ${MODE_LABEL.all}`, "ca:m:all")],
          [btn(`${tick("channel")}🎯 ${MODE_LABEL.channel}`, "ca:m:channel")],
          [btn(`${tick("topics")}⭐️ ${MODE_LABEL.topics}`, "ca:m:topics")],
          hrs.slice(0, 3).map((h) => btn(`${faNum(h)}:۰۰`, `ca:h:${h}`)),
          hrs.slice(3).map((h) => btn(`${faNum(h)}:۰۰`, `ca:h:${h}`)),
          [btn(`${c.weekly ? "✅" : "⬜"} 📅 گزارش هفتگی خودکار`, "ca:wkt")],
          [btn("⛔ خاموش", "ca:h:off")],
          [btn("⬅️ کانال هوشمند", "pn:cai")],
        ] },
      };
    }
    const when = c.at ? new Date(c.at).toISOString().slice(0, 10) : null;
    const q = await quotaLine(env, uid, rec, isAdmin);
    return {
      text: `📊 <b>کانال هوشمند</b>${ch.username ? ` — @${esc(ch.username)}` : ""}\n\n` +
        `تحلیل کانال: ${c.profile ? `✅ انجام شده (${when}، ${faNum(c.n || 0)} پست)` : "❌ هنوز انجام نشده"}\n` +
        `ارسال روزانه: ${c.hour == null ? "خاموش" : `⏰ ساعت ${faNum(c.hour)}`}\n` +
        `گزارش هفتگی خودکار: ${c.weekly ? "روشن" : "خاموش"}\n` +
        `${q}\n\nهرچندبار بخواهی می‌توانی محتوا بگیری؛ هر بار یکی از سهمیه‌ی روزانه‌ات کم می‌شود.`,
      markup: { inline_keyboard: [
        [btn("🔍 تحلیل پست‌های کانال", "ca:an")],
        [btn("✍️ پست هم‌سبک کانال", "ca:gen"), btn("📰 اخبار مهم امروز", "ca:g:all")],
        [btn("🎯 اخبار موضوع کانال", "ca:g:channel"), btn("⭐️ اخبار موضوع‌های من", "ca:g:topics")],
        [btn("📅 گزارش هفتگی", "ca:wk")],
        [btn("⏰ ارسال روزانه", "pn:cah"), ...(c.profile ? [btn("🧾 چه فهمیدی؟", "ca:show")] : [])],
        BACK_MAIN,
      ] },
    };
  }
  if (name === "help") return helpMain(env, isAdmin);
  if (name === "hp") {
    const t = arg === "admin" && isAdmin ? ["🔐 مدیریت", null] : HELP_TOPICS[arg];
    if (!t) return helpMain(env, isAdmin);
    return {
      text: t[1] === null ? helpAdmin() : `<b>${t[0]}</b>\n\n${esc(t[1])}`,
      markup: { inline_keyboard: [[btn("⬅️ راهنما", "pn:help")], BACK_MAIN] },
    };
  }
  if (name === "team") return { text: teamText(env), markup: { inline_keyboard: [BACK_MAIN] } };
  if (name === "admin" && isAdmin) {
    const p = await renderPanel(env);
    return p;
  }
  return buildPanel(env, "main", "", isAdmin, rec);
}

// اگر از دکمه آمده باشد همان پیام را ویرایش می‌کنیم، وگرنه پیام جدید
async function showPanel(env, chat, name, arg, isAdmin, rec, cq = null) {
  const p = await buildPanel(env, name, arg, isAdmin, rec, chat);
  if (cq) {
    try {
      return await editMsg(env, cq, p.text, p.markup);
    } catch (e) {
      if (/not modified/i.test(e.message)) return;
    }
  }
  return say(env, chat, p.text, { ...HTML, reply_markup: p.markup });
}

// ---------------------------------------------------------------- پیام‌های روزانه: صبح بخیر، شب بخیر، انگیزشی
const DAILY = {
  morning: {
    emoji: "🌅", title: "صبح بخیر", ask: "کدام سبک؟", en: "a good-morning (صبح بخیر)",
    opts: {
      warm: { label: "🙂 صمیمی", en: "warm, friendly, 2-4 short lines" },
      formal: { label: "📜 رسمی", en: "polite and formal, 2-3 lines" },
      short: { label: "✨ کوتاه", en: "very short, one or two lines" },
    },
  },
  night: {
    emoji: "🌙", title: "شب بخیر", ask: "کدام سبک؟", en: "a good-night (شب بخیر)",
    opts: {
      warm: { label: "🙂 صمیمی", en: "warm, calming, 2-4 short lines" },
      formal: { label: "📜 رسمی", en: "polite and formal, 2-3 lines" },
      short: { label: "✨ کوتاه", en: "very short, one or two lines" },
    },
  },
  motiv: {
    emoji: "💪", title: "پیام انگیزشی", ask: "درباره‌ی چه موضوعی؟", en: "a motivational",
    opts: {
      any: { label: "⭐️ عمومی", en: "general motivation, 2-4 short lines" },
      study: { label: "📚 درس و کنکور", en: "motivation for studying and exams, 2-4 short lines" },
      work: { label: "💼 کار و موفقیت", en: "motivation for work and success, 2-4 short lines" },
      calm: { label: "🕊 آرامش و صبر", en: "calm, patience and hope, 2-4 short lines" },
      restart: { label: "🔁 شروع دوباره", en: "starting over after failure, 2-4 short lines" },
    },
  },
};
const DAILY_ANGLES = ["a fresh start", "hope", "gratitude", "family and friends", "small steps", "tea or coffee", "nature and sky", "kindness", "patience", "energy", "calm mind", "smiling"];

async function dailyMessage(env, chat, uid, kind, opt, isAdmin, rec) {
  const k = DAILY[kind];
  const o = k && k.opts[opt];
  if (!o) return;
  if (!isAdmin && !(await takeQuota(env, uid, rec))) {
    return say(env, chat, "⏳ سهمیه‌ی امروزت تمام شد. فردا دوباره امتحان کن.");
  }
  await say(env, chat, "در حال نوشتن… ✍️");
  const angle = DAILY_ANGLES[Math.floor(Math.random() * DAILY_ANGLES.length)];
  const prompt = `Write ONE ${k.en} message in natural, warm Persian (Farsi) for a Telegram channel audience.
Style: ${o.en}. Angle for variety: ${angle}. Random seed: ${Math.floor(Math.random() * 1e6)}.
Rules: original wording; do not quote poems, books or religious texts; no politics; no stereotypes; suitable for all ages; use 1-3 fitting emojis.
Reply ONLY with JSON: {"text_fa":"..."}`;
  const data = extractJson(await withDeadline(ask(env, prompt, 1500)));
  if (!data.text_fa) throw new Error("پیامی ساخته نشد");
  const html = `${esc(data.text_fa)}\n\n${esc(sigFor(env, rec))}`;
  return sendTextDraft(env, chat, html, isAdmin, rec, [btn("🔄 یکی دیگر", `dm:${kind}:${opt}`), btn("🌅 پیام‌های روزانه", "pn:daily")]);
}

// ---------------------------------------------------------------- قرآن
// [نام فارسی، تعداد آیه، نام‌های دیگر...]. فقط برای پیدا کردن سوره؛ خود متن همیشه از سرویس قرآنی می‌آید
const SURAHS = [
  ["الفاتحه", 7, "فاتحه", "حمد"], ["البقره", 286], ["آل عمران", 200], ["النساء", 176], ["المائده", 120],
  ["الأنعام", 165], ["الأعراف", 206], ["الأنفال", 75], ["التوبه", 129, "برائت"], ["یونس", 109],
  ["هود", 123], ["یوسف", 111], ["الرعد", 43], ["ابراهیم", 52], ["الحجر", 99],
  ["النحل", 128], ["الإسراء", 111, "بنی اسرائیل"], ["الکهف", 110], ["مریم", 98], ["طه", 135],
  ["الأنبیاء", 112], ["الحج", 78], ["المؤمنون", 118], ["النور", 64], ["الفرقان", 77],
  ["الشعراء", 227], ["النمل", 93], ["القصص", 88], ["العنکبوت", 69], ["الروم", 60],
  ["لقمان", 34], ["السجده", 30], ["الأحزاب", 73], ["سبأ", 54], ["فاطر", 45],
  ["یس", 83, "یاسین"], ["الصافات", 182], ["ص", 88], ["الزمر", 75], ["غافر", 85, "مومن"],
  ["فصلت", 54], ["الشوری", 53], ["الزخرف", 89], ["الدخان", 59], ["الجاثیه", 37],
  ["الأحقاف", 35], ["محمد", 38], ["الفتح", 29], ["الحجرات", 18], ["ق", 45],
  ["الذاریات", 60], ["الطور", 49], ["النجم", 62], ["القمر", 55], ["الرحمن", 78],
  ["الواقعه", 96], ["الحدید", 29], ["المجادله", 22], ["الحشر", 24], ["الممتحنه", 13],
  ["الصف", 14], ["الجمعه", 11], ["المنافقون", 11], ["التغابن", 18], ["الطلاق", 12],
  ["التحریم", 12], ["الملک", 30], ["القلم", 52], ["الحاقه", 52], ["المعارج", 44],
  ["نوح", 28], ["الجن", 28], ["المزمل", 20], ["المدثر", 56], ["القیامه", 40],
  ["الإنسان", 31, "دهر"], ["المرسلات", 50], ["النبأ", 40], ["النازعات", 46], ["عبس", 42],
  ["التکویر", 29], ["الانفطار", 19], ["المطففین", 36], ["الانشقاق", 25], ["البروج", 22],
  ["الطارق", 17], ["الأعلی", 19], ["الغاشیه", 26], ["الفجر", 30], ["البلد", 20],
  ["الشمس", 15], ["اللیل", 21], ["الضحی", 11], ["الشرح", 8, "انشراح"], ["التین", 8],
  ["العلق", 19], ["القدر", 5], ["البینه", 8], ["الزلزله", 8], ["العادیات", 11],
  ["القارعه", 11], ["التکاثر", 8], ["العصر", 3], ["الهمزه", 9], ["الفیل", 5],
  ["قریش", 4], ["الماعون", 7], ["الکوثر", 3], ["الکافرون", 6], ["النصر", 3],
  ["المسد", 5, "تبت"], ["الإخلاص", 4, "اخلاص", "توحید"], ["الفلق", 5], ["الناس", 6],
];
const SURAH_OFFSET = (() => { let a = 0; return SURAHS.map((s) => { const o = a; a += s[1]; return o; }); })();
const QURAN_API = "https://api.alquran.cloud/v1";
const AUDIO_CDN = "https://cdn.islamic.network/quran/audio/128/ar.alafasy";
const arEd = (env) => env.QURAN_AR_EDITION || "quran-uthmani";
const faEds = (env) => String(env.QURAN_FA_EDITION || "fa.fooladvand,fa.makarem").split(",").map((s) => s.trim()).filter(Boolean);
const globalAyah = (s, a) => SURAH_OFFSET[s - 1] + a;
const audioUrl = (s, a) => `${AUDIO_CDN}/${globalAyah(s, a)}.mp3`;

// یکسان‌سازی املا برای جستجو: ی/ي، ک/ك، همزه‌ها، «ال» اول، فاصله و اعراب
function nameKey(t) {
  let s = String(t || "")
    .replace(/[ً-ٰٟـ‌‍]/g, "")
    .replace(/[يى]/g, "ی").replace(/ك/g, "ک").replace(/[أإآٱ]/g, "ا").replace(/ة/g, "ه").replace(/ؤ/g, "و").replace(/ئ/g, "ی")
    .replace(/[\s\-_.]/g, "");
  if (s.length > 3 && s.startsWith("ال")) s = s.slice(2);
  return s;
}
const toLatinDigits = (t) => String(t || "").replace(/[۰-۹]/g, (d) => "۰۱۲۳۴۵۶۷۸۹".indexOf(d)).replace(/[٠-٩]/g, (d) => "٠١٢٣٤٥٦٧٨٩".indexOf(d));

function findSurah(name) {
  const k = nameKey(name);
  if (!k) return 0;
  for (let i = 0; i < SURAHS.length; i++) {
    if (SURAHS[i].some((v, j) => j !== 1 && nameKey(v) === k)) return i + 1;
  }
  if (k.length >= 3) { // پیشوند یکتا، مثلاً «بقر»
    const hits = [];
    SURAHS.forEach((s, i) => { if (s.some((v, j) => j !== 1 && nameKey(v).startsWith(k))) hits.push(i + 1); });
    if (hits.length === 1) return hits[0];
  }
  return 0;
}

// ورودی کاربر ← {s, from, to, hasAyah} یا {error}
function parseQuranQuery(text) {
  let t = toLatinDigits(text).replace(/[،,]/g, " ").trim();
  if (/(آیت|ایت|آیة|آیه|ایه)\s*ال?\s*کرسی/.test(t.replace(/[يك]/g, (c) => (c === "ي" ? "ی" : "ک")))) return { s: 2, from: 255, to: 255, hasAyah: true };
  let m = t.match(/^(\d{1,3})\s*[:：/]\s*(\d{1,3})(?:\s*(?:-|–|—|تا)\s*(\d{1,3}))?$/);
  let name, a, b;
  if (m) { name = m[1]; a = m[2]; b = m[3]; }
  else {
    t = t.replace(/سوره‌?ی?|سورة|آیات|آیه‌?ی?|آیة|ایات|ایه|شماره/g, " ").replace(/\s+/g, " ").trim();
    m = t.match(/^(.*?)(?:\s+(\d{1,3})(?:\s*(?:-|–|—|تا)\s*(\d{1,3}))?)?$/);
    if (!m) return { error: 1 };
    name = m[1].trim(); a = m[2]; b = m[3];
  }
  const s = /^\d{1,3}$/.test(name) ? Number(name) : findSurah(name);
  if (!s || s < 1 || s > 114) return { error: 1 };
  const count = SURAHS[s - 1][1];
  if (!a) return { s, from: 1, to: count, hasAyah: false };
  const from = Number(a);
  const to = b ? Number(b) : from;
  if (from < 1 || from > count || to < from) return { error: 2, s, count };
  return { s, from, to: Math.min(to, count), hasAyah: true };
}

async function quranGet(path) {
  const r = await fetch(`${QURAN_API}${path}`, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(12000) });
  if (!r.ok) throw new Error(`Quran API ${r.status}`);
  const j = await r.json();
  if (!j || j.code !== 200 || !j.data) throw new Error("Quran API: پاسخ نامعتبر");
  return j.data;
}

// آیه‌های from..to از یک سوره، عربی و (اگر شد) ترجمه‌ی فارسی. [{n, ar, fa}]
async function fetchAyahs(env, s, from, to) {
  const ar = arEd(env);
  const pick = (d, id) => (Array.isArray(d) ? d.find((x) => x.edition && x.edition.identifier === id) : null);
  const build = (aAr, aFa) => {
    const out = [];
    for (let n = from; n <= to; n++) {
      const x = aAr.find((v) => v.numberInSurah === n);
      if (!x) return null;
      const y = aFa ? aFa.find((v) => v.numberInSurah === n) : null;
      out.push({ n, ar: x.text, fa: y ? y.text : null });
    }
    return out;
  };
  for (const fa of faEds(env)) { // ترجمه‌ی اول کار نکرد، بعدی
    for (const query of [`?offset=${from - 1}&limit=${to - from + 1}`, ""]) { // اگر پارامترها پشتیبانی نشد، کل سوره را می‌گیریم
      try {
        const d = await quranGet(`/surah/${s}/editions/${ar},${fa}${query}`);
        const a = pick(d, ar), b = pick(d, fa);
        if (a && b) { const r = build(a.ayahs, b.ayahs); if (r) return r; }
      } catch (e) {
        console.log(`quran editions ${fa}:`, e.message);
      }
    }
  }
  try { // ترجمه‌های تنظیم‌شده کار نکردند: از فهرست خود سرویس یکی دیگر پیدا کن
    const list = await quranGet("/edition?type=translation&language=fa");
    const ids = (Array.isArray(list) ? list : []).map((e) => e && e.identifier).filter((x) => x && !faEds(env).includes(x)).slice(0, 2);
    for (const fa of ids) {
      try {
        const d2 = await quranGet(`/surah/${s}/editions/${ar},${fa}`);
        const a2 = pick(d2, ar), b2 = pick(d2, fa);
        if (a2 && b2) { const r2 = build(a2.ayahs, b2.ayahs); if (r2) return r2; }
      } catch (_) {}
    }
  } catch (_) {}
  const d = await quranGet(`/surah/${s}/${ar}`); // فقط عربی
  const r = build(d.ayahs, null);
  if (!r) throw new Error("آیه پیدا نشد");
  return r;
}

function renderAyahs(s, list) {
  const head = `📖 <b>سوره ${esc(SURAHS[s - 1][0])}</b> — آیه ${faNum(list[0].n)}${list.length > 1 ? `–${faNum(list[list.length - 1].n)}` : ""}`;
  const body = list.map((a) => `<b>${faNum(a.n)}.</b> ${esc(a.ar)}${a.fa ? `\n<i>${esc(a.fa)}</i>` : ""}`).join("\n\n");
  return `${head}\n\n${body}`;
}

// صفحه‌ی خواندن: چند آیه پشت هم، با دکمه‌ی قبلی/بعدی/صوت
async function quranShow(env, chat, s, from, maxTo = 0) {
  const count = SURAHS[s - 1][1];
  from = Math.min(Math.max(from, 1), count);
  const to = Math.min(maxTo || from + 6, count, from + 14);
  let list = await fetchAyahs(env, s, from, to);
  while (list.length > 1 && renderAyahs(s, list).length > 3700) list = list.slice(0, -1); // حد ۴۰۹۶ حرفی تلگرام
  const last = list[list.length - 1].n;
  const html = renderAyahs(s, list);
  const rows = [[]];
  if (from > 1) rows[0].push(btn("⏮ قبلی", `qr:p:${s}:${Math.max(1, from - 7)}`));
  rows[0].push(btn("🔊 صوت", `qr:a:${s}:${from}:${last}`));
  if (last < count) rows[0].push(btn("⏭ بعدی", `qr:p:${s}:${last + 1}`));
  else if (s < 114) rows[0].push(btn("⏭ سوره‌ی بعد", `qr:p:${s + 1}:1`));
  rows.push([btn("📖 فهرست سوره‌ها", "pn:qsur:1"), btn("📖 قرآن", "pn:quran")]);
  const parts = splitText(html, 3900);
  for (let i = 0; i < parts.length; i++) {
    await say(env, chat, parts[i], { ...HTML, ...(i === parts.length - 1 ? { reply_markup: { inline_keyboard: rows } } : {}) });
  }
  const n = autoAudioN(env); // صوت عربی و فارسی چند آیه‌ی اول، خودکار همراه متن (بقیه با دکمه‌ی «ادامه‌ی صوت»)
  if (n) await quranAudio(env, chat, s, from, last, n);
}

// صوت هر آیه: اول خوانش عربی (قاری ar.alafasy)، بعد صوت ترجمه‌ی فارسی (QURAN_FA_AUDIO_EDITION).
// state.faFail یعنی صوت فارسی در دسترس نیست و دیگر امتحانش نمی‌کنیم
// نسخه‌ی صوت فارسی: اگر QURAN_FA_AUDIO_EDITION ندادی، از فهرست خود سرویس پیدا می‌شود و یک ماه در KV می‌ماند (مقدار off = خاموش)
async function faAudioEdition(env) {
  if (env.QURAN_FA_AUDIO_EDITION) return env.QURAN_FA_AUDIO_EDITION;
  try { const c = await env.KV.get("qr:faaudio"); if (c) return c; } catch (_) {}
  try {
    const d = await quranGet("/edition?format=audio&language=fa");
    const ids = (Array.isArray(d) ? d : []).map((e) => e && e.identifier).filter(Boolean);
    if (ids.length) {
      const pick = ids.find((x) => /hedayat|fooladvand/i.test(x)) || ids[0];
      try { await env.KV.put("qr:faaudio", pick, { expirationTtl: 30 * 86400 }); } catch (_) {}
      return pick;
    }
  } catch (e) { console.log("fa audio list:", e.message); }
  return "fa.hedayatfarfooladvand";
}
const faAudioUrl = (ed, s, a) => `https://cdn.islamic.network/quran/audio/128/${ed}/${globalAyah(s, a)}.mp3`;
const autoAudioN = (env) => Math.min(4, Math.max(0, Number(env.QURAN_AUTO_AUDIO ?? 2))); // چند آیه همراه متن، خودکار صوت بگیرد

async function sendAyahAudio(env, chat, s, a, label, state) {
  let arOk = true;
  try {
    await tg(env, "sendAudio", { chat_id: chat, audio: audioUrl(s, a), caption: `🕌 ${label} (عربی)` });
  } catch (_) { arOk = false; }
  if (state.faEd === undefined) state.faEd = await faAudioEdition(env);
  if (state.faEd !== "off" && !state.faFail) {
    try {
      await tg(env, "sendAudio", { chat_id: chat, audio: faAudioUrl(state.faEd, s, a), caption: `🇮🇷 ${label} (ترجمه‌ی فارسی)` });
    } catch (_) {
      state.faFail = true;
      if (!env.QURAN_FA_AUDIO_EDITION) { try { await env.KV.delete("qr:faaudio"); } catch (_e) {} } // دفعه‌ی بعد از اول پیدا کن
    }
  }
  return arOk;
}

// اگر صوت فارسی کار نکرد، ادمین (حداکثر روزی یک بار) خبردار می‌شود تا اسم نسخه را عوض کند
async function noteFaAudioMissing(env) {
  try {
    const key = `famiss:${new Date().toISOString().slice(0, 10)}`;
    if (await env.KV.get(key)) return;
    await env.KV.put(key, "1", { expirationTtl: 172800 });
    await say(env, Number(env.ADMIN_ID), `⚠️ صوت ترجمه‌ی فارسی قرآن ارسال نشد. نسخه‌ی فعلی: ${env.QURAN_FA_AUDIO_EDITION || "خودکار"}\nاگر این اسم درست نیست، متغیر QURAN_FA_AUDIO_EDITION را با اسم درست بساز (یا مقدار off بگذار تا خاموش شود).`);
  } catch (_) {}
}

async function quranAudio(env, chat, s, from, to, limit = 4) {
  const last = Math.min(to, SURAHS[s - 1][1]);
  const end = Math.min(last, from + limit - 1); // پیش‌فرض ۴ آیه در هر بار (هر آیه دو فایل: عربی و فارسی)
  const state = { faFail: false };
  const failed = [];
  for (let a = from; a <= end; a++) {
    if (!(await sendAyahAudio(env, chat, s, a, `${SURAHS[s - 1][0]} — آیه ${faNum(a)}`, state))) failed.push(a);
  }
  const notes = [];
  if (failed.length) notes.push(`🔗 صوت عربی این آیه‌ها در تلگرام باز نشد. لینک مستقیم:\n${failed.map((a) => `آیه ${faNum(a)}: ${audioUrl(s, a)}`).join("\n")}`);
  if (state.faFail) { notes.push("🇮🇷 صوت ترجمه‌ی فارسی برای این آیه‌ها در دسترس نبود."); await noteFaAudioMissing(env); }
  const rows = end < last ? [[btn("🔊 ادامه‌ی صوت", `qr:a:${s}:${end + 1}:${last}`)]] : [];
  if (notes.length || rows.length) {
    await say(env, chat, notes.join("\n\n") || "ادامه‌ی صوت:", rows.length ? { reply_markup: { inline_keyboard: rows } } : {});
  }
}

// متن عربی یک جزء کامل، در چند پیام
async function quranJuz(env, chat, n) {
  if (!(n >= 1 && n <= 30)) return;
  const d = await quranGet(`/juz/${n}/${arEd(env)}`);
  const ayahs = d.ayahs || [];
  if (!ayahs.length) throw new Error("جزء خالی بود");
  const chunks = [];
  let cur = `📚 <b>جزء ${faNum(n)}</b>\n`;
  let lastSurah = 0;
  for (const a of ayahs) {
    const sn = a.surah ? a.surah.number : 0;
    let piece = "";
    if (sn !== lastSurah) {
      piece += `\n📖 <b>سوره ${esc(SURAHS[sn - 1] ? SURAHS[sn - 1][0] : (a.surah && a.surah.name) || "")}</b>\n`;
      lastSurah = sn;
    }
    piece += `${esc(a.text)} ﴿${faNum(a.numberInSurah)}﴾ `;
    if ((cur + piece).length > 3700) { chunks.push(cur); cur = ""; }
    cur += piece;
  }
  if (cur.trim()) chunks.push(cur);
  const nav = [[]];
  if (n > 1) nav[0].push(btn("⏮ جزء قبل", `qr:j:${n - 1}`));
  if (n < 30) nav[0].push(btn("⏭ جزء بعد", `qr:j:${n + 1}`));
  nav.push([btn("📚 فهرست جزءها", "pn:qjuz"), btn("📖 قرآن", "pn:quran")]);
  for (let i = 0; i < chunks.length; i++) {
    await say(env, chat, chunks[i], { ...HTML, ...(i === chunks.length - 1 ? { reply_markup: { inline_keyboard: nav } } : {}) });
    if (i < chunks.length - 1) await sleep(350); // تلگرام پشت‌سرهم زیاد را دوست ندارد
  }
}

// جواب کاربر به «سوره یا آیه‌ی خاص»
async function quranAsk(env, chat, uid, text, isAdmin, rec) {
  const q = parseQuranQuery(text);
  if (q.error) {
    await env.KV.put(`ask:${uid}`, "quran", { expirationTtl: 900 }); // دوباره فرصت بده
    return say(
      env, chat,
      q.error === 2
        ? `شماره‌ی آیه درست نیست. سوره‌ی ${SURAHS[q.s - 1][0]} ${faNum(q.count)} آیه دارد. دوباره بنویس.`
        : "نشناختم. چند نمونه:\n۲:۲۵۵\nبقره ۲۵۵\nیاسین ۱-۱۰\nسوره الرحمن\nآیت الکرسی",
      { reply_markup: { inline_keyboard: [[btn("📖 قرآن", "pn:quran")]] } }
    );
  }
  await withDeadline(quranShow(env, chat, q.s, q.from, q.hasAyah ? q.to : 0));
}

// ---------------------------------------------------------------- دعا
// دعاهایی که خودشان آیه‌ی قرآن‌اند: متن و ترجمه از سرویس قرآنی می‌آید، نه از حافظه‌ی هوش مصنوعی.
// refs: [سوره، از آیه، تا آیه]
const DUA_SEED = [
  { title: "آیت‌الکرسی", refs: [[2, 255, 255]], alias: ["آیة الکرسی", "ایت الکرسی"] },
  { title: "ربّنا آتنا فی الدنیا حسنه", refs: [[2, 201, 201]], alias: ["دعای دنیا و آخرت", "ربنا اتنا"] },
  { title: "ربّنا لا تؤاخذنا (پایان بقره)", refs: [[2, 286, 286]], alias: ["ربنا لا تواخذنا", "آمن الرسول"] },
  { title: "رب اشرح لی صدری", refs: [[20, 25, 28]], alias: ["دعای موسی", "شرح صدر"] },
  { title: "دعای یونس (لا اله الا انت)", refs: [[21, 87, 87]], alias: ["لا اله الا انت سبحانک", "یونس"] },
  { title: "ربّنا ظلمنا انفسنا", refs: [[7, 23, 23]], alias: ["دعای آدم", "توبه آدم"] },
  { title: "رب زدنی علما", refs: [[20, 114, 114]], alias: ["افزایش علم", "دعای علم"] },
  { title: "ربّنا هب لنا من ازواجنا", refs: [[25, 74, 74]], alias: ["دعای خانواده", "قرة اعین"] },
  { title: "رب اغفر لی و لوالدی", refs: [[71, 28, 28]], alias: ["دعای پدر و مادر", "دعا برای والدین"] },
  { title: "حسبنا الله و نعم الوکیل", refs: [[3, 173, 173]], alias: ["حسبنا الله"] },
  { title: "ربّنا افرغ علینا صبرا", refs: [[2, 250, 250]], alias: ["دعای صبر", "صبر"] },
  { title: "رب هب لی من لدنک ذریه طیبه", refs: [[3, 38, 38]], alias: ["دعای فرزند", "ذریه"] },
  { title: "رب اوزعنی ان اشکر نعمتک", refs: [[27, 19, 19]], alias: ["دعای شکر", "شکر نعمت"] },
  { title: "ربّنا تقبل منا", refs: [[2, 127, 128]], alias: ["دعای ابراهیم و اسماعیل", "تقبل"] },
  { title: "رب اجعلنی مقیم الصلاه", refs: [[14, 40, 41]], alias: ["دعای نماز"] },
  { title: "ربّنا اغفر لنا و لاخواننا", refs: [[59, 10, 10]], alias: ["دعا برای برادران ایمانی"] },
  { title: "حسبی الله لا اله الا هو", refs: [[9, 129, 129]], alias: ["حسبی الله"] },
  { title: "ربّنا لا تزغ قلوبنا", refs: [[3, 8, 9]], alias: ["ثبات قلب", "دعای ثبات"] },
  { title: "رب اعوذ بک من همزات الشیاطین", refs: [[23, 97, 98]], alias: ["پناه از شیطان"] },
  { title: "رب ادخلنی مدخل صدق", refs: [[17, 80, 80]], alias: ["دعای ورود و خروج"] },
  { title: "ربّنا آتنا من لدنک رحمه", refs: [[18, 10, 10]], alias: ["دعای اصحاب کهف", "رحمت"] },
  { title: "رب انی لما انزلت الی من خیر فقیر", refs: [[28, 24, 24]], alias: ["دعای روزی", "دعای موسی برای روزی"] },
];

async function duaLibrary(env) {
  const out = [];
  let cursor;
  do {
    const r = await env.KV.list({ prefix: "dua:", cursor, limit: 100 });
    for (const k of r.keys) out.push({ id: k.name.slice(4), title: (k.metadata && k.metadata.title) || k.name.slice(4) });
    cursor = r.list_complete ? null : r.cursor;
  } while (cursor && out.length < 200);
  return out;
}

async function sendDuaSeed(env, chat, i) {
  const d = DUA_SEED[i];
  if (!d) return;
  await say(env, chat, `🤲 <b>${esc(d.title)}</b>`, HTML);
  const audio = [];
  for (const [s, from, to] of d.refs) {
    const list = await fetchAyahs(env, s, from, to);
    for (const p of splitText(renderAyahs(s, list), 3900)) await say(env, chat, p, HTML);
    for (let a = from; a <= to; a++) audio.push([s, a]);
  }
  const state = { faFail: false };
  const failed = [];
  for (const [s, a] of audio.slice(0, Math.max(2, autoAudioN(env)))) { // چند آیه‌ی اول، هرکدام عربی + فارسی
    if (!(await sendAyahAudio(env, chat, s, a, `${d.title} — ${SURAHS[s - 1][0]} ${faNum(a)}`, state))) failed.push([s, a]);
  }
  const notes = [];
  if (failed.length) notes.push(`🔗 صوت عربی:\n${failed.map(([s, a]) => audioUrl(s, a)).join("\n")}`);
  if (state.faFail) { notes.push("🇮🇷 صوت ترجمه‌ی فارسی در دسترس نبود."); await noteFaAudioMissing(env); }
  if (audio.length > Math.max(2, autoAudioN(env))) notes.push("برای شنیدن بقیه‌ی آیه‌ها از «📖 قرآن» همان سوره را باز کن.");
  if (!notes.length) notes.push("منبع: متن، ترجمه و صوت از سرویس قرآنی");
  return say(env, chat, notes.join("\n\n"), { reply_markup: { inline_keyboard: [[btn("📜 دعاهای قرآنی", "pn:dseed"), btn("🤲 دعا", "pn:dua")]] } });
}

async function sendDuaLib(env, chat, id) {
  const raw = await env.KV.get(`dua:${id}`);
  if (!raw) return say(env, chat, "این دعا دیگر در کتابخانه نیست.");
  const d = JSON.parse(raw);
  await say(env, chat, `🤲 <b>${esc(d.title)}</b>`, HTML);
  for (const p of splitText(d.text, 3900)) await say(env, chat, esc(p), HTML);
  if (d.tr) for (const p of splitText(d.tr, 3800)) await say(env, chat, `🇮🇷 <b>معنی</b>\n${esc(p)}`, HTML);
  for (const [url, label] of [[d.audio, "🕌 صوت دعا"], [d.taudio, "🇮🇷 صوت ترجمه‌ی فارسی"]]) {
    if (!url) continue;
    try {
      await tg(env, "sendAudio", { chat_id: chat, audio: url, caption: `${label} — ${d.title}`.slice(0, 200) });
    } catch (_) {
      await say(env, chat, `${label}: ${url}`);
    }
  }
  if (d.video) {
    try { await sendClip(env, chat, d.video, `🎬 ${esc(d.title)}`); } catch (_) { await say(env, chat, `🎬 کلیپ: ${d.video}`); }
  }
  const rows = [[btn("🗂 کتابخانه", "pn:dlib"), btn("🤲 دعا", "pn:dua")]];
  if (!d.tr) rows.unshift([btn("🇮🇷 معنی فارسی", `du:t:${id}`)]); // با هوش مصنوعی ترجمه می‌شود و برای دفعه‌های بعد ذخیره می‌ماند
  return say(env, chat, d.src ? `منبع: ${esc(d.src)}` : "—", { ...HTML, reply_markup: { inline_keyboard: rows } });
}

async function duaTranslate(env, chat, id, uid, isAdmin, rec) {
  const raw = await env.KV.get(`dua:${id}`);
  if (!raw) return say(env, chat, "این دعا دیگر در کتابخانه نیست.");
  const d = JSON.parse(raw);
  if (!d.tr) {
    if (!isAdmin && !(await takeQuota(env, uid, rec))) return say(env, chat, "⏳ سهمیه‌ی امروزت تمام شد. فردا دوباره امتحان کن.");
    await say(env, chat, "در حال ترجمه… ⏳");
    const j = extractJson(await withDeadline(ask(env, `Translate this prayer into fluent, faithful Persian (فارسی روان). Reply ONLY with JSON: {"tr_fa":"..."}\n\n${d.text}`, 3000)));
    if (!j.tr_fa) throw new Error("ترجمه ساخته نشد");
    d.tr = String(j.tr_fa).slice(0, 3800);
    await env.KV.put(`dua:${id}`, JSON.stringify(d), { metadata: { title: d.title } });
  }
  for (const p of splitText(d.tr, 3800)) await say(env, chat, `🇮🇷 <b>معنی</b>\n${esc(p)}`, HTML);
}

async function duaAsk(env, chat, uid, text, isAdmin, rec) {
  const q = nameKey(text);
  if (q.length < 2) {
    await env.KV.put(`ask:${uid}`, "dua", { expirationTtl: 900 });
    return say(env, chat, "اسم دعا را کامل‌تر بنویس. مثال: «کمیل» یا «رب اشرح لی صدری»");
  }
  const hits = [];
  DUA_SEED.forEach((d, i) => {
    if ([d.title, ...(d.alias || [])].some((v) => { const k = nameKey(v); return k.includes(q) || q.includes(k); })) hits.push({ title: d.title, data: `du:q:${i}` });
  });
  for (const d of await duaLibrary(env)) {
    const k = nameKey(d.title);
    if (k.includes(q) || q.includes(k)) hits.push({ title: d.title, data: `du:k:${d.id}` });
  }
  if (hits.length === 1) {
    const [kind, , id] = hits[0].data.split(":");
    return kind === "du" && hits[0].data.startsWith("du:q:") ? withDeadline(sendDuaSeed(env, chat, Number(id))) : withDeadline(sendDuaLib(env, chat, id));
  }
  if (hits.length > 1) {
    return say(env, chat, "چند دعا پیدا شد. کدام را می‌خواهی؟", {
      reply_markup: { inline_keyboard: [...hits.slice(0, 8).map((h) => [btn(h.title.slice(0, 40), h.data)]), [btn("🤲 دعا", "pn:dua")]] },
    });
  }
  await say(env, chat, "😔 این دعا هنوز در کتابخانه‌ی ربات نیست.\nمتن دعاها فقط از منبع معتبر اضافه می‌شود تا غلط نباشد. درخواستت را برای ادمین فرستادم.", {
    reply_markup: { inline_keyboard: [[btn("📜 دعاهای قرآنی", "pn:dseed"), btn("🤲 دعا", "pn:dua")]] },
  });
  if (!isAdmin) {
    try { await say(env, Number(env.ADMIN_ID), `📩 درخواست دعا از ${(rec && rec.name) || uid}: «${String(text).slice(0, 100)}»\nبا /adddua اضافه‌اش کن.`); } catch (_) {}
  }
}

// دستورهای ادمین برای کتابخانه‌ی دعا. true یعنی دستور مال این بخش بود
async function duaAdminCommand(env, chat, cmd, text) {
  if (cmd === "/adddua") {
    const body = text.replace(/^\S+\s*/, "");
    const [title, dtext, audio, src, taudio, video, tr] = body.split("|").map((x) => x.trim());
    if (!title || !dtext) {
      await say(env, chat, "این‌طور بفرست:\n/adddua عنوان | متن دعا | لینک صوت | منبع | لینک صوت ترجمه | لینک کلیپ mp4 | معنی فارسی (همه‌ی بعد از متن اختیاری‌اند)");
      return true;
    }
    if (dtext.length > 3800) { await say(env, chat, "متن بیش از حد طولانی است (حداکثر ۳۸۰۰ حرف)."); return true; }
    if ((audio && !/^https:\/\//.test(audio)) || (taudio && !/^https:\/\//.test(taudio)) || (video && !/^https:\/\//.test(video))) { await say(env, chat, "لینک صوت باید با https شروع شود."); return true; }
    const id = crypto.randomUUID().replace(/-/g, "").slice(0, 6);
    await env.KV.put(`dua:${id}`, JSON.stringify({ title: title.slice(0, 80), text: dtext, audio: audio || null, taudio: taudio || null, video: video || null, tr: (tr || "").slice(0, 3800) || null, src: (src || "").slice(0, 120) }), { metadata: { title: title.slice(0, 80) } });
    await say(env, chat, `✅ اضافه شد. شناسه: ${id}`);
    return true;
  }
  if (cmd === "/duas") {
    const items = await duaLibrary(env);
    await say(env, chat, items.length ? items.map((d) => `${d.id} — ${d.title}`).join("\n") : "کتابخانه خالی است.");
    return true;
  }
  if (cmd === "/deldua") {
    const id = (text.split(/\s+/)[1] || "").replace(/[^a-f0-9]/gi, "");
    if (!id) { await say(env, chat, "مثال: /deldua a1b2c3"); return true; }
    await env.KV.delete(`dua:${id}`);
    await say(env, chat, "🗑 حذف شد.");
    return true;
  }
  return false;
}

// ---------------------------------------------------------------- دکمه‌های پنل‌های جدید
async function panelCallback(env, cq, ns, rest, isAdmin, rec) {
  const chat = cq.message.chat.id;
  const uid = cq.from.id;
  await answer(env, cq);
  if (ns === "pn") {
    if (rest[0] === "admin" && !isAdmin) return;
    return showPanel(env, chat, rest[0], rest[1] || "", isAdmin, rec, cq);
  }
  if (ns === "ac") {
    const act = rest[0];
    if (act !== "mychannel" && !CONTENT_ACTIONS.has(act)) return;
    return runAction(env, chat, uid, act, "", isAdmin, rec);
  }
  if (ns === "dm") return dailyMessage(env, chat, uid, rest[0], rest[1], isAdmin, rec);
  if (ns === "ns") return newsSearchAsk(env, chat, uid);
  if (ns === "pr") return withDeadline(priceCallback(env, cq, rest, isAdmin, rec));
  if (ns === "ts") return withDeadline(topicCallback(env, cq, rest, isAdmin, rec));
  if (ns === "ca") return withDeadline(channelAiCallback(env, cq, rest, isAdmin, rec));
  if (ns === "qr") {
    const act = rest[0];
    if (act === "ask") {
      await env.KV.put(`ask:${uid}`, "quran", { expirationTtl: 900 });
      return say(env, chat, "🔎 سوره یا آیه را بنویس. مثال:\n۲:۲۵۵\nبقره ۲۵۵\nیاسین ۱-۱۰\nسوره الرحمن\nآیت الکرسی");
    }
    const n = (i) => parseInt(rest[i], 10);
    if (act === "j") return withDeadline(quranJuz(env, chat, n(1)));
    if (act === "p" && n(1) >= 1 && n(1) <= 114) return withDeadline(quranShow(env, chat, n(1), n(2) || 1));
    if (act === "a" && n(1) >= 1 && n(1) <= 114) return withDeadline(quranAudio(env, chat, n(1), n(2) || 1, n(3) || n(2) || 1));
    return;
  }
  if (ns === "du") {
    const act = rest[0];
    if (act === "ask") {
      await env.KV.put(`ask:${uid}`, "dua", { expirationTtl: 900 });
      return say(env, chat, "🔎 اسم دعا را بنویس. مثال: «کمیل»، «ندبه»، «رب اشرح لی صدری»");
    }
    if (act === "q") return withDeadline(sendDuaSeed(env, chat, parseInt(rest[1], 10)));
    if (act === "k") return withDeadline(sendDuaLib(env, chat, String(rest[1] || "").replace(/[^a-f0-9]/gi, "")));
    if (act === "t") return withDeadline(duaTranslate(env, chat, String(rest[1] || "").replace(/[^a-f0-9]/gi, ""), uid, isAdmin, rec));
  }
}

// ---------------------------------------------------------------- جستجوی خبر با موضوع (چند منبع، چند دیدگاه)
const newsFeedUrl = (q, lang) =>
  lang === "fa"
    ? `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=fa&gl=IR&ceid=IR:fa`
    : `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=en-US&gl=US&ceid=US:en`;

function parseNewsRss(xml) {
  const out = [];
  for (const m of String(xml).matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const b = m[1];
    let title = decodeEntities(stripTags(getTag(b, "title")));
    let link = decodeEntities(getTag(b, "link")).trim();
    if (/bing\.com\/news\/apiclick/i.test(link)) { try { link = new URL(link).searchParams.get("url") || link; } catch (_) {} } // لینک اصلی خبر از داخل لینک Bing
    let source = decodeEntities(stripTags(getTag(b, "source") || getTag(b, "News:Source")));
    if (!source) {
      const i = title.lastIndexOf(" - ");
      if (i > 0) source = title.slice(i + 3).trim();
    }
    if (source && title.endsWith(` - ${source}`)) title = title.slice(0, -(source.length + 3)).trim();
    const date = Date.parse(getTag(b, "pubDate")) || 0;
    if (title && /^https?:\/\//.test(link)) out.push({ title, link, source: source || "؟", date });
  }
  return out;
}

async function fetchNewsFeed(url) {
  try {
    const r = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(9000) });
    if (!r.ok) return [];
    return parseNewsRss(await r.text());
  } catch (e) {
    console.log("news feed failed:", e.message);
    return [];
  }
}

// تا max خبر؛ حداکثر ۲ خبر از هر منبع و بدون عنوان تکراری
function pickDiverse(items, max) {
  const seenTitle = new Set(), perSource = new Map(), out = [];
  for (const it of [...items].sort((a, b) => b.date - a.date)) {
    const tk = nameKey(it.title).slice(0, 40);
    const sk = nameKey(it.source);
    if (seenTitle.has(tk) || (perSource.get(sk) || 0) >= 2) continue;
    seenTitle.add(tk);
    perSource.set(sk, (perSource.get(sk) || 0) + 1);
    out.push(it);
    if (out.length >= max) break;
  }
  return out;
}

async function newsSearchAsk(env, chat, uid) {
  await env.KV.put(`ask:${uid}`, "newssearch", { expirationTtl: 900 });
  return say(env, chat, "🔎 موضوع را بنویس تا از چند منبع و دیدگاه برایت بگردم.\nمثال: «قیمت دلار»، «هوش مصنوعی در آموزش»، «زلزله‌ی امروز»");
}

// ---- جستجوی خبر ضدخطا: چند موتور (Google News و Bing News)، چند شکل کلمه، RSS مستقیم رسانه‌ها و فیلتر کلمه‌ها
const bingUrl = (q, lang) =>
  `https://www.bing.com/news/search?q=${encodeURIComponent(q)}&format=rss&${lang === "fa" ? "setlang=fa&cc=IR" : "setlang=en&cc=US"}`;

// حروف عربی/فارسی، نیم‌فاصله، اعراب و رقم‌ها را یکسان می‌کند تا «کیبورد عربی» یا «نیم‌فاصله» جستجو را خراب نکند
const normN = (s) => String(s || "").toLowerCase()
  .replace(/[\u064B-\u065F\u0670\u0640\u200D]/g, "").replace(/\u200C/g, " ")
  .replace(/[يى]/g, "ی").replace(/ك/g, "ک").replace(/[أإآٱ]/g, "ا").replace(/ة/g, "ه")
  .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x6f0)).replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x660))
  .replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
const NEWS_STOP = new Set(["و", "در", "از", "به", "با", "برای", "که", "را", "این", "آن", "یا", "درباره", "خبر", "اخبار", "آخرین", "جدید", "چیست", "چه", "the", "of", "and", "in", "on", "for", "to", "a", "news", "latest"].map(normN));
function newsTokens(topic) {
  const out = [];
  for (const t of normN(topic).split(" ")) if (t.length >= 2 && !NEWS_STOP.has(t) && !out.includes(t)) out.push(t);
  return out.slice(0, 6);
}
const newsScore = (title, tokens) => { const n = normN(title); return tokens.filter((t) => n.includes(t)).length; };

function dedupeNews(items) {
  const seen = new Set(), out = [];
  for (const it of items) {
    const k = it.link.replace(/[?#].*$/, "") + "|" + normN(it.title).slice(0, 40);
    const k2 = normN(it.title).slice(0, 40);
    if (seen.has(k) || seen.has(k2)) continue;
    seen.add(k); seen.add(k2); out.push(it);
  }
  return out;
}

// RSS مستقیم رسانه‌ها (ایران و فناوری)؛ برای وقتی که موتورهای جستجو چیزی ندادند
async function fetchFeedPool(env) {
  const feeds = FEEDS.filter((f) => f.kind === "iran" || f.kind === "news");
  const lists = await Promise.all(feeds.map(async (feed) => {
    try {
      const r = await fetch(feed.url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(7000) });
      if (!r.ok) return [];
      return parseFeed((await r.text()).slice(0, 300000), 40).map((i) => ({ title: i.title, link: i.link, source: feed.name, date: i.date || 0, summary: i.summary || "" }));
    } catch (_) { return []; }
  }));
  return lists.flat();
}

// خروجی: {items, via}. via = "search" | "feeds" | "none"
async function gatherNews(env, topic, en, { when = "7d", max = 16 } = {}) {
  const tokens = newsTokens(topic).concat(en ? newsTokens(en).filter((t) => /^[a-z0-9]+$/.test(t)) : []);
  const g = (q, lang, w) => fetchNewsFeed(newsFeedUrl(w ? `${q} when:${w}` : q, lang));
  const b = (q, lang) => fetchNewsFeed(bingUrl(q, lang));
  const faTokens = newsTokens(topic);
  const flat = (arr) => dedupeNews(arr.flat().filter((x) => x && x.link));
  // دور ۱: موضوع همان‌طور که نوشته شد، در دو موتور و دو زبان
  let pool = flat(await Promise.all([g(topic, "fa", when), en ? g(en, "en", when) : [], b(topic, "fa"), en ? b(en, "en") : []]));
  // دور ۲: بدون محدودیت زمانی، و کلمه‌های موضوع با OR
  if (pool.length < 6) {
    const jobs = [g(topic, "fa", null), en ? g(en, "en", null) : [], b(topic, "fa")];
    if (faTokens.length > 1) jobs.push(g(faTokens.join(" OR "), "fa", when), b(faTokens.join(" OR "), "fa"));
    pool = flat([pool, ...(await Promise.all(jobs))]);
  }
  // دور ۳: تک‌تک کلمه‌ها (مثلاً «قیمت دلار امروز» ← «دلار»)
  if (pool.length < 4 && faTokens.length > 1) {
    const top = faTokens.slice(0, 5);
    pool = flat([pool, ...(await Promise.all(top.flatMap((t) => [g(t, "fa", when), b(t, "fa")])))]);
  }
  const rank = (arr) => {
    const scored = arr.map((it) => ({ it, s: newsScore(it.title + " " + (it.summary || ""), tokens) }));
    const good = scored.filter((x) => x.s > 0);
    return (good.length >= 5 ? good : scored).sort((a, c) => c.s - a.s || c.it.date - a.it.date).map((x) => x.it);
  };
  if (pool.length >= 2) return { items: pickDiverse(rank(pool), max), via: "search" };
  // دور ۴: خوراک مستقیم رسانه‌ها + فیلتر کلمه (موتورهای جستجو شاید از روی Cloudflare بسته باشند)
  const direct = dedupeNews(await fetchFeedPool(env));
  const hits = direct.filter((it) => newsScore(it.title + " " + (it.summary || ""), tokens) > 0);
  if (hits.length) return { items: pickDiverse(rank(hits), max), via: "feeds" };
  return { items: [], via: "none" };
}

// موضوع‌هایی که قیمت لحظه‌ای می‌خواهند
const isPriceTopic = (t) => /دلار|یورو|طلا|سکه|ارز|تتر|قیمت|بیت.?کوین|dollar|gold|bitcoin|price/i.test(t);

async function runNewsSearch(env, chat, uid, topic, isAdmin, rec) {
  topic = String(topic || "").replace(/\s+/g, " ").trim().slice(0, 160);
  if (topic.length < 2) return newsSearchAsk(env, chat, uid);
  if (!isAdmin && !(await takeQuota(env, uid, rec))) {
    return say(env, chat, "⏳ سهمیه‌ی امروزت تمام شد. فردا دوباره امتحان کن.");
  }
  await say(env, chat, `در حال جستجوی «${topic}» در منابع مختلف… ⏳`);
  const when = env.NEWS_WHEN || "7d";
  let en = /[^\x00-\x7F]/.test(topic) ? null : topic;
  if (!en) { // برای منابع انگلیسی، موضوع را ترجمه می‌کنیم؛ اگر هوش مصنوعی شلوغ بود، بدون آن ادامه می‌دهیم
    try {
      const j = extractJson(await ask(env, `Translate this news search topic into a short English search query. Reply ONLY with JSON: {"q":"..."}\nTopic: ${topic}`, 200));
      if (j && typeof j.q === "string" && j.q.trim()) en = j.q.trim().slice(0, 100);
    } catch (_) {}
  }
  const { items: final, via } = await gatherNews(env, topic, en, { when, max: 16 });
  const row = [btn("🔎 موضوع دیگر", "ns:ask"), ...BACK_MAIN];
  if (isPriceTopic(topic)) row.unshift(btn("💰 قیمت لحظه‌ای", "pn:price"));
  if (final.length < 2) return knowledgeFallback(env, chat, topic, isAdmin, rec, row);
  const list = final.map((it, i) => `${i + 1}. [${it.source}${it.date ? ", " + new Date(it.date).toISOString().slice(0, 10) : ""}] ${it.title}`).join("\n");
  const prompt = `You are a careful, neutral news analyst. Below are headlines with outlet names found for the topic "${topic}". Use ONLY this information. Never invent facts, numbers or quotes.
Write in natural Persian and reply ONLY with JSON:
{"headline_fa":"short title","summary_fa":"what the coverage says happened, 3-5 sentences","viewpoints":[{"label_fa":"short label of the angle or the group of outlets","outlets":["outlet name"],"point_fa":"1-2 sentences on what these outlets emphasize"}],"uncertain_fa":"what is disputed, missing or unclear (empty string if nothing)"}
Rules: attribute claims to outlets (e.g. "به گزارش X"); give 2-4 viewpoints only if the headlines really differ, otherwise say the sources broadly agree; do not label outlets politically unless the headline itself shows it; neutral wording; these are headlines only, so say when details are missing.
Headlines:
${list}`;
  const data = extractJson(await withDeadline(ask(env, prompt, 3000)));
  const attr = (u) => esc(u).replace(/"/g, "&quot;");
  const views = (data.viewpoints || []).slice(0, 4)
    .map((v) => `• <b>${esc(v.label_fa)}</b>${v.outlets && v.outlets.length ? ` (${esc(v.outlets.slice(0, 4).join("، "))})` : ""}\n${esc(v.point_fa)}`).join("\n\n");
  const links = final.slice(0, 12).map((it, i) => `${faNum(i + 1)}. <a href="${attr(it.link)}">${esc(it.source)}</a> — ${esc(it.title.slice(0, 70))}`).join("\n");
  const html = [
    `🔎 <b>${esc(data.headline_fa || topic)}</b>`,
    via === "feeds" ? "ℹ️ موتورهای جستجو جواب ندادند؛ این خبرها از فید مستقیم چند رسانه و با فیلتر کلمه‌ها پیدا شدند." : "",
    esc(data.summary_fa || ""),
    views ? `🧭 <b>دیدگاه‌ها</b>\n\n${views}` : "",
    data.uncertain_fa ? `❓ <b>نامشخص یا مورد اختلاف</b>\n${esc(data.uncertain_fa)}` : "",
    `🔗 <b>منابع</b>\n${links}`,
    esc(sigFor(env, rec)),
  ].filter(Boolean).join("\n\n");
  if (!/ OR /.test(topic)) { // موضوع تکی را می‌شود ذخیره کرد
    try { await env.KV.put(`lt:${uid}`, topic, { expirationTtl: 3600 }); row.unshift(btn("⭐️ ذخیره‌ی موضوع", "ts:s")); } catch (_) {}
  }
  return sendTextDraft(env, chat, html, isAdmin, rec, row);
}

// وقتی هیچ خبری پیدا نشد: همیشه جواب می‌دهیم، ولی صریح می‌گوییم این خبر زنده نیست
async function knowledgeFallback(env, chat, topic, isAdmin, rec, row) {
  const kb = { reply_markup: { inline_keyboard: [row] } };
  try {
    const prompt = `The live news sources could not be reached for the topic "${topic}". In Persian, give a short, careful background explanation from your general knowledge. Do NOT give current prices, exchange rates, scores or "today's" facts and do not invent numbers or quotes; say what you are unsure about.
Reply ONLY with JSON: {"headline_fa":"short title","summary_fa":"3-5 sentences of background","points_fa":["2-4 short key points"],"caution_fa":"one sentence about what to check in live news"}`;
    const d = extractJson(await withDeadline(ask(env, prompt, 1500)));
    const pts = Array.isArray(d.points_fa) ? d.points_fa.slice(0, 4).map((x) => `• ${esc(x)}`).join("\n") : "";
    const html = [
      `🔎 <b>${esc(d.headline_fa || topic)}</b>`,
      "⚠️ خبر زنده‌ای پیدا نشد (شاید منابع از سرور در دسترس نبودند). این توضیح از دانش عمومی هوش مصنوعی است، نه از خبر امروز، و ممکن است قدیمی یا ناقص باشد.",
      esc(d.summary_fa || ""), pts, d.caution_fa ? `❓ ${esc(d.caution_fa)}` : "", esc(sigFor(env, rec)),
    ].filter(Boolean).join("\n\n");
    return say(env, chat, html, { ...HTML, ...kb });
  } catch (_) {
    return say(env, chat, "😔 الان نتوانستم خبری پیدا کنم و هوش مصنوعی هم شلوغ است. چند دقیقه بعد دوباره امتحان کن یا موضوع را کوتاه‌تر بنویس.", kb);
  }
}

// ---------------------------------------------------------------- کانال هوشمند: تحلیل ۵۰ پست آخر و محتوای روزانه
const caiKey = (uid) => `cai:${uid}`;
async function getCai(env, uid) {
  const raw = await env.KV.get(caiKey(uid));
  try { const j = raw && JSON.parse(raw); return j && typeof j === "object" ? j : {}; } catch (_) { return {}; }
}
const saveCai = (env, uid, c) =>
  env.KV.put(caiKey(uid), JSON.stringify(c), { metadata: { hour: c.hour == null ? null : c.hour } });

// کانال این کاربر؛ برای ادمین همان CHANNEL_ID
function chanOf(env, isAdmin, rec) {
  if (isAdmin) {
    const id = String(env.CHANNEL_ID || "");
    if (!id) return null;
    const m = id.match(/^@([A-Za-z0-9_]{5,32})$/);
    return { id, username: m ? m[1] : null, title: id };
  }
  return rec && rec.channel ? rec.channel : null;
}

function tehranNow() {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tehran", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }).formatToParts(new Date());
  const g = (t) => p.find((x) => x.type === t).value;
  return { date: `${g("year")}-${g("month")}-${g("day")}`, hour: Number(g("hour")) };
}

// پست‌های اخیر یک کانال عمومی از صفحه‌ی t.me/s/ (تلگرام هر صفحه ~۲۰ پست می‌دهد؛ تا ۵۰ تا صفحه‌به‌صفحه می‌خوانیم)
async function fetchChannelPosts(username, want = 50) {
  if (!/^[A-Za-z0-9_]{5,32}$/.test(username || "")) return [];
  const posts = new Map();
  let before = 0;
  for (let page = 0; page < 4 && posts.size < want; page++) {
    const r = await fetch(`https://t.me/s/${username}${before ? `?before=${before}` : ""}`, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(10000) });
    if (!r.ok) break;
    const html = await r.text();
    let minId = 0;
    for (const b of html.split("tgme_widget_message_wrap").slice(1)) {
      const id = Number((b.match(/data-post="[^"\/]+\/(\d+)"/) || [])[1]);
      if (!id) continue;
      minId = minId ? Math.min(minId, id) : id;
      const t = b.match(/class="tgme_widget_message_text js-message_text"[^>]*>([\s\S]*?)<\/div>/); // متن اصلی، نه متن ریپلای
      if (!t || posts.has(id)) continue;
      const text = decodeEntities(t[1].replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "")).replace(/\n{3,}/g, "\n\n").trim();
      if (text.length >= 20) posts.set(id, text);
    }
    if (!minId || (before && minId >= before)) break;
    before = minId;
  }
  return [...posts.entries()].sort((a, b) => b[0] - a[0]).map((x) => x[1]).slice(0, want);
}

function profileText(p, n) {
  const list = (a) => (Array.isArray(a) ? a.slice(0, 6).map((x) => esc(x)).join("، ") : "");
  return [
    `📊 <b>چیزی که از ${faNum(n)} پست کانال فهمیدم</b>`,
    p.topics_fa ? `🎯 موضوع‌ها: ${list(p.topics_fa)}` : "",
    p.tone_fa ? `🗣 لحن: ${esc(p.tone_fa)}` : "",
    p.structure_fa ? `🧱 ساختار پست‌ها: ${esc(p.structure_fa)}` : "",
    p.length_chars ? `📏 طول معمول: حدود ${faNum(Math.round(Number(p.length_chars)))} حرف` : "",
    `😀 ایموجی: ${p.uses_emojis ? "دارد" : "ندارد"} • #️⃣ هشتگ: ${p.uses_hashtags ? "دارد" : "ندارد"}`,
  ].filter(Boolean).join("\n");
}

async function channelAnalyze(env, chat, uid, isAdmin, rec) {
  const ch = chanOf(env, isAdmin, rec);
  if (!ch) return say(env, chat, "اول کانالت را وصل کن (📣 کانال من).");
  if (!ch.username) return say(env, chat, "این کانال آیدی عمومی ندارد و نمی‌توانم پست‌هایش را بخوانم. فقط کانال عمومی (با @username) پشتیبانی می‌شود.");
  if (!isAdmin && !(await takeQuota(env, uid, rec))) return say(env, chat, "⏳ سهمیه‌ی امروزت تمام شد. فردا دوباره امتحان کن.");
  await say(env, chat, `در حال خواندن پست‌های @${ch.username}… ⏳`);
  const posts = await fetchChannelPosts(ch.username, 50);
  if (posts.length < 5) {
    return say(env, chat, `😔 فقط ${faNum(posts.length)} پست متنی خواندم و برای تحلیل کم است.\nمطمئن شو کانال عمومی است و حداقل ۵ پست متنی دارد. (کانال‌هایی که پیش‌نمایش وب را بسته‌اند خوانده نمی‌شوند.)`);
  }
  const body = posts.map((p) => p.slice(0, 350)).join("\n-----\n");
  const prompt = `Below are the last ${posts.length} posts of a Telegram channel (newest first), separated by "-----". Analyze them so a writer can produce NEW posts in the same style and structure.
Reply ONLY with JSON:
{"language":"fa","topics_fa":["up to 6 main themes"],"tone_fa":"tone and voice","structure_fa":"how a typical post is built: opening, body, emojis, hashtags, closing line (3-5 sentences)","length_chars":number,"uses_hashtags":true,"uses_emojis":true,"signature":"exact closing signature text if the posts end with one, otherwise empty","avoid_fa":"what the channel never does","ideas_fa":["10 distinct, new post ideas inside the channel's themes"]}
Posts:
${body}`;
  const profile = extractJson(await withDeadline(ask(env, prompt, 3000)));
  if (!Array.isArray(profile.ideas_fa) || !profile.ideas_fa.length) throw new Error("تحلیل کانال ناقص بود");
  const samples = posts.filter((p) => p.length >= 100 && p.length <= 700).slice(0, 4).map((p) => p.slice(0, 600));
  const c = await getCai(env, uid);
  c.profile = profile; c.samples = samples; c.n = posts.length; c.at = Date.now(); c.channel = ch.username;
  await saveCai(env, uid, c);
  return say(env, chat, profileText(profile, posts.length), {
    ...HTML,
    reply_markup: { inline_keyboard: [[btn("✍️ یک پست جدید", "ca:gen"), btn("⏰ ارسال روزانه", "pn:cah")], [btn("📊 کانال هوشمند", "pn:cai"), ...BACK_MAIN]] },
  });
}

// یک پست جدید هم‌سبک کانال. پیش‌نویس برای خود کاربر فرستاده می‌شود
async function channelPostDraft(env, chat, uid, isAdmin, rec, daily = false) {
  const c = await getCai(env, uid);
  if (!c.profile) return say(env, chat, "اول «🔍 تحلیل پست‌های کانال» را بزن.", { reply_markup: { inline_keyboard: [[btn("📊 کانال هوشمند", "pn:cai")]] } });
  const used = new Set(c.titles || []);
  const ideas = (c.profile.ideas_fa || []).filter((x) => !used.has(x));
  const pool = ideas.length ? ideas : c.profile.ideas_fa;
  const idea = pool[Math.floor(Math.random() * pool.length)];
  const sample = (c.samples || []).map((s, i) => `Example ${i + 1}:\n${s}`).join("\n\n");
  const prompt = `You write Telegram channel posts in Persian. Channel profile (JSON):
${JSON.stringify({ topics: c.profile.topics_fa, tone: c.profile.tone_fa, structure: c.profile.structure_fa, length_chars: c.profile.length_chars, emojis: c.profile.uses_emojis, hashtags: c.profile.uses_hashtags, avoid: c.profile.avoid_fa })}
Style examples (copy ONLY the style and structure, never the content):
${sample || "(none)"}
Recent topics already written (do not repeat): ${(c.titles || []).slice(-10).join(" | ") || "(none)"}
Today: ${faDate()}.
Task: write ONE new post about this idea: "${idea}".
Rules: same language, tone, structure, emoji and hashtag habits as the channel; length close to ${c.profile.length_chars || 400} characters; original wording; evergreen or educational content only: no breaking news, no specific statistics, quotes or claims you cannot be sure of; no politics; no stereotypes; do NOT add a signature (it is added automatically).
Reply ONLY with JSON: {"title_fa":"short topic label","post_text":"..."}`;
  const data = extractJson(await withDeadline(ask(env, prompt, 2500)));
  if (!data.post_text) throw new Error("پستی ساخته نشد");
  c.titles = [...(c.titles || []), idea].slice(-12);
  if (daily) c.last = tehranNow().date;
  await saveCai(env, uid, c);
  const html = `${daily ? "📅 <b>پست پیشنهادی امروز</b>\n\n" : ""}${esc(data.post_text)}\n\n${esc(sigFor(env, rec))}`;
  return sendTextDraft(env, chat, html, isAdmin, rec, [btn("🔄 پست دیگر", "ca:gen"), btn("📊 کانال هوشمند", "pn:cai")]);
}

// هر بار که Cron اجرا می‌شود: کسانی که ساعت ارسال‌شان رسیده و امروز پیش‌نویسی نگرفته‌اند (حداکثر ۲ نفر در هر اجرا)
async function dailyChannelDrafts(env) {
  const now = tehranNow();
  const list = await env.KV.list({ prefix: "cai:", limit: 200 });
  let done = 0;
  for (const k of list.keys) {
    if (done >= 2) break;
    if (!k.metadata || k.metadata.hour == null) continue;
    const uid = Number(k.name.slice(4));
    const c = await getCai(env, uid);
    if (c.hour == null || c.last === now.date || now.hour < c.hour) continue;
    if (c.failDate === now.date && (c.fails || 0) >= 3) continue;
    // «پست هم‌سبک» و «اخبار موضوع کانال» به تحلیل کانال نیاز دارند
    const modes = (c.modes && c.modes.length ? c.modes : ["post"]).filter((x) => MODE_LABEL[x] && (c.profile || (x !== "post" && x !== "channel")));
    if (!modes.length) continue;
    const isAdmin = uid === Number(env.ADMIN_ID);
    const rec = isAdmin ? null : await getUser(env, uid);
    if (!isAdmin && !rec) { await env.KV.delete(k.name); continue; }
    if (!chanOf(env, isAdmin, rec)) continue;
    done++;
    let ok = 0;
    for (const mode of modes) {
      try {
        await channelContent(env, uid, uid, mode, isAdmin, rec, true);
        ok++;
      } catch (e) {
        await notifyError(env, e);
      }
    }
    const cc = await getCai(env, uid);
    if (ok) { cc.last = now.date; cc.fails = 0; }
    else { cc.fails = (cc.failDate === now.date ? cc.fails || 0 : 0) + 1; cc.failDate = now.date; }
    await saveCai(env, uid, cc);
  }
}

// گزارش هفتگی خودکار: برای کسانی که روشنش کرده‌اند و ارسال روزانه‌شان روشن است، هر ۷ روز یک بار (هر اجرا حداکثر یک نفر)
async function weeklyAuto(env) {
  const now = tehranNow();
  const list = await env.KV.list({ prefix: "cai:", limit: 200 });
  for (const k of list.keys) {
    if (!k.metadata || k.metadata.hour == null) continue;
    const uid = Number(k.name.slice(4));
    const c = await getCai(env, uid);
    if (!c.weekly || c.hour == null || now.hour < c.hour) continue;
    if (c.wkLast && c.wkLast > dayAgo(7)) continue;
    if (c.wkFailDate === now.date) continue;
    const isAdmin = uid === Number(env.ADMIN_ID);
    const rec = isAdmin ? null : await getUser(env, uid);
    if (!isAdmin && !rec) continue;
    if (!chanOf(env, isAdmin, rec)) continue;
    try {
      await weeklyReport(env, uid, uid, isAdmin, rec);
    } catch (e) {
      const cc = await getCai(env, uid);
      cc.wkFailDate = now.date;
      await saveCai(env, uid, cc);
      await notifyError(env, e);
    }
    return;
  }
}

// ---------- انواع محتوای کانال هوشمند
const MODE_LABEL = {
  post: "پست هم‌سبک کانال",
  all: "اخبار مهم امروز",
  channel: "اخبار موضوع کانال",
  topics: "اخبار موضوع‌های من",
};

function channelContent(env, chat, uid, mode, isAdmin, rec, daily) {
  return mode === "post" ? channelPostDraft(env, chat, uid, isAdmin, rec, daily) : channelNewsDraft(env, chat, uid, mode, isAdmin, rec, daily);
}

async function channelNewsDraft(env, chat, uid, mode, isAdmin, rec, daily) {
  const c = await getCai(env, uid);
  const when = env.NEWS_WHEN_DAILY || "2d";
  let fa = [], en = [], label = "";
  if (mode === "all") {
    [fa, en] = await Promise.all([
      fetchNewsFeed("https://news.google.com/rss?hl=fa&gl=IR&ceid=IR:fa"),
      fetchNewsFeed("https://news.google.com/rss?hl=en-US&gl=US&ceid=US:en"),
    ]);
    if (fa.length + en.length < 2) { // Google جواب نداد: Bing و بعد فید مستقیم رسانه‌ها
      const [bf, be] = await Promise.all([fetchNewsFeed(bingUrl("اخبار مهم امروز", "fa")), fetchNewsFeed(bingUrl("top news today", "en"))]);
      fa = [...fa, ...bf]; en = [...en, ...be];
      if (fa.length + en.length < 2) en = [...en, ...(await fetchFeedPool(env)).sort((a, c) => c.date - a.date).slice(0, 30)];
    }
    label = "اخبار مهم امروز";
  } else {
    const topics = (mode === "topics" ? await getTopics(env, uid) : (c.profile && c.profile.topics_fa) || []).slice(0, mode === "topics" ? 5 : 3);
    if (!topics.length) {
      if (!daily) await say(env, chat, mode === "topics" ? "هنوز موضوعی ثبت نکرده‌ای. از «⭐️ موضوع‌های من» اضافه کن." : "اول «🔍 تحلیل پست‌های کانال» را بزن تا موضوع کانالت را بفهمم.");
      return;
    }
    label = topics.join("، ");
    // هر موضوع جدا و بدون «عبارت دقیق» جستجو می‌شود تا یک موضوع کم‌خبر همه را خالی نکند
    const per = await Promise.all(topics.map((t) => gatherNews(env, String(t).replace(/"/g, ""), null, { when, max: 6 })));
    fa = per.flatMap((x) => x.items);
  }
  const final = pickDiverse([...pickDiverse(fa, 9), ...pickDiverse(en, 5)], 14);
  if (final.length < 2) return say(env, chat, `😔 امروز خبر کافی برای «${label}» پیدا نشد.`);
  const list = final.map((it, i) => `${i + 1}. [${it.source}] ${it.title}`).join("\n");
  const style = c.profile ? JSON.stringify({ tone: c.profile.tone_fa, structure: c.profile.structure_fa, length_chars: c.profile.length_chars, emojis: c.profile.uses_emojis, hashtags: c.profile.uses_hashtags, avoid: c.profile.avoid_fa }) : "{}";
  const sample = (c.samples || []).slice(0, 2).map((s, i) => `Example ${i + 1}:\n${s}`).join("\n\n");
  const prompt = `You write Telegram channel posts in Persian. Using ONLY the headlines below, write ONE post: a short news roundup about "${label}".
Channel style (JSON): ${style}
${sample ? `Style examples (copy only the style, never the content):\n${sample}\n` : ""}Rules: 3-5 short items; attribute each item to its outlet (e.g. "به نقل از X"); never invent facts, numbers or quotes; neutral wording; follow the channel's tone, emoji and hashtag habits and approximate length (${(c.profile && c.profile.length_chars) || 500} characters); do NOT add a signature or links.
Headlines:
${list}
Reply ONLY with JSON: {"post_text":"..."}`;
  const data = extractJson(await withDeadline(ask(env, prompt, 2500)));
  if (!data.post_text) throw new Error("پستی ساخته نشد");
  const attr = (u) => esc(u).replace(/"/g, "&quot;");
  const links = final.slice(0, 3).map((it) => `<a href="${attr(it.link)}">${esc(it.source)}</a>`).join(" • ");
  const html = `${daily ? `📅 <b>پیش‌نویس امروز — ${esc(label)}</b>\n\n` : ""}${esc(data.post_text)}\n\n🔗 ${links}\n\n${esc(sigFor(env, rec))}`;
  return sendTextDraft(env, chat, html, isAdmin, rec, [btn("🔄 دوباره", `ca:g:${mode}`), btn("📊 کانال هوشمند", "pn:cai")]);
}

// ---------- محتوای کانال هوشمند: سقف جدا از سهمیه‌ی عمومی
// هر نفر در روز تا CAI_DAILY_MAX بار (پیش‌فرض ۵۰؛ ۰ = نامحدود) و حداقل CAI_GAP_MS میلی‌ثانیه (پیش‌فرض ۸۰۰۰) بین دو درخواست
const caiLastUse = new Map();
const caiCap = (env) => Number(env.CAI_DAILY_MAX ?? 50);
const caiDayKey = (uid) => `cg:${uid}:${tehranNow().date}`;
async function takeChannelUse(env, uid, isAdmin) {
  const gap = Number(env.CAI_GAP_MS ?? 8000);
  const last = caiLastUse.get(uid) || 0;
  if (gap && Date.now() - last < gap) return "⏳ چند ثانیه صبر کن و دوباره بزن. ربات هنوز درخواست قبلی را آماده می‌کند.";
  const cap = caiCap(env);
  const key = caiDayKey(uid);
  const used = Number((await env.KV.get(key)) || 0);
  if (!isAdmin && cap && used >= cap) return `⏳ سقف امروزِ محتوای کانال (${faNum(cap)} بار) تمام شد. فردا دوباره امتحان کن.`;
  caiLastUse.set(uid, Date.now());
  try { await env.KV.put(key, String(used + 1), { expirationTtl: 172800 }); } catch (_) {}
  return "";
}
async function quotaLine(env, uid, rec, isAdmin) {
  const cap = caiCap(env);
  if (isAdmin || !cap) return "محتوای کانال: نامحدود";
  const used = Number((await env.KV.get(caiDayKey(uid))) || 0);
  return `محتوای امروز: ${faNum(used)} از ${faNum(cap)} بار`;
}

// ---------------------------------------------------------------- گزارش هفتگی کانال
function parseViews(s) {
  const m = String(s || "").trim().match(/^([\d.,]+)\s*([KkMm]?)$/);
  if (!m) return 0;
  const n = parseFloat(m[1].replace(/,/g, ""));
  return Math.round(m[2].toLowerCase() === "k" ? n * 1e3 : m[2].toLowerCase() === "m" ? n * 1e6 : n);
}

// پست‌های اخیر همراه با تاریخ و بازدید از صفحه‌ی عمومی t.me/s/ (تا ۴ صفحه)
async function fetchChannelPostsMeta(username, want = 80) {
  if (!/^[A-Za-z0-9_]{5,32}$/.test(username || "")) return [];
  const posts = new Map();
  let before = 0;
  for (let page = 0; page < 4 && posts.size < want; page++) {
    const r = await fetch(`https://t.me/s/${username}${before ? `?before=${before}` : ""}`, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(10000) });
    if (!r.ok) break;
    const html = await r.text();
    let minId = 0;
    for (const b of html.split("tgme_widget_message_wrap").slice(1)) {
      const id = Number((b.match(/data-post="[^"\/]+\/(\d+)"/) || [])[1]);
      if (!id) continue;
      minId = minId ? Math.min(minId, id) : id;
      if (posts.has(id)) continue;
      const t = b.match(/class="tgme_widget_message_text js-message_text"[^>]*>([\s\S]*?)<\/div>/);
      const text = t ? decodeEntities(t[1].replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "")).replace(/\n{3,}/g, "\n\n").trim() : "";
      const d = b.match(/<time[^>]*datetime="([^"]+)"/);
      const v = b.match(/tgme_widget_message_views">([^<]+)</);
      posts.set(id, { id, text, date: d ? Date.parse(d[1]) || 0 : 0, views: v ? parseViews(v[1]) : 0 });
    }
    if (!minId || (before && minId >= before)) break;
    before = minId;
  }
  return [...posts.values()].sort((a, b) => b.id - a.id);
}

// آمار ۷ روز اخیر؛ این بخش را کد حساب می‌کند، نه هوش مصنوعی، تا عددها دقیق باشند
function weekStats(posts, now = Date.now()) {
  const dated = posts.filter((p) => p.date);
  const age = (p) => now - p.date;
  const week = dated.filter((p) => age(p) >= 0 && age(p) < 7 * 86400e3);
  const prev = dated.filter((p) => age(p) >= 7 * 86400e3 && age(p) < 14 * 86400e3);
  const avg = (a) => (a.length ? Math.round(a.reduce((s, p) => s + p.views, 0) / a.length) : 0);
  const hourOf = (ms) => Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Tehran", hour: "2-digit", hourCycle: "h23" }).format(new Date(ms)));
  const dayOf = (ms) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tehran" }).format(new Date(ms));
  const byHour = new Map();
  for (const p of week) { const h = hourOf(p.date); const o = byHour.get(h) || { s: 0, n: 0 }; o.s += p.views; o.n++; byHour.set(h, o); }
  let bestHour = null, bestAvg = -1;
  for (const [h, o] of byHour) if (o.s / o.n > bestAvg) { bestAvg = o.s / o.n; bestHour = h; }
  const oldest = dated.length ? Math.min(...dated.map((p) => p.date)) : 0;
  return {
    week, n: week.length, nPrev: prev.length, avg: avg(week), avgPrev: avg(prev), bestHour,
    days: new Set(week.map((p) => dayOf(p.date))).size,
    top: [...week].filter((p) => p.views).sort((a, b) => b.views - a.views).slice(0, 3),
    partial: !oldest || now - oldest < 7 * 86400e3 + 86400e3, // اگر قدیمی‌ترین پست خوانده‌شده هنوز در هفته‌ی اخیر است، شاید پست‌های بیشتری مانده باشد
  };
}

async function weeklyReport(env, chat, uid, isAdmin, rec) {
  const ch = chanOf(env, isAdmin, rec);
  if (!ch) return say(env, chat, "اول کانالت را وصل کن (📣 کانال من).");
  if (!ch.username) return say(env, chat, "این کانال آیدی عمومی ندارد و نمی‌توانم پست‌هایش را بخوانم. فقط کانال عمومی (با @username) پشتیبانی می‌شود.");
  const posts = await fetchChannelPostsMeta(ch.username, 80);
  const st = weekStats(posts);
  if (!st.n) return say(env, chat, "😔 در ۷ روز اخیر پستی در کانال پیدا نکردم (یا صفحه‌ی عمومی کانال خوانده نشد).");
  const c = await getCai(env, uid);
  const lines = st.week.slice(0, 25).map((p) => `[${new Date(p.date).toISOString().slice(0, 10)} • ${p.views} views] ${p.text.replace(/\s+/g, " ").slice(0, 260) || "(no text)"}`);
  const prompt = `You are a Telegram channel analyst. Below are the real stats and posts of the last 7 days of a channel. Use ONLY this data; never invent numbers, names or facts.
Stats (JSON): ${JSON.stringify({ posts_this_week: st.n, posts_previous_week: st.partial ? null : st.nPrev, avg_views_this_week: st.avg, avg_views_previous_week: st.partial ? null : st.avgPrev, active_days_of_7: st.days, best_hour_tehran: st.bestHour, channel_topics: c.profile ? c.profile.topics_fa : null })}
Posts (newest first):
${lines.join("\n")}
Reply ONLY with JSON written in Persian: {"summary_fa":"3-4 sentences about the week","topics_fa":["themes covered this week"],"strengths_fa":["2-3 items"],"gaps_fa":["2-3 items: what is missing, repetitive or weak"],"top_note_fa":"why the most viewed posts probably did well, based only on the data (empty if no views data)","plan_fa":["7 short post ideas for next week, one per day"],"tips_fa":["2-3 practical tips"]}`;
  const data = extractJson(await withDeadline(ask(env, prompt, 3000)));
  const li = (a) => (Array.isArray(a) ? a.slice(0, 7).map((x) => `• ${esc(x)}`).join("\n") : "");
  const top = st.top.map((p) => `• ${faNum(p.views)} بازدید — ${esc(p.text.replace(/\s+/g, " ").slice(0, 70) || "(بدون متن)")}`).join("\n");
  const html = [
    `📅 <b>گزارش هفتگی${ch.username ? ` @${esc(ch.username)}` : ""}</b>`,
    `📊 <b>آمار ۷ روز اخیر</b>\n• پست: ${faNum(st.n)}${st.partial ? "" : ` (هفته‌ی قبل ${faNum(st.nPrev)})`}` +
      `${st.avg ? `\n• میانگین بازدید هر پست: ${faNum(st.avg)}${st.partial || !st.avgPrev ? "" : ` (هفته‌ی قبل ${faNum(st.avgPrev)})`}` : ""}` +
      `\n• روزهای فعال: ${faNum(st.days)} از ۷${st.bestHour != null && st.avg ? `\n• بهترین ساعت پست (به وقت ایران): ${faNum(st.bestHour)}:۰۰` : ""}`,
    top ? `🏆 <b>پربازدیدترین‌ها</b>\n${top}${data.top_note_fa ? `\n${esc(data.top_note_fa)}` : ""}` : "",
    data.summary_fa ? `🧠 <b>تحلیل هفته</b>\n${esc(data.summary_fa)}` : "",
    li(data.topics_fa) ? `🎯 <b>موضوع‌های این هفته</b>\n${li(data.topics_fa)}` : "",
    li(data.strengths_fa) ? `✅ <b>نقاط قوت</b>\n${li(data.strengths_fa)}` : "",
    li(data.gaps_fa) ? `⚠️ <b>کمبودها</b>\n${li(data.gaps_fa)}` : "",
    li(data.plan_fa) ? `🗓 <b>پیشنهاد برنامه‌ی هفته‌ی بعد</b>\n${li(data.plan_fa)}` : "",
    li(data.tips_fa) ? `💡 <b>نکته</b>\n${li(data.tips_fa)}` : "",
    st.partial ? "ℹ️ فقط پست‌هایی که صفحه‌ی عمومی کانال نشان می‌داد خوانده شد؛ اگر کانالت خیلی پرپست است، عددها کمی کمتر از واقعیت‌اند." : "",
  ].filter(Boolean).join("\n\n");
  const parts = splitText(html, 3900);
  for (let i = 0; i < parts.length; i++) {
    await say(env, chat, parts[i], { ...HTML, ...(i === parts.length - 1 ? { reply_markup: { inline_keyboard: [[btn("📊 کانال هوشمند", "pn:cai")]] } } : {}) });
  }
  const cc = await getCai(env, uid);
  cc.wkLast = tehranNow().date;
  await saveCai(env, uid, cc);
}

async function channelAiCallback(env, cq, rest, isAdmin, rec) {
  const chat = cq.message.chat.id;
  const uid = isAdmin ? Number(env.ADMIN_ID) : cq.from.id;
  const act = rest[0];
  if (act === "an") return channelAnalyze(env, chat, uid, isAdmin, rec);
  if (act === "wk") {
    const gate = await takeChannelUse(env, uid, isAdmin);
    if (gate) return say(env, chat, gate);
    await say(env, chat, "در حال ساختن گزارش هفتگی… 📅");
    return weeklyReport(env, chat, uid, isAdmin, rec);
  }
  if (act === "wkt") {
    const c = await getCai(env, uid);
    c.weekly = !c.weekly;
    await saveCai(env, uid, c);
    return showPanel(env, chat, "cah", "", isAdmin, rec, cq);
  }
  if (act === "show") {
    const c = await getCai(env, uid);
    if (!c.profile) return say(env, chat, "هنوز تحلیلی نیست. «🔍 تحلیل پست‌های کانال» را بزن.");
    return say(env, chat, profileText(c.profile, c.n || 0), { ...HTML, reply_markup: { inline_keyboard: [[btn("📊 کانال هوشمند", "pn:cai")]] } });
  }
  if (act === "gen" || act === "g") {
    const mode = act === "gen" ? "post" : rest[1];
    if (!MODE_LABEL[mode]) return;
    const c = await getCai(env, uid);
    if ((mode === "post" || mode === "channel") && !c.profile) {
      return say(env, chat, "اول «🔍 تحلیل پست‌های کانال» را بزن.", { reply_markup: { inline_keyboard: [[btn("📊 کانال هوشمند", "pn:cai")]] } });
    }
    if (mode === "topics" && !(await getTopics(env, uid)).length) {
      return say(env, chat, "هنوز موضوعی ثبت نکرده‌ای. از «⭐️ موضوع‌های من» اضافه کن.", { reply_markup: { inline_keyboard: [[btn("⭐️ موضوع‌های من", "pn:topics")]] } });
    }
    const gate = await takeChannelUse(env, uid, isAdmin);
    if (gate) return say(env, chat, gate);
    await say(env, chat, mode === "post" ? "در حال نوشتن پست جدید… ✍️" : `در حال جمع‌آوری «${MODE_LABEL[mode]}»… ⏳`);
    return channelContent(env, chat, uid, mode, isAdmin, rec, false);
  }
  if (act === "m") { // انتخاب نوع محتوای روزانه (چندتا را می‌شود زد)
    const mode = rest[1];
    if (!MODE_LABEL[mode]) return;
    const c = await getCai(env, uid);
    const s = new Set(c.modes && c.modes.length ? c.modes : ["post"]);
    if (s.has(mode)) s.delete(mode); else s.add(mode);
    c.modes = s.size ? [...s] : ["post"];
    await saveCai(env, uid, c);
    return showPanel(env, chat, "cah", "", isAdmin, rec, cq);
  }
  if (act === "h") {
    const c = await getCai(env, uid);
    if (rest[1] === "off") {
      c.hour = null;
    } else {
      const h = parseInt(rest[1], 10);
      if (!(h >= 0 && h <= 23)) return;
      const needs = (c.modes && c.modes.length ? c.modes : ["post"]).some((x) => x === "post" || x === "channel");
      if (needs && !c.profile) return say(env, chat, "اول «🔍 تحلیل پست‌های کانال» را بزن، بعد ارسال روزانه را روشن کن. (یا فقط «اخبار مهم امروز» و «اخبار موضوع‌های من» را انتخاب کن.)");
      c.hour = h; c.last = null;
    }
    await saveCai(env, uid, c);
    return showPanel(env, chat, "cah", "", isAdmin, rec, cq);
  }
}

// ---------------------------------------------------------------- موضوع‌های خبری ذخیره‌شده
const MAX_TOPICS = 10;
async function getTopics(env, uid) {
  try {
    const a = JSON.parse((await env.KV.get(`tp:${uid}`)) || "[]");
    return Array.isArray(a) ? a.filter((x) => typeof x === "string") : [];
  } catch (_) { return []; }
}
const saveTopics = (env, uid, a) => env.KV.put(`tp:${uid}`, JSON.stringify(a.slice(0, MAX_TOPICS)));

async function addTopic(env, uid, raw) {
  const t = String(raw || "").replace(/["“”]/g, "").replace(/\s+/g, " ").trim().slice(0, 40);
  if (t.length < 2) return { error: "موضوع خیلی کوتاه است." };
  const list = await getTopics(env, uid);
  if (list.some((x) => nameKey(x) === nameKey(t))) return { error: "این موضوع از قبل ثبت شده." };
  if (list.length >= MAX_TOPICS) return { error: `حداکثر ${faNum(MAX_TOPICS)} موضوع می‌شود. اول یکی را حذف کن.` };
  list.push(t);
  await saveTopics(env, uid, list);
  return { ok: t };
}

async function topicAnswer(env, chat, uid, text, isAdmin, rec) {
  const r = await addTopic(env, uid, text);
  if (r.error) await say(env, chat, `⚠️ ${r.error}`);
  return showPanel(env, chat, "topics", "", isAdmin, rec);
}

async function topicCallback(env, cq, rest, isAdmin, rec) {
  const chat = cq.message.chat.id;
  const uid = isAdmin ? Number(env.ADMIN_ID) : cq.from.id;
  const act = rest[0];
  if (act === "add") {
    await env.KV.put(`ask:${cq.from.id}`, "addtopic", { expirationTtl: 900 });
    return say(env, chat, "➕ اسم موضوع را بنویس. مثال: «هوش مصنوعی»، «قیمت طلا»، «فوتبال ایران»");
  }
  if (act === "s") { // ذخیره‌ی آخرین موضوعی که جستجو شد
    const topic = await env.KV.get(`lt:${uid}`);
    if (!topic) return say(env, chat, "موضوع آخر یادم نیست. از «➕ افزودن موضوع» اضافه کن.");
    const r = await addTopic(env, uid, topic);
    return say(env, chat, r.error ? `⚠️ ${r.error}` : `⭐️ «${r.ok}» ذخیره شد. از «⭐️ موضوع‌های من» هر وقت خواستی خبرش را بگیر.`, { reply_markup: { inline_keyboard: [[btn("⭐️ موضوع‌های من", "pn:topics")]] } });
  }
  const list = await getTopics(env, uid);
  if (act === "g") {
    const t = list[parseInt(rest[1], 10)];
    if (!t) return;
    return runNewsSearch(env, chat, cq.from.id, t, isAdmin, rec);
  }
  if (act === "all") {
    if (!list.length) return;
    return runNewsSearch(env, chat, cq.from.id, list.join(" OR "), isAdmin, rec);
  }
  if (act === "d") {
    const i = parseInt(rest[1], 10);
    if (!(i >= 0 && i < list.length)) return;
    list.splice(i, 1);
    await saveTopics(env, uid, list);
    return showPanel(env, chat, "topics", "", isAdmin, rec, cq);
  }
}

// ---------------------------------------------------------------- آمار استفاده‌ی هر کاربر (ادمین)
// هر پیام یا دکمه‌ی کاربر یک نوشتن در KV است (روی پلن رایگان روزی حدود ۱۰۰۰ نوشتن مجاز است).
// حرکت بین پنل‌ها (pn:) شمرده نمی‌شود. با STATS=off کلاً خاموش می‌شود. خطای آمار هیچ‌وقت کار کاربر را خراب نمی‌کند.
// آمار را اگر دیتابیس D1 با نام DB وصل شده باشد آنجا نگه می‌داریم (روزی ۱۰۰ هزار نوشتن رایگان)، وگرنه در KV
let d1Ready = false;
async function d1Ensure(env) {
  if (d1Ready) return;
  await env.DB.exec("CREATE TABLE IF NOT EXISTS usage (day TEXT NOT NULL, uid TEXT NOT NULL, name TEXT NOT NULL DEFAULT '', m INTEGER NOT NULL DEFAULT 0, c INTEGER NOT NULL DEFAULT 0, t INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, uid))");
  d1Ready = true;
}

async function trackUse(env, from, kind) {
  if (env.STATS === "off" || !from) return;
  const nm = ([from.first_name, from.last_name].filter(Boolean).join(" ") + (from.username ? ` @${from.username}` : "")).trim().slice(0, 40);
  if (env.DB) {
    try {
      await d1Ensure(env);
      await env.DB.prepare(
        "INSERT INTO usage (day, uid, name, m, c, t) VALUES (?1, ?2, ?3, ?4, ?5, ?6) ON CONFLICT(day, uid) DO UPDATE SET m = m + excluded.m, c = c + excluded.c, t = excluded.t, name = CASE WHEN excluded.name != '' THEN excluded.name ELSE usage.name END"
      ).bind(tehranNow().date, String(from.id), nm, kind === "m" ? 1 : 0, kind === "c" ? 1 : 0, Date.now()).run();
      if (Math.random() < 0.01) await env.DB.prepare("DELETE FROM usage WHERE day < ?1").bind(dayAgo(90)).run(); // پاک‌سازی قدیمی‌ها
      return;
    } catch (e) {
      console.log("D1 stats failed, falling back to KV:", e.message);
    }
  }
  try {
    const key = `st:${tehranNow().date}:${from.id}`;
    let cur = {};
    try { cur = JSON.parse((await env.KV.get(key)) || "{}") || {}; } catch (_) {}
    cur.m = (cur.m || 0) + (kind === "m" ? 1 : 0);
    cur.c = (cur.c || 0) + (kind === "c" ? 1 : 0);
    cur.t = Date.now();
    if (nm) cur.name = nm; // اگر این بار اسمی نیامد، اسم قبلی می‌ماند
    await env.KV.put(key, JSON.stringify(cur), { expirationTtl: 9 * 86400, metadata: { n: cur.m + cur.c, m: cur.m, c: cur.c, t: cur.t, name: cur.name || "" } });
  } catch (e) {
    console.log("stats failed:", e.message);
  }
}

function dayAgo(n) {
  const d = new Date(`${tehranNow().date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}

async function statsPanel(env, arg) {
  const week = arg === "w" && !!env.DB;
  const off = week ? 0 : Math.min(Math.max(parseInt(arg, 10) || 0, 0), 6);
  const date = dayAgo(off);
  let rows = null, src = "KV";
  if (env.DB) {
    try {
      await d1Ensure(env);
      const q = week
        ? env.DB.prepare("SELECT uid, MAX(name) AS name, SUM(m) AS m, SUM(c) AS c, MAX(t) AS t FROM usage WHERE day >= ?1 GROUP BY uid ORDER BY SUM(m) + SUM(c) DESC LIMIT 200").bind(dayAgo(6))
        : env.DB.prepare("SELECT uid, name, m, c, t FROM usage WHERE day = ?1 ORDER BY m + c DESC LIMIT 200").bind(date);
      const { results } = await q.all();
      rows = (results || []).map((r) => ({ uid: String(r.uid), name: r.name, m: r.m || 0, c: r.c || 0, t: r.t || 0, n: (r.m || 0) + (r.c || 0) }));
      src = "D1";
    } catch (e) {
      console.log("D1 stats read failed:", e.message);
    }
  }
  if (!rows) {
    const list = await env.KV.list({ prefix: `st:${date}:`, limit: 1000 });
    rows = list.keys.map((k) => ({ uid: k.name.split(":")[2], ...(k.metadata || {}) })).sort((a, b) => (b.n || 0) - (a.n || 0));
  }
  const total = rows.reduce((s, r) => s + (r.n || 0), 0);
  const hm = (t) => (t ? new Date(t).toLocaleTimeString("fa-IR", { timeZone: "Asia/Tehran", hour: "2-digit", minute: "2-digit" }) : "—");
  const lines = rows.slice(0, 25).map((r, i) => `${faNum(i + 1)}. ${esc(r.name || "؟")} — <code>${esc(r.uid)}</code>\n    ${faNum(r.n || 0)} فعالیت (پیام ${faNum(r.m || 0)} • دستور و دکمه ${faNum(r.c || 0)}) • آخرین: ${hm(r.t)}`);
  const text = `📈 <b>آمار استفاده — ${week ? "۷ روز اخیر" : date}</b>\n\n👥 ${faNum(rows.length)} کاربر • ${faNum(total)} فعالیت\n\n${lines.join("\n\n") || "هنوز فعالیتی ثبت نشده."}${rows.length > 25 ? `\n\n… و ${faNum(rows.length - 25)} نفر دیگر` : ""}\n\n🗄 ذخیره‌سازی: ${src}`;
  return {
    text,
    markup: { inline_keyboard: [
      [btn(!week && off === 0 ? "• امروز" : "امروز", "pn:stats:0"), btn(!week && off === 1 ? "• دیروز" : "دیروز", "pn:stats:1"), ...(env.DB ? [btn(week ? "• ۷ روز" : "۷ روز", "pn:stats:w")] : [btn(off === 2 ? "• ۲ روز پیش" : "۲ روز پیش", "pn:stats:2")])],
      [btn("🔄 تازه‌سازی", `pn:stats:${week ? "w" : off}`), btn("👥 مدیریت", "pn:admin")],
    ] },
  };
}

// ---------------------------------------------------------------- قیمت ارز، طلا و سکه
// منبع: فایل JSON رایگان و بدون کلید iran-market (داده‌ی tgju، حدود هر ۳۰ دقیقه به‌روز می‌شود).
// آدرس را می‌شود با PRICE_URL عوض کرد (چند آدرس با ویرگول = اولی کار نکرد، بعدی).
const PRICE_PAGE = "<!doctype html>\n<html lang=\"fa\" dir=\"rtl\">\n<head>\n<meta charset=\"utf-8\">\n<meta name=\"viewport\" content=\"width=device-width,initial-scale=1,viewport-fit=cover\">\n<title>قیمت لحظه‌ای ارز و طلا</title>\n<link rel=\"preconnect\" href=\"https://fonts.googleapis.com\">\n<link href=\"https://fonts.googleapis.com/css2?family=Vazirmatn:wght@400;600;800&display=swap\" rel=\"stylesheet\">\n<script src=\"https://telegram.org/js/telegram-web-app.js\"></script>\n<style>\n:root{--bg:#f4f6fb;--card:#fff;--ink:#16202e;--mute:#6b7788;--line:#e6eaf2;--up:#0f9d58;--down:#d93025;--acc:#2a6df4}\n@media (prefers-color-scheme:dark){:root{--bg:#0e131b;--card:#161d28;--ink:#eef2f8;--mute:#93a0b4;--line:#242e3d;--up:#34d399;--down:#f87171;--acc:#6b9bff}}\n*{box-sizing:border-box}\nbody{margin:0;background:var(--bg);color:var(--ink);font-family:Vazirmatn,Tahoma,sans-serif;padding:16px 16px 40px;max-width:640px;margin-inline:auto}\nheader{display:flex;align-items:center;justify-content:space-between;margin:4px 0 14px}\nh1{font-size:20px;margin:0;font-weight:800}\n.live{display:flex;align-items:center;gap:6px;font-size:12px;color:var(--mute)}\n.dot{width:8px;height:8px;border-radius:50%;background:var(--up);animation:p 1.6s infinite}\n.off .dot{background:var(--down);animation:none}\n@keyframes p{0%{box-shadow:0 0 0 0 rgba(15,157,88,.5)}100%{box-shadow:0 0 0 9px rgba(15,157,88,0)}}\nsection{background:var(--card);border:1px solid var(--line);border-radius:16px;margin:0 0 14px;overflow:hidden}\nsection h2{font-size:14px;margin:0;padding:12px 16px;color:var(--mute);font-weight:600;border-bottom:1px solid var(--line)}\n.row{display:flex;align-items:center;justify-content:space-between;padding:13px 16px;border-bottom:1px solid var(--line)}\n.row:last-child{border-bottom:0}\n.nm{font-weight:600}\n.pr{text-align:left;direction:ltr}\n.pr b{font-size:17px;font-weight:800;font-variant-numeric:tabular-nums}\n.pr small{display:block;font-size:12px;margin-top:2px}\n.up{color:var(--up)}.down{color:var(--down)}.flat{color:var(--mute)}\n.flash{animation:f 1.2s}\n@keyframes f{0%{background:rgba(42,109,244,.18)}100%{background:transparent}}\n.foot{font-size:12px;color:var(--mute);line-height:1.9;text-align:center;margin-top:8px}\n.foot a{color:var(--acc);text-decoration:none}\n.err{background:var(--card);border:1px solid var(--down);border-radius:12px;padding:14px;text-align:center;margin-bottom:14px;display:none}\n</style>\n</head>\n<body>\n<header><h1>💰 قیمت لحظه‌ای</h1><div class=\"live\" id=\"live\"><span class=\"dot\"></span><span id=\"when\">در حال دریافت…</span></div></header>\n<div class=\"err\" id=\"err\">دریافت قیمت‌ها ناموفق بود. دوباره تلاش می‌کنم…</div>\n<div id=\"app\"></div>\n<div class=\"foot\">به‌روزرسانی خودکار هر ۳۰ ثانیه • قیمت‌ها تقریبی‌اند (منبع: tgju)<br>\n<a href=\"https://www.tgju.org\" target=\"_blank\" rel=\"noopener\">tgju.org</a> • <a href=\"https://alanchand.com\" target=\"_blank\" rel=\"noopener\">alanchand.com</a></div>\n<script>\n(function(){\n  try{ if(window.Telegram&&Telegram.WebApp){Telegram.WebApp.ready();Telegram.WebApp.expand();} }catch(e){}\n  var fa=new Intl.NumberFormat('fa-IR');\n  var last={};\n  function fmt(n){return fa.format(Math.round(n));}\n  function render(d){\n    var app=document.getElementById('app'),html='';\n    d.groups.forEach(function(g){\n      html+='<section><h2>'+g.title+'</h2>';\n      g.items.forEach(function(it){\n        var pv=d.prev&&d.prev[it.sym],diff=pv?it.price-pv:0,cls=diff>0?'up':diff<0?'down':'flat';\n        var pct=pv?Math.abs(diff/pv*100).toFixed(1):'';\n        var sub=diff?('<small class=\"'+cls+'\">'+(diff>0?'▲ ':'▼ ')+fmt(Math.abs(diff))+' ('+fa.format(pct)+'٪)</small>'):'';\n        var changed=last[it.sym]!==undefined&&last[it.sym]!==it.price;\n        html+='<div class=\"row'+(changed?' flash':'')+'\"><span class=\"nm\">'+it.name+'</span><span class=\"pr\"><b>'+(it.usd?'$':'')+fmt(it.price)+'</b> <span class=\"flat\">'+(it.usd?'':'تومان')+'</span>'+sub+'</span></div>';\n        last[it.sym]=it.price;\n      });\n      html+='</section>';\n    });\n    app.innerHTML=html;\n    var t=d.updated?new Date(d.updated).toLocaleTimeString('fa-IR',{hour:'2-digit',minute:'2-digit',timeZone:'Asia/Tehran'}):'';\n    document.getElementById('when').textContent=(d.cached?'آخرین قیمت ذخیره‌شده':'زنده')+(t?' • داده: '+t:'');\n  }\n  function load(){\n    fetch('/api/prices',{cache:'no-store'}).then(function(r){if(!r.ok)throw 0;return r.json();}).then(function(d){\n      document.getElementById('err').style.display='none';document.getElementById('live').className='live';render(d);\n    }).catch(function(){document.getElementById('err').style.display='block';document.getElementById('live').className='live off';});\n  }\n  load();setInterval(load,30000);\n  document.addEventListener('visibilitychange',function(){if(!document.hidden)load();});\n})();\n</script>\n</body>\n</html>\n";
const PRICE_GROUPS = [
  ["💵 ارز", [["USD_IRR_FREE", "دلار"], ["EUR_IRR_FREE", "یورو"], ["GBP_IRR_FREE", "پوند"], ["AED_IRR_FREE", "درهم"], ["USDT_IRR", "تتر"]]],
  ["🥇 طلا", [["GOLD_18K_IRR", "طلای ۱۸ عیار (گرم)"], ["GOLD_24K_IRR", "طلای ۲۴ عیار (گرم)"], ["GOLD_MESGHAL_IRR", "مثقال طلا"], ["XAU_USD", "انس جهانی طلا"]]],
  ["🪙 سکه", [["COIN_EMAMI_IRR", "سکه امامی"], ["COIN_BAHAR_IRR", "سکه بهار آزادی"], ["COIN_HALF_IRR", "نیم‌سکه"], ["COIN_QUARTER_IRR", "ربع‌سکه"], ["COIN_GRAMI_IRR", "سکه گرمی"]]],
  ["₿ رمزارز", [["BTC_USD", "بیت‌کوین"], ["ETH_USD", "اتریوم"]]],
];

// ساختار فایل را کامل ندیده‌ام، پس چند شکل رایج را می‌پذیرد: {data:[...]}، [...] یا {SYMBOL:{...}}
function parsePrices(payload) {
  let arr = [];
  const d = payload && payload.data !== undefined ? payload.data : payload;
  if (Array.isArray(d)) arr = d;
  else if (d && typeof d === "object") arr = Object.entries(d).map(([k, v]) => (v && typeof v === "object" ? { symbol: k, ...v } : { symbol: k, price: v }));
  const map = new Map();
  let maxTs = 0;
  for (const it of arr) {
    if (!it || typeof it !== "object") continue;
    const sym = String(it.symbol || it.key || it.id || "");
    let pr = it.price;
    if (pr && typeof pr === "object") pr = pr.value ?? pr.price ?? pr.close;
    pr = Number(String(pr).replace(/[,٬\s]/g, ""));
    if (!sym || !isFinite(pr) || pr <= 0) continue;
    if (String(it.currency || "").toUpperCase() === "IRR") pr = pr / 10; // خود فایل می‌گوید ریال است
    const ts = Date.parse(it.timestamp || it.time || "") || 0;
    maxTs = Math.max(maxTs, ts);
    map.set(sym, { price: pr, ts, stale: it.stale === true, unit: String(it.currency || "").toUpperCase() });
  }
  // فایل‌هایی که currency ندارند: اگر دلار بالای ۱ میلیون بود، ریال است
  const usd = map.get("USD_IRR_FREE");
  if (usd && usd.price > 1e6 && !usd.unit) for (const [k, v] of map) if (k.includes("_IRR")) v.price = v.price / 10;
  const meta = (payload && payload.meta) || {};
  return { map, published: Date.parse(meta.published_at || meta.updated_at || "") || 0, maxTs };
}

// منبع دیگر (nerkh): {rates:{dollar,euro,gold,coin,...}, ounce, date, time} به تومان
const NERKH_MAP = { dollar: "USD_IRR_FREE", euro: "EUR_IRR_FREE", pound: "GBP_IRR_FREE", aed: "AED_IRR_FREE", tether: "USDT_IRR", gold: "GOLD_18K_IRR", gold24: "GOLD_24K_IRR", mesghal: "GOLD_MESGHAL_IRR", coin: "COIN_EMAMI_IRR", bahar: "COIN_BAHAR_IRR", half: "COIN_HALF_IRR", quarter: "COIN_QUARTER_IRR", gram: "COIN_GRAMI_IRR" };
function parseNerkh(payload) {
  const map = new Map();
  const num = (v) => Number(String(v == null ? "" : v).replace(/[,٬\s]/g, ""));
  const rates = (payload && payload.rates) || {};
  for (const [k, sym] of Object.entries(NERKH_MAP)) { const v = num(rates[k]); if (isFinite(v) && v > 0) map.set(sym, { price: v, ts: 0, stale: false, unit: "IRT" }); }
  const oz = num(payload && (payload.ounce || (payload.usd && payload.usd.ounce)));
  if (isFinite(oz) && oz > 0) map.set("XAU_USD", { price: oz, ts: 0, stale: false, unit: "USD" });
  return { map, published: 0, maxTs: map.size ? Date.now() : 0 };
}

const PRICE_SOURCES = [
  { url: "https://iran-market.github.io/data/latest-toman.json", parse: parsePrices },
  { url: "https://raw.githubusercontent.com/hidevs/tabloo/main/data/latest-toman.json", parse: parsePrices },
  { url: "https://nerkh.jahankhahan.shop/data/live.json", parse: parseNerkh },
  { url: "https://cdn.jsdelivr.net/gh/hidevs/tabloo@main/data/latest-toman.json", parse: parsePrices },
  { url: "https://cdn.jsdelivr.net/gh/iran-market/iran-market.github.io@main/data/latest-toman.json", parse: parsePrices },
];
const priceSources = (env) => {
  const own = String(env.PRICE_URL || "").split(",").map((s) => s.trim()).filter(Boolean);
  return [...own.map((url) => ({ url, parse: parsePrices })), ...PRICE_SOURCES];
};
const knownCount = (data) => PRICE_GROUPS.flatMap((g) => g[1]).filter(([s]) => data.map.has(s)).length;

let priceCache = { t: 0, data: null };
async function fetchPrices(env) {
  if (priceCache.data && Date.now() - priceCache.t < 60000) return priceCache.data;
  const errs = [];
  for (const src of priceSources(env)) {
    try {
      const r = await fetch(src.url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(8000) });
      if (!r.ok) { errs.push(`${new URL(src.url).host}: HTTP ${r.status}`); continue; }
      const raw = await r.json();
      let data = src.parse(raw);
      if (!knownCount(data) && src.parse === parsePrices) data = parseNerkh(raw); // شاید شکل منبع دیگری است
      if (!knownCount(data)) { errs.push(`${new URL(src.url).host}: شکل داده ناشناخته`); continue; }
      await priceSnap(env, data);
      priceCache = { t: Date.now(), data };
      return data;
    } catch (e) { errs.push(`${new URL(src.url).host}: ${String(e.message).slice(0, 40)}`); }
  }
  // همه‌ی منبع‌ها خراب: آخرین قیمت ذخیره‌شده (با هشدار) بهتر از هیچ است
  try {
    const cur = JSON.parse((await env.KV.get("pr:snap")) || "null");
    if (cur && cur.p && Object.keys(cur.p).length) {
      const map = new Map(Object.entries(cur.p).map(([k, v]) => [k, { price: v, ts: 0, stale: false }]));
      await priceFailAlert(env, errs);
      return { map, published: cur.stamp || 0, maxTs: cur.stamp || 0, prev: cur.prev || {}, cached: true };
    }
  } catch (_) {}
  await priceFailAlert(env, errs);
  throw new Error(`قیمت‌ها گرفته نشد: ${errs.join(" | ")}`);
}

// ادمین (حداکثر ساعتی یک بار) خبردار می‌شود که منبع قیمت کار نمی‌کند
async function priceFailAlert(env, errs) {
  try {
    const k = `prfail:${Math.floor(Date.now() / 3600e3)}`;
    if (await env.KV.get(k)) return;
    await env.KV.put(k, "1", { expirationTtl: 7200 });
    await say(env, Number(env.ADMIN_ID), `⚠️ منبع قیمت‌ها کار نکرد:\n${errs.join("\n")}\nبا /diag وضعیت همه‌ی منابع را ببین.`);
  } catch (_) {}
}

// قیمت قبلی را نگه می‌داریم تا فلش بالا/پایین نشان بدهیم. برای صرفه‌جویی در نوشتن KV: فقط وقتی قیمتی عوض شده و حداقل ۱۰ دقیقه از نوشتن قبلی گذشته
async function priceSnap(env, data) {
  try {
    const stamp = data.published || data.maxTs;
    const cur = JSON.parse((await env.KV.get("pr:snap")) || "null");
    const p = Object.fromEntries([...data.map].map(([k, v]) => [k, v.price]));
    const changed = !cur || !cur.p || Object.keys(p).some((k) => cur.p[k] !== p[k]);
    if (cur && (!changed || Date.now() - (cur.t || 0) < 600e3)) { data.prev = cur.prev || {}; return; }
    const prev = {};
    for (const k of Object.keys(p)) {
      if (cur && cur.p && cur.p[k] != null && cur.p[k] !== p[k]) prev[k] = cur.p[k];
      else if (cur && cur.prev && cur.prev[k] != null) prev[k] = cur.prev[k];
    }
    await env.KV.put("pr:snap", JSON.stringify({ stamp, p, prev, t: Date.now() }));
    data.prev = prev;
  } catch (_) { data.prev = {}; }
}

const fmtPrice = (n) => faNum(Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, "٬"));
const priceTrend = (v, pv) => {
  const d = pv ? v - pv : 0;
  if (!d) return "";
  const pct = (Math.abs(d) / pv) * 100;
  return ` ${d > 0 ? "🟢▲" : "🔴▼"}${fmtPrice(Math.abs(d))} (${faNum(pct.toFixed(1)).replace(".", "٫")}٪)`;
};
function priceText(data, sig) {
  const when = data.published || data.maxTs;
  const t = when ? new Date(when).toLocaleString("fa-IR", { timeZone: "Asia/Tehran", month: "long", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "—";
  let stale = false;
  const blocks = [];
  for (const [title, items] of PRICE_GROUPS) {
    const lines = [];
    for (const [sym, name] of items) {
      const v = data.map.get(sym);
      if (!v) continue;
      if (v.stale) stale = true;
      const usd = sym.endsWith("_USD");
      lines.push(`▫️ ${name}: <b>${usd ? "$" : ""}${fmtPrice(v.price)}</b>${usd ? "" : " تومان"}${priceTrend(v.price, data.prev && data.prev[sym])}`);
    }
    if (lines.length) blocks.push(`<b>${title}</b>\n${lines.join("\n")}`);
  }
  return [
    "💰 <b>قیمت لحظه‌ای بازار</b>",
    `┈┈┈┈┈┈┈┈┈┈┈┈┈┈\n🕐 داده‌ی منبع: ${t}`,
    blocks.join("\n┈┈┈┈┈┈┈┈┈┈┈┈┈┈\n"),
    `┈┈┈┈┈┈┈┈┈┈┈┈┈┈\n${data.cached ? "⚠️ منبع زنده در دسترس نبود؛ این آخرین قیمت‌های ذخیره‌شده است و ممکن است قدیمی باشد.\n" : ""}${stale ? "⚠️ بعضی قیمت‌ها قدیمی‌اند.\n" : ""}ℹ️ قیمت‌ها تقریبی‌اند (منبع: tgju) و ممکن است تا حدود ۳۰ دقیقه با بازار فرق داشته باشند. 🟢🔴 تغییر نسبت به قیمت قبلی است.`,
    sig ? esc(sig) : "",
  ].filter(Boolean).join("\n\n");
}

// صفحه‌ی زنده‌ی قیمت‌ها روی همین Worker (آدرس را از اولین درخواست به Worker یاد می‌گیرد؛ با PUBLIC_URL هم می‌شود ثابتش کرد)
let knownOrigin = "";
async function priceWebUrl(env) {
  let o = String(env.PUBLIC_URL || "").trim().replace(/\/+$/, "") || knownOrigin;
  if (!o) { try { o = (await env.KV.get("origin")) || ""; } catch (_) {} }
  return /^https:\/\//.test(o) ? `${o}/prices` : "";
}
async function rememberOrigin(env, origin) {
  if (knownOrigin === origin || !/^https:\/\//.test(origin)) return;
  knownOrigin = origin;
  try { if ((await env.KV.get("origin")) !== origin) await env.KV.put("origin", origin); } catch (_) {}
}
function priceJson(data) {
  return {
    updated: data.published || data.maxTs || 0, cached: !!data.cached, prev: data.prev || {},
    groups: PRICE_GROUPS.map(([title, items]) => ({
      title,
      items: items.filter(([s]) => data.map.has(s)).map(([s, name]) => ({ sym: s, name, price: data.map.get(s).price, usd: s.endsWith("_USD") })),
    })).filter((g) => g.items.length),
  };
}

function priceMarkup(live, hasChannel, webUrl) {
  const rows = [[btn("🔄 تازه‌سازی", live ? "pn:price:L" : "pn:price"), live ? btn("⏹ توقف خودکار", "pr:stop") : btn("🔴 به‌روزرسانی خودکار", "pr:live")]];
  if (webUrl) rows.push([{ text: "🌐 صفحه‌ی زنده (خودکار)", web_app: { url: webUrl } }]);
  if (hasChannel) rows.push([btn("📣 ارسال به کانالم", "pr:ch"), btn("📌 ارسال زنده به کانال", "pr:chlive")]);
  rows.push([{ text: "tgju.org", url: "https://www.tgju.org" }, { text: "alanchand.com", url: "https://alanchand.com" }]);
  rows.push(BACK_MAIN);
  return { inline_keyboard: rows };
}
// زیر پست کانال: دکمه‌ی لینک به صفحه‌ی زنده (در کانال web_app کار نمی‌کند)
const priceChannelMarkup = (webUrl) => (webUrl ? { inline_keyboard: [[{ text: "🌐 مشاهده‌ی زنده‌ی قیمت‌ها", url: webUrl }]] } : undefined);

const hashStr = (s) => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0; return String(h); };
const liveHours = (env, ch) => Math.min(48, Math.max(1, Number(ch ? env.PRICE_CHANNEL_HOURS || 12 : env.PRICE_LIVE_HOURS || 6)));

async function priceLiveRegister(env, chat, mid, rec) {
  const hours = liveHours(env, rec.ch);
  await env.KV.put(`pl:${chat}:${mid}`, JSON.stringify({ ...rec, until: Date.now() + hours * 3600e3 }), { expirationTtl: Math.ceil(hours * 3600) + 3600 });
}

async function priceCallback(env, cq, rest, isAdmin, rec) {
  const chat = cq.message.chat.id, mid = cq.message.message_id, act = rest[0];
  const channel = chanOf(env, isAdmin, rec);
  if (act === "live") {
    if ((await env.KV.list({ prefix: `pl:${chat}:` })).keys.length >= 3) return say(env, chat, "حداکثر ۳ پیام خودکار هم‌زمان می‌شود. اول یکی را «⏹ توقف خودکار» کن.");
    let hash = "";
    try { hash = hashStr(priceText(await fetchPrices(env), null)); } catch (_) {}
    await priceLiveRegister(env, chat, mid, { hash, ch: false, hasCh: !!channel });
    await say(env, chat, `🔴 این پیام تا ${faNum(liveHours(env, false))} ساعت خودکار با تغییر قیمت به‌روز می‌شود. (قیمت منبع هر ~۳۰ دقیقه عوض می‌شود.)`);
    return showPanel(env, chat, "price", "L", isAdmin, rec, cq);
  }
  if (act === "stop") {
    await env.KV.delete(`pl:${chat}:${mid}`);
    return showPanel(env, chat, "price", "", isAdmin, rec, cq);
  }
  if (act === "ch" || act === "chlive") {
    if (!channel) return say(env, chat, "اول کانالت را وصل کن (📣 کانال من).");
    const target = isAdmin ? env.CHANNEL_ID : channel.id;
    if (!isAdmin) {
      try { // هنوز مدیر کانال باشد
        const st = (await tg(env, "getChatMember", { chat_id: target, user_id: cq.from.id })).result.status;
        if (!["creator", "administrator"].includes(st)) throw new Error("not admin");
      } catch (_) { return say(env, chat, "دیگر مدیر آن کانال نیستی یا ربات دسترسی ندارد."); }
    }
    if (act === "chlive" && (await env.KV.list({ prefix: `pl:${target}:` })).keys.length >= 3) return say(env, chat, "در این کانال ۳ پیام زنده فعال است. صبر کن تا تمام شوند.");
    let data;
    try { data = await fetchPrices(env); } catch (_) { return say(env, chat, "😔 الان نتوانستم قیمت‌ها را بگیرم. بعداً دوباره بزن."); }
    const sig = sigFor(env, rec);
    const text = priceText(data, sig);
    let sent;
    const cmk = priceChannelMarkup(await priceWebUrl(env));
    try { sent = await tg(env, "sendMessage", { chat_id: target, text, ...HTML, ...(cmk ? { reply_markup: cmk } : {}) }); }
    catch (e) { return say(env, chat, `ارسال نشد: ${String(e.message).slice(0, 150)}`); }
    if (act === "chlive" && sent && sent.result && sent.result.message_id) {
      await priceLiveRegister(env, target, sent.result.message_id, { hash: hashStr(text), ch: true, sig, hasCh: false });
      return say(env, chat, `✅ در کانال منتشر شد و تا ${faNum(liveHours(env, true))} ساعت خودکار با تغییر قیمت به‌روز می‌شود.`);
    }
    return say(env, chat, "✅ در کانال منتشر شد.");
  }
}

// با هر اجرای Cron: پیام‌های «زنده» را اگر قیمت تغییر کرده ویرایش می‌کند (حداکثر ۲۰ ویرایش در هر اجرا)
async function priceLiveTick(env) {
  const list = await env.KV.list({ prefix: "pl:", limit: 100 });
  if (!list.keys.length) return;
  let data;
  try { data = await fetchPrices(env); } catch (e) { console.log("price tick:", e.message); return; }
  let edits = 0;
  const webUrl = await priceWebUrl(env);
  for (const k of list.keys) {
    if (edits >= 20) break;
    let r = null;
    try { r = JSON.parse(await env.KV.get(k.name)); } catch (_) {}
    const [, chat, mid] = k.name.split(":");
    if (!r || r.until < Date.now()) {
      await env.KV.delete(k.name);
      if (r && !r.ch) { edits++; try { await tg(env, "editMessageReplyMarkup", { chat_id: chat, message_id: Number(mid), reply_markup: priceMarkup(false, r.hasCh, webUrl) }); } catch (_) {} }
      continue;
    }
    const text = priceText(data, r.ch ? r.sig : null);
    const h = hashStr(text);
    if (h === r.hash) continue;
    edits++;
    const save = async () => { r.hash = h; await env.KV.put(k.name, JSON.stringify(r), { expirationTtl: Math.max(60, Math.ceil((r.until - Date.now()) / 1000) + 3600) }); };
    try {
      await tg(env, "editMessageText", { chat_id: chat, message_id: Number(mid), text, ...HTML, ...(r.ch ? (priceChannelMarkup(webUrl) ? { reply_markup: priceChannelMarkup(webUrl) } : {}) : { reply_markup: priceMarkup(true, r.hasCh, webUrl) }) });
      await save();
    } catch (e) {
      if (/not modified/i.test(e.message)) await save();
      else if (/message to edit not found|can't be edited|chat not found|blocked|kicked|forbidden/i.test(e.message)) await env.KV.delete(k.name);
      else console.log("price edit failed:", e.message);
    }
  }
}

// /diag (فقط ادمین): هر منبع را از روی خود Cloudflare امتحان می‌کند و می‌گوید کدام کار می‌کند
async function diagReport(env, chat) {
  await say(env, chat, "در حال بررسی منابع… ⏳");
  const t = async (label, url, f) => {
    const t0 = Date.now();
    try {
      const r = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(9000) });
      const body = await r.text();
      let detail = "";
      try { detail = f(body); } catch (e) { detail = `خواندن ناموفق: ${e.message.slice(0, 40)}`; }
      return `${r.ok ? "✅" : "❌"} ${label}: HTTP ${r.status}، ${faNum(body.length)} بایت، ${faNum(Date.now() - t0)}ms${detail ? "، " + detail : ""}`;
    } catch (e) { return `❌ ${label}: ${String(e.message).slice(0, 50)}`; }
  };
  const lines = ["🩺 <b>وضعیت منابع از روی Cloudflare</b>", "", "<b>قیمت‌ها</b>"];
  for (const s of priceSources(env)) {
    lines.push(esc(await t(new URL(s.url).host + new URL(s.url).pathname.slice(0, 22), s.url, (b) => { const d = s.parse(JSON.parse(b)); return `${faNum(d.map.size)} نماد، ${faNum(knownCount(d))} شناخته‌شده`; })));
  }
  lines.push("", "<b>خبر (آزمایش با «دلار»)</b>");
  const q = encodeURIComponent("دلار");
  const cnt = (b) => `${faNum(parseNewsRss(b).length)} خبر`;
  lines.push(esc(await t("Google News فارسی", `https://news.google.com/rss/search?q=${q}&hl=fa&gl=IR&ceid=IR:fa`, cnt)));
  lines.push(esc(await t("Google News انگلیسی", "https://news.google.com/rss/search?q=dollar&hl=en-US&gl=US&ceid=US:en", cnt)));
  lines.push(esc(await t("Bing News فارسی", bingUrl("دلار", "fa"), cnt)));
  lines.push(esc(await t("Bing News انگلیسی", bingUrl("dollar", "en"), cnt)));
  for (const f of FEEDS.filter((x) => x.kind === "iran").slice(0, 4)) lines.push(esc(await t(f.name, f.url, (b) => `${faNum(parseFeed(b, 50).length)} خبر`)));
  lines.push("", "اگر همه‌ی خبرها ❌ بود، سرور Cloudflare به آن سایت‌ها دسترسی ندارد. عکس این پیام را برایم بفرست.");
  return say(env, chat, lines.join("\n"), HTML);
}

// ---------------------------------------------------------------- خط لوله اصلی
async function runPipeline(env, kinds = ["news", "edu", "apps", "github"], chat = Number(env.ADMIN_ID)) {
  const isAdmin = chat === Number(env.ADMIN_ID); // ادمین پیش‌نویس با دکمه می‌گیرد
  const rec = isAdmin ? null : await getUser(env, chat); // کاربر عادی: امضای کانال خودش (اگر وصل کرده)
  const sig = sigFor(env, rec);
  const counts = {
    news: Number(env.POSTS_PER_RUN || 3),
    edu: Number(env.EDU_PER_RUN || 1),
    apps: Number(env.APPS_PER_RUN || 1),
    github: Number(env.GITHUB_PER_RUN || 1),
    iran: Number(env.IRAN_PER_RUN || 3),
  };
  const errors = [];
  const seen = new Set(await getSeen(env));

  // مرحله ۱: برای هر بخش، کاندیدها را بگیر و بهترین‌ها را انتخاب کن (هم‌زمان)
  const lists = await Promise.all(
    kinds.map(async (kind) => {
      try {
        if (!counts[kind]) return [];
        const cands = kind === "github" ? await fetchGithub(env, seen) : await fetchCandidates(env, { kind, seen });
        if (!cands.length) return [];
        const picks = await pickBest(env, cands, counts[kind], KIND[kind].focus);
        return picks.map((p) => ({ ...p, kind }));
      } catch (e) {
        console.log(`pick failed (${kind}):`, e.message);
        errors.push(`${KIND[kind].label}: ${e.message}`);
        return [];
      }
    })
  );
  const items = lists.flat();

  if (!items.length) {
    const extra = isAdmin && errors.length ? `\n⚠️ ${errors[0].slice(0, 300)}` : "";
    return say(env, chat, `مورد جدیدی پیدا نشد.${extra}`);
  }

  // مرحله ۲: برای همه‌ی موارد هم‌زمان پست بساز و پیش‌نویس بفرست
  const results = await Promise.all(
    items.map(async (item) => {
      try {
        const { text, image: pageImage } = item.kind === "github" ? await fetchReadme(env, item) : await fetchArticle(item.link);
        const post = await writePost(env, item, text);
        const image =
          item.kind === "github"
            ? item.image
            : pageImage || (item.kind === "iran" ? null : await searchImage(env, post.image_query_en));
        const caption = buildCaption(env, post, item, sig);

        // ادمین و کاربرِ دارای کانال: پیش‌نویس با دکمه‌ی انتشار. بقیه: مستقیم
        if (!isAdmin && !(rec && rec.channel)) {
          await sendPost(env, chat, image, caption);
          return item.link;
        }
        const id = crypto.randomUUID().replace(/-/g, "").slice(0, 8);
        await env.KV.put(`draft:${id}`, JSON.stringify({ image, caption, owner: isAdmin ? 0 : chat }), { expirationTtl: 7 * 86400 });
        await sendPost(env, chat, image, caption, {
          inline_keyboard: [[
            { text: isAdmin ? "✅ انتشار" : "📣 ارسال به کانالم", callback_data: `ok:${id}` },
            { text: "❌ رد", callback_data: `no:${id}` },
          ]],
        });
        return item.link;
      } catch (e) {
        console.log("failed", item.link, e.message);
        errors.push(e.message);
        return null;
      }
    })
  );

  const ok = results.filter(Boolean);
  if (ok.length && isAdmin) await markSeen(env, ok); // اجرای کاربران عادی «دیده‌شده‌ها» را تغییر نمی‌دهد
  if (errors.length) {
    await say(env, chat, isAdmin
      ? `⚠️ ${errors.length} مورد ساخته نشد. خطا: ${errors[0].slice(0, 300)}`
      : "⚠️ ساخت چند مورد ناموفق بود. بعداً دوباره امتحان کن.");
  }
}

async function notifyError(env, e) {
  console.log("error", e && e.stack);
  try {
    await say(env, Number(env.ADMIN_ID), `⚠️ خطا: ${String(e && e.message).slice(0, 300)}`);
  } catch (_) {}
}

// ---------------------------------------------------------------- منبع ۱: RSS (خبر و آموزش)
async function getSeen(env) {
  try {
    return JSON.parse((await env.KV.get("seen")) || "[]");
  } catch (_) {
    return [];
  }
}

async function markSeen(env, links) {
  const merged = [...(await getSeen(env)), ...links].slice(-800);
  await env.KV.put("seen", JSON.stringify(merged));
}

/** @param {any} env @param {{kind?: string, perFeed?: number, ignoreSeen?: boolean, seen?: Set<string>}} [opts] */
async function fetchCandidates(env, { kind = "news", perFeed = 8, ignoreSeen = false, seen = null } = {}) {
  const seenSet = seen || new Set(ignoreSeen ? [] : await getSeen(env));
  const lists = await Promise.all(
    FEEDS.filter((f) => f.kind === kind).map(async (feed) => {
      try {
        const r = await fetch(feed.url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(8000) });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const xml = (await r.text()).slice(0, 300000);
        return parseFeed(xml, perFeed).map((i) => ({ ...i, source: feed.name, lang: feed.lang }));
      } catch (e) {
        console.log(`[warn] ${feed.name}: ${e.message}`); // یک منبع خراب کل کار را متوقف نمی‌کند
        return [];
      }
    })
  );
  return lists.flat().filter((i) => i.link && !seenSet.has(i.link));
}

function decodeEntities(s) {
  return s
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"')
    .replace(/&#0?39;|&#x27;|&apos;/g, "'").replace(/&nbsp;/g, " ")
    .replace(/&#(\d+);/g, (m, d) => (+d > 0 && +d <= 0x10ffff ? String.fromCodePoint(+d) : m))
    .replace(/&amp;/g, "&");
}
const stripTags = (s) => s.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

function getTag(block, name) {
  const m = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i"));
  return m ? m[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").trim() : "";
}

// هم RSS و هم Atom را می‌خواند
function parseFeed(xml, perFeed) {
  const items = [];
  const re = /<(item|entry)\b[\s\S]*?<\/\1>/gi;
  let m;
  while ((m = re.exec(xml)) && items.length < perFeed) {
    const block = m[0];
    let link = getTag(block, "link");
    if (!link) {
      const attrs = [...block.matchAll(/<link\b([^>]*)>/gi)].map((x) => x[1]);
      const pick = attrs.find((a) => /rel=["']alternate["']/i.test(a)) || attrs.find((a) => !/rel=/i.test(a));
      const h = pick && pick.match(/href=["']([^"']+)["']/i);
      link = h ? decodeEntities(h[1]) : "";
    }
    const title = decodeEntities(stripTags(getTag(block, "title")));
    const summaryRaw = getTag(block, "description") || getTag(block, "summary") || getTag(block, "content");
    const summary = stripTags(decodeEntities(summaryRaw)).slice(0, 500);
    const date = Date.parse(getTag(block, "pubDate") || getTag(block, "published") || getTag(block, "updated") || getTag(block, "dc:date")) || 0;
    if (title && link) items.push({ title, link: decodeEntities(link).trim(), summary, date });
  }
  return items;
}

// ---------------------------------------------------------------- منبع ۲: GitHub
const ghHeaders = (env, accept) => ({
  "User-Agent": UA,
  Accept: accept,
  ...(env.GITHUB_TOKEN ? { Authorization: `Bearer ${env.GITHUB_TOKEN}` } : {}),
});

// پروژه‌های تازه‌به‌روز و پرستاره درباره‌ی پرامپت تصویر و ساخت محتوا
async function fetchGithub(env, seenSet) {
  const since = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
  const queries = [
    `image prompts in:name,description,topics stars:>30 pushed:>${since}`,
    `prompt library in:name,description,topics stars:>30 pushed:>${since}`,
    `ai content generation in:name,description,topics stars:>30 pushed:>${since}`,
  ];
  let failures = 0;
  const results = await Promise.all(
    queries.map(async (q) => {
      try {
        const r = await fetch(
          `https://api.github.com/search/repositories?q=${encodeURIComponent(q)}&sort=stars&order=desc&per_page=10`,
          { headers: ghHeaders(env, "application/vnd.github+json"), signal: AbortSignal.timeout(8000) }
        );
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return (await r.json()).items || [];
      } catch (e) {
        failures++;
        console.log("[warn] github:", e.message);
        return [];
      }
    })
  );
  if (failures === queries.length) {
    throw new Error("GitHub جواب نداد (شاید محدودیت درخواست). متغیر GITHUB_TOKEN را اضافه کن.");
  }
  const byUrl = new Map();
  for (const repo of results.flat()) {
    if (repo.fork || repo.archived || byUrl.has(repo.html_url) || seenSet.has(repo.html_url)) continue;
    byUrl.set(repo.html_url, repo);
  }
  return [...byUrl.values()]
    .sort((a, b) => b.stargazers_count - a.stargazers_count)
    .slice(0, 25)
    .map((repo) => ({
      title: `${repo.full_name} — ${(repo.description || "").slice(0, 140)}`,
      link: repo.html_url,
      summary: repo.description || "",
      source: "GitHub",
      lang: "en",
      stars: repo.stargazers_count,
      fullName: repo.full_name,
      image: `https://opengraph.githubassets.com/1/${repo.full_name}`, // عکس پیش‌نمایش رسمی GitHub
    }));
}

async function fetchReadme(env, item) {
  try {
    const r = await fetch(`https://api.github.com/repos/${item.fullName}/readme`, {
      headers: ghHeaders(env, "application/vnd.github.raw+json"),
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const md = (await r.text()).slice(0, 20000);
    const text = md
      .replace(/!\[[^\]]*\]\([^)]*\)/g, "") // عکس‌ها و نشان‌ها
      .replace(/<[^>]+>/g, " ")
      .replace(/\n{3,}/g, "\n\n")
      .trim()
      .slice(0, 4000);
    return { text, image: null };
  } catch (e) {
    console.log("readme failed:", item.fullName, e.message);
    return { text: "", image: null }; // با توضیح کوتاه خود repo کار می‌کنیم
  }
}

// ---------------------------------------------------------------- متن مقاله و عکس
async function fetchArticle(url) {
  try {
    const r = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const html = (await r.text()).slice(0, 500000);

    let image = null;
    const og =
      html.match(/<meta[^>]+property=["']og:image["'][^>]*content=["']([^"']+)["']/i) ||
      html.match(/<meta[^>]+content=["']([^"']+)["'][^>]*property=["']og:image["']/i);
    if (og) {
      try { image = new URL(decodeEntities(og[1]), url).href; } catch (_) {}
    }

    const paras = [...html.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)]
      .map((x) => stripTags(decodeEntities(x[1])))
      .filter((p) => p.length > 40);
    return { text: paras.join("\n").slice(0, 5000), image };
  } catch (e) {
    console.log("article fetch failed:", url, e.message);
    return { text: "", image: null }; // اگر سایت جواب نداد، با خلاصه‌ی RSS کار می‌کنیم
  }
}

async function searchImage(env, query) {
  if (!env.UNSPLASH_ACCESS_KEY || !query) return null;
  try {
    const r = await fetch(
      `https://api.unsplash.com/search/photos?query=${encodeURIComponent(query)}&per_page=1&orientation=landscape`,
      { headers: { Authorization: `Client-ID ${env.UNSPLASH_ACCESS_KEY}` } }
    );
    if (!r.ok) return null;
    const d = await r.json();
    return d.results && d.results[0] ? d.results[0].urls.regular : null;
  } catch (_) {
    return null;
  }
}

// ---------------------------------------------------------------- مغز ایجنت (Gemini)
// فهرست سرویس‌های هوش مصنوعی به ترتیب اولویت.
// اگر اولی (مثلاً سهمیه‌ی رایگان Gemini) تمام شد یا خطا داد، خودکار سراغ بعدی می‌رود.
const splitList = (s) => String(s || "").split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean);

// همه‌ی «کلید × مدل»ها به‌ترتیب اولویت. اول مدل برگزیده با همه‌ی کلیدها، بعد مدل بعدی.
//   GEMINI_KEYS   = کلیدهای اضافه (با کاما جدا کن؛ کلید اصلی همان AI_API_KEY است)
//   GEMINI_MODELS = مدل‌ها به‌ترتیب اولویت (با کاما)؛ اگر نباشد AI_MODEL
// سهمیه‌ی گوگل برای هر «پروژه» و هر «مدل» جداست، پس مدل‌های مختلف سهمیه‌ی جدا دارند.
function aiProviders(env) {
  /** @type {any[]} */
  const list = [];
  const base = env.AI_BASE_URL || DEFAULT_BASE_URL;
  const keys = [...new Set([env.AI_API_KEY, ...splitList(env.GEMINI_KEYS)].filter(Boolean))];
  const models = splitList(env.GEMINI_MODELS).length ? splitList(env.GEMINI_MODELS) : [env.AI_MODEL || DEFAULT_MODEL];
  for (const model of models) {
    keys.forEach((key, ki) => list.push({ name: ki === 0 ? "Gemini" : `Gemini-${ki + 1}`, base, key, model, grp: `g:${model}` }));
  }
  for (const n of [2, 3, 4]) {
    const b = env[`AI${n}_BASE_URL`], key = env[`AI${n}_API_KEY`], model = env[`AI${n}_MODEL`];
    if (b && key && model) list.push({ name: env[`AI${n}_NAME`] || `AI${n}`, base: b, key, model, grp: `a${n}` });
  }
  // هوش مصنوعی خود Cloudflare (اگر در Bindings با نام AI وصل شده باشد)
  if (env.AI) list.push({ name: "CloudflareAI", cf: true, model: env.CF_AI_MODEL || "@cf/meta/llama-3.3-70b-instruct-fp8-fast", grp: "cf" });
  return list;
}

async function askOne(env, p, prompt, maxTokens, timeout = Number(env.AI_TIMEOUT_MS || 22000)) {
  if (p.cf) {
    const out = await Promise.race([
      env.AI.run(p.model, { messages: [{ role: "user", content: prompt }], max_tokens: maxTokens }),
      new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), timeout)),
    ]);
    const text =
      typeof out === "string" ? out : out && (out.response || (out.choices && out.choices[0] && out.choices[0].message && out.choices[0].message.content));
    if (!text) throw new Error("empty reply");
    return String(text);
  }
  // «فکر کردن» کوتاه‌تر فقط برای مدل‌های gemini (Gemma و مدل‌های دیگر این پارامتر را قبول ندارند). با AI_REASONING=off حذفش می‌کنی
  const useReasoning = /googleapis\.com/.test(p.base) && env.AI_REASONING !== "off" && /^gemini-/.test(p.model);
  const call = (withReasoning) =>
    fetch(`${p.base.replace(/\/+$/, "")}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", Authorization: `Bearer ${p.key}` },
      signal: AbortSignal.timeout(Math.max(1, Math.floor(timeout))), // باید عدد صحیح باشد
      body: JSON.stringify({
        model: p.model,
        max_tokens: maxTokens,
        ...(withReasoning ? { reasoning_effort: env.AI_REASONING || "low" } : {}),
        messages: [{ role: "user", content: prompt }],
      }),
    });
  let r = await call(useReasoning);
  if (!r.ok && r.status === 400 && useReasoning) {
    const t = await r.text();
    if (!/reason|think/i.test(t)) throw new Error(`HTTP 400: ${t.slice(0, 700)}`);
    r = await call(false); // این مدل پارامتر «فکر کردن» را قبول نکرد؛ بدون آن امتحان می‌کنیم
  }
  if (!r.ok) throw new Error(`HTTP ${r.status}: ${(await r.text()).slice(0, 700)}`);
  const d = await r.json();
  const text = d.choices && d.choices[0] && d.choices[0].message && d.choices[0].message.content;
  if (!text) throw new Error("empty reply");
  return text;
}

// هر خطا چقدر آن سرویس را «کنار بگذارد»:
//   سهمیه‌ی روزانه تمام شد ← ۳ ساعت | سهمیه‌ی دقیقه‌ای ← ۷۰ ثانیه | کلید یا مدل اشتباه ← ۳۰ دقیقه
//   شلوغی یا خطای سرور (۵xx) یا کندی ← ۹۰ ثانیه
function cooldownFor(msg) {
  const code = Number((/HTTP (\d+)/.exec(msg) || [])[1] || 0);
  if (code === 429) return /PerDay|per day|daily/i.test(msg) ? 3 * 3600e3 : 70e3;
  if (code === 401 || code === 403 || code === 404) return 30 * 60e3;
  if (code >= 500 || /timeout|aborted|timed out/i.test(msg)) return 90e3;
  return 0;
}
const shortErr = (msg) => { const m = /HTTP (\d+)/.exec(msg); return m ? `HTTP ${m[1]}` : String(msg).slice(0, 40); };

const aiCooldown = new Map(); // «سرویس|مدل» ← زمان پایان استراحت
const aiStats = new Map();    // «سرویس|مدل» ← {ok, fail, err}
const aiRound = new Map();    // چرخش بین کلیدهای یک مدل، تا فشار روی یک کلید نیفتد

async function ask(env, prompt, maxTokens = 4000) {
  const all = aiProviders(env);
  if (!all.length) throw new Error("هیچ سرویس هوش مصنوعی تنظیم نشده. AI_API_KEY را بساز.");
  // کلیدهای هم‌مدل را می‌چرخانیم (AI_ROTATE=off خاموشش می‌کند)
  const groups = new Map();
  for (const p of all) { if (!groups.has(p.grp)) groups.set(p.grp, []); groups.get(p.grp).push(p); }
  const order = [];
  for (const [g, arr] of groups) {
    let r = 0;
    if (env.AI_ROTATE !== "off" && arr.length > 1) { r = (aiRound.get(g) || 0) % arr.length; aiRound.set(g, r + 1); }
    order.push(...arr.slice(r), ...arr.slice(0, r));
  }
  const now = Date.now();
  const idOf = (p) => `${p.name}|${p.model}`;
  const ready = order.filter((p) => (aiCooldown.get(idOf(p)) || 0) <= now);
  const resting = order.filter((p) => (aiCooldown.get(idOf(p)) || 0) > now).sort((a, b) => aiCooldown.get(idOf(a)) - aiCooldown.get(idOf(b)));
  const queue = [...ready, ...resting]; // اگر همه در استراحت‌اند، زودتر آماده‌شونده اول امتحان می‌شود

  // استراحت: شلوغی یا ۴۰۴ مال خود «مدل» است (همه‌ی کلیدهایش)؛ ۴۰۱/۴۰۳ مال «کلید» است (همه‌ی مدل‌هایش)؛ ۴۲۹ فقط مال همان کلید و مدل
  const markCool = (p, code, ms) => {
    const until = Date.now() + ms;
    const set = (q) => aiCooldown.set(idOf(q), Math.max(aiCooldown.get(idOf(q)) || 0, until));
    if (code === 401 || code === 403) all.filter((q) => q.name === p.name).forEach(set);
    else if (code === 429) set(p);
    else all.filter((q) => q.grp === p.grp).forEach(set);
  };

  const start = Date.now();
  const budget = Number(env.AI_BUDGET_MS || 24000); // کل زمان برای همه‌ی سرویس‌ها، تا از محدودیت Cloudflare رد نشویم
  const maxT = Number(env.AI_TIMEOUT_MS || 22000);
  const errors = [];
  const tried = new Set();
  const deadGroups = new Set(); // مدل‌هایی که در همین فراخوانی شلوغ یا ناموجود بودند؛ کلیدهای دیگرشان را امتحان نمی‌کنیم
  let busyN = 0; // خطاهای شلوغی (۵xx، ۴۲۹، کندی)
  outer: for (const phase of [0, 1]) { // دور اول فقط آماده‌ها، دور دوم (آخرین راه) استراحتی‌ها
    for (const p of queue) {
      if (tried.has(p) || deadGroups.has(p.grp)) continue;
      if (phase === 0 && (aiCooldown.get(idOf(p)) || 0) > Date.now()) continue;
      const remain = budget - (Date.now() - start);
      if (remain < 2500) { errors.push("زمان تمام شد"); break outer; }
      const left = queue.filter((q) => !tried.has(q) && !deadGroups.has(q.grp)).length;
      const timeout = left > 1 ? Math.min(maxT, Math.max(7000, remain / 2)) : Math.min(maxT, remain - 300);
      const id = idOf(p);
      if (!aiStats.has(id)) aiStats.set(id, { ok: 0, fail: 0, err: "" });
      const st = aiStats.get(id);
      tried.add(p);
      try {
        const out = await askOne(env, p, prompt, maxTokens, timeout);
        st.ok++;
        return out;
      } catch (e) {
        st.fail++; st.err = shortErr(e.message);
        const code = Number((/HTTP (\d+)/.exec(e.message) || [])[1] || 0);
        const slow = /timeout|aborted|timed out/i.test(e.message);
        if (code >= 500 || code === 429 || slow) busyN++;
        const cd = cooldownFor(e.message);
        if (cd) markCool(p, code, cd);
        if (code === 404 || code >= 500 || slow) deadGroups.add(p.grp);
        console.log(`AI ${p.name}/${p.model} failed: ${String(e.message).slice(0, 200)}`);
        errors.push(`${p.name}/${String(p.model).slice(0, 24)}: ${shortErr(e.message)}`);
      }
    }
  }
  // اگر همه به‌خاطر شلوغی شکست خوردند و وقت مانده، یک بار دیگر با کمی تأخیر (توصیه‌ی خود گوگل: retry با backoff)
  const left0 = budget - (Date.now() - start);
  if (busyN && busyN === errors.length && left0 > 7000) {
    await sleep(1500);
    try {
      return await askOne(env, queue[0], prompt, maxTokens, Math.floor(Math.min(maxT, budget - (Date.now() - start) - 300)));
    } catch (e) {
      errors.push(`تلاش دوباره: ${shortErr(e.message)}`);
    }
  }
  const err = new Error(`AI همه‌ی سرویس‌ها ناموفق بودند. ${errors.join(" | ")}`.slice(0, 900));
  err.busy = busyN > 0 && errors.every((x) => /HTTP (5\d\d|429)|timeout|aborted|timed out|زمان تمام شد/i.test(x));
  throw err;
}

// وضعیت زنده‌ی سرویس‌ها برای پنل مدیریت
function aiStatusText(env) {
  const now = Date.now();
  const lines = aiProviders(env).map((p) => {
    const id = `${p.name}|${p.model}`;
    const st = aiStats.get(id) || { ok: 0, fail: 0, err: "" };
    const cd = (aiCooldown.get(id) || 0) - now;
    const key = p.cf ? "Cloudflare" : `…${String(p.key || "").slice(-4)}`;
    return `• <b>${esc(p.name)}</b> ${esc(key)} — <code>${esc(p.model)}</code>\n   ${cd > 0 ? `⏸ استراحت ${faNum(Math.ceil(cd / 1000))} ثانیه` : "✅ آماده"} • موفق ${faNum(st.ok)} • ناموفق ${faNum(st.fail)}${st.err ? ` • آخرین خطا: ${esc(st.err)}` : ""}`;
  });
  return `🧠 <b>وضعیت هوش مصنوعی</b>\n\n${lines.join("\n\n") || "هیچ سرویسی تنظیم نشده."}\n\nترتیب بالا همان ترتیب امتحان شدن است. آمار از آخرین شروع ورکر است و با هر Deploy صفر می‌شود.`;
}

function extractJson(text) {
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) throw new Error("JSON not found in model reply");
  return JSON.parse(m[0]);
}

async function pickBest(env, candidates, n, focus) {
  const list = candidates.slice(0, 80);
  const listing = list.map((c, i) => `${i}. [${c.lang}/${c.source}] ${c.title}`).join("\n");
  const prompt = `You curate a Persian Telegram channel.
From the items below (various languages), choose the ${n} best ones that match this focus:
${focus}.
Avoid duplicates of the same story, rumors, and pure advertisements.

Items:
${listing}

Reply ONLY with JSON: {"picks": [indexes]}`;
  const data = extractJson(await ask(env, prompt));
  return (data.picks || []).filter((i) => Number.isInteger(i) && i >= 0 && i < list.length).slice(0, n).map((i) => list[i]);
}

async function writePost(env, item, articleText) {
  const k = KIND[item.kind || "news"];
  const prompt = `Write a Persian (Farsi) Telegram post based on this content.

${k.note}
Source: ${item.source} (language: ${item.lang})
Title: ${item.title}
Content:
${articleText || item.summary}

Rules:
- Natural, fluent, accurate Persian. Keep well-known technical terms in English (e.g. API, GPU, prompt).
- Do not invent facts that are not in the content.
- summary_fa: 2-3 sentences. key_points_fa: exactly 3 short points.
- Total length must stay short (the whole post under ~800 characters).
- title_fa: for a GitHub repo, keep the repo name in English inside the title.
- platform_fa: ONLY for apps/software: platforms it runs on (e.g. "اندروید، iOS، ویندوز") if the content says so, otherwise "".
- tip_fa: one short line. Apps: who it suits ("مناسب برای ..."). Education: a practical tip or what to try next. GitHub: how to get started, only if the README says so. News: "".

Reply ONLY with JSON:
{"title_fa": "...", "summary_fa": "...", "key_points_fa": ["...","...","..."],
 "platform_fa": "", "tip_fa": "",
 "hashtags": ["#..", "#.."],
 "image_query_en": "2-4 English words to search a fitting photo"}`;
  return extractJson(await ask(env, prompt));
}

// خلاصه‌ی مرتب: Gemini فقط بخش‌ها را می‌نویسد و قالب را خود ما می‌سازیم
async function makeDigest(env, kind, sig) {
  const cands = await fetchCandidates(env, { kind, perFeed: 5, ignoreSeen: true });
  if (!cands.length) return null;
  const listing = cands.slice(0, 80).map((c) => `- [${c.lang}/${c.source}] ${c.title}`).join("\n");
  const neutral =
    kind === "iran"
      ? `\n- This is news about Iran from outlets with different viewpoints. Be neutral and factual: attribute every claim to its source name, use no loaded words or opinions, and when sources disagree, say so briefly.`
      : "";
  const prompt = `Below are today's headlines (various languages and sources).
Write a Persian digest as JSON, grouped by topic.

Rules:
- 3 to 5 sections. title_fa = one emoji + a short Persian title (e.g. "🤖 هوش مصنوعی").
- 8 to 12 items in total. Each item: 1-2 short Persian sentences (text_fa) and the source name (source).
- Mention only the most important developments and merge duplicates.
- Do not invent facts that are not in the headlines.${neutral}

Headlines:
${listing}

Reply ONLY with JSON:
{"sections":[{"title_fa":"...","items":[{"text_fa":"...","source":"..."}]}]}`;
  return renderDigest(env, kind, extractJson(await ask(env, prompt, 5000)), sig);
}

function faDate() {
  try {
    return new Date().toLocaleDateString("fa-IR", {
      timeZone: "Asia/Tehran", weekday: "long", year: "numeric", month: "long", day: "numeric",
    });
  } catch (_) {
    return new Date().toISOString().slice(0, 10);
  }
}

function renderDigest(env, kind, data, sig) {
  const title = kind === "iran" ? "خلاصه‌ی اخبار ایران" : "خلاصه‌ی اخبار تکنولوژی";
  const tail =
    "\n\n" +
    (kind === "iran" ? "ℹ️ <i>خلاصه‌ی گزارش چند رسانه با دیدگاه‌های مختلف؛ هر مطلب به منبعش نسبت داده شده است.</i>\n" : "") +
    esc(sig || signature(env));
  let out = `${KIND[kind].icon} <b>${title}</b>\n📅 ${esc(faDate())}`;
  for (const sec of data.sections || []) {
    const lines = [`\n\n━━━━━━━━━━\n<b>${esc(sec.title_fa)}</b>`];
    for (const it of sec.items || []) lines.push(`▫️ ${esc(it.text_fa)} <i>(${esc(it.source)})</i>`);
    const block = lines.join("\n");
    if ((out + block + tail).length > 3900) break; // محدودیت ۴۰۹۶ حرفی تلگرام
    out += block;
  }
  return out + tail;
}

// ---------------------------------------------------------------- تلگرام
const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const signature = (env) => env.CHANNEL_SIGNATURE || DEFAULT_SIGNATURE;

function buildCaption(env, post, item, sig) {
  const kind = item.kind || "news";
  const k = KIND[kind];
  const points = (post.key_points_fa || []).map((p) => `🔹 ${esc(p)}`).join("\n");
  const pointsTitle = { apps: "✨ <b>امکانات:</b>\n", edu: "📌 <b>نکته‌های کلیدی:</b>\n", github: "🛠 <b>کاربردها:</b>\n" }[kind] || "";
  const tipIcon = { apps: "👤", edu: "💡", github: "🚀" }[kind];
  const tags = (post.hashtags || []).join(" ");
  const href = esc(item.link).replace(/"/g, "&quot;");
  const link =
    kind === "github"
      ? `🔗 <a href="${href}">${esc(item.link.replace(/^https?:\/\//, ""))}</a>`
      : `🔗 <a href="${href}">منبع: ${esc(item.source)}</a>`;
  const parts = [
    `${k.icon} <b>${esc(post.title_fa)}</b>`,
    kind === "github" && item.stars ? `⭐ ${item.stars.toLocaleString("en-US")} ستاره در GitHub` : "",
    kind === "apps" && post.platform_fa ? `📲 <b>پلتفرم:</b> ${esc(post.platform_fa)}` : "",
    esc(post.summary_fa),
    points ? pointsTitle + points : "",
    tipIcon && post.tip_fa ? `${tipIcon} ${esc(post.tip_fa)}` : "",
    link,
    esc(tags),
    esc(sig || signature(env)),
  ];
  return parts.filter(Boolean).join("\n\n");
}

async function tg(env, method, payload) {
  const r = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await r.json();
  if (!data.ok) throw new Error(`Telegram ${method}: ${data.description}`);
  return data;
}

const HTML = { parse_mode: "HTML", link_preview_options: { is_disabled: true } };
const say = (env, chatId, text, extra = {}) => tg(env, "sendMessage", { chat_id: chatId, text, ...extra });

// عکس + کپشن؛ اگر عکس مشکل داشت یا کپشن بلند بود، به حالت جایگزین می‌رود
async function sendPost(env, chatId, image, caption, markup) {
  const extra = markup ? { reply_markup: markup } : {};
  if (image) {
    try {
      if (caption.length <= CAPTION_LIMIT) {
        return await tg(env, "sendPhoto", { chat_id: chatId, photo: image, caption, parse_mode: "HTML", ...extra });
      }
      await tg(env, "sendPhoto", { chat_id: chatId, photo: image });
    } catch (e) {
      console.log("photo failed:", e.message);
    }
  }
  return tg(env, "sendMessage", {
    chat_id: chatId,
    text: caption,
    parse_mode: "HTML",
    link_preview_options: { is_disabled: true },
    ...extra,
  });
}
