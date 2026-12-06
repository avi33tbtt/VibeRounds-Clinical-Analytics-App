'use strict';
// Reference ranges, MAIN app, tasks D1 and D2:  node --test lab-ranges-d.test.js
// D1: optional unit conversion (off by default; judging only). D2: ranges as CSV (parse, validate, round trip). No database.
const test = require('node:test'), assert = require('assert');
const LR = require('./lab-ranges'), A = require('./analytics');

test('D1: conversion is off unless asked for, and changes only the judgement', () => {
  assert.strictEqual(LR.resolveRange({ code: '2339-0', unit: 'mmol/L' }).source, 'no range');
  const r = LR.resolveRange({ code: '2339-0', unit: 'mmol/L', convert: true });
  assert.deepStrictEqual([r.source, r.unit, r.convertedFrom, r.low, r.high], ['demo default', 'mg/dL', 'mmol/L', 70, 99]);
  assert.strictEqual(LR.judge(5.0, r, 'mmol/L'), 'normal'); assert.strictEqual(LR.judge(7.0, r, 'mmol/L'), 'high'); assert.strictEqual(LR.judge(3.0, r, 'mmol/L'), 'low');
  assert.strictEqual(LR.resolveRange({ code: '4548-4', unit: 'mmol/mol', convert: true }).source, 'no range', 'no conversion for HbA1c');
  assert.strictEqual(LR.resolveRange({ code: '2339-0', unit: 'mmol/L', convert: true, useDemo: false }).source, 'no range');
});

test('D1: a reviewer range in the other unit beats a source flag, and the table is sane', () => {
  const r = LR.resolveRange({ code: '38483-4', unit: 'umol/L', convert: true, sourceFlag: 'H', reviewer: [{ code: '38483-4', unit: 'mg/dL', low: 0.6, high: 1.2 }] });
  assert.deepStrictEqual([r.source, r.convertedFrom], ['reviewer', 'umol/L']); assert.strictEqual(LR.judge(60, r, 'umol/L'), 'normal'); assert.strictEqual(LR.judge(120, r, 'umol/L'), 'high');
  for (const u of LR.UNIT_CONVERT) { assert.ok(u.factor > 0); assert.ok(Math.abs(LR.convertValue(u.code, LR.convertValue(u.code, 7, u.a, u.b), u.b, u.a) - 7) < 1e-9, u.code + ' round trip'); }
});

test('D1: the lab SQL gets converted copies of ranges only when the switch is on', () => {
  const L = [{ code: '2339-0', unit: 'mg/dL', lo: 70, hi: 99, sex: null, ageMin: null, ageMax: null }];
  const on = new A.Q(); A.EXT.labFlagCtes(on, { labLimits: L, labDemo: false, labConvert: true });
  const off = new A.Q(); A.EXT.labFlagCtes(off, { labLimits: L, labDemo: false });
  assert.ok(on.params.some(p => /range converted from mg\/dL/.test(String(p))) && !off.params.some(p => /range converted/.test(String(p))));
  assert.ok(/mmol\/L/.test(JSON.stringify(on.params)) && !/mmol\/L/.test(JSON.stringify(off.params)));
});

test('D2: CSV export parses back, and bad rows are reported by line', () => {
  const text = LR.rangesToCsv([{ code: '718-7', unit: 'g/dL', low: 12, high: 15.5, sex: 'F', ageMin: 18, ageMax: null, note: 'a, "b"' }]);
  const p = LR.parseRangesCsv(text); assert.ok(p.ok); assert.deepStrictEqual(p.rows[0].value, { code: '718-7', unit: 'g/dL', low: 12, high: 15.5, sex: 'F', ageMin: 18, ageMax: null }); assert.strictEqual(p.rows[0].note, 'a, "b"');
  const bad = LR.parseRangesCsv('code,unit,low,high\n4548-4,%,4,5.6\n4548-4,%,1,2\nx,,1,2\n2339-0,mg/dL,9,3\n');
  assert.ok(!bad.ok); assert.deepStrictEqual(bad.rows.map(r => r.ok), [true, false, false, false]); assert.ok(/duplicate of line 2/.test(bad.rows[1].errors[0]));
  for (const t of ['', 'code,unit\n1,%', 'code,low\n1,2', 'code,unit,low\n"1,%,2']) assert.ok(!LR.parseRangesCsv(t).ok);
  assert.ok(LR.rangesToCsv([{ code: 'x', unit: '%', low: 1, note: '=1+1' }]).includes("'=1+1"), 'formula-like text is neutralised on export');
});
