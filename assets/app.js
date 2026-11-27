/* 太湖蓝藻水华智能监测与预测系统 —— 前端逻辑
 * 数据来自 data/bundle.js（window.__TAIHU_DATA__），不依赖 fetch，
 * 所以双击 index.html（file://）或部署到 GitHub Pages 都能直接运行。
 */
const HORIZONS = [
  ["1d", "1 天"], ["7d", "7 天"], ["30d", "30 天"], ["90d", "90 天"], ["365d", "1 年"],
];

const state = {};

const $ = (id) => document.getElementById(id);

function showError(msg) {
  const bar = $("errBar");
  if (!bar) return;
  bar.hidden = false;
  bar.textContent = "⚠️ " + msg;
}

/* ---------------------------------------------------------------- 工具 */
function probColor(p) {
  if (p == null || isNaN(p)) return "#334155";
  if (p < 0.25) return "#1e3a5f";
  if (p < 0.5) return "#2f6f9f";
  if (p < 0.7) return "#f59e0b";
  return "#ef4444";
}
function pct(v) { return v == null ? "—" : (v * 100).toFixed(0) + "%"; }
function num(v, d = 0) { return v == null || isNaN(v) ? "—" : Number(v).toFixed(d); }

/* ---------------------------------------------------------------- 地图 */
let map, geoLayer, selectedName = null;
const zoneLayers = {};

function initMap() {
  if (typeof L === "undefined") {
    showError("地图库 Leaflet 未加载（vendor/leaflet.js 缺失）");
    return;
  }
  map = L.map("map", { zoomControl: true, preferCanvas: true })
    .setView([31.22, 120.26], 10);

  // 底图瓦片（联网时好看；断网时只是没有底图，湖区分区照常显示）
  const tile = L.tileLayer("https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png", {
    attribution: "&copy; OpenStreetMap &copy; CARTO", maxZoom: 18,
  });
  tile.on("tileerror", () => { /* 断网时静默忽略 */ });
  tile.addTo(map);

  geoLayer = L.geoJSON(state.zones, {
    style: (f) => zoneStyle(f.properties.name),
    onEachFeature: (feature, layer) => {
      const name = feature.properties.name;
      zoneLayers[name] = layer;
      layer.on({
        click: () => selectZone(name),
        mouseover: (e) => {
          const p = feature.properties;
          const pred = state.pred?.horizons?.["7d"]?.zones?.[name];
          const tip = $("hoverTip");
          tip.innerHTML = `<b>${p.name}</b> · ${p.type} · ${num(p.area_km2)} km²` +
            `<br/>7 天爆发概率：${pct(pred?.prob)}`;
          tip.style.display = "block";
          const pt = map.latLngToContainerPoint(e.latlng);
          tip.style.left = pt.x + 14 + "px";
          tip.style.top = pt.y + 10 + "px";
        },
        mouseout: () => { $("hoverTip").style.display = "none"; },
      });
    },
  }).addTo(map);

  map.fitBounds(geoLayer.getBounds(), { padding: [20, 20] });
  setTimeout(() => map.invalidateSize(), 200);
}

function zoneStyle(name) {
  const p = state.pred?.horizons?.["7d"]?.zones?.[name]?.prob;
  return {
    color: name === selectedName ? "#ffffff" : "#0b1220",
    weight: name === selectedName ? 2.4 : 1,
    fillColor: probColor(p),
    fillOpacity: name === selectedName ? 0.92 : 0.72,
  };
}
function refreshStyles() {
  Object.entries(zoneLayers).forEach(([n, l]) => l.setStyle(zoneStyle(n)));
}

/* ---------------------------------------------------------------- 交互 */
function selectZone(name) {
  selectedName = name;
  refreshStyles();
  const feat = state.zones.features.find((f) => f.properties.name === name);
  if (!feat) return;
  const p = feat.properties;

  $("zoneName").textContent = p.name;
  $("zoneMeta").textContent = `${p.type}湖区 · ${p.name_en || ""}`;
  $("zoneArea").textContent = `${num(p.area_km2)} km²`;

  const hz = state.pred?.horizons || {};
  $("predGrid").innerHTML = HORIZONS.map(([key, label]) => {
    const z = hz[key]?.zones?.[name];
    if (!z) return `<div class="pred"><div class="h">${label}</div><div class="p">—</div></div>`;
    const cls = z.prob >= 0.7 ? "hot" : z.prob >= 0.4 ? "warm" : "cool";
    return `<div class="pred ${cls}">
      <div class="h">${label}</div>
      <div class="p">${pct(z.prob)}</div>
      <div class="a">${num(z.area_km2, 1)} km²</div>
      <div class="ci">${num(z.lo, 0)}–${num(z.hi, 0)}</div>
    </div>`;
  }).join("");
  const asof = hz["1d"]?.target_date || hz["1d"]?.as_of || "—";
  $("predAsOf").textContent = `预测目标日：${asof}（概率=未来窗口内爆发可能性，面积=窗口平均水华面积，区间=90% 共形区间）`;

  renderSeries(name);
  renderFactors(name);
  renderReal(name);
}

