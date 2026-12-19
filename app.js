/*
 * OMG SAMSA NOTE Wiki
 * Client-side Wikipedia (Vector skin) engine
 */

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[c]));

/* ---------- Совместимость со старыми WebKit (iOS 13–16) ---------- */

// Выполняет шаг инициализации так, чтобы падение одного шага не ломало остальные
function safe(name, fn) {
  try {
    fn();
  } catch (err) {
    if (window.console) console.error("[init] " + name + ":", err);
  }
}

// MediaQueryList.addEventListener появился только в Safari 14, раньше — addListener
function onMediaChange(mql, handler) {
  if (mql.addEventListener) mql.addEventListener("change", handler);
  else if (mql.addListener) mql.addListener(handler);
}

// navigator.clipboard — Safari 13.1+ и только в secure context; запасной вариант через execCommand
function copyText(text, sourceEl) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).catch(function () {});
      return;
    }
  } catch (e) {}
  try {
    const el = sourceEl || document.createElement("textarea");
    if (!sourceEl) {
      el.value = text;
      el.setAttribute("readonly", "");
      el.style.position = "fixed";
      el.style.opacity = "0";
      document.body.appendChild(el);
    }
    el.select();
    el.setSelectionRange(0, text.length);
    document.execCommand("copy");
    if (!sourceEl) document.body.removeChild(el);
  } catch (e) {}
}

let ARTICLES = window.INITIAL_ARTICLES || [];
const byId = {};
const byTitle = {};
const texts = Object.assign({}, window.INITIAL_TEXTS || {});
let HISTORY = window.INITIAL_HISTORY || {};
let backlinks = {};
let searchReady = null;
let currentArticleId = "main";

const MAIN_PAGE = "main";
const WATCHLIST_KEY = "omg_wiki_watchlist";

/* ---------- Инициализация ---------- */

function indexArticles() {
  ARTICLES.sort((a, b) => a.title.localeCompare(b.title, "ru"));
  for (const a of ARTICLES) {
    byId[a.id] = a;
    byTitle[a.title.toLowerCase()] = a;
    for (const alias of a.aliases || []) {
      byTitle[alias.toLowerCase()] = a;
    }
  }
}

async function init() {
  // Мгновенная синхронная инициализация при наличии INITIAL_DATA
  if (ARTICLES.length > 0) {
    safe("indexArticles", indexArticles);
    safe("buildSidebar", buildSidebar);
    safe("setupTheme", setupTheme);
    safe("setupSearch", setupSearch);
    safe("setupMenu", setupMenu);
    safe("setupModals", setupModals);
    safe("setupWatchlist", setupWatchlist);
    safe("setupHovercards", setupHovercards);
    safe("setupShortcuts", setupShortcuts);
    safe("setupTools", setupTools);
    safe("setupFootnotes", setupFootnotes);
    window._listenersInitialized = true;
    window.addEventListener("hashchange", route);
    route();
  }

  // Обновление articles.json и history.json
  try {
    const res = await fetch("articles.json", { cache: "no-cache" });
    if (res.ok) {
      ARTICLES = await res.json();
      indexArticles();
      buildSidebar();
    }
  } catch (err) {
    if (!ARTICLES.length) {
      showFatalError("Не удалось загрузить articles.json", err);
      return;
    }
  }

  try {
    const hres = await fetch("history.json", { cache: "no-cache" });
    if (hres.ok) HISTORY = await hres.json();
  } catch (e) {}

  // В фоне подтягиваем свежие коммиты напрямую из открытого API Codeberg
  syncOnlineHistory();

  if (!window._listenersInitialized) {
    window._listenersInitialized = true;
    window.addEventListener("hashchange", route);
    route();
  }

  // Фоновая загрузка всех текстов для поиска, всплывающих карточек и ссылок сюда
  searchReady = startSearchIndex();
}

function showFatalError(msg, err) {
  console.error(msg, err);
  $("#title").textContent = "Ошибка загрузки вики";
  $("#article").innerHTML = `
    <div class="siteNotice">
      <p><strong>${esc(msg)}</strong></p>
      <p>Если вы открываете вики локально через проводник, запустите локальный сервер:</p>
      <pre><code>python3 server.py</code></pre>
      <p>И откройте адрес <a href="http://localhost:1711">http://localhost:1711</a>.</p>
      <small style="color:#777;">${esc(String(err))}</small>
    </div>
  `;
}

async function getText(a) {
  if (texts[a.id] === undefined) {
    try {
      const r = await fetch("articles/" + a.file, { cache: "no-cache" });
      texts[a.id] = r.ok ? await r.text() : "";
    } catch {
      texts[a.id] = "";
    }
  }
  return texts[a.id];
}

function startSearchIndex() {
  return preloadAllTexts().then(computeBacklinks).catch((err) => {
    if (window.console) console.error("[search] index:", err);
  });
}

async function preloadAllTexts() {
  await Promise.all(ARTICLES.map(getText));
}

function computeBacklinks() {
  backlinks = {};
  for (const a of ARTICLES) {
    const raw = texts[a.id] || "";
    const linkRe = /\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g;
    let match;
    while ((match = linkRe.exec(raw)) !== null) {
      const targetStr = match[1].trim();
      const target = byTitle[targetStr.toLowerCase()] || byId[targetStr];
      if (target && target.id !== a.id) {
        backlinks[target.id] = backlinks[target.id] || [];
        if (!backlinks[target.id].some((x) => x.id === a.id)) {
          backlinks[target.id].push(a);
        }
      }
    }
  }
}

/* ---------- Боковая панель ---------- */

function allCategories() {
  const map = {};
  for (const a of ARTICLES) {
    for (const c of a.categories || []) {
      (map[c] = map[c] || []).push(a);
    }
  }
  return map;
}

function buildSidebar() {
  const cats = allCategories();
  const catKeys = Object.keys(cats).sort((a, b) => a.localeCompare(b, "ru"));

  $("#cats").innerHTML = catKeys
    .map((c) => `<li><a href="#/category/${encodeURIComponent(c)}"><span class="item-main"><svg class="mdl2-icon" aria-hidden="true"><use href="#icon-tag"></use></svg> <span>${esc(c)}</span></span><span class="cat-count">${cats[c].length}</span></a></li>`)
    .join("");

  $("#all").innerHTML = ARTICLES
    .map((a) => `<li><a data-id="${a.id}" href="#/wiki/${a.id}" title="${esc(a.title)}"><span class="item-main"><svg class="mdl2-icon" aria-hidden="true"><use href="#icon-article"></use></svg> <span>${esc(a.title)}</span></span></a></li>`)
    .join("");
}

function markCurrent(id) {
  document.querySelectorAll("#all a").forEach((el) => {
    el.classList.toggle("current", el.dataset.id === id);
  });
}

