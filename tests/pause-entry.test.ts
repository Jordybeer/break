import test from 'node:test';
import assert from 'node:assert/strict';
import {pauseEntryTimes, type Log} from '../src/model';

const day = '2026-12-10';
const at = (hour: number, minute: number, second: number, millisecond = 0) =>
 new Date(2026, 11, 10, hour, minute, second, millisecond).getTime();
const old: Log = {id: 'synthetic', day, start: at(9, 32, 7, 123), end: at(9, 42, 5, 456)};

test('an unchanged pause keeps both exact stored timestamps', () => {
 assert.deepEqual(pauseEntryTimes(day, '09:32:07', '09:42:05', old),
  {start: old.start, end: old.end});
});

test('changing one time keeps the exact timestamp for the other', () => {
 assert.deepEqual(pauseEntryTimes(day, '09:32:07', '09:42:15', old),
  {start: old.start, end: at(9, 42, 15)});
 assert.deepEqual(pauseEntryTimes(day, '09:33:00', '09:42:05', old),
  {start: at(9, 33, 0), end: old.end});
});

test('moving a pause to another date retains the entered seconds', () => {
 assert.deepEqual(pauseEntryTimes('2026-12-11', '09:32:07', '09:42:05', old), {
  start: new Date(2026, 11, 11, 9, 32, 7).getTime(), end: new Date(2026, 11, 11, 9, 42, 5).getTime(),
 });
});

test('a stored pause spanning midnight keeps its original end date', () => {
 const overnight = {...old, start: at(23, 54, 7), end: new Date(2026, 11, 11, 0, 1, 3).getTime()};
 assert.deepEqual(pauseEntryTimes(day, '23:55', '00:01:03', overnight),
  {start: at(23, 55, 0), end: overnight.end});
});

test('pause entry accepts minutes and rejects malformed or out-of-range times', () => {
 assert.deepEqual(pauseEntryTimes(day, '09:32', '09:42', old),
  {start: at(9, 32, 0), end: at(9, 42, 0)});
 for (const invalid of ['', '9:32', '24:00', '09:60', '09:42:60', '09:42:05.1']) {
  assert.equal(pauseEntryTimes(day, '09:32:07', invalid, old), null, invalid);
 }
 assert.equal(pauseEntryTimes('2026-02-30', '09:32', '09:42'), null);
});
