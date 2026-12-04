"use strict";

const boundaryStyles = {
  province: {name: "Provincia", color: "#f1f4f8", weight: 1.6, opacity: .75},
  canton: {name: "Cantón", color: "#b9c3cc", weight: 1.2, opacity: .78, dashArray: "6 4"},
  parish: {name: "Parroquia", color: "#b3ddf7", weight: 1.15, opacity: .82},
  zone: {name: "Zona electoral", color: "#e8c6a4", weight: .95, opacity: .87, dashArray: "3 3"},
};

function installTerritoryHighlight(map) {
  const pane = map.createPane("territoryHighlight");
  pane.style.zIndex = 650;
  pane.style.pointerEvents = "none";
  const renderer = L.svg({pane: "territoryHighlight"});
  const files = new Map();
  const backdrop = [[-85, -180], [-85, 180], [85, 180], [85, -180]];
  let mask;
  let generation = 0;

  function clear() {
    generation++;
    mask?.remove();
    mask = undefined;
  }

  async function show(entry, key) {
    clear();
    if (!entry.geometryFile || !key) return;
    const ticket = generation;
    try {
      const data = await cached(files, entry.geometryFile, () => request(entry.geometryFile, "json"));
      if (ticket !== generation) return;
      const feature = data.features.find(f => `${entry.level}:${f.properties.code}` === key);
      if (!feature) return;
      const {type, coordinates} = feature.geometry;
      const polygons = type === "MultiPolygon" ? coordinates : [coordinates];
      const rings = polygons.flatMap(polygon => polygon.map(ring => L.GeoJSON.coordsToLatLngs(ring)));
      mask = L.polygon([backdrop, ...rings], {
        renderer, interactive: false, stroke: false, fillOpacity: .72,
        fillColor: "#000", fillRule: "evenodd", className: "territory-mask",
      }).addTo(map);
    } catch (error) {
      console.warn(error);
    }
  }

  map.on("movestart zoomstart", clear);
  return {show, clear};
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

function installBoundaries(map, atlas, results) {
  const controls = byId("boundaries");
  const {boundaries: url, palette} = atlas;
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
    const key = `${item.level}:${item.code}`;
    results.select(key, false);
    body.append(element("p", "Cargando resultados…"));
    try {
      const {entry, candidates} = await results.context(key);
      if (!map.hasLayer(popup)) return;
      if (entry?.parties) {
        const link = element("a", "Ver ranking provincial");
        link.href = "#territory-results";
        body.replaceChildren(actProgress(entry.acts), link);
      } else {
        body.replaceChildren(actProgress(entry?.acts), candidateRanking(entry, candidates, palette));
      }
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
