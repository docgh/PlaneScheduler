// ============================================================
// PERFORMANCE DATA
// Each table keyed by ISA deviation (°C)
// Each row: [altFt, ioat_C, torque, ff_per_eng, total_ff, cas_10k, tas_10k, cas_9k, tas_9k, cas_8k, tas_8k]
// ============================================================

const TABLES = {
  "-30": [
    [0,    -9,  1520, 363, 726,  225,213, 225,213, 225,213],
    [2000, -13, 1520, 356, 712,  223,217, 223,217, 223,217],
    [4000, -16, 1520, 351, 702,  220,221, 221,221, 221,222],
    [6000, -20, 1520, 347, 694,  218,225, 218,226, 219,226],
    [8000, -24, 1520, 345, 690,  216,230, 216,230, 217,231],
    [10000,-28, 1520, 343, 686,  214,235, 214,235, 214,235],
    [12000,-31, 1520, 345, 690,  211,239, 212,240, 212,240],
    [14000,-35, 1520, 347, 694,  209,243, 210,244, 210,245],
    [16000,-38, 1520, 350, 700,  206,248, 207,249, 208,250],
    [18000,-42, 1446, 334, 668,  200,249, 201,250, 202,251],
    [20000,-46, 1326, 307, 614,  192,246, 193,248, 194,249],
    [22000,-51, 1207, 280, 560,  182,242, 184,245, 185,246],
    [24000,-55, 1089, 253, 506,  173,237, 175,240, 176,242],
    [26000,-59,  984, 229, 458,  162,231, 166,235, 168,238],
    [28000,-64,  884, 207, 414,  151,222, 156,229, 158,233],
    [29000,-66,  836, 196, 392,  145,217, 150,225, 154,230],
    [31000,-70,  745, 176, 352,  130,201, 139,215, 144,223],
  ],
  "-20": [
    [0,     1, 1520, 364, 728,  223,215, 224,216, 224,216],
    [2000, -3, 1520, 358, 716,  221,220, 221,220, 222,220],
    [4000, -6, 1520, 353, 706,  219,224, 219,224, 220,225],
    [6000,-10, 1520, 350, 700,  217,228, 217,229, 217,229],
    [8000,-14, 1520, 347, 694,  214,233, 215,233, 215,234],
    [10000,-17,1520, 348, 696,  212,237, 213,238, 213,238],
    [12000,-21,1520, 349, 698,  210,242, 210,243, 211,244],
    [14000,-25,1520, 351, 702,  207,247, 208,248, 208,248],
    [16000,-28,1490, 345, 690,  204,250, 204,251, 205,252],
    [18000,-32,1389, 323, 646,  196,249, 197,250, 198,251],
    [20000,-36,1292, 302, 604,  188,247, 190,249, 191,251],
    [22000,-40,1197, 280, 560,  180,245, 182,247, 184,250],
    [24000,-45,1103, 260, 520,  172,241, 174,245, 177,249],
    [26000,-49, 999, 235, 470,  162,235, 165,240, 169,245],
    [28000,-53, 899, 213, 426,  151,227, 155,234, 160,241],
    [29000,-55, 851, 202, 404,  144,221, 150,230, 156,239],
    [31000,-60, 759, 181, 362,  129,205, 138,220, 147,234],
  ],
  "-10": [
    [0,    11, 1520, 366, 732,  222,218, 222,218, 223,219],
    [2000,  8, 1520, 359, 718,  220,222, 220,223, 220,223],
    [4000,  4, 1520, 354, 708,  217,226, 218,227, 218,227],
    [6000,  0, 1520, 351, 702,  215,231, 216,232, 216,232],
    [8000, -3, 1520, 349, 698,  213,236, 213,236, 214,237],
    [10000,-7, 1520, 353, 706,  210,240, 211,241, 212,242],
    [12000,-11,1520, 353, 706,  208,245, 209,246, 209,247],
    [14000,-14,1512, 352, 704,  205,250, 206,251, 207,251],
    [16000,-18,1412, 330, 660,  198,249, 199,250, 200,251],
    [18000,-22,1316, 308, 616,  190,247, 192,249, 193,250],
    [20000,-27,1227, 288, 576,  183,245, 185,248, 186,249],
    [22000,-31,1141, 269, 538,  175,243, 177,246, 179,248],
    [24000,-35,1059, 251, 502,  167,240, 170,244, 172,247],
    [26000,-39, 980, 233, 466,  159,236, 162,241, 164,245],
    [28000,-43, 899, 215, 430,  149,229, 153,237, 157,241],
    [29000,-45, 857, 206, 412,  143,225, 149,233, 152,239],
    [31000,-50, 771, 186, 372,  128,208, 138,224, 143,233],
  ],
  "0": [
    [0,    21, 1520, 369, 738,  220,220, 221,221, 221,221],
    [2000, 18, 1520, 362, 724,  218,225, 219,225, 219,226],
    [4000, 14, 1520, 356, 712,  216,229, 216,230, 217,230],
    [6000, 10, 1520, 352, 704,  214,234, 214,234, 215,235],
    [8000,  7, 1520, 348, 696,  211,238, 212,239, 212,239],
    [10000, 3, 1520, 354, 708,  209,243, 210,244, 210,245],
    [12000,-1, 1520, 354, 708,  207,248, 207,249, 208,250],
    [14000,-5, 1433, 336, 672,  200,248, 201,249, 202,250],
    [16000,-9, 1333, 314, 628,  192,247, 194,248, 194,249],
    [18000,-13,1242, 294, 588,  185,245, 186,247, 187,248],
    [20000,-17,1158, 275, 550,  177,243, 179,245, 181,247],
    [22000,-21,1077, 256, 512,  170,240, 172,244, 174,246],
    [24000,-25, 999, 239, 478,  161,237, 164,241, 167,244],
    [26000,-29, 927, 222, 444,  153,232, 157,238, 159,242],
    [28000,-33, 857, 207, 414,  143,225, 148,234, 152,240],
    [29000,-35, 823, 199, 398,  137,220, 144,231, 148,238],
    [31000,-40, 755, 184, 368,  122,204, 134,223, 140,233],
  ],
  "+10": [
    [0,    32, 1520, 373, 746,  219,223, 220,223, 220,224],
    [2000, 28, 1520, 365, 730,  217,227, 217,228, 218,228],
    [4000, 24, 1520, 359, 718,  215,232, 215,232, 216,233],
    [6000, 20, 1465, 343, 686,  210,233, 210,234, 211,235],
    [8000, 16, 1397, 326, 652,  204,234, 205,235, 205,236],
    [10000,13, 1520, 356, 710,  208,246, 208,247, 209,248],
    [12000, 9, 1465, 341, 682,  203,248, 203,249, 204,250],
    [14000, 5, 1364, 320, 640,  195,246, 196,248, 197,249],
    [16000, 1, 1271, 299, 598,  188,245, 189,247, 190,248],
    [18000,-3, 1184, 280, 560,  180,243, 182,245, 183,247],
    [20000,-7, 1095, 261, 522,  172,240, 174,243, 176,245],
    [22000,-11,1013, 244, 488,  163,236, 166,241, 168,244],
    [24000,-15, 939, 227, 454,  155,232, 159,238, 161,241],
    [26000,-19, 870, 211, 422,  145,226, 151,234, 154,239],
    [28000,-24, 804, 196, 392,  134,216, 142,228, 147,236],
    [29000,-26, 771, 189, 378,  127,209, 137,225, 143,234],
    [31000,-30, 708, 175, 350,  null,null,126,214, 134,228],
  ],
  "+20": [
    [0,    42, 1489, 369, 738,  216,224, 217,224, 217,225],
    [2000, 38, 1444, 353, 706,  212,226, 212,226, 213,227],
    [4000, 34, 1395, 338, 676,  207,227, 208,228, 208,229],
    [6000, 30, 1343, 322, 644,  202,229, 203,230, 203,230],
    [8000, 26, 1278, 305, 610,  196,229, 197,230, 198,231],
    [10000,23, 1462, 344, 688,  204,246, 204,246, 205,247],
    [12000,19, 1373, 323, 646,  197,245, 198,246, 198,247],
    [14000,15, 1288, 303, 606,  190,244, 191,246, 192,247],
    [16000,11, 1205, 284, 568,  182,243, 184,245, 185,246],
    [18000, 7, 1124, 266, 532,  175,241, 177,243, 178,245],
    [20000, 3, 1042, 248, 496,  167,237, 169,241, 171,244],
    [22000,-1,  961, 231, 462,  158,233, 161,238, 164,241],
    [24000,-5,  881, 215, 430,  148,226, 153,233, 156,238],
    [26000,-10, 815, 200, 400,  138,218, 144,228, 149,235],
    [28000,-14, 751, 186, 372,  123,203, 135,221, 141,231],
    [29000,-16, 720, 179, 358,  112,188, 129,216, 137,228],
    [31000,-21, 656, 165, 330,  null,null,115,199, 127,221],
  ],
  "+30": [
    [0,    51, 1327, 344, 688,  207,217, 207,218, 208,218],
    [2000, 47, 1293, 330, 660,  202,219, 203,220, 204,221],
    [4000, 44, 1257, 315, 630,  198,221, 199,222, 200,223],
    [6000, 40, 1218, 302, 604,  193,223, 195,224, 195,225],
    [8000, 36, 1163, 286, 572,  188,223, 189,225, 190,226],
    [10000,33, 1359, 324, 648,  197,242, 198,243, 199,244],
    [12000,29, 1275, 304, 608,  190,241, 191,242, 192,244],
    [14000,25, 1196, 285, 570,  183,240, 184,242, 186,243],
    [16000,21, 1120, 268, 536,  176,238, 178,241, 179,243],
    [18000,17, 1046, 251, 502,  168,236, 171,239, 173,242],
    [20000,13,  979, 235, 470,  161,233, 164,237, 166,241],
    [22000, 9,  910, 219, 438,  152,228, 156,235, 159,239],
    [24000, 4,  839, 204, 408,  142,221, 148,230, 152,236],
    [26000, 0,  777, 190, 380,  130,210, 139,224, 144,232],
    [28000,-4,  710, 176, 352,  107,180, 128,214, 135,227],
    [29000,-7,  674, 168, 336,  null,null,120,205,130,223],
    [31000,-10, 622, 157, 314,  null,null,null,null,119,211],
  ],
  "+40": [
    [0,    61, 1171, 320, 640,  196,209, 197,211, 198,211],
    [2000, 57, 1145, 307, 614,  192,212, 193,213, 194,214],
    [4000, 53, 1117, 294, 588,  188,214, 190,215, 191,216],
    [6000, 49, 1087, 281, 562,  184,215, 186,217, 187,218],
    [8000, 45, 1040, 266, 532,  178,216, 180,218, 182,219],
    [10000,43, 1254, 304, 608,  190,237, 191,238, 192,240],
    [12000,39, 1177, 285, 570,  183,236, 185,238, 186,239],
    [14000,35, 1105, 268, 536,  176,234, 178,237, 179,239],
    [16000,31, 1035, 251, 502,  169,232, 171,236, 173,238],
    [18000,27,  967, 235, 470,  161,229, 164,234, 166,237],
    [20000,22,  904, 220, 440,  153,226, 157,232, 160,236],
    [22000,18,  843, 206, 412,  144,220, 149,228, 153,234],
    [24000,14,  783, 192, 384,  133,211, 141,224, 146,231],
    [26000,10,  727, 179, 358,  118,195, 132,217, 138,227],
    [28000, 5,  667, 166, 332,  null,null,119,203,130,221],
    [29000, 2,  636, 160, 320,  null,null,110,190,125,217],
    [31000,-1,  591, 149, 298,  null,null,null,null,112,203],
  ],
};

