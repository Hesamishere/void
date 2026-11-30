/* VOID — script.js
 *
 * Structure
 *   1. Helpers
 *   2. StorageManager   – safe localStorage access (theme, widget visibility)
 *   3. WidgetRegistry   – catalogue of widget definitions (unique, permanent IDs)
 *   4. LayoutManager    – applies visibility to the fixed CSS grid
 *   5. WidgetManager    – mounts widgets, owns visibility state, persists changes
 *   6. WidgetSettingsUI – "Manage Widgets" toggles in the settings popover
 *   7. Public API       – window.VOID.widgets (the only global)
 *   8. Built-in widgets – the seven dashboard widgets, registered via the public API
 *   9. App chrome       – welcome section, theme, settings popover, search, keyboard
 *
 * Adding a widget (no engine changes needed):
 *   1. Add its container to index.html:  <article class="widget" data-widget="my-widget"> … </article>
 *   2. Register it:  VOID.widgets.register({ id: "my-widget", name: "My Widget", description: "…" });
 *      Optional fields: defaultVisible (default true), container (selector or Element),
 *      init(container) – runs once, the first time the widget is visible,
 *      onShow(container) / onHide(container) – run whenever visibility changes.
 *      A widget's own script can add hooks to a built-in widget: VOID.widgets.extend(id, { init }).
 *   3. (Optional) Size/order: add a [data-widget="my-widget"] rule in style.css, "Widget placement".
 *      Without one it is a 1x1 widget placed after the others.
 *   Widget functionality lives in its own code (e.g. a separate script loaded after this file).
 */
