// patient-detail.jsx — Patient drill-down page.
// Builds one member's full record (measures, care gaps, risk score, conditions,
// ED/inpatient events, labs, lever evidence, SDoH) from whatever row the user
// clicked. Facts the row already shows (RAF, suspect HCCs, ED visits, the gap
// that put them on a measure roster) are honored; everything else is filled in
// deterministically from the member ID so the page is stable across visits.

const { useState: pdUseState, useMemo: pdUseMemo } = React;

// ── Dates: the design's "today" is end of May 2025 ─────────────────────────
const PD_AS_OF = new Date(2025, 4, 27);
const PD_MON = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const pdDay = (daysAgo) => { const d = new Date(PD_AS_OF); d.setDate(d.getDate() - daysAgo); return d; };
const pdFmt = (d) => d ? `${PD_MON[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}` : '—';
const pdHash = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return Math.abs(h); };
const pdRng = (seed) => { let s = (seed % 2147483646) + 1; return () => (s = (s * 16807) % 2147483647) / 2147483647; };
const pdMoney = (n) => '$' + Math.round(n).toLocaleString();

const PD_FEMALE = new Set(['Maria','Linda','Patricia','Jennifer','Elizabeth','Barbara','Susan','Jessica','Sarah','Karen','Nancy','Lisa','Margaret','Betty','Sandra','Ashley','Kimberly','Emily','Donna','Michelle','Dorothy','Carol','Amanda','Melissa','Deborah','Stephanie','Rebecca','Laura','Helen','Sharon']);

// Condition detail by suspect-library key (`evKey`)
const PD_COND = {
  'HCC 18':  { family:'diabetes', icd:'E11.22', icdDesc:'Type 2 diabetes w/ diabetic CKD', priorIcd:'E11.9' },
  'HCC 85':  { family:'chf',      icd:'I50.32', icdDesc:'Chronic diastolic heart failure', priorIcd:'I50.9' },
  'HCC 111': { family:'copd',     icd:'J44.9',  icdDesc:'COPD, unspecified', priorIcd:'J44.1' },
  'HCC 108': { family:'vascular', icd:'I65.23', icdDesc:'Bilateral carotid stenosis', priorIcd:null },
  'HCC 138': { family:'ckd',      icd:'N18.4',  icdDesc:'CKD stage 4 (severe)', priorIcd:'N18.30' },
  'HCC 22':  { family:'obesity',  icd:'E66.01 + Z68.41', icdDesc:'Morbid obesity, BMI 40.0–44.9', priorIcd:null },
  'HCC 96':  { family:'afib',     icd:'I48.20', icdDesc:'Chronic atrial fibrillation', priorIcd:'I48.91' },
  'HCC 59':  { family:'mdd',      icd:'F33.1',  icdDesc:'Major depressive disorder, recurrent, moderate', priorIcd:'F32.9' },
};

// Inpatient diagnoses. `pqi` marks AHRQ Prevention Quality Indicator
// (ambulatory-care sensitive) admissions — the ones treated as avoidable.
const PD_IP_DX = {
  chf:      { code:'I50.33',  desc:'Acute on chronic diastolic heart failure', pqi:'PQI 08 Heart failure' },
  copd:     { code:'J44.1',   desc:'COPD with acute exacerbation',             pqi:'PQI 05 COPD or asthma (older adults)' },
  diabetes: { code:'E11.10',  desc:'Type 2 diabetes with ketoacidosis',        pqi:'PQI 01 Diabetes short-term complications' },
  uti:      { code:'N39.0',   desc:'Urinary tract infection',                  pqi:'PQI 12 Urinary tract infection' },
  sepsis:   { code:'A41.9',   desc:'Sepsis, unspecified organism',             pqi:null },
  hip:      { code:'S72.001A',desc:'Fracture of right femoral neck',           pqi:null },
  nstemi:   { code:'I21.4',   desc:'NSTEMI',                                   pqi:null },
  divert:   { code:'K57.32',  desc:'Diverticulitis of large intestine',        pqi:null },
  tka:      { code:'Z96.651', desc:'Elective total knee arthroplasty (DRG 470)', pqi:null, elective:true },
};
const PD_HOSP = ['St. Anne Medical Center','Riverside Regional','Mercy General','University Health','Lakeview Community Hospital'];
const PD_SNF  = [['Maple Grove Rehab', true], ['Harbor View Skilled Nursing', false], ['Cedar Ridge Care Center', true], ['Sunset Manor SNF', false]];