function setupTheme() {
  const getTheme = () => document.documentElement.getAttribute("data-theme") || "light";

  const updateButtons = (theme) => {
    const isDark = theme === "dark";
    const label = isDark ? "Переключить на светлую тему" : "Переключить на тёмную тему";
    document.querySelectorAll(".theme-toggle-btn").forEach((btn) => {
      btn.setAttribute("title", label);
      btn.setAttribute("aria-label", label);
    });
  };

  const setTheme = (theme) => {
    document.documentElement.setAttribute("data-theme", theme);
    try {
      localStorage.setItem("omg_wiki_theme", theme);
    } catch {}
    updateButtons(theme);
  };

  const toggle = () => {
    const next = getTheme() === "dark" ? "light" : "dark";
    setTheme(next);
  };

  const desktopBtn = $("#theme-toggle");
  if (desktopBtn) desktopBtn.onclick = toggle;
  const mobileBtn = $("#mobile-theme-toggle");
  if (mobileBtn) mobileBtn.onclick = toggle;

  updateButtons(getTheme());

  if (window.matchMedia) {
    onMediaChange(window.matchMedia("(prefers-color-scheme: dark)"), (e) => {
      try {
        if (!localStorage.getItem("omg_wiki_theme")) {
          setTheme(e.matches ? "dark" : "light");
        }
      } catch (err) {}
    });
  }
}

function setupMenu() {
  const menuBtn = $("#menu-btn");
  const backdrop = $("#mw-drawer-backdrop");
  const closeMenu = () => {
    document.body.classList.remove("menu-open");
    if (backdrop) backdrop.hidden = true;
  };

  if (menuBtn) {
    menuBtn.onclick = () => {
      const isOpen = document.body.classList.toggle("menu-open");
      if (backdrop) backdrop.hidden = !isOpen;
    };
  }
  if (backdrop) {
    backdrop.onclick = closeMenu;
  }
  // Внутри ссылки лежат <span> и <svg>, поэтому tagName === "A" почти никогда не срабатывает
  $("#mw-panel").addEventListener("click", (e) => {
    const link = e.target.closest ? e.target.closest("a") : null;
    if (link) closeMenu();
  });
}

/* ---------- Роутер ---------- */

function route() {
  routeInner().catch((err) => {
    console.error(err);
    setPage(
      "Ошибка",
      `<div class="siteNotice"><p>Что-то пошло не так при загрузке страницы.</p><pre>${esc(String(err))}</pre></div>`,
      "error"
    );
  });
}

