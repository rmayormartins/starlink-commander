// Uso: node build_starlink_json.js in.json out.json meta.json
//
// Le o JSON (OMM) do CelesTrak (GROUP=starlink&FORMAT=json) e gera:
//   - out.json : array consumido pelo dashboard [{name, noradId, line1, line2}]
//   - meta.json: {count, source, updatedAt}
//
// Por que JSON e nao TLE: desde 2026-07-11 os numeros de catalogo de 5 digitos
// acabaram. Objetos novos tem 100000+ e o CelesTrak nao os publica em TLE.
// O painel usa satellite.js 5, que le linhas TLE, entao as linhas sao montadas
// aqui a partir do OMM. Nelas o numero vai em Alpha-5 (100000 -> A0000), que so
// serve de recipiente: o numero real fica em noradId.

const fs = require("fs");

const ALPHA5 = "ABCDEFGHJKLMNPQRSTUVWXYZ"; // sem I e O
const ALPHA5_MAX = 339999;

function alpha5(n) {
  if (n < 100000) return String(n).padStart(5, "0");
  if (n > ALPHA5_MAX) return null;
  return ALPHA5[Math.floor(n / 10000) - 10] + String(n % 10000).padStart(4, "0");
}

function checksum(line) {
  let s = 0;
  for (const c of line) s += c >= "0" && c <= "9" ? Number(c) : c === "-" ? 1 : 0;
  return s % 10;
}

function num(o, k) {
  const v = Number(o[k]);
  if (o[k] === undefined || o[k] === null || o[k] === "" || !Number.isFinite(v)) {
    throw new Error(`campo ${k} ausente ou invalido`);
  }
  return v;
}

// 0.00098133 -> " 98133-3"
function expField(v) {
  if (v === 0) return " 00000+0";
  let e = Math.floor(Math.log10(Math.abs(v))) + 1;
  let m = Math.round((Math.abs(v) / 10 ** e) * 1e5);
  if (m === 100000) { m = 10000; e += 1; }
  if (e < -9) return " 00000+0";
  if (e > 9) throw new Error("expoente fora da faixa do TLE");
  return (v < 0 ? "-" : " ") + String(m).padStart(5, "0") + (e > 0 ? "+" : "-") + Math.abs(e);
}

function epochField(iso) {
  const m = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d):(\d\d(?:\.\d+)?)Z?$/.exec(iso || "");
  if (!m) throw new Error("EPOCH invalida");
  const [y, mo, d, h, mi, s] = m.slice(1).map(Number);
  let day = (Date.UTC(y, mo - 1, d) - Date.UTC(y, 0, 1)) / 86400000 + 1;
  let frac = Math.round(((h * 3600 + mi * 60 + s) / 86400) * 1e8);
  if (frac === 1e8) { frac = 0; day += 1; }
  return String(y % 100).padStart(2, "0") + String(day).padStart(3, "0") + "." + String(frac).padStart(8, "0");
}

function ommToTle(o) {
  const id = num(o, "NORAD_CAT_ID");
  const cat = alpha5(id);
  if (!cat) return null;
  const intl = /^\d{4}-\d{3}[A-Z]{1,3}$/.test(o.OBJECT_ID || "")
    ? o.OBJECT_ID.slice(2).replace("-", "") : "";
  const nd = num(o, "MEAN_MOTION_DOT");
  const ndot = (nd < 0 ? "-" : " ") + Math.abs(nd).toFixed(8).slice(1);
  const set = String(o.ELEMENT_SET_NO ?? 999).slice(-4).padStart(4);
  const rev = String(Number(o.REV_AT_EPOCH ?? 0) % 100000).padStart(5);
  const ang = k => num(o, k).toFixed(4).padStart(8);
  const l1 = `1 ${cat}${o.CLASSIFICATION_TYPE || "U"} ${intl.padEnd(8)} ${epochField(o.EPOCH)} ${ndot} ` +
    `${expField(num(o, "MEAN_MOTION_DDOT"))} ${expField(num(o, "BSTAR"))} 0 ${set}`;
  const ecc = String(Math.round(num(o, "ECCENTRICITY") * 1e7)).padStart(7, "0");
  const l2 = `2 ${cat} ${ang("INCLINATION")} ${ang("RA_OF_ASC_NODE")} ${ecc} ` +
    `${ang("ARG_OF_PERICENTER")} ${ang("MEAN_ANOMALY")} ${num(o, "MEAN_MOTION").toFixed(8).padStart(11)}${rev}`;
  if (l1.length !== 68 || l2.length !== 68) throw new Error("linha com tamanho invalido");
  return {
    name: String(o.OBJECT_NAME || `STARLINK-${id}`).trim(),
    noradId: String(id),
    line1: l1 + checksum(l1),
    line2: l2 + checksum(l2)
  };
}

function build(inputPath, outPath, metaPath) {
  const omm = JSON.parse(fs.readFileSync(inputPath, "utf8"));
  if (!Array.isArray(omm)) throw new Error("JSON do CelesTrak nao e uma lista");

  const list = [];
  let skipped = 0;
  for (const o of omm) {
    try {
      const t = ommToTle(o);
      if (t) list.push(t); else skipped++;
    } catch (e) {
      skipped++;
      console.warn(`Ignorado ${o && o.NORAD_CAT_ID}: ${e.message}`);
    }
  }

  // Nao troca dados bons por um download truncado ou com formato mudado
  if (list.length === 0 || skipped > omm.length * 0.05) {
    console.error(`Dados suspeitos em ${inputPath}: ${list.length} validos, ${skipped} ignorados`);
    process.exit(1);
  }

  list.sort((a, b) => Number(a.noradId) - Number(b.noradId));

  const meta = {
    count: list.length,
    source: "https://celestrak.org (GROUP=starlink)",
    updatedAt: new Date().toISOString()
  };

  fs.writeFileSync(outPath, JSON.stringify(list, null, 2));
  fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2));
  const novos = list.filter(t => Number(t.noradId) >= 100000).length;
  console.log(`Gerado: ${outPath} (${list.length} sats, ${novos} com numero 100000+, ${skipped} ignorados)`);
}

module.exports = { ommToTle, alpha5 };

if (require.main === module) {
  const [, , inPath, outPath, metaPath] = process.argv;
  if (!inPath || !outPath || !metaPath) {
    console.error("Uso: node build_starlink_json.js in.json out.json meta.json");
    process.exit(1);
  }
  build(inPath, outPath, metaPath);
}