function renderSeries(name) {
  if (typeof echarts === "undefined") return;
  const el = $("chartSeries");
  const chart = echarts.init(el, null, { renderer: "canvas" });
  const rows = state.series.monthly[name] || [];
  const total = state.series.monthly.total || [];
  chart.setOption({
    backgroundColor: "transparent",
    grid: { left: 44, right: 14, top: 26, bottom: 28 },
    tooltip: { trigger: "axis", valueFormatter: (v) => num(v, 1) + " km²" },
    legend: { data: ["该湖区", "全湖合计"], textStyle: { color: "#8fa3bd", fontSize: 10 }, top: 0 },
    xAxis: {
      type: "category",
      data: rows.map((d) => d.date),
      axisLabel: { color: "#8fa3bd", fontSize: 9, formatter: (v) => v.slice(0, 4) },
      axisLine: { lineStyle: { color: "#243247" } },
    },
    yAxis: {
      type: "value", name: "km²",
      axisLabel: { color: "#8fa3bd", fontSize: 9 },
      splitLine: { lineStyle: { color: "#1b2537" } },
      nameTextStyle: { color: "#8fa3bd", fontSize: 10 },
    },
    series: [
      {
        name: "该湖区", type: "line", smooth: true, showSymbol: false,
        data: rows.map((d) => d.area_km2),
        lineStyle: { color: "#38bdf8", width: 2 },
        areaStyle: { color: "rgba(56,189,248,.18)" },
      },
      {
        name: "全湖合计", type: "line", smooth: true, showSymbol: false,
        data: total.map((d) => d.area_km2),
        lineStyle: { color: "#f59e0b", width: 1.2, type: "dashed" },
      },
    ],
  });
  window.addEventListener("resize", () => chart.resize());
}

function renderFactors(name) {
  if (typeof echarts === "undefined") return;
  const chart = echarts.init($("chartFactors"), null, { renderer: "canvas" });
  const byZone = state.imp?.by_zone || {};
  const list = (byZone[name] || state.imp?.global || []).slice(0, 6);
  const rows = list.map((d) => ({
    name: d["因子"] || d["中文"], value: Number(d["重要性"] ?? d["reg_importance"] ?? 0),
  }));
  chart.setOption({
    backgroundColor: "transparent",
    grid: { left: 96, right: 20, top: 8, bottom: 20 },
    tooltip: { trigger: "axis", valueFormatter: (v) => Number(v).toFixed(3) },
    xAxis: { type: "value", axisLabel: { color: "#8fa3bd", fontSize: 9 }, splitLine: { lineStyle: { color: "#1b2537" } } },
    yAxis: {
      type: "category", inverse: true,
      data: rows.map((d) => d.name),
      axisLabel: { color: "#cfe0f5", fontSize: 10 },
      axisLine: { lineStyle: { color: "#243247" } },
    },
    series: [{
      type: "bar", data: rows.map((d) => d.value),
      itemStyle: { color: "#38bdf8", borderRadius: [0, 4, 4, 0] },
      barWidth: 12,
    }],
  });
  window.addEventListener("resize", () => chart.resize());
}

function renderReal(name) {
  const obs = state.series.observed_real || [];
  if (!obs.length) { $("realCard").hidden = true; return; }
  $("realCard").hidden = false;
  $("realTable").innerHTML = `<table>
    <thead><tr><th class="left">日期</th><th>该湖区 km²</th><th>全湖 km²</th></tr></thead>
    <tbody>${obs.map((o) => `<tr><td class="left">${o.date}</td>
      <td>${num(o.zones[name], 3)}</td><td>${num(o.total_km2, 3)}</td></tr>`).join("")}
    </tbody></table>
    <p class="muted small">实测值来自 Sentinel-2 FAI&gt;0.1 口径（上一个项目的分区统计）。以上均为冬春季，水华面积接近 0，与季节规律一致。</p>`;
}

