"use strict";
const byId = id => document.getElementById(id);
const required = ["source","dimension","solver","method","model","alpha_deg","reynolds","mach","n_panels","fidelity","status","cl","cd","cm","conditions_id"];
const metrics = {
  cl: ["CL · Kaldırma katsayısı", "CL", "boyutsuz"],
  cd: ["CD · Sürükleme katsayısı", "CD", "boyutsuz"],
  cm: ["CM · Moment katsayısı", "CM", "boyutsuz"],
  force_x_N: ["Fx · x yönündeki kuvvet", "Fx", "N"],
  force_z_N: ["Fz · z yönündeki kuvvet", "Fz", "N"]
};
const numbers = new Intl.NumberFormat("tr-TR", {maximumSignificantDigits:6});
const format = value => Number.isFinite(value) ? numbers.format(value) : "—";
const upper = value => (value || "").trim().toUpperCase();
const methods = {INVISCID:"İdeal", VISCOUS:"Viskoz"};
const stabilityLabels = {PASS:"Duyarlılık denetimi geçti", FAIL:"Duyarlılık denetimi başarısız", UNTESTED:"Duyarlılık doğrulanmadı"};
const make = (tag, text) => {
  const element = document.createElement(tag);
  if (text != null) element.textContent = text;
  return element;
};
let groups = [], loadTicket = 0, page = 0;
const pageLength = 50;

function numeric(raw, name) {
  try { return Veri.number(raw[name]); } catch { return NaN; }
}
function normalize(raw, filename, fileIndex, rowNo) {
  if (!raw || upper(raw.source)!=="CFD") return null;
  const dimension = upper(raw.dimension), method = upper(raw.method);
  if (!["2D","3D"].includes(dimension) || !Object.hasOwn(methods,method)) return null;
  const model = raw.model.trim(), solver = raw.solver.trim(), conditions = raw.conditions_id.trim(), fidelity = raw.fidelity.trim();
  const re = numeric(raw,"reynolds"), mach = numeric(raw,"mach");
  const size = numeric(raw,dimension === "2D" ? "n_panels" : "mesh_cells");
  const alpha = numeric(raw,"alpha_deg"), status = upper(raw.status);
  const stability = upper(raw.stability) || "UNTESTED";
  const issues = [];
  if (!solver || !conditions || !fidelity || !model) issues.push("Koşul, çözüm tanımı veya model eksik");
  if (!Number.isSafeInteger(size) || size < 1) issues.push(dimension === "2D" ? "Panel sayısı geçersiz" : "Ağ hücre sayısı geçersiz");
  if (!Number.isFinite(mach) || mach < 0) issues.push("Mach sayısı eksik veya geçersiz");
  if ((method === "VISCOUS" || re !== null) && (!Number.isFinite(re) || re <= 0)) issues.push("Reynolds sayısı eksik veya geçersiz");
  if (!Number.isFinite(alpha)) issues.push("Hücum açısı eksik veya geçersiz");
  if (!["PASS","UNTESTED"].includes(stability)) issues.push(stabilityLabels[stability] || "Duyarlılık beyanı tanınmadı");
  if (dimension === "3D") {
    if (status !== "ACCEPTED" || method !== "VISCOUS") issues.push("3D viskoz hesap için ACCEPTED gerekir");
    const checks = [["mass_balance_ok","Debi dengesi"],["steady_or_averaged_ok","Kararlılık / zaman ortalaması"],["mesh_check_ok","Ağ denetimi"]];
    for (const [key, title] of checks) if (upper(raw[key]) !== "TRUE") issues.push(title + " doğrulanmadı");
  } else if (status !== (method === "INVISCID" ? "SUCCESS" : "CONVERGED")) {
    issues.push(status === "NOT_CONVERGED" ? "Çözüm yakınsamadı" : "Başarılı çözüm bildirimi yok");
  }
  const values = Object.create(null);
  for (const key of Object.keys(metrics)) {
    const allowed = (key !== "cd" || method !== "INVISCID") && (!key.startsWith("force_") || dimension === "3D");
    values[key] = allowed ? numeric(raw,key) : null;
  }
  const groupKey = JSON.stringify([fileIndex,dimension,solver,method,re,mach,size,fidelity,conditions,stability]);
  return {groupKey,filename,dimension,solver,method,re,mach,size,fidelity,conditions,stability,model,alpha,status,values,issues,caseId:raw.case_id?.trim() || "",rowNo};
}

