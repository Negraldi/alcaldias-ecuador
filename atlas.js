"use strict";

const byId = id => document.getElementById(id);
const integers = new Intl.NumberFormat("es-EC", {maximumFractionDigits: 0});
const decimals = new Intl.NumberFormat("es-EC", {maximumFractionDigits: 2});
const percent = new Intl.NumberFormat("es-EC", {style: "percent", maximumFractionDigits: 2});
const areaSelect = byId("area");

async function request(url, format) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`No se pudo cargar ${url}`);
  return response[format]();
}

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

async function readIndex(panel) {
  const image = new Image();
  await new Promise((resolve, reject) => {
    image.onload = resolve;
    image.onerror = () => reject(new Error(`No se pudo cargar el índice de ${panel.name}`));
    image.src = `${panel.name}-index.png`;
  });
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = panel.size;
  const context = canvas.getContext("2d", {willReadFrequently: true});
  context.drawImage(image, 0, 0);
  return context;
}

function clickPosition(panel, point) {
  const [west, south, east, north] = panel.extent;
  if (point.x < west || point.x >= east || point.y <= south || point.y > north) return null;
  const [width, height] = panel.size;
  return [
    Math.floor((point.x - west) / (east - west) * width),
    Math.floor((north - point.y) / (north - south) * height),
  ];
}

function cached(cache, key, load, capacity = 8) {
  if (cache.has(key)) {
    const current = cache.get(key);
    cache.delete(key);
    cache.set(key, current);
    return current;
  }
  if (cache.size >= capacity) cache.delete(cache.keys().next().value);
  const value = load().catch(error => {
    if (cache.get(key) === value) cache.delete(key);
    throw error;
  });
  cache.set(key, value);
  return value;
}

function resultCard(candidate, voteShare, votes) {
  const card = element("div");
  card.append(element("p", candidate.name, "result-title"));
  if (candidate.canton) {
    card.append(element("p", `${candidate.canton} · ${candidate.province}`));
    card.append(element("p", `${candidate.party} · ${candidate.orientation}`));
  }
  card.append(element("p", `${percent.format(voteShare)} de los votos válidos estimados`));
  card.append(element("p", `${decimals.format(votes)} votos válidos estimados en la celda`, "minor"));
  return card;
}

