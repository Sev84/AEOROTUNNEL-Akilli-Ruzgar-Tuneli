"use strict";
const Veri = (() => {
  const label = value => value == null ? "" : String(value).trim();
  const missing = value => value == null || value === "" || (typeof value === "string" && !value.trim());
  function number(value) {
    if (missing(value)) return null;
    if (!["number","string"].includes(typeof value)) throw Error("Sayısal alan geçersiz.");
    const s=String(value).trim().replace("−","-").replace(",",".");
    if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(s) || !Number.isFinite(Number(s))) throw Error("Sayısal alan geçersiz.");
    return Number(s);
  }
  function utc(value) {
    if(missing(value)) return null;
    const s=label(value);
    if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/i.test(s) || !Number.isFinite(Date.parse(s))) throw Error("Saat dilimli ISO zaman damgası gerekir.");
    return Date.parse(s);
  }
  function nonnegative(v) {const n=number(v);if(n!==null && n<0)throw Error("Süre veya sayaç negatif olamaz.");return n;}
  function csv(text, requiredColumns) {
    const first=text.split(/\r?\n/,1)[0];
    const separator=first.includes(";")?";":",";
    const records=[];let row=[],field="",quoted=false,closed=false;
    function push(){row.push(field);field="";closed=false;}
    for(let i=0;i<text.length;i++){
      const ch=text[i];
      if(quoted){if(ch!=='"')field+=ch;else if(text[i+1]==='"'){field+='"';i++;}else{quoted=false;closed=true;}continue;}
      if(ch===separator){push();continue;}
      if(ch==="\n"||ch==="\r"){if(ch==="\r"&&text[i+1]==="\n")i++;push();if(row.some(x=>x.trim()))records.push(row);row=[];continue;}
      if(ch==='"' && field===""&&!closed){quoted=true;continue;}
      if(closed || ch==='"')throw Error("CSV tırnakları geçersiz.");
      field+=ch;
    }
    if(quoted)throw Error("CSV metin alanının kapanış tırnağı eksik.");
    push();if(row.some(x=>x.trim()))records.push(row);
    const columns=(records.shift()||[]).map(label);
    if(new Set(columns).size!==columns.length||columns.includes(""))throw Error("CSV başlıkları eksik veya yinelenmiş.");
    if (requiredColumns) {
      const absent = requiredColumns.filter(name => !columns.includes(name));
      if (absent.length) throw Error("Eksik CSV sütunları: " + absent.join(", "));
    }
    else if(!columns.includes("kind") && !columns.includes("sis_operator_beyani"))throw Error("Kayıt türü tanınmadı. Fiziksel CSV için boş ölçüm şablonunu kullanın.");
    return records.map(fields=>fields.length===columns.length?Object.fromEntries(columns.map((k,i)=>[k,fields[i]])):null);
  }
  function normalize(raw) {
    if(!raw || typeof raw!=="object" || Array.isArray(raw))throw Error("Geçersiz satır.");
    const kind=label(raw.kind).toUpperCase();
    const camera=!kind && ["sis_operator_beyani","insan_etiketi","model_onerisi","oturum"].every(k=>k in raw);
    const type=camera?"camera":kind==="PHYSICAL"?"physical":kind==="SIMULATION"?"simulation":null;
    if(!type)throw Error("Eksik veya geçersiz kayıt türü.");
    if(type==="physical" && (label(raw.input).toUpperCase()==="SOFTWARE_PLANT" || /^aeoro-wind-sim/i.test(label(raw.firmware))))throw Error("Simülasyon fiziksel kaynak olarak aktarılamaz.");
    const session=label(raw.session ?? raw.oturum);
    if(!session)throw Error("Oturum kimliği eksik.");
    const trial=number(raw.deneme_no);
    if(trial!==null && (!Number.isSafeInteger(trial)||trial<1))throw Error("Deneme numarası geçersiz.");
    const base={type,session,model:label(raw.model_kodu_adi),trial,angle:number(raw.yerlesim_acisi_derece),axis:label(raw.eksen??raw.olcum_ekseni),utc:utc(raw.zaman_utc),src:""};
    if(camera){
      const src=label(raw.kaynak);
      if(!["file","local","mjpeg","video"].includes(src))throw Error("Kamera kaynağı geçersiz.");
      const video=nonnegative(raw.video_saniye), human=label(raw.insan_etiketi), ai=label(raw.model_onerisi), fog=label(raw.sis_operator_beyani);
      const classes=["","İz görünüyor","İz görünmüyor","Kararsız"];
      if(!classes.includes(human)||!classes.includes(ai)||!["","açık","kapalı"].includes(fog))throw Error("Kamera etiketi geçersiz.");
      if(!human&&!ai&&!fog)throw Error("Gözlem boş.");
      if(src==="file"?video===null:base.utc===null)throw Error("Kamera zamanı eksik.");
      const trace=nonnegative(raw.iz_genisligi_px), cut=nonnegative(raw.kesit_x_px);
      const frameW=nonnegative(raw.kare_genisligi_px),frameH=nonnegative(raw.kare_yuksekligi_px);
      if((trace===null)!==(cut===null) || (frameW===null)!==(frameH===null))throw Error("Piksel ölçümünün eş alanı eksik.");
      if(frameW!==null && (!Number.isSafeInteger(frameW)||!Number.isSafeInteger(frameH)||frameW<1||frameH<1||cut>=frameW||trace>frameH-1))throw Error("İz ölçümü kare sınırlarını aşıyor.");
      return {...base,src,video,human,ai,fog,trace,cut,frameW,frameH};
    }
    if(!["force_N","pressure_Pa","speed_mps"].some(key=>key in raw))throw Error("Ölçü alanı eksik.");
    const ms=nonnegative(raw.t_ms);
    if(ms===null && base.utc===null)throw Error("Cihaz veya UTC zamanı eksik.");
    const force=number(raw.force_N), pressure=number(raw.pressure_Pa), speed=number(raw.speed_mps);
    return {...base,ms,force,pressure,speed,mark:label(raw.zaman_isareti),seq:nonnegative(raw.seq)};
  }
  function parse(text){
    text=text.replace(/^\uFEFF/,"").trim();
    if(!text)throw Error("Dosya boş.");
    const list=text.startsWith("{")?text.split(/\r?\n/).filter(s=>s.trim()).map(s=>{try{return JSON.parse(s);}catch{return null;}}):csv(text);
    const records=[];let rejected=0;let reason="";
    for(const raw of list){try{records.push(normalize(raw));}catch(e){rejected++;reason=e.message;}}
    if(!records.length)throw Error(list.length?"Geçerli satır yok. "+reason:"Dosya yalnızca başlık içeriyor.");
    return {records,rejected};
  }
  function groups(records,fileId,filename){
    const map=new Map();
    for(const r of records){
      const key=JSON.stringify([fileId,r.type,r.session,r.model,r.trial,r.axis,r.angle,r.src]);
      if(!map.has(key))map.set(key,{...r,id:key,fileId,filename,records:[]});
      map.get(key).records.push(r);
    }
    return [...map.values()];
  }
  function series(run){
    const camera=run.type==="camera";
    let field=camera?(run.src==="file"?"video":"utc"):(run.records.some(r=>r.ms!==null)?"ms":"utc");
    const rows=run.records.filter(r=>Number.isFinite(r[field])).map(r=>({r,x:r[field]})).sort((a,b)=>a.x-b.x);
    const origin=field==="utc"?rows[0]?.x||0:0;
    for(const pair of rows)pair.x=(pair.x-origin)/(field==="video"?1:1000);
    return {rows,field,title:field==="video"?"Video zamanı (s)":field==="ms"?"Cihaz zamanı (s)":"İlk UTC kaydından geçen süre (s)"};
  }
  function match(p,c,method,anchors,tolerance){
    if(!p||!c||p.type!=="physical"||c.type!=="camera")throw Error("Bir fiziksel ölçüm ve bir kamera oturumu seçin.");
    if(!p.model || p.model!==c.model || p.trial===null || p.trial!==c.trial || p.angle!==c.angle)throw Error("Model, deneme veya yerleşim açısı eşleşmiyor.");
    if(!Number.isFinite(tolerance)||tolerance<0)throw Error("Geçerli bir zaman toleransı girin.");
    if(!["utc","anchors"].includes(method))throw Error("Bir zaman eşleme yöntemi seçin.");
    if(method==="utc"&&c.src==="file")throw Error("Kayıtlı videonun gözlem UTC’si oynatma zamanıdır. İki ortak olay kullanın.");
    const pt=method==="utc"?"utc":"ms";
    const telemetry=p.records.filter(r=>Number.isFinite(r[pt])&&(r.force!==null||r.pressure!==null)).slice().sort((a,b)=>a[pt]-b[pt]);
    if(!telemetry.length)throw Error("Fiziksel kayıtta seçilen zaman ve ölçüm birlikte bulunamadı.");
    let first,second;
    if(method==="anchors"){
      [first,second]=anchors;
      if(![...first,...second].every(Number.isFinite)||first[0]>=second[0]||first[1]>=second[1])throw Error("İki işarette de zaman artmalı.");
      const times=p.records.map(r=>r[pt]).filter(Number.isFinite);
      const min=times.reduce((a,b)=>Math.min(a,b),Infinity),max=times.reduce((a,b)=>Math.max(a,b),-Infinity);
      if(first[1]<min||second[1]>max)throw Error("Cihaz işaretlerini fiziksel kayıt aralığında seçin.");
    }
    return c.records.map(r=>{
      let target=method==="utc"||c.src!=="file"?r.utc:r.video;
      if(target==null || (method==="anchors" && (target<first[0]||target>second[0])))return {camera:r,reason:"Zaman aralığı dışında"};
      if(method==="anchors")target=first[1]+(target-first[0])*(second[1]-first[1])/(second[0]-first[0]);
      if(target<telemetry[0][pt]||target>telemetry.at(-1)[pt])return {camera:r,reason:"Ölçülen zaman aralığı dışında"};
      let lo=0,hi=telemetry.length;
      while(lo<hi){const mid=Math.floor((lo+hi)/2);if(telemetry[mid][pt]<target)lo=mid+1;else hi=mid;}
      const nearby=[telemetry[lo-1],telemetry[lo]].filter(Boolean).sort((a,b)=>Math.abs(a[pt]-target)-Math.abs(b[pt]-target));
      const sensor=nearby[0],diff=Math.abs(sensor[pt]-target);
      if(diff>tolerance)return {camera:r,reason:"Tolerans dışında"};
      // Adjacent equally near times or repeated packets have no unique sample.
      if((nearby[1] && Math.abs(nearby[1][pt]-target)===diff) ||
          (lo+1<telemetry.length && telemetry[lo]===sensor && telemetry[lo+1][pt]===sensor[pt]) ||
          (lo>1 && telemetry[lo-1]===sensor && telemetry[lo-2][pt]===sensor[pt]))return {camera:r,reason:"Birden fazla yakın ölçüm"};
      return {camera:r,sensor,diff};
    });
  }
  return {parse,groups,series,match,number,utc,normalize,readCsv:csv};
})();
