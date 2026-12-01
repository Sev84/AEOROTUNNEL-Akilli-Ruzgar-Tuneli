"use strict";

(() => {
  const box = document.getElementById("serialBox");
  if (!box) return;
  const title = document.createElement("h2");
  title.textContent = "USB ile canlı fiziksel ölçüm";
  const description = document.createElement("p");
  const actions = document.createElement("div");
  actions.className = "actions";
  const status = document.createElement("p");
  status.setAttribute("role", "status");
  box.append(title, description, actions, status);

  if (!window.isSecureContext || !navigator.serial) {
    description.textContent = "Bu tarayıcı USB seri bağlantısını desteklemiyor. Kartın CSV veya JSONL kaydını yukarıdan açabilirsiniz.";
    return;
  }
  description.textContent = "Deneyap Kartı USB ile bağlayın. Karttan 115200 baud ile gelen PHYSICAL kayıtları grafiğe eklenir. Bağlantı yalnızca veri okur.";
  function button(label, id) {
    const el = document.createElement("button");
    el.type = "button";
    el.id = id;
    el.textContent = label;
    actions.append(el);
    return el;
  }
  const open = button("USB bağlantısını aç", "usbOpen");
  const stop = button("Okumayı durdur", "usbStop");
  const download = button("Son USB kaydını indir", "usbDownload");
  stop.disabled = download.disabled = true;
  let active = null;
  let captured = [];
  let filename = "";
  download.addEventListener("click", () => {
    if (!captured.length) return;
    const url = URL.createObjectURL(new Blob([captured.join("\n") + "\n"], {type:"application/x-ndjson"}));
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  stop.addEventListener("click", () => {
    if (!active) return;
    active.stopped = true;
    stop.disabled = true;
    if (active.reader) active.reader.cancel().catch(() => {});
  });

  open.addEventListener("click", async () => {
    if (active) return;
    const api = window.AeoroExperiment;
    if (!api) {
      status.textContent = "Grafik bölümü henüz yüklenemedi. Sayfayı yenileyebilirsiniz.";
      return;
    }
    const state = {stopped:false, reader:null};
    active = state;
    open.disabled = true;
    status.textContent = "USB bağlantı noktası seçiliyor…";
    let port, handle, opened = false, timer, count = 0, skipped = 0, receivedEnd = false;
    let pending = [], tail = "", skipLong = false, limitReached = false;
    const decoder = new TextDecoder();
    function flush() {
      if (!pending.length) return;
      const result = api.serialAppend(handle, pending.join("\n"));
      count += result.accepted;
      skipped += result.rejected;
      pending = [];
      status.textContent = "Canlı fiziksel kayıt: " + count + " satır grafiğe alındı. Atlanan satır: " + skipped + ".";
    }
    function parts(text, final = false) {
      const lines = (tail + text).split("\n");
      tail = final ? "" : lines.pop();
      for (const raw of lines) {
        if (skipLong) { skipLong = false; continue; }
        const line = raw.trim();
        if (!line) continue;
        if (line.length > 4096) { skipped++; continue; }
        let record;
        try { record = JSON.parse(line); } catch { skipped++; continue; }
        if (!record || record.kind !== "PHYSICAL") { skipped++; continue; }
        pending.push(line);
        captured.push(line);
        if (captured.length >= 20000) {
          limitReached = true;
          state.stopped = true;
          break;
        }
      }
      if (tail.length > 4096) {
        if (!skipLong) skipped++;
        skipLong = true;
        tail = "";
      }
    }
    try {
      port = await navigator.serial.requestPort();
      await port.open({baudRate:115200});
      opened = true;
      if (!port.readable) throw Error("Seçilen bağlantı noktasından veri okunamıyor.");
      state.reader = port.readable.getReader();
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      handle = api.serialStart("USB " + stamp);
      captured = [];
      filename = "AEORO_WIND_USB_" + stamp + ".jsonl";
      download.disabled = true;
      stop.disabled = false;
      status.textContent = "USB açık. Karttan fiziksel ölçüm bekleniyor.";
      timer = setInterval(flush, 350);
      while (!state.stopped) {
        const {value, done} = await state.reader.read();
        if (done) { receivedEnd = true; break; }
        parts(decoder.decode(value, {stream:true}));
      }
      if (!limitReached) parts(decoder.decode(), true);
      flush();
      const reason = limitReached ? "20.000 satırlık kayıt tamamlandı. Dosyayı indirerek yeni kayıt açabilirsiniz." :
        (receivedEnd && !state.stopped ? "USB veri akışı sona erdi." : "USB okuması durduruldu.");
      status.textContent = reason + " Grafiğe alınan: " + count + ". Atlanan: " + skipped + ".";
    } catch (err) {
      if (handle !== undefined && pending.length) flush();
      status.textContent = err.name === "NotFoundError" ? "Bağlantı noktası seçilmedi." :
        "USB bağlantısı sonlandı: " + (err.message || "Veri okunamadı.") + " Dosya ile veri alma kullanılabilir.";
    } finally {
      clearInterval(timer);
      if (state.reader) {
        if (!receivedEnd) {
          try { await state.reader.cancel(); } catch {}
        }
        state.reader.releaseLock();
      }
      if (opened) {
        try { await port.close(); } catch {}
      }
      if (handle !== undefined) api.serialEnd(handle);
      active = null;
      open.disabled = false;
      stop.disabled = true;
      download.disabled = !captured.length;
    }
  });
})();