async function start() {
  const data = await request("atlas.json", "json");
  const date = new Intl.DateTimeFormat("es-EC", {dateStyle: "medium", timeZone: "UTC"});
  const cutoff = `CNE · ${date.format(new Date(data.cut))}`;
  byId("cut").textContent = `${cutoff} · Celdas de ${data.cellSize} m`;

  const map = L.map("map", {minZoom: 4, maxZoom: 17, worldCopyJump: false});
  const resizeMap = new ResizeObserver(() => map.invalidateSize({animate: false}));
  resizeMap.observe(map.getContainer());
  const national = L.latLngBounds(data.panels.flatMap(panel => panel.bounds));
  map.createPane("land").style.zIndex = 150;
  map.createPane("electoralGrid").style.zIndex = 300;
  map.createPane("atlasOutline").style.zIndex = 410;
  const basemap = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxNativeZoom: 19,
    className: "atlas-base",
    attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  }).addTo(map);
  basemap.on("tileerror", () => { byId("basemap-status").hidden = false; });
  L.control.scale({imperial: false}).addTo(map);
  request("geography.json", "json").then(geometry => L.geoJSON(geometry, {
    pane: "land", interactive: false, fillColor: "#151a20", fillOpacity: 1, color: "#3c454f", weight: 1,
    attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  }).addTo(map)).catch(console.warn);

  const overlay = panel => L.imageOverlay(`${panel.name}.png`, panel.bounds, {
    pane: "electoralGrid", className: "atlas-tiles", opacity: 0.92, alt: "",
  });
  const grid = L.layerGroup(data.panels.map(overlay)).addTo(map);
  const detailGrid = L.layerGroup().addTo(map);
  const detailLayers = new Map();
  const outline = L.layerGroup().addTo(map);
  const status = byId("result");
  let queryNumber = 0;
  let detail;
  let detailPending;
  let current = data;

  function updateGrid() {
    const visible = byId("grid").checked;
    const zoomed = Boolean(data.detail && map.getZoom() >= data.detail.minZoom);
    if (zoomed && visible && !detail && !detailPending) {
      detailPending = request(data.detail.url, "json").then(result => {
        if (result.cut !== data.cut) throw new Error("El detalle corresponde a otro corte.");
        detail = result;
        updateGrid();
      }).catch(error => {
        detailPending = undefined;
        console.error(error);
        if (map.getZoom() >= data.detail.minZoom) {
          byId("cut").textContent = `${cutoff} · Celdas de ${data.cellSize} m · Detalle no disponible`;
        }
      });
    }
    const next = zoomed && detail ? detail : data;
    if (next !== current) {
      queryNumber++;
      map.closePopup();
      status.replaceChildren(element("p", "Tocá una celda para consultar su estimación."));
      current = next;
    }
    byId("cut").textContent = `${cutoff} · Celdas de ${current.cellSize} m`;
    if (current === data && visible) grid.addTo(map);
    else grid.removeFrom(map);
    const bounds = map.getBounds().pad(.12);
    const near = current === detail && visible
      ? detail.panels.filter(panel => bounds.overlaps(L.latLngBounds(panel.bounds))) : [];
    const present = new Set(near.map(panel => panel.name));
    for (const [name, layer] of detailLayers) {
      if (!present.has(name)) {
        detailGrid.removeLayer(layer);
        detailLayers.delete(name);
      }
    }
    for (const panel of near) {
      if (!detailLayers.has(panel.name)) {
        const layer = overlay(panel);
        detailLayers.set(panel.name, layer);
        detailGrid.addLayer(layer);
      }
    }
  }

  const shapes = new Map(data.areas.map(area => [area.id, L.geoJSON(area.geometry, {
    pane: "atlasOutline", interactive: false,
  })]));
  const frames = new Map([
    ["national", {name: "Ecuador · continental e insular", bounds: national}],
    ["continental", {name: "Ecuador continental", bounds: data.panels.find(p => p.name === "continental").bounds}],
    ["galapagos", {name: "Galápagos", bounds: data.panels.find(p => p.name === "galapagos").bounds}],
  ]);
  for (const area of data.areas) frames.set(area.id, area);
  const territoryFrame = element("option", "División electoral");
  territoryFrame.value = "";
  territoryFrame.disabled = true;
  territoryFrame.hidden = true;
  areaSelect.replaceChildren(territoryFrame);
  for (const [key, frame] of frames) {
    const option = element("option", frame.name);
    option.value = key;
    areaSelect.append(option);
  }
  areaSelect.value = "continental";
  const layerMenu = byId("layer-menu");
  document.addEventListener("pointerdown", event => {
    if (layerMenu.open && !layerMenu.contains(event.target)) layerMenu.open = false;
  });
  layerMenu.addEventListener("keydown", event => {
    if (event.key !== "Escape" || !layerMenu.open) return;
    layerMenu.open = false;
    layerMenu.querySelector("summary").focus();
  });

  function setFrame() {
    const selected = frames.get(areaSelect.value);
    queryNumber++;
    map.closePopup();
    status.replaceChildren(element("p", "Tocá una celda para ver la candidatura y su porcentaje estimado."));
    const isMetro = Boolean(selected.population);
    byId("population").textContent = isMetro ? `${integers.format(selected.population)} habitantes · Censo 2022` : "";
    outline.clearLayers();
    for (const [id, shape] of shapes) {
      if (isMetro && id !== selected.id) continue;
      shape.setStyle({color: "#f0f2f3", fill: false, opacity: isMetro ? .8 : .42,
                      weight: isMetro ? 1.5 : 1});
      outline.addLayer(shape);
    }
    map.fitBounds(selected.bounds, {padding: [24, 24], maxZoom: 14, animate: false});
  }
  const highlight = installTerritoryHighlight(map);
  const results = installTerritoryResults(data, (entry, key, fit) => {
    highlight.clear();
    if (fit) {
      if (!entry.bounds) {
        areaSelect.value = "continental";
        setFrame();
        return;
      }
      areaSelect.value = "";
      byId("population").textContent = "";
      queryNumber++;
      map.closePopup();
      map.fitBounds(entry.bounds, {padding: [24, 24], maxZoom: 15, animate: false});
    }
    highlight.show(entry, key);
  });
  areaSelect.addEventListener("change", () => {
    setFrame();
    results.select("", false);
  });
  for (const [id, layer] of [["outline", outline], ["basemap", basemap]]) {
    byId(id).addEventListener("change", event => {
      if (event.target.checked) layer.addTo(map);
      else layer.removeFrom(map);
    });
  }
  byId("grid").addEventListener("change", updateGrid);
  map.on("moveend", updateGrid);
  for (const [name, color] of Object.entries(data.palette)) {
    const item = element("li");
    const swatch = element("span", "", "swatch");
    swatch.style.backgroundColor = color;
    item.append(swatch, document.createTextNode(name));
    byId("legend").append(item);
  }

  const indices = new Map();
  const records = new Map();
  async function inspect(latlng) {
    const ticket = ++queryNumber;
    const point = L.CRS.EPSG3857.project(latlng);
    const viewData = current;
    const panels = viewData.panels.flatMap(panel => {
      const position = clickPosition(panel, point);
      return position ? [{panel, position}] : [];
    });
    const present = node => {
      if (ticket !== queryNumber) return;
      status.replaceChildren(node);
      L.popup({ariaLabel: "Resultado estimado de la celda"})
        .setLatLng(latlng).setContent(node.cloneNode(true)).openOn(map);
    };
    if (!panels.length) {
      present(element("p", "No hay estimación para esta celda."));
      return;
    }
    status.replaceChildren(element("p", "Consultando celda…"));
    try {
      for (const {panel, position} of panels) {
        const context = await cached(indices, panel.name, () => readIndex(panel));
        const [red, green, blue] = context.getImageData(...position, 1, 1).data;
        const id = red + 256*green + 65536*blue;
        if (!id) continue;
        const url = panel.records || "cells.bin";
        const view = await cached(records, url, () => request(url, "arrayBuffer")
          .then(buffer => new DataView(buffer)));
        const offset = 8*id;
        const candidate = viewData.candidates[view.getUint16(offset, true)];
        present(resultCard(candidate, view.getUint16(offset+2, true) / 10000, view.getFloat32(offset+4, true)));
        return;
      }
      present(element("p", "No hay estimación para esta celda."));
    } catch (error) {
      present(element("p", "No se pudo consultar la celda. Volvé a intentarlo."));
      console.error(error);
    }
  }
  map.on("click", event => inspect(event.latlng));
  byId("center").addEventListener("click", () => inspect(map.getCenter()));
  areaSelect.disabled = false;
  byId("layers").disabled = false;
  byId("center").disabled = false;
  byId("loading").hidden = true;
  setFrame();
  installBoundaries(map, data, results);
}

start().catch(error => {
  byId("loading").textContent = "No se pudo cargar el visor. Recargá la página para volver a intentar.";
  console.error(error);
});
