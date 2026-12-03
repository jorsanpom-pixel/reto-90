"use strict";
/* Reto 90 · Entreno: rutina por días, sesión con registro de cada serie (peso, reps, RIR),
   progresión automática (reglas de doble progresión + revisión de la IA), importar rutina con IA y editor. */

const TIPOS = { compuesto: "Compuesto", aislamiento: "Aislamiento", peso_corporal: "Peso corporal" };
const normal = s => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
const claveBorrador = () => "borrador_" + (user?.id || "local");
const redondear = (v, paso = 0.5) => Math.max(0, Math.round(v / paso) * paso);
const diasTxt = d => (d.semana || []).length ? ORDEN_DIAS.filter(x => d.semana.includes(x)).map(x => DIAS_L[x].slice(0, 3)).join(" · ") : "Sin día fijo";
const rango = e => e.reps_min === e.reps_max ? `${e.reps_min}` : `${e.reps_min}-${e.reps_max}`;
function buscarEj(id) {
  for (const d of S.aj.rutina?.dias || []) { const e = d.ejercicios.find(x => x.id === id); if (e) return { dia: d, ej: e }; }
  return null;
}

/* Historial de un ejercicio (más reciente primero): [{ fecha, series:[{peso,reps,rir}] }] */
function historial(ej) {
  const n = normal(ej.nombre);
  return [...S.sesiones].sort((a, b) => b.fecha.localeCompare(a.fecha) || b.created_at.localeCompare(a.created_at))
    .map(s => { const e = (s.ejercicios || []).find(x => x.id === ej.id) || (s.ejercicios || []).find(x => !x.id && normal(x.nombre) === n); return e && e.series.length ? { fecha: s.fecha, series: e.series } : null; })
    .filter(Boolean);
}
const pesoTrabajo = sesion => Math.max(0, ...sesion.series.map(s => Number(s.peso) || 0));
const e1rm = s => (Number(s.peso) || 0) * (1 + (Number(s.reps) || 0) / 30);

/* ---------- Progresión por reglas (doble progresión con RIR) ---------- */
function reglas(ej, hist) {
  const inc = Number(ej.incremento) || (ej.tipo === "compuesto" ? 2.5 : ej.tipo === "peso_corporal" ? 0 : 1);
  const ult = hist[0];
  if (!ult) return { peso: num(ej.peso) || null, reps: ej.reps_min,
    motivo: `Primera vez: elige un peso con el que hagas ${rango(ej)} reps dejando ${ej.rir} en la recámara.` };
  const w = pesoTrabajo(ult), series = ult.series, mitad = Math.ceil(ej.series / 2);
  const completas = series.length >= ej.series && series.every(s => s.reps >= ej.reps_max);
  const bajo = series.filter(s => s.reps < ej.reps_min).length;
  const rirPrim = series[0].rir, faciles = series.every(s => s.rir != null && s.rir >= 3);
  if (ej.tipo === "peso_corporal" && !w) {
    if (completas) return { peso: 0, reps: ej.reps_max, motivo: `Llegas a ${ej.reps_max} en todas: añade lastre (2,5-5 kg) o pasa a una variante más difícil.` };
    const obj = Math.min(ej.reps_max, Math.min(...series.map(s => s.reps)) + 1);
    return { peso: 0, reps: obj, motivo: `Intenta ${obj} reps en cada serie.` };
  }
  if (completas && rirPrim !== 0) {
    const sube = faciles ? inc * 2 : inc;
    return { peso: redondear(w + sube), reps: ej.reps_min,
      motivo: `Todas las series a ${ej.reps_max} reps${faciles ? " y sobradas" : ""}: subes ${fmtNum(sube)} kg y vuelves a ${ej.reps_min}.` };
  }
  if (completas) return { peso: w, reps: ej.reps_max, motivo: "Llegaste al tope, pero al fallo en la primera serie: consolida este peso una sesión más." };
  if (bajo >= mitad) {
    const prev = hist[1];
    if (prev && pesoTrabajo(prev) >= w && prev.series.filter(s => s.reps < ej.reps_min).length >= mitad)
      return { peso: redondear(w * 0.9, inc || 0.5), reps: ej.reps_min, motivo: "Dos sesiones sin llegar al mínimo: bajas un 10 % para recuperar repeticiones y técnica." };
    return { peso: w, reps: ej.reps_min, motivo: `Mantén ${kg(w)} y busca llegar a ${ej.reps_min} reps en todas las series.` };
  }
  const obj = Math.min(ej.reps_max, Math.max(ej.reps_min, Math.min(...series.map(s => s.reps)) + 1));
  return { peso: w, reps: obj, motivo: `Mantén ${kg(w)} e intenta ${obj} reps en cada serie.` };
}

