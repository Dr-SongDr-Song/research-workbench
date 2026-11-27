'use strict';

/* ============ 项目管理 ============ */

const Projects = {
  activeId: null,
  tasks: [],
  graphChart: null,
  scanRun: 0,
  saving: false,
  milestoneStatuses: { todo: '待开始', doing: '进行中', blocked: '受阻', done: '已完成' },

  async render() {
    const [projects, tasks] = await Promise.all([
      window.api.store.list('projects'),
      window.api.store.list('tasks')
    ]);
    App.state.projects = projects;
    this.tasks = tasks;
    if (!this.current()) this.activeId = this.sorted(projects)[0]?.id || null;
    this.renderSelection();
  },

  current() { return App.state.projects.find((project) => project.id === this.activeId); },
  milestones(project) { return project?.milestones || []; },
  assets(project) { return project?.assets || []; },
  relatedTasks() { return this.tasks.filter((task) => task.projectId === this.activeId); },

  sorted(projects) {
    return [...projects].sort((a, b) =>
      Number(a.status === 'done') - Number(b.status === 'done') ||
      (a.dueDate || '9999').localeCompare(b.dueDate || '9999') ||
      (b.createdAt || '').localeCompare(a.createdAt || '')
    );
  },

  next(project) {
    const steps = this.milestones(project);
    return steps.find((step) => step.status === 'doing') || steps.find((step) => step.status !== 'done');
  },

  renderSelection() {
    this.scanRun += 1;
    if (this.graphChart) this.graphChart.dispose();
    this.graphChart = null;
    const folder = document.getElementById('projectFolder');
    folder.open = false;
    document.getElementById('projectScan').classList.add('hidden');
    document.getElementById('projectTree').replaceChildren();
    document.getElementById('filePreview').replaceChildren();
    this.renderCards();
    this.renderDetail();
    if (this.current() && App.state.activePage === 'projects') localStorage.setItem('research-workbench.last-project', this.activeId);
    document.getElementById('rpFileFilter').value = '';
    document.getElementById('rpNoteText').value = '';
    ProjectWorkflow.refresh(this.current());
  },

  renderCards() {
    const box = document.getElementById('projectCards');
    const projects = this.sorted(App.state.projects);
    box.innerHTML = projects.length ? projects.map((p) => {
      const selected = p.id === this.activeId;
      const type = ProjectTemplates[p.type]?.name || '自定义';
      return `<button class="rp-project-button" type="button" data-id="${App.esc(p.id)}" aria-current="${selected}">
        <strong>${App.esc(p.name)}</strong>
        <span>${type} · ${p.status === 'done' ? '已交付' : App.esc(p.dueDate || '未设截止日')}</span>
      </button>`;
    }).join('') : '<p class="rp-empty">还没有科研项目。可以从写论文、做 PPT 或写基金模板开始。</p>';
  },

  renderDetail() {
    const p = this.current();
    document.getElementById('projectDetail').classList.toggle('hidden', !p);
    if (!p) return;
    const steps = this.milestones(p);
    const completed = steps.filter((step) => step.status === 'done').length;
    const blocked = steps.filter((step) => step.status === 'blocked').length;
    const next = this.next(p);
    const status = p.status === 'done' ? '已交付' : '进行中';
    const late = p.status !== 'done' && p.dueDate && p.dueDate < App.todayStr();
    document.getElementById('projectOverview').innerHTML = `<section class="rp-overview">
      <header class="rp-section-head">
        <div><p class="rp-eyebrow">${ProjectTemplates[p.type]?.name || '自定义'} / ${status}</p>
        <h2>${App.esc(p.name)}</h2></div>
        <div class="rp-folder-actions">
          ${p.status === 'done' ? '<button class="btn" type="button" data-project-action="achievement">登记为成果</button>' : ''}
          <button class="btn" type="button" data-project-action="edit">编辑项目</button>
        </div>
      </header>
      <p class="rp-goal">${App.esc(p.description || '可在「编辑项目」中填写交付目标。')}</p>
      <div class="rp-metrics">
        <div><span>最终截止日</span><strong class="${late ? 'rp-late' : ''}">${App.esc(p.dueDate || '未设置')}</strong></div>
        <div><span>里程碑进度</span><strong>${steps.length ? `${completed} / ${steps.length}` : '尚未安排'}${blocked ? ` · ${blocked} 项受阻` : ''}</strong></div>
        <div><span>${next?.status === 'blocked' ? '当前卡点' : '下一步'}</span><strong>${p.status === 'done' ? '已交付' : App.esc(next?.name || (steps.length ? '检查最终交付' : '添加首个里程碑'))}</strong></div>
      </div>
    </section>`;
    this.renderMilestones(steps);
    this.renderTasks();
    this.renderAssets(p);
    ProjectWorkflow.renderRecords(p);
    document.getElementById('projectFolder').classList.toggle('hidden', !p.path);
    document.getElementById('pdPath').textContent = p.path || '';
  },

  renderMilestones(steps) {
    document.getElementById('projectMilestones').innerHTML = steps.length
      ? `<ol class="rp-milestones">${steps.map((step, index) => {
        const late = step.status !== 'done' && step.dueDate && step.dueDate < App.todayStr();
        const tasks = this.relatedTasks().filter((task) => task.milestoneId === step.id);
        const done = tasks.filter((task) => task.status === 'done').length;
        return `<li class="rp-step">
          <span class="rp-step-index">${String(index + 1).padStart(2, '0')}</span>
          <div class="rp-step-text"><strong>${App.esc(step.name)}</strong>
            ${step.criterion ? `<p>${App.esc(step.criterion)}</p>` : ''}
            ${step.note ? `<p class="rp-step-note">${step.status === 'blocked' ? '卡点' : '备注'} · ${App.esc(step.note)}</p>` : ''}
            ${tasks.length ? `<p>待办 ${done} / ${tasks.length}${done === tasks.length && step.status !== 'done' ? ' · 可以核对完成标准' : ''}</p>` : ''}
          </div>
          <div class="rp-step-meta">
            <span class="rp-status rp-${App.esc(step.status)}">${this.milestoneStatuses[step.status] || '待开始'}</span>
            <span class="${late ? 'rp-late' : 'rp-muted'}">${App.esc(step.dueDate || '未设日期')}</span>
          </div>
          <div class="rp-step-actions"><button class="btn" type="button" data-step-id="${App.esc(step.id)}">编辑</button>
          <button class="btn" type="button" data-step-task="${App.esc(step.id)}">＋ 待办</button></div>
        </li>`;
      }).join('')}</ol>`
      : '<p class="rp-empty">添加里程碑，或在「编辑项目」里选择一个模板。</p>';
  },

  renderTasks() {
    const tasks = this.relatedTasks().sort((a, b) =>
      Number(a.status === 'done') - Number(b.status === 'done') ||
      (a.dueDate || '9999').localeCompare(b.dueDate || '9999')
    );
    const steps = new Map(this.milestones(this.current()).map((step) => [step.id, step.name]));
    document.getElementById('projectTasks').innerHTML = tasks.length
      ? `<ul class="rp-rows">${tasks.map((task) => `<li class="rp-file-row">
        <button type="button" class="rp-row-button" data-project-task="${App.esc(task.id)}">
          <strong>${App.esc(task.title)}</strong>
          <span>${this.milestoneStatuses[task.status] || '待开始'}${task.dueDate ? ` · ${App.esc(task.dueDate)}` : ''}${steps.has(task.milestoneId) ? ` · ${App.esc(steps.get(task.milestoneId))}` : ''}</span>
        </button>
        ${task.status !== 'done' ? `<button type="button" class="btn" data-project-focus="${App.esc(task.id)}">专注</button>` : ''}
        <button type="button" class="btn" data-project-toggle="${App.esc(task.id)}">${task.status === 'todo' ? '开始' : task.status === 'doing' ? '完成' : '重开'}</button>
        </li>`).join('')}</ul>`
      : '<p class="rp-empty">在这里新建待办，或到原有待办中选择所属项目。</p>';
  },

  renderAssets(project) {
    const assets = [...this.assets(project)].reverse().sort((a, b) =>
      Number(!!b.final) - Number(!!a.final) || Number(!!b.sourceRelative) - Number(!!a.sourceRelative));
    document.getElementById('projectAssets').innerHTML = assets.length
      ? `<ul class="rp-rows">${assets.map((asset) => `<li class="rp-asset-row">
        <button type="button" class="rp-row-button" data-open-asset="${App.esc(asset.id)}" title="${App.esc(asset.original || asset.path)}">
          <strong>${App.esc(asset.name)}</strong><span>${asset.final ? '最终交付 · ' : ''}${asset.snapshot ? '阶段副本 · ' : asset.sourceRelative ? '常用文件 · ' : '文件引用 · '}${App.esc(asset.date || '')}</span>
          ${asset.note ? `<span>${App.esc(asset.note)}</span>` : ''}
        </button>
        <button type="button" class="btn" data-final-asset="${App.esc(asset.id)}">${asset.final ? '取消最终' : '标为最终'}</button>
        <button type="button" class="btn" data-remove-asset="${App.esc(asset.id)}" aria-label="移除 ${App.esc(asset.name)} 的文件记录">移除</button>
      </li>`).join('')}</ul>`
      : '<p class="rp-empty">保存审阅版、定稿或已提交版的文件位置。</p>';
  },

  async scanFolder() {
    const p = this.current();
    if (!p?.path) return;
    const run = ++this.scanRun;
    const tree = document.getElementById('projectTree');
    document.getElementById('projectScan').classList.remove('hidden');
    tree.textContent = '正在扫描目录…';
    document.getElementById('filePreview').replaceChildren();
    if (this.graphChart) this.graphChart.dispose();
    this.graphChart = null;
    try {
      const scan = await window.api.fs.scanTree(p.path, 6);
      if (run !== this.scanRun) return;
      if (!scan.ok) throw new Error(scan.error);
      this.renderTree(scan.tree, 0);
      const graph = await window.api.fs.buildGraph(p.path);
      if (run === this.scanRun && graph.ok) this.renderGraph(graph.graph);
    } catch (error) {
      if (run === this.scanRun) tree.textContent = `扫描失败：${error.message}`;
    }
  },

  renderTree(node, depth, collapsedSet = new Set()) {
    const box = document.getElementById('projectTree');
    const lines = [];
    const walk = (n, d) => {
      if (d > 0 && collapsedSet.has(n.path)) return;
      const indent = '&nbsp;'.repeat(d * 3);
      if (n.type === 'dir') {
        lines.push(`<div class="tr-line"><span class="tr-indent">${indent}</span><span class="tr-dir" data-path="${App.esc(n.path)}">[DIR] ${App.esc(n.name)}</span></div>`);
        if (n.children) n.children.forEach((c) => walk(c, d + 1));
      } else {
        lines.push(`<div class="tr-line"><span class="tr-indent">${indent}</span><span class="tr-file" data-path="${App.esc(n.path)}">[FILE] ${App.esc(n.name)}</span></div>`);
      }
    };
    walk(node, 0);
    box.innerHTML = lines.join('');
  },

  renderGraph(graph) {
    const { nodes = [], links = [] } = graph || {};
    const el = document.getElementById('projectGraph');
    if (this.graphChart) this.graphChart.dispose();
    this.graphChart = echarts.init(el);

    const categories = [
      { name: '根目录', itemStyle: { color: '#3b6ef5' } },
      { name: '目录', itemStyle: { color: '#7a5af8' } },
      { name: '文件', itemStyle: { color: '#c7cfdf' } }
    ];
    this.graphChart.setOption({
      tooltip: {
        formatter: (p) => {
          const n = p.data;
          return `<b>${App.esc(n.name)}</b><br/>${App.esc(n.rel || '')}${n.value !== undefined ? `<br/>子节点: ${n.value}` : ''}`;
        }
      },
      legend: [{ data: ['根目录', '目录', '文件'], bottom: 0 }],
      series: [{
        type: 'graph',
        layout: 'force',
        roam: true,
        draggable: true,
        categories,
        data: nodes.map((n) => ({
          id: n.id, name: n.name, symbolSize: n.symbolSize,
          category: n.category,
          rel: n.rel, path: n.path, value: n.value,
          label: { show: n.category !== 2, fontSize: 10 }
        })),
        links: links.map((l) => ({ source: l.source, target: l.target })),
        force: { repulsion: 90, edgeLength: [30, 80], gravity: 0.12 },
        lineStyle: { color: '#d3dbe9', width: 1, curveness: 0.05 },
        emphasis: { focus: 'adjacency', label: { show: true, fontSize: 12 } }
      }]
    });

    this.graphChart.on('click', (params) => {
      if (params.dataType === 'node' && params.data.path && params.data.rel !== '/') {
        this.previewPath(params.data.path);
      }
    });
  },

  async previewPath(fullPath) {
    const box = document.getElementById('filePreview');
    if (!fullPath) { box.innerHTML = ''; return; }
    const run = this.scanRun;
    const info = await window.api.fs.pathInfo(fullPath);
    if (run !== this.scanRun) return;
    if (!info.ok || info.isDir) { box.innerHTML = ''; return; }
    const read = await window.api.fs.readTextFile(fullPath);
    if (run !== this.scanRun) return;
    if (read.ok) {
      box.textContent = `📄 ${fullPath}\n\n${read.content}${read.truncated ? '\n\n…（内容过长已截断）' : ''}`;
    } else {
      box.textContent = `无法预览（${read.error || '二进制或不可读文件'}）`;
    }
  },

  async save(action, dialog) {
    if (this.saving) return;
    this.saving = true;
    const submit = dialog?.querySelector('button[type="submit"]');
    if (submit) submit.disabled = true;
    try {
      await action();
      dialog?.close();
      await this.render();
      App.toast('已保存', 'ok');
    } catch (error) {
      App.toast(`保存失败：${error.message}`, 'error');
    } finally {
      this.saving = false;
      if (submit) submit.disabled = false;
    }
  },

  async update(id, patch) {
    const updated = await window.api.store.update('projects', id, patch);
    if (!updated) throw new Error('项目已不存在');
    return updated;
  }
};

