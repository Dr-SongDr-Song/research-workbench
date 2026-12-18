(()=>{
const today=()=>new Date(Date.now()-new Date().getTimezoneOffset()*60000).toISOString().slice(0,10);
const PRICE_KEY='wb_power_price_yuan';
const getPrice=()=>{const v=parseFloat(localStorage.getItem(PRICE_KEY));return Number.isFinite(v)&&v>=0?v:0.6;};
const setPrice=v=>{if(Number.isFinite(v)&&v>=0)localStorage.setItem(PRICE_KEY,String(v));};

const root=document.getElementById('page-power');
const badge=document.getElementById('powerNavBadge');
if(!root)return;

function prepCanvas(canvas){
 const dpr=Math.min(3,window.devicePixelRatio||1);
 const rect=canvas.getBoundingClientRect();
 const w=Math.max(320,Math.round(rect.width||960));
 const h=Math.max(100,Math.round(rect.height||260));
 const pw=Math.round(w*dpr),ph=Math.round(h*dpr);
 if(canvas.width!==pw||canvas.height!==ph){
  canvas.width=pw;canvas.height=ph;
 }
 const ctx=canvas.getContext('2d');
 ctx.setTransform(dpr,0,0,dpr,0,0);
 ctx.clearRect(0,0,w,h);
 return {ctx,w,h};
}

root.innerHTML=`<style>
#page-power .pw-shell{width:100%;max-width:1520px;margin:0 auto}
#page-power .pw-wrap{display:flex;flex-direction:column;gap:14px}
#page-power .pw-seg{display:inline-flex;background:#e4edf2;padding:3px;border-radius:9px;gap:2px}
#page-power .pw-seg button{border:0;background:transparent;padding:5px 12px;border-radius:6px;font-weight:600;color:#4a6577;font-size:13px;cursor:pointer}
#page-power .pw-seg button.active{background:#fff;color:#10574d;box-shadow:0 1px 4px #12283e1f}
#page-power .pw-price{display:inline-flex;align-items:center;gap:5px;font-size:13px;color:#547081;background:#fff;border:1px solid #d5e1e8;border-radius:8px;padding:3px 9px}
#page-power .pw-price input{width:58px;border:0;outline:none;font:inherit;color:#18374b;background:transparent;text-align:right}
#page-power .pw-cards{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px}
#page-power .pw-cards-4{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px}
#page-power .pw-card{background:#fff;padding:16px 18px;border-radius:13px;border:1px solid #e2ebf0;box-shadow:0 2px 10px #12283e06}
#page-power .pw-card-label{font-size:13px;color:#547081}
#page-power .pw-card strong{display:block;font-size:28px;line-height:1.25;margin:5px 0 4px;color:#102a3c}
#page-power .pw-card small{color:#547081;font-size:12.5px;display:block;line-height:1.65}
#page-power .pw-panel{position:relative;background:#fff;border:1px solid #e2ebf0;border-radius:13px;padding:15px 18px 12px;box-shadow:0 2px 10px #12283e06}
#page-power .pw-bar{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:10px}
#page-power .pw-legend{display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap}
#page-power .pw-leg-btn{border:1px solid #d5e1e8;background:#fff;border-radius:99px;padding:3px 11px;font-size:12.5px;font-weight:bold;cursor:pointer;display:inline-flex;align-items:center;gap:5px}
#page-power .pw-leg-btn.off{opacity:0.38}
#page-power .pw-sub-title{font-size:14px;font-weight:700;color:#274457;margin:0 0 8px;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
#page-power .pw-date{border:1px solid #cbd9df;border-radius:8px;padding:5px 9px;background:#fff;color:#18374b;font:inherit}
#page-power .pw-canvas-main{width:100%;height:300px;display:block}
#page-power .pw-canvas-hour{width:100%;height:180px;display:block}
#page-power .pw-canvas-hist{width:100%;height:260px;display:block;cursor:pointer}
#page-power .pw-tip{position:absolute;pointer-events:none;background:#132b3cf0;color:#fff;font-size:12.5px;padding:7px 11px;border-radius:8px;white-space:nowrap;display:none;z-index:2;line-height:1.6;box-shadow:0 6px 20px #00000033}
#page-power .pw-table-wrap{background:#fff;border:1px solid #e2ebf0;border-radius:13px;overflow:auto}
#page-power table{width:100%;border-collapse:collapse;font-size:13.5px}
#page-power th,#page-power td{padding:9px 12px;text-align:right;border-bottom:1px solid #edf3f6}
#page-power th:first-child,#page-power td:first-child{text-align:left}
#page-power th{background:#f2f6f9;color:#3d596b;font-weight:600}
#page-power tbody tr{cursor:pointer}
#page-power tbody tr:hover{background:#f1f8f6}
#page-power .pw-foot{font-size:12.5px;color:#627b8c;line-height:1.65;padding:2px 2px 12px}
@media (min-width:1700px){
 #page-power .pw-shell{max-width:1680px}
 #page-power .pw-card{padding:18px 22px}
 #page-power .pw-card-label{font-size:14px}
 #page-power .pw-card strong{font-size:32px}
 #page-power .pw-card small{font-size:13.5px}
 #page-power .pw-sub-title{font-size:15.5px}
 #page-power .pw-canvas-main{height:350px}
 #page-power .pw-canvas-hour{height:210px}
 #page-power .pw-canvas-hist{height:300px}
 #page-power table{font-size:14px}
}
@media (max-width:860px){
 #page-power .pw-cards,#page-power .pw-cards-4{grid-template-columns:repeat(2,minmax(0,1fr))}
}
</style>
<div class="pw-shell">
<header class="page-head">
 <div>
  <h1>硬件功耗</h1>
  <p class="page-sub" id="pState">正在读取功耗记录…</p>
 </div>
 <div class="head-actions" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
  <div class="pw-seg">
   <button type="button" id="pTabDay" class="active">当日详情</button>
   <button type="button" id="pTabHist">历史日统计</button>
  </div>
  <label class="pw-price">电价 <input id="pPrice" type="number" step="0.01" min="0"> 元/度</label>
  <button class="btn" type="button" id="pOpenDir" title="打开原始 CSV 记录文件夹">数据目录</button>
  <button class="btn" type="button" id="pExport">导出当日 CSV</button>
 </div>
</header>

<div class="pw-wrap" id="pViewDay">
 <div class="pw-cards" id="pCards"></div>

 <div class="pw-panel">
  <div class="pw-bar">
   <input type="date" id="pDay" class="pw-date">
   <div class="pw-legend">
    <button type="button" class="pw-leg-btn" data-series="cpu" style="color:#2e66d4">● CPU</button>
    <button type="button" class="pw-leg-btn" data-series="gpu" style="color:#d46a22">● GPU</button>
    <button type="button" class="pw-leg-btn" data-series="sum" style="color:#3e596b">┅ 合计</button>
   </div>
   <div class="pw-seg" id="pRangeSeg" style="margin-left:auto">
    <button type="button" data-range="30m">近 30 分</button>
    <button type="button" data-range="2h">近 2 小时</button>
    <button type="button" data-range="fit" class="active">有数据时段</button>
    <button type="button" data-range="day">全天 24h</button>
   </div>
  </div>
  <canvas id="pChart" class="pw-canvas-main"></canvas>
  <div id="pTip" class="pw-tip"></div>
 </div>

 <div class="pw-panel">
  <div class="pw-sub-title">
   <span>分时段耗电（每小时 Wh）</span>
   <span id="pSum" style="font-weight:normal;font-size:13px;color:#547081"></span>
  </div>
  <canvas id="pHourChart" class="pw-canvas-hour"></canvas>
 </div>

 <div class="pw-foot">
  CPU 封装功耗来自 Windows Energy Meter（AMD RAPL_Package0_PKG，5 秒硬件能量积分均值），GPU 功耗来自 NVIDIA NVML。日总耗电按有效采样间隔积分（中断 &gt;15 秒不计入），不含主板、内存、硬盘与外设功耗。
 </div>
</div>

<div class="pw-wrap" id="pViewHist" style="display:none">
 <div id="pHistNotice" style="display:none;background:#fff7e6;border:1px solid #f0d399;color:#7a5200;padding:8px 12px;border-radius:8px;font-size:13px"></div>
 <div class="pw-cards-4" id="pHistCards"></div>
 <div class="pw-panel">
  <div class="pw-sub-title">
   <span>每日总功耗对比（蓝色 CPU · 橙色 GPU）</span>
   <span style="font-weight:normal;font-size:12.5px;color:#547081">点击柱子或表格行可查看该日详情</span>
  </div>
  <canvas id="pHistChart" class="pw-canvas-hist"></canvas>
 </div>
 <div class="pw-table-wrap">
  <table>
   <thead><tr><th>日期</th><th>记录时长</th><th>CPU 耗电</th><th>GPU 耗电</th><th>日总功耗</th><th>参考电费</th><th>CPU 均/峰</th><th>GPU 均/峰</th></tr></thead>
   <tbody id="pHistBody"></tbody>
  </table>
 </div>
</div>
</div>`;

const q=s=>root.querySelector(s),day=q('#pDay'),priceInput=q('#pPrice');
day.max=day.value=today();
priceInput.value=getPrice().toFixed(2);

let activeTab='day';
let rangeMode='fit';
const showSeries={cpu:true,gpu:true,sum:true};
let currentList=[];
let currentHourly=[];
let currentHistList=[];
let plottedPoints=[];
let chartMeta=null;
let hoverPoint=null;
let histBars=[];

const isPageVisible=()=>root.classList.contains('active');

const rows=s=>s.trim().split('\n').filter(l=>/^\d{10},\d*,\d*\r?$/.test(l)).map(l=>{
 const [t,c,g]=l.trim().split(','),x=c?c/1000:NaN,y=g?g/1000:NaN;
 return [+t,x,y];
});

const fmtW=x=>Number.isFinite(x)?x.toFixed(1)+' W':'—';
const fmtWh=wh=>{
 if(!Number.isFinite(wh)||wh<=0)return '0.0 Wh';
 return wh>=1000?(wh/1000).toFixed(3)+' 度':wh.toFixed(1)+' Wh';
};
const fmtKwh=wh=>Number.isFinite(wh)?(wh/1000).toFixed(3)+' 度':'—';
const fmtDur=sec=>{
 if(!Number.isFinite(sec)||sec<=0)return '0 分钟';
 const m=Math.round(sec/60),h=Math.floor(m/60),rm=m%60;
 return h>0?(h+' 小时 '+rm+' 分'):(rm+' 分钟');
};
const fmtYuan=wh=>'¥'+((wh/1000)*getPrice()).toFixed(2);
const fmtClock=ts=>new Date(ts*1000).toTimeString().slice(0,5);

function calcDayStats(list){
 let prevT=0,prevG=NaN;
 let durationSec=0,cpuWh=0,gpuWh=0;
 let cpuSum=0,cpuCnt=0,cpuPeak=NaN;
 let gpuSum=0,gpuCnt=0,gpuPeak=NaN;
 let totSum=0,totCnt=0,totPeak=NaN;
 const hourly=Array.from({length:24},()=>({cpuWh:0,gpuWh:0}));
 for(const [t,c,g] of list){
  if(Number.isFinite(c)){cpuSum+=c;cpuCnt++;cpuPeak=Number.isFinite(cpuPeak)?Math.max(cpuPeak,c):c;}
  if(Number.isFinite(g)){gpuSum+=g;gpuCnt++;gpuPeak=Number.isFinite(gpuPeak)?Math.max(gpuPeak,g):g;}
  if(Number.isFinite(c)&&Number.isFinite(g)){
   const s=c+g;totSum+=s;totCnt++;totPeak=Number.isFinite(totPeak)?Math.max(totPeak,s):s;
  }
  if(prevT>0){
   const dt=t-prevT;
   if(dt>0&&dt<=15){
    durationSec+=dt;
    const hr=new Date(t*1000).getHours();
    if(Number.isFinite(c)){
     const dE=(c*dt)/3600;
     cpuWh+=dE;hourly[hr].cpuWh+=dE;
    }
    if(Number.isFinite(g)){
     const gW=Number.isFinite(prevG)?(prevG+g)/2:g;
     const dE=(gW*dt)/3600;
     gpuWh+=dE;hourly[hr].gpuWh+=dE;
    }
   }
  }
  prevT=t;prevG=g;
 }
 return {
  durationSec,cpuWh,gpuWh,totalWh:cpuWh+gpuWh,
  cpuAvgW:cpuCnt?cpuSum/cpuCnt:NaN,cpuPeakW:cpuPeak,
  gpuAvgW:gpuCnt?gpuSum/gpuCnt:NaN,gpuPeakW:gpuPeak,
  totAvgW:totCnt?totSum/totCnt:NaN,totPeakW:totPeak,
  hourly
 };
}

function prepareSeries(list,start,end,targetPts){
 const visible=list.filter(r=>r[0]>=start&&r[0]<=end);
 if(!visible.length)return [];
 const span=end-start;
 const bucketSec=span<=2700?0:Math.max(15,Math.round(span/Math.max(160,targetPts)/5)*5);
 if(!bucketSec){
  return visible.map(([t,c,g])=>({t,c,g,sum:(Number.isFinite(c)&&Number.isFinite(g))?c+g:NaN,gap:15}));
 }
 const map=new Map();
 for(const [t,c,g] of visible){
  const k=Math.floor(t/bucketSec)*bucketSec;
  let b=map.get(k);
  if(!b){b={t:k+bucketSec/2,cs:0,cc:0,gs:0,gc:0};map.set(k,b);}
  if(Number.isFinite(c)){b.cs+=c;b.cc++;}
  if(Number.isFinite(g)){b.gs+=g;b.gc++;}
 }
 return [...map.values()].sort((a,b)=>a.t-b.t).map(b=>{
  const c=b.cc?b.cs/b.cc:NaN,g=b.gc?b.gs/b.gc:NaN;
  return {t:b.t,c,g,sum:(Number.isFinite(c)&&Number.isFinite(g))?c+g:NaN,gap:bucketSec*2.5};
 });
}

function drawDayChart(date,list,active){
 const {ctx,w,h}=prepCanvas(q('#pChart'));

 const dayStart=new Date(date+'T00:00:00').getTime()/1000;
 const dayEnd=dayStart+86400;
 const refNow=active?Date.now()/1000:(list.length?list[list.length-1][0]:dayEnd);

 let start=dayStart,end=dayEnd;
 if(rangeMode==='30m'){
  end=refNow;start=Math.max(dayStart,end-1800);
 }else if(rangeMode==='2h'){
  end=refNow;start=Math.max(dayStart,end-7200);
 }else if(rangeMode==='fit'){
  if(list.length){
   const first=list[0][0],last=list[list.length-1][0];
   const pad=Math.max(60,(last-first)*0.04);
   start=Math.max(dayStart,first-pad);
   end=Math.min(dayEnd,Math.max(last+pad,start+300));
  }else{
   start=dayStart;end=active?Math.max(dayStart+3600,refNow):dayEnd;
  }
 }
 const span=Math.max(60,end-start);
 const pts=prepareSeries(list,start,end,Math.round(w/4.5));
 plottedPoints=pts;

 let max=40;
 for(const p of pts){
  if(showSeries.cpu&&Number.isFinite(p.c))max=Math.max(max,p.c);
  if(showSeries.gpu&&Number.isFinite(p.g))max=Math.max(max,p.g);
  if(showSeries.sum&&Number.isFinite(p.sum))max=Math.max(max,p.sum);
 }
 max=Math.ceil((max*1.1)/20)*20;
 const padL=56,padR=18,topY=14,baseY=h-30,plotW=w-padL-padR,plotH=baseY-topY;
 chartMeta={start,end,span,padL,plotW,topY,baseY,plotH,max};

 ctx.font='12px Microsoft YaHei,sans-serif';
 for(let i=0;i<=4;i++){
  const y=baseY-i*(plotH/4);
  ctx.fillStyle='#5c7587';ctx.textAlign='right';
  ctx.fillText(Math.round(max*i/4)+' W',padL-8,y+4);
  ctx.beginPath();
  ctx.setLineDash(i===0?[]:[4,4]);
  ctx.strokeStyle=i===0?'#b8cad4':'#e6eef3';
  ctx.lineWidth=1;
  ctx.moveTo(padL,y);ctx.lineTo(padL+plotW,y);ctx.stroke();
 }
 ctx.setLineDash([]);

 ctx.fillStyle='#5c7587';ctx.textAlign='center';
 const ticks=Math.min(8,Math.max(4,Math.floor(plotW/150)));
 for(let i=0;i<=ticks;i++){
  const x=padL+plotW*i/ticks;
  const ts=start+span*i/ticks;
  ctx.fillText(fmtClock(ts),x,h-9);
 }
 ctx.textAlign='start';

 if(!pts.length){
  ctx.font='14px Microsoft YaHei';ctx.fillStyle='#78909f';ctx.textAlign='center';
  ctx.fillText('所选时段暂无功耗数据',padL+plotW/2,topY+plotH/2);
  ctx.textAlign='start';
  return;
 }

 const xOf=t=>padL+(t-start)*plotW/span;
 const yOf=v=>baseY-v*plotH/max;

 function drawLine(key,stroke,fillTop,fillBot,dashed){
  const segs=[];let cur=[];
  for(const p of pts){
   const v=p[key];
   if(!Number.isFinite(v)){if(cur.length){segs.push(cur);cur=[];}continue;}
   if(cur.length&&p.t-cur[cur.length-1].t>p.gap){segs.push(cur);cur=[];}
   cur.push({t:p.t,x:xOf(p.t),y:yOf(v)});
  }
  if(cur.length)segs.push(cur);

  if(fillTop){
   const grad=ctx.createLinearGradient(0,topY,0,baseY);
   grad.addColorStop(0,fillTop);grad.addColorStop(1,fillBot);
   ctx.fillStyle=grad;
   for(const s of segs){
    if(s.length<2)continue;
    ctx.beginPath();
    ctx.moveTo(s[0].x,baseY);
    for(const pt of s)ctx.lineTo(pt.x,pt.y);
    ctx.lineTo(s[s.length-1].x,baseY);
    ctx.closePath();ctx.fill();
   }
  }
  ctx.beginPath();
  ctx.strokeStyle=stroke;
  ctx.lineWidth=dashed?1.6:2.2;
  ctx.lineJoin='round';
  ctx.setLineDash(dashed?[5,4]:[]);
  for(const s of segs){
   if(s.length===1){
    ctx.moveTo(s[0].x-1,s[0].y);ctx.lineTo(s[0].x+1,s[0].y);
   }else{
    ctx.moveTo(s[0].x,s[0].y);
    for(let i=1;i<s.length;i++)ctx.lineTo(s[i].x,s[i].y);
   }
  }
  ctx.stroke();
  ctx.setLineDash([]);
 }

 if(showSeries.sum)drawLine('sum','#456275',null,null,true);
 if(showSeries.gpu)drawLine('g','#d46a22','rgba(212,106,34,0.20)','rgba(212,106,34,0.01)',false);
 if(showSeries.cpu)drawLine('c','#2e66d4','rgba(46,102,212,0.20)','rgba(46,102,212,0.01)',false);

 if(hoverPoint){
  const hx=xOf(hoverPoint.t);
  if(hx>=padL&&hx<=padL+plotW){
   ctx.beginPath();
   ctx.setLineDash([3,3]);ctx.strokeStyle='#7a94a6';ctx.lineWidth=1;
   ctx.moveTo(hx,topY);ctx.lineTo(hx,baseY);ctx.stroke();
   ctx.setLineDash([]);
   const dot=(val,color)=>{
    if(!Number.isFinite(val))return;
    const hy=yOf(val);
    ctx.beginPath();ctx.fillStyle='#fff';ctx.arc(hx,hy,5,0,Math.PI*2);ctx.fill();
    ctx.beginPath();ctx.fillStyle=color;ctx.arc(hx,hy,3.4,0,Math.PI*2);ctx.fill();
   };
   if(showSeries.cpu)dot(hoverPoint.c,'#2e66d4');
   if(showSeries.gpu)dot(hoverPoint.g,'#d46a22');
   if(showSeries.sum)dot(hoverPoint.sum,'#456275');
  }
 }
}

function drawHourlyChart(hourly){
 const {ctx,w,h}=prepCanvas(q('#pHourChart'));
 const activeHrs=hourly.map((x,i)=>({hr:i,cpu:x.cpuWh,gpu:x.gpuWh,tot:x.cpuWh+x.gpuWh})).filter(x=>x.tot>0.05);
 if(!activeHrs.length){
  ctx.font='14px Microsoft YaHei';ctx.fillStyle='#78909f';ctx.textAlign='center';
  ctx.fillText('当日暂无分时段耗电记录',w/2,h/2);ctx.textAlign='start';
  return;
 }
 const minHr=Math.max(0,activeHrs[0].hr);
 const maxHr=Math.min(23,activeHrs[activeHrs.length-1].hr);
 const hrs=[];
 for(let hr=minHr;hr<=maxHr;hr++)hrs.push({hr,cpu:hourly[hr].cpuWh,gpu:hourly[hr].gpuWh,tot:hourly[hr].cpuWh+hourly[hr].gpuWh});

 let maxWh=20;
 for(const x of hrs)maxWh=Math.max(maxWh,x.tot);
 maxWh=Math.ceil((maxWh*1.15)/10)*10;
 const padL=56,padR=18,topY=20,baseY=h-28,plotW=w-padL-padR,plotH=baseY-topY;

 ctx.font='12px Microsoft YaHei,sans-serif';ctx.fillStyle='#607789';
 for(let i=0;i<=2;i++){
  const y=baseY-i*(plotH/2);
  ctx.textAlign='right';ctx.fillText(Math.round(maxWh*i/2)+' Wh',padL-8,y+4);
  ctx.fillStyle='#e6eef3';ctx.fillRect(padL,y,plotW,1);ctx.fillStyle='#607789';
 }

 const slot=plotW/hrs.length;
 const barW=Math.min(44,Math.max(14,slot*0.44));
 hrs.forEach((x,idx)=>{
  const cx=padL+slot*(idx+0.5),bx=cx-barW/2;
  const hCpu=x.cpu*plotH/maxWh,hGpu=x.gpu*plotH/maxWh;
  ctx.fillStyle='#2e66d4';ctx.fillRect(bx,baseY-hCpu,barW,hCpu);
  ctx.fillStyle='#d46a22';ctx.fillRect(bx,baseY-hCpu-hGpu,barW,hGpu);
  ctx.textAlign='center';
  if(x.tot>=0.5){
   ctx.fillStyle='#18374b';ctx.font='12px sans-serif';
   ctx.fillText(x.tot.toFixed(1),cx,Math.max(13,baseY-hCpu-hGpu-5));
  }
  ctx.fillStyle='#5c7587';ctx.font='12px sans-serif';
  ctx.fillText(String(x.hr).padStart(2,'0')+':00',cx,h-8);
 });
 ctx.textAlign='start';
}

function drawHistChart(items){
 const {ctx,w,h}=prepCanvas(q('#pHistChart'));
 histBars=[];
 const asc=[...items].slice(0,21).reverse();
 if(!asc.length){
  ctx.font='14px Microsoft YaHei';ctx.fillStyle='#6b8291';ctx.textAlign='center';
  ctx.fillText('暂无历史记录',w/2,h/2);ctx.textAlign='start';
  return;
 }
 let maxWh=100;
 for(const it of asc)maxWh=Math.max(maxWh,it.totalWh||0);
 const step=maxWh>1000?Math.ceil(maxWh/500)*500/4:Math.ceil(maxWh/40)*40/4;
 maxWh=step*4;
 const padL=64,padR=18,topY=22,baseY=h-32,plotW=w-padL-padR,plotH=baseY-topY;

 ctx.font='12px Microsoft YaHei,sans-serif';ctx.fillStyle='#607789';
 for(let i=0;i<=4;i++){
  const y=baseY-i*(plotH/4);
  const val=maxWh*i/4;
  ctx.textAlign='right';
  ctx.fillText(val>=1000?(val/1000).toFixed(2)+' 度':Math.round(val)+' Wh',padL-8,y+4);
  ctx.fillStyle='#e6eef3';ctx.fillRect(padL,y,plotW,1);ctx.fillStyle='#607789';
 }
 const slot=plotW/asc.length;
 const barW=Math.min(46,Math.max(14,slot*0.46));
 asc.forEach((it,idx)=>{
  const cx=padL+slot*(idx+0.5),bx=cx-barW/2;
  const hCpu=(it.cpuWh||0)*plotH/maxWh;
  const hGpu=(it.gpuWh||0)*plotH/maxWh;
  ctx.fillStyle='#2e66d4';ctx.fillRect(bx,baseY-hCpu,barW,hCpu);
  ctx.fillStyle='#d46a22';ctx.fillRect(bx,baseY-hCpu-hGpu,barW,hGpu);

  const label=(it.totalWh||0)>=1000?((it.totalWh/1000).toFixed(2)+'度'):(Math.round(it.totalWh||0)+'Wh');
  ctx.fillStyle='#18374b';ctx.font='12px sans-serif';ctx.textAlign='center';
  ctx.fillText(label,cx,Math.max(14,baseY-hCpu-hGpu-6));
  ctx.fillStyle='#607789';ctx.font='12px sans-serif';
  ctx.fillText(it.date.slice(5),cx,h-10);
  ctx.textAlign='start';
  histBars.push({x:bx,w:barW,date:it.date});
 });
}

async function updateHistory(){
 const notice=q('#pHistNotice');
 let list=[],loaded=false;
 if(typeof powerLog.summary==='function'){
  try{
   list=await powerLog.summary(60);
   loaded=true;
   notice.style.display='none';
  }catch{}
 }
 if(!loaded){
  notice.style.display='block';
  notice.textContent='当前主进程尚未重载多日汇总接口，请完全退出并重启科研工作台以查看完整历史日统计；当前先展示今日数据。';
  const now=today();
  const todayRows=rows(await powerLog.read(now,true));
  if(todayRows.length){
   const st=calcDayStats(todayRows);
   list=[{date:now,samples:todayRows.length,...st}];
  }
 }
 currentHistList=list;
 const totalWh=list.reduce((a,b)=>a+(b.totalWh||0),0);
 const totalSec=list.reduce((a,b)=>a+(b.durationSec||0),0);
 const avgWh=list.length?totalWh/list.length:0;
 const peakDay=list.reduce((best,it)=>(!best||(it.totalWh||0)>(best.totalWh||0))?it:best,null);

 q('#pHistCards').innerHTML=[
  `<div class="pw-card"><div class="pw-card-label">累计总功耗</div><strong>${fmtKwh(totalWh)}</strong><small>${totalWh.toFixed(0)} Wh · 约 ${fmtYuan(totalWh)}</small></div>`,
  `<div class="pw-card"><div class="pw-card-label">日均功耗</div><strong>${fmtKwh(avgWh)}</strong><small>${avgWh.toFixed(0)} Wh/天 · 共 ${list.length} 天</small></div>`,
  `<div class="pw-card"><div class="pw-card-label">最高单日</div><strong>${peakDay?fmtKwh(peakDay.totalWh):'—'}</strong><small>${peakDay?peakDay.date:'暂无记录'}</small></div>`,
  `<div class="pw-card"><div class="pw-card-label">累计记录时长</div><strong>${(totalSec/3600).toFixed(1)} 小时</strong><small>${fmtDur(totalSec)}</small></div>`
 ].join('');

 drawHistChart(list);

 q('#pHistBody').innerHTML=list.length?list.map(it=>`<tr data-day="${it.date}">
  <td><b>${it.date}</b></td>
  <td>${fmtDur(it.durationSec)}</td>
  <td style="color:#2e66d4">${fmtWh(it.cpuWh)}</td>
  <td style="color:#d46a22">${fmtWh(it.gpuWh)}</td>
  <td><b>${fmtKwh(it.totalWh)}</b> <span style="color:#6b8291;font-size:11px">(${(it.totalWh||0).toFixed(0)} Wh)</span></td>
  <td>${fmtYuan(it.totalWh||0)}</td>
  <td>${fmtW(it.cpuAvgW)} / ${fmtW(it.cpuPeakW)}</td>
  <td>${fmtW(it.gpuAvgW)} / ${fmtW(it.gpuPeakW)}</td>
 </tr>`).join(''):'<tr><td colspan="8" style="text-align:center;color:#6b8291;padding:18px">暂无历史记录</td></tr>';
}

async function update(){
 const now=today();
 day.max=now;
 if(!day.value)day.value=now;
 const last=rows(await powerLog.read(now,false)).pop();
 const live=last && Date.now()/1000-last[0]<20;
 if(badge){
  badge.textContent=live?`${Number.isFinite(last[1])?Math.round(last[1]):'—'}W·${Number.isFinite(last[2])?Math.round(last[2]):'—'}W`:'POWER';
 }
 if(!isPageVisible())return;
 if(activeTab==='hist'){await updateHistory();return;}

 const date=day.value||now, list=rows(await powerLog.read(date,true));
 if(date!==day.value)return;
 currentList=list;
 const end=list.at(-1),active=date===now;
 q('#pState').textContent=end?(active?(live?'实时采集中 · 每 5 秒更新':'采集中断 · 最后记录'):'历史记录 · 最后记录')+' '+new Date(end[0]*1000).toLocaleTimeString():'当天暂无记录';

 const st=calcDayStats(list);
 currentHourly=st.hourly;
 const both=end && Number.isFinite(end[1]) && Number.isFinite(end[2]);
 const curTotalW=both?(end[1]+end[2]):NaN;
 q('#pCards').innerHTML=[
  `<div class="pw-card"><div class="pw-card-label">CPU 封装 · 9600X</div><strong style="color:#2e66d4">${fmtW(end?.[1])}</strong><small>当日耗电 ${fmtWh(st.cpuWh)}（${fmtKwh(st.cpuWh)}）</small><small>均值 ${fmtW(st.cpuAvgW)} · 峰值 ${fmtW(st.cpuPeakW)}</small></div>`,
  `<div class="pw-card"><div class="pw-card-label">GPU · 4060 Ti</div><strong style="color:#d46a22">${fmtW(end?.[2])}</strong><small>当日耗电 ${fmtWh(st.gpuWh)}（${fmtKwh(st.gpuWh)}）</small><small>均值 ${fmtW(st.gpuAvgW)} · 峰值 ${fmtW(st.gpuPeakW)}</small></div>`,
  `<div class="pw-card"><div class="pw-card-label">总功率（CPU + GPU）</div><strong style="color:#10574d">${fmtW(curTotalW)}</strong><small>均值 ${fmtW(st.totAvgW)} · 峰值 ${fmtW(st.totPeakW)}</small><small>不含主板、内存、硬盘与外设</small></div>`,
  `<div class="pw-card"><div class="pw-card-label">当日总耗电（CPU + GPU）</div><strong>${fmtKwh(st.totalWh)}</strong><small>合计 ${st.totalWh.toFixed(1)} Wh · 参考电费 ${fmtYuan(st.totalWh)}</small><small>有效记录时长 ${fmtDur(st.durationSec)}</small></div>`
 ].join('');

 q('#pSum').textContent=both
  ?'实时合计 '+fmtW(end[1]+end[2])+' · 当日 '+st.totalWh.toFixed(1)+' Wh（'+fmtYuan(st.totalWh)+'）'
  :'当日合计 '+st.totalWh.toFixed(1)+' Wh（'+fmtYuan(st.totalWh)+'）';

 drawDayChart(date,list,active);
 drawHourlyChart(st.hourly);
}

function redrawVisible(){
 if(!isPageVisible())return;
 if(activeTab==='hist')drawHistChart(currentHistList);
 else{
  const date=day.value||today();
  drawDayChart(date,currentList,date===today());
  if(currentHourly.length)drawHourlyChart(currentHourly);
 }
}
let resizeTimer=null;
window.addEventListener('resize',()=>{
 clearTimeout(resizeTimer);
 resizeTimer=setTimeout(redrawVisible,80);
});

function setTab(tab){
 activeTab=tab;
 q('#pTabDay').classList.toggle('active',tab==='day');
 q('#pTabHist').classList.toggle('active',tab==='hist');
 q('#pViewDay').style.display=tab==='day'?'':'none';
 q('#pViewHist').style.display=tab==='hist'?'':'none';
 q('#pExport').style.display=tab==='day'?'':'none';
 update();
}

q('#pTabDay').onclick=()=>setTab('day');
q('#pTabHist').onclick=()=>setTab('hist');

q('#pRangeSeg').onclick=e=>{
 const b=e.target.closest('button[data-range]');
 if(!b)return;
 rangeMode=b.dataset.range;
 q('#pRangeSeg').querySelectorAll('button').forEach(x=>x.classList.toggle('active',x===b));
 hoverPoint=null;q('#pTip').style.display='none';
 drawDayChart(day.value||today(),currentList,(day.value||today())===today());
};

root.querySelectorAll('.pw-leg-btn').forEach(b=>{
 b.classList.toggle('off',!showSeries[b.dataset.series]);
 b.onclick=()=>{
  const k=b.dataset.series;
  showSeries[k]=!showSeries[k];
  b.classList.toggle('off',!showSeries[k]);
  drawDayChart(day.value||today(),currentList,(day.value||today())===today());
 };
});

priceInput.onchange=()=>{
 const v=parseFloat(priceInput.value);
 if(Number.isFinite(v)&&v>=0){setPrice(v);update();}
};
q('#pOpenDir').onclick=async()=>{
 if(typeof powerLog.openDir==='function'){
  try{await powerLog.openDir();return;}catch{}
 }
 alert('数据目录位于工作台 Profile\\data\\power-monitor');
};
q('#pExport').onclick=()=>{
 if(!currentList.length)return;
 const header='timestamp,local_time,cpu_w,gpu_w\n';
 const body=currentList.map(([t,c,g])=>`${t},${new Date(t*1000).toLocaleString('sv-SE')},${Number.isFinite(c)?c.toFixed(3):''},${Number.isFinite(g)?g.toFixed(3):''}`).join('\n');
 const blob=new Blob(['\uFEFF'+header+body],{type:'text/csv;charset=utf-8'});
 const a=document.createElement('a');
 a.href=URL.createObjectURL(blob);
 a.download=`power-${day.value||today()}.csv`;
 a.click();
 setTimeout(()=>URL.revokeObjectURL(a.href),1000);
};

const chartEl=q('#pChart'),tipEl=q('#pTip');
chartEl.onmousemove=e=>{
 if(!chartMeta||!plottedPoints.length){tipEl.style.display='none';return;}
 const rect=chartEl.getBoundingClientRect();
 const mx=e.clientX-rect.left;
 if(mx<chartMeta.padL||mx>chartMeta.padL+chartMeta.plotW){
  if(hoverPoint){hoverPoint=null;drawDayChart(day.value||today(),currentList,(day.value||today())===today());}
  tipEl.style.display='none';return;
 }
 const targetT=chartMeta.start+(mx-chartMeta.padL)*chartMeta.span/chartMeta.plotW;
 let best=null,bestDiff=Infinity;
 for(const p of plottedPoints){
  const diff=Math.abs(p.t-targetT);
  if(diff<bestDiff){bestDiff=diff;best=p;}
 }
 if(!best||bestDiff>Math.max(45,chartMeta.span/35)){
  if(hoverPoint){hoverPoint=null;drawDayChart(day.value||today(),currentList,(day.value||today())===today());}
  tipEl.style.display='none';return;
 }
 hoverPoint=best;
 drawDayChart(day.value||today(),currentList,(day.value||today())===today());
 tipEl.innerHTML=`<b>${new Date(best.t*1000).toLocaleTimeString()}</b><br><span style="color:#8ab4ff">● CPU:</span> ${fmtW(best.c)}<br><span style="color:#ffae73">● GPU:</span> ${fmtW(best.g)}<br>合计: ${fmtW(best.sum)}`;
 tipEl.style.display='block';
 const left=Math.min(rect.width-150,Math.max(8,mx+14));
 const top=Math.max(8,e.clientY-rect.top-76);
 tipEl.style.left=left+'px';
 tipEl.style.top=top+'px';
};
chartEl.onmouseleave=()=>{
 if(hoverPoint){hoverPoint=null;drawDayChart(day.value||today(),currentList,(day.value||today())===today());}
 tipEl.style.display='none';
};

q('#pHistChart').onclick=e=>{
 const rect=e.target.getBoundingClientRect();
 const mx=e.clientX-rect.left;
 const hit=histBars.find(b=>mx>=b.x-6&&mx<=b.x+b.w+6);
 if(hit){day.value=hit.date;setTab('day');}
};
q('#pHistBody').onclick=e=>{
 const tr=e.target.closest('tr[data-day]');
 if(tr){day.value=tr.dataset.day;setTab('day');}
};

day.onchange=()=>{hoverPoint=null;update();};

window.PowerMonitor={render:()=>requestAnimationFrame(()=>update())};
update();
setInterval(update,5000);
})();