const SCH_AJUSTE = obj({
  ajustes: { type: "array", items: obj({ ej_id: { type: "string" }, peso: { type: "number" }, reps: { type: "integer" }, motivo: { type: "string" } }) },
  comentario: { type: "string" },
});
async function ajustarPesos(sesion, onEstado) {
  const items = [];
  for (const e of sesion.ejercicios) {
    const b = buscarEj(e.id); if (!b) continue;
    const hist = historial(b.ej);
    items.push({ ej: b.ej, hist, antes: S.aj.plan[b.ej.id]?.peso ?? null, regla: reglas(b.ej, hist) });
  }
  if (!items.length) return { origen: "reglas", comentario: "", ajustes: [] };
  let ia = null, error = null;
  if (IA.hay()) {
    try {
      onEstado && onEstado("La IA está ajustando los pesos…");
      const datos = items.map(({ ej, hist, regla }) => ({
        ej_id: ej.id, nombre: ej.nombre, tipo: ej.tipo, series_objetivo: ej.series, rango_reps: rango(ej), rir_objetivo: ej.rir, incremento_kg: ej.incremento,
        historial: hist.slice(0, 5).map(h => ({ fecha: h.fecha, series: h.series.map(s => ({ peso: s.peso, reps: s.reps, rir: s.rir })) })),
        propuesta_reglas: regla,
      }));
      ia = await llamarIA({
        system: `Eres un entrenador de fuerza experto en recomposición corporal. Decides el peso y las repeticiones objetivo de la PRÓXIMA sesión de cada ejercicio con sobrecarga progresiva (doble progresión: primero repeticiones dentro del rango, luego peso).
Reglas: no subas más del incremento indicado salvo que el RIR registrado sea 3 o más en todas las series (entonces hasta el doble). Si el RIR de la primera serie es 0, no subas. Si no llega al mínimo del rango en la mitad de las series dos sesiones seguidas, baja un 5-10 %. En recomposición hay un ligero déficit calórico: estancarse una sesión es normal, no bajes por un mal día aislado.
Parte de "propuesta_reglas" y cámbiala solo si el historial lo justifica (tendencia, fatiga, RIR). Redondea a 0,5 kg. En peso corporal deja peso 0 y ajusta reps.
"motivo": una frase corta en español, tuteando. "comentario": 1-2 frases sobre la sesión de hoy (qué ha ido bien y en qué fijarse). Devuelve un ajuste por cada ej_id recibido.`,
        texto: `${contextoUsuario()}\nSemana ${semanaDe(Math.max(1, diaReto()))} del reto. Sesión de hoy: ${sesion.dia_nombre}, ${sesion.duracion_min || "?"} min.\nEjercicios:\n${JSON.stringify(datos)}`,
        schema: SCH_AJUSTE, onEstado,
      });
    } catch (e) { error = e.message; }
  }
  const ajustes = items.map(({ ej, hist, antes, regla }) => {
    let r = regla, origen = "reglas";
    const a = ia?.ajustes?.find(x => x.ej_id === ej.id);
    const w = hist[0] ? pesoTrabajo(hist[0]) : null;
    // La IA solo manda si su propuesta es razonable (±20 % del último peso de trabajo)
    if (a && Number.isFinite(a.peso) && a.peso >= 0 && a.reps > 0 && (!w || Math.abs(a.peso - w) <= w * 0.2 + 0.01)) {
      r = { peso: redondear(a.peso), reps: a.reps, motivo: a.motivo }; origen = "ia";
    }
    S.aj.plan[ej.id] = { peso: r.peso, reps: r.reps, motivo: r.motivo, origen, fecha: sesion.fecha };
    return { ej_id: ej.id, nombre: ej.nombre, antes: antes ?? w, peso: r.peso, reps: r.reps, motivo: r.motivo, origen };
  });
  await guardarAjustes();
  return { origen: ajustes.some(a => a.origen === "ia") ? "ia" : "reglas", comentario: ia?.comentario || "", error, ajustes };
}

/* ---------- Vista Entreno ---------- */
function renderEntreno() {
  const el = $("#tEntreno"), r = S.aj.rutina;
  if (!r || !r.dias.length) {
    el.innerHTML = `<div class="vacio" style="padding-top:40px"><h2>Tu rutina</h2>
      <p>Pégala o hazle una foto: la IA la pasa a días y ejercicios, te propone cambios para la recomposición y tú eliges qué aceptar.</p></div>
      <button class="btn acento ancho" data-acc="importarRutina">${ICO.ia} Pasar mi rutina a la IA</button>
      <button class="btn fantasma ancho" style="margin-top:6px" data-acc="editarRutina">Crearla a mano</button>`;
    return;
  }
  const hoyD = diaRutinaDe(hoyISO()), borrador = LS.get(claveBorrador(), null);
  let h = "";
  if (borrador) h += `<button class="tarea" data-acc="continuarSesion" style="margin:12px 0 0;background:var(--accent-soft)"><span class="marca-t" style="border-color:var(--accent)"></span>
    <span class="txt"><b>Entreno a medias: ${esc(borrador.dia_nombre)}</b><span>Toca para continuar</span></span><span class="flecha">${ICO.flecha}</span></button>`;
  h += `<h3 style="margin-top:14px">Rutina · ${r.dias.length} días</h3><div class="lista">`;
  h += r.dias.map(d => `<div class="dia-rutina ${hoyD?.id === d.id ? "toca" : ""}">
    <div class="entre"><div><h2>${esc(d.nombre)}</h2><span class="muted pequeno">${esc(diasTxt(d))}${hoyD?.id === d.id ? " · <b style='color:var(--accent)'>toca hoy</b>" : ""}</span></div>
      <button class="btn chico ${hoyD?.id === d.id ? "acento" : "primario"}" data-acc="empezarDia" data-id="${d.id}">Empezar</button></div>
    <ul class="ejs">${d.ejercicios.map(e => { const p = S.aj.plan[e.id]; return `<li data-acc="verEjercicio" data-id="${e.id}"><span>${esc(e.nombre)}</span><span>${e.series}×${rango(e)}${p?.peso ? " · " + kg(p.peso) : ""}</span></li>`; }).join("")}</ul>
  </div>`).join("") + `</div>`;
  h += `<div class="fila" style="margin-top:12px"><button class="btn" data-acc="editarRutina">Editar rutina</button><button class="btn" data-acc="importarRutina">${ICO.ia} Revisar con IA</button></div>`;
  const ses = [...S.sesiones].sort((a, b) => b.fecha.localeCompare(a.fecha) || b.created_at.localeCompare(a.created_at)).slice(0, 20);
  h += `<h3>Historial</h3>` + (ses.length ? `<div class="lista">` + ses.map(s => {
    const nS = (s.ejercicios || []).reduce((t, e) => t + e.series.length, 0);
    return `<button class="sesion-hist" data-acc="verSesion" data-id="${s.id}"><span><b>${esc(s.dia_nombre)}</b><br><span class="muted pequeno">${fechaLarga(s.fecha)} · ${nS} series${s.duracion_min ? " · " + s.duracion_min + " min" : ""}</span></span><span class="flecha muted">${ICO.flecha}</span></button>`;
  }).join("") + `</div>` : `<p class="muted">Aún no hay entrenos. Cuando termines uno, la app ajusta los pesos de la siguiente sesión.</p>`);
  el.innerHTML = h;
}