async function routeInner() {
  const hash = decodeURIComponent(location.hash.replace(/^#\/?/, ""));
  const [kind, ...rest] = hash.split("/");
  const arg = rest.join("/");

  // Обновляем вид табов
  updateTabs(kind, arg);

  if (!hash) return showArticle(MAIN_PAGE);
  if (kind === "wiki") return showArticle(arg);
  if (kind === "random") {
    const a = ARTICLES[Math.floor(Math.random() * ARTICLES.length)];
    return location.replace("#/wiki/" + a.id);
  }
  if (kind === "category") return showCategory(arg);
  if (kind === "categories") return showAllCategories();
  if (kind === "all") return showAllPages();
  if (kind === "recentchanges") return showRecentChanges();
  if (kind === "whatlinkshere") return showWhatLinksHere(arg || currentArticleId);
  if (kind === "source") return showSourceView(arg || currentArticleId);
  if (kind === "history") return showHistoryView(arg || currentArticleId);
  if (kind === "talk") return location.replace("#/wiki/" + (arg || currentArticleId));
  if (kind === "info") return showInfoView(arg || currentArticleId);
  if (kind === "special") return showSpecial(arg);

  showNotFound(hash);
}

function updateTabs(kind, arg) {
  const isArticle = kind === "" || kind === "wiki";
  const isSource = kind === "source";
  const isHistory = kind === "history";

  const caView = $("#ca-view");
  const caSource = $("#ca-viewsource");
  const caHist = $("#ca-history");

  if (caView) caView.classList.toggle("selected", isArticle);
  if (caSource) caSource.classList.toggle("selected", isSource);
  if (caHist) caHist.classList.toggle("selected", isHistory);

  const targetId = isArticle ? (arg || MAIN_PAGE) : (arg || currentArticleId);
  const tabView = $("#tab-view");
  const tabSource = $("#tab-source");
  const tabHist = $("#tab-history");

  if (tabView) tabView.href = "#/wiki/" + targetId;
  if (tabSource) tabSource.href = "#/source/" + targetId;
  if (tabHist) tabHist.href = "#/history/" + targetId;

  // Мобильные табы
  const mview = $("#mobile-tab-view");
  const msource = $("#mobile-tab-source");
  const mhist = $("#mobile-tab-history");
  if (mview) mview.href = "#/wiki/" + targetId;
  if (msource) msource.href = "#/source/" + targetId;
  if (mhist) mhist.href = "#/history/" + targetId;

  // Обновляем ссылки на инструменты
  const toolLinks = $("#tool-whatlinkshere");
  const toolInfo = $("#tool-info");
  if (toolLinks) toolLinks.href = "#/whatlinkshere/" + targetId;
  if (toolInfo) toolInfo.href = "#/info/" + targetId;
}

function setPage(title, html, id, options = {}) {
  currentArticleId = id || "main";
  const titleEl = $("#title");
  if (titleEl) titleEl.textContent = title;
  const articleEl = $("#article");
  if (articleEl) articleEl.innerHTML = html;

  // Оглавление
  const oldToc = document.getElementById("toc");
  if (oldToc) oldToc.remove();

  // Подзаголовки
  const siteSub = $("#siteSub");
  if (siteSub) siteSub.textContent = options.siteSub || "Материал из OMG SAMSA NOTE — свободной энциклопедии";
  const contentSub = $("#contentSub");
  if (contentSub) contentSub.innerHTML = options.contentSub || "";

  // Категории
  const catEl = $("#categories");
  if (catEl) catEl.innerHTML = "";
  const catlinksEl = $("#catlinks");
  if (catlinksEl) catlinksEl.hidden = true;

  // Скрываем всплывающие карточки предварительного просмотра при переходе
  const hovercard = $("#mw-hovercard");
  if (hovercard) hovercard.hidden = true;

  document.title = title + " — OMG SAMSA NOTE Wiki";
  markCurrent(id || "");
  updateWatchButton(id);
  updateFooterInfo(id);

  window.scrollTo(0, 0);
}

function showNotFound(what) {
  setPage(
    "Статья не найдена",
    `<div class="siteNotice">
      <p>В OMG SAMSA NOTE Wiki пока нет статьи с названием <strong>«${esc(what)}»</strong>.</p>
      <p>Вы можете:</p>
      <ul>
        <li>Проверить правильность написания названия.</li>
        <li>Воспользоваться поиском по всей вики в правом верхнем углу.</li>
        <li>Создать файл <code>articles/${esc(what)}.md</code> и добавить его в <code>articles.json</code> (см. <a href="#/wiki/how-to-edit">Как добавить статью</a>).</li>
      </ul>
    </div>`,
    what,
    { contentSub: `<span>(переход по ссылке «${esc(what)}»)</span>` }
  );
}

// Тексты из data.js отдаются мгновенно, но могут устареть (если data.js не пересобрали после правки .md).
// Поэтому при открытии статьи один раз за сессию тихо проверяем актуальный файл и, если он отличается, обновляем страницу.
const refreshedTexts = {};
function refreshArticleText(a, contentSub) {
  if (refreshedTexts[a.id] || typeof fetch !== "function") return;
  refreshedTexts[a.id] = true;
  fetch("articles/" + a.file, { cache: "no-cache" })
    .then((r) => (r.ok ? r.text() : null))
    .then((fresh) => {
      if (fresh === null || fresh === texts[a.id]) return;
      texts[a.id] = fresh;
      if (currentArticleId !== a.id) return; // пользователь уже ушёл на другую страницу
      const y = window.pageYOffset || 0;
      const toc = document.getElementById("toc");
      if (toc) toc.remove();
      $("#article").innerHTML = renderMarkdown(fresh, a.id);
      buildToc();
      window.scrollTo(0, y);
    })
    .catch(() => {});
}

async function showArticle(id) {
  let a = byId[id];
  let redirectedFrom = null;

  if (!a) {
    const aliasMatch = byTitle[id.toLowerCase()];
    if (aliasMatch) {
      a = aliasMatch;
      redirectedFrom = id;
    }
  }

  if (!a) return showNotFound(id);

  currentArticleId = a.id;
  const md = await getText(a);
  const contentSub = redirectedFrom
    ? `<span>(перенаправлено с «${esc(redirectedFrom)}»)</span>`
    : "";

  setPage(a.title, renderMarkdown(md, a.id), a.id, { contentSub });
  buildToc();
  refreshArticleText(a, contentSub);

  const cats = a.categories || [];
  const catlinksEl = $("#catlinks");
  if (cats.length) {
    $("#categories").innerHTML =
      `<strong><a href="#/categories">Категории</a>:</strong> ` +
      `<ul>${cats.map((c) => `<li><a href="#/category/${encodeURIComponent(c)}">${esc(c)}</a></li>`).join("")}</ul>`;
    if (catlinksEl) catlinksEl.hidden = false;
  } else {
    $("#categories").innerHTML = "";
    if (catlinksEl) catlinksEl.hidden = true;
  }
}

function showCategory(name) {
  const list = allCategories()[name] || [];
  const html = list.length
    ? `<p>В этой категории находится ${list.length} ${pluralize(list.length, "статья", "статьи", "статей")}.</p>
       <ul class="mw-page-list">${list.map((a) => `<li><a href="#/wiki/${a.id}">${esc(a.title)}</a></li>`).join("")}</ul>`
    : `<p>В этой категории пока нет статей.</p>`;

  setPage("Категория: " + name, html, "category-" + name, {
    contentSub: "Служебная категория"
  });
}

function showAllCategories() {
  const cats = allCategories();
  const keys = Object.keys(cats).sort((a, b) => a.localeCompare(b, "ru"));
  const html = `
    <p>Список всех существующих категорий в OMG SAMSA NOTE Wiki:</p>
    <ul class="mw-page-list">
      ${keys.map((k) => `<li><a href="#/category/${encodeURIComponent(k)}">${esc(k)}</a> (${cats[k].length})</li>`).join("")}
    </ul>
  `;
  setPage("Категории", html, "categories", { contentSub: "Служебная страница" });
}

function showAllPages() {
  const sorted = [...ARTICLES].sort((a, b) => a.title.localeCompare(b.title, "ru"));
  const html = `
    <p>Всего в вики представлено ${sorted.length} ${pluralize(sorted.length, "статья", "статьи", "статей")}:</p>
    <ul class="mw-page-list">
      ${sorted.map((a) => `<li><a href="#/wiki/${a.id}">${esc(a.title)}</a></li>`).join("")}
    </ul>
  `;
  setPage("Все страницы", html, "all-pages", { contentSub: "Алфавитный указатель" });
}

function showRecentChanges() {
  syncOnlineHistory();
  const historyEntries = [];
  for (const [aid, commits] of Object.entries(HISTORY)) {
    const article = byId[aid];
    if (!article) continue;
    for (const c of commits) {
      historyEntries.push({ ...c, article });
    }
  }

  historyEntries.sort((a, b) => new Date(b.date) - new Date(a.date));

  const rows = historyEntries.slice(0, 30).map((h) => `
    <tr>
      <td><code>${esc(h.hash)}</code></td>
      <td><a href="#/wiki/${h.article.id}"><strong>${esc(h.article.title)}</strong></a></td>
      <td>${esc(h.author)}</td>
      <td>${formatDate(h.date)}</td>
      <td>${esc(h.message)}</td>
    </tr>
  `).join("");

  const html = `
    <p>Ниже представлен список недавних правок в репозитории OMG SAMSA NOTE Wiki:</p>
    <table class="wikitable history-table">
      <thead>
        <tr>
          <th>Коммит</th>
          <th>Статья</th>
          <th>Автор</th>
          <th>Дата</th>
          <th>Описание правки</th>
        </tr>
      </thead>
      <tbody>
        ${rows || "<tr><td colspan='5'>Нет записей об изменениях</td></tr>"}
      </tbody>
    </table>
  `;
  setPage("Свежие правки", html, "recentchanges", { contentSub: "Журнал изменений" });
}

let _isSyncing = false;
async function syncOnlineHistory() {
  if (_isSyncing) return;
  _isSyncing = true;
  try {
    const res = await fetch("https://codeberg.org/api/v1/repos/zord/osn-wiki/commits?limit=30");
    if (!res.ok) return;
    const list = await res.json();
    if (!Array.isArray(list) || !list.length) return;

    let updated = false;
    for (const item of list) {
      const hash = (item.sha || "").substring(0, 7);
      const commitInfo = item.commit || {};
      const commitAuthor = commitInfo.author || {};
      const author = commitAuthor.name || (item.author && item.author.login) || "Участник";
      const date = commitAuthor.date || item.created;
      const message = (commitInfo.message || "").trim();
      const files = (item.files || []).map((f) => f.filename);

      for (const a of ARTICLES) {
        const afile = "articles/" + a.file;
        if (files.includes(afile) || files.includes("articles.json")) {
          HISTORY[a.id] = HISTORY[a.id] || [];
          if (!HISTORY[a.id].some((c) => c.hash === hash)) {
            HISTORY[a.id].push({ hash, author, date, message });
            HISTORY[a.id].sort((x, y) => new Date(y.date) - new Date(x.date));
            updated = true;
          }
        }
      }
    }

    if (updated) {
      const hash = location.hash;
      if (hash.includes("recentchanges") || hash.includes("history")) {
        // Мягко обновляем отображение, если пользователь на странице истории
        if (hash.includes("recentchanges")) showRecentChanges();
        else if (hash.includes("history")) showHistoryView(currentArticleId);
      }
    }
  } catch (e) {
    // В оффлайне или при блокировке сети остаемся на локальном кэше
  } finally {
    _isSyncing = false;
  }
}

function showWhatLinksHere(id) {
  const a = byId[id] || { id, title: id };
  const links = backlinks[id] || [];

  const html = `
    <p>Следующие страницы ссылаются на <strong>«<a href="#/wiki/${a.id}">${esc(a.title)}</a>»</strong>:</p>
    ${links.length
      ? `<ul class="mw-page-list">${links.map((l) => `<li><a href="#/wiki/${l.id}">${esc(l.title)}</a></li>`).join("")}</ul>`
      : `<p style="color:var(--mw-muted); font-style:italic;">На эту страницу пока нет внешних ссылок из других статей.</p>`
    }
    <hr>
    <p><small><a href="#/wiki/${a.id}">← Вернуться к статье «${esc(a.title)}»</a></small></p>
  `;
  setPage("Ссылки сюда: " + a.title, html, "whatlinkshere-" + id, { contentSub: "Служебная страница" });
}

async function showSourceView(id) {
  const a = byId[id] || byId[MAIN_PAGE];
  const raw = await getText(a);

  const html = `
    <p>Вы просматриваете исходный текст страницы <strong>«<a href="#/wiki/${a.id}">${esc(a.title)}</a>»</strong>:</p>
    <div style="margin: 12px 0;">
      <textarea readonly id="raw-source-area">${esc(raw)}</textarea>
      <div class="modal-actions" style="margin-top: 10px;">
        <button class="modal-btn modal-btn-primary" onclick="copySource()">Скопировать разметку</button>
        <a class="modal-btn" href="#/wiki/${a.id}">← Вернуться к чтению</a>
        <a class="modal-btn" href="#/wiki/how-to-edit">Руководство по редактированию</a>
      </div>
    </div>
  `;
  setPage("Просмотр кода: " + a.title, html, a.id, { contentSub: "Исходный текст" });
}

window.copySource = function() {
  const area = $("#raw-source-area");
  if (area) {
    area.select();
    copyText(area.value, area);
    showToast("Исходный код статьи скопирован в буфер обмена");
  }
};

function showHistoryView(id) {
  const a = byId[id] || byId[MAIN_PAGE];
  const commits = HISTORY[a.id] || [];

  const rows = commits.map((c) => `
    <tr>
      <td><code>${esc(c.hash)}</code></td>
      <td><strong>${esc(c.author)}</strong></td>
      <td>${formatDate(c.date)}</td>
      <td>${esc(c.message)}</td>
    </tr>
  `).join("");

  const html = `
    <p>Журнал изменений статьи <strong>«<a href="#/wiki/${a.id}">${esc(a.title)}</a>»</strong> в репозитории:</p>
    <table class="wikitable history-table">
      <thead>
        <tr>
          <th>Хэш</th>
          <th>Автор</th>
          <th>Дата</th>
          <th>Описание</th>
        </tr>
      </thead>
      <tbody>
        ${rows || "<tr><td colspan='4'>Записи в истории отсутствуют</td></tr>"}
      </tbody>
    </table>
    <div class="modal-actions" style="margin-top: 16px;">
      <a class="modal-btn modal-btn-primary" href="#/wiki/${a.id}">← Вернуться к статье</a>
      <a class="modal-btn" href="#/source/${a.id}">Просмотр исходного текста</a>
    </div>
  `;
  setPage("История изменений: " + a.title, html, a.id, { contentSub: "Журнал ревизий" });
}

function showTalkView(id) {
  const a = byId[id] || byId[MAIN_PAGE];
  const html = `
    <div class="siteNotice">
      <p><strong>Страница обсуждения статьи «${esc(a.title)}»</strong></p>
      <p>Это пространство предназначено для координации правок и обсуждения фактов между участниками чата <em>OMG SAMSA NOTE</em>.</p>
      <p>Обсуждение также ведётся непосредственно в основном Telegram-чате.</p>
    </div>
    <div style="margin: 20px 0;">
      <h3>Как оставить предложение или сообщить об ошибке:</h3>
      <ol>
        <li>Напишите в Telegram-чат канала OMG SAMSA NOTE.</li>
        <li>Или откройте Pull Request в GitHub репозитории вики.</li>
      </ol>
      <div class="modal-actions">
        <a class="modal-btn modal-btn-primary" href="#/wiki/${a.id}">← Вернуться к статье</a>
        <a class="modal-btn" href="#/wiki/how-to-edit">Как добавить статью</a>
      </div>
    </div>
  `;
  setPage("Обсуждение: " + a.title, html, a.id, { contentSub: "Страница обсуждения" });
}

function showInfoView(id) {
  const a = byId[id] || byId[MAIN_PAGE];
  const text = texts[a.id] || "";
  const chars = text.length;
  const words = (text.match(/\S+/g) || []).length;
  const linksCount = (text.match(/\[\[/g) || []).length;
  const blinks = backlinks[a.id] || [];
  const commits = HISTORY[a.id] || [];
  const lastCommit = commits[0] || null;

  const html = `
    <p>Сведения о странице <strong>«<a href="#/wiki/${a.id}">${esc(a.title)}</a>»</strong>:</p>
    <table class="wikitable" style="width: 100%; max-width: 600px;">
      <tr><th>Идентификатор (ID)</th><td><code>${esc(a.id)}</code></td></tr>
      <tr><th>Имя файла</th><td><code>articles/${esc(a.file)}</code></td></tr>
      <tr><th>Категории</th><td>${(a.categories || []).join(", ") || "—"}</td></tr>
      <tr><th>Длина страницы</th><td>${chars} символов (~${words} слов)</td></tr>
      <tr><th>Исходящих вики-ссылок</th><td>${linksCount}</td></tr>
      <tr><th>Входящих ссылок</th><td>${blinks.length} (<a href="#/whatlinkshere/${a.id}">показать</a>)</td></tr>
      <tr><th>Последний автор</th><td>${lastCommit ? esc(lastCommit.author) : "—"}</td></tr>
      <tr><th>Последнее изменение</th><td>${lastCommit ? formatDate(lastCommit.date) : "—"}</td></tr>
    </table>
    <div class="modal-actions" style="margin-top: 16px;">
      <a class="modal-btn modal-btn-primary" href="#/wiki/${a.id}">← Вернуться к статье</a>
      <a class="modal-btn" href="#/history/${a.id}">История изменений</a>
    </div>
  `;
  setPage("Сведения о странице: " + a.title, html, a.id, { contentSub: "Информация" });
}

function showSpecial(page) {
  if (page === "privacy") {
    setPage("Политика конфиденциальности", `
      <p>OMG SAMSA NOTE Wiki уважает конфиденциальность участников.</p>
      <p>Сайт работает полностью на стороне клиента, не использует сторонних трекеров и сохраняет список наблюдения только в локальном хранилище вашего браузера (localStorage).</p>
    `, "privacy", { contentSub: "Служебная информация" });
    return;
  }
  if (page === "disclaimer") {
    setPage("Отказ от ответственности", `
      <p>OMG SAMSA NOTE Wiki является юмористической энциклопедией локального Telegram-сообщества.</p>
      <p>Все персонажи и мемы являются отражением локального фольклора чата. Материалы не преследуют цели кого-либо оскорбить.</p>
    `, "disclaimer", { contentSub: "Отказ от ответственности" });
    return;
  }
  if (page === "feedback") {
    openModal("Сообщить об ошибке", `
      <p>Если вы нашли фактическую неточность, опечатку или баг в оформлении вики:</p>
      <ul>
        <li>Напишите в Telegram владельцу канала (<strong>Xiner</strong> / @puritymind0).</li>
        <li>Или создайте Issue / PR в репозитории проекта.</li>
      </ul>
    `);
    return;
  }

  // Hub всех служебных страниц
  const html = `
    <p>Список служебных страниц OMG SAMSA NOTE Wiki:</p>
    <ul class="mw-page-list">
      <li><a href="#/all">Все страницы</a> — полный алфавитный указатель</li>
      <li><a href="#/categories">Категории</a> — рубрикация всех статей</li>
      <li><a href="#/recentchanges">Свежие правки</a> — журнал коммитов репозитория</li>
      <li><a href="#/random">Случайная статья</a> — случайный переход</li>
      <li><a href="#/special/privacy">Политика конфиденциальности</a></li>
      <li><a href="#/special/disclaimer">Отказ от ответственности</a></li>
    </ul>
  `;
  setPage("Служебные страницы", html, "special", { contentSub: "Навигация" });
}

/* ---------- Рендер Markdown & Вики-ссылок ---------- */

function renderMarkdown(md, articleId) {
  // Обработка [[вики-ссылок]]
  const parts = md.split(/(```[\s\S]*?```|`[^`\n]*`)/g);
  md = parts
    .map((part, i) => {
      if (i % 2 === 1) return part; // код не трогаем
      part = part.replace(/\[\^(\d+)\](?!:)/g, "<sup>[$1]</sup>"); // короткая запись маркера: [^1]
      return part.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, target, label) => {
        const t = target.trim();
        const a = byTitle[t.toLowerCase()] || byId[t];
        const text = (label || t).trim();
        return a
          ? `<a href="#/wiki/${a.id}" data-page="${a.id}" class="mw-wiki-link" title="${esc(a.title)}">${esc(text)}</a>`
          : `<a class="new" href="#/wiki/${encodeURIComponent(t)}" title="${esc(t)} (страница не существует)">${esc(text)}</a>`;
      });
    })
    .join("");
  md = normalizeNotesSection(md);

  // Рендер через Marked
  let html = marked.parse(md, { gfm: true, breaks: false });

  // Пост-обработка HTML через временный контейнер
  const div = sanitizeToElement(html);

  // 1. Превращаем 2-колоночные таблицы карточек в полноценные Wikipedia Infoboxes
  const tables = div.querySelectorAll("table");
  tables.forEach((table, index) => {
    const rows = [...table.querySelectorAll("tr")];
    const firstRowThs = [...table.querySelectorAll("thead th")];
    const isTwoCol = rows.every((r) => r.children.length === 2);

    const textContent = table.textContent.toLowerCase();
    const hasInfoboxKey = textContent.includes("имя участника") ||
                          textContent.includes("справка о меме") ||
                          textContent.includes("период активности");

    if (isTwoCol && hasInfoboxKey) {
      // Это инфобокс
      table.classList.add("infobox");

      // Настраиваем заголовок
      const thead = table.querySelector("thead");
      if (thead) {
        const thRow = thead.querySelector("tr");
        if (thRow) {
          const cells = [...thRow.children];
          const titleText = cells.map((c) => c.textContent.trim()).filter(Boolean).join(" — ") || $("#title").textContent;
          thRow.innerHTML = `<th colspan="2" class="infobox-header">${esc(titleText)}</th>`;
        }
      }

      // Настраиваем метки и значения (превращаем первый столбец в th.infobox-label по стандарту MediaWiki)
      table.querySelectorAll("tbody tr").forEach((tr) => {
        const first = tr.children[0];
        const second = tr.children[1];
        if (first && second) {
          const th = document.createElement("th");
          th.scope = "row";
          th.className = "infobox-label";
          th.innerHTML = first.innerHTML;
          tr.replaceChild(th, first);

          second.classList.add("infobox-data");
        }
      });

      // Перемещаем инфобокс в самое начало статьи, чтобы он начинался на одном уровне с текстом
      div.prepend(table);
    } else {
      table.classList.add("wikitable");
    }
  });

  // 2. Секции h2, h3: проставляем ID и добавляем [править | править код]
  let hIndex = 0;
  div.querySelectorAll("h2, h3").forEach((h) => {
    h.id = "h" + hIndex++;
    const editSpan = document.createElement("span");
    editSpan.className = "mw-editsection noprint";
    editSpan.innerHTML = `
      <span class="mw-editsection-bracket">[</span><a href="#/source/${articleId}" title="Править эту секцию">править</a><span class="mw-editsection-divider"> | </span><a href="#/source/${articleId}" title="Править код этой секции">править код</a><span class="mw-editsection-bracket">]</span>
    `;
    h.appendChild(editSpan);
  });

  // 3. Внешние ссылки: иконка и target="_blank"
  div.querySelectorAll("a").forEach((link) => {
    const href = link.getAttribute("href") || "";
    if (href.startsWith("http://") || href.startsWith("https://")) {
      link.classList.add("external");
      link.setAttribute("target", "_blank");
      link.setAttribute("rel", "noopener noreferrer");
    }
  });

  // 4. Сноски / Примечания
  buildFootnotes(div, articleId);

  return div.innerHTML;
}

/* ---------- Безопасный HTML в статьях (как на GitHub) ---------- */

// Разрешённые теги. Всё остальное «разворачивается» (остаётся текст),
// а опасные теги (script, iframe, style, svg…) удаляются вместе с содержимым.
const HTML_ALLOWED_TAGS = new Set((
  "a abbr b bdo blockquote br caption cite code col colgroup dd del details dfn div dl dt em " +
  "figcaption figure h1 h2 h3 h4 h5 h6 hr i img ins kbd li mark ol p picture pre q rp rt ruby " +
  "s samp small source span strike strong sub summary sup table tbody td tfoot th thead tr tt u ul var wbr " +
  "video audio"
).split(" "));

const HTML_DROP_TAGS = new Set((
  "script style iframe frame frameset object embed applet noscript template textarea title head " +
  "link meta base form input button select option svg math canvas dialog"
).split(" "));

// Разрешённые атрибуты: общие для всех тегов + для конкретных
const HTML_GLOBAL_ATTRS = ["title", "lang", "dir", "align"];
const HTML_TAG_ATTRS = {
  a: ["href"],
  img: ["src", "alt", "width", "height", "valign", "hspace", "vspace"],
  source: ["src", "srcset", "type", "media"],
  video: ["src", "poster", "controls", "loop", "muted", "playsinline", "preload", "width", "height"],
  audio: ["src", "controls", "loop", "muted", "preload"],
  td: ["colspan", "rowspan", "valign", "headers"],
  th: ["colspan", "rowspan", "valign", "scope", "abbr", "headers"],
  col: ["span", "width", "valign"],
  colgroup: ["span", "width", "valign"],
  ol: ["start", "type", "reversed"],
  li: ["value"],
  details: ["open"],
  table: ["border", "cellpadding", "cellspacing", "width"]
};
// class разрешён только для служебных ссылок самой вики ([[...]] превращаются в такие <a>)
const HTML_SAFE_CLASSES = ["mw-wiki-link", "new"];
const HTML_URL_ATTRS = ["href", "src", "poster"];

function isSafeUrl(value, isMedia) {
  // Убираем пробелы и управляющие символы: так «обходят» проверку (java\tscript:)
  const v = String(value).replace(/[\u0000-\u0020\u007f-\u009f\u00ad\u200b-\u200f\u2028\u2029\ufeff]/g, "");
  const m = /^([a-z][a-z0-9+.\-]*):/i.exec(v);
  if (!m) return true; // относительная ссылка или #якорь
  const scheme = m[1].toLowerCase();
  if (scheme === "http" || scheme === "https") return true;
  if (!isMedia && (scheme === "mailto" || scheme === "tel")) return true;
  if (isMedia && scheme === "data") return /^data:image\/(png|gif|jpe?g|webp);/i.test(v);
  return false;
}

function sanitizeAttrs(el, tag) {
  const allowed = HTML_GLOBAL_ATTRS.concat(HTML_TAG_ATTRS[tag] || []);
  [...el.attributes].forEach((attr) => {
    const name = attr.name.toLowerCase();
    let keep = allowed.indexOf(name) !== -1;
    if (name === "class" && tag === "a") {
      const safe = attr.value.split(/\s+/).filter((c) => HTML_SAFE_CLASSES.indexOf(c) !== -1);
      if (safe.length) { el.setAttribute("class", safe.join(" ")); keep = true; }
      else keep = false;
      if (!keep) el.removeAttribute(attr.name);
      return;
    }
    if (name === "data-page" && tag === "a" && /(^|\s)mw-wiki-link(\s|$)/.test(el.getAttribute("class") || "")) keep = true;
    if (keep && HTML_URL_ATTRS.indexOf(name) !== -1 && !isSafeUrl(attr.value, tag !== "a")) keep = false;
    if (keep && name === "srcset") {
      keep = attr.value.split(",").every((part) => isSafeUrl(part.trim().split(/\s+/)[0], true));
    }
    if (!keep) el.removeAttribute(attr.name);
  });
}

function sanitizeNode(parent) {
  [...parent.childNodes].forEach((node) => {
    if (node.nodeType === 3) return; // текст
    if (node.nodeType !== 1) { parent.removeChild(node); return; } // комментарии и прочее
    const tag = node.tagName.toLowerCase();
    if (HTML_DROP_TAGS.has(tag)) { parent.removeChild(node); return; }
    sanitizeNode(node);
    if (!HTML_ALLOWED_TAGS.has(tag)) {
      while (node.firstChild) parent.insertBefore(node.firstChild, node);
      parent.removeChild(node);
      return;
    }
    sanitizeAttrs(node, tag);
  });
}

// HTML парсится в «инертном» документе: там не загружаются картинки и не выполняются обработчики,
// поэтому ничего не успеет сработать до очистки.
function sanitizeToElement(html) {
  const doc = document.implementation.createHTMLDocument("");
  const div = doc.createElement("div");
  div.innerHTML = html;
  sanitizeNode(div);
  return div;
}

/* ---------- Примечания (сноски) ---------- */

// В разделе «Примечания» приводим «1 - текст» к обычному нумерованному списку «1. текст»
function normalizeNotesSection(md) {
  const lines = md.split("\n");
  let inNotes = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].replace(/\r$/, "");
    if (/^#{1,6}\s/.test(line)) {
      inNotes = /^##\s+(Примечания|Сноски)\s*$/i.test(line);
      continue;
    }
    if (inNotes) {
      const m = /^\s*(\d+)\s*[-–—]\s+(.*)$/.exec(line);
      if (m) lines[i] = m[1] + ". " + m[2];
    }
  }
  return lines.join("\n");
}

// Превращаем <sup>[N]</sup> в ссылки на примечания, а в списке добавляем обратные ссылки «^».
// Ссылки идут через data-cite, а не через #якорь: hash занят роутером (#/wiki/...).
function buildFootnotes(div, articleId) {
  let list = null;
  div.querySelectorAll("h2").forEach((h) => {
    if (list) return;
    const first = h.childNodes[0] ? h.childNodes[0].textContent : h.textContent;
    const title = first.trim().toLowerCase();
    if (title !== "примечания" && title !== "сноски") return;
    let el = h.nextElementSibling;
    while (el && el.tagName !== "H2") {
      if (el.tagName === "OL") { list = el; break; }
      el = el.nextElementSibling;
    }
  });
  if (!list) {
    // старый формат: любой нумерованный список, пункты которого начинаются с «^»
    div.querySelectorAll("ol").forEach((ol) => {
      const li = ol.querySelector("li");
      if (!list && li && li.textContent.trim().charAt(0) === "^") list = ol;
    });
  }
  if (!list) return;

  const items = [...list.children].filter((n) => n.tagName === "LI");
  const start = parseInt(list.getAttribute("start"), 10) || 1;
  const prefix = "cite-" + articleId + "-";
  const refs = {};

  // Маркеры в тексте
  div.querySelectorAll("sup").forEach((sup) => {
    if (list.contains(sup)) return;
    const m = /^\[(\d+)\]$/.exec(sup.textContent.trim());
    if (!m) return;
    const n = parseInt(m[1], 10);
    if (!items[n - start]) return; // примечания с таким номером нет — оставляем как есть
    refs[n] = refs[n] || [];
    const id = prefix + "ref-" + n + "-" + (refs[n].length + 1);
    refs[n].push(id);
    sup.className = "reference";
    sup.id = id;
    sup.innerHTML = '<a href="#" data-cite="' + esc(prefix + "note-" + n) + '" title="Перейти к примечанию">[' + n + "]</a>";
  });

  // Сам список
  list.classList.add("references");
  items.forEach((li, i) => {
    const n = start + i;
    li.id = prefix + "note-" + n;
    const html = li.innerHTML;
    const hadCaret = /^\s*\^/.test(html);
    const ids = refs[n] || [];
    let back = "";
    if (ids.length === 1) {
      back = '<span class="mw-cite-backlink"><a href="#" data-cite="' + esc(ids[0]) + '" title="Вернуться к тексту">^</a></span> ';
    } else if (ids.length > 1) {
      back = '<span class="mw-cite-backlink">^ ' + ids.map((id, k) =>
        '<a href="#" data-cite="' + esc(id) + '" title="Вернуться к тексту">' + String.fromCharCode(97 + (k % 26)) + "</a>"
      ).join(" ") + "</span> ";
    } else if (hadCaret) {
      back = '<span class="mw-cite-backlink"><a href="#" data-cite="top" title="Наверх">^</a></span> ';
    }
    li.innerHTML = back + html.replace(/^\s*\^\s*/, "");
  });
}

function scrollToY(y) {
  // scrollTo({behavior}) есть не везде (iOS < 14/15.4), поэтому проверяем поддержку
  if ("scrollBehavior" in document.documentElement.style) {
    try { window.scrollTo({ top: y, behavior: "smooth" }); return; } catch (e) {}
  }
  window.scrollTo(0, y);
}

function setupFootnotes() {
  document.addEventListener("click", (e) => {
    const a = e.target.closest ? e.target.closest("a[data-cite]") : null;
    if (!a) return;
    e.preventDefault();
    const key = a.getAttribute("data-cite");
    if (key === "top") { scrollToY(0); return; }
    const el = document.getElementById(key);
    if (!el) return;
    const bar = document.getElementById("mw-header-mobile");
    const sticky = bar && /sticky|fixed/.test(window.getComputedStyle(bar).position);
    const offset = (sticky ? bar.offsetHeight : 0) + 12;
    const top = el.getBoundingClientRect().top + (window.pageYOffset || document.documentElement.scrollTop) - offset;
    scrollToY(Math.max(0, top));
    el.classList.add("cite-target");
    setTimeout(() => el.classList.remove("cite-target"), 2500);
  });
}

/* ---------- Оглавление (TOC) ---------- */

function buildToc() {
  const heads = [...document.querySelectorAll("#article h2, #article h3")];

  // Удаляем старый toc, если остался
  const oldToc = document.getElementById("toc");
  if (oldToc) oldToc.remove();

  if (heads.length < 3) {
    return;
  }

  let n2 = 0, n3 = 0;
  let html = `
    <div class="toctitle" lang="ru" dir="ltr">
      <strong>Содержание</strong>
      <span class="toctogglespan">
        [<a class="toctogglelink" id="toc-toggle">скрыть</a>]
      </span>
    </div>
    <ul id="toc-list">
  `;

  let inSub = false;

  heads.forEach((h, i) => {
    // Текст без значка [править]
    const titleText = h.childNodes[0] ? h.childNodes[0].textContent.trim() : h.textContent.trim();
    if (h.tagName === "H2") {
      if (inSub) { html += "</ul></li>"; inSub = false; }
      else if (n2 > 0) { html += "</li>"; }
      n2++;
      n3 = 0;
      html += `<li class="toclevel-1"><a href="#" data-h="h${i}"><span class="tocnumber">${n2}</span> <span class="toctext">${esc(titleText)}</span></a>`;
    } else {
      if (!inSub) { html += "<ul>"; inSub = true; }
      n3++;
      html += `<li class="toclevel-2"><a href="#" data-h="h${i}"><span class="tocnumber">${n2}.${n3}</span> <span class="toctext">${esc(titleText)}</span></a></li>`;
    }
  });

  if (inSub) html += "</ul>";
  if (n2 > 0) html += "</li>";
  html += "</ul>";

  const toc = document.createElement("div");
  toc.id = "toc";
  toc.className = "toc";
  toc.setAttribute("role", "navigation");
  toc.innerHTML = html;

  // Плавный скролл по клику
  toc.onclick = (e) => {
    const a = e.target.closest("a[data-h]");
    if (a) {
      e.preventDefault();
      const targetEl = document.getElementById(a.dataset.h);
      if (targetEl) targetEl.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  // Кнопка [скрыть] / [показать]
  const toggleBtn = toc.querySelector("#toc-toggle");
  if (toggleBtn) {
    toggleBtn.onclick = (e) => {
      e.preventDefault();
      const list = toc.querySelector("#toc-list");
      if (list) {
        const isHidden = list.style.display === "none";
        list.style.display = isHidden ? "block" : "none";
        toggleBtn.textContent = isHidden ? "скрыть" : "показать";
      }
    };
  }

  // Вставляем оглавление перед первым h2, или после первого абзаца, или в начало статьи
  const firstH2 = $("#article h2");
  const firstP = $("#article p");
  if (firstH2) {
    firstH2.before(toc);
  } else if (firstP) {
    firstP.after(toc);
  } else {
    const art = $("#article");
    if (art) art.prepend(toc);
  }
}

/* ---------- Поиск ---------- */

function setupSearch() {
  const input = $("#searchInput");
  const box = $("#results");
  let activeIndex = -1;

  const hide = () => {
    box.hidden = true;
    activeIndex = -1;
  };

  input.addEventListener("input", async () => {
    const q = input.value.trim();
    if (!q) return hide();

    if (!searchReady) searchReady = startSearchIndex();
    await searchReady;

    if (input.value.trim() !== q) return;

    const hits = performSearch(q);
    if (!hits.length) {
      box.innerHTML = `<div class="mw-search-none">Ничего не найдено</div>`;
    } else {
      box.innerHTML = hits.map((h, i) => `
        <a class="mw-search-item" data-index="${i}" href="#/wiki/${h.a.id}">
          <span class="mw-search-title">${esc(h.a.title)}</span>
          <span class="mw-search-snippet">${h.snippet}</span>
        </a>
      `).join("") + `
        <div class="mw-search-footer" onclick="openSearchAll('${esc(q)}')">
          содержащие... <strong>${esc(q)}</strong>
        </div>
      `;
    }
    box.hidden = false;
    activeIndex = -1;
  });

  input.addEventListener("keydown", (e) => {
    const items = [...box.querySelectorAll(".mw-search-item")];
    if (e.key === "Escape") {
      hide();
      input.blur();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (!items.length) return;
      e.preventDefault();
      activeIndex = (activeIndex + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
      items.forEach((el, i) => el.classList.toggle("active", i === activeIndex));
    } else if (e.key === "Enter") {
      if (items.length && activeIndex >= 0) {
        items[activeIndex].click();
      } else if (items.length) {
        items[0].click();
      } else if (input.value.trim()) {
        openSearchAll(input.value.trim());
      }
    }
  });

  box.addEventListener("click", (e) => {
    if (e.target.closest(".mw-search-item")) {
      hide();
      input.value = "";
    }
  });

  document.addEventListener("click", (e) => {
    if (!e.target.closest("#p-search")) hide();
  });

  // Мобильная кнопка поиска
  const mobileSearchBtn = $("#mobile-search-btn");
  const mobileBar = $("#mobile-search-bar");
  const mobileInput = $("#mobileSearchInput");
  const mobileBox = $("#mobileResults");

  if (mobileSearchBtn && mobileBar) {
    mobileSearchBtn.onclick = () => {
      const isHidden = mobileBar.hidden;
      mobileBar.hidden = !isHidden;
      if (!mobileBar.hidden && mobileInput) {
        mobileInput.focus();
      }
    };
  }

  if (mobileInput && mobileBox) {
    mobileInput.addEventListener("input", async () => {
      const q = mobileInput.value.trim();
      if (!q) {
        mobileBox.hidden = true;
        return;
      }
      if (!searchReady) searchReady = startSearchIndex();
      await searchReady;
      if (mobileInput.value.trim() !== q) return;

      const hits = performSearch(q);
      if (!hits.length) {
        mobileBox.innerHTML = `<div class="mw-search-none">Ничего не найдено</div>`;
      } else {
        mobileBox.innerHTML = hits.map((h, i) => `
          <a class="mw-search-item" href="#/wiki/${h.a.id}">
            <span class="mw-search-title">${esc(h.a.title)}</span>
            <span class="mw-search-snippet">${h.snippet}</span>
          </a>
        `).join("") + `
          <div class="mw-search-footer" onclick="openSearchAll('${esc(q)}')">
            содержащие... <strong>${esc(q)}</strong>
          </div>
        `;
      }
      mobileBox.hidden = false;
    });

    mobileBox.addEventListener("click", () => {
      mobileBox.hidden = true;
      if (mobileBar) mobileBar.hidden = true;
    });
  }
}

window.openSearchAll = function(query) {
  const hits = performSearch(query);
  const html = `
    <p>Результаты поиска по запросу «<strong>${esc(query)}</strong>»:</p>
    ${hits.length ? `
      <ul class="mw-page-list">
        ${hits.map((h) => `
          <li>
            <a href="#/wiki/${h.a.id}"><strong>${esc(h.a.title)}</strong></a>
            <div style="font-size:12px; color:var(--mw-muted); margin-top:2px;">${h.snippet}</div>
          </li>
        `).join("")}
      </ul>
    ` : `<p class="notfound">Совпадений не найдено.</p>`}
  `;
  setPage("Поиск: " + query, html, "search", { contentSub: "Результаты поиска" });
  $("#results").hidden = true;
};

function performSearch(q) {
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
      if (inTitle) score += title === w ? 100 : title.startsWith(w) ? 30 : 15;
      if (inBody) score += Math.min(body.split(w).length - 1, 5);
    }

    if (ok) {
      out.push({
        a,
        score,
        snippet: snippetFor(texts[a.id] || "", words[0])
      });
    }
  }

  return out.sort((x, y) => y.score - x.score).slice(0, 8);
}

function snippetFor(text, word) {
  const plain = text.replace(/<[^>]+>/g, " ").replace(/[#*_`>\[\]|]/g, "").replace(/\s+/g, " ");
  const i = plain.toLowerCase().indexOf(word);
  if (i < 0) return esc(plain.slice(0, 90)) + "…";
  const from = Math.max(0, i - 25);
  const part = plain.slice(from, i + 85);
  return (from ? "…" : "") + esc(part) + "…";
}

/* ---------- Всплывающие подсказки (Wikipedia Page Previews) ---------- */

function setupHovercards() {
  const card = $("#mw-hovercard");
  if (!card) return;
  let timer = null;
  let currentTargetLink = null;

  const hideCard = () => {
    clearTimeout(timer);
    timer = null;
    currentTargetLink = null;
    card.hidden = true;
  };

  document.addEventListener("mouseover", (e) => {
    const link = e.target.closest("a.mw-wiki-link");
    if (!link) {
      if (!e.target.closest("#mw-hovercard")) {
        hideCard();
      }
      return;
    }

    const pageId = link.dataset.page;
    const a = byId[pageId];
    if (!a) return;

    clearTimeout(timer);
    currentTargetLink = link;
    const initialHash = location.hash;

    timer = setTimeout(async () => {
      // Если курсор уже ушёл или страница сменилась — ничего не показываем
      if (currentTargetLink !== link || location.hash !== initialHash) {
        return;
      }

      const raw = await getText(a);
      if (currentTargetLink !== link || location.hash !== initialHash) {
        return;
      }

      const plain = raw.replace(/<[^>]+>/g, " ").replace(/[#*_`>\[\]|]/g, "").replace(/\s+/g, " ").trim();
      const sentenceMatch = plain.match(/^[\s\S]*?[.!?](?=\s|$)/);
      const firstSentence = (sentenceMatch ? sentenceMatch[0] : plain) || plain.slice(0, 140);

      const titleEl = card.querySelector(".mwe-popups-title");
      if (titleEl) titleEl.textContent = a.title;
      const catEl = card.querySelector(".mwe-popups-category");
      if (catEl) catEl.textContent = (a.categories || []).join(", ");
      const textEl = card.querySelector(".mwe-popups-text");
      if (textEl) textEl.textContent = firstSentence + "…";

      const rect = link.getBoundingClientRect();
      const top = window.scrollY + rect.bottom + 6;
      const left = Math.max(10, Math.min(window.innerWidth - 320, window.scrollX + rect.left));

      card.style.top = top + "px";
      card.style.left = left + "px";
      card.hidden = false;
    }, 280);
  });

  document.addEventListener("mouseout", (e) => {
    const link = e.target.closest("a.mw-wiki-link");
    if (link) {
      const related = e.relatedTarget;
      if (!related || !related.closest("#mw-hovercard")) {
        hideCard();
      }
    }
  });

  card.addEventListener("mouseleave", () => {
    hideCard();
  });

  // При клике на любую ссылку или в любое место страницы — мгновенно скрываем
  document.addEventListener("click", () => {
    hideCard();
  });

  // При скролле скрываем
  window.addEventListener("scroll", () => {
    hideCard();
  }, { passive: true });

  // При смене страницы/хэша скрываем
  window.addEventListener("hashchange", () => {
    hideCard();
  });
}

/* ---------- Список наблюдения (Watchlist) ---------- */

function getWatchlist() {
  try {
    return JSON.parse(localStorage.getItem(WATCHLIST_KEY)) || [];
  } catch {
    return [];
  }
}

function setWatchlist(list) {
  try {
    localStorage.setItem(WATCHLIST_KEY, JSON.stringify(list));
  } catch {}
}

function setupWatchlist() {
  const watchBtn = $("#btn-watch");
  if (!watchBtn) return;

  watchBtn.onclick = () => {
    const list = getWatchlist();
    const idx = list.indexOf(currentArticleId);
    if (idx >= 0) {
      list.splice(idx, 1);
      setWatchlist(list);
      showToast(`Статья «${(byId[currentArticleId] || {}).title || currentArticleId}» удалена из списка наблюдения`);
    } else {
      list.push(currentArticleId);
      setWatchlist(list);
      showToast(`Статья «${(byId[currentArticleId] || {}).title || currentArticleId}» добавлена в список наблюдения`);
    }
    updateWatchButton(currentArticleId);
  };
}

function updateWatchButton(id) {
  const watchItem = $("#ca-watch");
  if (!watchItem) return;
  const isWatched = getWatchlist().includes(id);
  watchItem.classList.toggle("watched", isWatched);
  const btn = watchItem.querySelector("button");
  if (btn) {
    btn.innerHTML = `<svg class="mdl2-icon" aria-hidden="true"><use href="${isWatched ? "#icon-star-fill" : "#icon-star"}"></use></svg>`;
  }
}

/* ---------- Инструменты панели ---------- */

function setupTools() {
  // Постоянная ссылка
  $("#tool-permalink").onclick = (e) => {
    e.preventDefault();
    const url = location.href;
    copyText(url);
    showToast("Постоянная ссылка скопирована в буфер обмена");
  };

  // Печать
  $("#tool-print").onclick = (e) => {
    e.preventDefault();
    window.print();
  };

  // Сообщить об ошибке
  $("#link-bugreport").onclick = (e) => {
    e.preventDefault();
    showSpecial("feedback");
  };

  // Мобильный вид
  $("#link-mobile").onclick = (e) => {
    e.preventDefault();
    document.body.classList.toggle("menu-open");
  };
}

/* ---------- Модальные окна ---------- */

function setupModals() {
  const modal = $("#wiki-modal");
  const closeBtn = $("#modal-close");

  const hide = () => { modal.hidden = true; };

  closeBtn.onclick = hide;
  modal.addEventListener("click", (e) => {
    if (e.target === modal) hide();
  });

  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !modal.hidden) hide();
  });
}

function openModal(title, html) {
  $("#modal-title").textContent = title;
  $("#modal-body").innerHTML = html;
  $("#wiki-modal").hidden = false;
}

function closeModal() {
  $("#wiki-modal").hidden = true;
}

/* ---------- Горячие клавиши ---------- */

function setupShortcuts() {
  window.addEventListener("keydown", (e) => {
    if (e.key === "/" && document.activeElement.tagName !== "INPUT" && document.activeElement.tagName !== "TEXTAREA") {
      e.preventDefault();
      $("#searchInput").focus();
    }
  });
}

/* ---------- Вспомогательные функции ---------- */

function showToast(msg) {
  const toast = $("#wiki-toast");
  toast.textContent = msg;
  toast.hidden = false;
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => { toast.hidden = true; }, 3000);
}

function updateFooterInfo(id) {
  const commits = HISTORY[id] || [];
  const last = commits[0];
  const lastmodEl = $("#footer-info-lastmod");
  if (lastmodEl) {
    if (last) {
      lastmodEl.innerHTML = `Эта страница в последний раз была отредактирована <strong>${formatDate(last.date)}</strong> участником <strong>${esc(last.author)}</strong>.`;
    } else {
      lastmodEl.textContent = "Эта страница поддерживается сообществом OMG SAMSA NOTE.";
    }
  }
}

function formatDate(isoStr) {
  if (!isoStr) return "";
  try {
    const d = new Date(isoStr);
    return d.toLocaleDateString("ru-RU", {
      year: "numeric", month: "long", day: "numeric", hour: "2-digit", minute: "2-digit"
    });
  } catch {
    return isoStr;
  }
}

function pluralize(n, one, two, five) {
  n = Math.abs(n) % 100;
  const n1 = n % 10;
  if (n > 10 && n < 20) return five;
  if (n1 > 1 && n1 < 5) return two;
  if (n1 === 1) return one;
  return five;
}

init();