// Row layout:
// [0]=altFt, [1]=ioat_C, [2]=torque, [3]=ff_per_eng, [4]=total_ff,
// [5]=cas_10k, [6]=tas_10k, [7]=cas_9k, [8]=tas_9k, [9]=cas_8k, [10]=tas_8k

const TABLE_KEYS = ["-30","-20","-10","0","+10","+20","+30","+40"];

// TAS column index by weight
function tasCol(weight) {
  if (weight === 10000) return 6;
  if (weight === 9000)  return 8;
  return 10;
}

// Interpolate a single table at the given altitude; return IOAT shown in that
// table at that altitude plus the performance values.
function interpByAlt(tableKey, altFt, weight) {
  const rows = TABLES[tableKey];
  const tc = tasCol(weight);

  let lo = null, hi = null;
  for (let i = 0; i < rows.length; i++) {
    if (rows[i][0] <= altFt) lo = i;
    if (rows[i][0] >= altFt && hi === null) hi = i;
  }
  if (lo === null) lo = 0;
  if (hi === null) hi = rows.length - 1;

  const rLo = rows[lo];
  const rHi = rows[hi];
  const frac = (rLo[0] === rHi[0]) ? 0 : (altFt - rLo[0]) / (rHi[0] - rLo[0]);

  return {
    key:    tableKey,
    ioat:   rLo[1] + frac * (rHi[1] - rLo[1]),   // IOAT the table shows at this alt
    torque: rLo[2] + frac * (rHi[2] - rLo[2]),
    ff:     rLo[3] + frac * (rHi[3] - rLo[3]),
    tas:    (rLo[tc] != null && rHi[tc] != null)
              ? rLo[tc] + frac * (rHi[tc] - rLo[tc])
              : null,
  };
}

