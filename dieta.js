"use strict";
/* Reto 90 · Dieta de la semana: la IA elige alimentos (mismo menú los 7 días, 4 comidas) y la app
   cuadra los gramos para clavar kcal y macros. Se guarda en S.aj.dieta; una por semana del reto. */

const MOMENTOS_DIETA = ["desayuno", "comida", "merienda", "cena"];
const ROLES = ["proteina", "carbohidrato", "grasa", "otro"];

function objetivosMacros() {
  const kcal = S.aj.objetivos.kcal || 2200, p = S.aj.objetivos.proteina || 175;
  const g = S.aj.objetivos.grasas || Math.round(kcal * 0.25 / 9 / 5) * 5;
  return { kcal, p, g, c: Math.max(0, Math.round((kcal - p * 4 - g * 9) / 4)) };
}
const macrosIng = i => { const f = (Number(i.gramos) || 0) / 100; return { kcal: i.kcal100 * f, p: i.prot100 * f, c: i.carb100 * f, g: i.grasa100 * f }; };
function sumar(ings) {
  return ings.reduce((t, i) => { const m = macrosIng(i); return { kcal: t.kcal + m.kcal, p: t.p + m.p, c: t.c + m.c, g: t.g + m.g }; }, { kcal: 0, p: 0, c: 0, g: 0 });
}
const todosIng = d => d.comidas.flatMap(c => c.ingredientes);
const redondearG = g => g >= 50 ? Math.round(g / 5) * 5 : Math.max(1, Math.round(g));

/* Escala los ingredientes de cada rol (no fijos) hasta que proteína, carbohidratos y grasas cuadran */
function cuadrarDieta(d, o) {
  const k = { proteina: "p", carbohidrato: "c", grasa: "g" };
  for (let it = 0; it < 25; it++) {
    for (const rol of ["proteina", "carbohidrato", "grasa"]) {
      const ings = todosIng(d).filter(i => i.rol === rol && !i.fijo);
      const aporte = sumar(ings)[k[rol]], falta = o[k[rol]] - sumar(todosIng(d))[k[rol]];
      if (aporte <= 0) continue;
      const f = Math.max(0.4, Math.min(2.2, (aporte + falta) / aporte));
      ings.forEach(i => { i.gramos = i.gramos * f; });
    }
  }
  todosIng(d).forEach(i => { i.gramos = redondearG(i.gramos); });
  return d;
}

const SCH_DIETA = obj({
  comidas: { type: "array", items: obj({
    momento: { type: "string", enum: MOMENTOS_DIETA }, nombre: { type: "string" }, preparacion: { type: "string" },
    ingredientes: { type: "array", items: obj({
      nombre: { type: "string" }, gramos: { type: "number" },
      kcal100: { type: "number" }, prot100: { type: "number" }, carb100: { type: "number" }, grasa100: { type: "number" },
      rol: { type: "string", enum: ROLES }, fijo: { type: "boolean" },
    }) },
  }) },
  consejos: { type: "string" },
});

const semanaActual = () => semanaDe(Math.max(1, Math.min(diaReto(), DURACION)));
let generandoDieta = false, errorDieta = "";

