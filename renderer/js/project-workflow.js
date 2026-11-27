'use strict';

const ProjectWorkflow = {
  files: [],
  loading: null,
  error: '',
  request: 0,

  async refresh(project = Projects.current()) {
    const request = ++this.request;
    this.files = [];
    this.error = '';
    this.loading = null;
    const box = App.el('rpFileList');
    if (!project?.path) {
      box.textContent = '在「编辑项目」中关联文件夹，文件会显示在这里。';
      return;
    }
    box.textContent = '正在读取项目文件…';
    const pending = window.api.project.listFiles(project.id);
    this.loading = pending;
    try {
      const files = await pending;
      if (request !== this.request) return;
      this.files = files;
    } catch (error) {
      if (request !== this.request) return;
      this.error = error.message;
    } finally {
      if (request === this.request) {
        this.loading = null;
        this.renderFiles();
      }
    }
  },

  renderFiles() {
    if (this.loading || !Projects.current()?.path) return;
    const box = App.el('rpFileList');
    if (this.error) {
      box.textContent = `无法读取文件夹：${this.error}`;
      return;
    }
    const query = App.el('rpFileFilter').value.trim().toLowerCase();
    const matching = this.files.filter((file) => file.relative.toLowerCase().includes(query));
    const pinned = new Set((Projects.current().assets || []).map((asset) => asset.sourceRelative));
    box.innerHTML = matching.length ? `<p class="rp-muted">共 ${matching.length} 个文件${matching.length > 200 ? '，显示最近修改的 200 个，可继续搜索' : ''}</p>
      <ul class="rp-rows">${matching.slice(0, 200).map((file) => `<li class="rp-file-row">
        <button class="rp-row-button" type="button" data-file-open="${App.esc(file.relative)}" title="${App.esc(file.relative)}">
          <strong>${App.esc(file.relative.split('/').pop())}</strong><span>${App.esc(file.relative)} · ${App.esc(new Date(file.modified).toLocaleString())}</span>
        </button>
        <button class="btn" type="button" data-file-reveal="${App.esc(file.relative)}">定位</button>
        <button class="btn" type="button" data-file-pin="${App.esc(file.relative)}" ${pinned.has(file.relative) ? 'disabled' : ''}>${pinned.has(file.relative) ? '已置顶' : '置顶'}</button>
        <button class="btn" type="button" data-file-version="${App.esc(file.relative)}">留存版本</button>
      </li>`).join('')}</ul>` : '<p class="rp-empty">没有符合条件的文件。</p>';
  },

  renderRecords(project) {
    const notes = ResearchRecords.visibleNotes(ResearchRecords.entry(project, 'project'));
    App.el('rpNotes').innerHTML = notes.length
      ? `<ul class="rp-rows">${notes.map((note) => `<li class="rp-process-note"><span class="rp-muted">${App.esc(note.date)}</span>
        <p>${App.esc(note.text)}</p></li>`).join('')}</ul>`
      : '<p class="rp-empty">可以在这里留下关键决定、反馈和变更原因。</p>';
    const archives = project.exports || [];
    App.el('rpArchives').innerHTML = archives.length
      ? `<ul class="rp-rows">${archives.map((archive, index) => `<li>
        <button class="rp-row-button" type="button" data-archive-index="${index}">
          <strong>${App.esc(new Date(archive.createdAt).toLocaleString())} · ${archive.count} 个文件</strong>
          <span>${App.esc(archive.path)}</span>
        </button></li>`).join('')}</ul>`
      : '<p class="rp-empty">将项目记录、选中的材料和版本保存到指定文件夹。</p>';
  }
};

