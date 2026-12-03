"use strict";

const boundaryStyles = {
  province: {name: "Provincia", color: "#f1f4f8", weight: 1.6, opacity: .75},
  canton: {name: "Cantón", color: "#b9c3cc", weight: 1.2, opacity: .78, dashArray: "6 4"},
  parish: {name: "Parroquia", color: "#b3ddf7", weight: 1.15, opacity: .82},
  zone: {name: "Zona electoral", color: "#e8c6a4", weight: .95, opacity: .87, dashArray: "3 3"},
};

function boundaryResultsCard(result, candidates, item, palette) {
  const body = element("div");
  if (!result?.available) {
    body.append(element("p", "No hay un resultado del CNE vinculado a este límite."));
    return body;
  }
  if (item.level === "province") {
    body.append(element("p", "Candidaturas de distintas elecciones cantonales.", "minor"));
  }
  if (result.shared) {
    body.append(element("p", "El CNE reporta parte o todo este resultado para una unidad compartida por varias zonas.", "minor"));
  }
  if (!result.total) {
    body.append(element("p", "El CNE registra 0 votos válidos en esta unidad."));
    return body;
  }
  const head = element("div", "", "boundary-result-row boundary-result-head");
  head.append(element("span", "Candidatura"), element("span", "Votos válidos"));
  body.append(head);
  const ranking = element("ol", "", "boundary-result-list");
  let hasAlliance = false;
  for (const [id, votes] of result.ranked) {
    const candidate = candidates[id];
    const row = element("li");
    const title = element("div", "", "boundary-result-row");
    title.append(element("strong", candidate.name), element("strong", integers.format(votes)));
    row.append(title);
    if (item.level === "province") row.append(element("p", candidate.canton, "minor"));
    const parties = element("ul", "", "boundary-result-parties");
    hasAlliance ||= candidate.parties.length > 1;
    for (const [index, party] of candidate.parties.entries()) {
      const line = element("li");
      const swatch = element("span", "", "swatch");
      swatch.style.backgroundColor = palette[party.orientation] || palette["Sin orientación definida"];
      const name = element(index === 0 ? "strong" : "span", party.name);
      name.title = party.fullName;
      line.append(swatch, name, document.createTextNode(` · ${party.orientation}`));
      parties.append(line);
    }
    row.append(parties);
    ranking.append(row);
  }
  body.append(ranking);
  if (hasAlliance) body.append(element("p", "Cada alianza muestra primero su partido representante en el mapa.", "minor"));
  return body;
}

function fitBoundaryPopup(map, popup) {
  const viewport = map.getContainer().getBoundingClientRect();
  const box = popup.getElement().getBoundingClientRect();
  const margin = 12;
  const x = box.left < viewport.left + margin ? box.left - viewport.left - margin
    : Math.max(0, box.right - viewport.right + margin);
  const y = box.top < viewport.top + margin ? box.top - viewport.top - margin
    : Math.max(0, box.bottom - viewport.bottom + margin);
  if (x || y) map.panBy([Math.round(x), Math.round(y)], {animate: false});
}