// ── Build the patient record ───────────────────────────────────────────────
window.getPatientProfile = (c, m, ctx = {}) => {
  const seed = pdHash(c.id + ':pt:' + m.id);
  const r = pdRng(seed);
  const pick = (arr) => arr[Math.floor(r() * arr.length)];
  const isMedicare = ['MSSP','BPCI'].includes(c.type);
  const qm = ctx.measure || null;                      // quality-roster measure
  const qmb = ctx.qualityRow || null;                  // quality-roster row facts

  // Demographics
  const first = (m.name || '').includes(',') ? (m.name.split(',')[1] || '').trim() : (m.name || '').split(' ')[0];
  let female = PD_FEMALE.has(first) ? true : first.length <= 2 ? r() < 0.5 : false;
  if (qm && qm.id === 'm3') female = true;
  const age = m.age || (isMedicare ? 66 + Math.floor(r() * 20) : 34 + Math.floor(r() * 30));
  const dob = new Date(PD_AS_OF.getFullYear() - age, Math.floor(r() * 12), 1 + Math.floor(r() * 27));
  if (dob > new Date(PD_AS_OF.getFullYear() - age, PD_AS_OF.getMonth(), PD_AS_OF.getDate())) dob.setFullYear(dob.getFullYear() - 1);
  const practice = m.practice || (typeof PG_NAMES !== 'undefined' ? pick(PG_NAMES)[0] : 'Riverside Medical Group');
  const pcp = m.provider || ('Dr. ' + pick(['Nguyen','Patel','Okafor','Schmidt','Rivera','Cohen','Ibrahim','Larsen','Morales','Tanaka']));
  const benefit = m.benefit || (typeof BENEFIT_CATEGORIES !== 'undefined' ? pick(BENEFIT_CATEGORIES[c.type] || ['Standard']) : 'Standard');
  const tenure = m.tenure || 6 + Math.floor(r() * 60);
  const careMgr = m.careMgr !== undefined ? m.careMgr : (r() < 0.25 && typeof CARE_MGRS !== 'undefined' ? pick(CARE_MGRS) : null);

  // ── Conditions ──────────────────────────────────────────────────────────
  const lib = hccLibraryFor(c);
  const byKey = {}; lib.forEach(h => { byKey[h.evKey] = h; });
  const suspect = new Set();
  if (ctx.hcc && byKey[ctx.hcc.evKey]) suspect.add(ctx.hcc.evKey);
  (ctx.otherHccs || []).forEach(o => { const h = lib.find(x => x.code === o.code); if (h) suspect.add(h.evKey); });
  (m.hccs || []).forEach(h => { if (byKey[h.evKey]) suspect.add(h.evKey); });

  const required = new Set();
  if (qm && ['m1','m5'].includes(qm.id) && byKey['HCC 18']) required.add('HCC 18');
  if (ctx.lever && /behavioral/i.test(ctx.lever.name) && byKey['HCC 59']) required.add('HCC 59');

  const raf = +(m.riskScore ?? m.raf ?? ((RISK_PROFILE[c.id] || {}).rafCur || 1) + (r() - 0.45) * 0.6).toFixed(2);
  (m.codedKeys || []).forEach(k => { if (byKey[k]) required.add(k); });   // inpatient-lever members carry their conditions
  const pCoded = m.codedKeys ? 0 : Math.max(0.08, Math.min(0.4, 0.18 + (raf - 1) * 0.25));
  let coded = lib.filter(h => !suspect.has(h.evKey) && (required.has(h.evKey) || r() < pCoded)).map(h => h.evKey);
  const demoMin = isMedicare ? 0.32 : 0.12, demoMax = isMedicare ? 0.62 : 0.42;
  const codedSum = () => coded.reduce((s, k) => s + byKey[k].baseRaf, 0);
  while (raf - codedSum() < demoMin) {
    const removable = coded.filter(k => !required.has(k)).sort((a, b) => byKey[b].baseRaf - byKey[a].baseRaf);
    if (!removable.length) break;
    coded = coded.filter(k => k !== removable[0]);
  }
  const has = (fam) => [...coded, ...suspect].some(k => PD_COND[k] && PD_COND[k].family === fam);
  const diabetic = has('diabetes');
  const htn = (qm && ['m2','m6'].includes(qm.id)) || has('chf') || has('ckd') || r() < (isMedicare ? 0.6 : 0.32);
  const lipid = diabetic || has('vascular') || r() < (isMedicare ? 0.55 : 0.3);

  // ── Labs & vitals (values drive conditions' EHR evidence and measures) ──
  const labs = [];
  const addLab = (group, test, unit, pts, ref, flagFn, source) => {
    labs.push({ group, test, unit, ref, source, points: pts.map(p => ({ ...p, flag: flagFn ? flagFn(p.v) : null })) });
  };
  let a1cLast = null, a1cDays = null;
  if (diabetic) {
    if (qm && qm.id === 'm1' && qmb && typeof qmb.latest === 'number') a1cLast = qmb.latest;
    else a1cLast = +(6.6 + r() * 3.6).toFixed(1);
    if (m.a1c) a1cLast = m.a1c;
    a1cDays = qmb && qmb.gap === 'lab_overdue' ? 200 + Math.floor(r() * 60) : 18 + Math.floor(r() * 70);
    const pts = [a1cDays + 270, a1cDays + 180, a1cDays + 90, a1cDays].map((d, i) => ({ d, v: +(a1cLast + (3 - i) * (r() * 0.35 - 0.1)).toFixed(1) }));
    pts[3].v = a1cLast;
    addLab('Diabetes', 'Hemoglobin A1c', '%', pts, '< 8.0 (measure target)', v => v >= 9 ? 'H!' : v >= 8 ? 'H' : null, 'Lab feed (Quest)');
    addLab('Diabetes', 'Urine albumin/creatinine', 'mg/g', [{ d: a1cDays + 5, v: Math.round(has('ckd') ? 140 + r() * 200 : 12 + r() * 60) }], '< 30', v => v >= 30 ? 'H' : null, 'Lab feed (Quest)');
  }
  let bpLast = null;
  if (htn) {
    let s, dd;
    if (qm && qm.id === 'm2' && qmb && /\//.test(qmb.latestLabel || '')) [s, dd] = qmb.latestLabel.split('/').map(Number);
    else { s = 124 + Math.floor(r() * 34); dd = 74 + Math.floor(r() * 18); }
    bpLast = { s, d: dd };
    const pts = [140, 75, 22].map((d, i) => i === 2 ? { d, v: `${s}/${dd}`, s, dd } : (() => { const ss = s + Math.round((r() - 0.4) * 14), d2 = dd + Math.round((r() - 0.4) * 8); return { d, v: `${ss}/${d2}`, s: ss, dd: d2 }; })());
    labs.push({ group:'Vitals', test:'Blood pressure', unit:'mmHg', ref:'< 140/90', source:'EHR vitals', points: pts.map(p => ({ d: p.d, v: p.v, flag: (p.s >= 140 || p.dd >= 90) ? 'H' : null })) });
  }
  if (lipid) {
    const ldl = Math.round(78 + r() * 90);
    addLab('Cardiometabolic', 'LDL cholesterol', 'mg/dL', [{ d: 220, v: ldl + Math.round(r() * 15) }, { d: 48, v: ldl }], '< 100', v => v >= 130 ? 'H' : null, 'Lab feed (LabCorp)');
  }
  const ckd = has('ckd');
  const egfr1 = ckd ? 17 + Math.floor(r() * 11) : 62 + Math.floor(r() * 32);
  const egfr2 = ckd ? 17 + Math.floor(r() * 11) : egfr1 + Math.round((r() - 0.5) * 8);
  addLab('Renal', 'eGFR', 'mL/min/1.73m²', [{ d: 150, v: egfr1 }, { d: 41, v: egfr2 }], '≥ 60', v => v < 30 ? 'L!' : v < 60 ? 'L' : null, 'Lab feed (Quest)');
  const bmi = has('obesity') ? +(40.2 + r() * 4.5).toFixed(1) : +(22 + r() * 13).toFixed(1);
  addLab('Vitals', 'BMI', 'kg/m²', [{ d: 22, v: bmi }], '18.5–29.9', v => v >= 40 ? 'H!' : v >= 30 ? 'H' : null, 'EHR vitals');
  const mdd = has('mdd');
  const phq = mdd ? 15 + Math.floor(r() * 5) : Math.floor(r() * 5);
  const phqDays = mdd ? 30 + Math.floor(r() * 60) : (r() < 0.5 ? 120 + Math.floor(r() * 200) : 420);
  if (phqDays < 365) addLab('Behavioral', 'PHQ-9', 'score', [{ d: phqDays, v: phq }], '< 10', v => v >= 15 ? 'H!' : v >= 10 ? 'H' : null, 'EHR screening');
  const ef = has('chf') ? 30 + Math.floor(r() * 9) : null;
  if (ef) addLab('Cardiac', 'Echo ejection fraction', '%', [{ d: 160, v: ef }], '≥ 50', v => v < 40 ? 'L!' : v < 50 ? 'L' : null, 'Echo report (EHR)');
  const fev = has('copd') ? +(0.55 + r() * 0.12).toFixed(2) : null;
  if (fev) addLab('Pulmonary', 'Spirometry FEV1/FVC', 'ratio', [{ d: 190, v: fev }], '≥ 0.70', v => v < 0.7 ? 'L' : null, 'PFT report (EHR)');

  // ── Condition rows with claims vs EHR evidence ───────────────────────────
  const ehrFinding = (k) => ({
    diabetes: a1cLast != null ? `A1c ${a1cLast}% · albuminuria on UACR` : 'Diabetes on problem list',
    chf:      `Echo EF ${ef}% · on furosemide + lisinopril`,
    copd:     `FEV1/FVC ${fev} · on tiotropium`,
    vascular: 'Carotid duplex: 60–69% stenosis bilaterally',
    ckd:      `eGFR ${egfr1} and ${egfr2}, ≥ 90 days apart`,
    obesity:  `BMI ${bmi} at last visit`,
    afib:     'EKG: atrial fibrillation · on apixaban',
    mdd:      `PHQ-9 ${phq} · sertraline > 90 days`,
  })[PD_COND[k].family];
  const conditions = [];
  lib.forEach(h => {
    const k = h.evKey, isCoded = coded.includes(k), isSus = suspect.has(k);
    if (!isCoded && !isSus) return;
    const cd = PD_COND[k];
    const claimDays = isCoded ? 15 + Math.floor(r() * 120) : null;
    const priorDays = 150 + Math.floor(r() * 190);
    conditions.push({
      key: k, code: h.code, v24: h.v24, name: h.name, coef: h.baseRaf, family: cd.family,
      status: isCoded ? 'coded' : (cd.priorIcd ? 'recapture' : 'suspect'),
      icd: cd.icd, icdDesc: cd.icdDesc,
      claims: isCoded
        ? { date: pdDay(claimDays), text: `${cd.icd} on office visit claim (99214)` }
        : cd.priorIcd ? { date: pdDay(priorDays + 140), text: `${cd.priorIcd} on 2024 claim — not yet coded in 2025` } : null,
      ehr: { date: pdDay(isCoded ? claimDays : 20 + Math.floor(r() * 90)), text: ehrFinding(k), src: isCoded ? 'Progress note' : 'Lab / problem list' },
    });
  });
  if (htn) conditions.push({ key:'htn', code:'—', name:'Essential hypertension', coef:null, family:'htn', status:'nonhcc', icd:'I10', icdDesc:'Essential hypertension',
    claims:{ date: pdDay(30 + Math.floor(r() * 80)), text:'I10 on office visit claim' }, ehr:{ date: pdDay(22), text: bpLast ? `BP ${bpLast.s}/${bpLast.d}` : 'On problem list', src:'EHR vitals' } });
  if (lipid) conditions.push({ key:'lipid', code:'—', name:'Hyperlipidemia', coef:null, family:'lipid', status:'nonhcc', icd:'E78.5', icdDesc:'Hyperlipidemia, unspecified',
    claims:{ date: pdDay(60 + Math.floor(r() * 100)), text:'E78.5 on office visit claim' }, ehr:{ date: pdDay(48), text:'On atorvastatin 40 mg', src:'Medication list' } });

  // ── Risk score breakdown ─────────────────────────────────────────────────
  const codedRows = conditions.filter(x => x.status === 'coded');
  const cSum = codedRows.reduce((s, x) => s + x.coef, 0);
  const demographic = +Math.max(0.1, Math.min(demoMax, raf - cSum)).toFixed(3);
  const otherCoded = +Math.max(0, raf - cSum - demographic).toFixed(3);
  const susRows = conditions.filter(x => x.status === 'recapture' || x.status === 'suspect');
  const potential = +susRows.reduce((s, x) => s + x.coef, 0).toFixed(3);
  const priorRaf = +(m.priorRaf ?? (raf + (r() - 0.35) * 0.3)).toFixed(2);
  const lostPrior = +conditions.filter(x => x.status === 'recapture').reduce((s, x) => s + x.coef, 0).toFixed(3);
  const capPM = (typeof CAPITATION !== 'undefined' && CAPITATION[c.id]) || 145;

  // ── ED & inpatient events (trailing 12 months) ───────────────────────────
  const events = [];
  let ev = null;
  if (ctx.lever && window.getMemberEvidence && m.flags) ev = window.getMemberEvidence(c, ctx.lever, m);
  const EC = window.ED_CLASS || {};
  const EDX = window.ED_DX || [];
  if (ev) {
    ev.visits.forEach(v => events.push({ type:'ED', date: pdDay(v.daysAgo), days: v.daysAgo, facility: v.site, dx: `${v.dx.code} ${v.dx.desc}`,
      avoidable: EC[v.cls]?.avoidable, why: EC[v.cls]?.label, afterHours: v.afterHours, allowed: v.allowed, dispo: v.dispo, claim: v.id }));
  } else {
    let nEd = Math.floor(r() * (raf > 1.3 ? 4 : 2.6));
    if (qm && qm.id === 'm8' && qmb && typeof qmb.latest === 'number') nEd = qmb.latest;
    for (let i = 0; i < nEd; i++) {
      const avoid = r() < 0.55;
      const pool = EDX.filter(d => (EC[d.cls]?.avoidable) === avoid);
      const dx = pool.length ? pool[Math.floor(r() * pool.length)] : { code:'R10.9', desc:'Abdominal pain', cls:'pct' };
      const days = 8 + Math.floor(r() * 350), hour = Math.floor(r() * 24);
      events.push({ type:'ED', date: pdDay(days), days, facility: pick(PD_HOSP) + ' — ED', dx: `${dx.code} ${dx.desc}`,
        avoidable: !!EC[dx.cls]?.avoidable, why: EC[dx.cls]?.label || '', afterHours: hour >= 18 || hour < 8,
        allowed: 420 + Math.floor(r() * 5) * 260 + (avoid ? 0 : 900), dispo: 'Discharged home', claim: 'CLM' + (700000 + Math.floor(r() * 299999)) });
    }
  }
  // Inpatient
  const ipFams = ['chf','copd','diabetes'].filter(f => has(f));
  let nIp = raf > 1.4 ? (r() < 0.55 ? 1 : 0) + (r() < 0.3 ? 1 : 0) : (r() < 0.15 ? 1 : 0);
  const wantReadmit = (ctx.lever && /readmission/i.test(ctx.lever.name)) || (qm && qm.id === 'm7');
  if (wantReadmit) nIp = Math.max(nIp, 2);
  if (c.type === 'Bundled') nIp = Math.max(nIp, 1);
  const stays = [];
  for (let i = 0; i < nIp; i++) {
    let key;
    if (c.type === 'Bundled' && i === 0) key = 'tka';
    else if (ipFams.length && r() < 0.65) key = pick(ipFams);
    else key = pick(['uti','sepsis','hip','nstemi','divert']);
    const dx = PD_IP_DX[key];
    const los = dx.elective ? 2 + Math.floor(r() * 2) : 2 + Math.floor(r() * 6);
    let days;
    if (i === 0) days = 40 + Math.floor(r() * 250);
    else if (wantReadmit && i === 1) days = Math.max(3, stays[0].days - stays[0].los - (6 + Math.floor(r() * 20)));
    else days = Math.max(3, stays[i - 1].days - stays[i - 1].los - (40 + Math.floor(r() * 80)));
    const toSnf = (age >= 75 || dx.elective || key === 'hip') && r() < 0.6;
    const snf = toSnf ? pick(PD_SNF) : null;
    stays.push({ key, dx, los, days, snf, snfDays: snf ? 12 + Math.floor(r() * 22) : 0 });
  }
  stays.sort((a, b) => b.days - a.days);  // oldest first
  stays.forEach((s, i) => {
    const prev = stays[i - 1];
    const readmit = prev ? (prev.days - prev.los) - s.days <= 30 && (prev.days - prev.los) - s.days >= 0 : false;
    events.push({ type:'IP', date: pdDay(s.days), days: s.days, facility: pick(PD_HOSP), dx: `${s.dx.code} ${s.dx.desc}`,
      avoidable: !!s.dx.pqi, why: s.dx.pqi || (s.dx.elective ? 'Elective / planned' : 'Not ambulatory-care sensitive'),
      readmit, readmitOf: readmit ? pdFmt(pdDay(prev.days - prev.los)) : null,
      los: s.los, dischargeTo: s.snf ? `SNF — ${s.snf[0]}` : (s.los > 4 ? 'Home with home health' : 'Home'), snf: s.snf, snfDays: s.snfDays,
      allowed: (s.dx.elective ? 24000 : 9500) + s.los * (1800 + Math.floor(r() * 900)), claim: 'CLM' + (500000 + Math.floor(r() * 199999)) });
  });
  // Inpatient-lever members: use the exact stays and ED visits that put them
  // on the lever list (stays go back to Jan 2024 for readmission history).
  if (m.ipProfile) {
    events.length = 0;
    (m.edVisits || []).forEach(v => {
      const cl = EC[v.cls] || {};
      events.push({ type:'ED', date: pdDay(v.days), days: v.days, facility: pick(PD_HOSP) + ' — ED', dx: `${v.code} ${v.desc}`,
        avoidable: !!cl.avoidable, why: (cl.label || '') + (v.forCondition ? ` · ${v.forCondition} warning sign` : ''), afterHours: false,
        allowed: 640 + Math.floor(r() * 1200), dispo: 'Discharged home' });
    });
    (m.stays || []).forEach(s => events.push({ type:'IP', date: pdDay(s.admitDays), days: s.admitDays, facility: s.facility, dx: `${s.dx.code} ${s.dx.desc}`,
      avoidable: !!s.dx.pqi, why: s.dx.pqi || (s.dx.planned ? 'Planned / elective' : 'Not ambulatory-care sensitive'),
      readmit: s.readmit, readmitOf: s.readmit ? pdFmt(pdDay(s.readmitOf)) : null, los: s.los,
      dischargeTo: s.snf ? `SNF — ${s.snf[0]}` : (s.dispo === 'hh' ? 'Home with home health' : 'Home'), snf: s.snf, snfDays: s.snfDays,
      allowed: s.allowed, claim: s.claim, expected: s.expected, follow: m.window30 && m.window30.stay === s ? m.window30 : null }));
  }
  events.sort((a, b) => a.days - b.days);
  const edEvents = events.filter(e => e.type === 'ED'), ipEvents = events.filter(e => e.type === 'IP');

  // ── Quality measures ─────────────────────────────────────────────────────
  const QM = (window.MEASURES || []);
  const gapDef = (id, kind) => { const mm = QM.find(x => x.id === id); return mm && (mm.gaps.find(g => g.kind === kind) || mm.gaps[0]); };
  const cms = getMeasures(c.id);
  const mName = id => (cms.find(x => x.id === id) || {}).name || id;
  const measures = [];
  const pushM = (id, eligible, met, latest, latestDate, kind, note) => {
    if (!eligible) return;
    const g = met ? null : gapDef(id, kind);
    measures.push({ id, name: mName(id), met, latest, latestDate, gap: g, note });
  };
  if (diabetic) {
    let kind = a1cLast >= 9 ? 'intensify' : a1cDays > 180 ? 'lab_overdue' : 'lab_due';
    if (qm && qm.id === 'm1' && qmb) kind = qmb.gap;
    pushM('m1', true, qm && qm.id === 'm1' ? false : a1cLast < 8 && a1cDays <= 180, `A1c ${a1cLast}%`, pdDay(a1cDays), kind);
  }
  if (htn) {
    const met = bpLast.s < 140 && bpLast.d < 90 && !(qm && qm.id === 'm2');
    pushM('m2', true, met, `BP ${bpLast.s}/${bpLast.d}`, pdDay(22), qm && qm.id === 'm2' && qmb ? qmb.gap : (bpLast.s < 150 ? 'remeasure' : 'titration'));
  }
  const monthsAgoFromRow = (id) => (qm && qm.id === id && qmb && /mo ago/.test(qmb.latestLabel || '')) ? parseInt(qmb.latestLabel) : null;
  if ((female && age >= 50 && age <= 74) || (qm && qm.id === 'm3')) {
    const mo = monthsAgoFromRow('m3') ?? (r() < 0.65 ? 6 + Math.floor(r() * 18) : 28 + Math.floor(r() * 20));
    pushM('m3', true, mo <= 27 && !(qm && qm.id === 'm3'), `Mammogram ${mo} mo ago`, pdDay(mo * 30), qm && qm.id === 'm3' && qmb ? qmb.gap : 'order_due');
  }
  if ((age >= 45 && age <= 75) || (qm && qm.id === 'm4')) {
    const mo = monthsAgoFromRow('m4') ?? (r() < 0.55 ? 3 + Math.floor(r() * 9) : 14 + Math.floor(r() * 30));
    pushM('m4', true, mo <= 12 && !(qm && qm.id === 'm4'), `FIT ${mo} mo ago`, pdDay(mo * 30), qm && qm.id === 'm4' && qmb ? qmb.gap : 'fit_eligible');
  }
  if (diabetic) {
    const mo = monthsAgoFromRow('m5') ?? (r() < 0.6 ? 2 + Math.floor(r() * 9) : 13 + Math.floor(r() * 14));
    pushM('m5', true, mo <= 12 && !(qm && qm.id === 'm5'), `Retinal exam ${mo} mo ago`, pdDay(mo * 30), qm && qm.id === 'm5' && qmb ? qmb.gap : 'retinal_due');
  }
  if (diabetic || htn || lipid) {
    const pdc = (qm && qm.id === 'm6' && qmb && typeof qmb.latest === 'number') ? qmb.latest : (m.pdc ?? Math.round(62 + r() * 36));
    pushM('m6', true, pdc >= 80 && !(qm && qm.id === 'm6'), `PDC ${pdc}%`, pdDay(10), qm && qm.id === 'm6' && qmb ? qmb.gap : (pdc < 70 ? 'pdc_low' : 'gap_in_fill'));
  }
  if (ipEvents.length) {
    const nRe = ipEvents.filter(e => e.readmit).length;
    pushM('m7', true, nRe === 0, `${ipEvents.length} stay${ipEvents.length > 1 ? 's' : ''} · ${nRe} readmission${nRe === 1 ? '' : 's'}`, ipEvents[0].date, 'tcm_visit');
  }
  {
    const nA = edEvents.filter(e => e.avoidable).length;
    measures.push({ id:'m8', name: mName('m8'), met: null, latest: `${edEvents.length} ED visit${edEvents.length === 1 ? '' : 's'} (${nA} avoidable)`,
      latestDate: edEvents[0]?.date || null, gap: nA >= 1 ? gapDef('m8', edEvents.length >= 3 ? 'super_user' : 'low_acuity') : null,
      note: 'Population rate measure — member contributes visits to the panel rate.' });
  }
  // Other preventive gaps (not contract measures)
  const otherGaps = [];
  if (r() < 0.45) otherGaps.push({ name:'Annual wellness visit', detail:`Last AWV ${pdFmt(pdDay(400 + Math.floor(r() * 200)))}`, action:'Schedule AWV', owner:'MA team' });
  if (!mdd && phqDays >= 365) otherGaps.push({ name:'Depression screening', detail:'No PHQ-2/9 in 12 months', action:'Screen at next visit', owner:'PCP' });

  // ── Operational lever evidence ───────────────────────────────────────────
  const levers = [];
  const addLever = (name, category, items, primary, criteria) => levers.push({ name, category, items, primary, criteria });
  if (ctx.lever && ev) {
    addLever(ctx.lever.name, ctx.lever.category || 'Operational lever', [], true,
      ev.criteria.map(cr => ({ name: cr.def.name, rule: cr.def.rule, evidence: cr.evidence })));
  }
  if (ctx.lever && m.ipProfile) {
    const crit = [];
    if (ctx.ip === 'readmit') {
      const w = m.window30;
      if (w) crit.push({ name:'In 30-day window', rule:'Discharged in the last 30 days',
        evidence: `Discharged ${pdFmt(pdDay(w.since))} (${w.stay.dx.desc}) · window closes in ${w.closesIn} days · LACE ${w.lace} → ${w.dueBy}-day follow-up ` +
          (w.status === 'done' ? `completed ${w.doneDate}` : w.status === 'overdue' ? `overdue by ${-w.dueIn} days` : `due in ${w.dueIn} days`) });
      if (m.readmits >= 2) crit.push({ name:'Repeat readmitter', rule:'≥ 2 readmissions in 2024–2025 and member O/E > 1',
        evidence: `${m.readmitsPY} readmission${m.readmitsPY === 1 ? '' : 's'} in 2024, ${m.readmitsCY} in 2025 · O/E ${m.oe != null ? m.oe.toFixed(2) : '—'} (${m.observed} observed ÷ ${m.expected.toFixed(2)} expected)` });
      if (m.risk) crit.push({ name:`Readmission risk at discharge: ${m.risk.cat}`, rule: m.risk.model === 'HOSPITAL' ? 'HOSPITAL score (discharge labs available): ≥ 7 High · 5–6 Intermediate · ≤ 4 Low' : 'LACE (claims only — no discharge labs): ≥ 10 High · 5–9 Intermediate · ≤ 4 Low',
        evidence: m.risk.comps ? `HOSPITAL ${m.risk.score} = ` + m.risk.comps.map(x => `${x[0]} ${x[2]} (+${x[1]})`).join(' · ') : `LACE ${m.risk.score}` });
      if (m.gaps && m.gaps.length) crit.push({ name:`Open, fixable gaps · priority ${m.priority}`, rule:`Priority = risk points (${m.riskPts}) + gap weights`,
        evidence: m.gaps.map(g => `${g.label} → ${g.action} (+${g.weight})`).join(' · ') });
      addLever(ctx.lever.name, 'Inpatient', m.stays.filter(s => s.isIndex).map(s =>
        `Index stay discharged ${pdFmt(pdDay(s.dcDays))} · ${s.dx.desc} · expected readmission risk ${Math.round(s.expected * 100)}% · ${s.followedByReadmit ? 'readmitted within 30 days' : 'no readmission'}`), true, crit);
    } else {
      if (m.pqi12.length) crit.push({ name:'Had PQI admission', rule:'≥ 1 AHRQ PQI stay in the last 12 months', evidence: m.pqi12.map(s => `${pdFmt(pdDay(s.admitDays))} — ${s.dx.pqi}`).join('; ') });
      if (m.warnings.length) crit.push({ name:'At risk — no admission', rule:'Heart failure, COPD or diabetes + a warning sign',
        evidence: [m.warnings.includes('ed') ? 'ED visit for the condition in the last 6 months' : null, m.warnings.includes('refill') ? `medication refill gap (PDC ${m.pdc}%)` : null, m.warnings.includes('a1c') ? `A1c ${m.a1c}%` : null].filter(Boolean).join(' · ') });
      addLever(ctx.lever.name, 'Inpatient', [], true, crit);
    }
  }
  const avoidEd = edEvents.filter(e => e.avoidable);
  if (avoidEd.length && !(ctx.lever && ctx.lever.name === 'Divert non-emergent ED visits'))
    addLever('Divert non-emergent ED visits', 'Outpatient', avoidEd.map(e => `${pdFmt(e.date)} · ${e.facility} · ${e.dx} — ${e.why}${e.afterHours ? ' · after hours' : ''}`));
  const readm = ipEvents.filter(e => e.readmit);
  const recentDc = ipEvents.filter(e => e.days - e.los <= 30);
  if ((readm.length || recentDc.length) && !(ctx.lever && ctx.lever.name === 'Curb 30-day readmissions'))
    addLever('Curb 30-day readmissions', 'Inpatient', [
      ...readm.map(e => `${pdFmt(e.date)} readmission (${e.dx}) within 30 days of discharge on ${e.readmitOf}`),
      ...recentDc.filter(e => !e.readmit).map(e => `Discharged ${pdFmt(pdDay(e.days - e.los))} — inside the 30-day readmission window`),
    ]);
  const avoidIp = ipEvents.filter(e => e.avoidable);
  if (avoidIp.length && !(ctx.lever && ctx.lever.name === 'Reduce avoidable admissions'))
    addLever('Reduce avoidable admissions', 'Inpatient', avoidIp.map(e => `${pdFmt(e.date)} · ${e.dx} — ${e.why}`));
  const longLos = ipEvents.filter(e => e.los >= 6);
  if (longLos.length && !(ctx.lever && ctx.lever.name === 'Shorten length of stay'))
    addLever('Shorten length of stay', 'Inpatient', longLos.map(e => `${pdFmt(e.date)} · ${e.los}-day stay at ${e.facility} (${e.dx})`));
  const snfStays = ipEvents.filter(e => e.snf);
  if (snfStays.some(e => e.snfDays >= 20) && !(ctx.lever && ctx.lever.name === 'Reduce SNF length of stay'))
    addLever('Reduce SNF length of stay', 'Post-Acute Care', snfStays.filter(e => e.snfDays >= 20).map(e => `${e.snfDays} SNF days at ${e.snf[0]} after ${pdFmt(e.date)} admission`));
  if (snfStays.some(e => !e.snf[1]) && !(ctx.lever && ctx.lever.name === 'Steer to preferred SNFs'))
    addLever('Steer to preferred SNFs', 'Post-Acute Care', snfStays.filter(e => !e.snf[1]).map(e => `Discharged to ${e.snf[0]} (non-preferred network SNF)`));
  if (mdd && !(ctx.lever && /behavioral/i.test(ctx.lever.name)))
    addLever('Expand behavioral health access', 'Professional', [`PHQ-9 ${phq} on ${pdFmt(pdDay(phqDays))}`, 'No behavioral health visit in the past 6 months']);
  if (lipid && r() < 0.3)
    addLever('Generic substitution', 'Pharmacy', ['Brand Crestor filled ×3 in 6 months — generic rosuvastatin available']);

  // ── SDoH ─────────────────────────────────────────────────────────────────
  let sdoh = [];
  if (ev && ev.sdoh.length) sdoh = ev.sdoh.map(s => ({ ...s, asOf: s.asOf }));
  else if (m.ipProfile && m.sdoh) sdoh = m.sdoh;
  else {
    const cat = window.SDOH_CATALOG || [];
    const n = avoidEd.length >= 2 ? 1 + Math.floor(r() * 2) : (r() < 0.35 ? 1 : 0);
    for (let i = 0; i < n * 3 && sdoh.length < n && cat.length; i++) {
      const f = cat[Math.floor(r() * cat.length)];
      if (!sdoh.find(x => x.id === f.id)) sdoh.push({ ...f, asOf: pdFmt(pdDay(20 + Math.floor(r() * 250))) });
    }
  }

  return {
    id: m.id, name: m.name, age, female, dob, practice, pcp, benefit, tenure, careMgr,
    contract: c, model: hccModelLabel(c),
    raf, priorRaf, demographic, otherCoded, potential, lostPrior, capPM,
    conditions, measures, otherGaps, labs, events, edEvents, ipEvents, levers, sdoh,
    ipHistory: !!m.ipProfile, oe: m.ipProfile ? m.oe : null,
  };
};

// ── Small link button used by every member list ────────────────────────────
const PatientLink = ({ c, m, ctx, children, style }) => {
  if (!window.__openPatient) return <span style={style}>{children}</span>;
  return (
    <button type="button" title="Open patient page"
      onClick={e => { e.stopPropagation(); window.__openPatient(c, m, ctx); }}
      style={{ background:'none', border:'none', padding:0, font:'inherit', color:'#1d4ed8', cursor:'pointer', textAlign:'left', textDecoration:'underline', textDecorationColor:'#93c5fd', textUnderlineOffset:2, maxWidth:'100%', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap', ...style }}>
      {children}
    </button>
  );
};
window.PatientLink = PatientLink;

// ── Page ───────────────────────────────────────────────────────────────────
const PD_STATUS = {
  coded:     { label:'Coded 2025',              bg:'#dcfce7', color:'#065f46' },
  recapture: { label:'Not recaptured in 2025',  bg:'#fef3c7', color:'#92400e' },
  suspect:   { label:'Suspect — never coded',   bg:'#ede9fe', color:'#5b21b6' },
  nonhcc:    { label:'Coded · no HCC',          bg:'#f1f5f9', color:'#475569' },
};
const pdChip = (label, bg, color) => <span style={{ display:'inline-block', background:bg, color, fontSize:10.5, fontWeight:700, padding:'2px 8px', borderRadius:10, whiteSpace:'nowrap' }}>{label}</span>;

const PdCard = ({ title, sub, right, children, T, pad = 18 }) => (
  <section style={{ background:T.cardBg, borderRadius:12, boxShadow:'0 1px 4px rgba(0,0,0,0.07)', padding:pad, minWidth:0 }}>
    <div style={{ display:'flex', justifyContent:'space-between', alignItems:'flex-start', gap:12, marginBottom:12 }}>
      <div>
        <h3 style={{ fontSize:13, fontWeight:700, color:T.text, textTransform:'uppercase', letterSpacing:0.5 }}>{title}</h3>
        {sub && <div style={{ fontSize:11.5, color:T.muted, marginTop:3 }}>{sub}</div>}
      </div>
      {right}
    </div>
    {children}
  </section>
);
const PdTh = ({ cols, heads, T }) => (
  <div style={{ display:'grid', gridTemplateColumns:cols, columnGap:10, padding:'7px 0', borderBottom:`1px solid ${T.border}`, fontSize:10, fontWeight:700, color:T.faint, textTransform:'uppercase', letterSpacing:0.5 }}>
    {heads.map((h, i) => <div key={i}>{h}</div>)}
  </div>
);
const flagStyle = f => !f ? null : f.endsWith('!') ? { color:'#b91c1c', fontWeight:800 } : { color:'#c2410c', fontWeight:700 };

const PatientPage = ({ c, m, ctx, T, onBack, backLabel }) => {
  const p = pdUseMemo(() => window.getPatientProfile(c, m, ctx), [c.id, m.id, ctx && ctx.source]);
  const [evFilter, setEvFilter] = pdUseState('all');
  const openGaps = p.measures.filter(x => x.met === false);
  const susCount = p.conditions.filter(x => x.status === 'recapture' || x.status === 'suspect').length;
  const avoidCount = p.events.filter(e => e.avoidable).length;
  const shownEvents = p.events.filter(e => evFilter === 'all' || (evFilter === 'avoidable' ? e.avoidable : evFilter === 'readmit' ? e.readmit : e.type === evFilter));
  const rafDelta = +(p.raf - p.priorRaf).toFixed(2);

  const ctxText = !ctx ? null
    : ctx.source === 'hcc' ? `Opened from HCC suspects: ${ctx.hcc.code} ${ctx.hcc.name}`
    : ctx.source === 'lever' ? `Opened from operational lever: ${ctx.lever.name}`
    : ctx.source === 'quality' ? `Opened from quality roster: ${ctx.measure.name}`
    : ctx.source === 'risk' ? 'Opened from Risk Adjustment member list'
    : 'Opened from Member Panel';

  const stat = (label, value, sub, color) => (
    <div style={{ background:T.bg, borderRadius:9, padding:'10px 12px', minWidth:0 }}>
      <div style={{ fontSize:10, color:T.faint, fontWeight:700, textTransform:'uppercase', letterSpacing:0.5 }}>{label}</div>
      <div style={{ fontSize:20, fontWeight:700, color: color || T.text, marginTop:2 }}>{value}</div>
      {sub && <div style={{ fontSize:11, color:T.muted, marginTop:1 }}>{sub}</div>}
    </div>
  );

  return (
    <div className="fade-in" style={{ flex:1, overflow:'auto', padding:22, display:'flex', flexDirection:'column', gap:14 }}>
      {/* Header */}
      <section style={{ background:T.cardBg, borderRadius:12, boxShadow:'0 1px 4px rgba(0,0,0,0.07)', padding:'18px 22px' }}>
        <div style={{ display:'flex', justifyContent:'space-between', gap:20, flexWrap:'wrap' }}>
          <div style={{ minWidth:260 }}>
            <button type="button" onClick={onBack} style={{ background:'none', border:'none', padding:0, color:T.accent, fontSize:12, fontWeight:600, cursor:'pointer', fontFamily:'inherit' }}>← Back to {backLabel}</button>
            <h1 style={{ fontSize:22, fontWeight:700, color:T.text, marginTop:6 }}>{p.name}</h1>
            <div style={{ fontSize:12.5, color:T.muted, marginTop:4 }}>
              {p.id} · {p.female ? 'F' : 'M'} · {p.age} yrs (DOB {pdFmt(p.dob)}) · {p.benefit}
            </div>
            <div style={{ fontSize:12.5, color:T.muted, marginTop:3 }}>
              PCP {p.pcp}, {p.practice} · attributed {p.tenure} mo · {p.careMgr ? `Care manager: ${p.careMgr}` : 'No care manager assigned'}
            </div>
            <div style={{ fontSize:11.5, color:T.faint, marginTop:3 }}>{c.name} · data through May 2025</div>
          </div>
          <div style={{ display:'grid', gridTemplateColumns:'repeat(4, minmax(110px,1fr))', gap:8, flex:1, maxWidth:620 }}>
            {stat('Risk score', p.raf.toFixed(2), `${rafDelta >= 0 ? '+' : ''}${rafDelta.toFixed(2)} vs prior ${p.priorRaf.toFixed(2)}`, rafDelta < 0 ? '#b91c1c' : T.text)}
            {stat('Open care gaps', openGaps.length + p.otherGaps.length, `${openGaps.length} in contract measures`, openGaps.length ? '#b45309' : T.text)}
            {stat('Suspect HCCs', susCount, susCount ? `+${p.potential.toFixed(3)} RAF if confirmed` : 'None open', susCount ? '#6d28d9' : T.text)}
            {stat('Avoidable events', avoidCount, `${p.edEvents.length} ED · ${p.ipEvents.length} inpatient (12 mo)`, avoidCount ? '#b91c1c' : T.text)}
          </div>
        </div>
        {ctxText && <div style={{ marginTop:12, fontSize:12, color:'#1e40af', background:'#eff6ff', border:'1px solid #bfdbfe', borderRadius:7, padding:'7px 12px' }}>{ctxText}</div>}
      </section>

      <div style={{ display:'grid', gridTemplateColumns:'minmax(0,1.5fr) minmax(0,1fr)', gap:14 }}>
        {/* Measures & gaps */}
        <PdCard T={T} title="Quality measures & care gaps" sub="Contract measures this member is in, with the reading that decides each one.">
          <PdTh T={T} cols="minmax(140px,1.4fr) 92px minmax(120px,1.2fr) minmax(150px,1.6fr)" heads={['Measure','Status','Latest','Gap · next action']} />
          {p.measures.map(x => (
            <div key={x.id} style={{ display:'grid', gridTemplateColumns:'minmax(140px,1.4fr) 92px minmax(120px,1.2fr) minmax(150px,1.6fr)', columnGap:10, padding:'9px 0', borderBottom:'1px solid #f1f5f9', alignItems:'start', fontSize:12 }}>
              <div style={{ fontWeight:600, color:T.text }}>{x.name}</div>
              <div>{x.met === true ? pdChip('Met', '#dcfce7', '#065f46') : x.met === false ? pdChip('Open gap', '#fee2e2', '#991b1b') : pdChip('Contributes', '#f1f5f9', '#475569')}</div>
              <div style={{ color:T.text }}>{x.latest}<div style={{ fontSize:10.5, color:T.faint }}>{x.latestDate ? pdFmt(x.latestDate) : ''}</div></div>
              <div style={{ color:T.muted }}>{x.gap ? <><span style={{ color:T.text }}>{x.gap.label}</span><div style={{ fontSize:11 }}>{x.gap.action} · {x.gap.owner}</div></> : (x.note || '—')}</div>
            </div>
          ))}
          {p.otherGaps.length > 0 && <>
            <div style={{ fontSize:10, fontWeight:700, color:T.faint, textTransform:'uppercase', letterSpacing:0.5, margin:'12px 0 4px' }}>Other preventive gaps (not contract measures)</div>
            {p.otherGaps.map((g, i) => (
              <div key={i} style={{ display:'flex', justifyContent:'space-between', gap:10, fontSize:12, padding:'6px 0', borderBottom:'1px solid #f1f5f9' }}>
                <span style={{ color:T.text, fontWeight:600 }}>{g.name} <span style={{ color:T.muted, fontWeight:400 }}>· {g.detail}</span></span>
                <span style={{ color:T.muted }}>{g.action} · {g.owner}</span>
              </div>
            ))}
          </>}
        </PdCard>

        {/* Risk score */}
        <PdCard T={T} title="Risk score" sub={`${p.model} · current RAF ${p.raf.toFixed(2)}`}>
          {[
            ['Demographic & eligibility factors', p.demographic, '#94a3b8'],
            ...p.conditions.filter(x => x.status === 'coded').map(x => [`${x.code} ${x.name}`, x.coef, '#3b82f6']),
            ...(p.otherCoded > 0.005 ? [['Other coded HCCs & interactions', p.otherCoded, '#60a5fa']] : []),
          ].map(([l, v, col], i) => (
            <div key={i} style={{ display:'grid', gridTemplateColumns:'1fr 60px', gap:8, alignItems:'center', padding:'5px 0', fontSize:12 }}>
              <div style={{ minWidth:0 }}>
                <div style={{ color:T.text, whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{l}</div>
                <div style={{ height:5, background:'#e2e8f0', borderRadius:3, marginTop:3 }}><div style={{ width:`${Math.min(100, v / Math.max(p.raf, 0.01) * 100)}%`, height:'100%', background:col, borderRadius:3 }} /></div>
              </div>
              <div style={{ textAlign:'right', fontWeight:700, color:T.text }}>{v.toFixed(3)}</div>
            </div>
          ))}
          <div style={{ borderTop:`1px solid ${T.border}`, marginTop:8, paddingTop:8, fontSize:12, color:T.muted, lineHeight:1.5 }}>
            <div><b style={{ color:T.text }}>Change vs prior year: {rafDelta >= 0 ? '+' : ''}{rafDelta.toFixed(2)}</b>{p.lostPrior > 0 ? ` — ${p.lostPrior.toFixed(3)} of it is prior-year HCCs not yet recaptured in 2025.` : '.'}</div>
            {p.potential > 0 && <div style={{ marginTop:4 }}>Suspect conditions would add <b style={{ color:'#6d28d9' }}>+{p.potential.toFixed(3)}</b> RAF (≈ {pdMoney(p.potential * p.capPM * 12)}/yr at ${p.capPM}/pm) if clinically confirmed, documented and eligible.</div>}
          </div>
        </PdCard>
      </div>

      {/* Conditions */}
      <PdCard T={T} title="Conditions" sub="Risk-adjusting and chronic conditions, with the last time each was assessed in claims and in the EHR.">
        <PdTh T={T} cols="minmax(180px,1.6fr) 74px 150px minmax(170px,1.5fr) minmax(170px,1.5fr)" heads={['Condition','Coeff.','Status','Last in claims','Last in EHR']} />
        {p.conditions.map(x => {
          const st = PD_STATUS[x.status];
          return (
            <div key={x.key} style={{ display:'grid', gridTemplateColumns:'minmax(180px,1.6fr) 74px 150px minmax(170px,1.5fr) minmax(170px,1.5fr)', columnGap:10, padding:'9px 0', borderBottom:'1px solid #f1f5f9', alignItems:'start', fontSize:12 }}>
              <div>
                <div style={{ fontWeight:600, color:T.text }}>{x.name}</div>
                <div style={{ fontSize:10.5, color:T.faint }}>{x.code !== '—' ? `${x.code}${x.v24 ? ` (V24 ${x.v24})` : ''} · ` : ''}{x.icd} {x.icdDesc}</div>
              </div>
              <div style={{ fontWeight:700, color:T.text }}>{x.coef != null ? x.coef.toFixed(3) : '—'}</div>
              <div>{pdChip(st.label, st.bg, st.color)}</div>
              <div style={{ color:T.text }}>{x.claims ? <>{pdFmt(x.claims.date)}<div style={{ fontSize:10.5, color:T.muted }}>{x.claims.text}</div></> : <span style={{ color:'#b91c1c' }}>Never on a claim</span>}</div>
              <div style={{ color:T.text }}>{pdFmt(x.ehr.date)}<div style={{ fontSize:10.5, color:T.muted }}>{x.ehr.src}: {x.ehr.text}</div></div>
            </div>
          );
        })}
        {p.conditions.length === 0 && <div style={{ fontSize:12, color:T.muted, padding:'8px 0' }}>No chronic conditions on file.</div>}
      </PdCard>

      {/* Events */}
      <PdCard T={T} title="ED & inpatient events" sub={`${p.ipHistory ? 'Inpatient stays since Jan 2024; ED visits for the trailing 12 months.' : 'Trailing 12 months of claims.'} Avoidable = non-emergent / primary-care-treatable ED, or AHRQ PQI admission.${p.oe != null ? ` Member readmission O/E: ${p.oe.toFixed(2)}.` : ''}`}
        right={<div style={{ display:'flex', gap:6, flexWrap:'wrap' }}>
          {[['all','All'],['ED','ED'],['IP','Inpatient'],['avoidable','Avoidable'],['readmit','Readmissions']].map(([k, l]) => (
            <button key={k} type="button" onClick={() => setEvFilter(k)} aria-pressed={evFilter === k}
              style={{ padding:'4px 10px', borderRadius:6, fontSize:11, fontWeight:600, cursor:'pointer', fontFamily:'inherit', background: evFilter === k ? T.accent : '#fff', color: evFilter === k ? '#fff' : T.muted, border:`1px solid ${evFilter === k ? T.accent : T.border}` }}>{l}</button>
          ))}
        </div>}>
        <PdTh T={T} cols="96px 52px minmax(150px,1.2fr) minmax(200px,1.8fr) minmax(170px,1.4fr) 90px" heads={['Date','Setting','Facility','Diagnosis','Flags','Allowed']} />
        {shownEvents.map((e, i) => (
          <div key={i} style={{ display:'grid', gridTemplateColumns:'96px 52px minmax(150px,1.2fr) minmax(200px,1.8fr) minmax(170px,1.4fr) 90px', columnGap:10, padding:'9px 0', borderBottom:'1px solid #f1f5f9', alignItems:'start', fontSize:12 }}>
            <div style={{ color:T.text }}>{pdFmt(e.date)}</div>
            <div>{pdChip(e.type, e.type === 'IP' ? '#e0e7ff' : '#f1f5f9', e.type === 'IP' ? '#3730a3' : '#334155')}</div>
            <div style={{ color:T.text }}>{e.facility}{e.type === 'IP' && <div style={{ fontSize:10.5, color:T.muted }}>{e.los}-day stay → {e.dischargeTo}</div>}</div>
            <div style={{ color:T.text }}>{e.dx}<div style={{ fontSize:10.5, color:T.muted }}>{e.why}</div></div>
            <div style={{ display:'flex', gap:4, flexWrap:'wrap' }}>
              {e.avoidable ? pdChip('Avoidable', '#fee2e2', '#991b1b') : pdChip('Not avoidable', '#f1f5f9', '#475569')}
              {e.readmit && pdChip(`30-day readmit (d/c ${e.readmitOf})`, '#fef3c7', '#92400e')}
              {e.follow && window.iplFollowChip && window.iplFollowChip(e.follow)}
              {e.follow && pdChip(`Window closes in ${e.follow.closesIn}d`, '#f1f5f9', '#475569')}
              {e.expected != null && pdChip(`Expected readmit ${Math.round(e.expected * 100)}%`, '#f1f5f9', '#475569')}
              {e.afterHours && pdChip('After hours', '#f1f5f9', '#475569')}
            </div>
            <div style={{ textAlign:'right', color:T.text }}>{pdMoney(e.allowed)}</div>
          </div>
        ))}
        {shownEvents.length === 0 && <div style={{ fontSize:12, color:T.muted, padding:'8px 0' }}>No events match this filter.</div>}
      </PdCard>

      <div style={{ display:'grid', gridTemplateColumns:'minmax(0,1.2fr) minmax(0,1fr)', gap:14 }}>
        {/* Labs */}
        <PdCard T={T} title="Lab results & vitals" sub="Most recent first. H/L = outside reference; ! = critical for the related measure or condition.">
          <PdTh T={T} cols="minmax(150px,1.4fr) 110px 110px minmax(120px,1fr)" heads={['Test','Latest','Date','History']} />
          {p.labs.map((l, i) => {
            const last = l.points[l.points.length - 1];
            return (
              <div key={i} style={{ display:'grid', gridTemplateColumns:'minmax(150px,1.4fr) 110px 110px minmax(120px,1fr)', columnGap:10, padding:'8px 0', borderBottom:'1px solid #f1f5f9', alignItems:'start', fontSize:12 }}>
                <div><div style={{ fontWeight:600, color:T.text }}>{l.test}</div><div style={{ fontSize:10.5, color:T.faint }}>Ref {l.ref} · {l.source}</div></div>
                <div style={{ color:T.text, ...flagStyle(last.flag) }}>{last.v} {l.unit !== 'score' && l.unit !== 'ratio' ? l.unit : ''}{last.flag ? ` ${last.flag}` : ''}</div>
                <div style={{ color:T.muted }}>{pdFmt(pdDay(last.d))}</div>
                <div style={{ fontSize:11, color:T.muted }}>{l.points.length > 1 ? l.points.slice(0, -1).map(pt => `${pt.v} (${PD_MON[pdDay(pt.d).getMonth()]} ${String(pdDay(pt.d).getFullYear()).slice(2)})`).join(' · ') : '—'}</div>
              </div>
            );
          })}
        </PdCard>

        {/* Levers */}
        <PdCard T={T} title="Operational lever evidence" sub="Levers this member qualifies for, and the events that put them there.">
          {p.levers.length === 0 && <div style={{ fontSize:12, color:T.muted }}>No qualifying events for any operational lever.</div>}
          {p.levers.map((l, i) => (
            <div key={i} style={{ border:`1px solid ${l.primary ? '#bfdbfe' : T.border}`, background: l.primary ? '#f8fbff' : '#fff', borderRadius:8, padding:'10px 12px', marginBottom:8 }}>
              <div style={{ display:'flex', justifyContent:'space-between', gap:8, alignItems:'baseline' }}>
                <div style={{ fontSize:12.5, fontWeight:700, color:T.text }}>{l.name}</div>
                <div style={{ fontSize:10.5, color:T.faint }}>{l.primary ? 'Opened from this lever' : l.category}</div>
              </div>
              {l.criteria && l.criteria.map((cr, j) => (
                <div key={j} style={{ fontSize:11.5, color:T.muted, marginTop:5 }}><b style={{ color:T.text }}>{cr.name}</b> — {cr.evidence}<div style={{ fontSize:10.5, color:T.faint }}>Rule: {cr.rule}</div></div>
              ))}
              {l.items.length > 0 && <ul style={{ margin:'6px 0 0 16px', padding:0, fontSize:11.5, color:T.muted, lineHeight:1.5 }}>{l.items.map((t, j) => <li key={j}>{t}</li>)}</ul>}
            </div>
          ))}
        </PdCard>
      </div>

      {/* SDoH */}
      <PdCard T={T} title="Social determinants of health" sub="Documented or derived social needs, how each was identified, and why it matters for this member's care.">
        {p.sdoh.length === 0 && <div style={{ fontSize:12, color:T.muted }}>No social needs documented. Last AHC-HRSN screening: none on file in the past 12 months.</div>}
        <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fill, minmax(260px, 1fr))', gap:10 }}>
          {p.sdoh.map((s, i) => (
            <div key={i} style={{ border:`1px solid ${T.border}`, borderRadius:8, padding:'10px 12px' }}>
              <div style={{ display:'flex', justifyContent:'space-between', gap:8 }}>
                <div style={{ fontSize:12.5, fontWeight:700, color:T.text }}>{s.factor}</div>
                {pdChip(s.domain, '#f1f5f9', '#475569')}
              </div>
              <div style={{ fontSize:11.5, color:T.text, marginTop:5 }}>{s.ref}</div>
              <div style={{ fontSize:10.5, color:T.faint, marginTop:2 }}>{s.source} · as of {s.asOf}{s.referred === true ? ' · referral made' : s.referred === false ? ' · no referral yet' : ''}</div>
              <div style={{ fontSize:11.5, color:T.muted, marginTop:6, lineHeight:1.45 }}>{s.effect}</div>
            </div>
          ))}
        </div>
      </PdCard>
    </div>
  );
};
window.PatientPage = PatientPage;