(() => {
  "use strict";

  /* ===== 1. Helpers ===== */
  const $ = (sel, root = document) => root.querySelector(sel);
  const isPlainObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

  /** Run a callback so that one failing listener or hook never breaks the engine. */
  function safely(label, fn, ...args) {
    try { return fn(...args); }
    catch (err) { console.error(`VOID: ${label} failed.`, err); return undefined; }
  }

  /* ===== 2. StorageManager ===== */
  const StorageManager = (() => {
    const KEYS = Object.freeze({ theme: "void-theme", widgets: "void-widgets" });
    const WIDGETS_SCHEMA_VERSION = 1;
    const memoryFallback = new Map(); // used when localStorage is unavailable (blocked, private mode…)

    function getItem(key) {
      try { return window.localStorage.getItem(key); }
      catch (_) { return memoryFallback.has(key) ? memoryFallback.get(key) : null; }
    }

    function setItem(key, value) {
      try { window.localStorage.setItem(key, value); }
      catch (_) { memoryFallback.set(key, value); }
    }

    /**
     * Saved widget visibility as a Map(id -> boolean).
     * Anything missing, malformed, or of an unexpected shape is ignored (defaults apply).
     */
    function loadWidgetVisibility() {
      const overrides = new Map();
      const raw = getItem(KEYS.widgets);
      if (raw === null) return overrides;
      try {
        const data = JSON.parse(raw);
        if (!isPlainObject(data) || data.version !== WIDGETS_SCHEMA_VERSION || !isPlainObject(data.visibility)) {
          throw new Error("unexpected data shape");
        }
        for (const [id, value] of Object.entries(data.visibility)) {
          if (typeof value === "boolean") overrides.set(id, value);
        }
      } catch (err) {
        console.warn("VOID: ignoring invalid saved widget settings.", err);
        overrides.clear();
      }
      return overrides;
    }

    /** Writes only VOID's own key; other localStorage entries are never touched. */
    function saveWidgetVisibility(overrides) {
      setItem(KEYS.widgets, JSON.stringify({
        version: WIDGETS_SCHEMA_VERSION,
        visibility: Object.fromEntries(overrides),
      }));
    }

    return Object.freeze({ KEYS, getItem, setItem, loadWidgetVisibility, saveWidgetVisibility });
  })();

  /* ===== 3. WidgetRegistry ===== */
  const WidgetRegistry = (() => {
    const ID_PATTERN = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/; // e.g. "clock", "quick-links"
    const HOOKS = ["init", "onShow", "onHide"];
    const definitions = new Map();
    const listeners = new Set();

    function normalize(def) {
      if (!isPlainObject(def)) throw new TypeError("definition must be an object");
      const { id, name } = def;
      if (typeof id !== "string" || !ID_PATTERN.test(id)) {
        throw new TypeError(`invalid id "${id}" (use lowercase letters, digits and hyphens)`);
      }
      if (definitions.has(id)) throw new Error(`id "${id}" is already registered`);
      if (typeof name !== "string" || !name.trim()) throw new TypeError(`widget "${id}" needs a name`);
      for (const hook of HOOKS) {
        if (def[hook] !== undefined && typeof def[hook] !== "function") {
          throw new TypeError(`widget "${id}": ${hook} must be a function`);
        }
      }
      return Object.freeze({
        id,
        name: name.trim(),
        description: typeof def.description === "string" ? def.description : "",
        defaultVisible: def.defaultVisible !== false,
        container: def.container || `[data-widget="${id}"]`, // selector string or Element
        init: def.init,
        onShow: def.onShow,
        onHide: def.onHide,
      });
    }

    /** Returns true if registered, false (with a console error) if the definition is invalid. */
    function register(def) {
      let entry;
      try { entry = normalize(def); }
      catch (err) { console.error(`VOID: widget not registered: ${err.message}`); return false; }
      definitions.set(entry.id, entry);
      listeners.forEach((fn) => safely("registry listener", fn, entry));
      return true;
    }

    const all = () => Array.from(definitions.values());
    const onRegister = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };

    return Object.freeze({ register, all, onRegister });
  })();

  /* ===== 4. LayoutManager ===== */
  // The grid itself is pure CSS (style.css). This module only reflects visibility into the DOM;
  // hidden widgets are removed from the grid flow and the remaining widgets reflow around them.
  const LayoutManager = (() => {
    let dashboard = null;
    let emptyNotice = null;

    function init() {
      dashboard = $("#dashboard");
      emptyNotice = $("#dashboard-empty");
    }

    function setVisible(container, visible) {
      container.hidden = !visible;
    }

    function refresh(visibleCount) {
      if (dashboard) dashboard.dataset.visibleWidgets = String(visibleCount);
      if (emptyNotice) emptyNotice.hidden = visibleCount > 0;
    }

    return Object.freeze({ init, setVisible, refresh });
  })();

  /* ===== 5. WidgetManager ===== */
  const WidgetManager = (() => {
    const widgets = new Map(); // id -> { def, container, visible, initialized }
    const listeners = new Set();
    let overrides = new Map(); // saved user choices: id -> boolean

    const emit = (event) => listeners.forEach((fn) => safely("widget listener", fn, event));
    const countVisible = () => Array.from(widgets.values()).filter((w) => w.visible).length;

    function resolveContainer(def) {
      const ref = def.container;
      if (ref instanceof Element) return ref;
      if (typeof ref === "string") {
        try { return document.querySelector(ref); } catch (_) { return null; }
      }
      return null;
    }

    function runHook(widget, name) {
      const hook = widget.def[name];
      if (typeof hook === "function") safely(`widget "${widget.def.id}" ${name}()`, hook, widget.container);
    }

    function applyVisibility(widget) {
      LayoutManager.setVisible(widget.container, widget.visible);
      if (widget.visible) {
        if (!widget.initialized) { widget.initialized = true; runHook(widget, "init"); }
        runHook(widget, "onShow");
      } else if (widget.initialized) {
        runHook(widget, "onHide");
      }
      LayoutManager.refresh(countVisible());
    }

    function mount(def) {
      const container = resolveContainer(def);
      if (!container) {
        console.warn(`VOID: widget "${def.id}" has no container in the page; it was skipped.`);
        return;
      }
      for (const other of widgets.values()) {
        if (other.container === container) {
          console.warn(`VOID: widget "${def.id}" shares a container with "${other.def.id}"; it was skipped.`);
          return;
        }
      }
      if (!container.dataset.widget) container.dataset.widget = def.id;
      const visible = overrides.has(def.id) ? overrides.get(def.id) : def.defaultVisible;
      const widget = { def, container, visible, initialized: false };
      widgets.set(def.id, widget);
      applyVisibility(widget);
      emit({ type: "mounted", id: def.id });
    }

    /** Load saved state, mount everything already registered, and mount future registrations. */
    function start() {
      overrides = StorageManager.loadWidgetVisibility();
      WidgetRegistry.all().forEach(mount);
      WidgetRegistry.onRegister(mount);
    }

    const isVisible = (id) => (widgets.has(id) ? widgets.get(id).visible : false);

    function setVisible(id, visible) {
      const widget = widgets.get(id);
      if (!widget || typeof visible !== "boolean") return false;
      if (widget.visible === visible) return true;
      widget.visible = visible;
      overrides.set(id, visible);
      StorageManager.saveWidgetVisibility(overrides);
      applyVisibility(widget);
      emit({ type: "visibility", id });
      return true;
    }

    const list = () => Array.from(widgets.values(), (w) => Object.freeze({
      id: w.def.id, name: w.def.name, description: w.def.description, visible: w.visible,
    }));

    const onChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };

    /**
     * Attach hooks to an already-registered widget (e.g. from the widget's own script).
     * `init` runs now if the widget is visible, otherwise the first time it is shown.
     */
    function extend(id, hooks) {
      const widget = widgets.get(id);
      if (!widget || !isPlainObject(hooks)) return false;
      const next = {};
      for (const name of ["init", "onShow", "onHide"]) {
        if (hooks[name] === undefined) continue;
        if (typeof hooks[name] !== "function") return false;
        next[name] = hooks[name];
      }
      widget.def = Object.freeze({ ...widget.def, ...next });
      if (next.init) widget.initialized = false;
      if (widget.visible && (next.init || next.onShow)) applyVisibility(widget);
      return true;
    }

    return Object.freeze({ start, isVisible, setVisible, list, onChange, extend });
  })();

  /* ===== 6. WidgetSettingsUI ===== */
  const WidgetSettingsUI = (() => {
    let listEl = null;

    function buildRow(widget) {
      const item = document.createElement("li");
      const label = document.createElement("label");
      label.className = "switch-row";
      if (widget.description) label.title = widget.description;

      const text = document.createElement("span");
      text.textContent = widget.name;

      const input = document.createElement("input");
      input.type = "checkbox";
      input.className = "switch";
      input.setAttribute("role", "switch");
      input.dataset.widgetId = widget.id;
      input.checked = widget.visible;
      input.addEventListener("change", () => {
        // If the change is rejected, put the switch back in line with the real state.
        if (!WidgetManager.setVisible(widget.id, input.checked)) input.checked = WidgetManager.isVisible(widget.id);
      });

      label.append(text, input);
      item.append(label);
      return item;
    }

    function render() {
      listEl.replaceChildren(...WidgetManager.list().map(buildRow));
    }

    // Update switches in place so an open popover is never rebuilt under the user's pointer.
    function syncSwitches() {
      WidgetManager.list().forEach((widget) => {
        const input = $(`input[data-widget-id="${widget.id}"]`, listEl);
        if (input) input.checked = widget.visible;
      });
    }

    function init() {
      listEl = $("#widget-toggles");
      if (!listEl) return;
      render();
      WidgetManager.onChange((event) => (event.type === "mounted" ? render() : syncSwitches()));
    }

    return Object.freeze({ init });
  })();

  /* ===== 7. Public API ===== */
  window.VOID = Object.freeze({
    widgets: Object.freeze({
      register: WidgetRegistry.register,
      list: WidgetManager.list,
      isVisible: WidgetManager.isVisible,
      setVisible: WidgetManager.setVisible,
      onChange: WidgetManager.onChange,
      extend: WidgetManager.extend,
    }),
  });

  /* ===== 8. Built-in widgets ===== */
  LayoutManager.init();
  WidgetManager.start();
  [
    { id: "clock", name: "Clock & Date", description: "Current time and date." },
    { id: "notes", name: "Quick Notes", description: "Jot down short notes." },
    { id: "pomodoro", name: "Pomodoro", description: "Focus timer." },
    { id: "calculator", name: "Calculator", description: "Quick calculations." },
    { id: "quick-links", name: "Quick Links", description: "Shortcuts to your favorite sites." },
    { id: "music-player", name: "Music Player", description: "Play your own music." },
    { id: "calendar", name: "Calendar", description: "Month view." },
  ].forEach((widget) => window.VOID.widgets.register({ defaultVisible: true, ...widget }));
  WidgetSettingsUI.init();

  /* ===== 9. App chrome ===== */
  const root = document.documentElement;

  /* ---- Welcome: greeting, date, clock ---- */
  function updateWelcome() {
    const now = new Date();
    const h = now.getHours();
    const greeting = h < 5 ? "Good night" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
    $("#greeting").textContent = greeting;
    $("#today-date").textContent = now.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" });
    $("#welcome-clock").textContent = now.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  }
  updateWelcome();
  setInterval(updateWelcome, 15000);

  /* ---- Theme ---- */
  const themeButtons = document.querySelectorAll("[data-theme-choice]");
  function setTheme(theme, { save = true } = {}) {
    root.dataset.theme = theme;
    themeButtons.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.themeChoice === theme)));
    if (save) StorageManager.setItem(StorageManager.KEYS.theme, theme);
  }
  setTheme(StorageManager.getItem(StorageManager.KEYS.theme) === "light" ? "light" : "dark", { save: false });
  themeButtons.forEach((b) => b.addEventListener("click", () => setTheme(b.dataset.themeChoice)));

  /* ---- Settings popover ---- */
  const settingsBtn = $("#settings-btn");
  const settingsPanel = $("#settings-panel");
  function toggleSettings(open) {
    settingsPanel.hidden = !open;
    settingsBtn.setAttribute("aria-expanded", String(open));
  }
  settingsBtn.addEventListener("click", () => toggleSettings(settingsPanel.hidden));
  document.addEventListener("click", (e) => {
    if (!settingsPanel.hidden && !e.target.closest(".popover-wrap")) toggleSettings(false);
  });

  /* ---- Search overlay ---- */
  const overlay = $("#search-overlay");
  const searchInput = $("#search-input");
  function toggleSearch(open) {
    if (open) toggleSettings(false);
    overlay.hidden = !open;
    if (open) searchInput.focus(); else $("#search-btn").focus();
  }
  $("#search-btn").addEventListener("click", () => toggleSearch(true));
  overlay.addEventListener("click", (e) => { if (e.target === overlay) toggleSearch(false); });

  /* ---- Keyboard ---- */
  document.addEventListener("keydown", (e) => {
    // The search dialog has one focusable element: keep Tab inside it.
    if (e.key === "Tab" && !overlay.hidden) { e.preventDefault(); searchInput.focus(); return; }
    if (e.key === "Escape") {
      if (!overlay.hidden) toggleSearch(false);
      else if (!settingsPanel.hidden) { toggleSettings(false); settingsBtn.focus(); }
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); toggleSearch(true); }
  });
})();
