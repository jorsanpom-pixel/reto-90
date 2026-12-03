"use strict";
/* Reto 90: reto de cambio físico de 90 días.
   Comidas con foto (analizadas por IA), check-in semanal (peso + fotos), rutina por días con registro
   de cada serie y ajuste automático de pesos (reglas de doble progresión + revisión de la IA).
   Datos en Supabase (mismo proyecto y usuario que gastos/Foco/Vinted) o en este navegador en "modo prueba".
   El entrenamiento está en entreno.js. */

const SUPABASE_URL = "https://hloguitnfhiatvwnsbos.supabase.co";
const SUPABASE_KEY = "sb_publishable_mtFZV-I9R0h6La04pWZJ_g_nnm1sKBG";
const BUCKET = "reto";
const db = window.supabase ? window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY) : null;
const GEMINI_MODELS = ["gemini-3.8-flash", "gemini-3.7-flash", "gemini-flash-latest", "gemini-2.5-flash"];
const CLAUDE_MODEL = "claude-opus-5-5";

const DIA_MS = 86400000;
const DURACION = 90;
const DIAS_L = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const DIAS_C = ["D", "L", "M", "X", "J", "V", "S"];
const ORDEN_DIAS = [1, 2, 3, 4, 5, 6, 0];
const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const MOMENTOS = [
  { id: "desayuno", txt: "Desayuno" }, { id: "comida", txt: "Comida" }, { id: "merienda", txt: "Merienda" },
  { id: "cena", txt: "Cena" }, { id: "snack", txt: "Snack" },
];
const POSES = [{ id: "frente", txt: "Frente" }, { id: "lado", txt: "Lado" }, { id: "espalda", txt: "Espalda" }];
const ACTIVIDAD = { sedentaria: 1.35, ligera: 1.45, moderada: 1.55, alta: 1.7 };

const AJ_BASE = {
  nombre: "Jorge", inicio: null, comidas_dia: 4, objetivo: "recomposicion",
  perfil: { sexo: "h", edad: null, altura: null, peso_inicial: null, actividad: "moderada" },
  objetivos: { kcal: null, proteina: null },
  rutina: null,   // { dias: [{ id, nombre, semana:[1,3], ejercicios:[{ id, nombre, series, reps_min, reps_max, rir, descanso, tipo, incremento, peso, notas }] }] }
  plan: {},       // { [ej_id]: { peso, reps, motivo, origen: "ia"|"reglas"|"inicial", fecha } }
};

/* ---------- Utilidades ---------- */
const $ = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const clonar = o => JSON.parse(JSON.stringify(o));
const num = v => { const n = parseFloat(String(v ?? "").replace(",", ".")); return Number.isFinite(n) ? n : null; };
const fmtNum = (n, d = 1) => n == null ? "–" : (Math.round(n * 10 ** d) / 10 ** d).toString().replace(".", ",");
const kg = n => n == null ? "–" : fmtNum(n, 2) + " kg";
const ICO = {
  check: '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  flecha: '<svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg>',
  izq: '<svg viewBox="0 0 24 24"><path d="M15 6l-6 6 6 6"/></svg>',
  mas: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
  x: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  camara: '<svg viewBox="0 0 24 24"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>',
  papelera: '<svg viewBox="0 0 24 24"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg>',
  ia: '<svg viewBox="0 0 24 24"><path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/></svg>',
};

function isoLocal(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; }
const hoyISO = () => isoLocal(new Date());
function partes(iso) { const [y, m, d] = iso.split("-").map(Number); return [y, m - 1, d]; }
function diasEntre(a, b) { return Math.round((Date.UTC(...partes(b)) - Date.UTC(...partes(a))) / DIA_MS); }
function sumarDias(iso, n) { const [y, m, d] = partes(iso); return isoLocal(new Date(y, m, d + n)); }
function diaSemana(iso) { const [y, m, d] = partes(iso); return new Date(y, m, d).getDay(); }
function fechaLarga(iso) { const [, m, d] = partes(iso); return `${DIAS_L[diaSemana(iso)]} ${d} de ${MESES[m]}`; }
function fechaCorta(iso) { const [, m, d] = partes(iso); return `${d} ${MESES[m].slice(0, 3)}`; }

function toast(t) {
  const el = $("#toast"); el.textContent = t; el.classList.add("on");
  clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove("on"), 2600);
}
const LS = {
  get(k, def) { try { const v = localStorage.getItem("reto_" + k); return v == null ? def : JSON.parse(v); } catch { return def; } },
  set(k, v) { try { localStorage.setItem("reto_" + k, JSON.stringify(v)); return true; } catch { return false; } },
  del(k) { try { localStorage.removeItem("reto_" + k); } catch {} },
};

/* ---------- Datos ---------- */
const S = { aj: clonar(AJ_BASE), comidas: [], checkins: [], sesiones: [] };
let modo = null, user = null, tab = "hoy", fechaComidas = hoyISO();

const api = {
  async cargar(t) {
    if (modo === "local") return LS.get("t_" + t, []);
    const { data, error } = await db.from(t).select("*").order("fecha", { ascending: true }).order("created_at", { ascending: true });
    if (error) throw error;
    return data || [];
  },
  async insertar(t, row) {
    if (modo === "local") {
      const r = { id: uid(), created_at: new Date().toISOString(), ...row };
      const rows = LS.get("t_" + t, []); rows.push(r);
      if (!LS.set("t_" + t, rows)) throw new Error("el navegador se ha quedado sin espacio (modo prueba)");
      return r;
    }
    const { data, error } = await db.from(t).insert(row).select().single();
    if (error) throw error;
    return data;
  },
  async actualizar(t, id, patch) {
    if (modo === "local") {
      const rows = LS.get("t_" + t, []), r = rows.find(x => x.id === id);
      if (r) Object.assign(r, patch);
      LS.set("t_" + t, rows); return;
    }
    const { error } = await db.from(t).update(patch).eq("id", id);
    if (error) throw error;
  },
  async borrar(t, id) {
    if (modo === "local") { LS.set("t_" + t, LS.get("t_" + t, []).filter(x => x.id !== id)); return; }
    const { error } = await db.from(t).delete().eq("id", id);
    if (error) throw error;
  },
  async cargarAjustes() {
    if (modo === "local") return LS.get("ajustes", null);
    const { data, error } = await db.from("reto_ajustes").select("datos").maybeSingle();
    if (error) throw error;
    return data ? data.datos : null;
  },
  async guardarAjustes(datos) {
    if (modo === "local") { LS.set("ajustes", datos); return; }
    const { error } = await db.from("reto_ajustes").upsert({ user_id: user.id, datos, updated_at: new Date().toISOString() });
    if (error) throw error;
  },
  /* Fotos: en Supabase van al bucket privado; en modo prueba se guardan como dataURL pequeñas */
  async subirFoto(foto, carpeta) {
    if (modo === "local") return foto.mini;
    const path = `${user.id}/${carpeta}/${uid()}.jpg`;
    const blob = await (await fetch(foto.url)).blob();
    const { error } = await db.storage.from(BUCKET).upload(path, blob, { contentType: "image/jpeg", upsert: false });
    if (error) throw error;
    return path;
  },
  async borrarFotos(paths) {
    const p = (paths || []).filter(x => x && !x.startsWith("data:"));
    if (!p.length || modo === "local") return;
    await db.storage.from(BUCKET).remove(p);
  },
};

function errTxt(e) {
  const m = (e && e.message) || String(e);
  if (/does not exist|schema cache|relation|Bucket not found/i.test(m)) return "Faltan las tablas en Supabase: ejecuta crear-tablas-supabase.sql";
  if (/JWT|session/i.test(m)) return "Tu sesión ha caducado: vuelve a entrar";
  return m;
}

