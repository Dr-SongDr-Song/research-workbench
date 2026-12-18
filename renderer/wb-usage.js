(()=>{
const today=()=>new Date(Date.now()-new Date().getTimezoneOffset()*60000).toISOString().slice(0,10);
const root=document.getElementById('page-usage');
const badge=document.getElementById('usageNavBadge');
if(!root)return;

function prepCanvas(canvas){
 const dpr=Math.min(3,window.devicePixelRatio||1);
 const rect=canvas.getBoundingClientRect();
 const w=Math.max(320,Math.round(rect.width||960));
 const h=Math.max(60,Math.round(rect.height||80));
 const pw=Math.round(w*dpr),ph=Math.round(h*dpr);
 if(canvas.width!==pw||canvas.height!==ph){
  canvas.width=pw;canvas.height=ph;
 }
 const ctx=canvas.getContext('2d');
 ctx.setTransform(dpr,0,0,dpr,0,0);
 ctx.clearRect(0,0,w,h);
 return {ctx,w,h};
}

const CAT_STORE_KEY='wb_usage_app_categories_v1';
const CATS=[
 {id:'research',label:'科研与开发',color:'#2e66d4'},
 {id:'browse',  label:'查阅与浏览',color:'#1b9e77'},
 {id:'social',  label:'沟通与社交',color:'#d46a22'},
 {id:'other',   label:'娱乐与其他',color:'#94a3b8'}
];
const CAT_MAP=Object.fromEntries(CATS.map(c=>[c.id,c]));

const DEFAULT_CAT_RULES={
 research:[
  'code','antigravity','researchworkbench','zotero','origin64','origin','matlab',
  'winword','excel','powerpnt','wps','et','wpp','pycharm64','idea64','obsidian',
  'windowsterminal','powershell','pwsh','cmd','python','pythonw','jupyter','rstudio',
  'solidworks','materialsstudio','chemdraw','endnote','cajviewer','cursor','windsurf',
  'claude','codex','cherrystudio','lm studio','notepad','notepad++'
 ],
 browse:[
  'msedge','chrome','firefox','brave','opera','acrobat','foxitpdfreader','sumatrapdf','notion','typora'
 ],
 social:[
  'weixin','wechat','qq','feishu','lark','dingtalk','telegram','discord','slack','teams','outlook','foxmail'
 ]
};

const APP_NAMES={
 msedge:'Edge 浏览器',
 chrome:'Chrome 浏览器',
 firefox:'Firefox 浏览器',
 ResearchWorkbench:'科研工作台',
 Antigravity:'Antigravity',
 Code:'VS Code',
 Weixin:'微信',
 WeChat:'微信',
 QQ:'QQ',
 WINWORD:'Word',
 EXCEL:'Excel',
 POWERPNT:'PowerPoint',
 wps:'WPS Office',
 et:'WPS 表格',
 wpp:'WPS 演示',
 explorer:'资源管理器',
 WindowsTerminal:'Windows 终端',
 powershell:'PowerShell',
 pwsh:'PowerShell',
 cmd:'命令提示符',
 zotero:'Zotero',
 Origin64:'Origin',
 Origin:'Origin',
 MATLAB:'MATLAB',
 pycharm64:'PyCharm',
 idea64:'IntelliJ IDEA',
 CherryStudio:'Cherry Studio',
 'LM Studio':'LM Studio',
 Obsidian:'Obsidian',
 Notion:'Notion',
 steam:'Steam',
 steamwebhelper:'Steam',
 ApplicationFrameHost:'系统应用',
 ShellExperienceHost:'系统界面',
 SearchHost:'系统搜索',
 Taskmgr:'任务管理器',
 notepad:'记事本',
 mspaint:'画图',
 acrobat:'Adobe Acrobat',
 FoxitPDFReader:'福昕阅读器',
 SumatraPDF:'SumatraPDF',
 bilibili:'哔哩哔哩',
 CloudMusic:'网易云音乐',
 QQMusic:'QQ 音乐'
};

let customCats={};
try{customCats=JSON.parse(localStorage.getItem(CAT_STORE_KEY)||'{}')||{};}catch{customCats={};}
function saveCustomCats(){try{localStorage.setItem(CAT_STORE_KEY,JSON.stringify(customCats));}catch{}}

function getAppCategory(app){
 if(!app||app==='idle')return 'other';
 const low=app.toLowerCase();
 if(customCats[low]&&CAT_MAP[customCats[low]])return customCats[low];
 for(const [cat,list] of Object.entries(DEFAULT_CAT_RULES)){
  if(list.includes(low))return cat;
 }
 return 'other';
}
function colorForApp(app){
 if(app==='idle')return '#e2eaf0';
 return CAT_MAP[getAppCategory(app)].color;
}
function displayName(app){
 if(!app||app==='unknown')return '未知应用';
 if(app==='idle')return '离开 / 待机';
 return APP_NAMES[app]||APP_NAMES[app.toLowerCase()]||app;
}
function esc(s){
 return String(s||'').replace(/[&<>"']/g,m=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]));
}

root.innerHTML=`<style>
#page-usage .us-shell{width:100%;max-width:1520px;margin:0 auto}
#page-usage .us-wrap{display:flex;flex-direction:column;gap:14px}
#page-usage .us-seg{display:inline-flex;background:#e4edf2;padding:3px;border-radius:9px;gap:2px}
#page-usage .us-seg button{border:0;background:transparent;padding:5px 12px;border-radius:6px;font-weight:600;color:#4a6577;font-size:13px;cursor:pointer}
#page-usage .us-seg button.active{background:#fff;color:#10574d;box-shadow:0 1px 4px #12283e1f}
#page-usage .us-date{border:1px solid #cbd9df;border-radius:8px;padding:5px 9px;background:#fff;color:#18374b;font:inherit}
#page-usage .us-kpi-4{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px}
#page-usage .us-kpi{background:#fff;border:1px solid #e2ebf0;border-radius:13px;padding:13px 16px;box-shadow:0 2px 10px #12283e06}
#page-usage .us-kpi-label{font-size:12.5px;color:#547081;display:flex;align-items:center;justify-content:space-between}
#page-usage .us-kpi strong{display:block;font-size:23px;line-height:1.3;margin:4px 0 3px;color:#102a3c;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#page-usage .us-kpi small{font-size:12px;color:#627b8c;display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#page-usage .us-grid-2{display:grid;grid-template-columns:minmax(0,48fr) minmax(0,52fr);gap:14px}
#page-usage .us-grid-2b{display:grid;grid-template-columns:minmax(0,52fr) minmax(0,48fr);gap:14px}
#page-usage .us-panel{position:relative;background:#fff;border:1px solid #e2ebf0;border-radius:14px;padding:16px 18px;box-shadow:0 2px 10px #12283e06}
#page-usage .us-title{font-size:15px;font-weight:700;color:#18374b;margin:0 0 14px;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
#page-usage .us-title small{font-weight:normal;font-size:12px;color:#627b8c}
#page-usage .us-live-dot{display:inline-block;width:8px;height:8px;border-radius:50%;background:#1b9e77;margin-right:6px;vertical-align:middle}
#page-usage .us-live-dot.off{background:#94a3b8}

/* Donut + category legend */
#page-usage .us-donut-row{display:flex;align-items:center;gap:22px;flex-wrap:wrap}
#page-usage .us-donut-box{position:relative;width:154px;height:154px;flex:0 0 auto}
#page-usage .us-donut-center{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;pointer-events:none}
#page-usage .us-donut-center strong{font-size:28px;line-height:1.1;color:#102a3c}
#page-usage .us-donut-center span{font-size:12px;color:#547081;margin-top:3px}
#page-usage .us-cat-list{flex:1;min-width:190px;display:flex;flex-direction:column;gap:11px}
#page-usage .us-cat-row{display:flex;align-items:center;justify-content:space-between;gap:10px;font-size:13px}
#page-usage .us-cat-left{display:flex;align-items:center;gap:8px;color:#233e50}
#page-usage .us-dot{width:9px;height:9px;border-radius:50%;flex:0 0 auto}
#page-usage .us-cat-val{color:#18374b;font-weight:600;white-space:nowrap}
#page-usage .us-cat-val span{color:#627b8c;font-weight:normal;margin-left:4px}

/* App ranking */
#page-usage .us-app-list{display:flex;flex-direction:column;gap:7px;max-height:240px;overflow:auto;padding-right:2px}
#page-usage .us-app-item{border-radius:9px;padding:7px 9px;cursor:pointer;transition:background .15s}
#page-usage .us-app-item:hover{background:#f4f8fb}
#page-usage .us-app-row{display:grid;grid-template-columns:minmax(108px,140px) 1fr 118px;align-items:center;gap:12px}
#page-usage .us-app-name{display:flex;align-items:center;gap:7px;min-width:0}
#page-usage .us-app-name b{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:#18374b;font-size:13.5px;font-weight:600}
#page-usage .us-bar-bg{height:10px;background:#edf3f7;border-radius:99px;overflow:hidden}
#page-usage .us-bar-fill{height:100%;border-radius:99px;transition:width .25s}
#page-usage .us-app-time{text-align:right;font-size:13px;color:#18374b;font-weight:600;white-space:nowrap}
#page-usage .us-app-time small{font-weight:normal;color:#627b8c;margin-left:4px}
#page-usage .us-app-detail{margin-top:8px;padding:8px 10px 4px;border-top:1px dashed #e2ebf0;display:none;flex-direction:column;gap:5px}
#page-usage .us-app-item.open .us-app-detail{display:flex}
#page-usage .us-cat-pick{display:flex;align-items:center;gap:5px;flex-wrap:wrap;margin-bottom:4px}
#page-usage .us-cat-pick span{font-size:11px;color:#627b8c;margin-right:2px}
#page-usage .us-cat-pill{border:1px solid #d5e1e8;background:#fff;border-radius:99px;padding:2px 8px;font-size:11px;color:#4a6577;cursor:pointer}
#page-usage .us-cat-pill.active{color:#fff;border-color:transparent}
#page-usage .us-title-row{display:flex;justify-content:space-between;gap:12px;font-size:12px;color:#4a6577}
#page-usage .us-title-row span:first-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#page-usage .us-title-row span:last-child{flex:0 0 auto;color:#627b8c}

/* Heatmap */
#page-usage .us-hm-wrap{position:relative}
#page-usage .us-hm-months{display:grid;font-size:11px;color:#627b8c;margin-left:22px;margin-bottom:5px}
#page-usage .us-hm-body{display:flex;gap:6px;align-items:stretch}
#page-usage .us-hm-days{display:grid;grid-template-rows:repeat(7,14px);gap:4px;font-size:11px;color:#627b8c;width:16px;text-align:center;line-height:14px}
#page-usage .us-hm-grid{display:grid;grid-template-rows:repeat(7,14px);grid-auto-flow:column;gap:4px;overflow-x:auto;padding-bottom:2px}
#page-usage .us-hm-cell{width:14px;height:14px;border-radius:3.5px;background:#edf3f7;cursor:pointer;transition:transform .1s}
#page-usage .us-hm-cell:hover{transform:scale(1.2);outline:1.5px solid #18374b}
#page-usage .us-hm-cell.selected{outline:2px solid #2e66d4;outline-offset:1px}
#page-usage .us-hm-cell.empty{background:transparent;cursor:default;pointer-events:none}
#page-usage .us-hm-foot{display:flex;align-items:center;justify-content:space-between;margin-top:10px;font-size:11px;color:#627b8c}
#page-usage .us-hm-scale{display:inline-flex;align-items:center;gap:4px}
#page-usage .us-hm-scale i{display:inline-block;width:11px;height:11px;border-radius:2.5px}

/* Time-of-day blocks */
#page-usage .us-slot-list{display:flex;flex-direction:column;gap:14px;margin-top:6px}
#page-usage .us-slot-row{display:grid;grid-template-columns:82px 1fr 48px;align-items:center;gap:12px;font-size:13px}
#page-usage .us-slot-label{color:#365366;white-space:nowrap}
#page-usage .us-slot-track{position:relative;height:11px;background:#edf3f7;border-radius:99px;overflow:visible}
#page-usage .us-slot-fill{height:100%;border-radius:99px;background:#2e66d4;transition:width .25s}
#page-usage .us-slot-peak{position:absolute;top:50%;transform:translate(-50%,-50%);background:#dff4ed;color:#0f6c53;border:1px solid #a8e2cf;font-size:11px;font-weight:700;padding:1px 8px;border-radius:99px;white-space:nowrap}
#page-usage .us-slot-val{text-align:right;font-weight:600;color:#18374b;white-space:nowrap}
#page-usage .us-slot-foot{margin-top:18px;padding-top:12px;border-top:1px solid #edf3f6;display:flex;align-items:center;gap:24px;font-size:13px;color:#547081;flex-wrap:wrap}
#page-usage .us-slot-foot b{color:#102a3c;font-size:14px;margin-left:4px}

/* Timeline + tooltip + history */
#page-usage .us-tip{position:absolute;pointer-events:none;background:#132b3cf0;color:#fff;font-size:12px;padding:7px 10px;border-radius:8px;white-space:nowrap;display:none;z-index:5;line-height:1.6;box-shadow:0 6px 20px #00000033}
#page-usage .us-cards-4{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px}
#page-usage .us-card{background:#fff;padding:14px 16px;border-radius:12px;border:1px solid #e2ebf0}
#page-usage .us-card-label{font-size:13px;color:#547081}
#page-usage .us-card strong{display:block;font-size:22px;margin:4px 0;color:#102a3c}
#page-usage .us-card small{color:#547081;font-size:12px;display:block}
#page-usage .us-table-wrap{background:#fff;border:1px solid #e2ebf0;border-radius:12px;overflow:auto}
#page-usage table{width:100%;border-collapse:collapse;font-size:13px}
#page-usage th,#page-usage td{padding:9px 11px;text-align:right;border-bottom:1px solid #edf3f6}
#page-usage th:first-child,#page-usage td:first-child{text-align:left}
#page-usage th{background:#f2f6f9;color:#3d596b;font-weight:600}
#page-usage tbody tr{cursor:pointer}
#page-usage tbody tr:hover{background:#f1f8f6}
#page-usage .us-canvas-tl{width:100%;height:74px;display:block}
#page-usage .us-canvas-hist{width:100%;height:240px;display:block;cursor:pointer}
#page-usage .us-foot{font-size:12.5px;color:#627b8c;line-height:1.65;padding:0 2px 12px}
@media (min-width:1700px){
 #page-usage .us-shell{max-width:1680px}
 #page-usage .us-kpi{padding:16px 20px}
 #page-usage .us-kpi-label{font-size:13.5px}
 #page-usage .us-kpi strong{font-size:28px}
 #page-usage .us-kpi small{font-size:13px}
 #page-usage .us-title{font-size:16px}
 #page-usage .us-canvas-tl{height:84px}
 #page-usage .us-canvas-hist{height:280px}
 #page-usage .us-hm-days{grid-template-rows:repeat(7,16px);gap:5px;line-height:16px}
 #page-usage .us-hm-grid{grid-template-rows:repeat(7,16px);gap:5px}
 #page-usage .us-hm-cell{width:16px;height:16px}
}
@media (max-width:960px){
 #page-usage .us-grid-2,#page-usage .us-grid-2b{grid-template-columns:1fr}
 #page-usage .us-cards-4,#page-usage .us-kpi-4{grid-template-columns:repeat(2,minmax(0,1fr))}
}
</style>
<div class="us-shell">
<header class="page-head">
 <div>
  <h1>使用监控</h1>
  <p class="page-sub" id="uState">正在读取前台软件记录…</p>
 </div>
 <div class="head-actions" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
  <input type="date" id="uDay" class="us-date">
  <div class="us-seg">
   <button type="button" id="uTabDay" class="active">当日概览</button>
   <button type="button" id="uTabHist">历史日统计</button>
  </div>
  <button class="btn" type="button" id="uOpenDir">数据目录</button>
  <button class="btn" type="button" id="uExport">导出 CSV</button>
 </div>
</header>

<div class="us-wrap" id="uViewDay">
 <div class="us-kpi-4" id="uWorkKpis"></div>
 <div class="us-grid-2">
  <div class="us-panel">
   <div class="us-title"><span>效率分类与专注度</span><small id="uIdleTag"></small></div>
   <div class="us-donut-row">
    <div class="us-donut-box">
     <svg id="uDonut" viewBox="0 0 160 160" width="154" height="154"></svg>
     <div class="us-donut-center"><strong id="uFocusPct">—</strong><span>科研专注</span></div>
    </div>
    <div class="us-cat-list" id="uCatList"></div>
   </div>
  </div>

  <div class="us-panel">
   <div class="us-title"><span>前台软件用时排行</span><small>点击软件可展开窗口标题 / 调整分类</small></div>
   <div class="us-app-list" id="uAppList"></div>
  </div>
 </div>

 <div class="us-panel">
  <div class="us-title">
   <span>活动时间轴</span>
   <small style="display:inline-flex;align-items:center;gap:10px;flex-wrap:wrap">
    <span><i class="us-dot" style="display:inline-block;background:#2e66d4;margin-right:4px"></i>科研</span>
    <span><i class="us-dot" style="display:inline-block;background:#1b9e77;margin-right:4px"></i>查阅</span>
    <span><i class="us-dot" style="display:inline-block;background:#d46a22;margin-right:4px"></i>社交</span>
    <span><i class="us-dot" style="display:inline-block;background:#94a3b8;margin-right:4px"></i>其他</span>
    <span style="color:#8da3b2">空白为离开/待机 · 悬停查看详情</span>
   </small>
  </div>
  <canvas id="uTimeline" class="us-canvas-tl"></canvas>
  <div id="uTip" class="us-tip"></div>
 </div>

 <div class="us-grid-2b">
  <div class="us-panel us-hm-wrap">
   <div class="us-title"><span>活跃与专注热力日历</span><small>近 16 周 · 点击任意日期切换查看</small></div>
   <div class="us-hm-months" id="uHmMonths"></div>
   <div class="us-hm-body">
    <div class="us-hm-days"><span>一</span><span></span><span>三</span><span></span><span>五</span><span></span><span></span></div>
    <div class="us-hm-grid" id="uHmGrid"></div>
   </div>
   <div class="us-hm-foot">
    <span id="uHmInfo">悬停方块查看当日活跃时长</span>
    <span class="us-hm-scale">少 <i style="background:#edf3f7"></i><i style="background:#c6ece0"></i><i style="background:#7fd4b9"></i><i style="background:#2ea982"></i><i style="background:#10574d"></i> 多</span>
   </div>
   <div id="uHmTip" class="us-tip"></div>
  </div>

  <div class="us-panel">
   <div class="us-title"><span>作息与高效时段</span><small id="uSlotSub">当日分布</small></div>
   <div class="us-slot-list" id="uSlotList"></div>
   <div class="us-slot-foot" id="uSlotFoot"></div>
  </div>
 </div>

 <div class="us-foot">
  每 5 秒记录一次当前前台窗口进程与标题；连续 3 分钟无键鼠操作或锁屏自动记为「离开 / 待机」，不计入软件活跃用时。数据统一保存在工作台数据目录 <code>power-monitor</code> 文件夹中，可在「设置」里随全部数据一键导出或还原。
 </div>
</div>

<div class="us-wrap" id="uViewHist" style="display:none">
 <div id="uHistNotice" style="display:none;background:#fff7e6;border:1px solid #f0d399;color:#7a5200;padding:8px 12px;border-radius:8px;font-size:13px"></div>
 <div class="us-cards-4" id="uHistCards"></div>
 <div class="us-panel">
  <div class="us-title"><span>每日活跃使用时长（小时）</span><small>点击柱子或表格行可查看该日详情</small></div>
  <canvas id="uHistChart" class="us-canvas-hist"></canvas>
 </div>
 <div class="us-table-wrap">
  <table>
   <thead><tr><th>日期</th><th>活跃时长</th><th>离开时长</th><th>最常用软件</th><th>该软件用时</th><th>软件数</th></tr></thead>
   <tbody id="uHistBody"></tbody>
  </table>
 </div>
</div>
</div>`;

const q=s=>root.querySelector(s),day=q('#uDay');
day.max=day.value=today();

let activeTab='day';
let currentRows=[];
let timelineSegs=[];
let timelineMeta=null;
let timelineHoverX=null;
let timelineHoverSeg=null;
let histBars=[];
let cachedSummary=[];
let lastSummaryAt=0;
const expandedApps=new Set();

const isPageVisible=()=>root.classList.contains('active');

function parseRows(text){
 const out=[];
 if(!text)return out;
 const lines=text.split('\n');
 for(let i=0;i<lines.length;i++){
  const l=lines[i].trim();
  if(!l)continue;
  const c1=l.indexOf(',');
  if(c1<=0)continue;
  const c2=l.indexOf(',',c1+1);
  if(c2<=0)continue;
  const c3=l.indexOf(',',c2+1);
  const t=+l.slice(0,c1);
  if(!Number.isFinite(t)||t<1700000000)continue;
  const app=l.slice(c1+1,c2).trim()||'unknown';
  const idle=l.slice(c2+1,c3>0?c3:l.length).trim()==='1'?1:0;
  const title=c3>0?l.slice(c3+1).trim():'';
  out.push({t,app,idle,title});
 }
 return out;
}

function fmtDur(sec){
 if(!Number.isFinite(sec)||sec<=0)return '0m';
 sec=Math.round(sec);
 if(sec<60)return sec+'s';
 const m=Math.floor(sec/60),s=sec%60;
 if(m<60)return (s>=30?m+1:m)+'m';
 const h=Math.floor(m/60),rm=m%60;
 return h+'h '+rm+'m';
}
function fmtDurCN(sec){
 if(!Number.isFinite(sec)||sec<=0)return '0 分钟';
 sec=Math.round(sec);
 if(sec<60)return sec+' 秒';
 const m=Math.floor(sec/60),s=sec%60;
 if(m<60)return (s>=30?m+1:m)+' 分钟';
 const h=Math.floor(m/60),rm=m%60;
 return h+' 小时 '+String(rm).padStart(2,'0')+' 分';
}
function fmtShort(sec){
 if(!Number.isFinite(sec)||sec<60)return sec>=5?Math.round(sec)+'s':'USAGE';
 const m=Math.round(sec/60),h=Math.floor(m/60),rm=m%60;
 return h>0?`${h}h${rm}m`:`${rm}m`;
}
const fmtClock=ts=>new Date(ts*1000).toTimeString().slice(0,5);

function analyzeDay(list){
 let activeSec=0,idleSec=0;
 let firstActiveT=0,lastActiveT=0;
 let workStartT=0,workEndT=0;
 const apps=new Map();
 const catSecs={research:0,browse:0,social:0,other:0};
 const slots={morning:0,afternoon:0,evening:0,night:0};
 const segs=[];

 for(let i=1;i<list.length;i++){
  const prev=list[i-1],cur=list[i];
  const dt=cur.t-prev.t;
  if(dt<=0||dt>15)continue;
  const isIdle=prev.idle===1||prev.app==='idle';
  if(isIdle){
   idleSec+=dt;
  }else{
   activeSec+=dt;
   if(!firstActiveT)firstActiveT=prev.t;
   lastActiveT=cur.t;
   const cat=getAppCategory(prev.app);
   catSecs[cat]+=dt;
   if(cat==='research'||cat==='browse'){
    if(!workStartT)workStartT=prev.t;
    workEndT=cur.t;
   }
   const hr=new Date(prev.t*1000).getHours();
   if(hr>=6&&hr<12)slots.morning+=dt;
   else if(hr>=12&&hr<18)slots.afternoon+=dt;
   else if(hr>=18&&hr<23)slots.evening+=dt;
   else slots.night+=dt;

   let info=apps.get(prev.app);
   if(!info){info={app:prev.app,sec:0,titles:new Map()};apps.set(prev.app,info);}
   info.sec+=dt;
   if(prev.title)info.titles.set(prev.title,(info.titles.get(prev.title)||0)+dt);
  }
  const segApp=isIdle?'idle':prev.app;
  const last=segs[segs.length-1];
  if(last&&last.app===segApp&&prev.t-last.end<=15){
   last.end=cur.t;
   if(prev.title&&!last.title)last.title=prev.title;
  }else{
   segs.push({start:prev.t,end:cur.t,app:segApp,title:prev.title});
  }
 }
 const ranking=[...apps.values()].sort((a,b)=>b.sec-a.sec);
 const workSec=catSecs.research+catSecs.browse;
 const moyuSec=catSecs.social+catSecs.other;
 return {activeSec,idleSec,workSec,moyuSec,firstActiveT,lastActiveT,workStartT,workEndT,ranking,catSecs,slots,segs};
}

function renderDonut(catSecs,activeSec){
 const svg=q('#uDonut');
 const r=58,cx=80,cy=80,circ=2*Math.PI*r;
 const focusPct=activeSec>0?Math.round((catSecs.research/activeSec)*100):0;
 q('#uFocusPct').textContent=activeSec>0?(focusPct+'%'):'—';

 if(activeSec<=0){
  svg.innerHTML=`<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#e9f0f4" stroke-width="20"/>`;
 }else{
  let offset=0;
  const arcs=[];
  const nonZero=CATS.filter(c=>catSecs[c.id]>0);
  const gap=nonZero.length>1?3:0;
  for(const c of nonZero){
   const frac=catSecs[c.id]/activeSec;
   const len=Math.max(2,frac*circ-gap);
   arcs.push(`<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${c.color}" stroke-width="20" stroke-dasharray="${len.toFixed(2)} ${(circ-len).toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}" transform="rotate(-90 ${cx} ${cy})"/>`);
   offset+=frac*circ;
  }
  svg.innerHTML=arcs.join('');
 }

 q('#uCatList').innerHTML=CATS.map(c=>{
  const sec=catSecs[c.id]||0;
  const pct=activeSec>0?Math.round((sec/activeSec)*100):0;
  return `<div class="us-cat-row">
   <div class="us-cat-left"><i class="us-dot" style="background:${c.color}"></i><span>${c.label}</span></div>
   <div class="us-cat-val">${fmtDur(sec)}<span>(${pct}%)</span></div>
  </div>`;
 }).join('');
}

function renderSlots(slots,summary){
 const defs=[
  {key:'morning',  label:'上午 06-12'},
  {key:'afternoon',label:'下午 12-18'},
  {key:'evening',  label:'晚间 18-23'},
  {key:'night',    label:'深夜 23-06'}
 ];
 let maxSec=0,peakKey=null;
 for(const d of defs){
  if(slots[d.key]>maxSec){maxSec=slots[d.key];peakKey=d.key;}
 }
 const scaleMax=Math.max(1800,maxSec);
 q('#uSlotList').innerHTML=defs.map(d=>{
  const sec=slots[d.key]||0;
  const pct=sec>0?Math.max(4,(sec/scaleMax)*100):0;
  const hrs=(sec/3600);
  const valStr=sec>=3600?hrs.toFixed(1)+'h':(sec>=60?Math.round(sec/60)+'m':'0h');
  const peakBadge=(d.key===peakKey&&sec>=300)?`<span class="us-slot-peak" style="left:${Math.min(82,Math.max(26,pct*0.65)).toFixed(0)}%">最高效</span>`:'';
  return `<div class="us-slot-row">
   <span class="us-slot-label">${d.label}</span>
   <div class="us-slot-track"><div class="us-slot-fill" style="width:${pct.toFixed(1)}%"></div>${peakBadge}</div>
   <span class="us-slot-val">${valStr}</span>
  </div>`;
 }).join('');

 const daysWithData=summary.filter(x=>(x.activeSec||0)>0);
 const avgSec=daysWithData.length?daysWithData.reduce((a,b)=>a+(b.activeSec||0),0)/daysWithData.length:0;
 // Compute consecutive streak ending today or yesterday
 const dateSet=new Set(daysWithData.map(x=>x.date));
 let streak=0;
 const cur=new Date(today()+'T12:00:00');
 for(let i=0;i<365;i++){
  const ds=new Date(cur.getTime()-i*86400000).toISOString().slice(0,10);
  if(dateSet.has(ds))streak++;
  else if(i===0)continue;
  else break;
 }
 q('#uSlotFoot').innerHTML=`
  <span>日均活跃<b>${avgSec>=3600?(avgSec/3600).toFixed(1)+' 小时':fmtDurCN(avgSec)}</b></span>
  <span>连续记录<b>${streak} 天</b></span>
 `;
}

function renderHeatmap(summary,selectedDate){
 const map=new Map(summary.map(x=>[x.date,x]));
 const end=new Date(today()+'T12:00:00');
 // Align end to Sunday of current week so columns are neat Mon-Sun weeks
 const endDow=(end.getDay()+6)%7; // Mon=0 .. Sun=6
 const weeks=16;
 const start=new Date(end.getTime()-(endDow+(weeks-1)*7)*86400000);

 const monthsEl=q('#uHmMonths');
 monthsEl.style.gridTemplateColumns=`repeat(${weeks}, 18px)`;
 let lastMonth=-1;
 const monthCells=[];
 for(let w=0;w<weeks;w++){
  const d0=new Date(start.getTime()+w*7*86400000);
  const m=d0.getMonth()+1;
  monthCells.push(`<span>${m!==lastMonth?(m+'月'):''}</span>`);
  lastMonth=m;
 }
 monthsEl.innerHTML=monthCells.join('');

 const colors=['#edf3f7','#c6ece0','#7fd4b9','#2ea982','#10574d'];
 const cells=[];
 const todayStr=today();
 for(let w=0;w<weeks;w++){
  for(let dow=0;dow<7;dow++){
   const dt=new Date(start.getTime()+(w*7+dow)*86400000);
   const ds=dt.toISOString().slice(0,10);
   if(ds>todayStr){
    cells.push('<div class="us-hm-cell empty"></div>');
    continue;
   }
   const info=map.get(ds);
   const sec=info?info.activeSec:0;
   const hrs=sec/3600;
   const lv=sec<=0?0:(hrs<1?1:(hrs<3?2:(hrs<6?3:4)));
   const sel=ds===selectedDate?' selected':'';
   cells.push(`<div class="us-hm-cell${sel}" data-day="${ds}" data-sec="${sec}" style="background:${colors[lv]}"></div>`);
  }
 }
 q('#uHmGrid').innerHTML=cells.join('');
}

function roundRectPath(ctx,x,y,w,h,r){
 r=Math.max(0,Math.min(r,w/2,h/2));
 ctx.beginPath();
 ctx.moveTo(x+r,y);
 ctx.arcTo(x+w,y,x+w,y+h,r);
 ctx.arcTo(x+w,y+h,x,y+h,r);
 ctx.arcTo(x,y+h,x,y,r);
 ctx.arcTo(x,y,x+w,y,r);
 ctx.closePath();
}

function drawTimeline(segs){
 const {ctx,w,h}=prepCanvas(q('#uTimeline'));
 timelineSegs=segs;
 if(!segs.length){
  timelineMeta=null;
  ctx.font='13.5px Microsoft YaHei';ctx.fillStyle='#78909f';ctx.textAlign='center';
  ctx.fillText('暂无活动时间轴数据',w/2,h/2);ctx.textAlign='start';
  return;
 }
 const start=segs[0].start,end=Math.max(start+60,segs[segs.length-1].end);
 const span=end-start;
 const padL=18,padR=18,plotW=w-padL-padR,barY=12,barH=Math.max(22,h-42);
 timelineMeta={start,end,span,padL,plotW,barY,barH};

 // Soft rounded track background (idle/away stays clean recessed track)
 ctx.save();
 roundRectPath(ctx,padL,barY,plotW,barH,9);
 ctx.fillStyle='#f0f4f8';
 ctx.fill();
 ctx.strokeStyle='#e3ebf1';
 ctx.lineWidth=1;
 ctx.stroke();
 ctx.clip();

 // Merge adjacent active segments of the same category visually for smooth pills
 const visualBlocks=[];
 for(const s of segs){
  if(s.app==='idle')continue;
  const cat=getAppCategory(s.app);
  const last=visualBlocks[visualBlocks.length-1];
  if(last&&last.cat===cat&&s.start-last.end<=20){
   last.end=s.end;
  }else{
   visualBlocks.push({start:s.start,end:s.end,cat});
  }
 }

 const gradPalette={
  research:['#4a82ef','#295ec9'],
  browse:  ['#2ec497','#178d6a'],
  social:  ['#ef8a43','#cf611b'],
  other:   ['#aebdc9','#8b9daa']
 };

 for(const b of visualBlocks){
  const x1=padL+(b.start-start)*plotW/span;
  const x2=padL+(b.end-start)*plotW/span;
  const bw=Math.max(3,x2-x1-1.2);
  const bx=x1+0.6;
  const cols=gradPalette[b.cat]||gradPalette.other;
  const g=ctx.createLinearGradient(0,barY,0,barY+barH);
  g.addColorStop(0,cols[0]);
  g.addColorStop(1,cols[1]);
  roundRectPath(ctx,bx,barY+2,bw,barH-4,Math.min(6,bw/2));
  ctx.fillStyle=g;
  ctx.fill();
 }

 // Hover highlight on active segment + soft vertical cursor
 if(timelineHoverX!==null&&timelineHoverX>=padL&&timelineHoverX<=padL+plotW){
  if(timelineHoverSeg&&timelineHoverSeg.app!=='idle'){
   const hx1=padL+(timelineHoverSeg.start-start)*plotW/span;
   const hx2=padL+(timelineHoverSeg.end-start)*plotW/span;
   const hbw=Math.max(4,hx2-hx1);
   roundRectPath(ctx,hx1,barY+2,hbw,barH-4,Math.min(6,hbw/2));
   ctx.fillStyle='rgba(255,255,255,0.22)';
   ctx.fill();
  }
  ctx.beginPath();
  ctx.strokeStyle='#18374b';
  ctx.lineWidth=1.5;
  ctx.moveTo(timelineHoverX,barY);
  ctx.lineTo(timelineHoverX,barY+barH);
  ctx.stroke();
 }
 ctx.restore();

 // Subtle tick marks + clean time labels
 ctx.font='12px Microsoft YaHei,sans-serif';
 ctx.textAlign='center';
 const ticks=Math.min(8,Math.max(4,Math.floor(plotW/150)));
 for(let i=0;i<=ticks;i++){
  const x=padL+plotW*i/ticks;
  ctx.beginPath();
  ctx.strokeStyle='#cbd9e2';
  ctx.lineWidth=1;
  ctx.moveTo(x,barY+barH+2);
  ctx.lineTo(x,barY+barH+6);
  ctx.stroke();
  ctx.fillStyle='#627b8c';
  ctx.fillText(fmtClock(start+span*i/ticks),x,h-7);
 }
 ctx.textAlign='start';
}

function drawHistChart(items){
 const {ctx,w,h}=prepCanvas(q('#uHistChart'));
 histBars=[];
 const asc=[...items].slice(0,21).reverse();
 if(!asc.length){
  ctx.font='14px Microsoft YaHei';ctx.fillStyle='#6b8291';ctx.textAlign='center';
  ctx.fillText('暂无历史记录',w/2,h/2);ctx.textAlign='start';
  return;
 }
 let maxHr=2;
 for(const it of asc)maxHr=Math.max(maxHr,(it.activeSec||0)/3600);
 maxHr=Math.ceil(maxHr*1.15);
 const padL=54,padR=18,topY=20,baseY=h-30,plotW=w-padL-padR,plotH=baseY-topY;

 ctx.font='12px Microsoft YaHei,sans-serif';ctx.fillStyle='#607789';
 for(let i=0;i<=4;i++){
  const y=baseY-i*(plotH/4);
  ctx.textAlign='right';ctx.fillText((maxHr*i/4).toFixed(1)+' h',padL-8,y+4);
  ctx.fillStyle='#e6eef3';ctx.fillRect(padL,y,plotW,1);ctx.fillStyle='#607789';
 }
 const slot=plotW/asc.length;
 const barW=Math.min(46,Math.max(14,slot*0.46));
 asc.forEach((it,idx)=>{
  const cx=padL+slot*(idx+0.5),bx=cx-barW/2;
  const hrs=(it.activeSec||0)/3600;
  const bh=hrs*plotH/maxHr;
  ctx.fillStyle='#2e66d4';ctx.fillRect(bx,baseY-bh,barW,bh);
  ctx.fillStyle='#18374b';ctx.font='12px sans-serif';ctx.textAlign='center';
  ctx.fillText(hrs.toFixed(1)+'h',cx,Math.max(13,baseY-bh-5));
  ctx.fillStyle='#607789';ctx.fillText(it.date.slice(5),cx,h-9);
  ctx.textAlign='start';
  histBars.push({x:bx,w:barW,date:it.date});
 });
}

async function loadSummary(force){
 if(!window.usageLog||typeof usageLog.summary!=='function')return cachedSummary;
 if(!force&&Date.now()-lastSummaryAt<15000&&cachedSummary.length)return cachedSummary;
 try{
  cachedSummary=await usageLog.summary(120);
  lastSummaryAt=Date.now();
 }catch{}
 return cachedSummary;
}

async function updateHistory(){
 const notice=q('#uHistNotice');
 let list=[];
 if(window.usageLog&&typeof usageLog.summary==='function'){
  try{list=await loadSummary(true);notice.style.display='none';}catch{}
 }else{
  notice.style.display='block';
  notice.textContent='当前主进程尚未重载使用监控接口，请重启一次科研工作台以查看完整历史统计。';
  return;
 }
 const totalSec=list.reduce((a,b)=>a+(b.activeSec||0),0);
 const avgSec=list.length?totalSec/list.length:0;
 const peak=list.reduce((b,it)=>(!b||(it.activeSec||0)>(b.activeSec||0))?it:b,null);

 q('#uHistCards').innerHTML=[
  `<div class="us-card"><div class="us-card-label">累计活跃时长</div><strong>${(totalSec/3600).toFixed(1)} 小时</strong><small>${fmtDurCN(totalSec)}</small></div>`,
  `<div class="us-card"><div class="us-card-label">日均使用时长</div><strong>${(avgSec/3600).toFixed(1)} 小时</strong><small>${fmtDurCN(avgSec)} / 天</small></div>`,
  `<div class="us-card"><div class="us-card-label">最高单日</div><strong>${peak?((peak.activeSec/3600).toFixed(1)+' 小时'):'—'}</strong><small>${peak?peak.date:'暂无记录'}</small></div>`,
  `<div class="us-card"><div class="us-card-label">已记录天数</div><strong>${list.length} 天</strong><small>每日自动按日期归档</small></div>`
 ].join('');

 drawHistChart(list);

 q('#uHistBody').innerHTML=list.length?list.map(it=>`<tr data-day="${it.date}">
  <td><b>${it.date}</b></td>
  <td><b>${fmtDurCN(it.activeSec)}</b></td>
  <td>${fmtDurCN(it.idleSec)}</td>
  <td>${it.topApp?esc(displayName(it.topApp)):'—'}</td>
  <td>${it.topSec?fmtDurCN(it.topSec):'—'}</td>
  <td>${it.appCount||0} 个</td>
 </tr>`).join(''):'<tr><td colspan="6" style="text-align:center;color:#6b8291;padding:18px">暂无历史记录</td></tr>';
}

async function update(forceSummary){
 if(!window.usageLog)return;
 const now=today();
 day.max=now;
 if(!day.value)day.value=now;

 try{
  const todayRaw=await usageLog.read(now,true);
  const todayRows=parseRows(todayRaw);
  const todayStats=analyzeDay(todayRows);
  if(badge)badge.textContent=fmtShort(todayStats.activeSec);

  if(!isPageVisible())return;
  if(activeTab==='hist'){await updateHistory();return;}

  const date=day.value||now;
  const list=date===now?todayRows:parseRows(await usageLog.read(date,true));
  if(date!==day.value)return;
  currentRows=list;
  const st=date===now?todayStats:analyzeDay(list);

  const end=list.at(-1),active=date===now;
  const live=end&&Date.now()/1000-end.t<20;
  if(end){
   const curName=end.idle===1||end.app==='idle'?'离开 / 待机':displayName(end.app);
   q('#uState').innerHTML=`<i class="us-live-dot${active&&live?'':' off'}"></i>${active?(live?'实时记录中':'采集中断'):'历史记录'} · ${active?'今日':'当日'}活跃 <b>${fmtDurCN(st.activeSec)}</b>${active&&live?` · 当前前台：${esc(curName)}`:''}`;
  }else{
   q('#uState').innerHTML='<i class="us-live-dot off"></i>当天暂无前台软件记录';
  }
  q('#uIdleTag').textContent=st.idleSec>0?('离开/待机 '+fmtDur(st.idleSec)):'';

  const workPct=st.activeSec>0?Math.round((st.workSec/st.activeSec)*100):0;
  const moyuPct=st.activeSec>0?Math.round((st.moyuSec/st.activeSec)*100):0;
  const spanSec=st.workStartT&&st.workEndT?Math.max(0,st.workEndT-st.workStartT):0;
  const workRange=st.workStartT?`${fmtClock(st.workStartT)} – ${fmtClock(st.workEndT)}`:'—';
  const onlineRange=st.firstActiveT?`${fmtClock(st.firstActiveT)} – ${fmtClock(st.lastActiveT)}`:'暂无记录';
  q('#uWorkKpis').innerHTML=[
   `<div class="us-kpi"><div class="us-kpi-label"><span>${active?'今日':'当日'}工作时长</span><span>${workPct}%</span></div><strong style="color:#2e66d4">${fmtDurCN(st.workSec)}</strong><small>核心科研 ${fmtDur(st.catSecs.research)} · 查阅 ${fmtDur(st.catSecs.browse)}</small></div>`,
   `<div class="us-kpi"><div class="us-kpi-label"><span>工作起止时间</span><span>${spanSec>0?'跨度 '+fmtDur(spanSec):''}</span></div><strong>${workRange}</strong><small>全天在线 ${onlineRange}</small></div>`,
   `<div class="us-kpi"><div class="us-kpi-label"><span>摸鱼 / 非工作</span><span>${moyuPct}%</span></div><strong style="color:#d46a22">${fmtDurCN(st.moyuSec)}</strong><small>社交 ${fmtDur(st.catSecs.social)} · 娱乐其他 ${fmtDur(st.catSecs.other)}</small></div>`,
   `<div class="us-kpi"><div class="us-kpi-label"><span>离开 / 待机</span><span>活跃 ${fmtDur(st.activeSec)}</span></div><strong style="color:#476478">${fmtDurCN(st.idleSec)}</strong><small>连续 ≥3 分钟无操作或锁屏</small></div>`
  ].join('');

  renderDonut(st.catSecs,st.activeSec);

  const listEl=q('#uAppList');
  if(!st.ranking.length){
   listEl.innerHTML='<div style="text-align:center;color:#78909f;padding:30px 10px">暂无前台软件用时记录（采集器每 5 秒记录一次，稍等片刻即可看到）</div>';
  }else{
   const maxSec=st.ranking[0].sec||1;
   listEl.innerHTML=st.ranking.map(item=>{
    const pct=st.activeSec>0?((item.sec/st.activeSec)*100):0;
    const width=Math.max(3,(item.sec/maxSec)*100);
    const catId=getAppCategory(item.app);
    const col=CAT_MAP[catId].color;
    const nice=displayName(item.app);
    const topTitles=[...item.titles.entries()].sort((a,b)=>b[1]-a[1]).slice(0,5);
    const titlesHtml=topTitles.length
     ?topTitles.map(([tt,sec])=>`<div class="us-title-row"><span title="${esc(tt)}">${esc(tt)}</span><span>${fmtDur(sec)}</span></div>`).join('')
     :'<div class="us-title-row"><span>无窗口标题记录</span><span></span></div>';
    const catPills=CATS.map(c=>`<button type="button" class="us-cat-pill${c.id===catId?' active':''}" data-set-app="${esc(item.app)}" data-set-cat="${c.id}" style="${c.id===catId?'background:'+c.color:''}">${c.label}</button>`).join('');
    const isOpen=expandedApps.has(item.app)?' open':'';
    return `<div class="us-app-item${isOpen}" data-app="${esc(item.app)}">
     <div class="us-app-row">
      <div class="us-app-name"><b title="${esc(nice)} (${esc(item.app)})">${esc(nice)}</b></div>
      <div class="us-bar-bg"><div class="us-bar-fill" style="width:${width.toFixed(1)}%;background:${col}"></div></div>
      <div class="us-app-time">${fmtDur(item.sec)}<small>(${pct.toFixed(1)}%)</small></div>
     </div>
     <div class="us-app-detail">
      <div class="us-cat-pick"><span>归类：</span>${catPills}</div>
      ${titlesHtml}
     </div>
    </div>`;
   }).join('');
  }

  drawTimeline(st.segs);

  const summary=await loadSummary(forceSummary);
  // Ensure today's live activeSec is fresh in heatmap & slot summary
  const merged=summary.map(x=>x.date===now?{...x,activeSec:todayStats.activeSec}:x);
  if(!merged.some(x=>x.date===now)&&todayStats.activeSec>0)merged.unshift({date:now,activeSec:todayStats.activeSec});
  q('#uSlotSub').textContent=active?'今日分布':(date+' 分布');
  renderHeatmap(merged,date);
  renderSlots(st.slots,merged);
 }catch{}
}

function setTab(tab){
 activeTab=tab;
 q('#uTabDay').classList.toggle('active',tab==='day');
 q('#uTabHist').classList.toggle('active',tab==='hist');
 q('#uViewDay').style.display=tab==='day'?'':'none';
 q('#uViewHist').style.display=tab==='hist'?'':'none';
 q('#uDay').style.display=tab==='day'?'':'none';
 q('#uExport').style.display=tab==='day'?'':'none';
 update(true);
}

q('#uTabDay').onclick=()=>setTab('day');
q('#uTabHist').onclick=()=>setTab('hist');

q('#uAppList').onclick=e=>{
 const pill=e.target.closest('button[data-set-app]');
 if(pill){
  e.stopPropagation();
  const app=pill.dataset.setApp.toLowerCase();
  const cat=pill.dataset.setCat;
  customCats[app]=cat;
  saveCustomCats();
  update(false);
  return;
 }
 const item=e.target.closest('.us-app-item[data-app]');
 if(!item)return;
 const app=item.dataset.app;
 if(expandedApps.has(app))expandedApps.delete(app);
 else expandedApps.add(app);
 item.classList.toggle('open');
};

// Heatmap click & hover
const hmGrid=q('#uHmGrid'),hmTip=q('#uHmTip');
hmGrid.onclick=e=>{
 const cell=e.target.closest('.us-hm-cell[data-day]');
 if(!cell)return;
 day.value=cell.dataset.day;
 update(false);
};
hmGrid.onmousemove=e=>{
 const cell=e.target.closest('.us-hm-cell[data-day]');
 if(!cell){hmTip.style.display='none';return;}
 const sec=+cell.dataset.sec||0;
 const ds=cell.dataset.day;
 q('#uHmInfo').textContent=`${ds} · 活跃 ${fmtDurCN(sec)}`;
 hmTip.innerHTML=`<b>${ds}</b><br>活跃时长：${fmtDurCN(sec)}`;
 hmTip.style.display='block';
 const wrapRect=q('.us-hm-wrap').getBoundingClientRect();
 hmTip.style.left=Math.min(wrapRect.width-150,Math.max(8,e.clientX-wrapRect.left+12))+'px';
 hmTip.style.top=Math.max(6,e.clientY-wrapRect.top-52)+'px';
};
hmGrid.onmouseleave=()=>{hmTip.style.display='none';};

q('#uOpenDir').onclick=async()=>{
 if(window.usageLog&&typeof usageLog.openDir==='function'){
  try{await usageLog.openDir();return;}catch{}
 }
};
q('#uExport').onclick=()=>{
 if(!currentRows.length)return;
 const header='timestamp,local_time,process,display_name,category,idle,title\n';
 const body=currentRows.map(r=>`${r.t},${new Date(r.t*1000).toLocaleString('sv-SE')},${r.app},${displayName(r.app)},${CAT_MAP[getAppCategory(r.app)].label},${r.idle},"${(r.title||'').replace(/"/g,'""')}"`).join('\n');
 const blob=new Blob(['\uFEFF'+header+body],{type:'text/csv;charset=utf-8'});
 const a=document.createElement('a');
 a.href=URL.createObjectURL(blob);
 a.download=`usage-${day.value||today()}.csv`;
 a.click();
 setTimeout(()=>URL.revokeObjectURL(a.href),1000);
};

// Timeline hover tooltip
const tlEl=q('#uTimeline'),tipEl=q('#uTip');
tlEl.onmousemove=e=>{
 if(!timelineMeta||!timelineSegs.length){tipEl.style.display='none';return;}
 const rect=tlEl.getBoundingClientRect();
 const mx=e.clientX-rect.left;
 if(mx<timelineMeta.padL||mx>timelineMeta.padL+timelineMeta.plotW){
  if(timelineHoverX!==null){timelineHoverX=null;timelineHoverSeg=null;drawTimeline(timelineSegs);}
  tipEl.style.display='none';return;
 }
 const targetT=timelineMeta.start+(mx-timelineMeta.padL)*timelineMeta.span/timelineMeta.plotW;
 const hit=timelineSegs.find(s=>targetT>=s.start&&targetT<=s.end);
 timelineHoverX=mx;timelineHoverSeg=hit||null;
 drawTimeline(timelineSegs);
 if(!hit){tipEl.style.display='none';return;}
 const catLabel=hit.app==='idle'?'离开 / 待机':CAT_MAP[getAppCategory(hit.app)].label;
 tipEl.innerHTML=`<b>${fmtClock(hit.start)} – ${fmtClock(hit.end)}</b>（${fmtDur(hit.end-hit.start)}）<br>${esc(displayName(hit.app))} · <span style="color:#a8d4f0">${catLabel}</span>${hit.title?'<br><span style="color:#cbdce8">'+esc(hit.title)+'</span>':''}`;
 tipEl.style.display='block';
 const left=Math.min(rect.width-210,Math.max(8,mx+12));
 const top=Math.max(4,e.clientY-rect.top-66);
 tipEl.style.left=left+'px';
 tipEl.style.top=top+'px';
};
tlEl.onmouseleave=()=>{
 if(timelineHoverX!==null){timelineHoverX=null;timelineHoverSeg=null;drawTimeline(timelineSegs);}
 tipEl.style.display='none';
};

q('#uHistChart').onclick=e=>{
 const rect=e.target.getBoundingClientRect();
 const mx=e.clientX-rect.left;
 const hit=histBars.find(b=>mx>=b.x-6&&mx<=b.x+b.w+6);
 if(hit){day.value=hit.date;setTab('day');}
};
q('#uHistBody').onclick=e=>{
 const tr=e.target.closest('tr[data-day]');
 if(tr){day.value=tr.dataset.day;setTab('day');}
};

let uResizeTimer=null;
window.addEventListener('resize',()=>{
 clearTimeout(uResizeTimer);
 uResizeTimer=setTimeout(()=>{
  if(!isPageVisible())return;
  if(activeTab==='hist')drawHistChart(cachedSummary);
  else drawTimeline(timelineSegs);
 },80);
});

day.onchange=()=>update(false);

window.UsageMonitor={render:()=>requestAnimationFrame(()=>update(true))};
update(true);
setInterval(()=>update(false),5000);
})();
