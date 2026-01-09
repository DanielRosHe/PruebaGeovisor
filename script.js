/**
 * ================================
 * 1) DATOS DE CONEXIÓN (AQUÍ)
 * ================================
 */
const SUPABASE_URL = "https://yioofdmqjfwsgmxboveg.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_MLaEYA9NJycdtUvx8OuxpQ_le-G0_H8";

/**
 * ================================
 * 2) CAPAS
 * ================================
 * Incluye "reportes" como capa tipo punto
 */
const LAYERS = [
  { id: "agua_potable",   table: "agua_potable",   title: "Agua potable",   geomType: "polygon" },
  { id: "alcantarillado", table: "alcantarillado", title: "Alcantarillado", geomType: "line"    },
  { id: "barrios",        table: "barrios",        title: "Barrios",        geomType: "polygon" },
  { id: "bomberos_wgs84", table: "bomberos_wgs84", title: "Bomberos",       geomType: "point"   },
  { id: "policia_wgs84",  table: "policia_wgs84",  title: "Policía",        geomType: "point"   },
  { id: "salud_wgs84",    table: "salud_wgs84",    title: "Salud",          geomType: "point"   },
  { id: "reportes",       table: "reportes",       title: "Reportes",       geomType: "point"   },
];

const DEFAULT_LIMIT = 5000;

