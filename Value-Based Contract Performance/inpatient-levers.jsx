// inpatient-levers.jsx — Member targeting for the two inpatient levers.
//
//  Curb 30-day readmissions
//    • In 30-day window: discharged in the last 30 days, with a follow-up
//      (TCM) countdown — 7 days if LACE ≥ 10, otherwise 14 days.
//    • Repeat readmitters: ≥ 2 readmissions across the prior and current year
//      AND a member-level observed-to-expected (O/E) ratio > 1.
//  Reduce avoidable admissions
//    • Had a PQI admission: ≥ 1 AHRQ PQI (ambulatory-care sensitive) stay in
//      the last 12 months.
//    • At risk: CHF / COPD / diabetes plus a warning sign, no admission yet.
//
//  Expected readmission risk per index stay follows the HEDIS Plan All-Cause
//  Readmissions (PCR) approach: discharge condition, surgery, comorbid HCCs,
//  age, and the member's status at discharge. Weights here are illustrative,
//  not the NCQA risk-adjustment tables. O/E = observed readmissions ÷ Σ
//  expected probability over index stays with a complete 30-day window.
//  Practices and providers use the same O/E across their attributed stays.

const { useState: iplUseState, useMemo: iplUseMemo } = React;

const IPL_READMIT = 'Curb 30-day readmissions';
const IPL_PQI = 'Reduce avoidable admissions';
window.isInpatientLever = (name) => name === IPL_READMIT || name === IPL_PQI;

const IPL_DAY0 = new Date(2025, 4, 27);                // data through May 27, 2025
const IPL_CY_START = 146;                              // Jan 1, 2025 = 146 days ago
const IPL_PY_START = 512;                              // Jan 1, 2024 = 512 days ago
const IPL_MON = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const iplDate = (daysAgo) => { const d = new Date(IPL_DAY0); d.setDate(d.getDate() - daysAgo); return d; };
const iplFmt = (daysAgo) => { const d = iplDate(daysAgo); return `${IPL_MON[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`; };
const iplHash = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return Math.abs(h); };
const iplRng = (seed) => { let s = (seed % 2147483646) + 1; return () => (s = (s * 16807) % 2147483647) / 2147483647; };

// Discharge conditions: base 30-day readmission probability and PQI status
const IPL_DX = {
  chf:      { code:'I50.33',  desc:'Acute on chronic diastolic heart failure', pqi:'PQI 08 Heart failure',                       base:0.21 },
  copd:     { code:'J44.1',   desc:'COPD with acute exacerbation',             pqi:'PQI 05 COPD or asthma (older adults)',        base:0.19 },
  diabetes: { code:'E11.10',  desc:'Type 2 diabetes with ketoacidosis',        pqi:'PQI 01 Diabetes short-term complications',    base:0.15 },
  uti:      { code:'N39.0',   desc:'Urinary tract infection',                  pqi:'PQI 12 Urinary tract infection',              base:0.13 },
  pneum:    { code:'J18.9',   desc:'Community-acquired pneumonia',             pqi:'PQI 11 Community-acquired pneumonia',          base:0.16 },
  sepsis:   { code:'A41.9',   desc:'Sepsis, unspecified organism',             pqi:null, base:0.18 },
  nstemi:   { code:'I21.4',   desc:'NSTEMI',                                   pqi:null, base:0.14 },
  hip:      { code:'S72.001A',desc:'Fracture of right femoral neck',           pqi:null, base:0.11, surgical:true },
  tka:      { code:'Z96.651', desc:'Elective total knee arthroplasty',         pqi:null, base:0.04, surgical:true, planned:true },
};
const IPL_FAM_KEY = { chf:'HCC 85', copd:'HCC 111', diabetes:'HCC 18', ckd:'HCC 138', afib:'HCC 96', mdd:'HCC 59' };
const IPL_FAM_LABEL = { chf:'Heart failure', copd:'COPD', diabetes:'Diabetes', ckd:'CKD 4', afib:'AFib', mdd:'Depression' };
const IPL_HOSP = ['St. Anne Medical Center','Riverside Regional','Mercy General','University Health','Lakeview Community Hospital'];
const IPL_SNF = [['Maple Grove Rehab', true], ['Harbor View Skilled Nursing', false], ['Cedar Ridge Care Center', true], ['Sunset Manor SNF', false]];
const IPL_DR = ['Nguyen','Patel','Okafor','Schmidt','Rivera','Cohen','Ibrahim','Larsen','Morales','Tanaka','Brooks','Haddad','Kowalski','Mensah','Sato'];
const IPL_READMIT_COST = 15200;   // avg allowed per readmission
const IPL_PQI_COST = 13400;       // avg allowed per PQI admission

const iplProviders = (c, practice) => [0, 1, 2].map(j => 'Dr. ' + IPL_DR[iplHash(c.id + ':prov:' + practice + ':' + j) % IPL_DR.length]);

// Expected 30-day readmission probability for one index stay (PCR-style)
const iplExpected = (dxKey, nHcc, age, dispo) => {
  const d = IPL_DX[dxKey];
  let e = d.base + 0.025 * Math.min(nHcc, 5) + (age >= 75 ? 0.02 : age >= 65 ? 0.01 : 0)
        + (dispo === 'snf' ? 0.03 : dispo === 'hh' ? 0.015 : 0) - (d.surgical ? 0.02 : 0);
  return +Math.max(0.03, Math.min(0.45, e)).toFixed(3);
};

// LACE index: Length of stay, Acuity, Comorbidity, ED visits in 6 mo
const iplLace = (los, nHcc, ed6) => {
  const L = los <= 1 ? 1 : los === 2 ? 2 : los === 3 ? 3 : los <= 6 ? 4 : los <= 13 ? 5 : 7;
  const C = nHcc >= 4 ? 5 : nHcc === 3 ? 3 : nHcc === 2 ? 2 : nHcc === 1 ? 1 : 0;
  return L + 3 + C + Math.min(4, ed6);
};

