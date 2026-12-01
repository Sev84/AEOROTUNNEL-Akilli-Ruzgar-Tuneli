"use strict";
const $=id=>document.getElementById(id);
const data=[], imports=new Map();
let nextFileId=0;
const labels={physical:"Fiziksel ölçüm",simulation:"Wokwi · SIMULATION",camera:"Kamera gözlemi"};
const cameraSource={file:"Video dosyası",local:"Cihaz kamerası",mjpeg:"MJPEG / JPEG",video:"Kamera yayını"};
const colors={force:"#873f26",trace:"#5a4f8e",pressure:"#17657f",speed:"#79528e","İz görünüyor":"#126b56","İz görünmüyor":"#3e608f",Kararsız:"#9b5b10","açık":"#126b56","kapalı":"#3e608f"};
const fmt=(val,digits=4)=>Number.isFinite(val)?val.toLocaleString("tr-TR",{maximumFractionDigits:digits}):"—";
const display=value=>value==null||value===""?"—":String(value);
const iso=value=>Number.isFinite(value)?new Date(value).toISOString():"—";
function el(tag,content,cls){
  const node=document.createElement(tag);
  if(content!=null)node.textContent=content;
  if(cls)node.className=cls;
  return node;
}
function options(id,items,preferred){
  const box=$(id), value=preferred??box.value;box.replaceChildren();
  for(const [val,title] of items)box.add(new Option(title,val));
  if(items.some(x=>x[0]===value))box.value=value;
}
function runTitle(g){
  const meta=[g.model,g.trial==null?"":"deneme "+g.trial,g.axis,g.angle==null?"":fmt(g.angle)+"°",cameraSource[g.src]];
  const name=data.some(o=>o.fileId!==g.fileId&&o.filename===g.filename)?g.filename+" (dosya "+(g.fileId+1)+")":g.filename;
  return [name,g.session,...meta.filter(Boolean)].join(" · ");
}
function table(id,headers,rows){
  const t=$(id);t.replaceChildren();if(!headers.length)return;
  const tr=t.createTHead().insertRow();
  for(const name of headers){const th=el("th",name);th.scope="col";tr.append(th);}
  const body=t.createTBody();
  for(const row of rows){const tr=body.insertRow();for(const val of row)tr.insertCell().textContent=display(val);}
}
async function insert(text,name){
  const key=text.replace(/^\uFEFF/,"").trim().replace(/\r\n/g,"\n");
  if(imports.has(key))return {type:imports.get(key),note:name+" zaten açık."};
  const {records,rejected}=Veri.parse(text);
  const groups=Veri.groups(records,nextFileId++,name).filter(g=>g.type==="camera"||g.records.some(r=>[r.force,r.pressure,r.speed].some(Number.isFinite)));
  if(!groups.length)throw Error("Dosyada çizilebilecek bir ölçüm veya gözlem yok.");
  imports.set(key,groups[0].type);data.push(...groups);
  const count=groups.reduce((n,g)=>n+g.records.length,0);
  return {type:groups[0].type,note:name+" · "+count+" kayıt açıldı."+(rejected?" "+rejected+" geçersiz satır atlandı.":"")};
}
let queue=Promise.resolve();
function importFiles(loaders){
  queue=queue.then(async()=>{
    const messages=[];let firstType=null;
    for(const [name,load] of loaders){
      try{const v=await insert(await load(),name);messages.push(v.note);firstType??=v.type;}
      catch(e){messages.push(name+" · "+e.message);}
    }
    if(firstType){$("source").value=firstType;refreshFilters(true);refreshSync();}
    $("status").textContent=messages.join(" ");
  });
}
$("files").onchange=e=>{
  const files=Array.from(e.target.files);e.target.value="";
  importFiles(files.map(f=>[f.name,()=>f.text()]));
};
$("sample").onclick=()=>importFiles([["Wokwi · arşiv oturumu",async()=>{
  const r=await fetch("wokwi-oturumu.jsonl");if(!r.ok)throw Error("Wokwi kaydı açılamadı.");return r.text();
}]]);
const dimensions=["model","trial","axis","angle"];
const fieldKey=v=>v==null||v===""?"eksik":JSON.stringify(v);
function refreshFilters(reset=false){
  let groups=data.filter(g=>g.type===$("source").value);
  for(const field of dimensions){
    const values=new Map(groups.map(g=>[fieldKey(g[field]),g[field]]));
    const items=[["","Tümü"],...[...values].sort(([,a],[,b])=>String(a??"").localeCompare(String(b??""),"tr",{numeric:true})).map(([val,v])=>[val,(v==null||v==="")?"Belirtilmemiş":field==="angle"?fmt(v)+"°":String(v)])];
    options(field,items,reset?"":undefined);$(field).disabled=groups.length===0||(field==="axis"&&$("source").value==="camera");
    if($(field).value)groups=groups.filter(g=>fieldKey(g[field])===$(field).value);
  }
  options("run",groups.length?groups.map(g=>[g.id,runTitle(g)]):[["","Oturum yok"]],reset?"":undefined);
  $("run").disabled=groups.length===0;
  $("scope").textContent=groups.length?labels[$("source").value]+" · "+groups.length+" deney serisi":"";
  $("sync").hidden=$("source").value==="simulation";
  drawGroups(groups);pageIndex=0;drawRun();
}
const selected=id=>data.find(g=>g.id===$(id).value);
function summary(g,key){
  let total=0,count=0;
  for(const r of g.records){if(Number.isFinite(r[key])){total+=r[key];count++;}}
  return [String(count),fmt(count?total/count:null,5)];
}
function drawGroups(groups){
  const camera=$("source").value==="camera";
  $("compareNote").textContent=groups.length?(camera?"Aynı kare için kesin öğrenci ve model etiketlerinin kaç kez uyuştuğu gösterilir. Kararsız ve boş çiftler paydaya girmez.":"Ortalamalar her deney ve ölçüm ekseni için ayrı hesaplanır. n, ilgili sensörün dolu değer sayısıdır."):"Karşılaştırma için aynı fan koşulunda iki ya da üç kanat profilini aynı açı ve eksende ölçüp dosyalarını açabilirsiniz.";
  if(!groups.length){table("comparison",[],[]);return;}
  const base=["Kaynak","Dosya / oturum","Model","Deneme","Eksen","Açı (°)"];
  const cols=camera?["Gözlem","Açık sis beyanı","Öğrenci / model uyumu"]:["Kuvvet n","Ort. kuvvet (N)","Basınç n","Ort. basınç (Pa)"];
  table("comparison",[...base,...cols],groups.map(g=>{
    const ids=[labels[g.type],g.filename+" / "+g.session,g.model,g.trial,g.axis,fmt(g.angle)];
    if(!camera)return [...ids,...summary(g,"force"),...summary(g,"pressure")];
    const definite=g.records.filter(r=>r.human&&r.ai&&r.human!=="Kararsız"&&r.ai!=="Kararsız");
    const agreement=definite.filter(r=>r.human===r.ai).length;
    return [...ids,g.records.length,g.records.filter(r=>r.fog==="açık").length,definite.length?agreement+" / "+definite.length:"—"];
  }));
}
const NS="http://www.w3.org/2000/svg";
function svg(name,attrs,text){
  const n=document.createElementNS(NS,name);for(const [k,v]of Object.entries(attrs))n.setAttribute(k,v);
  if(text!=null)n.textContent=text;return n;
}
function range(values){
  let min=Infinity,max=-Infinity;for(const n of values){min=Math.min(n,min);max=Math.max(n,max);}return [min,max];
}
function bounds(lo,hi){
  if(lo!==hi)return [lo,hi];
  const pad=Math.max(Math.abs(lo)*.0005,Math.abs(lo)<1?.01:.5);return [lo-pad,hi+pad];
}
function frame(title,width,height){
  return svg("svg",{viewBox:"0 0 "+width+" "+height,role:"img","aria-label":title});
}
function line(root,x1,y1,x2,y2){root.append(svg("line",{x1,y1,x2,y2,class:"axis"}));}
function caption(root,x,y,s,anchor="start"){root.append(svg("text",{x,y,"text-anchor":anchor,class:"label"},s));}
function plotNumeric(series,field,title,unit){
  const card=el("div",null,"plot"), h=el("h3"), swatch=el("i",null,"swatch");swatch.style.background=colors[field];h.append(swatch,document.createTextNode(title));card.append(h);
  const values=series.rows.filter(p=>Number.isFinite(p.r[field]));
  if(!values.length){card.append(el("p","Bu sensör için sayısal değer yok."));return card;}
  const [x0,x1]=range(series.rows.map(p=>p.x)), [low,high]=range(values.map(p=>p.r[field]));
  const [y0,y1]=bounds(low,high);
  const w=470,ht=213,l=79,rt=454,t=12,b=155;
  const xp=n=>x0===x1?(l+rt)/2:l+(n-x0)/(x1-x0)*(rt-l);
  const yp=n=>b-(n-y0)/(y1-y0)*(b-t);
  const graph=frame(title+" ("+unit+"), "+series.title,w,ht);
  for(const n of (low===high?[low]:[low,(low+high)/2,high])){line(graph,l,yp(n),rt,yp(n));caption(graph,l-6,yp(n)+5,fmt(n,5),"end");}
  line(graph,l,t,l,b);line(graph,l,b,rt,b);
  axisX(graph,x0,x1,xp,l,rt,b,series.title);
  let d="",continuePath=false;
  for(const {r,x} of series.rows){
    if(!Number.isFinite(r[field])){continuePath=false;continue;}
    d+=(continuePath?" L":" M")+xp(x).toFixed(2)+" "+yp(r[field]).toFixed(2);continuePath=true;
  }
  graph.append(svg("path",{d,fill:"none",stroke:colors[field],"stroke-width":2.4,"stroke-linejoin":"round"}));
  for(let i=0;i<series.rows.length;i++){
    const {r,x}=series.rows[i];if(!Number.isFinite(r[field]))continue;
    if(values.length>180 && Number.isFinite(series.rows[i-1]?.r[field]) && Number.isFinite(series.rows[i+1]?.r[field]))continue;
    const dot=svg("circle",{cx:xp(x),cy:yp(r[field]),r:2.9,fill:colors[field]});
    dot.append(svg("title",{},fmt(x)+" s · "+fmt(r[field],6)+" "+unit));graph.append(dot);
  }
  card.append(graph,el("p",values.length+" değer · "+(low===high?"Sabit değer "+fmt(low,6):"Aralık "+fmt(low,6)+" – "+fmt(high,6))+" "+unit));return card;
}
function axisX(graph,x0,x1,xp,l,rt,b,title){
  for(const v of (x0===x1?[x0]:[x0,(x0+x1)/2,x1]))caption(graph,xp(v),b+18,fmt(v,3),v===x0?"start":v===x1?"end":"middle");
  caption(graph,(l+rt)/2,b+44,title,"middle");
}
function cameraPlot(series){
  const card=el("div",null,"plot");card.append(el("h3","Sis ve iz etiketlerinin zaman çizelgesi"));
  const graph=frame("Operatör, öğrenci ve görüntü modelinin ayrı zaman çizelgeleri",560,189);
  const [x0,x1]=range(series.rows.map(p=>p.x));const l=95,rt=540,b=122;
  const xp=n=>x0===x1?(l+rt)/2:l+(n-x0)/(x1-x0)*(rt-l);
  for(const [i,[key,name]] of [["fog","Sis beyanı"],["human","Öğrenci"],["ai","Model"]].entries()){
    const y=23+i*39;line(graph,l,y,rt,y);caption(graph,l-8,y+4,name,"end");
    for(const {r,x} of series.rows){const v=r[key];if(!v)continue;
      const dot=svg("circle",{cx:xp(x),cy:y,r:5,fill:colors[v]});dot.append(svg("title",{},fmt(x)+" s · "+name+" · "+v));graph.append(dot);
    }
  }
  axisX(graph,x0,x1,xp,l,rt,b,series.title);card.append(graph);
  const leg=el("div",null,"legend");
  for(const [value,title] of [["açık","Sis açık / iz görünüyor"],["kapalı","Sis kapalı / iz görünmüyor"],["Kararsız","Kararsız"]]){
    const span=el("span"),chip=el("i");chip.style.background=colors[value];span.append(chip,document.createTextNode(title));leg.append(span);
  }
  card.append(leg);return card;
}
let pageIndex=0;const pageSize=40;
function drawRun(){
  const g=selected("run"), charts=$("charts");charts.replaceChildren();
  if(!g){
    charts.append(el("div",$("source").value==="physical"?"Fiziksel ölçüm bekleniyor. Sensör kayıtlarınızı açtığınızda grafikler burada görünür.":"Bu seçim için kayıt bulunamadı.","empty"));
    drawRows();return;
  }
  const series=Veri.series(g);
  const note=g.type==="simulation"?"SIMULATION · Eğriler ve değerler Wokwi yazılım modelinden gelir.":g.type==="physical"?"PHYSICAL · Değerler yüklenen fiziksel ölçüm kayıtlarından gelir.":"KAMERA · Sis anahtarı operatör beyanıdır. Öğrenci ve görüntü modeli iz görünürlüğünü ayrı ayrı etiketler.";
  charts.append(el("p",note,"note"));
  if(series.rows.length<g.records.length)charts.append(el("p",(g.records.length-series.rows.length)+" satırın seçili zaman alanı boş. Bu satırlar zaman çizelgesinin dışında, aşağıdaki kayıt tablosunda yer alır.","note"));
  if(g.type==="camera"){
    charts.append(cameraPlot(series));
    const sections=new Map();
    for(const {r} of series.rows){
      if(r.trace===null)continue;
      const key=JSON.stringify([r.cut,r.frameW,r.frameH]);
      if(!sections.has(key))sections.set(key,r);
    }
    if(sections.size){
      charts.append(el("p","Düşey iz genişliği, öğrencinin işaretlediği iki kenar arasında doğal kare pikseliyle ölçülür. Yalnız aynı kamera konumu, aynı yakınlaştırma, aynı çözünürlük ve aynı kesitteki değerleri karşılaştırın.","note"));
      const plots=el("div",null,"chartGrid");
      for(const [key,first] of sections){
        const subset=series.rows.map(point=>JSON.stringify([point.r.cut,point.r.frameW,point.r.frameH])===key?point:{...point,r:{...point.r,trace:null}});
        const size=first.frameW?first.frameW+" × "+first.frameH+" px":"çözünürlük belirtilmemiş";
        plots.append(plotNumeric({...series,rows:subset},"trace","İz genişliği (px) · x = "+fmt(first.cut)+" px · "+size,"px"));
      }
      charts.append(plots);
    }
  }
  else{
    const grid=el("div",null,"chartGrid");
    grid.append(plotNumeric(series,"force",(g.type==="physical"?"HX711 · Eksen kuvveti":"Simülasyon · Eksen kuvveti")+" (N)","N"),plotNumeric(series,"pressure",(g.type==="physical"?"BMP180 · Mutlak basınç":"Simülasyon · Mutlak basınç")+" (Pa)","Pa"));
    if(g.type==="simulation"&&g.records.some(r=>Number.isFinite(r.speed)))grid.append(plotNumeric(series,"speed","Simülasyon · Model hızı (m/s)","m/s"));
    charts.append(grid);
  }
  drawRows();
}
function drawRows(){
  const g=selected("run");if(!g){table("rows",[],[]);$("page").textContent="";$("prev").disabled=$("next").disabled=true;return;}
  const subset=g.records.slice(pageIndex*pageSize,(pageIndex+1)*pageSize);
  const camera=g.type==="camera";
  const heads=camera?["Kamera kaynağı","Video (s)","Gözlem UTC","Sis · beyan","Öğrenci","Görüntü modeli","İz genişliği (px)","Kesit x (px)","Doğal kare (px)"]:["Sıra (seq)","Cihaz (ms)","UTC","Kuvvet (N)","Mutlak basınç (Pa)",...(g.type==="simulation"?["Model hızı (m/s)"]:[]),"Zaman işareti"];
  table("rows",heads,subset.map(r=>camera?[cameraSource[r.src],fmt(r.video),iso(r.utc),r.fog,r.human,r.ai,fmt(r.trace),fmt(r.cut),r.frameW?r.frameW+" × "+r.frameH:"—"]:[r.seq,fmt(r.ms),iso(r.utc),fmt(r.force,6),fmt(r.pressure,6),...(g.type==="simulation"?[fmt(r.speed,6)]:[]),r.mark]));
  $("page").textContent=(pageIndex*pageSize+1)+"–"+(pageIndex*pageSize+subset.length)+" / "+g.records.length;
  $("prev").disabled=!pageIndex;$("next").disabled=(pageIndex+1)*pageSize>=g.records.length;
}
for(const field of dimensions)$(field).onchange=()=>refreshFilters();
$("source").onchange=()=>refreshFilters(true);$("run").onchange=()=>{pageIndex=0;drawRun();};
$("prev").onclick=()=>{pageIndex--;drawRows();};$("next").onclick=()=>{pageIndex++;drawRows();};
function clearJoin(){
  table("matches",[],[]);$("joinStatus").textContent="";
}
function resetSync(){
  clearJoin();$("confirm").checked=false;
  $("utcFields").hidden=$("method").value!=="utc";$("anchorFields").hidden=$("method").value!=="anchors";
  const c=selected("syncCam");for(const id of ["c1","c2"])$(id).placeholder=c?.src==="file"?"Video saniyesi":"Saat dilimli ISO zaman damgası";
}
function refreshSync(){
  for(const [id,type] of [["syncPhys","physical"],["syncCam","camera"]])options(id,[["","Oturum seçin"],...data.filter(g=>g.type===type).map(g=>[g.id,runTitle(g)])]);
  $("join").disabled=!(data.some(g=>g.type==="physical")&&data.some(g=>g.type==="camera"));resetSync();
}
for(const id of ["syncPhys","syncCam","method"])$(id).onchange=()=>{
  for(const field of ["c1","p1","c2","p2"])$(field).value="";
  resetSync();
};
for(const id of ["c1","p1","c2","p2","tolerance","confirm"])$(id).addEventListener("input",clearJoin);
$("join").onclick=()=>{
  clearJoin();
  try{
    const p=selected("syncPhys"),c=selected("syncCam"),method=$("method").value;
    if(!$("confirm").checked)throw Error("Deney kimliğini ve zaman dayanağını doğrulayın.");
    const anchors=method==="anchors"?[1,2].map(i=>[(c?.src==="file"?Veri.number:Veri.utc)($("c"+i).value),Veri.number($("p"+i).value)]):[];
    const matched=Veri.match(p,c,method,anchors,Veri.number($("tolerance").value));
    const total=matched.filter(x=>x.sensor).length;
    $("joinStatus").textContent=total+" / "+matched.length+" gözlem eşleşti · "+(method==="utc"?"Ortak UTC":"İki ortak olayla yaklaşık eşleme")+".";
    table("matches",["Video (s) / UTC","Sis beyanı","Öğrenci","Görüntü modeli","Cihaz (ms)","Kuvvet (N)","Basınç (Pa)","Fark (ms)","Durum"],matched.map(({camera:r,sensor:s,diff,reason})=>[r.src==="file"?fmt(r.video):iso(r.utc),r.fog,r.human,r.ai,fmt(s?.ms),fmt(s?.force,6),fmt(s?.pressure,6),fmt(diff,4),reason||"Eşleşti"]));
  }catch(e){$("joinStatus").textContent=e.message;}
};
refreshFilters(true);refreshSync();