function calculate() {
  const ioat    = parseFloat(document.getElementById('ioat').value);
  const altFt   = parseFloat(document.getElementById('altitude').value) * 1000;
  const fuel    = parseFloat(document.getElementById('fuel').value) || 0;
  const pax     = parseFloat(document.getElementById('pax').value) || 0;
  const weight  = 7442 + fuel + pax;

  const errEl     = document.getElementById('error-msg');
  const resultsEl = document.getElementById('results');
  errEl.classList.remove('visible');
  resultsEl.classList.remove('visible');

  if (isNaN(ioat) || isNaN(altFt)) {
    errEl.textContent = 'ERROR: Please enter valid IOAT and altitude values.';
    errEl.classList.add('visible');
    return;
  }

  if (altFt < 0 || altFt > 31000) {
    errEl.textContent = 'ERROR: Altitude out of range (0 – 31,000 ft).';
    errEl.classList.add('visible');
    return;
  }

  // For every ISA table, interpolate to this altitude and read the IOAT that
  // table associates with it. Tables are ordered cold→hot so ioat increases.
  const atAlt = TABLE_KEYS.map(k => interpByAlt(k, altFt, weight));

  // Find the two tables whose IOAT values bracket the entered IOAT.
  let lo = null, hi = null;
  for (let i = 0; i < atAlt.length; i++) {
    if (atAlt[i].ioat <= ioat) lo = i;
    if (atAlt[i].ioat >= ioat && hi === null) hi = i;
  }
  if (lo === null) lo = 0;               // entered IOAT colder than all tables
  if (hi === null) hi = atAlt.length - 1; // entered IOAT warmer than all tables

  const loD = atAlt[lo];
  const hiD = atAlt[hi];

  // Interpolate between the two bounding tables using IOAT as the parameter.
  const ioatFrac = (loD.ioat === hiD.ioat) ? 0 : (ioat - loD.ioat) / (hiD.ioat - loD.ioat);

  const torque = loD.torque + ioatFrac * (hiD.torque - loD.torque);
  const ff     = loD.ff     + ioatFrac * (hiD.ff     - loD.ff);
  let   tas    = null;
  if (loD.tas != null && hiD.tas != null) {
    tas = loD.tas + ioatFrac * (hiD.tas - loD.tas);
  } else if (loD.tas != null) {
    tas = loD.tas;
  } else if (hiD.tas != null) {
    tas = hiD.tas;
  }

  const torque10 = torque * 0.90;
  const ff10     = ff     * 0.90;
  const tas10    = tas != null ? tas * 0.90 : null;

  document.getElementById('r-torque').textContent = Math.round(torque);
  document.getElementById('r-ff').textContent     = Math.round(ff);
  document.getElementById('r-tas').textContent    = tas != null ? Math.round(tas) : 'N/A';

  document.getElementById('r-torque-10').textContent = Math.round(torque10);
  document.getElementById('r-ff-10').textContent     = Math.round(ff10);
  document.getElementById('r-tas-10').textContent    = tas10 != null ? Math.round(tas10) : 'N/A';

  document.getElementById('interp-note').innerHTML =
    `IOAT: <span>${ioat}°C</span> &nbsp;|&nbsp; ` +
    `Altitude: <span>${altFt.toLocaleString()} ft</span> &nbsp;|&nbsp; ` +
    `Gross weight: <span>${weight.toLocaleString()} lbs</span> (base 7,442 + fuel ${fuel.toLocaleString()} + pax ${pax.toLocaleString()})<br>` +
    `Bracketed by ISA <span>${loD.key}°C</span> table (IOAT ${Math.round(loD.ioat*10)/10}°C) ` +
    `and ISA <span>${hiD.key}°C</span> table (IOAT ${Math.round(hiD.ioat*10)/10}°C) ` +
    `&nbsp;|&nbsp; fraction: <span>${Math.round(ioatFrac*100)}%</span>`;

  resultsEl.classList.add('visible');
}