document.addEventListener('DOMContentLoaded', () => {
  const el = App.el;
  const versionDialog = el('rpVersionDialog');
  const archiveDialog = el('rpArchiveDialog');
  const aiDialog = el('rpAiDialog');
  let versionFile = null;
  let archive = null;
  let aiProject = null;
  let generating = false;

  async function openPath(action) {
    try {
      const error = await action();
      if (error) App.toast(error, 'error');
    } catch (error) {
      App.toast(error.message, 'error');
    }
  }

  el('rpRefreshFiles').addEventListener('click', () => ProjectWorkflow.refresh());
  el('rpFileFilter').addEventListener('input', () => ProjectWorkflow.renderFiles());
  el('rpFileList').addEventListener('click', (event) => {
    const button = event.target.closest('button');
    if (!button) return;
    const { fileOpen, fileReveal, fileVersion, filePin } = button.dataset;
    const id = Projects.activeId;
    if (fileOpen || fileReveal) openPath(() => window.api.project.openFile(id, fileOpen || fileReveal, !!fileReveal));
    if (filePin) Projects.save(() => window.api.project.pinFile(id, filePin));
    if (fileVersion) {
      versionFile = { id, relative: fileVersion };
      el('rpVersionFile').textContent = fileVersion;
      el('rpVersionName').value = '';
      el('rpVersionNote').value = '';
      el('rpVersionStatus').textContent = '';
      versionDialog.showModal();
    }
  });
  el('rpVersionCancel').addEventListener('click', () => versionDialog.close());
  el('rpVersionForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const submit = event.submitter;
    if (submit.disabled) return;
    submit.disabled = true;
    el('rpVersionCancel').disabled = true;
    el('rpVersionStatus').textContent = '正在保存副本…';
    try {
      await window.api.project.saveVersion(versionFile.id, versionFile.relative, el('rpVersionName').value, el('rpVersionNote').value);
      versionDialog.close();
      await Projects.render();
      App.toast('阶段版本已保存', 'ok');
    } catch (error) {
      el('rpVersionStatus').textContent = error.message;
    } finally {
      submit.disabled = false;
      el('rpVersionCancel').disabled = false;
    }
  });
  versionDialog.addEventListener('cancel', (event) => {
    if (el('rpVersionCancel').disabled) event.preventDefault();
  });
  el('rpNoteForm').addEventListener('submit', (event) => {
    event.preventDefault();
    const project = Projects.current();
    const text = el('rpNoteText').value.trim();
    if (!project || !text) return;
    Projects.save(async () => {
      await saveNote(project, text);
      el('rpNoteText').value = '';
    });
  });
  function saveNote(project, text) {
    const note = { id: crypto.randomUUID(), date: new Date().toLocaleString(), createdAt: new Date().toISOString(), text };
    return Projects.update(project.id, { processNotes: [...(project.processNotes || []), note] });
  }
  el('rpAiBtn').addEventListener('click', () => {
    aiProject = Projects.current();
    el('rpAiText').value = '';
    el('rpAiStatus').textContent = '';
    aiDialog.showModal();
  });
  el('rpAiCancel').addEventListener('click', () => aiDialog.close());
  aiDialog.addEventListener('cancel', (event) => { if (generating || Projects.saving) event.preventDefault(); });
  el('rpAiGenerate').addEventListener('click', async () => {
    const controls = [...el('rpAiForm').querySelectorAll('button, select, textarea')];
    const purpose = el('rpAiPurpose').value;
    generating = true;
    controls.forEach((control) => { control.disabled = true; });
    el('rpAiStatus').textContent = '正在生成草稿…';
    try {
      const result = await window.api.project.archiveSummary(aiProject.id, { files: [], assets: [], purpose });
      if (!result.ok) throw new Error(result.error);
      el('rpAiText').value = result.content;
      el('rpAiStatus').textContent = '草稿已生成，可以修改后保存。';
    } catch (error) {
      el('rpAiStatus').textContent = error.message;
    } finally {
      generating = false;
      controls.forEach((control) => { control.disabled = false; });
    }
  });
  el('rpAiForm').addEventListener('submit', (event) => {
    event.preventDefault();
    const text = el('rpAiText').value.trim();
    if (text) Projects.save(() => saveNote(aiProject, text), aiDialog);
    else el('rpAiStatus').textContent = '请先填写或生成草稿。';
  });
  el('rpArchives').addEventListener('click', (event) => {
    const button = event.target.closest('[data-archive-index]');
    if (button) openPath(() => window.api.project.openArchive(Projects.activeId, Number(button.dataset.archiveIndex)));
  });

  function updateCount() {
    el('rpArchiveCount').textContent = `已选 ${archive.selected.size} / ${archive.entries.length} 个文件`;
  }

  function renderSelection() {
    const query = el('rpArchiveFilter').value.trim().toLowerCase();
    const matches = archive.entries.filter((entry) => entry.label.toLowerCase().includes(query));
    el('rpArchiveFiles').innerHTML = matches.length
      ? matches.slice(0, 200).map((entry) => `<label class="rp-archive-entry">
          <input type="checkbox" data-entry="${entry.index}" ${archive.selected.has(entry.index) ? 'checked' : ''} ${archive.busy ? 'disabled' : ''}>
          <span>${App.esc(entry.label)}</span></label>`).join('') +
        (matches.length > 200 ? '<p class="rp-muted">显示前 200 项，可搜索其余文件。选择范围以总数为准。</p>' : '')
      : '<p class="rp-empty">当前没有匹配文件，仍可导出项目过程记录。</p>';
    updateCount();
  }

  function selection() {
    const selected = archive.entries.filter((entry) => archive.selected.has(entry.index));
    return {
      files: selected.filter((entry) => !entry.asset).map((entry) => entry.value),
      assets: selected.filter((entry) => entry.asset).map((entry) => entry.value),
      summary: el('rpArchiveSummary').value
    };
  }

  function lockArchive(busy) {
    archive.busy = busy;
    el('rpArchiveForm').querySelectorAll('button, input, textarea').forEach((control) => { control.disabled = busy; });
  }

  el('rpArchiveBtn').addEventListener('click', async () => {
    const button = el('rpArchiveBtn');
    const project = Projects.current();
    if (!project || archiveDialog.open) return;
    button.disabled = true;
    try {
      if (ProjectWorkflow.loading) await ProjectWorkflow.loading.catch(() => {});
      if (Projects.activeId !== project.id || App.state.activePage !== 'projects') return;
      const entries = [
        ...(project.assets || []).map((asset) => ({ asset: true, value: asset.id, label: `${asset.final ? '最终交付' : '关键文件'} / ${asset.name}` })),
        ...ProjectWorkflow.files.map((file) => ({ asset: false, value: file.relative, label: `项目文件 / ${file.relative}` }))
      ].map((entry, index) => ({ ...entry, index }));
      archive = { id: project.id, entries, selected: new Set(entries.map((entry) => entry.index)), busy: false };
      el('rpArchiveFilter').value = '';
      el('rpArchiveSummary').value = '';
      el('rpArchiveStatus').textContent = ProjectWorkflow.error ? '当前无法读取项目文件夹。可关闭此窗口，修复文件夹后刷新。' : '';
      renderSelection();
      archiveDialog.showModal();
    } finally {
      button.disabled = false;
    }
  });
  el('rpArchiveFiles').addEventListener('change', (event) => {
    const index = Number(event.target.dataset.entry);
    if (!Number.isInteger(index)) return;
    if (event.target.checked) archive.selected.add(index);
    else archive.selected.delete(index);
    updateCount();
  });
  el('rpArchiveAll').addEventListener('click', () => {
    archive.selected = new Set(archive.entries.map((entry) => entry.index));
    renderSelection();
  });
  el('rpArchiveNone').addEventListener('click', () => {
    archive.selected.clear();
    renderSelection();
  });
  el('rpArchiveFilter').addEventListener('input', renderSelection);
  el('rpArchiveCancel').addEventListener('click', () => archiveDialog.close());
  archiveDialog.addEventListener('cancel', (event) => {
    if (archive?.busy) event.preventDefault();
  });
  el('rpArchiveAi').addEventListener('click', async () => {
    const input = selection();
    lockArchive(true);
    el('rpArchiveStatus').textContent = '正在整理项目记录…';
    try {
      const result = await window.api.project.archiveSummary(archive.id, input);
      if (!result.ok) throw new Error(result.error);
      el('rpArchiveSummary').value = result.content;
      el('rpArchiveStatus').textContent = '草稿已生成，可以在上方修改。';
    } catch (error) {
      el('rpArchiveStatus').textContent = error.message;
    } finally {
      lockArchive(false);
    }
  });
  el('rpArchiveForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    if (archive.busy) return;
    const input = selection();
    lockArchive(true);
    el('rpArchiveStatus').textContent = '选择保存位置后会开始复制文件。';
    try {
      const result = await window.api.project.exportArchive(archive.id, input);
      if (!result) {
        el('rpArchiveStatus').textContent = '请选择保存位置以继续。';
        return;
      }
      archiveDialog.close();
      await Projects.render();
      App.toast(result.warning || `已导出 ${result.count} 个文件至 ${result.path}`, 'ok', 6000);
    } catch (error) {
      el('rpArchiveStatus').textContent = `导出失败：${error.message}`;
    } finally {
      lockArchive(false);
    }
  });
});