const streams=new Map();
let scheduled=null;
function updateLive(){
  if(scheduled!==null)return;
  scheduled=setTimeout(()=>{
    scheduled=null;refreshFilters();
    // Keep a verified camera pairing unless a newly discovered physical series changes the choices.
    const n=data.filter(g=>g.type==="physical").length;
    if($("syncPhys").options.length!==n+1)refreshSync();
    else if($("matches").rows.length)clearJoin();
  },250);
}
window.AeoroExperiment=Object.freeze({
  serialStart(name){
    const id=nextFileId++;
    streams.set(id,{name:String(name||"USB seri kaydı"),runs:new Map(),started:false});
    return id;
  },
  serialAppend(handle,jsonLines){
    const stream=streams.get(handle);
    const lines=String(jsonLines??"").split(/\r?\n/).filter(s=>s.trim());
    if(!stream)return {accepted:0,rejected:lines.length};
    let accepted=0,rejected=0;
    for(const line of lines){
      try{
        const raw=JSON.parse(line);
        if(raw.kind!=="PHYSICAL")throw Error();
        const r=Veri.normalize(raw);
        const [group]=Veri.groups([r],handle,stream.name);
        const existing=stream.runs.get(group.id);
        if(existing)existing.records.push(r);
        else if([r.force,r.pressure,r.speed].some(Number.isFinite)){
          data.push(group);stream.runs.set(group.id,group);
        }else throw Error();
        accepted++;
      }catch{rejected++;}
    }
    if(accepted){
      if(!stream.started){
        stream.started=true;$("source").value="physical";refreshFilters(true);
        $("run").value=stream.runs.keys().next().value;drawRun();refreshSync();
      }
      updateLive();
    }
    return {accepted,rejected};
  },
  serialEnd(handle){streams.delete(handle);updateLive();}
});