// Live ISA hint
function updateISAHint() {
  const ioat  = parseFloat(document.getElementById('ioat').value);
  const altFt = parseFloat(document.getElementById('altitude').value) * 1000;
  const hint  = document.getElementById('isa-hint');
  if (!isNaN(ioat) && !isNaN(altFt) && altFt >= 0) {
    const dev = computeISADeviation(ioat, altFt);
    const sign = dev >= 0 ? '+' : '';
    hint.textContent = `ISA ${sign}${Math.round(dev * 10)/10}°C at entered altitude`;
  } else {
    hint.textContent = '';
  }
}

function updateWeight() {
  const fuel = parseFloat(document.getElementById('fuel').value) || 0;
  const pax  = parseFloat(document.getElementById('pax').value) || 0;
  const gross = 7442 + fuel + pax;
  const disp = document.getElementById('weight-display');
  const wbFuel  = document.getElementById('wb-fuel');
  const wbPax   = document.getElementById('wb-pax');
  const wbGross = document.getElementById('wb-gross');
  const hasFuel = document.getElementById('fuel').value !== '';
  const hasPax  = document.getElementById('pax').value !== '';
  if (hasFuel || hasPax) {
    disp.style.display = 'block';
    wbFuel.textContent  = fuel.toLocaleString();
    wbPax.textContent   = pax.toLocaleString();
    wbGross.textContent = gross.toLocaleString();
    wbGross.classList.toggle('gross-warn', gross > 10100);
  } else {
    disp.style.display = 'none';
  }
  updateHint();
}

