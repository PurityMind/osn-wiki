/* Мини-вики на чистом JS. Статьи лежат в articles/*.md, список — в articles.json */

const $ = (sel) => document.querySelector(sel);
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

let ARTICLES = [];          // [{id, title, categories, file}]
const byId = {};            // id -> статья
const byTitle = {};         // заголовок (в нижнем регистре) -> статья
const texts = {};           // id -> текст markdown (кэш)
let searchReady = null;     // promise: все тексты загружены

const MAIN_PAGE = "main";   // id главной страницы

/* ---------- Загрузка ---------- */

async function init() {
  const res = await fetch("articles.json", { cache: "no-cache" });
  ARTICLES = await res.json();
  ARTICLES.sort((a, b) => a.title.localeCompare(b.title, "ru"));
  for (const a of ARTICLES) {
    byId[a.id] = a;
    byTitle[a.title.toLowerCase()] = a;
    for (const alias of a.aliases || []) byTitle[alias.toLowerCase()] = a;
  }
  buildSidebar();
  window.addEventListener("hashchange", route);
  setupSearch();
  setupMenu();
  route();
}

async function getText(a) {
  if (texts[a.id] === undefined) {
    const r = await fetch("articles/" + a.file, { cache: "no-cache" });
    texts[a.id] = r.ok ? await r.text() : "";
  }
  return texts[a.id];
}

/* ---------- Боковая панель ---------- */

function allCategories() {
  const map = {};
  for (const a of ARTICLES)
    for (const c of a.categories || []) (map[c] = map[c] || []).push(a);
  return map;
}

function buildSidebar() {
  const cats = allCategories();
  $("#cats").innerHTML = Object.keys(cats)
    .sort((a, b) => a.localeCompare(b, "ru"))
    .map((c) => `<li><a href="#/category/${encodeURIComponent(c)}">${esc(c)}</a> <small>(${cats[c].length})</small></li>`)
    .join("");
  $("#all").innerHTML = ARTICLES.map(
    (a) => `<li><a data-id="${a.id}" href="#/wiki/${a.id}">${esc(a.title)}</a></li>`
  ).join("");
}

function markCurrent(id) {
  document.querySelectorAll("#all a").forEach((el) => el.classList.toggle("current", el.dataset.id === id));
}

function setupMenu() {
  $("#menu-btn").onclick = () => document.body.classList.toggle("menu-open");
  $("#sidebar").addEventListener("click", (e) => {
    if (e.target.tagName === "A") document.body.classList.remove("menu-open");
  });
}

/* ---------- Роутер ---------- */

function route() {
  routeInner().catch(showError);
}

function showError(err) {
  console.error(err);
  $("#title").textContent = "Ошибка";
  $("#article").innerHTML =
    `<p class="notfound">Что-то пошло не так при загрузке страницы.</p><pre>${esc(String(err))}</pre>`;
}