/* ---------- Sesión de entreno ---------- */
const dlgS = $("#dlgSesion");
let B = null, relojT = null, descansoHasta = 0;
function nuevoBorrador(dia) {
  return {
    dia_id: dia.id, dia_nombre: dia.nombre, fecha: hoyISO(), inicio: Date.now(),
    ejercicios: dia.ejercicios.map(e => {
      const hist = historial(e), p0 = S.aj.plan[e.id], p = p0?.origen === "inicial" && hist.length ? null : p0, reg = p ? null : reglas(e, hist);
      const peso = p?.peso ?? reg?.peso ?? (hist[0] ? pesoTrabajo(hist[0]) : null);
      const reps = p?.reps ?? reg?.reps ?? e.reps_min;
      return {
        id: e.id, nombre: e.nombre, tipo: e.tipo, descanso: e.descanso || 120,
        objetivo: { peso, reps, rango: rango(e), rir: e.rir, motivo: p?.motivo || reg?.motivo || "", origen: p?.origen || "reglas" },
        series: Array.from({ length: e.series }, () => ({ peso: "", reps: "", rir: "", hecha: false })),
      };
    }),
  };
}
const guardarBorrador = () => LS.set(claveBorrador(), B);
ACC.empezarDia = b => {
  const dia = S.aj.rutina?.dias.find(d => d.id === b.dataset.id); if (!dia) return;
  const prev = LS.get(claveBorrador(), null);
  if (prev && prev.ejercicios.some(e => e.series.some(s => s.hecha)) && !confirm(`Tienes "${prev.dia_nombre}" a medias. ¿Lo descartas y empiezas "${dia.nombre}"?`)) return;
  B = nuevoBorrador(dia); guardarBorrador(); abrirSesion();
};
ACC.continuarSesion = () => { B = LS.get(claveBorrador(), null); if (B) abrirSesion(); };
function abrirSesion() {
  cerrarHoja(); renderSesion(); if (!dlgS.open) dlgS.showModal();
  clearInterval(relojT); relojT = setInterval(tic, 1000); tic();
}
function cerrarSesion() { clearInterval(relojT); descansoHasta = 0; if (dlgS.open) dlgS.close(); render(); }
dlgS.addEventListener("cancel", e => { e.preventDefault(); cerrarSesion(); });
const mmss = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
function tic() {
  if (!B) return;
  const c = $("#crono"); if (c) c.textContent = mmss((Date.now() - B.inicio) / 1000);
  const d = $("#descanso"), quedan = Math.ceil((descansoHasta - Date.now()) / 1000);
  if (!d) return;
  if (descansoHasta && quedan > 0) { d.classList.remove("oculto"); $("#descansoT").textContent = mmss(quedan); }
  else if (descansoHasta) { descansoHasta = 0; d.classList.add("oculto"); navigator.vibrate && navigator.vibrate([200, 100, 200]); toast("Descanso terminado: siguiente serie"); }
}
function renderSesion() {
  const total = B.ejercicios.reduce((t, e) => t + e.series.length, 0), hechas = B.ejercicios.reduce((t, e) => t + e.series.filter(s => s.hecha).length, 0);
  $("#sesionCuerpo").innerHTML = `<div class="sesion">
    <div class="sesion-cab">
      <button class="icono" data-acc="minimizarSesion" aria-label="Volver">${ICO.izq}</button>
      <div style="text-align:center"><b>${esc(B.dia_nombre)}</b><div class="muted pequeno"><span id="crono" class="crono" style="font-size:14px"></span> · <span id="cuenta">${hechas}/${total}</span> series</div></div>
      <button class="icono" data-acc="descartarSesion" aria-label="Descartar entreno">${ICO.papelera}</button>
    </div>
    <div class="barra"><i id="barraSesion" style="width:${total ? hechas / total * 100 : 0}%"></i></div>
    ${B.ejercicios.map((e, ei) => `<div class="ej">
      <div class="ej-cab"><div><h2>${esc(e.nombre)}</h2>
        <div class="objetivo">Objetivo: ${e.objetivo.peso ? `<b style="color:var(--text)">${kg(e.objetivo.peso)}</b> × ` : ""}${e.objetivo.reps} reps <span class="muted">(rango ${e.objetivo.rango}, RIR ${e.objetivo.rir})</span></div></div>
        <button class="icono" data-acc="verEjercicio" data-id="${e.id}" aria-label="Historial">${ICO.flecha}</button></div>
      ${e.objetivo.motivo ? `<div class="motivo">${e.objetivo.origen === "ia" ? `<b>${ICO.ia.replace("<svg", '<svg class="ico" style="width:14px;height:14px;vertical-align:-2px"')} IA:</b> ` : ""}${esc(e.objetivo.motivo)}</div>` : ""}
      <div class="series">
        <div class="serie-cab"><span></span><span>Kg</span><span>Reps</span><span>RIR</span><span></span></div>
        ${e.series.map((s, si) => `<div class="serie ${s.hecha ? "hecha" : ""}" data-e="${ei}" data-s="${si}">
          <span class="n">${si + 1}</span>
          <input inputmode="decimal" data-k="peso" value="${esc(s.peso)}" placeholder="${e.objetivo.peso ?? "kg"}" aria-label="Peso serie ${si + 1}">
          <input inputmode="numeric" data-k="reps" value="${esc(s.reps)}" placeholder="${e.objetivo.reps}" aria-label="Repeticiones serie ${si + 1}">
          <select data-k="rir" aria-label="Repeticiones en reserva">${["", 0, 1, 2, 3, 4].map(v => `<option value="${v}" ${String(s.rir) === String(v) ? "selected" : ""}>${v === "" ? "–" : v === 4 ? "4+" : v}</option>`).join("")}</select>
          <button class="check" data-acc="marcarSerie" aria-label="Serie hecha">${ICO.check}</button>
        </div>`).join("")}
      </div>
      <div class="ej-pie"><button class="btn chico fantasma" data-acc="masSerie" data-e="${ei}">${ICO.mas} Serie</button>${e.series.length > 1 ? `<button class="btn chico fantasma" data-acc="menosSerie" data-e="${ei}">Quitar serie</button>` : ""}</div>
    </div>`).join("")}
    <p class="muted pequeno">RIR = repeticiones que te quedaban en la recámara (0 = al fallo). Sirve para que el ajuste de pesos sea fino.</p>
  </div>
  <div id="descanso" class="descanso oculto"><span>Descanso <span id="descansoT"></span></span><button data-acc="masDescanso">+30 s</button><button data-acc="saltarDescanso">Saltar</button></div>
  <div class="sesion-barra"><button class="btn acento" data-acc="terminarSesion">Terminar entreno</button></div>`;
  tic();
}
dlgS.addEventListener("input", e => {
  const t = e.target, fila = t.closest(".serie"); if (!fila || !t.dataset.k) return;
  const s = B.ejercicios[fila.dataset.e].series[fila.dataset.s];
  s[t.dataset.k] = t.value; guardarBorrador();
});
function actualizarCuenta() {
  const total = B.ejercicios.reduce((t, e) => t + e.series.length, 0), hechas = B.ejercicios.reduce((t, e) => t + e.series.filter(s => s.hecha).length, 0);
  $("#cuenta").textContent = `${hechas}/${total}`; $("#barraSesion").style.width = (total ? hechas / total * 100 : 0) + "%";
}
ACC.marcarSerie = b => {
  const fila = b.closest(".serie"), e = B.ejercicios[fila.dataset.e], s = e.series[fila.dataset.s];
  if (!s.hecha) {
    if (s.peso === "" && e.objetivo.peso != null) s.peso = String(e.objetivo.peso);
    if (s.reps === "") s.reps = String(e.objetivo.reps);
    if (num(s.reps) == null || num(s.reps) <= 0) return toast("Pon las repeticiones que has hecho");
    fila.querySelector('[data-k="peso"]').value = s.peso; fila.querySelector('[data-k="reps"]').value = s.reps;
    s.hecha = true; descansoHasta = Date.now() + e.descanso * 1000;
    // La siguiente serie hereda el peso de esta
    const sig = e.series[Number(fila.dataset.s) + 1];
    if (sig && sig.peso === "" && s.peso !== "") { sig.peso = s.peso; const inp = fila.nextElementSibling?.querySelector('[data-k="peso"]'); if (inp) inp.value = s.peso; }
  } else s.hecha = false;
  fila.classList.toggle("hecha", s.hecha); guardarBorrador(); actualizarCuenta(); tic();
};
ACC.masSerie = b => { const e = B.ejercicios[b.dataset.e]; const u = e.series.at(-1); e.series.push({ peso: u?.peso || "", reps: "", rir: "", hecha: false }); guardarBorrador(); renderSesion(); };
ACC.menosSerie = b => { const e = B.ejercicios[b.dataset.e]; if (e.series.length > 1) e.series.pop(); guardarBorrador(); renderSesion(); };
ACC.masDescanso = () => { descansoHasta = Math.max(descansoHasta, Date.now()) + 30000; tic(); };
ACC.saltarDescanso = () => { descansoHasta = 0; $("#descanso").classList.add("oculto"); };
ACC.minimizarSesion = () => { cerrarSesion(); toast("Entreno guardado como borrador"); };
ACC.descartarSesion = () => {
  if (!confirm("¿Descartar este entreno? No se guardará nada.")) return;
  LS.del(claveBorrador()); B = null; cerrarSesion();
};
ACC.terminarSesion = async btn => {
  const ejercicios = B.ejercicios.map(e => ({
    id: e.id, nombre: e.nombre,
    series: e.series.filter(s => s.hecha).map(s => ({ peso: num(s.peso) ?? 0, reps: num(s.reps) ?? 0, rir: s.rir === "" ? null : Number(s.rir) })),
  })).filter(e => e.series.length);
  if (!ejercicios.length) { if (confirm("No has marcado ninguna serie. ¿Descartar el entreno?")) { LS.del(claveBorrador()); B = null; cerrarSesion(); } return; }
  const pendientes = B.ejercicios.reduce((t, e) => t + e.series.filter(s => !s.hecha).length, 0);
  if (pendientes && !confirm(`Quedan ${pendientes} series sin marcar. Solo se guardan las marcadas. ¿Terminar?`)) return;
  btn.disabled = true; btn.textContent = "Guardando…";
  try {
    const row = await api.insertar("reto_sesiones", {
      fecha: B.fecha, dia_id: B.dia_id, dia_nombre: B.dia_nombre, ejercicios,
      duracion_min: Math.max(1, Math.round((Date.now() - B.inicio) / 60000)), nota: "", revision: null,
    });
    S.sesiones.push(row); LS.del(claveBorrador()); B = null; cerrarSesion();
    abrirHoja(`<div class="hoja-cab"><h2>Entreno guardado</h2></div><p id="estadoAjuste" class="cargando">Calculando los pesos de la próxima sesión…</p>`);
    const rev = await ajustarPesos(row, t => { const el = $("#estadoAjuste"); if (el) el.textContent = t; });
    row.revision = rev;
    try { await api.actualizar("reto_sesiones", row.id, { revision: rev }); } catch {}
    mostrarResumen(row); render();
  } catch (e) { toast("No se ha guardado: " + errTxt(e)); btn.disabled = false; btn.textContent = "Terminar entreno"; }
};
function htmlAjustes(rev) {
  if (!rev?.ajustes?.length) return `<p class="muted">Sin ajustes guardados para esta sesión.</p>`;
  return rev.ajustes.map(a => {
    const cls = a.antes != null && a.peso > a.antes ? "sube" : a.antes != null && a.peso < a.antes ? "baja" : "";
    return `<div class="ajuste"><div class="entre"><b>${esc(a.nombre)}</b>
      <span class="flecha-peso ${cls}">${a.antes != null && a.antes !== a.peso ? `${fmtNum(a.antes)} → ` : ""}${a.peso ? kg(a.peso) : "peso corporal"} × ${a.reps}</span></div>
      <p>${a.origen === "ia" ? "IA · " : ""}${esc(a.motivo)}</p></div>`;
  }).join("");
}
function mostrarResumen(s) {
  const nS = s.ejercicios.reduce((t, e) => t + e.series.length, 0);
  const vol = s.ejercicios.reduce((t, e) => t + e.series.reduce((u, x) => u + (x.peso || 0) * (x.reps || 0), 0), 0);
  const rev = s.revision;
  abrirHoja(`<div class="hoja-cab"><div><h2>${esc(s.dia_nombre)}</h2><span class="muted pequeno">${fechaLarga(s.fecha)}</span></div><button class="icono" data-acc="cerrar" aria-label="Cerrar">${ICO.x}</button></div>
    <div class="datos" style="margin-bottom:14px">
      <div class="dato" style="background:var(--sunken)"><b>${s.duracion_min || "–"}</b><span>minutos</span></div>
      <div class="dato" style="background:var(--sunken)"><b>${nS}</b><span>series</span></div>
      <div class="dato" style="background:var(--sunken)"><b>${vol >= 1000 ? fmtNum(vol / 1000) + " t" : Math.round(vol) + " kg"}</b><span>volumen</span></div></div>
    ${rev?.comentario ? `<div class="card acento" style="padding:14px"><p style="margin:0">${esc(rev.comentario)}</p></div>` : ""}
    <h3>Próxima sesión</h3>${htmlAjustes(rev)}
    ${rev ? `<p class="muted pequeno" style="margin-top:10px">${rev.origen === "ia" ? "Pesos ajustados por la IA a partir de tus series y RIR." : rev.error ? "La IA no ha respondido (" + esc(rev.error) + "), así que se han usado las reglas de progresión." : IA.hay() ? "Pesos ajustados con las reglas de progresión." : "Pesos ajustados con las reglas de progresión. Añade una API key en Ajustes para que los revise la IA."}</p>` : ""}
    <h3>Lo que hiciste</h3>
    ${s.ejercicios.map(e => `<div class="ajuste"><b>${esc(e.nombre)}</b><p>${e.series.map(x => `${fmtNum(x.peso)}×${x.reps}${x.rir != null ? ` @${x.rir}` : ""}`).join(" · ")}</p></div>`).join("")}
    <div class="hoja-pie"><button class="btn peligro chico" data-acc="borrarSesion" data-id="${s.id}">Borrar sesión</button><button class="btn primario" data-acc="cerrar">Listo</button></div>`);
}
ACC.verSesion = b => { const s = S.sesiones.find(x => x.id === b.dataset.id); if (s) mostrarResumen(s); };
ACC.borrarSesion = async b => {
  if (!confirm("¿Borrar esta sesión? Los pesos de la próxima sesión no se recalculan solos.")) return;
  try { await api.borrar("reto_sesiones", b.dataset.id); } catch (e) { return toast(errTxt(e)); }
  S.sesiones = S.sesiones.filter(s => s.id !== b.dataset.id); cerrarHoja(); render();
};