/* ---------------------------------------------------------------- 表格 */
function renderMetrics() {
  const hs = state.metrics?.horizon_summary || [];
  if (!hs.length) {
    $("metricsTable").innerHTML = `<p class="muted small">模型尚未训练完成，先运行 <code>python src/train_eval.py</code>。</p>`;
    return;
  }
  const rows = hs.map((r) => {
    const v = String(r["是否可用"] || "");
    const ok = v.includes("可用") && !v.includes("不足");
    return `<tr>
      <td class="left">${r["尺度"]}</td>
      <td>${r["提前天数"]} 天</td>
      <td class="left">${r["最优分类模型"]}</td>
      <td>${num(r["测试AUC"], 3)}</td>
      <td>${num(r["测试F1"], 3)}</td>
      <td class="left">${r["最优回归模型"]}</td>
      <td>${num(r["测试R2"], 3)}</td>
      <td>${num(r["测试RMSE_km2"], 1)}</td>
      <td class="${ok ? "tag-ok" : "tag-no"}">${v || "—"}</td>
    </tr>`;
  }).join("");
  $("metricsTable").innerHTML = `<table>
    <thead><tr>
      <th class="left">尺度</th><th>提前量</th><th class="left">分类模型</th><th>AUC</th><th>F1</th>
      <th class="left">回归模型</th><th>R²</th><th>RMSE(km²)</th><th>结论</th>
    </tr></thead><tbody>${rows}</tbody></table>
    <p class="muted small">分类=AUC/F1（是否发生），回归=R²/RMSE（量的多少）。AUC≥0.75 视为可用。</p>`;
}

function renderAbout() {
  const m = state.meta || {};
  const demo = m.data_mode === "synthetic_demo";
  $("aboutBody").innerHTML = `
    ${demo ? `<div class="warn"><b>演示数据声明：</b>当前长期水华序列为
      「真实气象驱动 + 机理公式」合成的演示序列（2015–2025 逐日），
      <b>不是真实卫星观测</b>。真实观测只有 2026 年 1–3 月的 6 期 Sentinel-2，
      已在右栏单独列出。换成真实序列只需把 <code>data/bloom_series_REAL.csv</code>
      放进 data/ 并把 <code>config.DATA_MODE</code> 设为 real，整套模型会自动重训。</div>` : ""}
    <p><b>影响因子：</b>气温（含滞后水温代理）、积温、风速/风向、静稳日数、短波辐射、
      降水及其累积、湿度与饱和差、季节周期、年际趋势。</p>
    <p><b>建模：</b>分类（是否爆发）用逻辑回归/随机森林/梯度提升/神经网络；
      回归（面积）用岭回归/随机森林/梯度提升/神经网络；按验证集挑最优，
      在 2024–2025 测试集上报告指标，避免时间泄漏。</p>
    <p><b>深度学习：</b>GRU + 注意力 + 多任务输出（1/7/30/90/365 天），
      与同输入的随机森林对比。</p>
    <p><b>可解释性：</b>置换重要性、偏依赖曲线（PDP）、滞后相关分析。</p>
    <p><b>不确定性：</b>共形预测给出 90% 预测区间。</p>
    <p><b>数据来源：</b>气象驱动来自 NASA POWER（31.20°N, 120.20°E，日值）；
      湖界与分区来自 OpenStreetMap 太湖 relation 与太湖流域管理局 9 湖区面积校准。</p>
    <p><b>局限：</b>气象驱动为单点，未含水位/营养盐/风速空间差异；演示序列不可用于科研结论。</p>`;
}

/* ---------------------------------------------------------------- 弹窗 */
function openAbout() {
  $("about").hidden = false;
  $("about").classList.add("show");
}
function closeAbout() {
  $("about").hidden = true;
  $("about").classList.remove("show");
}

/* ---------------------------------------------------------------- 启动 */
function boot() {
  const D = window.__TAIHU_DATA__;
  if (!D) {
    showError("数据未加载：请确认 web/data/bundle.js 存在（重新运行 python src/export_web.py 可生成）。");
    $("zoneMeta").textContent = "数据未加载";
    return;
  }
  Object.assign(state, {
    zones: D.zones, series: D.series, pred: D.predictions,
    metrics: D.metrics, imp: D.importance, meta: D.meta || {},
  });

  const demo = state.meta.data_mode === "synthetic_demo";
  const badge = $("modeBadge");
  badge.textContent = demo ? "演示数据（合成序列）" : "真实观测序列";
  badge.className = "badge " + (demo ? "badge-demo" : "badge-real");

  try {
    initMap();
    renderMetrics();
    renderAbout();
    const first = (state.meta.zones || []).includes("湖心区") ? "湖心区" : state.zones.features[0].properties.name;
    selectZone(first);
    // 地图容器在布局完成后可能尺寸变化，强制重算一次
    setTimeout(() => { if (map) map.invalidateSize(); }, 400);
  } catch (e) {
    console.error(e);
    showError("页面初始化失败：" + e.message);
  }
}

$("btnAbout").onclick = openAbout;
$("btnCloseAbout").onclick = closeAbout;
$("about").addEventListener("click", (e) => { if (e.target.id === "about") closeAbout(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeAbout(); });

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", boot);
} else {
  boot();
}
