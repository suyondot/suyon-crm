// Envoltura de la base D1 (14 dic 2026, «cada rato sale que el servidor está fallando»).
// 1) Si D1 responde «overloaded» (demasiado trabajo en 10 s) se reintenta la consulta 2 veces con una pausa corta,
//    en vez de mostrar «Algo falló en el servidor». Una consulta rechazada por sobrecarga no se ejecutó: reintentar es seguro.
// 2) Cuenta, por consulta, cuántas veces corre, cuánto tarda y cuántas filas lee (meta de D1). Se ve en GET /admin/db-top
//    (solo admin) para saber qué está cargando la base. Los números son de este servidor (cada servidor cuenta lo suyo).

const STATS = new Map();
let DESDE = 0; // en Workers Date.now() vale 0 fuera de una petición: se fija al primer uso
let REINTENTOS = 0;
let FALLAS = 0;

const reintentable = (e) => /overloaded|too many resources|storage caused object to be reset|network connection lost|internal error/i.test(String(e?.message || e));
const pausa = (ms) => new Promise((r) => setTimeout(r, ms));

const clave = (sql) => String(sql || '').replace(/\s+/g, ' ').trim().slice(0, 180);

function anotar(sql, meta, ms) {
  if (!DESDE) DESDE = Date.now();
  const k = clave(sql);
  let s = STATS.get(k);
  if (!s) {
    if (STATS.size > 400) return;
    s = { sql: k, n: 0, ms: 0, d1ms: 0, leidas: 0, escritas: 0, max_leidas: 0 };
    STATS.set(k, s);
  }
  s.n++;
  s.ms += ms;
  s.d1ms += Number(meta?.duration) || 0;
  const r = Number(meta?.rows_read) || 0;
  s.leidas += r;
  s.escritas += Number(meta?.rows_written) || 0;
  if (r > s.max_leidas) s.max_leidas = r;
}

async function conReintento(fn) {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (i >= 2 || !reintentable(e)) {
        if (reintentable(e)) FALLAS++;
        throw e;
      }
      REINTENTOS++;
      await pausa(300 * (i + 1) + Math.floor(Math.random() * 250));
    }
  }
}

function envolver(stmt, sql) {
  return {
    _s: stmt,
    _sql: sql,
    bind: (...a) => envolver(stmt.bind(...a), sql),
    async first(col) {
      const t = Date.now();
      const r = await conReintento(() => stmt.all());
      anotar(sql, r?.meta, Date.now() - t);
      const row = r?.results?.[0] ?? null;
      if (col === undefined) return row;
      return row ? (row[col] ?? null) : null;
    },
    async all() {
      const t = Date.now();
      const r = await conReintento(() => stmt.all());
      anotar(sql, r?.meta, Date.now() - t);
      return r;
    },
    async run() {
      const t = Date.now();
      const r = await conReintento(() => stmt.run());
      anotar(sql, r?.meta, Date.now() - t);
      return r;
    },
    raw: (o) => conReintento(() => stmt.raw(o)),
  };
}

export function envolverDB(db) {
  if (!db || db.__envuelta) return db;
  return {
    __envuelta: true,
    _db: db,
    prepare: (sql) => envolver(db.prepare(sql), sql),
    async batch(list) {
      const t = Date.now();
      const r = await conReintento(() => db.batch(list.map((s) => s?._s || s)));
      const ms = Date.now() - t;
      list.forEach((s, i) => anotar(s?._sql || 'batch', r?.[i]?.meta, i ? 0 : ms));
      return r;
    },
    exec: (q) => conReintento(() => db.exec(q)),
    dump: () => db.dump(),
    withSession: (...a) => db.withSession(...a),
  };
}

export function instalarEnvoltura(env) {
  if (env && env.DB && !env.DB.__envuelta) env.DB = envolverDB(env.DB);
  return env;
}

export function dbTop(orden = 'leidas', reset = false) {
  const lista = [...STATS.values()].sort((a, b) => (b[orden] || 0) - (a[orden] || 0)).slice(0, 40);
  const out = { desde: DESDE, segundos: Math.round((Date.now() - DESDE) / 1000), reintentos: REINTENTOS, fallas_sobrecarga: FALLAS, consultas: lista };
  if (reset) {
    STATS.clear();
    DESDE = Date.now();
    REINTENTOS = 0;
    FALLAS = 0;
  }
  return out;
}

// Memoria corta para pantallas que se piden seguido (Provincia, Control de guías): la misma respuesta por unos
// segundos en vez de volver a leer cientos de pedidos. Cualquier cambio (POST/PUT/PATCH/DELETE) la borra.
const MEMO = new Map();
export async function recordar(clave, segundos, fn) {
  const h = MEMO.get(clave);
  if (h && Date.now() - h.t < segundos * 1000) return h.v;
  const v = await fn();
  if (MEMO.size > 200) MEMO.clear();
  MEMO.set(clave, { t: Date.now(), v });
  return v;
}
export function olvidarMemo() {
  MEMO.clear();
}
