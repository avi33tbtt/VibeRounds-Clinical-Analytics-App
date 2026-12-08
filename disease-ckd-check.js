/*
 * disease-ckd-check.js - OPTIONAL PGlite check of the data-only profile disease-modules/ckd.json (task F4).
 * Not part of `npm test`.  npm install --no-save @electric-sql/pglite  &&  node disease-ckd-check.js
 */
'use strict';
const {PGlite}=require('@electric-sql/pglite'); const dm=require('./disease-module'); const assert=require('assert');
class Q{constructor(){this.params=[]}add(v,c){this.params.push(v);return `$${this.params.length}${c?'::'+c:''}`}}
const S=(name,title,sql,drill)=>drill?{name,title,sql,drill}:{name,title,sql};
(async()=>{const db=new PGlite();
await db.exec(`CREATE TABLE t_p(patient_id text,gender text,birth_date date);CREATE TABLE t_dx(patient_id text,code text,code_system text,onset_date date,j jsonb);CREATE TABLE t_ob(patient_id text,code text,code_system text,value numeric,unit text,effective_date date,j jsonb);CREATE TABLE t_rx(patient_id text,code text,prescribed_date date,j jsonb);CREATE TABLE t_pr(patient_id text,code text,performed_date date,j jsonb);CREATE TABLE t_en(patient_id text,cls text,start_date date,end_date date,j jsonb);CREATE TABLE t_al(patient_id text,substance text,reaction text,severity text,j jsonb);CREATE TABLE t_im(patient_id text,code text,occurrence_date date,j jsonb);`);
const WITH=`WITH p AS (SELECT patient_id,gender,birth_date,'{}'::jsonb AS pj FROM t_p), dx AS (SELECT patient_id,code,code_system,onset_date,j FROM t_dx), ob AS (SELECT patient_id,code,code_system,value,unit,effective_date,j FROM t_ob), rx AS (SELECT patient_id,code,prescribed_date,j FROM t_rx), pr AS (SELECT patient_id,code,performed_date,j FROM t_pr), en AS (SELECT patient_id,cls,start_date,end_date,j FROM t_en), al AS (SELECT patient_id,substance,reaction,severity,j FROM t_al), im AS (SELECT patient_id,code,occurrence_date,j FROM t_im), ref AS (SELECT DATE '2024-12-31' AS d)`;
for(const [id,g] of [['k1','F'],['k2','M'],['k3','F'],['x','M']]) await db.query("INSERT INTO t_p VALUES($1,$2,'1950-01-01')",[id,g]);
const dx=(i,c,d)=>db.query("INSERT INTO t_dx VALUES($1,$2,'x',$3::date,'{}')",[i,c,d]); const ob=(i,c,v,d)=>db.query("INSERT INTO t_ob VALUES($1,$2,'x',$3::numeric,'u',$4::date,'{}')",[i,c,v,d]); const rx=(i,c,d)=>db.query("INSERT INTO t_rx VALUES($1,$2,$3::date,'{}')",[i,c,d]);
await dx('k1','709044004','2020-01-01'); await dx('k2','N18.3','2021-01-01'); await dx('k3','N18.4','2025-06-01'); await dx('x','E11.9','2020-01-01');
await ob('k1','9318-7',20,'2024-05-01'); await ob('k2','9318-7',150,'2024-06-01'); await ob('k2','33914-3',25,'2024-06-01'); await rx('k2','861007','2024-01-01'); await rx('k1','314077','2023-01-01'); await rx('k1','979492','2023-02-01'); await ob('k1','2823-3',6.0,'2024-03-01');
const profiles=dm.loadProfiles(); const cat=[]; dm.register({def:a=>cat.push(a),S},profiles);
const run=async(id,m)=>{const a=cat.find(x=>x.id===id); const out={}; for(const s of a[m]({}, {with:WITH})){const q=new Q(); out[s.name]=(await db.query(s.sql(q),q.params)).rows;} return out;};
const ids=cat.filter(a=>a.id.startsWith('ckd_')).map(a=>a.id); assert.strictEqual(ids.length,7);
for(const id of ids) for(const m of ['v3','v4']) await run(id,m);   // every SQL executes
console.log('  ok  all 7 ckd analytics run in V2 and V4 without a SQL error');
let r=await run('ckd_overview','v3'); assert.strictEqual(r.denominator[0].patients,3); console.log('  ok  ckd_overview V2: 3 patients (SNOMED and N18 prefix; diabetes left out)');
r=await run('ckd_overview','v4'); assert.strictEqual(r.denominator[0].patients,2); console.log('  ok  ckd_overview V4: 2 patients (k3 diagnosed after the as-of date)');
r=await run('ckd_control','v3'); assert.deepStrictEqual([r.at_goal[0].with_result,r.at_goal[0].at_goal],[2,1]); console.log('  ok  ckd_control V2: UACR 20 at goal, 150 not (1 of 2)');
r=await run('ckd_safety','v3'); const flat=JSON.stringify(r); assert.ok(/metformin/i.test(flat)&&/Dual RAAS/i.test(flat)); console.log('  ok  ckd_safety V2: metformin with eGFR 25 and dual RAAS (k1) are flagged');
process.exit(0)})().catch(e=>{console.error(e);process.exit(1)});