document.addEventListener("DOMContentLoaded", () => {
  /**
   * ================================
   * 3) MAPA BASE
   * ================================
   */
  const map = L.map("map", { zoomControl: true }).setView([4.65, -74.1], 11);

  const osm = L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 20,
    attribution: "&copy; OpenStreetMap contributors"
  }).addTo(map);

  const esriSat = L.tileLayer(
    "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
    { maxZoom: 20, attribution: "Tiles &copy; Esri" }
  );

  L.control.layers({ "OSM": osm, "Satélite (Esri)": esriSat }, null, { collapsed: true }).addTo(map);
  L.control.scale({ imperial: false }).addTo(map);

  // Coordenadas
  const coordCtl = L.control({ position: "bottomleft" });
  coordCtl.onAdd = () => {
    const div = L.DomUtil.create("div", "small");
    div.style.background = "rgba(255,255,255,0.9)";
    div.style.padding = "4px 6px";
    div.style.border = "1px solid #ddd";
    div.style.borderRadius = "6px";
    div.innerText = "Lat,Lng";
    return div;
  };
  coordCtl.addTo(map);
  map.on("mousemove", (e) => {
    coordCtl.getContainer().innerText = `${e.latlng.lat.toFixed(6)}, ${e.latlng.lng.toFixed(6)}`;
  });

  /**
   * ================================
   * 4) UTILIDADES
   * ================================
   */
  const statusEl = document.getElementById("status");
  function logStatus(msg) { statusEl.textContent = msg; }

  function buildRestUrl(table, limit = DEFAULT_LIMIT) {
    return `${SUPABASE_URL}/rest/v1/${encodeURIComponent(table)}?select=*&limit=${limit}`;
  }

  async function fetchGeoJSON(table) {
    const url = buildRestUrl(table);
    const res = await fetch(url, {
      method: "GET",
      headers: {
        "apikey": SUPABASE_ANON_KEY,
        "Authorization": `Bearer ${SUPABASE_ANON_KEY}`,
        "Accept": "application/geo+json",
        "Accept-Profile": "public",
      }
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(`HTTP ${res.status} - ${text || res.statusText}`);
    }
    return await res.json();
  }

  async function insertRow(table, payload) {
    const url = `${SUPABASE_URL}/rest/v1/${encodeURIComponent(table)}`;
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "apikey": SUPABASE_ANON_KEY,
        "Authorization": `Bearer ${SUPABASE_ANON_KEY}`,
        "Content-Type": "application/json",
        "Accept": "application/json",
        "Prefer": "return=representation",
        "Accept-Profile": "public",
      },
      body: JSON.stringify(payload)
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(`INSERT ${table} -> HTTP ${res.status} - ${text || res.statusText}`);
    }
    return await res.json();
  }

  function popupFromProperties(props) {
    if (!props || typeof props !== "object") return "<i>Sin atributos</i>";
    const keys = Object.keys(props).filter(k => k !== "geom");
    if (!keys.length) return "<i>Sin atributos</i>";

    const rows = keys.slice(0, 40).map(k => {
      const v = props[k];
      const safeV = (v === null || v === undefined) ? "" : String(v);
      return `<tr><td style="padding:2px 6px;border-bottom:1px solid #eee;"><b>${k}</b></td><td style="padding:2px 6px;border-bottom:1px solid #eee;">${safeV}</td></tr>`;
    }).join("");

    return `<div style="max-height:220px; overflow:auto;"><table style="border-collapse:collapse;">${rows}</table></div>`;
  }

  /**
   * ================================
   * 5) CAPAS (TOGGLES)
   * ================================
   */
  const leafletLayers = new Map(); // id -> L.GeoJSON layer
  const cacheGeoJSON = new Map();  // id -> GeoJSON data

  function styleFor(geomType) {
    if (geomType === "polygon") return { weight: 2, fillOpacity: 0.25 };
    if (geomType === "line")    return { weight: 3 };
    return {};
  }

  function pointToLayer(feature, latlng) {
    return L.circleMarker(latlng, { radius: 6, weight: 2, fillOpacity: 0.5 });
  }

  async function enableLayer(cfg) {
    if (leafletLayers.has(cfg.id)) {
      leafletLayers.get(cfg.id).addTo(map);
      return;
    }

    logStatus(`Cargando ${cfg.title}...`);

    const geojson = cacheGeoJSON.has(cfg.id) ? cacheGeoJSON.get(cfg.id) : await fetchGeoJSON(cfg.table);
    cacheGeoJSON.set(cfg.id, geojson);

    const layer = L.geoJSON(geojson, {
      style: styleFor(cfg.geomType),
      pointToLayer: cfg.geomType === "point" ? pointToLayer : undefined,
      onEachFeature: (feature, lyr) => {
        if (feature && feature.properties) lyr.bindPopup(popupFromProperties(feature.properties));
      }
    });

    leafletLayers.set(cfg.id, layer);
    layer.addTo(map);

    logStatus(`OK: ${cfg.title} (${geojson?.features?.length ?? 0} features)`);
  }

  function disableLayer(cfg) {
    const layer = leafletLayers.get(cfg.id);
    if (layer) map.removeLayer(layer);
  }

  function fitToActiveLayers() {
    const layersOn = [];
    leafletLayers.forEach((layer) => {
      if (map.hasLayer(layer)) layersOn.push(layer);
    });
    if (!layersOn.length) { logStatus("No hay capas activas para ajustar vista."); return; }

    const group = L.featureGroup(layersOn);
    const b = group.getBounds();
    if (b.isValid()) map.fitBounds(b.pad(0.08));
  }

  function renderLayerList() {
    const container = document.getElementById("layerList");
    container.innerHTML = "";

    for (const cfg of LAYERS) {
      const row = document.createElement("div");
      row.className = "layer-row";

      const chk = document.createElement("input");
      chk.type = "checkbox";
      chk.id = `chk_${cfg.id}`;

      const label = document.createElement("label");
      label.htmlFor = chk.id;
      label.textContent = cfg.title;

      const badge = document.createElement("span");
      badge.className = "badge";
      badge.textContent = cfg.geomType;

      chk.addEventListener("change", async () => {
        if (chk.checked) {
          try { await enableLayer(cfg); }
          catch (e) {
            chk.checked = false;
            logStatus(`Error en ${cfg.title}: ${e.message}`);
            console.error(e);
          }
        } else {
          disableLayer(cfg);
          logStatus(`Apagada: ${cfg.title}`);
        }
      });

      row.appendChild(chk);
      row.appendChild(label);
      row.appendChild(badge);
      container.appendChild(row);
    }
  }

  document.getElementById("btnFit").addEventListener("click", fitToActiveLayers);
  document.getElementById("btnClear").addEventListener("click", () => {
    for (const cfg of LAYERS) {
      const chk = document.getElementById(`chk_${cfg.id}`);
      if (chk) chk.checked = false;
      disableLayer(cfg);
    }
    logStatus("Todas las capas apagadas.");
  });

  /**
   * ================================
   * 6) CREACIÓN DE REPORTES (clic / GPS)
   * ================================
   */
  const btnAddClick = document.getElementById("btnAddClick");
  const btnMyLocation = document.getElementById("btnMyLocation");
  const formBox = document.getElementById("formBox");
  const formErr = document.getElementById("formErr");
  const locHint = document.getElementById("locHint");

  const fTipo = document.getElementById("fTipo");
  const fUsuario = document.getElementById("fUsuario");
  const fObs = document.getElementById("fObs");
  const btnSave = document.getElementById("btnSave");
  const btnCancel = document.getElementById("btnCancel");

  let addMode = false;
  let pendingLatLng = null;
  let pendingMarker = null;

  function showForm(latlng) {
    formErr.textContent = "";
    formBox.style.display = "block";
    pendingLatLng = latlng;
    locHint.textContent = `Ubicación: ${latlng.lat.toFixed(6)}, ${latlng.lng.toFixed(6)}`;

    if (pendingMarker) map.removeLayer(pendingMarker);
    pendingMarker = L.marker(latlng, { draggable: true }).addTo(map);
    pendingMarker.on("dragend", () => {
      const ll = pendingMarker.getLatLng();
      pendingLatLng = ll;
      locHint.textContent = `Ubicación: ${ll.lat.toFixed(6)}, ${ll.lng.toFixed(6)} (arrastraste el punto)`;
    });
  }

  function hideForm() {
    formBox.style.display = "none";
    formErr.textContent = "";
    pendingLatLng = null;
    if (pendingMarker) map.removeLayer(pendingMarker);
    pendingMarker = null;
  }

  function setAddMode(on) {
    addMode = on;
    btnAddClick.classList.toggle("on", on);
    map.getContainer().style.cursor = on ? "crosshair" : "";
    if (on) logStatus("Modo reporte: haz clic en el mapa para ubicar el punto.");
  }

  btnAddClick.addEventListener("click", () => {
    setAddMode(!addMode);
  });

  map.on("click", (e) => {
    if (!addMode) return;
    setAddMode(false);
    showForm(e.latlng);
  });

  btnMyLocation.addEventListener("click", () => {
    formErr.textContent = "";
    if (!navigator.geolocation) {
      formErr.textContent = "Tu navegador no soporta geolocalización.";
      return;
    }
    logStatus("Solicitando ubicación actual...");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const latlng = L.latLng(pos.coords.latitude, pos.coords.longitude);
        map.setView(latlng, Math.max(map.getZoom(), 16));
        showForm(latlng);
        logStatus("Ubicación obtenida. Completa el formulario y guarda.");
      },
      (err) => {
        formErr.textContent = `No fue posible obtener la ubicación: ${err.message}`;
      },
      { enableHighAccuracy: true, timeout: 15000 }
    );
  });

  btnCancel.addEventListener("click", () => {
    hideForm();
    setAddMode(false);
    logStatus("Creación de reporte cancelada.");
  });

  async function refreshReportesLayerIfOn() {
    const cfg = LAYERS.find(x => x.id === "reportes");
    if (!cfg) return;

    const chk = document.getElementById(`chk_${cfg.id}`);
    const isOn = chk && chk.checked;

    cacheGeoJSON.delete(cfg.id);

    if (leafletLayers.has(cfg.id)) {
      map.removeLayer(leafletLayers.get(cfg.id));
      leafletLayers.delete(cfg.id);
    }

    if (isOn) {
      await enableLayer(cfg);
    }
  }

  btnSave.addEventListener("click", async () => {
    try {
      formErr.textContent = "";

      if (!pendingLatLng) {
        formErr.textContent = "Primero define la ubicación del reporte.";
        return;
      }

      const tipo = (fTipo.value || "").trim();
      const usuario = (fUsuario.value || "").trim();
      const obs = (fObs.value || "").trim();

      const errs = [];
      if (!tipo) errs.push("• TipoReporte es obligatorio.");
      if (!usuario) errs.push("• UsuarioReporte es obligatorio.");
      if (obs.length < 10) errs.push("• ObsReporte debe tener mínimo 10 caracteres.");

      if (errs.length) {
        formErr.textContent = errs.join("\n");
        return;
      }

      // Geometría como EWKT
      const ewkt = `SRID=4326;POINT(${pendingLatLng.lng} ${pendingLatLng.lat})`;

      logStatus("Guardando reporte en Supabase...");

      await insertRow("reportes", {
        tiporeporte: tipo,
        usuarioreporte: usuario,
        obsreporte: obs,
        geom: ewkt
      });

      hideForm();
      fTipo.value = "";
      fUsuario.value = "";
      fObs.value = "";

      // Encender capa reportes si estaba apagada; si no, refrescar
      const cfg = LAYERS.find(x => x.id === "reportes");
      const chk = document.getElementById(`chk_${cfg.id}`);
      if (chk && !chk.checked) {
        chk.checked = true;
        await enableLayer(cfg);
      } else {
        await refreshReportesLayerIfOn();
      }

      logStatus("✅ Reporte guardado correctamente.");
    } catch (e) {
      console.error(e);
      formErr.textContent = e.message || String(e);
      logStatus("Error guardando reporte.");
    }
  });

  /**
   * ================================
   * Init
   * ================================
   */
  renderLayerList();
  logStatus("Listo. Activa una capa para cargarla. Usa 'Reportes' para ver y crear puntos.");
});