window.getInpatientMembers = (c) => {
  if (!window.__iplCache) window.__iplCache = {};
  if (window.__iplCache[c.id]) return window.__iplCache[c.id];
  const lib = hccLibraryFor(c);
  const libKeys = new Set(lib.map(h => h.evKey));
  const isMedicare = ['MSSP','BPCI'].includes(c.type);
  const ARCH = ['recent','repeat','pqi','atRisk','recent','repeat','pqi','atRisk','noise'];
  const out = [];
  for (let i = 0; i < 72; i++) {
    const seed = iplHash(c.id + ':ipl:' + i);
    const r = iplRng(seed);
    const pick = (a) => a[Math.floor(r() * a.length)];
    const arch = ARCH[i % ARCH.length];
    const fn = FIRST_NAMES[seed % FIRST_NAMES.length], ln = LAST_NAMES[(seed >> 8) % LAST_NAMES.length];
    const age = isMedicare ? 66 + Math.floor(r() * 24) : 42 + Math.floor(r() * 22);
    const practice = PG_NAMES[(seed >> 5) % PG_NAMES.length][0];
    const provider = pick(iplProviders(c, practice));

    // Chronic conditions
    const famPool = arch === 'atRisk' ? ['chf','copd','diabetes'] : ['chf','copd','diabetes','ckd','afib','mdd'];
    const nFam = arch === 'noise' ? Math.floor(r() * 2) : 1 + Math.floor(r() * (arch === 'repeat' ? 3 : 2));
    const families = [];
    for (let k = 0; k < nFam * 3 && families.length < nFam; k++) { const f = pick(famPool); if (!families.includes(f)) families.push(f); }
    const codedKeys = families.map(f => IPL_FAM_KEY[f]).filter(k => libKeys.has(k));
    const nHcc = codedKeys.length + (r() < 0.4 ? 1 : 0);
    const demo = isMedicare ? 0.38 + r() * 0.2 : 0.2 + r() * 0.18;
    const riskScore = +(demo + codedKeys.reduce((s, k) => s + (lib.find(h => h.evKey === k)?.baseRaf || 0), 0)).toFixed(2);

    // Inpatient stays (days-ago; larger = older)
    const ipKeys = families.filter(f => IPL_DX[f]);
    const dxPick = (preferPqi) => (preferPqi && ipKeys.length) ? pick(ipKeys) : (ipKeys.length && r() < 0.5 ? pick(ipKeys) : pick(['uti','pneum','sepsis','nstemi','hip']));
    const stays = [];
    const addStay = (admitDays, key) => {
      const los = IPL_DX[key].planned ? 2 + Math.floor(r() * 2) : 2 + Math.floor(r() * 6);
      const dispo = (age >= 78 || key === 'hip' || key === 'tka') && r() < 0.55 ? 'snf' : (los >= 5 && r() < 0.5 ? 'hh' : 'home');
      const snf = dispo === 'snf' ? pick(IPL_SNF) : null;
      stays.push({ key, dx: IPL_DX[key], admitDays, dcDays: Math.max(1, admitDays - los), los, dispo, snf, snfDays: snf ? 12 + Math.floor(r() * 22) : 0,
        facility: pick(IPL_HOSP), allowed: 8800 + los * (1700 + Math.floor(r() * 900)), claim: 'CLM' + (500000 + Math.floor(r() * 199999)) });
    };
    if (arch === 'recent') {
      if (r() < 0.45) addStay(80 + Math.floor(r() * 300), dxPick(true));
      const dc = 2 + Math.floor(r() * 26);
      addStay(dc + 2 + Math.floor(r() * 5), dxPick(true));
    } else if (arch === 'repeat') {
      let t = 470 - Math.floor(r() * 60);
      const pairs = 2 + (r() < 0.35 ? 1 : 0);
      for (let p = 0; p < pairs; p++) {
        addStay(t, dxPick(true));
        const prev = stays[stays.length - 1];
        const gap = 4 + Math.floor(r() * 20);
        addStay(Math.max(prev.dcDays - gap, 35), dxPick(true));
        t = stays[stays.length - 1].dcDays - (60 + Math.floor(r() * 70));
        if (t < 60) break;
      }
      // Some repeat readmitters are high-expected-risk: extra unremarkable stays
      // push their O/E to ≤ 1, so they fall out of the list.
      if (seed % 4 === 0) for (let k = 0; k < 5; k++) { const last = stays[stays.length - 1]; const at = Math.max(40, last.dcDays - 40 - Math.floor(r() * 20)); if (at <= 40) break; addStay(at, 'chf'); }
    } else if (arch === 'pqi') {
      const pq = ipKeys.length ? pick(ipKeys) : pick(['uti','pneum']);
      addStay(20 + Math.floor(r() * 300), pq);
      if (r() < 0.35) addStay(200 + Math.floor(r() * 150), dxPick(true));
    } else if (arch === 'noise' && r() < 0.5) {
      addStay(90 + Math.floor(r() * 300), pick(['nstemi','hip','sepsis']));
    }
    stays.sort((a, b) => b.admitDays - a.admitDays);    // oldest first

    // ED visits (last 12 months)
    const ED = (window.ED_DX || []);
    const edVisits = [];
    const nEd = arch === 'noise' ? Math.floor(r() * 2) : Math.floor(r() * 3);
    for (let k = 0; k < nEd; k++) { const dx = pick(ED.length ? ED : [{ code:'R10.9', desc:'Abdominal pain', cls:'pct' }]); edVisits.push({ days: 10 + Math.floor(r() * 340), code: dx.code, desc: dx.desc, cls: dx.cls }); }

    // At-risk warning signs
    const warnings = [];
    let a1c = null, pdc = null;
    if (arch === 'atRisk') {
      const opts = ['ed', 'refill'].concat(families.includes('diabetes') ? ['a1c'] : []);
      const nW = 1 + Math.floor(r() * 2);
      for (let k = 0; k < nW * 3 && warnings.length < nW; k++) { const w = pick(opts); if (!warnings.includes(w)) warnings.push(w); }
      if (warnings.includes('ed')) {
        const f = families.find(x => ['chf','copd','diabetes'].includes(x)) || 'chf';
        const edDx = { chf:{ code:'I50.33', desc:'Acute on chronic diastolic (congestive) heart failure' }, copd:{ code:'J44.1', desc:'COPD with (acute) exacerbation' }, diabetes:{ code:'E11.65', desc:'Type 2 diabetes mellitus with hyperglycemia' } }[f];
        edVisits.push({ days: 12 + Math.floor(r() * 150), code: edDx.code, desc: edDx.desc, cls:'preventable', forCondition: IPL_FAM_LABEL[f] });
      }
      if (warnings.includes('refill')) pdc = 52 + Math.floor(r() * 22);
      if (warnings.includes('a1c')) a1c = +(9.2 + r() * 2).toFixed(1);
    }
    edVisits.sort((a, b) => a.days - b.days);
    const ed6 = edVisits.filter(v => v.days <= 182).length;

    // Readmissions, index stays, O/E
    let readmits = 0, readmitsCY = 0, readmitsPY = 0;
    stays.forEach((s, k) => {
      const prev = stays[k - 1];
      s.readmit = !!prev && !s.dx.planned && (prev.dcDays - s.admitDays) >= 0 && (prev.dcDays - s.admitDays) <= 30;
      s.readmitOf = s.readmit ? prev.dcDays : null;
      if (s.readmit) { readmits++; if (s.admitDays <= IPL_CY_START) readmitsCY++; else readmitsPY++; }
      s.expected = iplExpected(s.key, nHcc, age, s.dispo);
    });
    stays.forEach((s, k) => {
      s.isIndex = s.dcDays >= 30 && !s.dx.planned;             // complete 30-day window
      s.followedByReadmit = !!stays[k + 1] && stays[k + 1].readmit;
    });
    const idx = stays.filter(s => s.isIndex);
    const observed = idx.filter(s => s.followedByReadmit).length;
    const expected = +idx.reduce((t, s) => t + s.expected, 0).toFixed(2);
    const oe = expected > 0 ? +(observed / expected).toFixed(2) : null;

    // Most recent discharge → 30-day window + follow-up countdown
    const last = stays[stays.length - 1];
    let window30 = null;
    if (last && last.dcDays <= 30) {
      const lace = iplLace(last.los, nHcc, ed6);
      const dueBy = lace >= 10 ? 7 : 14;
      const since = last.dcDays;
      let doneDay = null;
      if (since > dueBy) { if (r() < 0.45) doneDay = Math.max(2, dueBy - 1 - Math.floor(r() * 4)); }
      else if (since >= 3 && r() < 0.3) doneDay = 2 + Math.floor(r() * (since - 2));
      window30 = { stay: last, lace, dueBy, since, closesIn: 30 - since, doneDay,
        doneDate: doneDay != null ? iplFmt(since - doneDay) : null,
        dueIn: dueBy - since, status: doneDay != null ? 'done' : (since > dueBy ? 'overdue' : 'due') };
    }

    const pqi12 = stays.filter(s => s.admitDays <= 365 && s.dx.pqi);
    const cohorts = [];
    if (window30) cohorts.push('window');
    if (readmits >= 2 && oe != null && oe > 1) cohorts.push('repeat');
    if (pqi12.length) cohorts.push('pqi');
    if (arch === 'atRisk' && warnings.length) cohorts.push('atRisk');

    const careMgr = (seed >> 27) % 10 < 3 ? (typeof CARE_MGRS !== 'undefined' ? CARE_MGRS[(seed >> 3) % CARE_MGRS.length] : null) : null;

    // ── Forward-looking readmission risk at the most recent discharge ──────
    // HOSPITAL score when discharge labs are in the EHR feed; LACE (claims
    // only) otherwise.
    let risk = null;
    if (last) {
      const labs = r() < 0.7;
      const prior12 = stays.filter(s => s !== last && s.admitDays - last.admitDays <= 365 && s.admitDays > last.admitDays).length;
      const lowHgbBias = families.includes('ckd') || families.includes('chf');
      const hgb = +(lowHgbBias ? 9.2 + r() * 4 : 11 + r() * 4).toFixed(1);
      const na = 129 + Math.floor(r() * 12);
      const onc = r() < 0.05;
      const proc = !!last.dx.surgical || r() < 0.25;
      const urgent = !last.dx.planned;
      const admPts = prior12 <= 1 ? 0 : prior12 <= 5 ? 2 : 5;
      if (labs) {
        const comps = [
          ['Hemoglobin < 12 at discharge', hgb < 12 ? 1 : 0, `Hgb ${hgb}`],
          ['Oncology discharge', onc ? 2 : 0, onc ? 'Yes' : 'No'],
          ['Sodium < 135 at discharge', na < 135 ? 1 : 0, `Na ${na}`],
          ['Procedure during stay', proc ? 1 : 0, proc ? 'Yes' : 'No'],
          ['Index admission urgent / emergent', urgent ? 1 : 0, urgent ? 'Yes' : 'Elective'],
          ['Admissions in prior 12 months', admPts, `${prior12}`],
          ['Length of stay ≥ 5 days', last.los >= 5 ? 2 : 0, `${last.los} days`],
        ];
        const score = comps.reduce((t, x) => t + x[1], 0);
        risk = { model:'HOSPITAL', score, cat: score >= 7 ? 'High' : score >= 5 ? 'Intermediate' : 'Low', comps };
      } else {
        const score = iplLace(last.los, nHcc, ed6);
        risk = { model:'LACE', score, cat: score >= 10 ? 'High' : score >= 5 ? 'Intermediate' : 'Low', comps: null };
      }
      risk.atDays = last.dcDays;
    }

    // ── Open, fixable gaps ───────────────────────────────────────────────────
    const gaps = [];
    if (window30 && window30.status === 'overdue') gaps.push({ id:'fu', label:`Follow-up overdue ${-window30.dueIn}d`, weight:4, action:'Book TCM visit this week' });
    else if (window30 && window30.status === 'due') gaps.push({ id:'fu', label: window30.dueIn <= 2 ? `Follow-up due in ${window30.dueIn}d` : 'Follow-up not yet booked', weight: window30.dueIn <= 2 ? 3 : 2, action:'Book TCM visit' });
    if (window30 && window30.since >= 3 && r() < 0.55) gaps.push({ id:'medrec', label:'No medication reconciliation', weight:2, action:'Pharmacist med rec within 30 days of discharge' });
    const rel = stays.find((s, k) => s.readmit && stays[k - 1] && stays[k - 1].key === s.key && ['chf','copd','diabetes'].includes(s.key));
    if (rel) gaps.push({ id:'related', label:`Related readmission (${IPL_FAM_LABEL[rel.key]} → ${IPL_FAM_LABEL[rel.key]})`, weight:2, action:`${IPL_FAM_LABEL[rel.key]} pathway / specialist co-management` });
    const cat = window.SDOH_CATALOG || [];
    const sdoh = [];
    const nSd = arch === 'repeat' ? Math.floor(r() * 3) : (r() < 0.3 ? 1 : 0);
    for (let k = 0; k < nSd * 3 && sdoh.length < nSd && cat.length; k++) { const f = cat[Math.floor(r() * cat.length)]; if (!sdoh.find(x => x.id === f.id)) sdoh.push({ ...f, asOf: iplFmt(20 + Math.floor(r() * 250)), referred: r() < 0.4 }); }
    const openSd = sdoh.filter(s => !s.referred);
    if (openSd.length) gaps.push({ id:'sdoh', label:`Unaddressed social need: ${openSd.map(s => s.factor.split(' /')[0].toLowerCase()).join(', ')}`, weight:2, action:'Community resource referral' });
    const meds = 4 + Math.floor(r() * 12);
    if (meds >= 10 && r() < 0.6) gaps.push({ id:'poly', label:`${meds} active meds, no pharmacist review`, weight:1, action:'Comprehensive medication review' });
    if (!careMgr) gaps.push({ id:'cm', label:'No care manager', weight:1, action:'Assign care manager' });
    const riskPts = !risk ? 0 : risk.cat === 'High' ? 6 : risk.cat === 'Intermediate' ? 3 : 1;
    const priority = riskPts + gaps.reduce((t, g) => t + g.weight, 0);

    out.push({
      id: 'M' + (10000 + (seed % 89999)), name: fn + ' ' + ln, age, practice, provider, riskScore,
      families, codedKeys, nHcc, stays, edVisits, warnings, a1c, pdc, readmits, readmitsCY, readmitsPY,
      observed, expected, oe, window30, pqi12, cohorts,
      repeatExcluded: readmits >= 2 && oe != null && oe <= 1,
      careMgr, risk, gaps, priority, riskPts, sdoh, meds,
      ipProfile: true,
    });
  }
  window.__iplCache[c.id] = out;
  return out;
};