/* Historial de un ejercicio */
ACC.verEjercicio = b => {
  const f = buscarEj(b.dataset.id); if (!f) return;
  const e = f.ej, hist = historial(e), p = S.aj.plan[e.id];
  const pts = [...hist].reverse().map(h => ({ label: fechaCorta(h.fecha), y: Math.max(...h.series.map(e1rm)) })).filter(x => x.y > 0);
  const html = `<div class="hoja-cab"><div><h2>${esc(e.nombre)}</h2><span class="muted pequeno">${TIPOS[e.tipo] || ""} · ${e.series}×${rango(e)} · RIR ${e.rir} · descanso ${Math.round((e.descanso || 120) / 60 * 10) / 10} min</span></div><button class="icono" data-acc="${dlgS.open ? "cerrar" : "cerrar"}" aria-label="Cerrar">${ICO.x}</button></div>
    ${p ? `<div class="card acento" style="padding:14px"><b>Próxima vez: ${p.peso ? kg(p.peso) : "peso corporal"} × ${p.reps}</b><p class="pequeno" style="margin:4px 0 0">${p.origen === "ia" ? "IA · " : ""}${esc(p.motivo)}</p></div>` : ""}
    ${e.notas ? `<p class="muted pequeno">${esc(e.notas)}</p>` : ""}
    <h3>Fuerza estimada (1RM)</h3>${graficaLinea(pts, { unidad: "" })}
    <h3>Sesiones</h3>${hist.length ? hist.slice(0, 10).map(h => `<div class="ajuste"><div class="entre"><b>${fechaCorta(h.fecha)}</b><span class="muted pequeno">${kg(pesoTrabajo(h))}</span></div><p>${h.series.map(x => `${fmtNum(x.peso)}×${x.reps}${x.rir != null ? ` @${x.rir}` : ""}`).join(" · ")}</p></div>`).join("") : `<p class="muted">Aún no lo has entrenado.</p>`}`;
  if (dlgS.open) { // dentro de la sesión: hoja encima de la pantalla de sesión
    dlgS.close(); abrirHoja(html);
    dlg.addEventListener("close", () => { if (B) { dlgS.showModal(); } }, { once: true });
  } else abrirHoja(html);
};