/* URLs de fotos: firmadas (1 h) y cacheadas */
const urlCache = new Map();
async function urlsFotos(paths) {
  const faltan = [...new Set(paths.filter(p => p && !p.startsWith("data:") && !(urlCache.get(p)?.hasta > Date.now())))];
  if (faltan.length && db && modo !== "local") {
    const { data } = await db.storage.from(BUCKET).createSignedUrls(faltan, 3600);
    (data || []).forEach(d => d.signedUrl && urlCache.set(d.path, { url: d.signedUrl, hasta: Date.now() + 3300000 }));
  }
  return p => !p ? "" : p.startsWith("data:") ? p : (urlCache.get(p)?.url || "");
}
async function hidratarFotos(raiz) {
  const imgs = [...raiz.querySelectorAll("img[data-foto]")];
  if (!imgs.length) return;
  const get = await urlsFotos(imgs.map(i => i.dataset.foto));
  imgs.forEach(i => { const u = get(i.dataset.foto); if (u) i.src = u; });
}
const imgFoto = (path, alt = "", extra = "") => path ? `<img data-foto="${esc(path)}" alt="${esc(alt)}" ${extra}>` : `<div class="ph"></div>`;

/* Redimensiona una imagen: versión para subir/IA (1280px) y miniatura para modo prueba */
function redimensionar(file) {
  return new Promise((ok, ko) => {
    const img = new Image(), u = URL.createObjectURL(file);
    img.onload = () => {
      const lienzo = max => {
        const s = Math.min(1, max / Math.max(img.width, img.height));
        const c = document.createElement("canvas"); c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height); return c;
      };
      const url = lienzo(1280).toDataURL("image/jpeg", .84);
      const mini = lienzo(640).toDataURL("image/jpeg", .72);
      URL.revokeObjectURL(u);
      ok({ mime: "image/jpeg", data: url.split(",")[1], url, mini });
    };
    img.onerror = () => { URL.revokeObjectURL(u); ko(new Error("Formato de imagen no compatible.")); };
    img.src = u;
  });
}
async function fotoABase64(path) {
  const get = await urlsFotos([path]);
  const blob = await (await fetch(get(path))).blob();
  const url = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(blob); });
  return { mime: "image/jpeg", data: url.split(",")[1] };
}

async function cargarTodo() {
  const [aj, comidas, checkins, sesiones] = await Promise.all([
    api.cargarAjustes(), api.cargar("reto_comidas"), api.cargar("reto_checkins"), api.cargar("reto_sesiones"),
  ]);
  S.aj = Object.assign(clonar(AJ_BASE), aj || {});
  S.aj.perfil = Object.assign(clonar(AJ_BASE.perfil), S.aj.perfil || {});
  S.aj.objetivos = Object.assign(clonar(AJ_BASE.objetivos), S.aj.objetivos || {});
  S.aj.plan = S.aj.plan || {};
  S.comidas = comidas; S.checkins = checkins; S.sesiones = sesiones;
}
async function guardarAjustes() {
  try { await api.guardarAjustes(S.aj); } catch (e) { toast("No se ha guardado: " + errTxt(e)); }
}

/* ---------- Lógica del reto ---------- */
function diaReto(iso = hoyISO()) { return S.aj.inicio ? diasEntre(S.aj.inicio, iso) + 1 : 0; }
function semanaDe(dia) { return Math.floor((dia - 1) / 7) + 1; }
const fechaDeDia = n => sumarDias(S.aj.inicio, n - 1);
const comidasDe = iso => S.comidas.filter(c => c.fecha === iso);
const sesionesDe = iso => S.sesiones.filter(s => s.fecha === iso);
function diaRutinaDe(iso) {
  const dias = S.aj.rutina?.dias || [];
  return dias.find(d => (d.semana || []).includes(diaSemana(iso))) || null;
}
function pesoActual() {
  const c = [...S.checkins].filter(c => c.peso).sort((a, b) => a.fecha.localeCompare(b.fecha)).pop();
  return c ? Number(c.peso) : num(S.aj.perfil.peso_inicial);
}
function estadoDia(iso) {
  const hoy = hoyISO();
  if (iso > hoy) return "futuro";
  const nC = comidasDe(iso).length, toca = !!diaRutinaDe(iso), entrenado = sesionesDe(iso).length > 0;
  const okComidas = nC >= S.aj.comidas_dia, okEntreno = !toca || entrenado;
  if (okComidas && okEntreno) return "completo";
  if (nC || entrenado) return "parcial";
  return iso === hoy ? "vacio" : "fallo";
}
function racha() {
  let n = 0, iso = hoyISO();
  if (estadoDia(iso) !== "completo") iso = sumarDias(iso, -1);
  while (S.aj.inicio && iso >= S.aj.inicio && estadoDia(iso) === "completo") { n++; iso = sumarDias(iso, -1); }
  return n;
}
/* Check-in: uno por semana del reto (semanas 1-13) y uno final el día 90 (semana 14) */
function checkinPendiente() {
  const d = diaReto();
  if (d < 1) return null;
  if (d >= DURACION) return S.checkins.some(c => c.semana === 14) ? null : 14;
  const s = semanaDe(d);
  return S.checkins.some(c => c.semana === s) ? null : s;
}
const nombreSemana = s => s === 14 ? "Check-in final" : s === 1 ? "Semana 1 (punto de partida)" : `Semana ${s}`;

function calcObjetivos(p, peso) {
  const w = peso ?? num(p.peso_inicial), h = num(p.altura), a = num(p.edad);
  if (!w || !h || !a) return null;
  const bmr = 10 * w + 6.25 * h - 5 * a + (p.sexo === "m" ? -161 : 5);
  const mant = bmr * (ACTIVIDAD[p.actividad] || 1.55);
  return { kcal: Math.round(mant * 0.9 / 50) * 50, proteina: Math.round(w * 2 / 5) * 5, mantenimiento: Math.round(mant / 50) * 50 };
}
function totalesDia(iso) {
  const t = { kcal: 0, proteina: 0, carbohidratos: 0, grasas: 0, n: 0 };
  comidasDe(iso).forEach(c => { const a = c.analisis; if (a && !a.error) { t.kcal += a.kcal || 0; t.proteina += a.proteina || 0; t.carbohidratos += a.carbohidratos || 0; t.grasas += a.grasas || 0; t.n++; } });
  return t;
}

