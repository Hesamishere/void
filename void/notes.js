/* VOID — notes.js
 * Quick Notes widget. Loaded after script.js; uses only the public VOID.widgets API
 * (the widget is registered by script.js, this file attaches its `init` hook).
 *
 * Storage: localStorage key "void-notes" =
 *   { version: 1, notes: [{ id, text, createdAt, updatedAt }] }   (timestamps in ms, newest note first)
 * Stored data is validated on load; invalid data is ignored and left untouched until the user changes a note.
 * Note text is only ever written to the page with textContent.
 */
(() => {
  "use strict";

  const KEY = "void-notes";
  const VERSION = 1;
  const MAX_LENGTH = 2000;

  const widgets = window.VOID && window.VOID.widgets;
  if (!widgets || typeof widgets.extend !== "function") {
    console.error("VOID: Quick Notes needs script.js (Widget Engine) to load first.");
    return;
  }

  /* ---- Helpers ---- */
  const isPlainObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
  const isTimestamp = (v) => typeof v === "number" && v > 0 && Number.isFinite(new Date(v).getTime());

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function button(label, className, ariaLabel) {
    const b = el("button", className, label);
    b.type = "button";
    if (ariaLabel) b.setAttribute("aria-label", ariaLabel);
    return b;
  }

  function newId(used) {
    let id;
    do {
      id = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
    } while (used.has(id));
    return id;
  }

  function formatTime(ts) {
    const d = new Date(ts);
    const options = { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" };
    if (d.getFullYear() !== new Date().getFullYear()) options.year = "numeric";
    return d.toLocaleString(undefined, options);
  }

  /* ---- Storage ---- */
  let fallbackRaw = null; // used only if localStorage is unavailable

  function readRaw() {
    try { return window.localStorage.getItem(KEY); }
    catch (_) { return fallbackRaw; }
  }

  /** Returns true if the notes were persisted in localStorage. */
  function save(notes) {
    const raw = JSON.stringify({ version: VERSION, notes });
    try { window.localStorage.setItem(KEY, raw); return true; }
    catch (_) { fallbackRaw = raw; return false; }
  }

  /** Keep valid notes, repair what can be repaired (timestamps, duplicate ids), drop the rest. */
  function sanitize(list) {
    const used = new Set();
    const notes = [];
    for (const item of list) {
      if (!isPlainObject(item) || typeof item.text !== "string") continue;
      const text = item.text.trim().slice(0, MAX_LENGTH);
      if (!text) continue;
      const createdAt = isTimestamp(item.createdAt) ? item.createdAt : isTimestamp(item.updatedAt) ? item.updatedAt : Date.now();
      const updatedAt = isTimestamp(item.updatedAt) && item.updatedAt >= createdAt ? item.updatedAt : createdAt;
      let id = typeof item.id === "string" && item.id && item.id.length <= 100 ? item.id : "";
      if (!id || used.has(id)) id = newId(used);
      used.add(id);
      notes.push({ id, text, createdAt, updatedAt });
    }
    return notes;
  }

  function load() {
    const raw = readRaw();
    if (raw === null) return [];
    try {
      const data = JSON.parse(raw);
      if (!isPlainObject(data) || data.version !== VERSION || !Array.isArray(data.notes)) throw new Error("unexpected data shape");
      return sanitize(data.notes);
    } catch (err) {
      console.warn("VOID: ignoring invalid saved notes.", err);
      return [];
    }
  }

  /* ---- Widget ---- */
  function init(container) {
    const form = container.querySelector(".note-form");
    const input = container.querySelector(".note-input");
    const addBtn = form.querySelector("button[type=submit]");
    const list = container.querySelector(".note-list");
    const empty = container.querySelector(".note-empty");
    const status = container.querySelector(".note-status");
    let notes = load();

    function setStatus(message) {
      status.textContent = message;
      status.hidden = !message;
    }

    function commit() {
      setStatus(save(notes) ? "" : "Couldn't save your notes to this browser. They will be lost when you close the page.");
    }

    function updateEmpty() { empty.hidden = notes.length > 0; }
    function updateAddState() { addBtn.disabled = !input.value.trim(); }

    function buildItem(note) {
      const li = el("li", "note");
      li.dataset.noteId = note.id;

      function showView() {
        const edited = note.updatedAt > note.createdAt;
        const time = el("time", "note-time", (edited ? "Edited " : "") + formatTime(note.updatedAt));
        time.dateTime = new Date(note.updatedAt).toISOString();
        time.title = `Created ${formatTime(note.createdAt)}`;

        const label = formatTime(note.createdAt);
        const editBtn = button("Edit", "ghost-btn", `Edit note from ${label}`);
        const deleteBtn = button("Delete", "ghost-btn", `Delete note from ${label}`);
        editBtn.addEventListener("click", showEdit);
        deleteBtn.addEventListener("click", () => {
          notes = notes.filter((n) => n.id !== note.id);
          li.remove();
          updateEmpty();
          commit();
          input.focus();
        });

        const actions = el("div", "note-actions");
        actions.append(editBtn, deleteBtn);
        const foot = el("div", "note-foot");
        foot.append(time, actions);
        li.replaceChildren(el("p", "note-text", note.text), foot);
        return editBtn;
      }

      function showEdit() {
        const area = el("textarea", "note-input");
        area.rows = 3;
        area.maxLength = MAX_LENGTH;
        area.value = note.text;
        area.setAttribute("aria-label", "Edit note");

        const saveBtn = button("Save", "primary-btn");
        const cancelBtn = button("Cancel", "ghost-btn");
        const actions = el("div", "note-actions");
        actions.append(cancelBtn, saveBtn);
        const foot = el("div", "note-foot");
        foot.style.justifyContent = "flex-end";
        foot.append(actions);

        const syncSave = () => { saveBtn.disabled = !area.value.trim(); };
        const close = () => showView().focus();
        syncSave();
        area.addEventListener("input", syncSave);
        area.addEventListener("keydown", (e) => {
          if (e.key === "Escape") { e.preventDefault(); close(); }
          else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); saveBtn.click(); }
        });
        cancelBtn.addEventListener("click", close);
        saveBtn.addEventListener("click", () => {
          const text = area.value.trim();
          if (!text) return;
          if (text !== note.text) {
            note.text = text;
            note.updatedAt = Math.max(Date.now(), note.createdAt + 1);
            commit();
          }
          close();
        });

        li.replaceChildren(area, foot);
        area.focus();
        area.setSelectionRange(area.value.length, area.value.length);
      }

      showView();
      return li;
    }

    function render() {
      list.replaceChildren(...notes.map(buildItem));
      updateEmpty();
    }

    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const text = input.value.trim();
      if (!text) return;
      const now = Date.now();
      const note = { id: newId(new Set(notes.map((n) => n.id))), text, createdAt: now, updatedAt: now };
      notes.unshift(note);
      list.prepend(buildItem(note));
      list.scrollTop = 0;
      input.value = "";
      updateAddState();
      updateEmpty();
      commit();
      input.focus();
    });
    input.addEventListener("input", updateAddState);
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); form.requestSubmit(); }
    });

    // Keep several open tabs in sync so one tab never overwrites another's notes.
    window.addEventListener("storage", (e) => {
      if (e.key === KEY || e.key === null) { notes = load(); render(); }
    });

    render();
    updateAddState();
  }

  widgets.extend("notes", { init });
})();