async function routeInner() {
  const hash = decodeURIComponent(location.hash.replace(/^#\/?/, ""));
  const [kind, ...rest] = hash.split("/");
  const arg = rest.join("/");

  if (!hash) return showArticle(MAIN_PAGE);
  if (kind === "random") {
    const a = ARTICLES[Math.floor(Math.random() * ARTICLES.length)];
    return location.replace("#/wiki/" + a.id);
  }
  if (kind === "category") return showCategory(arg);
  if (kind === "wiki") return showArticle(arg);
  showNotFound(hash);
}

function setPage(title, html, id) {
  // Оглавление могло быть вставлено внутрь статьи — вернём его на место, чтобы не потерять при перерисовке
  $("#content").insertBefore($("#toc"), $("#article"));
  $("#title").textContent = title;
  $("#article").innerHTML = html;
  $("#toc").hidden = true;
  $("#toc").innerHTML = "";
  $("#categories").innerHTML = "";
  document.title = title + " — Моя вики";
  markCurrent(id || "");
  window.scrollTo(0, 0);
}

function showNotFound(what) {
  setPage("Статья не найдена", `<p class="notfound">Статьи «${esc(what)}» пока нет. Создай файл <code>articles/${esc(what)}.md</code> и добавь его в <code>articles.json</code>.</p>`);
}

async function showArticle(id) {
  const a = byId[id];
  if (!a) return showNotFound(id);
  const md = await getText(a);
  setPage(a.title, render(md), a.id);
  buildToc();
  const cats = a.categories || [];
  $("#categories").innerHTML = cats.length
    ? "<b>Категории:</b> " + cats.map((c) => `<a href="#/category/${encodeURIComponent(c)}">${esc(c)}</a>`).join(" | ")
    : "";
}

function showCategory(name) {
  const list = allCategories()[name] || [];
  const html = list.length
    ? `<ul class="cat-list">${list.map((a) => `<li><a href="#/wiki/${a.id}">${esc(a.title)}</a></li>`).join("")}</ul>`
    : `<p class="notfound">В этой категории пока нет статей.</p>`;
  setPage("Категория: " + name, html);
}

/* ---------- Рендер markdown + [[вики-ссылки]] ---------- */

function render(md) {
  // [[Статья]] и [[Статья|текст ссылки]] -> ссылки (красная, если статьи ещё нет).
  // Блоки кода и `inline code` не трогаем, чтобы в них можно было показывать сам синтаксис.
  const parts = md.split(/(```[\s\S]*?```|`[^`\n]*`)/g);
  md = parts
    .map((part, i) => {
      if (i % 2 === 1) return part; // код
      return part.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, target, label) => {
        const t = target.trim();
        const a = byTitle[t.toLowerCase()] || byId[t];
        const text = (label || t).trim();
        return a
          ? `<a href="#/wiki/${a.id}">${esc(text)}</a>`
          : `<a class="missing" href="#/wiki/${encodeURIComponent(t)}" title="Статьи пока нет">${esc(text)}</a>`;
      });
    })
    .join("");
  return marked.parse(md, { gfm: true, breaks: false });
}

function buildToc() {
  const heads = [...document.querySelectorAll("#article h2, #article h3")];
  if (heads.length < 3) return;
  let n2 = 0, n3 = 0, html = "<strong>Содержание</strong><ol>", open3 = false;
  heads.forEach((h, i) => {
    h.id = "h" + i;
    if (h.tagName === "H2") {
      if (open3) { html += "</ol></li>"; open3 = false; } else if (n2) html += "</li>";
      n2++; n3 = 0;
      html += `<li><a href="#" data-h="h${i}">${n2}. ${esc(h.textContent)}</a>`;
    } else {
      if (!open3) { html += "<ol>"; open3 = true; }
      n3++;
      html += `<li><a href="#" data-h="h${i}">${n2}.${n3} ${esc(h.textContent)}</a></li>`;
    }
  });
  if (open3) html += "</ol>";
  html += "</li></ol>";
  const toc = $("#toc");
  toc.innerHTML = html;
  toc.hidden = false;
  // Хэш в адресе занят роутером, поэтому скроллим вручную
  toc.onclick = (e) => {
    const id = e.target.dataset && e.target.dataset.h;
    if (!id) return;
    e.preventDefault();
    document.getElementById(id).scrollIntoView({ behavior: "smooth", block: "start" });
  };
  // Вставляем оглавление после первого абзаца, как в Википедии
  const first = $("#article p");
  if (first) first.after(toc);
}

/* ---------- Поиск ---------- */

function setupSearch() {
  const input = $("#search");
  const box = $("#results");
  let active = -1;

  const hide = () => { box.hidden = true; active = -1; };

  input.addEventListener("input", async () => {
    const q = input.value.trim();
    if (!q) return hide();
    if (!searchReady) searchReady = Promise.all(ARTICLES.map(getText));
    await searchReady;
    if (input.value.trim() !== q) return; // пока грузилось, запрос изменился
    const hits = search(q);
    box.innerHTML = hits.length
      ? hits.map((h) => `<a href="#/wiki/${h.a.id}"><b>${esc(h.a.title)}</b><small>${h.snippet}</small></a>`).join("")
      : `<div class="none">Ничего не найдено</div>`;
    box.hidden = false;
    active = -1;
  });

  input.addEventListener("keydown", (e) => {
    const items = [...box.querySelectorAll("a")];
    if (e.key === "Escape") { hide(); input.blur(); }
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (!items.length) return;
      e.preventDefault();
      active = (active + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
      items.forEach((el, i) => el.classList.toggle("active", i === active));
    } else if (e.key === "Enter" && items.length) {
      (items[active] || items[0]).click();
    }
  });

  box.addEventListener("click", () => { hide(); input.value = ""; });
  document.addEventListener("click", (e) => { if (!e.target.closest("#search-box")) hide(); });
}

function search(q) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const out = [];
  for (const a of ARTICLES) {
    const title = a.title.toLowerCase();
    const body = (texts[a.id] || "").toLowerCase();
    let score = 0;
    let ok = true;
    for (const w of words) {
      const inTitle = title.includes(w);
      const inBody = body.includes(w);
      if (!inTitle && !inBody) { ok = false; break; }
      if (inTitle) score += title === w ? 100 : title.startsWith(w) ? 20 : 10;
      if (inBody) score += Math.min(body.split(w).length - 1, 5);
    }
    if (ok) out.push({ a, score, snippet: snippetFor(texts[a.id] || "", words[0]) });
  }
  return out.sort((x, y) => y.score - x.score).slice(0, 8);
}

function snippetFor(text, word) {
  const plain = text.replace(/[#*_`>\[\]|]/g, "").replace(/\s+/g, " ");
  const i = plain.toLowerCase().indexOf(word);
  if (i < 0) return esc(plain.slice(0, 80)) + "…";
  const from = Math.max(0, i - 30);
  const part = plain.slice(from, i + 70);
  return (from ? "…" : "") + esc(part) + "…";
}

init().catch((err) => {
  $("#article").innerHTML =
    `<p class="notfound">Не удалось загрузить articles.json. Если открываешь файл с диска, запусти локальный сервер: <code>python3 -m http.server</code></p><pre>${esc(String(err))}</pre>`;
});
