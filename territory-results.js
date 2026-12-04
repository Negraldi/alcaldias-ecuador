"use strict";

const jurisdictionLevels = ["province", "canton", "parish", "zone"];
const allTerritories = ["Todo Ecuador", "Toda la provincia", "Todo el cantón", "Toda la parroquia"];

function actProgress(acts) {
  const block = element("div", "", "act-progress");
  const caption = element("div", "", "result-number-row");
  caption.append(element("span", "Actas procesadas"));
  if (!acts || !acts[1]) {
    caption.append(element("span", "Sin dato"));
  } else {
    const [processed, expected] = acts;
    caption.append(element("strong", percent.format(processed / expected)));
    const meter = element("progress");
    meter.max = expected;
    meter.value = processed;
    meter.setAttribute("aria-label", "Actas procesadas");
    block.append(caption, meter,
      element("p", `${integers.format(processed)} de ${integers.format(expected)} actas`, "minor"));
    return block;
  }
  block.append(caption);
  return block;
}

function candidateRanking(entry, candidates, palette) {
  const body = element("div");
  if (!entry?.available) {
    body.append(element("p", "No hay un resultado del CNE vinculado a este límite."));
    return body;
  }
  if (entry.shared) body.append(element("p", "El CNE comparte este resultado entre varias zonas.", "minor"));
  if (!entry.total) {
    body.append(element("p", "El CNE registra 0 votos válidos en esta unidad."));
    return body;
  }
  const head = element("div", "", "result-number-row boundary-result-head");
  head.append(element("span", "Candidatura"), element("span", "Votos válidos"));
  body.append(head);
  const list = element("ol", "", "boundary-result-list");
  for (const [id, votes] of entry.ranked) {
    const candidate = candidates[id];
    const row = element("li");
    const title = element("div", "", "result-number-row candidate-title");
    title.append(element("strong", candidate.name), element("strong", integers.format(votes)));
    const parties = element("div", "", "coalition-line");
    parties.tabIndex = 0;
    parties.setAttribute("aria-label", `Partidos que apoyan a ${candidate.name}`);
    for (const [index, party] of candidate.parties.entries()) {
      if (index) parties.append(element("span", " / ", "coalition-separator"));
      const line = element("span", "", "coalition-party");
      const swatch = element("span", "", "swatch");
      swatch.style.backgroundColor = palette[party.orientation];
      swatch.setAttribute("aria-hidden", "true");
      const label = element("span", `${party.name} · ${party.orientation}`);
      label.title = `${party.fullName} · ${party.orientation}`;
      line.append(swatch, label);
      parties.append(line);
    }
    row.append(title, parties);
    list.append(row);
  }
  body.append(list);
  return body;
}

function partyRanking(parties, palette) {
  const result = element("div");
  const table = element("table", "", "political-ranking");
  table.setAttribute("aria-label", "Partidos ordenados por aporte");
  const head = table.createTHead().insertRow();
  for (const label of ["Partido", "Aporte", "Ganadas", "Votos"]) {
    const cell = element("th", label);
    cell.scope = "col";
    head.append(cell);
  }
  const body = table.createTBody();
  for (const party of parties) {
    const row = body.insertRow();
    const name = row.insertCell();
    const shortName = element("strong", party.name);
    shortName.title = party.fullName;
    const detail = element("small", party.orientation);
    detail.style.color = palette[party.orientation];
    name.append(shortName, detail);
    for (const value of [party.contribution, party.wins, party.votes]) {
      row.insertCell().textContent = integers.format(value);
    }
  }
  result.append(table, element("p",
    "Aporte: votos válidos normalizados repartidos. Ganadas: alcaldías ganadas en lista propia o alianza. Votos: total oficial de las candidaturas auspiciadas.", "minor"));
  return result;
}

function installTerritoryResults(atlas, reframe) {
  const nav = byId("territory-nav");
  const panel = byId("territory-results");
  const controls = jurisdictionLevels.map(level => byId(`result-${level}`));
  const base = atlas.labelResults;
  const files = new Map();
  const date = new Intl.DateTimeFormat("es-EC", {dateStyle: "medium", timeZone: "UTC"});
  let sequence = 0;

  function load(filename) {
    return cached(files, filename, async () => {
      const data = await request(`${base}/${filename}.json`, "json");
      if (data.cut !== atlas.cut) throw new Error("Los resultados corresponden a otro corte.");
      return data;
    });
  }

  async function context(key) {
    const summary = await load("national");
    if (!key) return {entry: summary.area, summary};
    const code = key.split(":")[1];
    const parts = code.split("-");
    const province = summary.provinces.find(p => p.province === String(Number(parts[0])));
    if (!province) return {summary};
    const data = await load(province.province);
    const parents = [province.key, ...jurisdictionLevels.slice(1, parts.length)
      .map((level, i) => `${level}:${parts.slice(0, i+2).join("-")}`)];
    return {entry: data.areas[key], candidates: data.candidates, areas: data.areas, parents, summary};
  }

  function fillSelect(select, options, value, index) {
    const first = element("option", allTerritories[index]);
    first.value = "";
    select.replaceChildren(first);
    for (const source of [...options].sort((a,b) => a.name.localeCompare(b.name, "es"))) {
      const option = element("option", source.name);
      option.value = source.key;
      select.append(option);
    }
    select.value = value || "";
    select.parentElement.hidden = index > 0 && !options.length;
  }

  async function select(key, fit = true) {
    const ticket = ++sequence;
    panel.setAttribute("aria-busy", "true");
    try {
      const view = await context(key);
      if (ticket !== sequence) return;
      if (!view.entry) throw new Error("No se encontró la división electoral.");
      nav.hidden = false;
      const {entry, candidates, parents = [], summary, areas} = view;
      controls.forEach((control, index) => fillSelect(control, index
        ? areas?.[parents[index-1]]?.children || [] : summary.provinces, parents[index], index));
      const heading = element("h2", entry.name);
      const cut = element("p", `CNE · ${date.format(new Date(atlas.cut))}`, "minor");
      panel.replaceChildren(heading, cut, actProgress(entry.acts),
        element("h3", entry.parties ? "Partidos por aporte" : "Candidaturas más votadas"),
        entry.parties ? partyRanking(entry.parties, atlas.palette)
          : candidateRanking(entry, candidates, atlas.palette));
      if (fit) reframe(entry.bounds);
    } catch (error) {
      if (ticket !== sequence) return;
      const retry = element("button", "Reintentar");
      retry.type = "button";
      retry.addEventListener("click", () => select(key, fit));
      panel.replaceChildren(element("h2", "Resultados electorales"),
        element("p", "No se pudieron cargar los resultados."), retry);
      console.warn(error);
    } finally {
      if (ticket === sequence) panel.removeAttribute("aria-busy");
    }
  }

  controls.forEach((control, index) => control.addEventListener("change", () => {
    select(control.value || (index ? controls[index-1].value : ""));
  }));
  select("", false);
  return {select, context};
}
