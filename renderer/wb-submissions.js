(()=>{
const root=document.getElementById('page-submissions');
const navBadge=document.getElementById('subNavBadge');
if(!root)return;

const STAGES=[
 {id:'drafting',       label:'筹备中',    bg:'#eef2f6', fg:'#4b6275', step:0},
 {id:'submitted',      label:'已投稿',    bg:'#e6f0ff', fg:'#2557c4', step:1},
 {id:'under_review',   label:'外审中',    bg:'#eae8ff', fg:'#5243c2', step:2},
 {id:'major_revision', label:'大修',      bg:'#fff1e0', fg:'#c45d10', step:3},
 {id:'minor_revision', label:'小修',      bg:'#e0f6ef', fg:'#0f7a5a', step:3},
 {id:'accepted',       label:'已录用',    bg:'#ddf5e8', fg:'#127848', step:4},
 {id:'rejected',       label:'拒稿/转投', bg:'#fdeaea', fg:'#c23838', step:-1}
];
const STAGE_MAP=Object.fromEntries(STAGES.map(s=>[s.id,s]));
const PIPE_STEPS=['筹备','已投稿','外审中','返修','录用'];

const ELSEVIER_STATUS={
 0:'Submitted to Journal',
 1:'Submitted to Journal',
 2:'With Editor',
 3:'Under Review',
 4:'Required Reviews Complete',
 5:'Decision in Process',
 6:'Revise',
 7:'Revision Submitted',
 8:'Completed',
 23:'Under Review'
};
function elsevierStatusText(code){
 return ELSEVIER_STATUS[Number(code)]||(`Status #${code}`);
}
function mapElsevierToStage(code,curStage){
 const n=Number(code);
 if(n===0||n===1||n===2)return curStage==='major_revision'||curStage==='minor_revision'?curStage:'submitted';
 if(n===3||n===4||n===23)return 'under_review';
 if(n===6)return curStage==='minor_revision'?'minor_revision':'major_revision';
 return curStage||'under_review';
}
function fmtTsDate(ts){
 if(!ts)return '';
 const ms=ts>1e12?ts:ts*1000;
 const d=new Date(ms);
 if(isNaN(d.getTime()))return '';
 return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,10);
}
function fmtTsTime(ts){
 if(!ts)return '—';
 const ms=ts>1e12?ts:ts*1000;
 const d=new Date(ms);
 return isNaN(d.getTime())?'—':d.toLocaleString('zh-CN',{hour12:false});
}
function extractUuid(raw){
 const m=String(raw||'').match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
 return m?m[0].toLowerCase():'';
}
function extractWechatUrl(raw){
 const m=String(raw||'').match(/https:\/\/webapps\.elsevier\.cn\/st-wechat\/[^\s"'<>]+/i);
 return m?m[0]:'';
}
function parseCnDate(s){
 const m=String(s||'').match(/(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})/);
 if(!m)return '';
 return `${m[1]}-${String(m[2]).padStart(2,'0')}-${String(m[3]).padStart(2,'0')}`;
}
function mapWechatStatusToStage(status,curStage){
 const s=String(status||'').toLowerCase();
 if(s.includes('accept'))return 'accepted';
 if(s.includes('reject'))return 'rejected';
 if(s.includes('major'))return 'major_revision';
 if(s.includes('minor'))return 'minor_revision';
 if(s.includes('revise')||s.includes('revision'))return curStage==='minor_revision'?'minor_revision':'major_revision';
 if(s.includes('review')||s.includes('decision')||s.includes('complete'))return 'under_review';
 if(s.includes('editor')||s.includes('submit'))return 'submitted';
 return curStage||'under_review';
}

const todayStr=()=>new Date(Date.now()-new Date().getTimezoneOffset()*60000).toISOString().slice(0,10);
const uid=()=>Math.random().toString(36).slice(2,10)+Date.now().toString(36).slice(-4);
const esc=s=>String(s||'').replace(/[&<>"']/g,m=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]));

function daysLeft(dateStr){
 if(!dateStr||!/^\d{4}-\d\d-\d\d$/.test(dateStr))return null;
 const target=new Date(dateStr+'T00:00:00').getTime();
 const now=new Date(todayStr()+'T00:00:00').getTime();
 return Math.round((target-now)/86400000);
}
function fmtCountdown(dateStr,stage){
 if(!dateStr||stage==='accepted'||stage==='rejected')return null;
 const d=daysLeft(dateStr);
 if(d===null)return null;
 if(d<0)return {text:`已逾期 ${-d} 天`,cls:'urgent'};
 if(d===0)return {text:'今天截止',cls:'urgent'};
 if(d<=7)return {text:`剩 ${d} 天`,cls:'urgent'};
 if(d<=21)return {text:`剩 ${d} 天`,cls:'warn'};
 return {text:`剩 ${d} 天`,cls:'ok'};
}

root.innerHTML=`<style>
#page-submissions .sb-shell{width:100%;max-width:1540px;margin:0 auto;display:flex;flex-direction:column;gap:14px}
#page-submissions .sb-kpis{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px}
#page-submissions .sb-kpi{background:#fff;border:1px solid #e2ebf0;border-radius:13px;padding:14px 17px;box-shadow:0 2px 10px #12283e06}
#page-submissions .sb-kpi-label{font-size:12.5px;color:#547081}
#page-submissions .sb-kpi strong{display:block;font-size:26px;line-height:1.25;margin:4px 0 2px;color:#102a3c}
#page-submissions .sb-kpi small{font-size:12px;color:#627b8c;display:block}
#page-submissions .sb-seg{display:inline-flex;background:#e4edf2;padding:3px;border-radius:9px;gap:2px;flex-wrap:wrap}
#page-submissions .sb-seg button{border:0;background:transparent;padding:5px 11px;border-radius:6px;font-weight:600;color:#4a6577;font-size:12.5px;cursor:pointer}
#page-submissions .sb-seg button.active{background:#fff;color:#10574d;box-shadow:0 1px 4px #12283e1f}
#page-submissions .sb-main{display:grid;grid-template-columns:minmax(290px,360px) minmax(0,1fr);gap:14px;align-items:start}
#page-submissions .sb-panel{background:#fff;border:1px solid #e2ebf0;border-radius:14px;padding:15px 17px;box-shadow:0 2px 10px #12283e06}
#page-submissions .sb-search{width:100%;border:1px solid #d5e1e8;border-radius:8px;padding:7px 10px;font:inherit;font-size:13px;margin-bottom:10px;box-sizing:border-box}
#page-submissions .sb-list{display:flex;flex-direction:column;gap:8px;max-height:calc(100vh - 300px);overflow:auto;padding-right:2px}
#page-submissions .sb-item{border:1px solid #e5eef3;border-radius:11px;padding:11px 13px;cursor:pointer;transition:all .15s;background:#fff}
#page-submissions .sb-item:hover{background:#f5faf9;border-color:#c6dce4}
#page-submissions .sb-item.active{background:#f0f6ff;border-color:#2e66d4;box-shadow:0 2px 10px #2e66d418}
#page-submissions .sb-item-title{font-weight:700;font-size:14px;color:#142f42;line-height:1.4;margin-bottom:5px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
#page-submissions .sb-meta{display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:12px;color:#547081}
#page-submissions .sb-badge{display:inline-flex;align-items:center;padding:2px 8px;border-radius:99px;font-size:11.5px;font-weight:700}
#page-submissions .sb-due{display:inline-flex;align-items:center;padding:1px 7px;border-radius:99px;font-size:11px;font-weight:700}
#page-submissions .sb-due.urgent{background:#fdeaea;color:#c23838}
#page-submissions .sb-due.warn{background:#fff4e2;color:#b8600b}
#page-submissions .sb-due.ok{background:#e7f4ef;color:#146c50}
#page-submissions .sb-mini-prog{height:5px;background:#edf3f7;border-radius:99px;overflow:hidden;margin-top:7px}
#page-submissions .sb-mini-prog i{display:block;height:100%;background:#1b9e77;border-radius:99px}

/* Detail pane */
#page-submissions .sb-detail-head{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;padding-bottom:12px;border-bottom:1px solid #edf3f6}
#page-submissions .sb-detail-title{font-size:18px;font-weight:700;color:#102a3c;margin:0 0 6px;line-height:1.4}
#page-submissions .sb-detail-actions{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
#page-submissions .sb-select{border:1px solid #cbd9df;border-radius:8px;padding:5px 9px;background:#fff;color:#18374b;font:inherit;font-size:13px;cursor:pointer}
#page-submissions .sb-pipe{display:grid;grid-template-columns:repeat(5,1fr);gap:6px;margin:12px 0 14px}
#page-submissions .sb-step{text-align:center;font-size:12px;color:#78909f;padding:6px 4px;border-radius:8px;background:#f2f6f9;font-weight:600}
#page-submissions .sb-step.done{background:#e2f4ee;color:#126e51}
#page-submissions .sb-step.cur{background:#2e66d4;color:#fff}
#page-submissions .sb-step.rej{background:#fdeaea;color:#c23838}
#page-submissions .sb-els-card{background:linear-gradient(135deg,#f5f9ff 0%,#f7fbfa 100%);border:1px solid #d5e4f5;border-radius:11px;padding:12px 14px;margin:0 0 14px}
#page-submissions .sb-els-top{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:10px}
#page-submissions .sb-els-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}
#page-submissions .sb-els-stat{background:#fff;border:1px solid #e1ebf4;border-radius:8px;padding:8px 10px}
#page-submissions .sb-els-stat span{display:block;font-size:11.5px;color:#5c7587}
#page-submissions .sb-els-stat b{display:block;font-size:17px;color:#102a3c;margin-top:2px}
#page-submissions .sb-els-pill{display:inline-flex;align-items:center;padding:1px 7px;border-radius:99px;font-size:11px;font-weight:600;background:#e8f2ff;color:#1f58c7}

/* Comments checklist */
#page-submissions .sb-bar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:12px 0 10px}
#page-submissions .sb-c-list{display:flex;flex-direction:column;gap:10px}
#page-submissions .sb-c-card{border:1px solid #e4edf2;border-radius:11px;padding:11px 13px;background:#fbfdfe}
#page-submissions .sb-c-card.done{opacity:0.68;background:#f6faf8}
#page-submissions .sb-c-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px}
#page-submissions .sb-c-head input[type=checkbox]{width:16px;height:16px;cursor:pointer;accent-color:#1b9e77}
#page-submissions .sb-c-text{font-size:13.5px;color:#18374b;line-height:1.6;margin:4px 0 8px;white-space:pre-wrap}
#page-submissions .sb-c-card.done .sb-c-text{text-decoration:line-through;color:#627b8c}
#page-submissions .sb-c-edit{display:grid;grid-template-columns:1fr 180px;gap:8px}
#page-submissions .sb-c-edit textarea,#page-submissions .sb-c-edit input{border:1px solid #d7e3ea;border-radius:7px;padding:6px 8px;font:inherit;font-size:12.5px;background:#fff;color:#18374b;box-sizing:border-box;width:100%}
#page-submissions .sb-c-edit textarea{resize:vertical;min-height:42px}
#page-submissions .sb-c-del{margin-left:auto;border:0;background:transparent;color:#8aa0ae;cursor:pointer;font-size:12px;padding:2px 6px;border-radius:5px}
#page-submissions .sb-c-del:hover{background:#fdeaea;color:#c23838}

/* Timeline */
#page-submissions .sb-tl{display:flex;flex-direction:column;gap:10px;margin-top:10px;padding-left:14px;border-left:2px solid #dbe7ee}
#page-submissions .sb-tl-item{position:relative;padding:8px 12px;background:#f7fafc;border-radius:9px;border:1px solid #e5eef3}
#page-submissions .sb-tl-item::before{content:'';position:absolute;left:-21px;top:14px;width:10px;height:10px;border-radius:50%;background:#2e66d4;border:2px solid #fff;box-shadow:0 0 0 1px #cbd9e2}

/* Dialog */
#sbDialog,#sbBatchDialog{margin:auto;width:min(620px,92vw);padding:22px 24px;border:0;border-radius:16px;background:#fff;color:#18374b;box-shadow:0 24px 80px #10243740;font:14px/1.6 Microsoft YaHei}
#sbDialog::backdrop,#sbBatchDialog::backdrop{background:#10243766}
.sb-form-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px 12px;margin:12px 0}
.sb-form-full{grid-column:1 / -1}
.sb-field label{display:block;font-size:12px;color:#547081;margin-bottom:3px;font-weight:600}
.sb-field input,.sb-field select,.sb-field textarea{width:100%;box-sizing:border-box;border:1px solid #cbd9df;border-radius:8px;padding:7px 9px;font:inherit;font-size:13.5px;color:#18374b;background:#fff}
.sb-field textarea{min-height:70px;resize:vertical}
.sb-dlg-foot{display:flex;justify-content:flex-end;gap:8px;margin-top:14px}

@media (min-width:1700px){
 #page-submissions .sb-shell{max-width:1660px}
 #page-submissions .sb-main{grid-template-columns:390px minmax(0,1fr)}
 #page-submissions .sb-kpi strong{font-size:30px}
}
@media (max-width:960px){
 #page-submissions .sb-kpis{grid-template-columns:repeat(2,minmax(0,1fr))}
 #page-submissions .sb-main{grid-template-columns:1fr}
 #page-submissions .sb-c-edit{grid-template-columns:1fr}
}
</style>

<div class="sb-shell">
 <header class="page-head">
  <div>
   <h1>投稿追踪</h1>
   <p class="page-sub" id="sbSub">管理论文投稿状态、返修倒计时与审稿人逐条回复</p>
  </div>
  <div class="head-actions" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
   <div class="sb-seg" id="sbFilterSeg">
    <button type="button" data-f="all" class="active">全部</button>
    <button type="button" data-f="active">在投/外审</button>
    <button type="button" data-f="revision">返修中</button>
    <button type="button" data-f="accepted">已录用</button>
    <button type="button" data-f="other">筹备/转投</button>
   </div>
   <button class="btn" type="button" id="sbSyncAllBtn" title="同步全部已绑定 Elsevier 链接的论文">↻ 同步 Elsevier</button>
   <button class="btn btn-primary" type="button" id="sbNewBtn">＋ 新建投稿</button>
  </div>
 </header>

 <div class="sb-kpis" id="sbKpis"></div>

 <div class="sb-main">
  <div class="sb-panel">
   <input type="text" id="sbSearch" class="sb-search" placeholder="搜索论文标题、期刊或稿号…">
   <div class="sb-list" id="sbList"></div>
  </div>
  <div class="sb-panel" id="sbDetail"></div>
 </div>
</div>

<dialog id="sbDialog">
 <b style="font-size:18px" id="sbDlgTitle">新建投稿记录</b>
 <form id="sbForm">
  <input type="hidden" id="sbEditId">
  <div class="sb-form-grid">
   <div class="sb-field sb-form-full">
    <label>Elsevier 追踪链接（支持微信版 webapps.elsevier.cn 链接 或 国际版 uuid 链接）</label>
    <div style="display:flex;gap:6px">
     <input id="fElsUuid" placeholder="粘贴 webapps.elsevier.cn/st-wechat/... 或 track.authorhub.elsevier.com/?uuid=...">
     <button class="btn" type="button" id="fElsFetchBtn" style="white-space:nowrap">自动读取</button>
    </div>
    <small id="fElsHint" style="font-size:11.5px;color:#547081;display:block;margin-top:3px"></small>
   </div>
   <div class="sb-field sb-form-full"><label>论文标题 *</label><input id="fTitle" required placeholder="例如：Hierarchical Hard Carbon Anodes for Sodium-Ion Batteries"></div>
   <div class="sb-field"><label>目标期刊 *</label><input id="fJournal" required placeholder="如 Nature Communications / Adv. Mater."></div>
   <div class="sb-field"><label>当前状态</label><select id="fStage"></select></div>
   <div class="sb-field"><label>稿号（Manuscript ID）</label><input id="fMsId" placeholder="如 NCOMMS-26-12345"></div>
   <div class="sb-field"><label>影响因子 / 分区</label><input id="fIf" placeholder="如 IF 14.7 · Q1"></div>
   <div class="sb-field"><label>投稿日期</label><input type="date" id="fSubDate"></div>
   <div class="sb-field"><label>返修 / 目标截止日期</label><input type="date" id="fDeadline"></div>
   <div class="sb-field"><label>投稿系统链接</label><input id="fUrl" placeholder="https://mts-ncomms.nature.com/..."></div>
   <div class="sb-field"><label>关联科研条目（可选）</label><select id="fPmLink"><option value="">不关联</option></select></div>
   <div class="sb-field sb-form-full"><label>备注</label><textarea id="fNotes" placeholder="编辑姓名、共同作者分工、转投备选期刊等…"></textarea></div>
  </div>
  <div class="sb-dlg-foot">
   <button class="btn" type="button" id="sbDlgCancel">取消</button>
   <button class="btn btn-primary" type="submit">保存</button>
  </div>
 </form>
</dialog>

<dialog id="sbBatchDialog">
 <b style="font-size:17px">批量导入审稿意见</b>
 <p style="font-size:12.5px;color:#547081;margin:4px 0 10px">粘贴审稿邮件正文，系统会按编号（1. / 2. / Comment 1）或空行自动拆分为逐条 Checklist。</p>
 <div class="sb-form-grid">
  <div class="sb-field"><label>审稿人</label><input id="bReviewer" value="Reviewer #1" placeholder="Reviewer #1 / Editor"></div>
  <div class="sb-field"><label>默认级别</label><select id="bSev"><option value="major">Major</option><option value="minor">Minor</option><option value="editor">Editor</option></select></div>
  <div class="sb-field sb-form-full"><label>审稿意见文本</label><textarea id="bText" style="min-height:170px" placeholder="1. The authors should clarify...&#10;&#10;2. Figure 3 lacks error bars..."></textarea></div>
 </div>
 <div class="sb-dlg-foot">
  <button class="btn" type="button" id="sbBatchCancel">取消</button>
  <button class="btn btn-primary" type="button" id="sbBatchOk">拆分并导入</button>
 </div>
</dialog>`;

const q=s=>root.querySelector(s);
const dlg=q('#sbDialog'),batchDlg=q('#sbBatchDialog');
q('#fStage').innerHTML=STAGES.map(s=>`<option value="${s.id}">${s.label}</option>`).join('');

let items=[];
let pmList=[];
let selectedId=null;
let filterMode='all';
let searchKey='';
let detailTab='comments';
let reviewerFilter='all';
let onlyUndone=false;

async function loadData(){
 try{
  items=await window.api.store.list('submissions');
 }catch{items=[];}
 try{
  pmList=await window.api.store.list('pmProjects');
 }catch{pmList=[];}
 items.sort((a,b)=>{
  const pa=(a.stage==='major_revision'||a.stage==='minor_revision')?0:(a.stage==='under_review'||a.stage==='submitted'?1:2);
  const pb=(b.stage==='major_revision'||b.stage==='minor_revision')?0:(b.stage==='under_review'||b.stage==='submitted'?1:2);
  if(pa!==pb)return pa-pb;
  return String(b.updatedAt||b.createdAt||'').localeCompare(String(a.updatedAt||a.createdAt||''));
 });
 updateNavBadge();
}

function updateNavBadge(){
 if(!navBadge)return;
 const rev=items.filter(x=>x.stage==='major_revision'||x.stage==='minor_revision').length;
 const act=items.filter(x=>x.stage==='submitted'||x.stage==='under_review').length;
 if(rev>0)navBadge.textContent=`返修 ${rev}`;
 else if(act>0)navBadge.textContent=`在投 ${act}`;
 else if(items.length>0)navBadge.textContent=`${items.length} 篇`;
 else navBadge.textContent='PAPER';
}

function filterItems(){
 return items.filter(it=>{
  if(filterMode==='active'&&!(it.stage==='submitted'||it.stage==='under_review'))return false;
  if(filterMode==='revision'&&!(it.stage==='major_revision'||it.stage==='minor_revision'))return false;
  if(filterMode==='accepted'&&it.stage!=='accepted')return false;
  if(filterMode==='other'&&!(it.stage==='drafting'||it.stage==='rejected'))return false;
  if(searchKey){
   const hay=(it.title+' '+it.journal+' '+(it.manuscriptId||'')).toLowerCase();
   if(!hay.includes(searchKey))return false;
  }
  return true;
 });
}

function renderKpis(){
 const activeCnt=items.filter(x=>x.stage==='submitted'||x.stage==='under_review').length;
 const revItems=items.filter(x=>x.stage==='major_revision'||x.stage==='minor_revision');
 const accCnt=items.filter(x=>x.stage==='accepted').length;
 let totalC=0,doneC=0;
 for(const it of items){
  for(const c of (it.comments||[])){totalC++;if(c.done)doneC++;}
 }
 let nearestDue=null;
 for(const it of revItems){
  const d=daysLeft(it.deadline);
  if(d!==null&&(nearestDue===null||d<nearestDue))nearestDue=d;
 }
 const dueHint=nearestDue===null?'暂无返修截止日':(nearestDue<0?`最近已逾期 ${-nearestDue} 天`:(nearestDue===0?'今天截止！':`最近截止剩 ${nearestDue} 天`));
 const pct=totalC?Math.round((doneC/totalC)*100):0;

 q('#sbSub').textContent=`共追踪 ${items.length} 篇论文 · 在投/外审 ${activeCnt} 篇 · 返修中 ${revItems.length} 篇 · 已录用 ${accCnt} 篇`;
 q('#sbKpis').innerHTML=[
  `<div class="sb-kpi"><div class="sb-kpi-label">在投 / 外审中</div><strong style="color:#2e66d4">${activeCnt} 篇</strong><small>持续跟进期刊审稿进度</small></div>`,
  `<div class="sb-kpi"><div class="sb-kpi-label">待返修</div><strong style="color:${nearestDue!==null&&nearestDue<=7?'#c23838':'#c45d10'}">${revItems.length} 篇</strong><small>${dueHint}</small></div>`,
  `<div class="sb-kpi"><div class="sb-kpi-label">已录用 / 发表</div><strong style="color:#127848">${accCnt} 篇</strong><small>累计录用成果</small></div>`,
  `<div class="sb-kpi"><div class="sb-kpi-label">审稿意见进度</div><strong>${doneC} / ${totalC}</strong><small>${totalC?('总完成度 '+pct+'%'):'添加审稿意见后自动统计'}</small></div>`
 ].join('');
}

function renderList(){
 const list=filterItems();
 if(!selectedId&&list.length)selectedId=list[0].id;
 if(selectedId&&!items.some(x=>x.id===selectedId))selectedId=list[0]?.id||null;

 const el=q('#sbList');
 if(!list.length){
  el.innerHTML='<div style="text-align:center;color:#78909f;padding:36px 12px;font-size:13px">暂无匹配的投稿记录<br><br>点击右上角「＋ 新建投稿」开始追踪</div>';
  return;
 }
 el.innerHTML=list.map(it=>{
  const st=STAGE_MAP[it.stage]||STAGES[0];
  const due=fmtCountdown(it.deadline,it.stage);
  const cs=it.comments||[];
  const done=cs.filter(c=>c.done).length;
  const prog=cs.length?`<div class="sb-mini-prog"><i style="width:${Math.round(done/cs.length*100)}%"></i></div>`:'';
  const rs=it.elsevierData?.ReviewSummary;
  const elsTag=rs?`<span class="sb-els-pill" title="Elsevier 实时审稿：完成/接受 (邀请)">审稿 ${esc(rs.ReviewsCompleted??'0')}/${esc(rs.ReviewInvitationsAccepted??'0')} (邀${esc(rs.ReviewInvitationsSent??'0')})</span>`:'';
  return `<div class="sb-item${it.id===selectedId?' active':''}" data-id="${it.id}">
   <div class="sb-item-title">${esc(it.title)}</div>
   <div class="sb-meta">
    <span class="sb-badge" style="background:${st.bg};color:${st.fg}">${st.label}</span>
    <span><b>${esc(it.journal)}</b></span>
    ${it.impactFactor?`<span>${esc(it.impactFactor)}</span>`:''}
    ${elsTag}
    ${due?`<span class="sb-due ${due.cls}">${due.text}</span>`:''}
    ${cs.length?`<span style="margin-left:auto">意见 ${done}/${cs.length}</span>`:''}
   </div>
   ${prog}
  </div>`;
 }).join('');
}

function renderDetail(){
 const box=q('#sbDetail');
 const it=items.find(x=>x.id===selectedId);
 if(!it){
  box.innerHTML='<div style="text-align:center;color:#78909f;padding:70px 20px">选择左侧一篇论文查看详情，或点击「＋ 新建投稿」添加你的第一篇在投论文。</div>';
  return;
 }
 const st=STAGE_MAP[it.stage]||STAGES[0];
 const due=fmtCountdown(it.deadline,it.stage);
 const cs=it.comments||[];
 const doneCnt=cs.filter(c=>c.done).length;
 const reviewers=[...new Set(cs.map(c=>c.reviewer||'Reviewer #1'))];
 if(reviewerFilter!=='all'&&!reviewers.includes(reviewerFilter))reviewerFilter='all';

 const pipeHtml=PIPE_STEPS.map((label,idx)=>{
  let cls='sb-step';
  if(it.stage==='rejected')cls+=idx===0?' done':(idx===1?' rej':'');
  else if(idx<st.step)cls+=' done';
  else if(idx===st.step)cls+=' cur';
  return `<div class="${cls}">${label}</div>`;
 }).join('');

 let elsCardHtml='';
 if(it.elsevierUuid||it.elsevierWechatUrl){
  const isWx=!it.elsevierUuid&&!!it.elsevierWechatUrl;
  const ed=it.elsevierData||{};
  const rs=ed.ReviewSummary||{};
  const statusTxt=ed.StatusText||(ed.Status!==undefined?elsevierStatusText(ed.Status):'待首次同步');
  const revNo=ed.LatestRevisionNumber!==undefined?`轮次 R${ed.LatestRevisionNumber} · `:'';
  const updTxt=ed.UpdatedText||(ed.LastUpdated?fmtTsTime(ed.LastUpdated):'—');
  elsCardHtml=`<div class="sb-els-card">
   <div class="sb-els-top">
    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
     <b style="font-size:13.5px;color:#17479e">${isWx?'Elsevier 微信版追踪':'Elsevier 实时追踪'}</b>
     <span class="sb-els-pill">${esc(statusTxt)}</span>
     <span style="font-size:12px;color:#547081">${revNo}官方更新：${esc(updTxt)}</span>
    </div>
    <div style="display:flex;gap:6px">
     <button class="btn" type="button" id="sbSyncOneBtn" style="padding:3px 10px;font-size:12px">${isWx?'↻ 打开验证并同步':'↻ 立即同步'}</button>
     <button class="btn" type="button" id="sbOpenElsBtn" style="padding:3px 10px;font-size:12px">追踪页 ↗</button>
    </div>
   </div>
   <div class="sb-els-grid">
    <div class="sb-els-stat"><span>发出评审邀请</span><b style="color:#2e66d4">${esc(rs.ReviewInvitationsSent??'—')}</b></div>
    <div class="sb-els-stat"><span>接受评审邀请</span><b style="color:#1b9e77">${esc(rs.ReviewInvitationsAccepted??'—')}</b></div>
    <div class="sb-els-stat"><span>评审完成</span><b style="color:#c45d10">${esc(rs.ReviewsCompleted??'—')}</b></div>
    <div class="sb-els-stat"><span>上次本地同步</span><b style="font-size:13px;line-height:22px;color:#4a6577">${it.elsevierSyncedAt?new Date(it.elsevierSyncedAt).toLocaleTimeString('zh-CN',{hour12:false}):'未同步'}</b></div>
   </div>
  </div>`;
 }

 let bodyHtml='';
 if(detailTab==='comments'){
  const shown=cs.filter(c=>{
   if(reviewerFilter!=='all'&&(c.reviewer||'Reviewer #1')!==reviewerFilter)return false;
   if(onlyUndone&&c.done)return false;
   return true;
  });
  const revBtns=['all',...reviewers].map(r=>`<button type="button" data-rf="${esc(r)}" class="${reviewerFilter===r?'active':''}">${r==='all'?'全部 ('+cs.length+')':esc(r)}</button>`).join('');
  bodyHtml=`
   <div class="sb-bar">
    <div class="sb-seg" id="sbRevSeg">${revBtns}</div>
    <label style="font-size:12.5px;color:#547081;display:inline-flex;align-items:center;gap:4px;cursor:pointer"><input type="checkbox" id="sbOnlyUndone" ${onlyUndone?'checked':''}> 仅看未完成</label>
    <div style="margin-left:auto;display:flex;gap:6px;flex-wrap:wrap">
     <button class="btn" type="button" id="sbAddOneC">＋ 单条意见</button>
     <button class="btn" type="button" id="sbBatchC">批量粘贴导入</button>
     <button class="btn" type="button" id="sbExportMd">导出 Rebuttal (.md)</button>
    </div>
   </div>
   <div id="sbQuickAdd" style="display:none;background:#f4f8fb;border:1px solid #d9e6ee;border-radius:10px;padding:11px;margin-bottom:10px">
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:7px">
     <input id="qcRev" value="${reviewerFilter!=='all'?esc(reviewerFilter):'Reviewer #1'}" placeholder="Reviewer #1 / Editor" style="width:140px;border:1px solid #cbd9df;border-radius:7px;padding:5px 8px;font:inherit;font-size:13px">
     <select id="qcSev" class="sb-select"><option value="major">Major</option><option value="minor">Minor</option><option value="editor">Editor</option></select>
     <input id="qcLoc" placeholder="涉及章节/图表（可选）" style="flex:1;min-width:140px;border:1px solid #cbd9df;border-radius:7px;padding:5px 8px;font:inherit;font-size:13px">
    </div>
    <textarea id="qcText" placeholder="输入审稿人意见原文…" style="width:100%;box-sizing:border-box;min-height:60px;border:1px solid #cbd9df;border-radius:7px;padding:7px 9px;font:inherit;font-size:13px"></textarea>
    <div style="display:flex;justify-content:flex-end;gap:6px;margin-top:7px">
     <button class="btn" type="button" id="qcCancel">取消</button>
     <button class="btn btn-primary" type="button" id="qcSave">添加到 Checklist</button>
    </div>
   </div>
   <div class="sb-c-list" id="sbCList">
    ${shown.length?shown.map((c,i)=>{
     const sevColor=c.severity==='major'?'#fdeaea;color:#c23838':(c.severity==='editor'?'#eae8ff;color:#5243c2':'#e6f0ff;color:#2557c4');
     return `<div class="sb-c-card${c.done?' done':''}" data-cid="${c.id}">
      <div class="sb-c-head">
       <input type="checkbox" class="sb-c-chk" ${c.done?'checked':''}>
       <b style="font-size:13px;color:#18374b">${esc(c.reviewer||'Reviewer #1')}</b>
       <span class="sb-badge" style="background:${sevColor}">${(c.severity||'major').toUpperCase()}</span>
       <span style="font-size:12px;color:#78909f">#${i+1}</span>
       <button type="button" class="sb-c-del" title="删除此条">删除</button>
      </div>
      <div class="sb-c-text">${esc(c.comment)}</div>
      <div class="sb-c-edit">
       <textarea class="sb-c-resp" placeholder="填写回复要点 / 补实验结论（失焦自动保存）…">${esc(c.response||'')}</textarea>
       <input class="sb-c-loc" value="${esc(c.location||'')}" placeholder="修改位置，如 Fig. 3 / Sec 2.1">
      </div>
     </div>`;
    }).join(''):'<div style="text-align:center;color:#78909f;padding:34px 10px;font-size:13px">暂无审稿意见，点击上方「＋ 单条意见」或「批量粘贴导入」即可建立逐条回复清单。</div>'}
   </div>`;
 }else if(detailTab==='timeline'){
  const hist=[...(it.history||[])].sort((a,b)=>String(b.date||'').localeCompare(String(a.date||'')));
  bodyHtml=`
   <div class="sb-bar">
    <input type="date" id="tlDate" value="${todayStr()}" class="sb-select">
    <select id="tlStage" class="sb-select">${STAGES.map(s=>`<option value="${s.id}" ${s.id===it.stage?'selected':''}>${s.label}</option>`).join('')}</select>
    <input id="tlJournal" value="${esc(it.journal)}" placeholder="期刊名（转投可改）" style="width:180px;border:1px solid #cbd9df;border-radius:8px;padding:5px 8px;font:inherit;font-size:13px">
    <input id="tlNote" placeholder="事件备注，如：一审大修返回 / 转投新刊…" style="flex:1;min-width:160px;border:1px solid #cbd9df;border-radius:8px;padding:5px 8px;font:inherit;font-size:13px">
    <button class="btn btn-primary" type="button" id="tlAddBtn">＋ 记录节点</button>
   </div>
   <div class="sb-tl">
    ${hist.length?hist.map(h=>{
     const hs=STAGE_MAP[h.stage]||STAGES[0];
     return `<div class="sb-tl-item">
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
       <b>${esc(h.date||'')}</b>
       <span class="sb-badge" style="background:${hs.bg};color:${hs.fg}">${hs.label}</span>
       ${h.journal?`<span style="font-size:13px;color:#274457">${esc(h.journal)}</span>`:''}
       <button type="button" class="sb-c-del sb-tl-del" data-hid="${h.id}">删除</button>
      </div>
      ${h.note?`<div style="font-size:13px;color:#4a6577;margin-top:4px">${esc(h.note)}</div>`:''}
     </div>`;
    }).join(''):'<div style="color:#78909f;font-size:13px;padding:18px 0">暂无状态变更记录</div>'}
   </div>`;
 }else{
  const linkedPm=pmList.find(p=>p.id===it.linkedPmId);
  bodyHtml=`
   <div style="display:flex;flex-direction:column;gap:12px;margin-top:10px">
    <div style="font-size:13px;color:#4a6577">
     <b>关联科研条目：</b>${linkedPm?`<button type="button" class="btn" id="sbJumpPm" style="padding:3px 10px;font-size:12.5px">打开「${esc(linkedPm.title||linkedPm.name||'条目')}」→</button>`:'未关联（可在「编辑信息」中绑定）'}
    </div>
    <div style="font-size:13px;color:#4a6577">
     <b>投稿系统链接：</b>${it.portalUrl?`<a href="javascript:void(0)" id="sbOpenUrl2" style="color:#2e66d4">${esc(it.portalUrl)}</a>`:'未填写'}
    </div>
    <div class="sb-field">
     <label>论文备注（失焦自动保存）</label>
     <textarea id="sbNotesLive" style="min-height:130px">${esc(it.notes||'')}</textarea>
    </div>
   </div>`;
 }

 box.innerHTML=`
  <div class="sb-detail-head">
   <div style="min-width:0;flex:1">
    <div class="sb-detail-title">${esc(it.title)}</div>
    <div class="sb-meta">
     <span class="sb-badge" style="background:${st.bg};color:${st.fg}">${st.label}</span>
     <span><b>${esc(it.journal)}</b></span>
     ${it.impactFactor?`<span>${esc(it.impactFactor)}</span>`:''}
     ${it.manuscriptId?`<span>稿号：<code>${esc(it.manuscriptId)}</code></span>`:''}
     ${it.submittedAt?`<span>投稿：${esc(it.submittedAt)}</span>`:''}
     ${it.deadline?`<span>截止：${esc(it.deadline)}</span>`:''}
     ${due?`<span class="sb-due ${due.cls}">${due.text}</span>`:''}
    </div>
   </div>
   <div class="sb-detail-actions">
    <select id="sbQuickStage" class="sb-select" title="快速变更当前状态">${STAGES.map(s=>`<option value="${s.id}" ${s.id===it.stage?'selected':''}>${s.label}</option>`).join('')}</select>
    ${it.portalUrl?`<button class="btn" type="button" id="sbOpenPortal">投稿系统 ↗</button>`:''}
    <button class="btn" type="button" id="sbEditBtn">编辑信息</button>
    <button class="btn" type="button" id="sbDelBtn" style="color:#c23838">删除</button>
   </div>
  </div>
  <div class="sb-pipe">${pipeHtml}</div>
  ${elsCardHtml}
  <div class="sb-seg" id="sbDetailTabs">
   <button type="button" data-dt="comments" class="${detailTab==='comments'?'active':''}">审稿意见 (${doneCnt}/${cs.length})</button>
   <button type="button" data-dt="timeline" class="${detailTab==='timeline'?'active':''}">投稿时间线 (${(it.history||[]).length})</button>
   <button type="button" data-dt="notes" class="${detailTab==='notes'?'active':''}">关联与备注</button>
  </div>
  ${bodyHtml}`;

 bindDetailEvents(it);
}

async function saveItem(it,patch){
 const updated=await window.api.store.update('submissions',it.id,patch);
 const idx=items.findIndex(x=>x.id===it.id);
 if(idx>=0&&updated)items[idx]=updated;
 updateNavBadge();
 renderKpis();
 renderList();
}

function bindDetailEvents(it){
 const qs=q('#sbQuickStage');
 if(qs)qs.onchange=async()=>{
  const nextStage=qs.value;
  const hist=[...(it.history||[]),{id:uid(),date:todayStr(),stage:nextStage,journal:it.journal,note:`状态更新为「${STAGE_MAP[nextStage].label}」`}];
  await saveItem(it,{stage:nextStage,history:hist});
  renderDetail();
 };
 const openUrl=()=>{if(it.portalUrl)window.api.shell.openExternal(it.portalUrl);};
 const op=q('#sbOpenPortal');if(op)op.onclick=openUrl;
 const op2=q('#sbOpenUrl2');if(op2)op2.onclick=openUrl;

 const eb=q('#sbEditBtn');if(eb)eb.onclick=()=>openEditDialog(it);
 const s1=q('#sbSyncOneBtn');if(s1)s1.onclick=async()=>{
  s1.disabled=true;s1.textContent='同步中…';
  if(it.elsevierUuid)await syncElsevierOne(it,true);
  else if(it.elsevierWechatUrl)await syncWechatOne(it);
  renderDetail();
 };
 const oe=q('#sbOpenElsBtn');if(oe)oe.onclick=()=>{
  const u=it.elsevierUuid?`https://track.authorhub.elsevier.com/?uuid=${it.elsevierUuid}`:it.elsevierWechatUrl;
  if(u)window.api.shell.openExternal(u);
 };
 const db=q('#sbDelBtn');if(db)db.onclick=async()=>{
  if(!confirm(`确定删除投稿记录「${it.title}」吗？`))return;
  await window.api.store.remove('submissions',it.id);
  items=items.filter(x=>x.id!==it.id);
  selectedId=items[0]?.id||null;
  updateNavBadge();renderKpis();renderList();renderDetail();
 };
 q('#sbDetailTabs').onclick=e=>{
  const b=e.target.closest('button[data-dt]');
  if(!b)return;
  detailTab=b.dataset.dt;
  renderDetail();
 };

 if(detailTab==='comments'){
  const rseg=q('#sbRevSeg');
  if(rseg)rseg.onclick=e=>{
   const b=e.target.closest('button[data-rf]');
   if(!b)return;
   reviewerFilter=b.dataset.rf;
   renderDetail();
  };
  const ou=q('#sbOnlyUndone');
  if(ou)ou.onchange=()=>{onlyUndone=ou.checked;renderDetail();};

  const addBtn=q('#sbAddOneC'),qa=q('#sbQuickAdd');
  if(addBtn)addBtn.onclick=()=>{qa.style.display=qa.style.display==='none'?'block':'none';if(qa.style.display==='block')q('#qcText').focus();};
  const qcCancel=q('#qcCancel');if(qcCancel)qcCancel.onclick=()=>{qa.style.display='none';};
  const qcSave=q('#qcSave');if(qcSave)qcSave.onclick=async()=>{
   const text=q('#qcText').value.trim();
   if(!text)return;
   const next=[...(it.comments||[]),{
    id:uid(),
    reviewer:q('#qcRev').value.trim()||'Reviewer #1',
    severity:q('#qcSev').value,
    comment:text,
    response:'',
    location:q('#qcLoc').value.trim(),
    done:false
   }];
   await saveItem(it,{comments:next});
   renderDetail();
  };

  const batchBtn=q('#sbBatchC');
  if(batchBtn)batchBtn.onclick=()=>{
   q('#bText').value='';
   batchDlg.showModal();
  };

  const expBtn=q('#sbExportMd');
  if(expBtn)expBtn.onclick=()=>exportRebuttalMd(it);

  const clist=q('#sbCList');
  if(clist){
   clist.onchange=async e=>{
    const card=e.target.closest('.sb-c-card');
    if(!card)return;
    const cid=card.dataset.cid;
    const next=(it.comments||[]).map(c=>{
     if(c.id!==cid)return c;
     if(e.target.classList.contains('sb-c-chk'))return {...c,done:e.target.checked};
     if(e.target.classList.contains('sb-c-resp'))return {...c,response:e.target.value};
     if(e.target.classList.contains('sb-c-loc'))return {...c,location:e.target.value};
     return c;
    });
    await saveItem(it,{comments:next});
    if(e.target.classList.contains('sb-c-chk'))renderDetail();
   };
   clist.onclick=async e=>{
    if(!e.target.classList.contains('sb-c-del'))return;
    const card=e.target.closest('.sb-c-card');
    if(!card)return;
    const next=(it.comments||[]).filter(c=>c.id!==card.dataset.cid);
    await saveItem(it,{comments:next});
    renderDetail();
   };
  }
 }else if(detailTab==='timeline'){
  const addTl=q('#tlAddBtn');
  if(addTl)addTl.onclick=async()=>{
   const stage=q('#tlStage').value;
   const journal=q('#tlJournal').value.trim()||it.journal;
   const note=q('#tlNote').value.trim();
   const date=q('#tlDate').value||todayStr();
   const hist=[...(it.history||[]),{id:uid(),date,stage,journal,note}];
   await saveItem(it,{stage,journal,history:hist});
   renderDetail();
  };
  root.querySelectorAll('.sb-tl-del').forEach(b=>{
   b.onclick=async()=>{
    const hist=(it.history||[]).filter(h=>h.id!==b.dataset.hid);
    await saveItem(it,{history:hist});
    renderDetail();
   };
  });
 }else{
  const nl=q('#sbNotesLive');
  if(nl)nl.onchange=()=>saveItem(it,{notes:nl.value});
  const jp=q('#sbJumpPm');
  if(jp)jp.onclick=()=>{if(window.App&&typeof App.navigate==='function')App.navigate('pm');};
 }
}

function exportRebuttalMd(it){
 const cs=it.comments||[];
 const byRev=new Map();
 for(const c of cs){
  const r=c.reviewer||'Reviewer #1';
  if(!byRev.has(r))byRev.set(r,[]);
  byRev.get(r).push(c);
 }
 let md=`# Point-by-Point Response\n\n`;
 md+=`- **Manuscript**: ${it.title}\n`;
 md+=`- **Journal**: ${it.journal}${it.manuscriptId?` (${it.manuscriptId})`:''}\n`;
 md+=`- **Date**: ${todayStr()}\n\n---\n\n`;
 for(const [rev,list] of byRev.entries()){
  md+=`## ${rev}\n\n`;
  list.forEach((c,i)=>{
   md+=`### Comment ${i+1} (${(c.severity||'major').toUpperCase()})\n\n`;
   md+=`> ${c.comment.replace(/\n/g,'\n> ')}\n\n`;
   md+=`**Response:** ${c.response||'*(Pending)*'}\n\n`;
   if(c.location)md+=`**Revised location:** ${c.location}\n\n`;
   md+=`---\n\n`;
  });
 }
 const blob=new Blob(['\uFEFF'+md],{type:'text/markdown;charset=utf-8'});
 const a=document.createElement('a');
 a.href=URL.createObjectURL(blob);
 a.download=`Rebuttal-${(it.manuscriptId||it.journal||'manuscript').replace(/[^\w\u4e00-\u9fa5-]+/g,'_')}.md`;
 a.click();
 setTimeout(()=>URL.revokeObjectURL(a.href),1000);
}

let pendingElsData=null;
function openEditDialog(it){
 pendingElsData=it?(it.elsevierData||null):null;
 q('#fPmLink').innerHTML='<option value="">不关联</option>'+pmList.map(p=>`<option value="${p.id}">${esc(p.title||p.name||p.id)}</option>`).join('');
 q('#sbDlgTitle').textContent=it?'编辑投稿信息':'新建投稿记录';
 q('#sbEditId').value=it?it.id:'';
 q('#fElsUuid').value=it?(it.elsevierUuid?`https://track.authorhub.elsevier.com/?uuid=${it.elsevierUuid}`:(it.elsevierWechatUrl||'')):'';
 q('#fElsHint').textContent='';
 q('#fTitle').value=it?it.title:'';
 q('#fJournal').value=it?it.journal:'';
 q('#fStage').value=it?it.stage:'submitted';
 q('#fMsId').value=it?(it.manuscriptId||''):'';
 q('#fIf').value=it?(it.impactFactor||''):'';
 q('#fSubDate').value=it?(it.submittedAt||''):todayStr();
 q('#fDeadline').value=it?(it.deadline||''):'';
 q('#fUrl').value=it?(it.portalUrl||''):'';
 q('#fPmLink').value=it?(it.linkedPmId||''):'';
 q('#fNotes').value=it?(it.notes||''):'';
 dlg.showModal();
}

q('#fElsFetchBtn').onclick=async()=>{
 const raw=q('#fElsUuid').value.trim();
 const hint=q('#fElsHint');
 if(!window.elsevierTracker){hint.textContent='请先重启工作台以启用 Elsevier 追踪接口';return;}
 if(!raw){hint.textContent='请先粘贴 Elsevier 微信追踪链接或国际版 UUID 链接';return;}
 const wxUrl=extractWechatUrl(raw);
 if(wxUrl){
  if(typeof window.elsevierTracker.openWechat!=='function'){hint.textContent='请重启工作台以启用微信追踪页同步';return;}
  hint.textContent='正在打开 Elsevier 微信追踪页，完成人机验证后将自动回填…';
  const res=await window.elsevierTracker.openWechat(wxUrl);
  if(!res||!res.ok){hint.textContent=(res&&res.error)||'未能读取页面';return;}
  const d=res.data;
  pendingElsData={
   StatusText:d.status,
   UpdatedText:d.updated,
   ReviewSummary:{
    ReviewsCompleted:d.completed||'—',
    ReviewInvitationsAccepted:d.accepted||'—',
    ReviewInvitationsSent:d.invited||'—'
   }
  };
  if(d.title&&!q('#fTitle').value.trim())q('#fTitle').value=d.title;
  if(d.journal&&!q('#fJournal').value.trim())q('#fJournal').value=d.journal;
  if(d.manuscriptId&&!q('#fMsId').value.trim())q('#fMsId').value=d.manuscriptId;
  const subDate=parseCnDate(d.submitted);
  if(subDate)q('#fSubDate').value=subDate;
  if(d.status)q('#fStage').value=mapWechatStatusToStage(d.status,q('#fStage').value);
  if(!q('#fUrl').value.trim())q('#fUrl').value=wxUrl;
  hint.textContent=`已读取：${d.status} · 邀请 ${d.invited||'—'} / 接受 ${d.accepted||'—'} / 完成 ${d.completed||'—'}`;
  return;
 }
 hint.textContent='正在向 Elsevier 查询最新状态…';
 const res=await window.elsevierTracker.fetch(raw);
 if(!res||!res.ok){hint.textContent=(res&&res.error)||'读取失败';return;}
 const d=res.data;
 pendingElsData=d;
 if(d.ManuscriptTitle&&!q('#fTitle').value.trim())q('#fTitle').value=d.ManuscriptTitle;
 if(d.JournalName&&!q('#fJournal').value.trim())q('#fJournal').value=d.JournalName;
 if(d.PubdNumber&&!q('#fMsId').value.trim())q('#fMsId').value=d.PubdNumber;
 if(d.SubmissionDate)q('#fSubDate').value=fmtTsDate(d.SubmissionDate);
 if(d.Status!==undefined)q('#fStage').value=mapElsevierToStage(d.Status,q('#fStage').value);
 if(!q('#fUrl').value.trim())q('#fUrl').value=`https://track.authorhub.elsevier.com/?uuid=${res.uuid}`;
 const rs=d.ReviewSummary||{};
 hint.textContent=`已读取：${elsevierStatusText(d.Status)} · 邀请 ${rs.ReviewInvitationsSent??'0'} / 接受 ${rs.ReviewInvitationsAccepted??'0'} / 完成 ${rs.ReviewsCompleted??'0'}`;
};

async function syncWechatOne(it){
 if(!it||!it.elsevierWechatUrl||!window.elsevierTracker?.openWechat)return false;
 const res=await window.elsevierTracker.openWechat(it.elsevierWechatUrl);
 if(!res||!res.ok){
  if(window.App?.toast)App.toast((res&&res.error)||'未能同步微信追踪页','error');
  return false;
 }
 const d=res.data;
 const oldD=it.elsevierData||{};
 const oldRs=oldD.ReviewSummary||{};
 const newData={
  StatusText:d.status,
  UpdatedText:d.updated,
  ReviewSummary:{
   ReviewsCompleted:d.completed||'—',
   ReviewInvitationsAccepted:d.accepted||'—',
   ReviewInvitationsSent:d.invited||'—'
  }
 };
 const changed=(oldD.StatusText!==d.status)
  ||(oldD.UpdatedText!==d.updated)
  ||(String(oldRs.ReviewsCompleted??'')!==String(d.completed||''))
  ||(String(oldRs.ReviewInvitationsAccepted??'')!==String(d.accepted||''))
  ||(String(oldRs.ReviewInvitationsSent??'')!==String(d.invited||''));
 const nextStage=mapWechatStatusToStage(d.status,it.stage);
 const patch={
  elsevierData:newData,
  elsevierSyncedAt:new Date().toISOString(),
  stage:nextStage
 };
 if(d.manuscriptId&&!it.manuscriptId)patch.manuscriptId=d.manuscriptId;
 if(changed){
  const summary=`Elsevier 微信追踪更新：${d.status}（${d.updated||todayStr()}）· 邀请 ${d.invited||'—'} / 接受 ${d.accepted||'—'} / 完成 ${d.completed||'—'}`;
  patch.history=[...(it.history||[]),{id:uid(),date:todayStr(),stage:nextStage,journal:it.journal,note:summary}];
  if(window.App?.toast)App.toast(`「${it.journal}」${summary}`,'ok',6000);
 }else if(window.App?.toast){
  App.toast(`「${it.journal}」已是最新：${d.status}（完成 ${d.completed||'—'} / 接受 ${d.accepted||'—'}）`,'ok');
 }
 await saveItem(it,patch);
 return changed;
}

async function syncElsevierOne(it,interactive){
 if(!it||!it.elsevierUuid||!window.elsevierTracker)return false;
 const res=await window.elsevierTracker.fetch(it.elsevierUuid);
 if(!res||!res.ok){
  if(interactive&&window.App?.toast)App.toast((res&&res.error)||'Elsevier 同步失败','error');
  return false;
 }
 const d=res.data;
 const oldD=it.elsevierData||{};
 const oldRs=oldD.ReviewSummary||{};
 const newRs=d.ReviewSummary||{};
 const changed=(oldD.Status!==d.Status)
  ||(oldD.LatestRevisionNumber!==d.LatestRevisionNumber)
  ||(String(oldRs.ReviewsCompleted??'')!==String(newRs.ReviewsCompleted??''))
  ||(String(oldRs.ReviewInvitationsAccepted??'')!==String(newRs.ReviewInvitationsAccepted??''))
  ||(String(oldRs.ReviewInvitationsSent??'')!==String(newRs.ReviewInvitationsSent??''));

 const nextStage=d.Status!==undefined?mapElsevierToStage(d.Status,it.stage):it.stage;
 const patch={
  elsevierData:d,
  elsevierSyncedAt:new Date().toISOString(),
  stage:nextStage
 };
 if(d.PubdNumber&&!it.manuscriptId)patch.manuscriptId=d.PubdNumber;
 if(changed){
  const summary=`Elsevier 自动更新：${elsevierStatusText(d.Status)}（R${d.LatestRevisionNumber??0}）· 邀请 ${newRs.ReviewInvitationsSent??'0'} / 接受 ${newRs.ReviewInvitationsAccepted??'0'} / 完成 ${newRs.ReviewsCompleted??'0'}`;
  patch.history=[...(it.history||[]),{id:uid(),date:todayStr(),stage:nextStage,journal:it.journal,note:summary}];
  if(window.App?.toast)App.toast(`「${it.journal}」${summary}`,'ok',6000);
 }else if(interactive&&window.App?.toast){
  App.toast(`「${it.journal}」已是最新：${elsevierStatusText(d.Status)}（完成 ${newRs.ReviewsCompleted??0} / 接受 ${newRs.ReviewInvitationsAccepted??0}）`,'ok');
 }
 await saveItem(it,patch);
 return changed;
}

async function syncElsevierAll(interactive){
 const tracked=items.filter(x=>x.elsevierUuid);
 if(!tracked.length){
  if(interactive&&window.App?.toast)App.toast('还没有绑定 Elsevier 追踪链接的论文，可在新建或编辑论文时填入','info');
  return;
 }
 let updated=0;
 for(const it of tracked){
  if(await syncElsevierOne(it,false))updated++;
 }
 if(interactive&&window.App?.toast){
  App.toast(`已同步 ${tracked.length} 篇 Elsevier 论文${updated?`，发现 ${updated} 篇状态更新`:'，暂无新变动'}`,'ok');
 }
 if(root.classList.contains('active'))renderDetail();
}

q('#sbSyncAllBtn').onclick=async()=>{
 const b=q('#sbSyncAllBtn');
 b.disabled=true;b.textContent='同步中…';
 try{await syncElsevierAll(true);}finally{b.disabled=false;b.textContent='↻ 同步 Elsevier';}
};

q('#sbNewBtn').onclick=()=>openEditDialog(null);
q('#sbDlgCancel').onclick=()=>dlg.close();
q('#sbForm').onsubmit=async e=>{
 e.preventDefault();
 const editId=q('#sbEditId').value;
 const elsUuid=extractUuid(q('#fElsUuid').value);
 const elsWxUrl=extractWechatUrl(q('#fElsUuid').value);
 const payload={
  title:q('#fTitle').value.trim(),
  journal:q('#fJournal').value.trim(),
  stage:q('#fStage').value,
  manuscriptId:q('#fMsId').value.trim(),
  impactFactor:q('#fIf').value.trim(),
  submittedAt:q('#fSubDate').value,
  deadline:q('#fDeadline').value,
  portalUrl:q('#fUrl').value.trim()||(elsUuid?`https://track.authorhub.elsevier.com/?uuid=${elsUuid}`:(elsWxUrl||'')),
  linkedPmId:q('#fPmLink').value,
  notes:q('#fNotes').value.trim(),
  elsevierUuid:elsUuid,
  elsevierWechatUrl:elsWxUrl,
  ...(pendingElsData?{elsevierData:pendingElsData,elsevierSyncedAt:new Date().toISOString()}:{})
 };
 if(editId){
  const cur=items.find(x=>x.id===editId);
  const patch={...payload};
  if(cur&&cur.stage!==payload.stage){
   patch.history=[...(cur.history||[]),{id:uid(),date:todayStr(),stage:payload.stage,journal:payload.journal,note:`状态更新为「${STAGE_MAP[payload.stage].label}」`}];
  }
  await saveItem(cur,patch);
 }else{
  const created=await window.api.store.create('submissions',{
   ...payload,
   history:[{id:uid(),date:payload.submittedAt||todayStr(),stage:payload.stage,journal:payload.journal,note:'创建投稿记录'}],
   comments:[]
  });
  items.unshift(created);
  selectedId=created.id;
 }
 dlg.close();
 updateNavBadge();renderKpis();renderList();renderDetail();
};

q('#sbBatchCancel').onclick=()=>batchDlg.close();
q('#sbBatchOk').onclick=async()=>{
 const it=items.find(x=>x.id===selectedId);
 if(!it){batchDlg.close();return;}
 const raw=q('#bText').value.trim();
 if(!raw){batchDlg.close();return;}
 const rev=q('#bReviewer').value.trim()||'Reviewer #1';
 const sev=q('#bSev').value;
 // Split by numbered items (e.g. "1.", "2)", "Comment 1:") or blank lines
 let parts=raw.split(/\n(?=\s*(?:\d+[\.\)）、]|Comment\s*\d+|Q\d+[\.\:：]|Major\s*\d+|Minor\s*\d+))/i).map(s=>s.trim()).filter(Boolean);
 if(parts.length<=1)parts=raw.split(/\n\s*\n+/).map(s=>s.trim()).filter(Boolean);
 const added=parts.map(text=>({
  id:uid(),reviewer:rev,severity:sev,comment:text,response:'',location:'',done:false
 }));
 await saveItem(it,{comments:[...(it.comments||[]),...added]});
 batchDlg.close();
 renderDetail();
};

q('#sbFilterSeg').onclick=e=>{
 const b=e.target.closest('button[data-f]');
 if(!b)return;
 filterMode=b.dataset.f;
 q('#sbFilterSeg').querySelectorAll('button').forEach(x=>x.classList.toggle('active',x===b));
 renderList();renderDetail();
};
q('#sbSearch').oninput=e=>{
 searchKey=e.target.value.trim().toLowerCase();
 renderList();renderDetail();
};
q('#sbList').onclick=e=>{
 const card=e.target.closest('.sb-item[data-id]');
 if(!card)return;
 selectedId=card.dataset.id;
 reviewerFilter='all';
 renderList();renderDetail();
};

async function render(){
 await loadData();
 renderKpis();
 renderList();
 renderDetail();
}

window.Submissions={render};
// Update sidebar badge on startup & auto-poll Elsevier every 30 min
loadData().then(()=>syncElsevierAll(false));
setInterval(()=>syncElsevierAll(false),30*60*1000);
})();