// Practice / provider O/E over all attributed index stays (Jan 2024 – Apr 2025)
const iplPractices = (c, kind) => getProviderGroups(c).map((g, i) => {
  const seed = iplHash(c.id + ':iplpg:' + kind + ':' + i);
  const r = iplRng(seed);
  const months = 16;
  const idxStays = Math.max(6, Math.round(g.panel * g.admits1k / 1000 * months / 12 * (kind === 'pqi' ? 0.42 : 1)));
  const avgE = kind === 'pqi' ? 1 : 0.13 + (g.avgRaf - 1) * 0.08 + r() * 0.03;  // pqi: expected admits come from risk-adjusted rate
  const exp = kind === 'pqi' ? +(idxStays * (0.78 + r() * 0.12)).toFixed(1) : +(idxStays * avgE).toFixed(1);
  const factor = 0.68 + r() * 0.8;
  const obs = Math.round(exp * factor);
  const providers = iplProviders(c, g.name).map((name, j) => {
    const share = [0.45, 0.33, 0.22][j];
    const pe = +(exp * share).toFixed(1);
    const po = Math.max(0, Math.round(pe * (factor + (iplRng(seed + j * 7)() - 0.5) * 0.7)));
    return { name, exp: pe, obs: po, oe: pe > 0 ? +(po / pe).toFixed(2) : null, stays: Math.round(idxStays * share) };
  });
  return { name: g.name, type: g.type, panel: g.panel, stays: idxStays, exp, obs, oe: +(obs / exp).toFixed(2), excess: Math.max(0, obs - exp), providers };
}).sort((a, b) => b.oe - a.oe);