function updateHint() {
  const ioat  = parseFloat(document.getElementById('ioat').value);
  const altFt = parseFloat(document.getElementById('altitude').value) * 1000;
  const fuel  = parseFloat(document.getElementById('fuel').value) || 0;
  const pax   = parseFloat(document.getElementById('pax').value) || 0;
  const gross = 7442 + fuel + pax;
  const hint  = document.getElementById('isa-hint');
  if (!isNaN(ioat) && !isNaN(altFt) && altFt >= 0) {
    hint.textContent = `IOAT ${ioat}°C  ·  ${altFt.toLocaleString()} ft  ·  ${gross.toLocaleString()} lbs gross`;
  } else {
    hint.textContent = '';
  }
}

function initializeEventHandlers() {
  const ioatInput = document.getElementById('ioat');
  const altitudeInput = document.getElementById('altitude');
  const fuelInput = document.getElementById('fuel');
  const paxInput = document.getElementById('pax');
  const calculateBtn = document.getElementById('calculate-btn');

  if (ioatInput) ioatInput.addEventListener('input', updateHint);
  if (altitudeInput) altitudeInput.addEventListener('input', updateHint);
  if (fuelInput) fuelInput.addEventListener('input', updateWeight);
  if (paxInput) paxInput.addEventListener('input', updateWeight);
  if (calculateBtn) calculateBtn.addEventListener('click', calculate);
}

initializeEventHandlers();

// Allow Enter to trigger calculation
document.addEventListener('keydown', e => {
  if (e.key === 'Enter') calculate();
});
