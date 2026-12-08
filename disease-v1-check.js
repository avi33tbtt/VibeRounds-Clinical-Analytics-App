/*
 * disease-v1-check.js - OPTIONAL real-Postgres (PGlite) check of the V1 (text) mode of the disease analytics (task F5).
 * Not part of `npm test`.  npm install --no-save @electric-sql/pglite  &&  node disease-v1-check.js
 * Plants 4 patients with text only (no codes): one with a negated diagnosis (left out), and checks control and treatment.
 */
'use strict';
const assert=require('assert'); const {PGlite}=require('@electric-sql/pglite'); const dm=require('./disease-module');
const reEsc=s=>String(s).replace(/[.*+?^${}()|[\]\\]/g,'\\$&'); const alt=t=>t.map(reEsc).join('|');
const POS=t=>`\\m(?:${alt(t)})\\M`; const NEG=t=>`(?:\\mno\\M|\\mdenies\\M|\\mwithout\\M|negative for|ruled out|family history of)[^.;]{0,30}(?:${alt(t)})`;
const strip=x=>`regexp_replace(${x}, '<[^>]+>', ' ', 'g')`; const CT=`j->'text'->>'div', j->'code'->>'text', j->'code'->'coding'->0->>'display'`;
const TXT={dx:`lower(${strip(`concat_ws(' ', ${CT})`)})`,ob:`lower(${strip(`concat_ws(' ', ${CT}, j->>'valueString')`)})`,
 rx:`lower(${strip(`concat_ws(' ', j->'text'->>'div', j->'medicationCodeableConcept'->>'text', j->'medicationCodeableConcept'->'coding'->0->>'display', j->'medicationReference'->>'display')`)})`,
 pr:`lower(${strip(`concat_ws(' ', ${CT})`)})`,en:`lower(${strip(`concat_ws(' ', j->'text'->>'div', j->'type'->0->>'text', j->'reasonCode'->0->>'text', j->'class'->>'display')`)})`,al:`lower(${strip(`concat_ws(' ', ${CT})`)})`};
class Q{constructor(){this.params=[]}add(v,c){this.params.push(v);return `$${this.params.length}${c?'::'+c:''}`}}
const S=(name,title,sql,drill)=>drill?{name,title,sql,drill}:{name,title,sql};
(async()=>{
 const db=new PGlite();
 await db.exec(`CREATE TABLE t_p(patient_id text,gender text,birth_date date);CREATE TABLE t_dx(patient_id text,code text,code_system text,onset_date date,j jsonb);CREATE TABLE t_ob(patient_id text,code text,code_system text,value numeric,unit text,effective_date date,j jsonb);CREATE TABLE t_rx(patient_id text,code text,prescribed_date date,j jsonb);CREATE TABLE t_pr(patient_id text,code text,performed_date date,j jsonb);CREATE TABLE t_en(patient_id text,cls text,start_date date,end_date date,j jsonb);CREATE TABLE t_al(patient_id text,substance text,reaction text,severity text,j jsonb);CREATE TABLE t_im(patient_id text,code text,occurrence_date date,j jsonb);`);
 const WITH=`WITH p AS (SELECT patient_id,gender,birth_date,'{}'::jsonb AS pj FROM t_p), dx AS (SELECT patient_id,code,code_system,onset_date,j FROM t_dx), ob AS (SELECT patient_id,code,code_system,value,unit,effective_date,j FROM t_ob), rx AS (SELECT patient_id,code,prescribed_date,j FROM t_rx), pr AS (SELECT patient_id,code,performed_date,j FROM t_pr), en AS (SELECT patient_id,cls,start_date,end_date,j FROM t_en), al AS (SELECT patient_id,substance,reaction,severity,j FROM t_al), im AS (SELECT patient_id,code,occurrence_date,j FROM t_im), ref AS (SELECT DATE '2024-12-31' AS d)`;
 for(const id of ['a','b','c','x']) await db.query("INSERT INTO t_p VALUES($1,'F','1960-01-01')",[id]);
 const dx=(id,txt)=>db.query("INSERT INTO t_dx VALUES($1,NULL,NULL,NULL,$2::jsonb)",[id,JSON.stringify({code:{text:txt}})]);
 const ob=(id,txt,v)=>db.query("INSERT INTO t_ob VALUES($1,NULL,NULL,$2::numeric,'u',NULL,$3::jsonb)",[id,v,JSON.stringify({code:{text:txt}})]);
 const rx=(id,txt)=>db.query("INSERT INTO t_rx VALUES($1,NULL,NULL,$2::jsonb)",[id,JSON.stringify({medicationCodeableConcept:{text:txt}})]);
 await dx('a','Type 2 diabetes mellitus'); await dx('b','type 2 diabetes'); await dx('c','Type 2 diabetes mellitus'); await dx('x','Denies diabetes, no type 2 diabetes');
 await dx('a','Type 2 diabetes mellitus'); await dx('b','type 2 diabetes'); await dx('c','Type 2 diabetes mellitus'); await dx('x','Denies diabetes, no type 2 diabetes');
 await ob('a','HbA1c',6.4); await ob('a','Hemoglobin A1c',7.2); await ob('b','HbA1c',9.1); await ob('x','HbA1c',5.0); await ob('c','Blood pressure',130);
 await rx('a','Metformin 500 MG Oral Tablet'); await rx('b','Empagliflozin 10 mg'); await rx('c','Insulin glargine'); await rx('x','Metformin');
 const profiles=dm.loadProfiles(); const cat=[]; dm.register({def:a=>cat.push(a),S,TXT,POS,NEG},profiles);
 const run=async(id)=>{const a=cat.find(x=>x.id===id); assert.ok(a&&typeof a.v1==='function',id+' has no v1'); const out={}; for(const s of a.v1({}, {with:WITH})){const q=new Q(); out[s.name]=(await db.query(s.sql(q),q.params)).rows;} return out;};
 assert.deepStrictEqual(cat.filter(a=>typeof a.v1==='function').map(a=>a.id).sort(),['dm2_control','dm2_treatment','htn_control','htn_treatment']); console.log('  ok  V1 exists for exactly the four control and treatment analytics');
 const c=await run('dm2_control'); const g=c.at_goal[0];
 assert.strictEqual(g.cohort,3); assert.strictEqual(g.with_result,2); assert.strictEqual(g.at_goal,1); assert.strictEqual(Number(g.pct_at_goal),50); console.log('  ok  dm2_control V1: negated diagnosis left out (3 of 4), mean of all results (a 6.8 at goal, b 9.1 not), c has no result');
 const t=await run('dm2_treatment'); const by=Object.fromEntries(t.by_class.map(r=>[r.drug_class,r.patients]));
 assert.strictEqual(by.metformin,1); assert.strictEqual(by.sglt2i,1); assert.strictEqual(by.insulin,1); assert.strictEqual(by.sulfonylurea,0); console.log('  ok  dm2_treatment V1: classes found by drug name (metformin 1, sglt2i 1, insulin 1); the left-out patient\'s metformin is not counted');
 console.log('4 V1 checks passed on real Postgres (PGlite)'); process.exit(0);
})().catch(e=>{console.error(e);process.exit(1)});