// ── UI ─────────────────────────────────────────────────────────────────────
const iplChip = (label, bg, color, title) => <span title={title} style={{ display:'inline-block', background:bg, color, fontSize:10.5, fontWeight:700, padding:'2px 8px', borderRadius:10, whiteSpace:'nowrap' }}>{label}</span>;
window.iplFollowChip = (w) => {
  if (!w) return null;
  if (w.status === 'done') return iplChip(`TCM done ${w.doneDate}`, '#dcfce7', '#065f46', `${w.dueBy}-day follow-up completed`);
  if (w.status === 'overdue') return iplChip(`TCM overdue ${-w.dueIn}d`, '#fee2e2', '#991b1b', `${w.dueBy}-day follow-up was due ${-w.dueIn} days ago`);
  return iplChip(w.dueIn === 0 ? 'TCM due today' : `TCM due in ${w.dueIn}d`, w.dueIn <= 2 ? '#ffedd5' : '#fef3c7', w.dueIn <= 2 ? '#9a3412' : '#92400e', `${w.dueBy}-day follow-up (LACE ${w.lace})`);
};
const iplOeColor = (oe) => oe == null ? '#64748b' : oe > 1.2 ? '#b91c1c' : oe > 1 ? '#c2410c' : '#047857';

const InpatientLeverDrilldown = ({ c, lever, T, onBack }) => {
  const kind = lever.name === IPL_READMIT ? 'readmit' : 'pqi';
  const all = iplUseMemo(() => window.getInpatientMembers(c), [c.id]);
  const members = all.filter(m => kind === 'readmit' ? (m.cohorts.includes('window') || m.cohorts.includes('repeat')) : (m.cohorts.includes('pqi') || m.cohorts.includes('atRisk')));
  const excluded = all.filter(m => m.repeatExcluded && !m.cohorts.includes('window'));
  const practices = iplUseMemo(() => iplPractices(c, kind), [c.id, kind]);
  const [tab, setTab] = iplUseState('all');
  const [practiceFilter, setPracticeFilter] = iplUseState(null);
  const [openPg, setOpenPg] = iplUseState(null);

  const TABS = kind === 'readmit'
    ? [['all','All', members.length], ['window','In 30-day window', members.filter(m => m.cohorts.includes('window')).length],
       ['overdue','Follow-up overdue', members.filter(m => m.window30 && m.window30.status === 'overdue').length],
       ['repeat','Repeat readmitters (O/E > 1)', members.filter(m => m.cohorts.includes('repeat')).length]]
    : [['all','All', members.length], ['pqi','Had PQI admission', members.filter(m => m.cohorts.includes('pqi')).length],
       ['atRisk','At risk — no admission', members.filter(m => m.cohorts.includes('atRisk')).length]];
  let shown = members.filter(m => tab === 'all' || (tab === 'overdue' ? (m.window30 && m.window30.status === 'overdue') : m.cohorts.includes(tab)));
  if (practiceFilter) shown = shown.filter(m => m.practice === practiceFilter);
  // Readmission order: members in an open 30-day window first (time-bound), then
  // everyone else. Within each tier: priority = risk points (High 6 · Intermediate 3 ·
  // Low 1) + weights of open, fixable gaps. Ties: fewer days to follow-up, then
  // more readmissions.
  const tier = m => m.window30 ? 0 : 1;
  if (kind === 'readmit') shown = [...shown].sort((a, b) =>
    tier(a) - tier(b)
    || b.priority - a.priority
    || ((a.window30 ? a.window30.dueIn : 99) - (b.window30 ? b.window30.dueIn : 99))
    || (b.readmits - a.readmits));
  else shown = [...shown].sort((a, b) => b.pqi12.length - a.pqi12.length || b.riskScore - a.riskScore);

  const focusPg = practices.filter(p => p.oe > 1);
  const excess = practices.reduce((s, p) => s + p.excess, 0);
  const unitCost = kind === 'readmit' ? IPL_READMIT_COST : IPL_PQI_COST;
  const open = (m) => window.__openPatient && window.__openPatient(c, m, { source:'lever', lever, ip:kind });

  const kpi = (label, value, sub, accent) => <KPI label={label} value={value} sub={sub} accent={accent} T={T} />;
  const cols = kind === 'readmit'
    ? '54px minmax(180px,1.6fr) minmax(170px,1.4fr) 130px 130px minmax(220px,2fr) 80px minmax(110px,0.9fr)'
    : 'minmax(190px,1.8fr) minmax(150px,1.3fr) 70px minmax(210px,1.8fr) minmax(170px,1.4fr) minmax(120px,1fr)';
  const heads = kind === 'readmit'
    ? ['Priority','Member','Last discharge','Follow-up','Risk at discharge','Open, fixable gaps','Readmits PY / CY','Care manager']
    : ['Member','Cohort','PQI 12 mo','Last PQI admission','Warning signs','Care manager'];

  return (
    <div className="fade-in" style={{ flex:1, overflow:'auto', padding:22 }}>
      <div style={{ display:'flex', justifyContent:'space-between', gap:20, marginBottom:14 }}>
        <div style={{ minWidth:0 }}>
          <div style={{ fontSize:11, color:T.faint, fontWeight:600, textTransform:'uppercase', letterSpacing:0.5 }}>{c.name} · Inpatient · Operational lever</div>
          <h1 style={{ fontSize:22, fontWeight:700, color:T.text, marginTop:4 }}>{lever.name}</h1>
          <div style={{ fontSize:13, color:T.muted, marginTop:5, maxWidth:780, lineHeight:1.5 }}>{lever.desc}</div>
        </div>
        <button type="button" onClick={onBack} className="btn-base" style={{ background:T.cardBg, border:`1px solid ${T.border}`, color:T.text, padding:'8px 14px', borderRadius:7, fontSize:12, fontWeight:600, height:34, flexShrink:0 }}>← Back to Financial</button>
      </div>

      <div style={{ display:'flex', gap:12, marginBottom:14 }}>
        {kind === 'readmit' ? <>
          {kpi('In 30-day window', members.filter(m => m.window30).length, `${members.filter(m => m.window30 && m.window30.status === 'overdue').length} follow-ups overdue · ${members.filter(m => m.window30 && m.window30.status === 'due' && m.window30.dueIn <= 2).length} due ≤ 2 days`, '#f59e0b')}
          {kpi('Repeat readmitters', members.filter(m => m.cohorts.includes('repeat')).length, `≥ 2 readmits PY + CY and O/E > 1 · ${excluded.length} excluded at O/E ≤ 1`, '#ef4444')}
          {kpi('Practices with O/E > 1', `${focusPg.length} / ${practices.length}`, 'Focus list below', '#8b5cf6')}
          {kpi('Excess readmissions', Math.round(excess), `≈ ${fmtM(excess * unitCost)} above expected · Jan 2024 – Apr 2025`, '#3b82f6')}
        </> : <>
          {kpi('Had PQI admission', members.filter(m => m.cohorts.includes('pqi')).length, '≥ 1 ambulatory-care-sensitive stay, last 12 mo', '#ef4444')}
          {kpi('At risk — no admission', members.filter(m => m.cohorts.includes('atRisk')).length, 'CHF / COPD / diabetes + warning sign', '#f59e0b')}
          {kpi('Practices with O/E > 1', `${focusPg.length} / ${practices.length}`, 'PQI admissions vs risk-adjusted expected', '#8b5cf6')}
          {kpi('Excess PQI admissions', Math.round(excess), `≈ ${fmtM(excess * unitCost)} above expected`, '#3b82f6')}
        </>}
      </div>

      {/* Inclusion criteria */}
      <section style={{ background:T.cardBg, borderRadius:10, padding:'12px 18px', marginBottom:14, borderLeft:`3px solid ${T.accent}`, boxShadow:'0 1px 3px rgba(0,0,0,0.05)', fontSize:12, color:T.muted, lineHeight:1.55 }}>
        <div style={{ fontSize:10, fontWeight:700, color:T.faint, textTransform:'uppercase', letterSpacing:0.6, marginBottom:4 }}>Who is on this list</div>
        {kind === 'readmit' ? <>
          <div><b style={{ color:T.text }}>In 30-day window</b> — discharged in the last 30 days. Follow-up (TCM) is due within 7 days when LACE ≥ 10, otherwise 14 days; the countdown shows days left or overdue.</div>
          <div><b style={{ color:T.text }}>Repeat readmitter</b> — 2 or more 30-day readmissions across 2024 and 2025 <i>and</i> member O/E &gt; 1.</div>
          <div style={{ marginTop:4 }}><b style={{ color:T.text }}>O/E</b> — observed readmissions ÷ the sum of each index stay's expected readmission probability. Expected risk follows the HEDIS PCR approach (discharge condition, surgery, comorbid HCCs, age, status at discharge); weights are illustrative. Only stays with a complete 30-day window count as index stays. Practices and providers use the same ratio across their attributed stays.</div>
        </> : <>
          <div><b style={{ color:T.text }}>Had PQI admission</b> — 1 or more AHRQ Prevention Quality Indicator stays in the last 12 months (heart failure, COPD, diabetes short-term complications, UTI, community-acquired pneumonia).</div>
          <div><b style={{ color:T.text }}>At risk — no admission</b> — heart failure, COPD or diabetes plus a warning sign: an ED visit for that condition in 6 months, a medication refill gap (PDC &lt; 80%), or A1c ≥ 9%.</div>
          <div style={{ marginTop:4 }}><b style={{ color:T.text }}>Practice O/E</b> — observed PQI admissions ÷ the number expected for the practice's risk-adjusted panel.</div>
        </>}
      </section>

      {/* Members */}
      <section style={{ background:T.cardBg, borderRadius:12, boxShadow:'0 1px 4px rgba(0,0,0,0.07)', marginBottom:16, overflow:'hidden' }}>
        <div style={{ padding:'14px 22px', borderBottom:`1px solid ${T.border}`, display:'flex', justifyContent:'space-between', alignItems:'center', gap:12, flexWrap:'wrap' }}>
          <div>
            <h2 style={{ fontSize:14, fontWeight:700, color:T.text }}>Target members</h2>
            <div style={{ fontSize:12, color:T.muted, marginTop:2 }}>{kind === 'readmit' ? 'Members in an open 30-day window first, then everyone else. Within each, ranked by priority = readmission risk at discharge (High 6 · Intermediate 3 · Low 1) + open, fixable gaps (overdue follow-up 4 · due ≤ 2 days 3 · not booked 2 · no med rec 2 · related readmission 2 · unaddressed social need 2 · polypharmacy 1 · no care manager 1). Hover a cell for details.' : 'Most PQI admissions first.'} Click a member for their patient page.</div>
          </div>
          <div style={{ display:'flex', gap:6, flexWrap:'wrap', alignItems:'center' }}>
            {TABS.map(([k, l, n]) => (
              <button key={k} type="button" aria-pressed={tab === k} onClick={() => setTab(k)} className="btn-base"
                style={{ background: tab === k ? T.accent : T.cardBg, color: tab === k ? '#fff' : T.muted, border:`1px solid ${tab === k ? T.accent : T.border}`, padding:'5px 11px', borderRadius:6, fontSize:12, fontWeight:600 }}>{l} · {n}</button>
            ))}
            {practiceFilter && <button type="button" onClick={() => setPracticeFilter(null)} className="btn-base" style={{ background:T.accentLight, color:T.accentText, padding:'5px 11px', borderRadius:12, fontSize:11, fontWeight:600 }}>Practice: {practiceFilter} ✕</button>}
          </div>
        </div>
        <div style={{ maxHeight:560, overflowY:'auto' }}>
          <div style={{ display:'grid', gridTemplateColumns:cols, columnGap:10, padding:'9px 22px', background:'#fafbfc', borderBottom:`1px solid ${T.border}`, position:'sticky', top:0, zIndex:1 }}>
            {heads.map((h, i) => <div key={i} style={{ fontSize:10, fontWeight:700, color:T.faint, textTransform:'uppercase', letterSpacing:0.5 }}>{h}</div>)}
          </div>
          {shown.map(m => {
            const w = m.window30;
            const lastPqi = m.pqi12[m.pqi12.length - 1];
            return (
              <div key={m.id} className="row-hover" onClick={() => open(m)} style={{ display:'grid', gridTemplateColumns:cols, columnGap:10, padding:'11px 22px', borderBottom:'1px solid #f1f5f9', alignItems:'center', fontSize:12 }}>
                {kind === 'readmit' && (
                  <div title={`Risk ${m.riskPts} + gaps ${m.priority - m.riskPts}`} style={{ fontSize:15, fontWeight:800, color: m.priority >= 12 ? '#b91c1c' : m.priority >= 8 ? '#c2410c' : T.text }}>{m.priority}</div>
                )}
                <div style={{ minWidth:0 }}>
                  <PatientLink c={c} m={m} ctx={{ source:'lever', lever, ip:kind }}>{m.name}</PatientLink>
                  <div style={{ fontSize:10.5, color:T.faint, whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{m.id} · {m.age} · RAF {m.riskScore} · {m.practice}</div>
                  {kind === 'readmit' && <div style={{ display:'flex', gap:4, flexWrap:'wrap', marginTop:3 }}>
                    {m.cohorts.includes('window') && iplChip('30-day window', '#fef3c7', '#92400e')}
                    {m.cohorts.includes('repeat') && iplChip('Repeat readmitter', '#fee2e2', '#991b1b')}
                  </div>}
                </div>
                {kind === 'pqi' && <div style={{ display:'flex', gap:4, flexWrap:'wrap' }}>
                  {m.cohorts.includes('pqi') && iplChip('PQI admission', '#fee2e2', '#991b1b')}
                  {m.cohorts.includes('atRisk') && iplChip('At risk', '#ede9fe', '#5b21b6')}
                </div>}
                {kind === 'readmit' ? <>
                  <div style={{ color:T.text, minWidth:0 }}>{w ? <>{iplFmt(w.stay.dcDays)} <span style={{ color:T.faint }}>({w.since}d ago)</span><div style={{ fontSize:10.5, color:T.muted, whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{w.stay.dx.desc} · window closes in {w.closesIn}d</div></>
                    : m.stays.length ? <>{iplFmt(m.stays[m.stays.length - 1].dcDays)}<div style={{ fontSize:10.5, color:T.muted }}>{m.stays[m.stays.length - 1].dx.desc}</div></> : '—'}</div>
                  <div>{w ? window.iplFollowChip(w) : <span style={{ color:T.faint }}>—</span>}</div>
                  <div title={m.risk && m.risk.comps ? m.risk.comps.filter(x => x[1]).map(x => `${x[0]} (+${x[1]})`).join('\n') : 'LACE: length of stay, acuity, comorbidity, ED visits (claims only — no discharge labs in EHR feed)'}>
                    {m.risk ? <>
                      {iplChip(`${m.risk.cat}`, m.risk.cat === 'High' ? '#fee2e2' : m.risk.cat === 'Intermediate' ? '#fef3c7' : '#dcfce7', m.risk.cat === 'High' ? '#991b1b' : m.risk.cat === 'Intermediate' ? '#92400e' : '#065f46')}
                      <div style={{ fontSize:10.5, color:T.muted, marginTop:2 }}>{m.risk.model} {m.risk.score}{m.risk.model === 'LACE' ? ' · claims only' : ''}</div>
                    </> : '—'}
                  </div>
                  <div style={{ display:'flex', gap:4, flexWrap:'wrap' }}>
                    {m.gaps.length ? m.gaps.map(g => <span key={g.id} title={`${g.action} · +${g.weight}`}>{iplChip(g.label, g.weight >= 3 ? '#fee2e2' : g.weight === 2 ? '#ffedd5' : '#f1f5f9', g.weight >= 3 ? '#991b1b' : g.weight === 2 ? '#9a3412' : '#475569')}</span>)
                      : <span style={{ color:T.faint }}>None open</span>}
                  </div>
                  <div style={{ color:T.text, fontWeight:600 }}>{m.readmitsPY} / {m.readmitsCY}</div>
                </> : <>
                  <div style={{ fontWeight:700, color: m.pqi12.length ? '#b91c1c' : T.faint }}>{m.pqi12.length}</div>
                  <div style={{ color:T.text, minWidth:0 }}>{lastPqi ? <>{iplFmt(lastPqi.admitDays)}<div style={{ fontSize:10.5, color:T.muted }}>{lastPqi.dx.pqi}</div></> : <span style={{ color:T.faint }}>No admission</span>}</div>
                  <div style={{ display:'flex', gap:4, flexWrap:'wrap' }}>
                    {m.warnings.includes('ed') && iplChip(`ED visit · ${(m.edVisits.find(v => v.forCondition) || {}).forCondition || ''}`, '#ffedd5', '#9a3412')}
                    {m.warnings.includes('refill') && iplChip(`Refill gap · PDC ${m.pdc}%`, '#fef3c7', '#92400e')}
                    {m.warnings.includes('a1c') && iplChip(`A1c ${m.a1c}%`, '#fee2e2', '#991b1b')}
                    {!m.warnings.length && <span style={{ color:T.faint }}>{m.families.map(f => IPL_FAM_LABEL[f]).join(' · ') || '—'}</span>}
                  </div>
                </>}
                <div style={{ color: m.careMgr ? T.text : T.faint, whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{m.careMgr || '— unassigned'}</div>
              </div>
            );
          })}
          {shown.length === 0 && <div style={{ padding:28, textAlign:'center', color:T.faint }}>No members match.</div>}
        </div>
        {kind === 'readmit' && excluded.length > 0 && (
          <div style={{ padding:'9px 22px', borderTop:`1px solid ${T.border}`, fontSize:11.5, color:T.muted, background:'#fafbfc' }}>
            {excluded.length} member{excluded.length === 1 ? '' : 's'} had 2 or more readmissions but O/E ≤ 1 — readmissions in line with their expected risk — and are not listed.
          </div>
        )}
      </section>

      {/* Practices / providers O/E */}
      <section style={{ background:T.cardBg, borderRadius:12, boxShadow:'0 1px 4px rgba(0,0,0,0.07)', overflow:'hidden' }}>
        <div style={{ padding:'14px 22px', borderBottom:`1px solid ${T.border}` }}>
          <h2 style={{ fontSize:14, fontWeight:700, color:T.text }}>Practices & providers to focus on</h2>
          <div style={{ fontSize:12, color:T.muted, marginTop:2 }}>{kind === 'readmit' ? 'Observed vs expected 30-day readmissions across all attributed index stays, Jan 2024 – Apr 2025.' : 'Observed vs expected PQI admissions for each attributed panel, Jan 2024 – Apr 2025.'} O/E &gt; 1 = focus. Expand a practice for its providers; click "Filter" to narrow the member list.</div>
        </div>
        <div style={{ display:'grid', gridTemplateColumns:'minmax(220px,2fr) 90px 90px 90px 110px 120px 110px', columnGap:12, padding:'9px 22px', background:'#fafbfc', borderBottom:`1px solid ${T.border}` }}>
          {['Practice', kind === 'readmit' ? 'Index stays' : 'Panel', 'Observed', 'Expected', 'O/E', 'Excess (≈ $)', ''].map((h, i) => <div key={i} style={{ fontSize:10, fontWeight:700, color:T.faint, textTransform:'uppercase', letterSpacing:0.5, textAlign: i >= 1 && i <= 5 ? 'right' : 'left' }}>{h}</div>)}
        </div>
        {practices.map(p => {
          const isOpen = openPg === p.name;
          return (
            <div key={p.name} style={{ borderBottom:'1px solid #f1f5f9' }}>
              <div style={{ display:'grid', gridTemplateColumns:'minmax(220px,2fr) 90px 90px 90px 110px 120px 110px', columnGap:12, padding:'10px 22px', alignItems:'center', fontSize:12, background: p.oe > 1 ? '#fffbeb' : 'transparent' }}>
                <button type="button" onClick={() => setOpenPg(isOpen ? null : p.name)} aria-expanded={isOpen} style={{ background:'none', border:'none', padding:0, textAlign:'left', cursor:'pointer', fontFamily:'inherit' }}>
                  <span style={{ fontSize:13, fontWeight:600, color:T.text }}>{isOpen ? '▾' : '▸'} {p.name}</span>
                  {p.oe > 1 && <span style={{ marginLeft:6 }}>{iplChip('Focus', '#fee2e2', '#991b1b')}</span>}
                  <div style={{ fontSize:10.5, color:T.faint, marginLeft:14 }}>{p.type}</div>
                </button>
                <div style={{ textAlign:'right', color:T.text }}>{fmtN(kind === 'readmit' ? p.stays : p.panel)}</div>
                <div style={{ textAlign:'right', color:T.text, fontWeight:600 }}>{p.obs}</div>
                <div style={{ textAlign:'right', color:T.muted }}>{p.exp.toFixed(1)}</div>
                <div style={{ textAlign:'right', fontWeight:800, color: iplOeColor(p.oe) }}>{p.oe.toFixed(2)}</div>
                <div style={{ textAlign:'right', color: p.excess > 0 ? '#b91c1c' : T.faint }}>{p.excess > 0 ? `${p.excess.toFixed(1)} · ${fmtM(p.excess * unitCost)}` : '—'}</div>
                <button type="button" onClick={() => setPracticeFilter(practiceFilter === p.name ? null : p.name)} className="btn-base" style={{ background:'none', color: practiceFilter === p.name ? '#059669' : T.accent, fontSize:12, fontWeight:600, textAlign:'left', padding:0 }}>{practiceFilter === p.name ? 'Filtered ✓' : 'Filter list →'}</button>
              </div>
              {isOpen && p.providers.map(pv => (
                <div key={pv.name} style={{ display:'grid', gridTemplateColumns:'minmax(220px,2fr) 90px 90px 90px 110px 120px 110px', columnGap:12, padding:'7px 22px 7px 44px', fontSize:11.5, background:'#f8fafc', alignItems:'center' }}>
                  <div style={{ color:T.text }}>{pv.name}{pv.oe > 1 && <span style={{ marginLeft:6 }}>{iplChip('O/E > 1', '#ffedd5', '#9a3412')}</span>}</div>
                  <div style={{ textAlign:'right', color:T.muted }}>{kind === 'readmit' ? pv.stays : '—'}</div>
                  <div style={{ textAlign:'right', color:T.text }}>{pv.obs}</div>
                  <div style={{ textAlign:'right', color:T.muted }}>{pv.exp.toFixed(1)}</div>
                  <div style={{ textAlign:'right', fontWeight:700, color: iplOeColor(pv.oe) }}>{pv.oe != null ? pv.oe.toFixed(2) : '—'}</div>
                  <div></div><div></div>
                </div>
              ))}
            </div>
          );
        })}
      </section>
    </div>
  );
};
window.InpatientLeverDrilldown = InpatientLeverDrilldown;
