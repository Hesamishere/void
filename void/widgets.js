/* VOID — built-in widget functionality (clock, Pomodoro, calculator, links, calendar, music). */
(() => {
  "use strict";
  const api = window.VOID && window.VOID.widgets;
  if (!api) { console.error("VOID widgets require script.js to load first."); return; }
  const $ = (s, r = document) => r.querySelector(s);
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
  const btn = (text, cls = "ghost-btn", action) => { const b = el("button", cls, text); b.type = "button"; if (action) b.addEventListener("click", action); return b; };
  const safeRead = (key, fallback, validate) => { try { const v = JSON.parse(localStorage.getItem(key)); return validate(v) ? v : fallback; } catch (_) { return fallback; } };
  const safeWrite = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch (_) { return false; } };

  /* Clock & Date */
  api.extend("clock", { init(root) {
    const body = $(".widget-body", root); body.classList.add("center"); body.replaceChildren();
    const time = el("p", "big widget-clock-time", "--:--");
    const date = el("p", "muted small widget-clock-date", ""); body.append(time, date);
    const update = () => { const now = new Date(); time.textContent = now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }); date.textContent = now.toLocaleDateString([], { weekday: "long", month: "long", day: "numeric", year: "numeric" }); };
    update(); const timer = setInterval(update, 1000); root._voidClockTimer = timer;
  }});

  /* Pomodoro — timer state is session-only; focus/break duration preferences persist. */
  api.extend("pomodoro", { init(root) {
    const body = $(".widget-body", root); body.classList.add("center"); body.replaceChildren();
    const KEY = "void-pomodoro-settings";
    const settings = safeRead(KEY, { focus: 25, rest: 5 }, v => v && Number.isInteger(v.focus) && v.focus >= 1 && v.focus <= 120 && Number.isInteger(v.rest) && v.rest >= 1 && v.rest <= 60);
    let mode = "focus", endAt = 0, remaining = settings.focus * 60, interval = null, running = false;
    const display = el("p", "big pomo-time", "25:00");
    const modeLabel = el("p", "muted small pomo-mode", "Focus session");
    const status = el("p", "muted small pomo-status", "Ready when you are.");
    const controls = el("div", "pomo-controls");
    const start = btn("Start focus", "primary-btn"); const reset = btn("Reset"); const switchMode = btn("Break");
    const config = el("div", "pomo-settings");
    const focusLabel = el("label", "small", "Focus (min)"); const focusInput = el("input", "widget-input"); focusInput.type = "number"; focusInput.min = "1"; focusInput.max = "120"; focusInput.value = settings.focus;
    const restLabel = el("label", "small", "Break (min)"); const restInput = el("input", "widget-input"); restInput.type = "number"; restInput.min = "1"; restInput.max = "60"; restInput.value = settings.rest;
    focusLabel.append(focusInput); restLabel.append(restInput); config.append(focusLabel, restLabel);
    controls.append(start, reset, switchMode); body.append(display, modeLabel, controls, config, status);
    const duration = () => (mode === "focus" ? settings.focus : settings.rest) * 60;
    const fmt = s => `${String(Math.floor(Math.max(0, s) / 60)).padStart(2, "0")}:${String(Math.max(0, s) % 60).padStart(2, "0")}`;
    const paint = () => { display.textContent = fmt(remaining); modeLabel.textContent = mode === "focus" ? "Focus session" : "Break time"; start.textContent = running ? "Pause" : (remaining === duration() ? (mode === "focus" ? "Start focus" : "Start break") : "Resume"); switchMode.textContent = mode === "focus" ? "Break" : "Focus"; };
    const stopTick = () => { if (interval) clearInterval(interval); interval = null; };
    const tick = () => { remaining = Math.max(0, Math.ceil((endAt - Date.now()) / 1000)); if (remaining <= 0) { stopTick(); running = false; status.textContent = mode === "focus" ? "Focus session complete. Time for a break!" : "Break complete. Ready to focus?"; } paint(); };
    const begin = () => { endAt = Date.now() + remaining * 1000; running = true; status.textContent = "Timer is running."; stopTick(); interval = setInterval(tick, 1000); paint(); };
    start.addEventListener("click", () => { if (running) { tick(); if (remaining > 0) { running = false; stopTick(); status.textContent = "Paused."; } } else begin(); paint(); });
    reset.addEventListener("click", () => { stopTick(); running = false; remaining = duration(); status.textContent = "Timer reset."; paint(); });
    switchMode.addEventListener("click", () => { stopTick(); running = false; mode = mode === "focus" ? "rest" : "focus"; remaining = duration(); status.textContent = "Mode changed."; paint(); });
    const saveConfig = () => { const f = Number(focusInput.value), r = Number(restInput.value); if (!Number.isInteger(f) || f < 1 || f > 120 || !Number.isInteger(r) || r < 1 || r > 60) { status.textContent = "Choose focus 1–120 and break 1–60 minutes."; return; } settings.focus = f; settings.rest = r; safeWrite(KEY, settings); if (!running) remaining = duration(); paint(); status.textContent = "Timer settings saved."; };
    focusInput.addEventListener("change", saveConfig); restInput.addEventListener("change", saveConfig);
    paint();
  }});

  /* Calculator — small recursive-descent parser; no eval/Function. */
  api.extend("calculator", { init(root) {
    const body = $(".widget-body", root); body.replaceChildren();
    const display = el("output", "calc-display", "0"); display.setAttribute("aria-live", "polite");
    const keys = el("div", "calc-keys");
    const labels = ["C", "±", "%", "÷", "7", "8", "9", "×", "4", "5", "6", "−", "1", "2", "3", "+", "0", ".", "⌫", "="];
    let expression = "", justSolved = false;
    const render = () => { display.textContent = expression || "0"; };
    function calculate(input) {
      const s = input.replace(/×/g, "*").replace(/÷/g, "/").replace(/−/g, "-").replace(/%/g, "/100").replace(/\s/g, "");
      let i = 0;
      function number() { let sign = 1; if (s[i] === "+" || s[i] === "-") { if (s[i++] === "-") sign = -1; } let start = i; while (/[0-9.]/.test(s[i] || "")) i++; if (start === i) throw Error(); const n = Number(s.slice(start, i)); if (!Number.isFinite(n)) throw Error(); return sign * n; }
      function term() { let v = number(); while (s[i] === "*" || s[i] === "/") { const op = s[i++], rhs = number(); if (op === "/" && rhs === 0) throw Error(); v = op === "*" ? v * rhs : v / rhs; } return v; }
      function sum() { let v = term(); while (s[i] === "+" || s[i] === "-") { const op = s[i++], rhs = term(); v = op === "+" ? v + rhs : v - rhs; } return v; }
      const result = sum(); if (i !== s.length || !Number.isFinite(result)) throw Error(); return Number(result.toPrecision(12)).toString();
    }
    function press(k) {
      if (k === "C") expression = "";
      else if (k === "⌫") expression = expression.slice(0, -1);
      else if (k === "=") { if (!expression) return; try { expression = calculate(expression); justSolved = true; } catch (_) { display.textContent = "Error"; expression = ""; return; } }
      else if (k === "±") { if (expression && /^-?\d*\.?\d+$/.test(expression)) expression = expression.startsWith("-") ? expression.slice(1) : "-" + expression; }
      else { if (justSolved && /[0-9.]/.test(k)) expression = ""; justSolved = false; if (/[+−×÷]/.test(k) && !expression && k !== "−") return; expression += k; }
      render();
    }
    labels.forEach(k => { const b = btn(k, /[÷×−+=]/.test(k) ? "calc-key calc-op" : "calc-key"); b.addEventListener("click", () => press(k)); keys.append(b); });
    body.append(display, keys);
    root.addEventListener("keydown", e => { if (e.target.matches("input,textarea")) return; const map = { "*":"×", "/":"÷", "-":"−", "Enter":"=", "Backspace":"⌫", "Escape":"C" }; const k = map[e.key] || e.key; if (/^[0-9.]$/.test(k) || ["+","−","×","÷","=","⌫","C"].includes(k)) { e.preventDefault(); press(k); } });
  }});

  /* Quick Links */
  api.extend("quick-links", { init(root) {
    const KEY = "void-quick-links";
    const body = $(".widget-body", root); body.replaceChildren();
    const form = el("form", "link-form"); const name = el("input", "widget-input"); name.placeholder = "Link name"; name.maxLength = 40; name.setAttribute("aria-label", "Link name");
    const url = el("input", "widget-input"); url.placeholder = "https://example.com"; url.type = "url"; url.setAttribute("aria-label", "Link URL");
    const add = btn("Add", "primary-btn"); add.type = "submit"; form.append(name, url, add);
    const status = el("p", "muted small", ""); status.setAttribute("role", "status"); const list = el("ul", "link-list"); const empty = el("p", "muted small", "No links yet. Add a favorite site above.");
    let links = safeRead(KEY, [], v => Array.isArray(v) && v.length <= 100 && v.every(x => { if (!x || typeof x.name !== "string" || typeof x.url !== "string") return false; try { return ["http:", "https:"].includes(new URL(x.url).protocol); } catch (_) { return false; } }));
    const save = () => { if (!safeWrite(KEY, links)) status.textContent = "Could not save links in this browser."; else status.textContent = ""; };
    const render = () => { list.replaceChildren(); empty.hidden = links.length > 0; links.forEach((item, index) => { const li = el("li", "link-item"); const a = el("a", "link-anchor", item.name); a.href = item.url; a.target = "_blank"; a.rel = "noopener noreferrer"; const remove = btn("×", "ghost-btn", () => { links.splice(index, 1); save(); render(); }); remove.setAttribute("aria-label", `Remove ${item.name}`); li.append(a, remove); list.append(li); }); };
    form.addEventListener("submit", e => { e.preventDefault(); const label = name.value.trim(); let parsed; try { parsed = new URL(url.value.trim()); } catch (_) { status.textContent = "Enter a valid web address."; return; } if (!label || !["http:", "https:"].includes(parsed.protocol)) { status.textContent = "Use a name and an http or https address."; return; } if (links.length >= 100) { status.textContent = "You can save up to 100 links."; return; } links.push({ name: label, url: parsed.href }); save(); name.value = ""; url.value = ""; render(); name.focus(); });
    body.append(form, status, list, empty); render();
  }});

  /* Calendar */
  api.extend("calendar", { init(root) {
    const body = $(".widget-body", root); body.replaceChildren();
    let shown = new Date(); shown.setDate(1);
    const heading = el("div", "calendar-heading"); const title = el("strong", "calendar-title"); const prev = btn("‹", "ghost-btn"); const next = btn("›", "ghost-btn"); prev.setAttribute("aria-label", "Previous month"); next.setAttribute("aria-label", "Next month"); heading.append(prev, title, next);
    const grid = el("div", "calendar-grid"); const weekdays = ["Mon","Tue","Wed","Thu","Fri","Sat","Sun"]; weekdays.forEach(d => grid.append(el("span", "calendar-weekday", d)));
    const render = () => { title.textContent = shown.toLocaleDateString([], { month: "long", year: "numeric" }); grid.querySelectorAll(".calendar-day, .calendar-blank").forEach(n => n.remove()); const first = (shown.getDay() + 6) % 7; const days = new Date(shown.getFullYear(), shown.getMonth() + 1, 0).getDate(); for (let i=0;i<first;i++) grid.append(el("span", "calendar-blank")); for (let d=1;d<=days;d++) { const cell = el("span", "calendar-day", String(d)); if (d === new Date().getDate() && shown.getMonth() === new Date().getMonth() && shown.getFullYear() === new Date().getFullYear()) cell.classList.add("today"); grid.append(cell); } };
    prev.addEventListener("click", () => { shown.setMonth(shown.getMonth()-1); render(); }); next.addEventListener("click", () => { shown.setMonth(shown.getMonth()+1); render(); }); body.append(heading, grid); render();
  }});

  /* Music Player — playlist configured in playlist.json. */
  api.extend("music-player", { init(root) {
    const body = $(".widget-body", root); body.replaceChildren();
    const KEY = "void-music-preferences";
    const prefs = safeRead(KEY, { index: 0, volume: .75, shuffle: false, repeat: "all" }, v => v && Number.isInteger(v.index) && v.index >= 0 && typeof v.volume === "number" && v.volume >= 0 && v.volume <= 1 && typeof v.shuffle === "boolean" && ["all","one","off"].includes(v.repeat));
    const audio = document.createElement("audio"); audio.preload = "metadata";
    const top = el("div", "music-now"), cover = el("div", "music-cover", "♫"), meta = el("div", "music-meta");
    const title = el("strong", "music-title", "Loading playlist…"), subtitle = el("p", "muted small music-subtitle", "Your quiet corner"); meta.append(title, subtitle); top.append(cover, meta);
    const progress = el("input", "music-progress"); progress.type="range"; progress.min="0"; progress.max="1000"; progress.value="0"; progress.setAttribute("aria-label","Track progress");
    const timing=el("div","music-timing"), elapsed=el("span","muted small","0:00"), duration=el("span","muted small","0:00"); timing.append(elapsed,duration);
    const controls=el("div","music-controls"), shuffle=btn("Shuffle"), previous=btn("Prev"), play=btn("Play","music-play"), next=btn("Next"), repeat=btn("Repeat all"); controls.append(shuffle,previous,play,next,repeat);
    const bottom=el("div","music-bottom"), volumeLabel=el("span","muted small","Volume"), volume=el("input","music-volume"); volume.type="range"; volume.min="0"; volume.max="1"; volume.step=".01"; volume.value=String(prefs.volume); volume.setAttribute("aria-label","Volume"); bottom.append(volumeLabel,volume);
    const listHeading=el("p","music-list-heading","PLAYLIST"), list=el("ol","music-track-list"), hint=el("p","muted small music-hint","");
    let tracks=[], current=prefs.index;
    audio.volume=prefs.volume;
    const save=()=>safeWrite(KEY,{index:current,volume:audio.volume,shuffle:prefs.shuffle,repeat:prefs.repeat});
    const fmt=n=>Number.isFinite(n)?`${Math.floor(n/60)}:${String(Math.floor(n%60)).padStart(2,"0")}`:"0:00";
    const label=t=>t.title||t.file.replace(/\.[^.]+$/,'');
    const paint=()=>{ const t=tracks[current]; if(!t){title.textContent="Your playlist is empty";subtitle.textContent="Add tracks in playlist.json";play.textContent="Play";return;} title.textContent=label(t);subtitle.textContent=`${current+1} / ${tracks.length}`;play.textContent=audio.paused?"Play":"Pause";shuffle.setAttribute("aria-pressed",String(prefs.shuffle));repeat.textContent=`Repeat ${prefs.repeat}`;list.querySelectorAll("button").forEach((b,i)=>b.classList.toggle("is-current",i===current)); };
    const load=(i,autoplay=false)=>{if(!tracks.length)return;current=(i+tracks.length)%tracks.length;audio.src=tracks[current].src;audio.load();save();paint();if(autoplay)audio.play().catch(()=>{hint.textContent="Press Play to start music.";});};
    const advance=()=>{if(prefs.repeat==="one"){audio.currentTime=0;audio.play().catch(()=>{});return;}if(prefs.shuffle&&tracks.length>1){let i=current;while(i===current)i=Math.floor(Math.random()*tracks.length);load(i,true);}else if(current<tracks.length-1)load(current+1,true);else if(prefs.repeat==="all")load(0,true);else{audio.pause();audio.currentTime=0;paint();}};
    const render=()=>{list.replaceChildren();tracks.forEach((t,i)=>{const li=el("li","music-track"),b=btn(`${String(i+1).padStart(2,"0")}  ${label(t)}`,"music-track-btn",()=>load(i,true));li.append(b);list.append(li);});};
    previous.addEventListener("click",()=>{if(audio.currentTime>3)audio.currentTime=0;else load(current-1,true);});next.addEventListener("click",advance);
    play.addEventListener("click",()=>{if(!tracks.length)return;if(audio.paused)audio.play().catch(()=>{hint.textContent="Could not play this file. Check its filename and format.";});else audio.pause();});
    shuffle.addEventListener("click",()=>{prefs.shuffle=!prefs.shuffle;save();paint();});repeat.addEventListener("click",()=>{prefs.repeat=prefs.repeat==="all"?"one":prefs.repeat==="one"?"off":"all";save();paint();});
    volume.addEventListener("input",()=>{audio.volume=Number(volume.value);save();});progress.addEventListener("input",()=>{if(Number.isFinite(audio.duration))audio.currentTime=Number(progress.value)/1000*audio.duration;});
    audio.addEventListener("timeupdate",()=>{elapsed.textContent=fmt(audio.currentTime);duration.textContent=fmt(audio.duration);if(Number.isFinite(audio.duration)&&!progress.matches(":active"))progress.value=String(Math.round(audio.currentTime/audio.duration*1000));});audio.addEventListener("play",paint);audio.addEventListener("pause",paint);audio.addEventListener("ended",advance);
    body.append(top,progress,timing,controls,bottom,listHeading,list,hint,audio);
    fetch("playlist.json").then(r=>{if(!r.ok)throw Error();return r.json();}).then(data=>{if(!data||!Array.isArray(data.tracks))throw Error();tracks=data.tracks.filter(t=>t&&typeof t.file==="string"&&/^[\w .()\-]+\.(mp3|ogg|wav|m4a|aac|flac)$/i.test(t.file)).map(t=>({file:t.file,title:typeof t.title==="string"?t.title:"",src:`assets/music/playlist/${encodeURIComponent(t.file)}`}));render();if(!tracks.length){paint();hint.textContent="Add audio files to assets/music and list their filenames in playlist.json.";return;}current=current<tracks.length?current:0;load(current);hint.textContent="Choose a track or press Play. Preferences are saved in this browser.";}).catch(()=>{title.textContent="Playlist unavailable";subtitle.textContent="Check playlist.json";hint.textContent="Browsers block playlist.json on file:// pages. Use GitHub Pages or a local web server.";});
  }});


})();