function options(id, entries, select) {
  const box=byId(id);
  box.replaceChildren(...entries.map(([value,title])=>new Option(title,value)));
  box.disabled=entries.length===0;
  if(entries.some(([v])=>v===select))box.value=select;
}
function groupTitle(row) {
  const size = (row.dimension==="2D"?"Panel ":"Hücre ") + format(row.size);
  const stable = stabilityLabels[row.stability] || row.stability;
  return [row.dimension, row.solver || "Çözücü eksik", methods[row.method], size, "Re "+format(row.re), "Ma "+format(row.mach), row.conditions || "Koşul eksik", row.fidelity || "Yöntem ayrıntısı eksik", stable, row.filename].join(" · ");
}
async function importFiles(fileList) {
  const ticket=++loadTicket, collected=new Map(), messages=[];
  for (const [fileIndex,file] of Array.from(fileList).entries()) {
    try {
      const raw=Veri.readCsv((await file.text()).replace(/^\uFEFF/,""),required);
      let count=0;
      for (const [index,record] of raw.entries()) {
        const row=normalize(record,file.name,fileIndex,index+2);
        if (!row) continue;
        if (!collected.has(row.groupKey)) collected.set(row.groupKey,{title:groupTitle(row),rows:[]});
        collected.get(row.groupKey).rows.push(row);
        count++;
      }
      messages.push(file.name+" · "+count+" CFD satırı"+(raw.length>count?" · "+(raw.length-count)+" tanınmayan satır dışarıda":""));
    } catch(err) { messages.push(file.name+" · "+err.message); }
  }
  if (ticket!==loadTicket)return;
  groups=Array.from(collected.values());
  options("group", groups.map((g,i)=>[String(i),g.title]));
  byId("status").textContent=messages.join("\n") || "Dosya seçilmedi.";
  byId("clear").disabled=false;
  selectGroup();
}
function selectGroup() {
  const g=groups[Number(byId("group").value)];
  const models=g?[...new Set(g.rows.map(r=>r.model))].sort((a,b)=>a.localeCompare(b,"tr",{numeric:true})):[];
  const row=g?.rows[0];
  const fields = !row?[]:Object.keys(metrics).filter(key=>
    (key!=="cd" || row.method!=="INVISCID") && (!key.startsWith("force_") || row.dimension==="3D"));
  options("model",g?[["","Tüm modeller"],...models.map(name=>[name,name||"Model eksik"])]:[]);
  options("metric",fields.map(key=>[key,metrics[key][0]]),"cl");
  byId("filter").disabled=!g; byId("filter").value="all";
  byId("context").textContent=g?g.title:"";
  redraw();
}
function evaluation(row,metric) {
  if (row.issues.length) return row.issues.join(" · ");
  if (!Number.isFinite(row.values[metric])) return "Seçilen büyüklük eksik veya geçersiz";
  return "";
}
function groupedByModel(rows,metric) {
  const series=new Map();
  for (const row of rows) {
    if (!series.has(row.model)) series.set(row.model,new Map());
    if (!Number.isFinite(row.alpha)) continue;
    const points=series.get(row.model), entries=points.get(row.alpha)||[];
    entries.push(row); points.set(row.alpha,entries);
  }
  const annotations=new Map();
  const models=[];
  for (const [name,points] of series) {
    const data=Array.from(points).sort(([a],[b])=>a-b).map(([x,entries])=>{
      const valid=entries.filter(r=>!evaluation(r,metric));
      if(valid.length>1) for(const r of valid) annotations.set(r,"Aynı model ve açıda birden fazla geçerli kayıt");
      return {x, y:valid.length===1 ? valid[0].values[metric] : null};
    });
    models.push({name,data});
  }
  return {models,annotations};
}
const svgNS="http://www.w3.org/2000/svg";
function svg(tag, attributes, label) {
  const node=document.createElementNS(svgNS,tag);
  for(const [key,value] of Object.entries(attributes)) node.setAttribute(key,String(value));
  if(label!=null)node.textContent=label;
  return node;
}
function domain(values) {
  let min=Infinity,max=-Infinity;
  for(const n of values){min=Math.min(min,n);max=Math.max(max,n);}
  if(min===max){const delta=Math.max(Math.abs(min)*.08,.05);return [min-delta,max+delta];}
  const extra=(max-min)*.06; return [min-extra,max+extra];
}
function chart(models,metric) {
  const host=byId("chart");host.replaceChildren();
  const plotted=models.filter(m=>m.data.some(p=>p.y!==null));
  if(!plotted.length){host.append(make("p","Bu seçim için çizilebilir katsayı veya kuvvet bulunamadı."));return;}
  const dial=metrics[metric];host.append(make("h3",dial[0]+" / hücum açısı"));
  const all=plotted.flatMap(m=>m.data);
  const angles=[...new Set(all.map(p=>p.x))].sort((a,b)=>a-b);
  const xv=domain(angles), initial=domain(all.filter(p=>p.y!==null).map(p=>p.y));
  const ideal=(initial[1]-initial[0])/5, magnitude=10**Math.floor(Math.log10(ideal));
  const step=([1,2,2.5,5,10].find(n=>n*magnitude>=ideal)||10)*magnitude;
  const yv=[Math.floor(initial[0]/step)*step,Math.ceil(initial[1]/step)*step];
  const width=host.getBoundingClientRect().width < 550 ? 420 : 800, height=300, left=82, right=width-27, top=22, bottom=230;
  const xs=v=>left+(v-xv[0])/(xv[1]-xv[0])*(right-left);
  const ys=v=>bottom-(v-yv[0])/(yv[1]-yv[0])*(bottom-top);
  const canvas=svg("svg",{class:"chart",viewBox:"0 0 "+width+" "+height,role:"img","aria-label":dial[0]+" ve hücum açısı grafiği"});
  const legend=make("ul");legend.className="legend";
  for(let t=0;t<=Math.round((yv[1]-yv[0])/step);t++){
    const y=yv[0]+t*step;
    canvas.append(svg("line",{x1:left,x2:right,y1:ys(y),y2:ys(y),class:"chart-grid"}));
    canvas.append(svg("text",{x:left-7,y:ys(y)+5,"text-anchor":"end",class:"chart-label"},format(Math.abs(y)<step*1e-9 ? 0 : +y.toPrecision(6))));
  }
  const maxLabels=width<500 ? 5 : 9;
  const ticks=angles.length<=maxLabels ? angles : Array.from({length:maxLabels},(_,i)=>angles[Math.round(i*(angles.length-1)/(maxLabels-1))]);
  for(const x of ticks) canvas.append(svg("text",{x:xs(x),y:bottom+23,"text-anchor":"middle",class:"chart-label"},format(x)));
  canvas.append(svg("text",{x:(left+right)/2,y:289,"text-anchor":"middle",class:"chart-title"},"Hücum açısı α (°)"));
  canvas.append(svg("text",{x:left,y:15,class:"chart-title"},dial[1]+" ("+dial[2]+")"));
  plotted.forEach((series,i)=>{
    const shape=svg("g",{class:"s"+i%6}); let path="",start=true;
    for (const p of series.data) {
      if(p.y===null){start=true;continue;}
      const x=xs(p.x),y=ys(p.y);path+=(start?"M":"L")+x.toFixed(3)+" "+y.toFixed(3)+" ";start=false;
      const dot=svg("circle",{cx:x,cy:y,r:3.75,fill:"currentColor"});
      dot.append(svg("title",{},series.name+" · α "+format(p.x)+"° · "+dial[1]+" "+format(p.y)));
      shape.append(dot);
    }
    shape.prepend(svg("path",{d:path,fill:"none",stroke:"currentColor","stroke-width":2,"stroke-dasharray":i<6?"none":(4+i%5)+" 3"}));
    canvas.append(shape);
    const item=make("li",series.name);item.className="s"+i%6;legend.append(item);
  });
  host.append(canvas,legend);
}
let displayed=[],tableMetric="cl";
function drawTable() {
  const table=byId("results");table.replaceChildren();
  if(!displayed.length){byId("pager").hidden=true;return;}
  const heads=["Model","α (°)",metrics[tableMetric][1],"Çözücü durumu","Vaka / satır","Grafik durumu"];
  const header=table.createTHead().insertRow();
  for(const name of heads){const cell=make("th",name);cell.scope="col";header.append(cell);}
  const body=table.createTBody();
  for(const {row,why} of displayed.slice(page*pageLength,(page+1)*pageLength)){
    const tr=body.insertRow();
    for(const value of [row.model||"—",format(row.alpha),why?"—":format(row.values[tableMetric]),row.status||"—",row.caseId||String(row.rowNo),why||"Kullanılabilir"])tr.insertCell().textContent=value;
    tr.lastElementChild.className=why?"status-bad":"status-ok";
  }
  const pages=Math.ceil(displayed.length/pageLength); byId("pager").hidden=pages<2;
  byId("page").textContent=(page+1)+" / "+pages;byId("prev").disabled=page===0;byId("next").disabled=page+1>=pages;
}
function redraw() {
  page=0;
  const g=groups[Number(byId("group").value)];
  if(!g){byId("chart").replaceChildren(make("p","CSV açıldığında katsayı grafiği burada görünür."));byId("count").textContent="";displayed=[];drawTable();return;}
  const model=byId("model").value, metric=byId("metric").value;
  const rows=g.rows.filter(r=>!model||r.model===model), filter=byId("filter").value;
  const {models,annotations}=groupedByModel(rows,metric);
  chart(models,metric);
  const all=rows.map(row=>({row,why:annotations.get(row)||evaluation(row,metric)}));
  const valid=all.filter(r=>!r.why).length;
  displayed=all.filter(r=>filter==="all" || (filter==="excluded"?Boolean(r.why):!r.why));
  byId("count").textContent=all.length+" satır · "+valid+" kullanılabilir · "+(all.length-valid)+" grafik dışında · tabloda "+displayed.length+" satır";
  tableMetric=metric;drawTable();
}
byId("files").onchange=e=>{const files=Array.from(e.target.files);e.target.value="";if(files.length)importFiles(files);};
byId("group").onchange=selectGroup;
for(const name of ["model","metric","filter"])byId(name).onchange=redraw;
byId("prev").onclick=()=>{page--;drawTable();};byId("next").onclick=()=>{page++;drawTable();};
byId("clear").onclick=()=>{loadTicket++;groups=[];options("group",[]);selectGroup();byId("clear").disabled=true;byId("status").textContent="Seçili dosyalar bu sekmenin belleğinden kaldırıldı.";};