/* ---------- IA ---------- */
const IA = {
  prov: () => localStorage.getItem("reto_k_prov") || "gemini",
  clave(p = IA.prov()) {
    return localStorage.getItem("reto_k_" + p) || localStorage.getItem((p === "gemini" ? "vl_gemini_key" : "vl_claude_key")) || "";
  },
  hay: () => !!IA.clave(),
};
function limpiarJson(t) {
  const a = t.indexOf("{"), b = t.lastIndexOf("}");
  if (a < 0 || b <= a) throw new Error("La IA no ha devuelto una respuesta válida. Prueba otra vez.");
  try { return JSON.parse(t.slice(a, b + 1)); } catch { throw new Error("La IA ha devuelto un JSON roto. Prueba otra vez."); }
}
const SATURADO = [500, 502, 503, 529];
async function postJson(url, headers, body, quien, onWait) {
  const esperas = [3, 8];
  for (let i = 0; ; i++) {
    let r;
    try { r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) }); }
    catch { throw new Error(`No he podido conectar con ${quien}. Revisa tu conexión.`); }
    if (SATURADO.includes(r.status) && i < esperas.length) { onWait && onWait(); await sleep(esperas[i] * 1000); continue; }
    const j = await r.json().catch(() => ({}));
    if (r.ok) return j;
    const msg = j?.error?.message || ("Error " + r.status);
    const e = new Error(
      SATURADO.includes(r.status) ? `${quien} está saturado ahora mismo. Prueba en un par de minutos.` :
      (r.status === 401 || r.status === 403 || /api key not valid|API_KEY_INVALID/i.test(msg)) ? `La API key de ${quien} no es válida. Cámbiala en Ajustes.` :
      r.status === 429 ? `Límite de uso de ${quien} alcanzado. Espera un minuto.` : `${quien} ${r.status}: ${msg}`);
    e.status = r.status; throw e;
  }
}
async function llamarIA({ system, texto, imagenes = [], schema, onEstado }) {
  const p = IA.prov(), key = IA.clave(p);
  if (!key) throw new Error("Falta la API key de la IA. Añádela en Ajustes.");
  if (p === "claude") {
    const content = [];
    imagenes.forEach((img, i) => { content.push({ type: "text", text: "Foto " + (i + 1) }); content.push({ type: "image", source: { type: "base64", media_type: img.mime, data: img.data } }); });
    content.push({ type: "text", text: texto });
    const r = await postJson("https://api.anthropic.com/v1/messages", {
      "x-api-key": key, "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true",
    }, { model: CLAUDE_MODEL, max_tokens: 12000, output_config: { effort: "medium", format: { type: "json_schema", schema } }, system, messages: [{ role: "user", content }] },
    "Claude", () => onEstado && onEstado("Claude está saturado, reintentando…"));
    if (r.stop_reason === "refusal") throw new Error("Claude ha rechazado la petición.");
    return limpiarJson((r.content || []).filter(b => b.type === "text").map(b => b.text).join(""));
  }
  const parts = [];
  imagenes.forEach((img, i) => { parts.push({ text: "Foto " + (i + 1) }); parts.push({ inlineData: { mimeType: img.mime, data: img.data } }); });
  parts.push({ text: texto });
  const body = {
    systemInstruction: { parts: [{ text: system + "\n\nDevuelve SOLO un objeto JSON válido que cumpla este JSON Schema (todas las claves obligatorias):\n" + JSON.stringify(schema) }] },
    contents: [{ role: "user", parts }], generationConfig: { responseMimeType: "application/json" },
  };
  let r = null;
  for (const m of GEMINI_MODELS) {
    try {
      r = await postJson(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`, { "x-goog-api-key": key }, body, "Gemini",
        () => onEstado && onEstado("Gemini está saturado, reintentando…"));
      break;
    } catch (e) {
      if (m === GEMINI_MODELS.at(-1) || !(SATURADO.includes(e.status) || e.status === 429 || e.status === 404)) throw e;
    }
  }
  if (r.promptFeedback?.blockReason) throw new Error(`Gemini ha bloqueado la petición (${r.promptFeedback.blockReason}).`);
  const cand = (r.candidates || [])[0];
  if (!cand) throw new Error("Gemini no ha devuelto respuesta. Prueba otra vez.");
  return limpiarJson((cand.content?.parts || []).filter(x => x.text && !x.thought).map(x => x.text).join(""));
}
const obj = (props, extra = {}) => ({ type: "object", properties: props, required: Object.keys(props), additionalProperties: false, ...extra });
const SCH_COMIDA = obj({
  es_comida: { type: "boolean" }, plato: { type: "string" },
  kcal: { type: "integer" }, proteina: { type: "integer" }, carbohidratos: { type: "integer" }, grasas: { type: "integer" },
  nota: { type: "integer", description: "1-10: lo bien que encaja con el objetivo de recomposición" },
  comentario: { type: "string" },
});
const SCH_SEMANA = obj({
  resumen: { type: "string" }, bien: { type: "array", items: { type: "string" } }, mejorar: { type: "array", items: { type: "string" } },
  kcal_sugeridas: { type: "integer" }, motivo_kcal: { type: "string" },
});
function contextoUsuario() {
  const p = S.aj.perfil, o = S.aj.objetivos;
  return `Usuario: ${p.sexo === "m" ? "mujer" : "hombre"}${p.edad ? ", " + p.edad + " años" : ""}${p.altura ? ", " + p.altura + " cm" : ""}${pesoActual() ? ", " + fmtNum(pesoActual()) + " kg" : ""}. ` +
    `Objetivo del reto de 90 días: recomposición corporal (perder grasa y ganar músculo a la vez). ` +
    `Objetivos diarios: ${o.kcal ? o.kcal + " kcal" : "kcal sin definir"}, ${o.proteina ? o.proteina + " g de proteína" : "proteína sin definir"}. Día ${diaReto()} de ${DURACION}.`;
}

/* ---------- Navegación y hojas ---------- */
function irA(t) {
  tab = t;
  document.querySelectorAll(".tabs button").forEach(b => b.classList.toggle("activo", b.dataset.tab === t));
  ["hoy", "comidas", "entreno", "progreso"].forEach(x => $("#t" + x[0].toUpperCase() + x.slice(1)).classList.toggle("oculto", x !== t));
  render();
  window.scrollTo(0, 0);
}
function render() {
  const d = diaReto();
  $("#cabDia").textContent = !S.aj.inicio ? "Reto 90" : d < 1 ? `Empieza en ${1 - d} días` : d > DURACION ? "Reto terminado" : `Día ${d} · Semana ${semanaDe(d)}`;
  if (tab === "hoy") renderHoy();
  if (tab === "comidas") renderComidas();
  if (tab === "entreno") renderEntreno();
  if (tab === "progreso") renderProgreso();
}
const dlg = $("#dlg");
function abrirHoja(html) {
  $("#dlgCuerpo").innerHTML = `<div class="asa"></div>` + html;
  if (!dlg.open) dlg.showModal();
  dlg.scrollTop = 0;
  hidratarFotos(dlg);
}
function cerrarHoja() { if (dlg.open) dlg.close(); }
dlg.addEventListener("click", e => { if (e.target === dlg) cerrarHoja(); });

/* Acciones con data-acc (delegación) */
const ACC = {};
document.addEventListener("click", e => {
  const b = e.target.closest("[data-acc]");
  if (!b || b.disabled) return;
  const f = ACC[b.dataset.acc];
  if (f) { e.preventDefault(); f(b, e); }
});
document.querySelectorAll(".tabs button").forEach(b => b.addEventListener("click", () => irA(b.dataset.tab)));

/* ---------- Hoy ---------- */
function renderHoy() {
  const el = $("#tHoy");
  if (!S.aj.inicio) return renderInicio(el);
  const hoy = hoyISO(), d = diaReto(), pct = Math.min(100, Math.max(0, (d - 1) / DURACION * 100));
  const nC = comidasDe(hoy).length, meta = S.aj.comidas_dia;
  const diaR = diaRutinaDe(hoy), entrenado = sesionesDe(hoy).length > 0, pend = checkinPendiente();
  const borrador = LS.get("borrador_" + (user?.id || "local"), null);
  const t = totalesDia(hoy), o = S.aj.objetivos;
  let h = "";
  if (d < 1) {
    h += `<div class="heroe"><div class="dia-grande"><span class="num">${1 - d}</span><span class="de">días para empezar</span></div>
      <p class="sub">El reto arranca el ${fechaLarga(S.aj.inicio)}. Mientras, deja lista la rutina en Entreno.</p></div>`;
  } else {
    h += `<div class="heroe">
      <div class="dia-grande"><span class="num">${Math.min(d, DURACION)}</span><span class="de">de ${DURACION}</span></div>
      <div class="barra"><i style="width:${pct}%"></i></div>
      <div class="entre muted pequeno"><span>${d > DURACION ? "Reto completado" : `Semana ${semanaDe(d)} de 13`}</span><span>Racha: ${racha()} ${racha() === 1 ? "día" : "días"}</span></div>
    </div>`;
  }
  if (borrador) {
    h += `<button class="tarea" data-acc="continuarSesion" style="margin-top:12px;background:var(--accent-soft)">
      <span class="marca-t" style="border-color:var(--accent)"></span>
      <span class="txt"><b>Entreno a medias: ${esc(borrador.dia_nombre)}</b><span>Toca para continuar donde lo dejaste</span></span><span class="flecha">${ICO.flecha}</span></button>`;
  }
  h += `<h3>Hoy</h3><div class="lista">`;
  h += `<button class="tarea ${nC >= meta ? "hecha" : ""}" data-acc="subirComida">
    <span class="marca-t">${nC >= meta ? ICO.check : ""}</span>
    <span class="txt"><b>Fotos de las comidas · ${nC}/${meta}</b><span>${t.n ? `${t.kcal} kcal · ${t.proteina} g proteína${o.kcal ? ` de ${o.kcal} / ${o.proteina} g` : ""}` : "Haz una foto antes de comer"}</span></span>
    <span class="flecha">${ICO.camara}</span></button>`;
  if (!S.aj.rutina) {
    h += `<button class="tarea" data-acc="tab" data-tab="entreno"><span class="marca-t"></span>
      <span class="txt"><b>Sube tu rutina</b><span>La IA la revisa y te propone cambios</span></span><span class="flecha">${ICO.flecha}</span></button>`;
  } else if (diaR || entrenado) {
    const s = sesionesDe(hoy)[0];
    h += `<button class="tarea ${entrenado ? "hecha" : ""}" data-acc="${entrenado ? "verSesion" : "empezarDia"}" data-id="${entrenado ? s.id : diaR.id}">
      <span class="marca-t">${entrenado ? ICO.check : ""}</span>
      <span class="txt"><b>${entrenado ? "Entreno hecho: " + esc(s.dia_nombre) : "Entreno: " + esc(diaR.nombre)}</b><span>${entrenado ? (s.duracion_min ? s.duracion_min + " min · " : "") + "toca para ver los ajustes" : diaR.ejercicios.length + " ejercicios · toca para empezar"}</span></span>
      <span class="flecha">${ICO.flecha}</span></button>`;
  } else {
    h += `<div class="tarea hecha" style="cursor:default"><span class="marca-t">${ICO.check}</span>
      <span class="txt"><b>Descanso</b><span>Hoy no toca entreno. Camina y duerme bien.</span></span></div>`;
  }
  if (pend) {
    h += `<button class="tarea" data-acc="nuevoCheckin" data-semana="${pend}"><span class="marca-t"></span>
      <span class="txt"><b>${pend === 14 ? "Check-in final" : "Check-in semanal"}</b><span>Peso, cintura y 3 fotos del físico · ${esc(nombreSemana(pend))}</span></span><span class="flecha">${ICO.camara}</span></button>`;
  } else if (d >= 1) {
    const ult = [...S.checkins].sort((a, b) => b.semana - a.semana)[0];
    if (ult) h += `<div class="tarea hecha" style="cursor:default"><span class="marca-t">${ICO.check}</span>
      <span class="txt"><b>Check-in de la semana hecho</b><span>${ult.peso ? kg(Number(ult.peso)) + " · " : ""}el próximo el ${fechaLarga(fechaDeDia(semanaDe(d) * 7 + 1))}</span></span></div>`;
  }
  h += `</div>`;

  // Rejilla de 90 días
  h += `<h3>Los 90 días</h3><div class="card"><div class="rejilla">`;
  for (let i = 1; i <= DURACION; i++) {
    const iso = fechaDeDia(i), est = estadoDia(iso);
    h += `<button class="celda ${est} ${iso === hoy ? "hoy" : ""}" data-acc="verDia" data-fecha="${iso}" aria-label="Día ${i}: ${est}" title="Día ${i} · ${fechaCorta(iso)}"></button>`;
  }
  h += `</div><div class="leyenda"><span><i style="background:var(--accent)"></i>Completo</span><span><i style="background:color-mix(in srgb,var(--accent) 35%,var(--sunken))"></i>A medias</span><span><i style="background:color-mix(in srgb,var(--bad) 18%,var(--sunken))"></i>Sin registro</span></div></div>`;
  h += `<p class="muted pequeno">Un día cuenta como completo con ${meta} fotos de comida y, si toca, el entreno hecho.</p>`;
  el.innerHTML = h;
}
function renderInicio(el) {
  const p = S.aj.perfil;
  el.innerHTML = `<div class="heroe"><div class="dia-grande"><span class="num">90</span><span class="de">días</span></div>
    <p class="sub">Cada día: fotos de lo que comes. Cada semana: peso y fotos del físico. Y tu rutina, con los pesos ajustados sesión a sesión.</p></div>
    <form id="fInicio" class="card">
      <h2>Empezamos</h2><p class="muted pequeno">Con esto calculo tus calorías y proteína para la recomposición. Lo puedes cambiar luego en Ajustes.</p>
      <div class="fila"><label>Fecha de inicio<input name="inicio" type="date" value="${hoyISO()}" required></label>
        <label>Fotos de comida al día<select name="comidas_dia">${[2, 3, 4, 5, 6].map(n => `<option ${n === S.aj.comidas_dia ? "selected" : ""}>${n}</option>`).join("")}</select></label></div>
      <div class="fila"><label>Peso (kg)<input name="peso" inputmode="decimal" value="${esc(p.peso_inicial ?? "")}" required></label>
        <label>Altura (cm)<input name="altura" inputmode="numeric" value="${esc(p.altura ?? "")}" required></label></div>
      <div class="fila"><label>Edad<input name="edad" inputmode="numeric" value="${esc(p.edad ?? "")}" required></label>
        <label>Sexo<select name="sexo"><option value="h">Hombre</option><option value="m" ${p.sexo === "m" ? "selected" : ""}>Mujer</option></select></label></div>
      <label>Actividad fuera del gimnasio<select name="actividad">
        <option value="sedentaria">Sedentaria (oficina, pocos pasos)</option><option value="ligera">Ligera (5-7k pasos)</option>
        <option value="moderada" selected>Moderada (8-10k pasos)</option><option value="alta">Alta (trabajo físico, +12k pasos)</option></select></label>
      <button class="btn acento ancho" type="submit">Empezar el reto</button>
    </form>`;
  $("#fInicio").onsubmit = async e => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    S.aj.inicio = f.inicio; S.aj.comidas_dia = Number(f.comidas_dia);
    Object.assign(S.aj.perfil, { peso_inicial: num(f.peso), altura: num(f.altura), edad: num(f.edad), sexo: f.sexo, actividad: f.actividad });
    const o = calcObjetivos(S.aj.perfil);
    if (o && !S.aj.objetivos.kcal) S.aj.objetivos = { kcal: o.kcal, proteina: o.proteina };
    await guardarAjustes();
    render();
    toast(S.aj.objetivos.kcal ? `Objetivo: ${S.aj.objetivos.kcal} kcal y ${S.aj.objetivos.proteina} g de proteína al día` : "Reto creado");
  };
}
ACC.tab = b => irA(b.dataset.tab);
ACC.verDia = b => { fechaComidas = b.dataset.fecha; irA("comidas"); };

/* ---------- Comidas ---------- */
const momentoAhora = () => { const h = new Date().getHours() + new Date().getMinutes() / 60; return h < 11 ? "desayuno" : h < 16.5 ? "comida" : h < 19.5 ? "merienda" : "cena"; };
const claseNota = n => n >= 8 ? "alta" : n >= 5 ? "media" : "baja";
let vistaCom = "registro";
ACC.vistaCom = b => { vistaCom = b.dataset.v; renderComidas(); };
function renderComidas() {
  const el = $("#tComidas"), iso = fechaComidas, hoy = hoyISO();
  const seg = `<div class="momentos" style="margin:12px 0 0"><button class="chip ${vistaCom === "registro" ? "sel" : ""}" data-acc="vistaCom" data-v="registro">Registro</button><button class="chip ${vistaCom === "dieta" ? "sel" : ""}" data-acc="vistaCom" data-v="dieta">Dieta de la semana</button></div>`;
  if (vistaCom === "dieta") return renderDieta(el, seg);
  const lista = comidasDe(iso).sort((a, b) => MOMENTOS.findIndex(m => m.id === a.momento) - MOMENTOS.findIndex(m => m.id === b.momento) || a.created_at.localeCompare(b.created_at));
  const t = totalesDia(iso), o = S.aj.objetivos, d = diaReto(iso);
  let h = seg + `<div class="nav-fecha">
    <button class="icono" data-acc="diaComidas" data-n="-1" aria-label="Día anterior">${ICO.izq}</button>
    <div class="centro"><b>${iso === hoy ? "Hoy" : iso === sumarDias(hoy, -1) ? "Ayer" : fechaCorta(iso)}</b><span>${fechaLarga(iso)}${d >= 1 && d <= DURACION ? " · día " + d : ""}</span></div>
    <button class="icono" data-acc="diaComidas" data-n="1" aria-label="Día siguiente" ${iso >= hoy ? "disabled style='opacity:.3'" : ""}>${ICO.flecha}</button></div>`;
  h += `<div class="card"><div class="macros">
    <div class="macro"><b>${t.kcal}</b> <span>${o.kcal ? "/ " + o.kcal + " kcal" : "kcal"}</span>
      <div class="barra ${o.kcal && t.kcal <= o.kcal ? "" : ""}"><i style="width:${o.kcal ? Math.min(100, t.kcal / o.kcal * 100) : 0}%"></i></div></div>
    <div class="macro"><b>${t.proteina} g</b> <span>${o.proteina ? "/ " + o.proteina + " g proteína" : "proteína"}</span>
      <div class="barra ok"><i style="width:${o.proteina ? Math.min(100, t.proteina / o.proteina * 100) : 0}%"></i></div></div>
  </div><p class="muted pequeno" style="margin:4px 0 0">${lista.length}/${S.aj.comidas_dia} fotos · carbohidratos ${t.carbohidratos} g · grasas ${t.grasas} g${t.n < lista.length ? " · algunas sin analizar" : ""}</p></div>`;
  h += `<div class="fila" style="margin-bottom:14px"><button class="btn acento" data-acc="subirComida">${ICO.camara} Hacer foto</button><button class="btn" data-acc="subirComidaGaleria">Desde la galería</button></div>`;
  if (!lista.length) h += `<div class="vacio"><h2>Sin comidas este día</h2><p>Haz la foto justo antes de comer, con todo el plato a la vista.</p></div>`;
  h += `<div class="lista">` + lista.map(c => {
    const a = c.analisis, m = MOMENTOS.find(x => x.id === c.momento)?.txt || c.momento;
    let info;
    if (analizando.has(c.id)) info = `<b>${esc(m)}</b><span class="cargando">Analizando la foto…</span>`;
    else if (!a) info = `<b>${esc(m)}</b><div class="meta">Sin analizar</div><div class="acciones">${IA.hay() ? `<button class="btn chico" data-acc="reanalizar" data-id="${c.id}">${ICO.ia} Analizar</button>` : ""}<button class="icono" data-acc="borrarComida" data-id="${c.id}" aria-label="Borrar">${ICO.papelera}</button></div>`;
    else if (a.error) info = `<b>${esc(m)}</b><div class="meta" style="color:var(--bad)">${esc(a.error)}</div><div class="acciones"><button class="btn chico" data-acc="reanalizar" data-id="${c.id}">Reintentar</button><button class="icono" data-acc="borrarComida" data-id="${c.id}" aria-label="Borrar">${ICO.papelera}</button></div>`;
    else info = `<div class="entre"><b>${esc(a.plato || m)}</b><span class="nota-ia ${claseNota(a.nota)}" title="Encaje con tu objetivo">${a.nota}</span></div>
      <div class="meta">${esc(m)} · ${a.kcal} kcal · ${a.proteina} g prot · ${a.carbohidratos} g carb · ${a.grasas} g grasa</div>
      <p>${esc(a.comentario)}</p>${c.nota ? `<p class="muted pequeno" style="margin-top:4px">Tu nota: ${esc(c.nota)}</p>` : ""}
      <div class="acciones"><button class="btn chico fantasma" data-acc="reanalizar" data-id="${c.id}">Repetir análisis</button><button class="icono" data-acc="borrarComida" data-id="${c.id}" aria-label="Borrar">${ICO.papelera}</button></div>`;
    return `<div class="comida">${imgFoto(c.foto, m)}<div class="info">${info}</div></div>`;
  }).join("") + `</div>`;
  el.innerHTML = h;
  hidratarFotos(el);
}
ACC.diaComidas = b => { const n = sumarDias(fechaComidas, Number(b.dataset.n)); if (n <= hoyISO()) { fechaComidas = n; renderComidas(); } };
ACC.subirComida = () => $("#inFotoComida").click();
ACC.subirComidaGaleria = () => $("#inFotoGaleria").click();
let fotoPendiente = null;
async function elegirFotoComida(file) {
  if (!file) return;
  try { fotoPendiente = await redimensionar(file); } catch (e) { return toast(e.message); }
  const fecha = tab === "comidas" ? fechaComidas : hoyISO(), sel = momentoAhora();
  abrirHoja(`<div class="hoja-cab"><h2>Nueva comida</h2><button class="icono" data-acc="cerrar" aria-label="Cerrar">${ICO.x}</button></div>
    <img class="vista-foto" src="${fotoPendiente.url}" alt="">
    <div class="momentos" id="momentos">${MOMENTOS.map(m => `<button class="chip ${m.id === sel ? "sel" : ""}" data-acc="momento" data-m="${m.id}" type="button">${m.txt}</button>`).join("")}</div>
    <label>Algo que no se vea en la foto (opcional)<input id="notaComida" placeholder="Ej: con 1 cucharada de aceite, ración doble…"></label>
    <p class="muted pequeno">${fecha === hoyISO() ? "Se guarda en el día de hoy." : "Se guarda en el " + fechaLarga(fecha) + "."}${IA.hay() ? " La IA calcula calorías y proteína al guardarla." : " Añade una API key en Ajustes para que la IA analice las fotos."}</p>
    <div class="hoja-pie"><button class="btn acento" data-acc="guardarComida" data-fecha="${fecha}">Guardar${IA.hay() ? " y analizar" : ""}</button></div>`);
}
$("#inFotoComida").onchange = e => { elegirFotoComida(e.target.files[0]); e.target.value = ""; };
$("#inFotoGaleria").onchange = e => { elegirFotoComida(e.target.files[0]); e.target.value = ""; };
ACC.cerrar = () => cerrarHoja();
ACC.momento = b => { b.parentElement.querySelectorAll(".chip").forEach(c => c.classList.toggle("sel", c === b)); };
const analizando = new Set(), fotosEnMemoria = new Map();
ACC.guardarComida = async b => {
  if (!fotoPendiente) return;
  b.disabled = true; b.textContent = "Guardando…";
  const momento = $("#momentos .chip.sel")?.dataset.m || "comida", nota = $("#notaComida").value.trim();
  try {
    const foto = await api.subirFoto(fotoPendiente, "comidas");
    const row = await api.insertar("reto_comidas", { fecha: b.dataset.fecha, momento, foto, nota, analisis: null });
    S.comidas.push(row);
    fotosEnMemoria.set(row.id, { mime: fotoPendiente.mime, data: fotoPendiente.data });
    fotoPendiente = null; cerrarHoja();
    fechaComidas = row.fecha;
    if (tab !== "comidas") irA("comidas"); else render();
    if (IA.hay()) analizarComida(row);
  } catch (e) { toast("No se ha guardado: " + errTxt(e)); b.disabled = false; b.textContent = "Guardar"; }
};
async function analizarComida(row) {
  analizando.add(row.id); if (tab === "comidas") renderComidas();
  let analisis;
  try {
    const img = fotosEnMemoria.get(row.id) || (row.foto.startsWith("data:") ? { mime: "image/jpeg", data: row.foto.split(",")[1] } : await fotoABase64(row.foto));
    const otras = comidasDe(row.fecha).filter(c => c.id !== row.id && c.analisis && !c.analisis.error);
    const llevas = otras.reduce((t, c) => ({ kcal: t.kcal + c.analisis.kcal, prot: t.prot + c.analisis.proteina }), { kcal: 0, prot: 0 });
    analisis = await llamarIA({
      system: `Eres un nutricionista deportivo. Analizas la foto de una comida y estimas sus macros con la mayor precisión posible:
identifica cada alimento, estima la ración por el tamaño del plato, cubiertos y manos, y suma aceite o salsas visibles.
Si la persona añade una nota, tenla en cuenta. Si la foto no es comida, es_comida=false y el resto a 0.
"nota" (1-10): lo bien que encaja con la recomposición corporal (proteína suficiente, comida real, calorías razonables para ese momento del día).
"comentario": 1-2 frases en español, tuteando, concretas y útiles (qué añadir o cambiar la próxima vez), sin sermones.`,
      texto: `${contextoUsuario()}\nMomento: ${row.momento}. Lo que lleva hoy antes de esta comida: ${llevas.kcal} kcal y ${llevas.prot} g de proteína.${planDe(row.momento) ? "\nLo que tenía planificado en su dieta para este momento: " + planDe(row.momento) + ". Comenta si se ajusta al plan." : ""}${row.nota ? "\nNota de la persona: " + row.nota : ""}`,
      imagenes: [img], schema: SCH_COMIDA,
    });
    if (analisis.es_comida === false) analisis = { error: "No parece una foto de comida." };
  } catch (e) { analisis = { error: e.message }; }
  analizando.delete(row.id);
  const r = S.comidas.find(c => c.id === row.id);
  if (r) { r.analisis = analisis; try { await api.actualizar("reto_comidas", row.id, { analisis }); } catch (e) { toast(errTxt(e)); } }
  render();
}
ACC.reanalizar = b => {
  if (!IA.hay()) return abrirAjustes();
  const r = S.comidas.find(c => c.id === b.dataset.id); if (r) analizarComida(r);
};
ACC.borrarComida = async b => {
  if (!confirm("¿Borrar esta comida y su foto?")) return;
  const r = S.comidas.find(c => c.id === b.dataset.id); if (!r) return;
  try { await api.borrar("reto_comidas", r.id); await api.borrarFotos([r.foto]); } catch (e) { return toast(errTxt(e)); }
  S.comidas = S.comidas.filter(c => c.id !== r.id); render();
};

/* ---------- Progreso y check-in semanal ---------- */
function graficaLinea(puntos, { unidad = "", alto = 170 } = {}) {
  if (puntos.length < 2) return `<p class="muted pequeno">Con dos registros o más verás la gráfica.</p>`;
  const W = 360, H = alto, pl = 34, pr = 12, pt = 14, pb = 24;
  const ys = puntos.map(p => p.y), min = Math.min(...ys), max = Math.max(...ys), rango = (max - min) || 1;
  const x = i => pl + i * (W - pl - pr) / (puntos.length - 1), y = v => pt + (1 - (v - min) / rango) * (H - pt - pb);
  const d = puntos.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.y).toFixed(1)}`).join("");
  const area = d + `L${x(puntos.length - 1)},${H - pb}L${pl},${H - pb}Z`;
  const marcas = [max, (max + min) / 2, min];
  return `<svg class="grafica" viewBox="0 0 ${W} ${H}" role="img" aria-label="Gráfica">
    ${marcas.map(v => `<line class="eje" x1="${pl}" x2="${W - pr}" y1="${y(v)}" y2="${y(v)}"/><text x="0" y="${y(v) + 4}">${fmtNum(v)}${unidad}</text>`).join("")}
    <path class="area" d="${area}"/><path class="linea" d="${d}"/>
    ${puntos.map((p, i) => `<circle class="punto" cx="${x(i)}" cy="${y(p.y)}" r="4"><title>${esc(p.label)}: ${fmtNum(p.y)}${unidad}</title></circle>`).join("")}
    <text x="${pl}" y="${H - 6}">${esc(puntos[0].label)}</text><text x="${W - pr}" y="${H - 6}" text-anchor="end">${esc(puntos.at(-1).label)}</text>
  </svg>`;
}
let comparar = { a: null, b: null, pose: "frente" };
function renderProgreso() {
  const el = $("#tProgreso");
  if (!S.aj.inicio) { el.innerHTML = `<div class="vacio"><h2>Primero empieza el reto</h2><p>Ve a Hoy y rellena tus datos.</p></div>`; return; }
  const cks = [...S.checkins].sort((a, b) => a.semana - b.semana);
  const p0 = num(S.aj.perfil.peso_inicial), pa = pesoActual();
  const cint = cks.filter(c => c.cintura), c0 = cint[0] ? Number(cint[0].cintura) : null, ca = cint.at(-1) ? Number(cint.at(-1).cintura) : null;
  const dHoy = Math.min(diaReto(), DURACION);
  let diasComida = 0, entrenosHechos = 0, entrenosToca = 0;
  for (let i = 1; i <= dHoy; i++) {
    const iso = fechaDeDia(i);
    if (comidasDe(iso).length >= S.aj.comidas_dia) diasComida++;
    if (diaRutinaDe(iso)) { entrenosToca++; if (sesionesDe(iso).length) entrenosHechos++; }
  }
  const pend = checkinPendiente();
  let h = `<h3 style="margin-top:14px">Resumen</h3><div class="datos">
    <div class="dato"><b>${pa ? fmtNum(pa) : "–"}</b><span>kg ahora</span></div>
    <div class="dato"><b>${p0 && pa ? (pa - p0 > 0 ? "+" : "") + fmtNum(pa - p0) : "–"}</b><span>kg desde el inicio</span></div>
    <div class="dato"><b>${c0 != null && ca != null && cint.length > 1 ? (ca - c0 > 0 ? "+" : "") + fmtNum(ca - c0) : "–"}</b><span>cm de cintura</span></div>
    <div class="dato"><b>${dHoy ? Math.round(diasComida / dHoy * 100) : 0}%</b><span>días con todas las comidas</span></div>
    <div class="dato"><b>${entrenosHechos}/${entrenosToca}</b><span>entrenos hechos</span></div>
    <div class="dato"><b>${S.sesiones.length}</b><span>sesiones en total</span></div></div>`;
  h += pend ? `<button class="btn acento ancho" style="margin-top:14px" data-acc="nuevoCheckin" data-semana="${pend}">${ICO.camara} Hacer el ${pend === 14 ? "check-in final" : "check-in de la semana " + pend}</button>`
            : `<button class="btn ancho" style="margin-top:14px" data-acc="nuevoCheckin" data-semana="${semanaDe(Math.max(1, dHoy))}">Repetir el check-in de esta semana</button>`;

  const pts = [];
  if (p0 && !cks.some(c => c.semana === 1 && c.peso)) pts.push({ label: "Inicio", y: p0 });
  cks.filter(c => c.peso).forEach(c => pts.push({ label: c.semana === 14 ? "Final" : "S" + c.semana, y: Number(c.peso) }));
  h += `<h3>Peso</h3><div class="card">${graficaLinea(pts, { unidad: "" })}</div>`;

  const conFotos = cks.filter(c => (c.fotos || []).some(Boolean));
  if (conFotos.length) {
    if (!conFotos.find(c => c.id === comparar.a)) comparar.a = conFotos[0].id;
    if (!conFotos.find(c => c.id === comparar.b)) comparar.b = conFotos.at(-1).id;
    const A = conFotos.find(c => c.id === comparar.a), B = conFotos.find(c => c.id === comparar.b), ip = POSES.findIndex(p => p.id === comparar.pose);
    const opts = sel => conFotos.map(c => `<option value="${c.id}" ${c.id === sel ? "selected" : ""}>${esc(c.semana === 14 ? "Final" : "Semana " + c.semana)}</option>`).join("");
    h += `<h3>Antes y ahora</h3><div class="card">
      <div class="momentos">${POSES.map(p => `<button class="chip ${p.id === comparar.pose ? "sel" : ""}" data-acc="pose" data-p="${p.id}">${p.txt}</button>`).join("")}</div>
      <div class="comparar">
        <figure>${imgFoto(A.fotos[ip], "")}<figcaption><select data-cmp="a">${opts(A.id)}</select></figcaption></figure>
        <figure>${imgFoto(B.fotos[ip], "")}<figcaption><select data-cmp="b">${opts(B.id)}</select></figcaption></figure>
      </div></div>`;
  }
  const ultRev = [...cks].reverse().find(c => c.analisis && !c.analisis.error);
  if (ultRev) h += `<h3>Revisión de la IA · ${esc(ultRev.semana === 14 ? "final" : "semana " + ultRev.semana)}</h3><div class="card">${htmlRevision(ultRev)}</div>`;

  h += `<h3>Check-ins</h3>`;
  h += cks.length ? `<div class="lista">` + [...cks].reverse().map(c => `<div class="checkin">
      <div class="entre"><b>${esc(nombreSemana(c.semana))}</b><span class="muted pequeno">${fechaCorta(c.fecha)}</span></div>
      <div class="muted pequeno">${c.peso ? kg(Number(c.peso)) : "Sin peso"}${c.cintura ? " · cintura " + fmtNum(Number(c.cintura)) + " cm" : ""}${c.nota ? " · " + esc(c.nota) : ""}</div>
      ${(c.fotos || []).some(Boolean) ? `<div class="mini-fotos">${c.fotos.map(f => f ? imgFoto(f, "") : "").join("")}</div>` : ""}
      <div class="acciones" style="display:flex;gap:6px;margin-top:8px">
        ${IA.hay() ? `<button class="btn chico fantasma" data-acc="revisarSemana" data-id="${c.id}">${ICO.ia} ${c.analisis && !c.analisis.error ? "Repetir revisión" : "Revisión IA"}</button>` : ""}
        <button class="icono" data-acc="borrarCheckin" data-id="${c.id}" aria-label="Borrar">${ICO.papelera}</button></div>
    </div>`).join("") + `</div>` : `<p class="muted">Aún no hay check-ins. El primero (semana 1) es tu punto de partida.</p>`;
  el.innerHTML = h;
  el.querySelectorAll("select[data-cmp]").forEach(s => s.onchange = () => { comparar[s.dataset.cmp] = s.value; renderProgreso(); });
  hidratarFotos(el);
}
function htmlRevision(c) {
  const a = c.analisis;
  if (revisando.has(c.id)) return `<span class="cargando">La IA está revisando la semana…</span>`;
  const sugerida = a.kcal_sugeridas && S.aj.objetivos.kcal && Math.abs(a.kcal_sugeridas - S.aj.objetivos.kcal) >= 50;
  return `<p>${esc(a.resumen)}</p>
    ${a.bien?.length ? `<p class="pequeno"><b>Bien:</b> ${a.bien.map(esc).join(" · ")}</p>` : ""}
    ${a.mejorar?.length ? `<p class="pequeno"><b>A mejorar:</b> ${a.mejorar.map(esc).join(" · ")}</p>` : ""}
    ${sugerida ? `<div class="card acento" style="margin:8px 0 0;padding:12px 14px"><p class="pequeno" style="margin-bottom:8px">Propone pasar de ${S.aj.objetivos.kcal} a <b>${a.kcal_sugeridas} kcal</b>: ${esc(a.motivo_kcal)}</p>
      <button class="btn chico acento" data-acc="aplicarKcal" data-k="${a.kcal_sugeridas}">Aplicar ${a.kcal_sugeridas} kcal</button></div>` : ""}`;
}
ACC.pose = b => { comparar.pose = b.dataset.p; renderProgreso(); };
ACC.aplicarKcal = async b => { S.aj.objetivos.kcal = Number(b.dataset.k); await guardarAjustes(); toast("Objetivo actualizado: " + b.dataset.k + " kcal"); render(); };

let ckFotos = [null, null, null], ckPose = 0;
ACC.nuevoCheckin = b => {
  const semana = Number(b.dataset.semana), previo = S.checkins.find(c => c.semana === semana);
  ckFotos = [null, null, null];
  abrirHoja(`<div class="hoja-cab"><h2>${esc(nombreSemana(semana))}</h2><button class="icono" data-acc="cerrar" aria-label="Cerrar">${ICO.x}</button></div>
    <p class="muted pequeno">En ayunas, después de ir al baño. Fotos con la misma luz, sitio y distancia cada semana.${previo ? " <b>Ya hay un check-in de esta semana: este lo sustituye.</b>" : ""}</p>
    <div class="fila"><label>Peso (kg)<input id="ckPeso" inputmode="decimal" placeholder="${pesoActual() ? fmtNum(pesoActual()) : "75,0"}"></label>
      <label>Cintura (cm, opcional)<input id="ckCintura" inputmode="decimal" placeholder="a la altura del ombligo"></label></div>
    <div class="fotos3" id="ckHuecos">${POSES.map((p, i) => `<button class="hueco-foto" data-acc="fotoPose" data-i="${i}" type="button">${ICO.camara}<span>${p.txt}</span></button>`).join("")}</div>
    <label style="margin-top:12px">Cómo te has sentido (opcional)<input id="ckNota" placeholder="Energía, sueño, hambre, molestias…"></label>
    <div class="hoja-pie"><button class="btn acento" data-acc="guardarCheckin" data-semana="${semana}" data-previo="${previo?.id || ""}">Guardar check-in</button></div>`);
};
ACC.fotoPose = b => { ckPose = Number(b.dataset.i); $("#inFotoFisico").click(); };
$("#inFotoFisico").onchange = async e => {
  const f = e.target.files[0]; e.target.value = ""; if (!f) return;
  try { ckFotos[ckPose] = await redimensionar(f); } catch (er) { return toast(er.message); }
  const hueco = document.querySelector(`#ckHuecos [data-i="${ckPose}"]`);
  if (hueco) { hueco.classList.add("lleno"); hueco.innerHTML = `<img src="${ckFotos[ckPose].url}" alt="">`; }
};
ACC.guardarCheckin = async b => {
  const peso = num($("#ckPeso").value), cintura = num($("#ckCintura").value);
  if (!peso && !ckFotos.some(Boolean)) return toast("Pon al menos el peso o una foto");
  b.disabled = true; b.textContent = "Subiendo…";
  try {
    const fotos = [];
    for (const f of ckFotos) fotos.push(f ? await api.subirFoto(f, "fisico") : "");
    const semana = Number(b.dataset.semana);
    const row = await api.insertar("reto_checkins", { fecha: hoyISO(), semana, peso, cintura, fotos, nota: $("#ckNota").value.trim(), analisis: null });
    if (b.dataset.previo) {
      const prev = S.checkins.find(c => c.id === b.dataset.previo);
      await api.borrar("reto_checkins", b.dataset.previo); if (prev) await api.borrarFotos(prev.fotos);
      S.checkins = S.checkins.filter(c => c.id !== b.dataset.previo);
    }
    S.checkins.push(row); ckFotos = [null, null, null];
    cerrarHoja(); toast("Check-in guardado");
    irA("progreso");
    if (IA.hay() && semana > 1) revisarSemana(row);
  } catch (e) { toast("No se ha guardado: " + errTxt(e)); b.disabled = false; b.textContent = "Guardar check-in"; }
};
const revisando = new Set();
async function revisarSemana(c) {
  revisando.add(c.id); if (!c.analisis) c.analisis = {}; render();
  const desde = sumarDias(c.fecha, -7);
  const dias = []; for (let iso = sumarDias(desde, 1); iso <= c.fecha; iso = sumarDias(iso, 1)) dias.push(iso);
  const resumenDias = dias.map(iso => { const t = totalesDia(iso); return `${iso}: ${comidasDe(iso).length} fotos, ${t.kcal} kcal, ${t.proteina} g prot (${t.n} analizadas)${diaRutinaDe(iso) ? sesionesDe(iso).length ? ", entreno hecho" : ", entreno NO hecho" : ""}`; });
  const pesos = [...S.checkins].sort((a, b) => a.semana - b.semana).filter(x => x.peso).map(x => `S${x.semana}: ${x.peso} kg${x.cintura ? ", cintura " + x.cintura : ""}`);
  let analisis;
  try {
    analisis = await llamarIA({
      system: `Eres un entrenador y nutricionista que acompaña un reto de recomposición corporal de 90 días. Revisas la última semana con datos objetivos.
Para recomposición: una bajada de peso de 0-0,5 % por semana es ideal; si baja más del 1 %/semana, sube calorías; si sube peso y cintura, baja 100-200 kcal; si el peso está estable y la cintura baja, va perfecto.
Sé concreto y breve, en español, tuteando. "bien" y "mejorar": 1-3 puntos cortos cada uno. kcal_sugeridas = las kcal diarias que recomiendas (igual a las actuales si no hace falta cambiar).`,
      texto: `${contextoUsuario()}\nPeso inicial: ${S.aj.perfil.peso_inicial} kg.\nHistórico de check-ins: ${pesos.join("; ") || "sin pesos"}.\nÚltima semana:\n${resumenDias.join("\n")}${c.nota ? "\nNota de la persona: " + c.nota : ""}\nSesiones de fuerza en total: ${S.sesiones.length}.`,
      schema: SCH_SEMANA,
    });
  } catch (e) { analisis = { error: e.message }; toast(e.message); }
  revisando.delete(c.id);
  c.analisis = analisis;
  try { await api.actualizar("reto_checkins", c.id, { analisis }); } catch (e) { toast(errTxt(e)); }
  render();
}
ACC.revisarSemana = b => { const c = S.checkins.find(x => x.id === b.dataset.id); if (c) revisarSemana(c); };
ACC.borrarCheckin = async b => {
  if (!confirm("¿Borrar este check-in y sus fotos?")) return;
  const c = S.checkins.find(x => x.id === b.dataset.id); if (!c) return;
  try { await api.borrar("reto_checkins", c.id); await api.borrarFotos(c.fotos); } catch (e) { return toast(errTxt(e)); }
  S.checkins = S.checkins.filter(x => x.id !== c.id); render();
};

/* ---------- Ajustes ---------- */
function abrirAjustes() {
  const p = S.aj.perfil, o = S.aj.objetivos, calc = calcObjetivos(p, pesoActual());
  const kg_ = IA.clave("gemini"), kc = IA.clave("claude"), prov = IA.prov();
  abrirHoja(`<div class="hoja-cab"><h2>Ajustes</h2><button class="icono" data-acc="cerrar" aria-label="Cerrar">${ICO.x}</button></div>
    <form id="fAjustes">
      <h3 style="margin-top:0">Reto</h3>
      <div class="fila"><label>Fecha de inicio<input name="inicio" type="date" value="${esc(S.aj.inicio || hoyISO())}"></label>
        <label>Fotos de comida al día<select name="comidas_dia">${[2, 3, 4, 5, 6].map(n => `<option ${n === S.aj.comidas_dia ? "selected" : ""}>${n}</option>`).join("")}</select></label></div>
      <h3>Tus datos</h3>
      <div class="fila"><label>Peso inicial (kg)<input name="peso" inputmode="decimal" value="${esc(p.peso_inicial ?? "")}"></label>
        <label>Altura (cm)<input name="altura" inputmode="numeric" value="${esc(p.altura ?? "")}"></label></div>
      <div class="fila"><label>Edad<input name="edad" inputmode="numeric" value="${esc(p.edad ?? "")}"></label>
        <label>Sexo<select name="sexo"><option value="h">Hombre</option><option value="m" ${p.sexo === "m" ? "selected" : ""}>Mujer</option></select></label></div>
      <label>Actividad fuera del gimnasio<select name="actividad">${Object.keys(ACTIVIDAD).map(a => `<option value="${a}" ${a === p.actividad ? "selected" : ""}>${a[0].toUpperCase() + a.slice(1)}</option>`).join("")}</select></label>
      <h3>Objetivos diarios</h3>
      <div class="fila"><label>Calorías<input name="kcal" inputmode="numeric" value="${esc(o.kcal ?? "")}"></label>
        <label>Proteína (g)<input name="proteina" inputmode="numeric" value="${esc(o.proteina ?? "")}"></label></div>
      ${calc ? `<p class="muted pequeno">Calculado con tu peso actual: mantenimiento ≈ ${calc.mantenimiento} kcal → recomposición ${calc.kcal} kcal (-10 %) y ${calc.proteina} g de proteína (2 g/kg). <button class="btn chico fantasma" type="button" data-acc="recalcular" data-k="${calc.kcal}" data-p="${calc.proteina}">Usar estos</button></p>` : ""}
      <h3>Inteligencia artificial</h3>
      <div class="momentos"><button type="button" class="chip ${prov === "gemini" ? "sel" : ""}" data-acc="prov" data-p="gemini">Gemini ${kg_ ? "✓" : ""}</button>
        <button type="button" class="chip ${prov === "claude" ? "sel" : ""}" data-acc="prov" data-p="claude">Claude ${kc ? "✓" : ""}</button></div>
      <label>Nueva API key (opcional)<input name="clave" type="password" autocomplete="off" placeholder="${prov === "gemini" ? (kg_ ? "Ya hay una guardada" : "aistudio.google.com/apikey") : (kc ? "Ya hay una guardada" : "console.anthropic.com")}"></label>
      <p class="muted pequeno">Las claves se guardan solo en este navegador, nunca en Supabase ni en GitHub.${localStorage.getItem("vl_gemini_key") && !localStorage.getItem("reto_k_gemini") ? " Se usa la de Gemini de Vinted Lister." : ""}</p>
      <div class="hoja-pie"><button class="btn primario" type="submit">Guardar</button></div>
    </form>
    <div class="hoja-pie"><button class="btn fantasma" data-acc="salir">${modo === "local" ? "Salir del modo prueba" : "Cerrar sesión"}</button></div>`);
  $("#fAjustes").onsubmit = async e => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target)), provSel = $("#fAjustes .chip.sel")?.dataset.p || "gemini";
    if (f.clave) {
      const k = f.clave.trim();
      if (provSel === "claude" && !k.startsWith("sk-ant-")) return toast("Eso no parece una API key de Anthropic (empieza por sk-ant-)");
      if (provSel === "gemini" && (k.length < 20 || /\s/.test(k))) return toast("Eso no parece una API key de Gemini");
      localStorage.setItem("reto_k_" + provSel, k);
    }
    localStorage.setItem("reto_k_prov", provSel);
    S.aj.inicio = f.inicio || S.aj.inicio; S.aj.comidas_dia = Number(f.comidas_dia);
    Object.assign(S.aj.perfil, { peso_inicial: num(f.peso), altura: num(f.altura), edad: num(f.edad), sexo: f.sexo, actividad: f.actividad });
    S.aj.objetivos = { kcal: num(f.kcal), proteina: num(f.proteina) };
    await guardarAjustes(); cerrarHoja(); render(); toast("Ajustes guardados");
  };
}
ACC.recalcular = b => { const f = $("#fAjustes"); f.kcal.value = b.dataset.k; f.proteina.value = b.dataset.p; };
ACC.prov = b => { b.parentElement.querySelectorAll(".chip").forEach(c => c.classList.toggle("sel", c === b)); };
$("#btnAjustes").onclick = abrirAjustes;
ACC.salir = async () => {
  if (modo === "local") LS.del("modo"); else if (db) await db.auth.signOut();
  cerrarHoja(); user = null; modo = null; mostrarLogin();
};