/* ---------- Importar rutina con IA ---------- */
const SCH_EJ = obj({
  nombre: { type: "string" }, series: { type: "integer" }, reps_min: { type: "integer" }, reps_max: { type: "integer" },
  rir: { type: "integer" }, descanso: { type: "integer", description: "segundos" },
  tipo: { type: "string", enum: ["compuesto", "aislamiento", "peso_corporal"] },
  incremento: { type: "number" }, peso: { type: "number", description: "kg de partida si los indica, si no 0" }, notas: { type: "string" },
});
const SCH_DIA = obj({ nombre: { type: "string" }, semana: { type: "array", items: { type: "integer" }, description: "0=domingo … 6=sábado" }, ejercicios: { type: "array", items: SCH_EJ } });
const SCH_RUT = obj({ dias: { type: "array", items: SCH_DIA } });
const SCH_RUTINA = obj({
  original: SCH_RUT, propuesta: SCH_RUT, resumen: { type: "string" },
  cambios: { type: "array", items: obj({ tipo: { type: "string", enum: ["añadir", "quitar", "cambiar", "ajustar"] }, dia: { type: "string" }, detalle: { type: "string" }, motivo: { type: "string" } }) },
});
let fotosRutina = [], resultadoRutina = null;
function rutinaATexto(r) {
  return (r?.dias || []).map(d => `${d.nombre} (${diasTxt(d)})\n` + d.ejercicios.map(e => `- ${e.nombre}: ${e.series}x${rango(e)}${S.aj.plan[e.id]?.peso ? " con " + fmtNum(S.aj.plan[e.id].peso) + " kg" : ""}`).join("\n")).join("\n\n");
}
ACC.importarRutina = () => {
  fotosRutina = [];
  abrirHoja(`<div class="hoja-cab"><h2>Pasar mi rutina a la IA</h2><button class="icono" data-acc="cerrar" aria-label="Cerrar">${ICO.x}</button></div>
    <p class="muted pequeno">Pega tu rutina como la tengas (días, ejercicios, series, repeticiones y pesos si los sabes) o súbela en fotos. La IA la ordena, la revisa para un reto de recomposición de 90 días y te propone cambios.</p>
    <label>Tu rutina<textarea id="rutTexto" placeholder="Lunes – Pecho y tríceps&#10;Press banca 4x8 60kg&#10;Press inclinado mancuernas 3x10…">${esc(rutinaATexto(S.aj.rutina))}</textarea></label>
    <div class="fila auto" style="margin-bottom:12px"><button class="btn chico" type="button" data-acc="fotosRutina">${ICO.camara} Añadir fotos</button><span id="nFotosRut" class="muted pequeno"></span></div>
    <div class="fila"><label>Material<select id="rutMaterial"><option>Gimnasio completo</option><option>Gimnasio básico (mancuernas, máquinas)</option><option>Casa con mancuernas</option><option>Solo peso corporal</option></select></label>
      <label>Días por semana<select id="rutDias"><option value="">Los que tenga</option>${[2, 3, 4, 5, 6].map(n => `<option>${n}</option>`).join("")}</select></label></div>
    <label>Algo más que deba saber (opcional)<input id="rutNotas" placeholder="Lesiones, tiempo por sesión, músculos a priorizar…"></label>
    <p id="rutEstado" class="muted pequeno"></p>
    <div class="hoja-pie"><button class="btn acento" data-acc="analizarRutina">${ICO.ia} Analizar rutina</button></div>`);
};
ACC.fotosRutina = () => $("#inFotosRutina").click();
$("#inFotosRutina").onchange = async e => {
  for (const f of [...e.target.files].slice(0, 6)) { try { fotosRutina.push(await redimensionar(f)); } catch {} }
  e.target.value = ""; const n = $("#nFotosRut"); if (n) n.textContent = fotosRutina.length ? `${fotosRutina.length} foto${fotosRutina.length > 1 ? "s" : ""}` : "";
};
ACC.analizarRutina = async b => {
  const texto = $("#rutTexto").value.trim();
  if (!texto && !fotosRutina.length) return toast("Pega la rutina o añade una foto");
  if (!IA.hay()) { toast("Primero añade una API key de Gemini en Ajustes"); return abrirAjustes(); }
  b.disabled = true; $("#rutEstado").className = "cargando"; $("#rutEstado").textContent = "La IA está revisando tu rutina (puede tardar un minuto)…";
  try {
    resultadoRutina = await llamarIA({
      system: `Eres un entrenador personal experto en hipertrofia y recomposición corporal. Te pasan la rutina de una persona.
1) "original": transcríbela fielmente (mismos días, ejercicios y orden). Si faltan datos usa valores razonables: 3 series, rango 8-12 (6-10 en compuestos pesados), RIR 2, descanso 150 s en compuestos y 90 s en aislamiento. Si indica pesos, ponlos en "peso" (kg por mancuerna si es con mancuernas); si no, 0. "semana": días de la semana (0=domingo, 1=lunes … 6=sábado) si los indica; si no, repártelos con lógica (sin entrenar el mismo músculo dos días seguidos). Nombres de ejercicios en español, claros.
2) "propuesta": la misma rutina con los cambios que de verdad la mejoren para 90 días de recomposición: 10-20 series semanales por grupo muscular, cada músculo 2 veces por semana si se puede, equilibrio empuje/tirón, piernas suficientes, compuestos primero, sesiones de 75 min como máximo, ejercicios que se puedan progresar en carga. Respeta su estructura, preferencias y material: si algo está bien, déjalo igual. No cambies por cambiar.
3) "cambios": cada diferencia entre original y propuesta, con un motivo breve en español (tuteando). Lista vacía si no cambias nada.
4) "resumen": 2-3 frases con tu valoración general.
"incremento": 2.5 kg en compuestos con barra o máquina, 2 kg en ejercicios con mancuernas, 1 kg en aislamiento con polea, 0 en peso corporal.`,
      texto: `${contextoUsuario()}\nMaterial: ${$("#rutMaterial").value}. Días por semana deseados: ${$("#rutDias").value || "los de su rutina"}.${$("#rutNotas").value.trim() ? "\nNotas: " + $("#rutNotas").value.trim() : ""}\n\nRutina:\n${texto || "(en las fotos)"}`,
      imagenes: fotosRutina, schema: SCH_RUTINA,
      onEstado: t => { const el = $("#rutEstado"); if (el) el.textContent = t; },
    });
    mostrarPropuesta("propuesta");
  } catch (e) { b.disabled = false; $("#rutEstado").className = "error"; $("#rutEstado").textContent = e.message; }
};
function htmlRutinaPrev(r) {
  return (r?.dias || []).map(d => `<div class="dia-rutina" style="background:var(--sunken);margin-bottom:8px"><h2>${esc(d.nombre)}</h2><span class="muted pequeno">${esc(diasTxt(d))}</span>
    <ul class="ejs">${d.ejercicios.map(e => `<li style="cursor:default"><span>${esc(e.nombre)}</span><span>${e.series}×${rango(e)}${e.peso ? " · " + kg(e.peso) : ""}</span></li>`).join("")}</ul></div>`).join("");
}
function mostrarPropuesta(ver) {
  const R = resultadoRutina, tipos = { "añadir": "ok", quitar: "mal", cambiar: "acento", ajustar: "" };
  abrirHoja(`<div class="hoja-cab"><h2>Revisión de tu rutina</h2><button class="icono" data-acc="cerrar" aria-label="Cerrar">${ICO.x}</button></div>
    <p>${esc(R.resumen)}</p>
    <h3>Cambios propuestos (${R.cambios.length})</h3>
    ${R.cambios.length ? R.cambios.map(c => `<div class="cambio"><span class="pill ${tipos[c.tipo] ?? ""}">${esc(c.tipo)}</span><b>${esc(c.detalle)}</b>${c.dia ? ` <span class="muted pequeno">· ${esc(c.dia)}</span>` : ""}<p>${esc(c.motivo)}</p></div>`).join("") : `<p class="muted">Ninguno: tu rutina ya está bien planteada.</p>`}
    <h3>Ver</h3>
    <div class="momentos"><button class="chip ${ver === "propuesta" ? "sel" : ""}" data-acc="verRut" data-v="propuesta">Propuesta de la IA</button><button class="chip ${ver === "original" ? "sel" : ""}" data-acc="verRut" data-v="original">Tu rutina</button></div>
    ${htmlRutinaPrev(R[ver])}
    <div class="hoja-pie" style="flex-direction:column"><button class="btn acento" data-acc="usarRutina" data-v="propuesta">Usar la propuesta de la IA</button>
      <button class="btn" data-acc="usarRutina" data-v="original">Usar mi rutina tal cual</button></div>
    <p class="muted pequeno" style="margin-top:8px">Después puedes retocar cualquier cosa en «Editar rutina».</p>`);
}
ACC.verRut = b => mostrarPropuesta(b.dataset.v);
/* Aplica una rutina conservando los ids (y por tanto el historial y el plan) de los ejercicios que ya existían */
function aplicarRutina(nueva) {
  const viejos = (S.aj.rutina?.dias || []).flatMap(d => d.ejercicios.map(e => ({ ...e, dia: normal(d.nombre) })));
  const viejosDias = S.aj.rutina?.dias || [];
  const usados = new Set();
  const dias = nueva.dias.map(d => {
    const diaPrevio = viejosDias.find(x => normal(x.nombre) === normal(d.nombre));
    return {
      id: diaPrevio?.id || uid(), nombre: d.nombre || "Día", semana: [...new Set((d.semana || []).filter(n => n >= 0 && n <= 6))],
      ejercicios: d.ejercicios.map(e => {
        const previo = viejos.find(v => !usados.has(v.id) && normal(v.nombre) === normal(e.nombre) && v.dia === normal(d.nombre)) || viejos.find(v => !usados.has(v.id) && normal(v.nombre) === normal(e.nombre));
        const id = previo?.id || uid(); usados.add(id);
        const min = Math.max(1, Math.round(e.reps_min || 8)), max = Math.max(min, Math.round(e.reps_max || min));
        const ej = { id, nombre: e.nombre, series: Math.max(1, Math.round(e.series || 3)), reps_min: min, reps_max: max, rir: Math.max(0, Math.round(e.rir ?? 2)),
          descanso: Math.max(30, Math.round(e.descanso || 120)), tipo: TIPOS[e.tipo] ? e.tipo : "compuesto", incremento: Number(e.incremento) || 0, peso: Number(e.peso) || 0, notas: e.notas || "" };
        if (ej.peso > 0 && !S.aj.plan[id]) S.aj.plan[id] = { peso: ej.peso, reps: ej.reps_min, motivo: "Peso de partida de tu rutina.", origen: "inicial", fecha: hoyISO() };
        return ej;
      }),
    };
  });
  S.aj.rutina = { dias };
}
ACC.usarRutina = async b => {
  aplicarRutina(resultadoRutina[b.dataset.v]); resultadoRutina = null;
  await guardarAjustes(); cerrarHoja(); irA("entreno"); toast("Rutina guardada");
};