async function generarDieta(cambio = "") {
  if (!IA.hay()) { toast("Añade la API key de Gemini en Ajustes"); return abrirAjustes(); }
  generandoDieta = true; errorDieta = ""; render();
  const o = objetivosMacros(), previas = (S.aj.dietas_previas || []).slice(-4);
  try {
    const d = await llamarIA({
      system: `Eres un nutricionista deportivo. Diseñas la dieta de UN día que se repetirá igual los 7 días de la semana (meal prep), para un reto de recomposición corporal.
Exactamente 4 comidas, en este orden: desayuno, comida, merienda, cena.
- Desayuno: SIEMPRE crema de arroz con proteína whey (puedes añadir fruta, crema de cacahuete, cacao puro o canela).
- Merienda: SIEMPRE un batido de proteína whey (lo toma antes o después de entrenar; puede llevar leche desnatada o bebida vegetal, y plátano o copos de avena si hace falta para cuadrar).
- Comida y cena: platos reales, fáciles de cocinar en tanda para varios días, cocina española/mediterránea, ingredientes de supermercado (Mercadona). Mucha verdura y proteína magra.
Cada ingrediente: gramos en CRUDO/SECO (arroz, pasta, carne… sin cocinar; la leche en ml cuenta como g), sus valores por 100 g sacados de tablas nutricionales estándar (BEDCA/USDA o etiqueta típica de Mercadona) y su "rol": "proteina" (fuente principal de proteína), "carbohidrato", "grasa" (aceite, frutos secos, crema de cacahuete, aguacate) u "otro" (verduras, fruta de acompañamiento, especias, salsas ligeras). "fijo": true para cantidades que no deban escalarse (verduras, especias, leche del batido, 1 pieza de fruta); false para las fuentes principales.
Objetivo del día: ${o.kcal} kcal, ${o.p} g proteína, ${o.c} g carbohidratos, ${o.g} g grasas. Aproxímate; la app ajusta los gramos al final.
"preparacion": 1-2 frases prácticas. "consejos": 2-3 frases (meal prep, cómo conservar, qué hacer si tiene más hambre). En español, tuteando.`,
      texto: `${contextoUsuario()}\nSemana ${semanaActual()} del reto.${previas.length ? "\nPlatos de semanas anteriores (varía, no repitas comida y cena): " + previas.join("; ") : ""}${S.aj.dieta_prefs ? "\nPreferencias: " + S.aj.dieta_prefs : ""}${cambio ? "\nCambio que pide sobre la dieta actual: " + cambio + "\nDieta actual: " + (S.aj.dieta?.comidas || []).map(c => c.momento + ": " + c.nombre).join("; ") : ""}`,
      schema: SCH_DIETA,
    });
    guardarDietaNueva(d);
    await guardarAjustes();
    toast("Dieta de la semana lista");
  } catch (e) { errorDieta = e.message; }
  generandoDieta = false; render();
}
function guardarDietaNueva(d) {
  d.comidas = MOMENTOS_DIETA.map(m => d.comidas.find(c => c.momento === m)).filter(Boolean);
  d.comidas.forEach(c => c.ingredientes.forEach(i => { ["gramos", "kcal100", "prot100", "carb100", "grasa100"].forEach(k => { i[k] = Math.max(0, Number(i[k]) || 0); }); if (!ROLES.includes(i.rol)) i.rol = "otro"; }));
  cuadrarDieta(d, objetivosMacros());
  if (S.aj.dieta && S.aj.dieta.semana !== semanaActual()) {
    S.aj.dietas_previas = [...(S.aj.dietas_previas || []), S.aj.dieta.comidas.filter(c => c.momento === "comida" || c.momento === "cena").map(c => c.nombre).join(" / ")].slice(-8);
  }
  S.aj.dieta = { semana: semanaActual(), fecha: hoyISO(), comidas: d.comidas, consejos: d.consejos || "" };
}

/* Lo planificado para un momento (para comparar las fotos con la dieta) */
function planDe(momento) {
  const c = S.aj.dieta?.comidas.find(x => x.momento === momento);
  if (!c) return "";
  const t = sumar(c.ingredientes);
  return `${c.nombre} (${c.ingredientes.map(i => `${i.nombre} ${i.gramos} g`).join(", ")}; ≈${Math.round(t.kcal)} kcal, ${Math.round(t.p)} g prot)`;
}