window.Projects = Projects;

document.addEventListener('DOMContentLoaded', () => {
  const el = (id) => document.getElementById(id);
  const projectDialog = el('projectDialog');
  const stepDialog = el('milestoneDialog');
  const assetDialog = el('assetDialog');
  el('rpType').innerHTML = Object.entries(ProjectTemplates).map(([key, template]) =>
    `<option value="${key}">${App.esc(template.name)}</option>`).join('');
  let projectEdit = null;
  let stepEdit = null;
  let folderPath = '';
  let assetPath = '';

  function setFolder(folder) {
    folderPath = folder;
    el('rpFolderLabel').textContent = folder || '可选';
    el('rpClearFolder').classList.toggle('hidden', !folder);
  }

  function showTemplate() {
    const template = ProjectTemplates[el('rpType').value];
    const check = el('rpApplyTemplate');
    check.disabled = !template.stages.length || !!projectEdit?.milestones?.length;
    if (check.disabled) check.checked = false;
    el('rpTemplatePreview').textContent = check.checked
      ? template.stages.map(([name]) => name).join(' → ')
      : projectEdit?.milestones?.length ? '已建立里程碑，可在项目页逐项调整。' : '';
  }

  function openProject(project = null) {
    projectEdit = project;
    el('projectDialogTitle').textContent = project ? '编辑科研项目' : '新建科研项目';
    el('rpName').value = project?.name || '';
    el('rpType').value = project ? (ProjectTemplates[project.type] ? project.type : 'custom') : 'paper';
    el('rpDue').value = project?.dueDate || '';
    el('rpGoal').value = project?.description || '';
    el('rpStatus').value = project?.status === 'done' ? 'done' : 'active';
    el('rpApplyTemplate').checked = !project;
    el('rpDelete').classList.toggle('hidden', !project);
    setFolder(project?.path || '');
    showTemplate();
    projectDialog.showModal();
  }

  function openStep(step = null) {
    stepEdit = step;
    el('milestoneDialogTitle').textContent = step ? '编辑里程碑' : '添加里程碑';
    el('rmName').value = step?.name || '';
    el('rmStatus').value = step?.status || 'todo';
    el('rmDue').value = step?.dueDate || '';
    el('rmCriterion').value = step?.criterion || '';
    el('rmNote').value = step?.note || '';
    el('rmDelete').classList.toggle('hidden', !step);
    stepDialog.showModal();
  }

  function openAsset() {
    assetPath = '';
    el('raName').value = '';
    el('raFile').textContent = '请选择文件';
    assetDialog.showModal();
  }

  async function openResource(assetId) {
    try {
      const error = await window.api.project.openResource(Projects.activeId, assetId);
      if (error) App.toast(error, 'error');
    } catch (error) {
      App.toast(`打开失败：${error.message}`, 'error');
    }
  }

  for (const dialog of [projectDialog, stepDialog, assetDialog]) {
    dialog.querySelector('[data-close-dialog]').addEventListener('click', () => dialog.close());
    dialog.addEventListener('cancel', (event) => { if (Projects.saving) event.preventDefault(); });
  }

  el('addProjectBtn').addEventListener('click', () => openProject());
  el('projectOverview').addEventListener('click', async (event) => {
    const action = event.target.closest('[data-project-action]')?.dataset.projectAction;
    const project = Projects.current();
    if (action === 'edit') openProject(project);
    if (action === 'achievement' && project?.status === 'done') {
      const ready = await App.navigate('achievements');
      if (ready && App.state.activePage === 'achievements') Achievements.fromProject(project);
    }
  });
  el('projectCards').addEventListener('click', (event) => {
    const button = event.target.closest('[data-id]');
    if (!button || Projects.saving || Projects.activeId === button.dataset.id) return;
    Projects.activeId = button.dataset.id;
    Projects.renderSelection();
    el('projectCards').querySelector('[aria-current="true"]')?.focus();
  });

  el('rpType').addEventListener('change', () => {
    if (!projectEdit?.milestones?.length) el('rpApplyTemplate').checked = true;
    showTemplate();
  });
  el('rpApplyTemplate').addEventListener('change', showTemplate);
  el('rpPickFolder').addEventListener('click', async () => {
    try {
      const folder = await window.api.dialog.pickProjectFolder();
      if (folder && projectDialog.open) setFolder(folder);
    } catch (error) {
      App.toast(`无法选择文件夹：${error.message}`, 'error');
    }
  });
  el('rpClearFolder').addEventListener('click', () => setFolder(''));
  el('projectForm').addEventListener('submit', (event) => {
    event.preventDefault();
    const name = el('rpName').value.trim();
    if (!name) { App.toast('请填写项目名称', 'error'); return; }
    const type = el('rpType').value;
    const dueDate = el('rpDue').value || null;
    const data = { name, type, dueDate, description: el('rpGoal').value.trim(), path: folderPath, status: el('rpStatus').value };
    data.deliveredOn = data.status === 'done' ? (projectEdit?.deliveredOn || App.todayStr()) : null;
    if (el('rpApplyTemplate').checked && !el('rpApplyTemplate').disabled) {
      const stages = ProjectTemplates[type].stages;
      data.milestones = stages.map(([name, criterion], index) => ({
        id: crypto.randomUUID(), name, criterion, status: 'todo',
        dueDate: index === stages.length - 1 ? dueDate : null, note: ''
      }));
    }
    const editing = projectEdit;
    Projects.save(async () => {
      const result = editing
        ? await Projects.update(editing.id, data)
        : await window.api.store.create('projects', data);
      Projects.activeId = result.id;
    }, projectDialog);
  });
  el('rpDelete').addEventListener('click', () => {
    const project = projectEdit;
    if (!project) return;
    if (Projects.relatedTasks().length) {
      App.toast('请先在待办中取消任务的项目关联，再删除项目。', 'error');
      return;
    }
    if (!confirm('删除此项目记录、里程碑和版本引用？本地文件仍会保留。')) return;
    Projects.save(() => window.api.store.remove('projects', project.id), projectDialog);
  });

  el('addMilestoneBtn').addEventListener('click', () => openStep());
  el('projectMilestones').addEventListener('click', (event) => {
    const taskStep = event.target.closest('[data-step-task]')?.dataset.stepTask;
    if (taskStep) { Tasks.openInProject(null, Projects.activeId, taskStep); return; }
    const id = event.target.closest('[data-step-id]')?.dataset.stepId;
    const step = Projects.milestones(Projects.current()).find((item) => item.id === id);
    if (step) openStep(step);
  });
  el('milestoneForm').addEventListener('submit', (event) => {
    event.preventDefault();
    const project = Projects.current();
    const name = el('rmName').value.trim();
    if (!name) { App.toast('请填写里程碑名称', 'error'); return; }
    const step = {
      id: stepEdit?.id || crypto.randomUUID(), name,
      status: el('rmStatus').value, dueDate: el('rmDue').value || null,
      criterion: el('rmCriterion').value.trim(), note: el('rmNote').value.trim()
    };
    if (step.status === 'blocked' && !step.note) {
      App.toast('请记录受阻原因或下一步', 'error');
      el('rmNote').focus();
      return;
    }
    const steps = Projects.milestones(project);
    const milestones = stepEdit ? steps.map((item) => item.id === step.id ? step : item) : [...steps, step];
    Projects.save(() => Projects.update(project.id, { milestones }), stepDialog);
  });
  el('rmDelete').addEventListener('click', () => {
    const project = Projects.current();
    if (!stepEdit) return;
    if (Projects.relatedTasks().some((task) => task.milestoneId === stepEdit.id)) {
      App.toast('请先把关联待办移到其他里程碑或取消关联。', 'error');
      return;
    }
    if (!confirm('删除这项里程碑？')) return;
    const milestones = Projects.milestones(project).filter((step) => step.id !== stepEdit.id);
    Projects.save(() => Projects.update(project.id, { milestones }), stepDialog);
  });

  el('addProjectTaskBtn').addEventListener('click', () => Tasks.openInProject(null, Projects.activeId));
  el('projectTasks').addEventListener('click', (event) => {
    const id = event.target.closest('[data-project-task]')?.dataset.projectTask;
    if (id) Tasks.openInProject(id, Projects.activeId);
    const focus = event.target.closest('[data-project-focus]')?.dataset.projectFocus;
    if (focus) Time.forTask(Projects.tasks.find((task) => task.id === focus));
    const toggle = event.target.closest('[data-project-toggle]');
    if (toggle) {
      toggle.disabled = true;
      Tasks.current = Projects.tasks;
      Tasks.toggle(toggle.dataset.projectToggle).finally(() => { toggle.disabled = false; });
    }
  });

  el('addProjectAssetBtn').addEventListener('click', openAsset);
  el('raPick').addEventListener('click', async () => {
    try {
      const file = await window.api.project.pickAsset();
      if (!file || !assetDialog.open) return;
      assetPath = file.path;
      el('raFile').textContent = file.path;
      if (!el('raName').value.trim()) el('raName').value = file.name;
    } catch (error) {
      App.toast(`无法选择文件：${error.message}`, 'error');
    }
  });
  el('assetForm').addEventListener('submit', (event) => {
    event.preventDefault();
    const project = Projects.current();
    const name = el('raName').value.trim();
    if (!assetPath || !name) { App.toast('请选择文件并填写版本名称', 'error'); return; }
    const assets = [...Projects.assets(project), { id: crypto.randomUUID(), name, path: assetPath, date: App.todayStr() }];
    Projects.save(() => Projects.update(project.id, { assets }), assetDialog);
  });
  el('projectAssets').addEventListener('click', (event) => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.dataset.openAsset) openResource(button.dataset.openAsset);
    if (button.dataset.finalAsset) {
      const project = Projects.current();
      const assets = Projects.assets(project).map((asset) => asset.id === button.dataset.finalAsset ? { ...asset, final: !asset.final } : asset);
      Projects.save(() => Projects.update(project.id, { assets }));
    }
    if (button.dataset.removeAsset && confirm('移除此版本记录？本地文件仍会保留。')) {
      const project = Projects.current();
      const assets = Projects.assets(project).filter((asset) => asset.id !== button.dataset.removeAsset);
      Projects.save(() => Projects.update(project.id, { assets }));
    }
  });

  el('pdOpenFolder').addEventListener('click', () => openResource());
  el('pdReScan').addEventListener('click', () => Projects.scanFolder());

  el('projectTree').addEventListener('click', (event) => {
    const file = event.target.closest('.tr-file');
    if (file) Projects.previewPath(file.dataset.path);
  });
});