/* ---------- Editor de rutina ---------- */
let ED = null;
ACC.editarRutina = () => { ED = clonar(S.aj.rutina || { dias: [] }); if (!ED.dias.length) ED.dias.push(diaVacio()); pintarEditor(); };
const diaVacio = () => ({ id: uid(), nombre: "Día " + ((ED?.dias.length || 0) + 1), semana: [], ejercicios: [ejVacio()] });
const ejVacio = () => ({ id: uid(), nombre: "", series: 3, reps_min: 8, reps_max: 12, rir: 2, descanso: 120, tipo: "compuesto", incremento: 2.5, peso: 0, notas: "" });
function pintarEditor() {
  const scroll = dlg.open ? dlg.scrollTop : 0;
  abrirHoja(`<div class="hoja-cab"><h2>Editar rutina</h2><button class="icono" data-acc="cerrar" aria-label="Cerrar">${ICO.x}</button></div>
    ${ED.dias.map((d, di) => `<div class="editor-dia">
      <div class="fila"><input data-ed="${di}" data-k="nombre" value="${esc(d.nombre)}" aria-label="Nombre del día" style="font-weight:650">
        <button class="icono" style="flex:none" data-acc="edBorrarDia" data-d="${di}" aria-label="Borrar día">${ICO.papelera}</button></div>
      <div class="chips-dias" style="margin:10px 0 4px">${ORDEN_DIAS.map(n => `<button class="chip ${d.semana.includes(n) ? "sel" : ""}" data-acc="edDiaSem" data-d="${di}" data-n="${n}" aria-label="${DIAS_L[n]}">${DIAS_C[n]}</button>`).join("")}</div>
      ${d.ejercicios.map((e, ei) => `<div class="editor-ej">
        <div class="fila"><input data-ed="${di}" data-ej="${ei}" data-k="nombre" value="${esc(e.nombre)}" placeholder="Ejercicio" aria-label="Ejercicio">
          <button class="icono" style="flex:none" data-acc="edBorrarEj" data-d="${di}" data-e="${ei}" aria-label="Quitar ejercicio">${ICO.x}</button></div>
        <div class="fila"><label>Series<input data-ed="${di}" data-ej="${ei}" data-k="series" inputmode="numeric" value="${e.series}"></label>
          <label>Reps mín<input data-ed="${di}" data-ej="${ei}" data-k="reps_min" inputmode="numeric" value="${e.reps_min}"></label>
          <label>Reps máx<input data-ed="${di}" data-ej="${ei}" data-k="reps_max" inputmode="numeric" value="${e.reps_max}"></label>
          <label>RIR<input data-ed="${di}" data-ej="${ei}" data-k="rir" inputmode="numeric" value="${e.rir}"></label></div>
        <div class="fila"><label style="flex:1.7">Tipo<select data-ed="${di}" data-ej="${ei}" data-k="tipo">${Object.entries(TIPOS).map(([k, v]) => `<option value="${k}" ${k === e.tipo ? "selected" : ""}>${v}</option>`).join("")}</select></label>
          <label>Subida (kg)<input data-ed="${di}" data-ej="${ei}" data-k="incremento" inputmode="decimal" value="${e.incremento}"></label>
          <label>Descanso (s)<input data-ed="${di}" data-ej="${ei}" data-k="descanso" inputmode="numeric" value="${e.descanso}"></label></div>
      </div>`).join("")}
      <button class="btn chico fantasma" style="margin-top:8px" data-acc="edMasEj" data-d="${di}">${ICO.mas} Ejercicio</button>
    </div>`).join("")}
    <button class="btn ancho" data-acc="edMasDia">${ICO.mas} Añadir día</button>
    <div class="hoja-pie"><button class="btn primario" data-acc="edGuardar">Guardar rutina</button></div>`);
  dlg.scrollTop = scroll;
}
dlg.addEventListener("input", e => {
  const t = e.target; if (!ED || t.dataset.ed == null) return;
  const d = ED.dias[t.dataset.ed], o = t.dataset.ej != null ? d.ejercicios[t.dataset.ej] : d, k = t.dataset.k;
  o[k] = ["nombre", "tipo"].includes(k) ? t.value : (num(t.value) ?? 0);
});
ACC.edDiaSem = b => { const d = ED.dias[b.dataset.d], n = Number(b.dataset.n); d.semana = d.semana.includes(n) ? d.semana.filter(x => x !== n) : [...d.semana, n]; b.classList.toggle("sel"); };
ACC.edMasEj = b => { ED.dias[b.dataset.d].ejercicios.push(ejVacio()); pintarEditor(); };
ACC.edBorrarEj = b => { ED.dias[b.dataset.d].ejercicios.splice(b.dataset.e, 1); pintarEditor(); };
ACC.edMasDia = () => { ED.dias.push(diaVacio()); pintarEditor(); };
ACC.edBorrarDia = b => { if (confirm("¿Borrar este día de la rutina?")) { ED.dias.splice(b.dataset.d, 1); pintarEditor(); } };
ACC.edGuardar = async () => {
  ED.dias.forEach(d => { d.ejercicios = d.ejercicios.filter(e => e.nombre.trim()); d.ejercicios.forEach(e => { e.nombre = e.nombre.trim(); e.series = Math.max(1, Math.round(e.series)); e.reps_min = Math.max(1, Math.round(e.reps_min)); e.reps_max = Math.max(e.reps_min, Math.round(e.reps_max)); }); });
  ED.dias = ED.dias.filter(d => d.ejercicios.length);
  const usados = new Map();
  for (const d of ED.dias) for (const n of d.semana) { if (usados.has(n)) return toast(`El ${DIAS_L[n]} está en dos días (${usados.get(n)} y ${d.nombre})`); usados.set(n, d.nombre); }
  S.aj.rutina = ED.dias.length ? ED : null; ED = null;
  await guardarAjustes(); cerrarHoja(); irA("entreno"); toast("Rutina guardada");
};