function installBoundaries(map, atlas) {
  const controls = byId("boundaries");
  const {boundaries: url, labelResults, palette} = atlas;
  if (!url) return;
  controls.hidden = false;
  const pane = map.createPane("administrativeBoundaries");
  pane.style.zIndex = 405;
  const renderer = L.canvas({pane: "administrativeBoundaries"});
  const labelPane = map.createPane("administrativeLabels");
  labelPane.style.zIndex = 630;
  const labels = L.layerGroup().addTo(map);
  const layers = L.layerGroup().addTo(map);
  const active = new Map();
  const collections = new Map();
  const resultCache = new Map();
  const measure = document.createElement("canvas").getContext("2d");
  let revision = 0;

  async function showResults(item) {
    const content = element("div");
    const region = boundaryStyles[item.level].name;
    const y = map.getSize().y;
    const width = Math.min(350, map.getSize().x - 44);
    const body = element("div");
    body.setAttribute("aria-live", "polite");
    const date = new Intl.DateTimeFormat("es-EC", {dateStyle: "medium", timeZone: "UTC"});
    content.append(element("h2", item.name),
      element("p", `${region} · CNE · ${date.format(new Date(atlas.cut))}`, "minor"), body);
    const popup = L.popup({className: "boundary-results", minWidth: Math.min(260, width),
      maxWidth: width, maxHeight: Math.round(Math.min(460, y * .82)), autoPan: false})
      .setLatLng(item.anchor).setContent(content).openOn(map);
    fitBoundaryPopup(map, popup);
    if (!labelResults) return;
    body.append(element("p", "Cargando resultados…"));
    try {
      const province = Number(item.code.split("-")[0]);
      const url = `${labelResults}/${province}.json`;
      const data = await cached(resultCache, url, () => request(url, "json"));
      if (data.cut !== atlas.cut) throw new Error("Los resultados corresponden a otro corte.");
      if (!map.hasLayer(popup)) return;
      const result = data.areas[`${item.level}:${item.code}`];
      body.replaceChildren(boundaryResultsCard(result, data.candidates, item, palette));
    } catch (error) {
      if (!map.hasLayer(popup)) return;
      body.replaceChildren(element("p", "No se pudieron cargar los resultados. Volvé a tocar la etiqueta."));
      console.warn(error);
    }
    popup.update();
    fitBoundaryPopup(map, popup);
  }

  function outline(set, level) {
    const {color, opacity, weight, dashArray} = boundaryStyles[level];
    return L.geoJSON(set, {
      renderer, interactive: false, style: {color, opacity, weight, dashArray, fill: false},
    });
  }

  function renderLabels(zoom, levels) {
    labels.clearLayers();
    if (!byId("boundary-labels").checked) return;
    const size = map.getSize();
    const boxes = [];
    const items = [];
    for (const {level, data} of active.values()) {
      if (zoom < levels[level].labelZoom) continue;
      items.push(...data.features.map(feature => ({level, ...feature.properties})));
    }
    const order = Object.keys(boundaryStyles);
    items.sort((a, b) => order.indexOf(b.level) - order.indexOf(a.level) || b.area - a.area);
    measure.font = "600 12px system-ui";
    for (const item of items) {
      const {x, y} = map.latLngToContainerPoint(item.anchor);
      const half = Math.min(92, measure.measureText(item.name).width / 2 + 8);
      if (x < half + 3 || x > size.x - half - 3 || y < 14 || y > size.y - 26) continue;
      if (x - half < 56 && y < 104) continue;
      if (boxes.some(box => Math.abs(box.x - x) < box.half + half && Math.abs(box.y - y) < 23)) continue;
      boxes.push({x, y, half});
      const style = boundaryStyles[item.level];
      const button = element("button", item.name);
      button.type = "button";
      button.setAttribute("aria-label", `${style.name} ${item.name}`);
      L.DomEvent.disableClickPropagation(button);
      button.addEventListener("click", () => showResults(item));
      L.tooltip({pane: "administrativeLabels", permanent: true, direction: "center",
                 interactive: true, opacity: 1, className: `boundary-label boundary-label-${item.level}`})
        .setLatLng(item.anchor).setContent(button).addTo(labels);
    }
  }

  const manifest = request(url, "json");
  async function refresh() {
    const ticket = ++revision;
    const status = byId("boundary-status");
    try {
      const levels = await manifest;
      if (ticket !== revision) return;
      const zoom = map.getZoom();
      const bounds = map.getBounds().pad(.12);
      const wanted = new Map();
      for (const [level, metadata] of Object.entries(levels)) {
        if (zoom < metadata.minZoom || !byId(`boundary-${level}`).checked) continue;
        for (const bundle of metadata.bundles) {
          if (bounds.intersects(L.latLngBounds(bundle.bounds))) wanted.set(bundle.url, level);
        }
      }
      for (const [file, entry] of active) {
        if (!wanted.has(file)) {
          layers.removeLayer(entry.layer);
          active.delete(file);
        }
      }
      renderLabels(zoom, levels);
      const needed = [...wanted].filter(([file]) => !active.has(file));
      const pending = await Promise.allSettled(needed.map(async ([file, level]) => {
        const data = await cached(collections, file, () => request(file, "json"), 32);
        return {file, level, data};
      }));
      if (ticket !== revision) return;
      for (const result of pending) {
        if (result.status !== "fulfilled") continue;
        const {file, level, data} = result.value;
        const layer = outline(data, level);
        layers.addLayer(layer);
        active.set(file, {level, data, layer});
      }
      status.hidden = pending.every(result => result.status === "fulfilled");
      renderLabels(zoom, levels);
    } catch (error) {
      status.hidden = false;
      console.warn(error);
    }
  }

  controls.addEventListener("change", refresh);
  map.on("moveend", refresh);
  refresh();
}
