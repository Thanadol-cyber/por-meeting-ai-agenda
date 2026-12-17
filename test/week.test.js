import { test } from 'node:test';
import assert from 'node:assert/strict';
import { meetingWeekFor, currentMeetingWeek, cutoffFor, todayBkk, isValidWeek, thaiLongDate } from '../lib/week.js';

// เวลาไทย = UTC+7
const bkk = (s) => new Date(`${s}+07:00`);

test('ส่งวันพฤหัสเข้าเสาร์นี้', () => {
  assert.equal(meetingWeekFor(bkk('2026-12-17T10:00:00')), '2026-12-19');
});

test('ส่งศุกร์ก่อน 18:00 เข้าเสาร์นี้ หลัง 18:00 ไปเสาร์หน้า', () => {
  assert.equal(meetingWeekFor(bkk('2026-12-18T17:59:59')), '2026-12-19');
  assert.equal(meetingWeekFor(bkk('2026-12-18T18:00:00')), '2026-12-26');
});

test('ส่งวันเสาร์ (วันประชุม) ไปเสาร์หน้า', () => {
  assert.equal(meetingWeekFor(bkk('2026-12-19T09:00:00')), '2026-12-26');
});

test('ข้ามเดือนข้ามปีได้', () => {
  assert.equal(meetingWeekFor(bkk('2026-12-31T23:00:00')), '2027-01-02');
});

test('เวลา UTC ที่เป็นวันใหม่ของไทยแล้ว คิดตามเวลาไทย', () => {
  // 2026-12-18 11:30 UTC = ศุกร์ 18:30 ไทย → ปิดรับแล้ว
  assert.equal(meetingWeekFor(new Date('2026-12-18T11:30:00Z')), '2026-12-26');
  assert.equal(todayBkk(new Date('2026-12-17T18:00:00Z')), '2026-12-18');
});

test('หน้าคุณเอ็มวันเสาร์ยังเห็นวาระของวันนี้', () => {
  assert.equal(currentMeetingWeek(bkk('2026-12-19T09:00:00')), '2026-12-19');
  assert.equal(currentMeetingWeek(bkk('2026-12-18T20:00:00')), '2026-12-19');
});

test('cutoff = ศุกร์ 18:00 เวลาไทย', () => {
  assert.equal(cutoffFor('2026-12-19').toISOString(), '2026-12-18T11:00:00.000Z');
});

test('isValidWeek รับเฉพาะวันเสาร์', () => {
  assert.equal(isValidWeek('2026-12-19'), true);
  assert.equal(isValidWeek('2026-12-18'), false);
  assert.equal(isValidWeek('x'), false);
});

test('วันที่ใน prompt เป็นภาษาไทย', () => {
  assert.match(thaiLongDate('2026-12-17'), /วันพฤหัสบดีที่ 17 ธ.ค. 2569/);
});