const fmtG = g => g >= 1000 ? fmtNum(g / 1000, 2) + " kg" : Math.round(g) + " g";
function renderDieta(el, seg) {
  const d = S.aj.dieta, o = objetivosMacros(), sem = semanaActual(), vieja = d && d.semana !== sem;
  let h = seg;
  if (generandoDieta) {
    el.innerHTML = h + `<div class="card" style="margin-top:14px"><span class="cargando">Preparando tu dieta de la semana ${sem} y cuadrando los macros…</span></div>`; return;
  }
  if (errorDieta) h += `<div class="card" style="margin-top:14px;background:var(--bad-soft)"><p class="error" style="margin:0">${esc(errorDieta)}</p></div>`;
  if (!d) {
    el.innerHTML = h + `<div class="vacio" style="padding-top:28px"><h2>Tu dieta de la semana</h2>
      <p>Un menú de 4 comidas, igual los 7 días, con ${o.kcal} kcal: ${o.p} g de proteína, ${o.c} g de carbohidratos y ${o.g} g de grasas. Desayuno de crema de arroz con whey y batido de whey en la merienda.</p></div>
      <label>Preferencias (opcional)<input id="dietaPrefs" value="${esc(S.aj.dieta_prefs || "")}" placeholder="Ej: sin pescado, me gusta el pollo, no tengo microondas…"></label>
      <button class="btn acento ancho" data-acc="generarDieta">${ICO.ia} Crear la dieta de esta semana</button>`;
    return;
  }
  const t = sumar(todosIng(d));
  if (vieja && IA.hay() && !errorDieta) setTimeout(() => generarDieta(), 0); // semana nueva: se rehace sola
  if (vieja) h += `<div class="card acento" style="margin-top:14px"><b>Empieza la semana ${sem}</b><p class="pequeno" style="margin:4px 0 10px">Esta dieta es de la semana ${d.semana}. Genera la nueva (cambia comida y cena y mantiene el desayuno y el batido).</p><button class="btn chico acento" data-acc="generarDieta">${ICO.ia} Dieta de la semana ${sem}</button></div>`;
  const barra = (v, obj, txt) => `<div class="macro"><b>${Math.round(v)}${txt === "kcal" ? "" : " g"}</b> <span>/ ${obj}${txt === "kcal" ? " kcal" : " g " + txt}</span><div class="barra ${Math.abs(v - obj) <= obj * 0.03 ? "ok" : ""}"><i style="width:${Math.min(100, v / obj * 100)}%"></i></div></div>`;
  h += `<div class="entre" style="margin:16px 2px 8px"><h2>Semana ${d.semana} · igual los 7 días</h2></div>
    <div class="card"><div class="macros">${barra(t.kcal, o.kcal, "kcal")}${barra(t.p, o.p, "proteína")}${barra(t.c, o.c, "carbos")}${barra(t.g, o.g, "grasas")}</div></div>
    <div class="lista">` + d.comidas.map(c => {
      const m = sumar(c.ingredientes), nom = MOMENTOS.find(x => x.id === c.momento)?.txt || c.momento;
      return `<div class="card" style="margin:0"><div class="entre"><span class="pill acento">${esc(nom)}</span><span class="muted pequeno">${Math.round(m.kcal)} kcal · P ${Math.round(m.p)} · C ${Math.round(m.c)} · G ${Math.round(m.g)}</span></div>
        <h2 style="margin:10px 0 6px">${esc(c.nombre)}</h2>
        <ul class="ejs" style="list-style:none;padding:0;margin:0">${c.ingredientes.map(i => `<li class="entre" style="padding:6px 0;border-top:1px solid var(--line);font-size:14px"><span>${esc(i.nombre)}</span><b>${fmtG(i.gramos)}</b></li>`).join("")}</ul>
        ${c.preparacion ? `<p class="muted pequeno" style="margin:8px 0 0">${esc(c.preparacion)}</p>` : ""}</div>`;
    }).join("") + `</div>`;
  if (d.consejos) h += `<p class="muted pequeno" style="margin-top:12px">${esc(d.consejos)}</p>`;
  h += `<div class="fila" style="margin-top:12px"><button class="btn" data-acc="listaCompra">Lista de la compra</button><button class="btn" data-acc="cambiarDieta">${ICO.ia} Cambiar algo</button></div>
    <p class="muted pequeno">Gramos en crudo/seco. Los macros se calculan con los valores por 100 g de cada alimento; pesa con báscula de cocina.</p>`;
  el.innerHTML = h;
}
ACC.generarDieta = () => {
  const p = $("#dietaPrefs"); if (p) S.aj.dieta_prefs = p.value.trim();
  generarDieta();
};
ACC.cambiarDieta = () => abrirHoja(`<div class="hoja-cab"><h2>Cambiar la dieta</h2><button class="icono" data-acc="cerrar" aria-label="Cerrar">${ICO.x}</button></div>
  <label>¿Qué quieres cambiar?<input id="dietaCambio" placeholder="Ej: cambia la cena por algo con huevos, quita el salmón…"></label>
  <label>Preferencias fijas (se recuerdan cada semana)<input id="dietaPrefs2" value="${esc(S.aj.dieta_prefs || "")}" placeholder="Ej: sin pescado, presupuesto ajustado…"></label>
  <div class="hoja-pie"><button class="btn acento" data-acc="aplicarCambioDieta">${ICO.ia} Rehacer la dieta</button></div>`);
ACC.aplicarCambioDieta = () => {
  S.aj.dieta_prefs = $("#dietaPrefs2").value.trim();
  const c = $("#dietaCambio").value.trim() || "Hazme otra versión distinta";
  cerrarHoja(); generarDieta(c);
};
ACC.listaCompra = () => {
  const tot = new Map();
  todosIng(S.aj.dieta).forEach(i => { const k = normal(i.nombre); const x = tot.get(k) || { nombre: i.nombre, g: 0 }; x.g += i.gramos * 7; tot.set(k, x); });
  const lista = [...tot.values()].sort((a, b) => b.g - a.g);
  abrirHoja(`<div class="hoja-cab"><h2>Lista de la compra · 7 días</h2><button class="icono" data-acc="cerrar" aria-label="Cerrar">${ICO.x}</button></div>
    ${lista.map(x => `<div class="ajuste entre"><span>${esc(x.nombre)}</span><b>${fmtG(x.g)}</b></div>`).join("")}
    <div class="hoja-pie"><button class="btn primario" data-acc="copiarLista">Copiar lista</button></div>`);
  ACC.copiarLista = async () => {
    const txt = "Compra semana " + S.aj.dieta.semana + ":\n" + lista.map(x => `- ${x.nombre}: ${fmtG(x.g)}`).join("\n");
    try { await navigator.clipboard.writeText(txt); toast("Lista copiada"); } catch { toast("No se ha podido copiar"); }
  };
};