/* ---------- Arranque ---------- */
function mostrarLogin() { $("#vApp").classList.add("oculto"); $("#vLogin").classList.remove("oculto"); }
async function entrar(m, u) {
  modo = m; user = u || null;
  if (m === "local") LS.set("modo", "local");
  $("#badgeLocal").classList.toggle("oculto", m !== "local");
  $("#vLogin").classList.add("oculto"); $("#vApp").classList.remove("oculto");
  try { await cargarTodo(); } catch (e) { toast(errTxt(e)); }
  irA(tab);
}
$("#fLogin").onsubmit = async e => {
  e.preventDefault();
  if (!db) return toast("No se ha podido cargar Supabase. Revisa la conexión.");
  const { data, error } = await db.auth.signInWithPassword({ email: $("#email").value.trim(), password: $("#pass").value });
  if (error) { $("#loginErr").textContent = "No se ha podido entrar: " + error.message; $("#loginErr").classList.remove("oculto"); return; }
  $("#pass").value = ""; $("#loginErr").classList.add("oculto");
  entrar("supabase", data.user);
};
$("#btnLocal").onclick = () => entrar("local");
async function arrancar() {
  if (LS.get("modo", null) === "local") return entrar("local");
  if (db) { const { data } = await db.auth.getSession(); if (data.session) return entrar("supabase", data.session.user); }
  mostrarLogin();
}
document.addEventListener("visibilitychange", () => { if (!document.hidden && modo) render(); });
