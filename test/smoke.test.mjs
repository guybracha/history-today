import test from 'node:test';
import assert from 'node:assert/strict';
import { stripWikitext } from '../src/sources/hebrew.js';
import { telegramCaption, discordEmbed, plainBody } from '../src/format.js';
import { nextRunAt, parseTime, minutesUntilSendTime } from '../src/scheduler.js';
import { redact } from '../src/http.js';

const fact = {
  year: '1969',
  text: 'האדם נוחת לראשונה על הירח <ref>מקור</ref>',
  title: 'אפולו 11',
  extract: 'אפולו 11 הייתה המשימה החללית ששלחה אדם לירח.',
  imageUrl: 'https://example.org/moon.jpg',
  url: 'https://he.wikipedia.org/wiki/אפולו_11',
  lang: 'he',
  date: new Date('2026-07-20T12:00:00'),
};

test('stripWikitext מנקה קישורים, תבניות והדגשות', () => {
  const raw = "* [[1541]] – ספינה [[פורטוגל|פורטוגזית]] '''נסחפת''' {{הערה|בלה}}<ref>x</ref> לחופי [[יפן]]";
  assert.equal(stripWikitext(raw), '* 1541 – ספינה פורטוגזית נסחפת לחופי יפן');
});

test('plainBody כולל שנה, "לפני X שנים" ותקציר', () => {
  const body = plainBody(fact);
  assert.match(body, /1969/);
  assert.match(body, /לפני 57 שנים/);
  assert.match(body, /אפולו 11 הייתה/);
});

test('caption של טלגרם נשאר מתחת ל-1024 תווים וכולל קישור', () => {
  const long = { ...fact, extract: 'א'.repeat(3000), text: 'ב'.repeat(2000) };
  const caption = telegramCaption(long);
  assert.ok(caption.length <= 1024, `אורך ${caption.length}`);
  assert.match(caption, /<a href="https:\/\/he\.wikipedia\.org/);
});

test('caption מבריח תווי HTML', () => {
  const caption = telegramCaption({ ...fact, text: 'קרב <ג> & <ד>' });
  assert.match(caption, /&lt;ג&gt; &amp; &lt;ד&gt;/);
});

test('embed של דיסקורד תקין', () => {
  const embed = discordEmbed(fact);
  assert.equal(embed.url, fact.url);
  assert.equal(embed.image.url, fact.imageUrl);
  assert.ok(embed.title.length <= 256 && embed.description.length <= 4000);
});

test('embed בלי תמונה לא מכיל image ריק', () => {
  assert.equal(discordEmbed({ ...fact, imageUrl: null }).image, undefined);
});

test('סודות לא דולפים להודעות שגיאה', () => {
  assert.equal(
    redact('https://api.telegram.org/bot123456:AAG-secret_TOKEN/sendPhoto'),
    'https://api.telegram.org/bot***/sendPhoto'
  );
  assert.equal(
    redact('https://discord.com/api/webhooks/1539160342473736192/7maT-U2fMkzr_secret'),
    'https://discord.com/api/webhooks/1539160342473736192/***'
  );
});

test('המתזמן מחשב את ההרצה הבאה', () => {
  const from = new Date('2026-08-18T09:30:00');
  assert.equal(nextRunAt('08:00', from).toISOString(), new Date('2026-08-19T08:00:00').toISOString());
  assert.equal(nextRunAt('21:15', from).toISOString(), new Date('2026-08-18T21:15:00').toISOString());
  assert.throws(() => parseTime('25:00'));
  assert.throws(() => parseTime('8am'));
});

test('השומר מדלג על ריצה מוקדמת ושולח בריצה שבזמן', () => {
  const at = (hhmm) => new Date(`2026-12-15T${hhmm}:00`);
  const grace = 5;
  const early = (hhmm) => minutesUntilSendTime('08:00', at(hhmm)) > grace;

  // התרחיש שנכשל בפועל: בשעון חורף GitHub איחר ב-6 דקות,
  // ריצת 05:00 UTC נפלה על 07:06 מקומי והחלון הישן של 55 דקות נתן לה לעבור.
  assert.equal(early('07:06'), true, 'ריצה של 07:06 חייבת לדלג');
  assert.equal(early('07:00'), true);
  assert.equal(early('07:54'), true, 'גם 6 דקות לפני הזמן עדיין מוקדם מדי');

  // הריצה שבזמן שולחת, גם עם האיחור הרגיל של GitHub
  assert.equal(early('08:00'), false);
  assert.equal(early('08:13'), false);
  assert.equal(early('08:45'), false, 'איחור גדול לא אמור לבטל שליחה');

  // דקות החסד סופגות הקדמה קטנה של השעון
  assert.equal(early('07:58'), false);

  // קיץ: 05:00 UTC = 08:00 מקומי -> שולח; 06:00 UTC = 09:00 -> כבר אחרי,
  // ולכן מה שחוסם את השנייה הוא מנעול "כבר נשלח היום" ולא השעה
  assert.equal(early('09:00'), false);
});

test('"כבר נשלח היום" נקבע לפי התאריך המקומי', () => {
  const localDay = (d) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  // שתי הריצות של אותו בוקר נופלות על אותו יום מקומי -> השנייה נחסמת
  assert.equal(localDay(new Date('2026-12-15T07:06:00')), localDay(new Date('2026-12-15T08:13:00')));
  // יום המחרת הוא יום אחר -> נשלח שוב
  assert.notEqual(localDay(new Date('2026-12-15T08:13:00')), localDay(new Date('2026-12-16T08:13:00')));
});
