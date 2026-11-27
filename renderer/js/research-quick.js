'use strict';

const ResearchQuick = {
  async open(paper = null) {
    const dialog = document.getElementById('researchQuick');
    if (dialog.open) return;
    const input = document.getElementById('researchQuickInput');
    this.paper = paper;
    this.files = [];
    this.message = '';
    this.run = (this.run || 0) + 1;
    const run = this.run;
    input.value = '';
    document.getElementById('researchQuickTitle').textContent = paper ? '选择要关联的科研条目' : '快速查找';
    document.getElementById('researchQuickHint').textContent = paper ? paper.title : '搜索条目、进度、待办和常用文件。按回车搜索当前文件夹。';
    document.getElementById('researchQuickResults').textContent = '正在读取…';
    dialog.showModal();
    input.focus();
    const [entries, tasks] = await Promise.all([ResearchRecords.list(window.api.store), window.api.store.list('tasks')]);
    if (run !== this.run || !dialog.open) return;
    this.entries = ResearchRecords.recent(entries);
    this.tasks = tasks;
    this.render();
  },

  render() {
    const term = document.getElementById('researchQuickInput').value.trim().toLowerCase();
    const match = value => String(value || '').toLowerCase().includes(term);
    const entries = this.entries || [];
    const byTaskId = new Map(entries.map(item => [item.taskId, item]));
    const results = [];
    for (const item of entries) {
      if (!item.archived && match(item.name)) results.push({ type: '条目', title: item.name, key: item.key });
    }
    if (term && !this.paper) {
      for (const item of entries) {
        for (const note of ResearchRecords.visibleNotes(item).filter(note => match(note.text)).slice(0, 3)) {
          results.push({ type: '进度', title: note.text.slice(0, 100), detail: item.name + ' · ' + ResearchRecords.localDay(note.at), key: item.key, noteId: note.id });
        }
        const files = [...(item.raw.pinnedResearchFiles || []), ...(item.raw.recentResearchFiles || [])];
        for (const file of files.filter(file => match(file.name))) {
          if (!results.some(result => result.file === file.path)) results.push({ type: '文件', title: file.name, detail: item.name, file: file.path });
        }
      }
      for (const task of (this.tasks || []).filter(task => match(task.title))) {
        results.push({ type: '待办', title: task.title, detail: byTaskId.get(task.projectId)?.name, task: task.id });
      }
      for (const file of this.files) {
        if (!results.some(result => result.file === file.path)) results.push({ type: '文件', title: file.name, detail: file.relative, file: file.path });
      }
    }
    this.results = results.slice(0, 60);
    document.getElementById('researchQuickResults').innerHTML = this.results.map((result, index) =>
      `<button class="pm-project-button" type="button" data-result="${index}"><strong>${App.esc(result.type + ' · ' + result.title)}</strong>${result.detail ? '<small>' + App.esc(result.detail) + '</small>' : ''}</button>`
    ).join('') + (this.message ? '<p class="pm-hint">' + App.esc(this.message) + '</p>' :
      this.results.length ? '' : '<p class="pm-hint">没有匹配记录。</p>');
  },

  async searchFiles() {
    const input = document.getElementById('researchQuickInput');
    const term = input.value.trim();
    const key = App.state.activePage === 'pm' ? ResearchPM.activeKey : localStorage.getItem(ResearchRecords.lastKey);
    const item = this.entries?.find(entry => entry.key === key);
    if (!term || this.paper || !item?.folder) return;
    const dialog = document.getElementById('researchQuick');
    const run = ++this.run;
    this.message = '正在搜索「' + item.name + '」的文件…';
    this.render();
    const result = await window.api.pm.findFiles(item.key, term);
    if (run !== this.run || !dialog.open || input.value.trim() !== term) return;
    this.files = result.files || [];
    this.message = result.ok ? '在「' + item.name + '」找到 ' + this.files.length + ' 个文件' +
      (result.limited ? '，结果达到上限' : '') : result.error;
    this.render();
  },

  async choose(index) {
    const result = this.results?.[index];
    if (!result) return;
    if (this.paper) {
      const hint = '文献《' + this.paper.title.slice(0, 200) + '》' + (this.paper.doi ? ' · DOI ' + this.paper.doi : '') + '\n可用于：';
      const previous = ResearchPM.draft(result.key);
      const draft = previous ? previous + '\n\n' + hint : hint;
      if (draft.length > 600) throw new Error('这条科研条目的草稿较长，请先保存，再添加文献用途');
      localStorage.setItem(ResearchPM.draftKey(result.key), draft);
    }
    const paper = this.paper;
    document.getElementById('researchQuick').close();
    if (result.key) {
      await ResearchPM.open(result.key, paper || result.noteId ? 'notes' : 'files');
      if (paper) {
        const input = ResearchPM.noteInput();
        input?.focus();
        input?.setSelectionRange(input.value.length, input.value.length);
      } else if (result.noteId) {
        ResearchPM.revealNote(result.noteId);
      }
    } else if (result.task) await Tasks.openFromPage(result.task);
    else if (result.file) {
      const opened = await window.api.pm.openFile(result.file);
      if (!opened.ok) throw new Error(opened.error);
    }
  }
};

window.ResearchQuick = ResearchQuick;

const quickDialog = document.getElementById('researchQuick');
const quickInput = document.getElementById('researchQuickInput');
const quickError = error => App.toast(error.message, 'error');
document.getElementById('openResearchQuick').addEventListener('click', () => ResearchQuick.open().catch(quickError));
document.getElementById('closeResearchQuick').addEventListener('click', () => quickDialog.close());
quickDialog.addEventListener('close', () => {
  ResearchQuick.run++;
  ResearchQuick.entries = [];
  ResearchQuick.tasks = [];
  ResearchQuick.results = [];
});
quickInput.addEventListener('input', () => {
  ResearchQuick.files = [];
  ResearchQuick.message = '';
  ResearchQuick.render();
});
quickInput.addEventListener('keydown', event => {
  if (event.isComposing || event.keyCode === 229) return;
  if (event.key === 'Enter') {
    if (ResearchQuick.paper) ResearchQuick.choose(0).catch(quickError);
    else ResearchQuick.searchFiles().catch(quickError);
  } else if (event.key === 'ArrowDown') {
    event.preventDefault();
    document.querySelector('#researchQuickResults button')?.focus();
  }
});
document.getElementById('researchQuickResults').addEventListener('click', event => {
  const result = event.target.closest('[data-result]');
  if (result) ResearchQuick.choose(Number(result.dataset.result)).catch(quickError);
});
document.addEventListener('keydown', event => {
  if (event.ctrlKey && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'p' && !event.isComposing) {
    event.preventDefault();
    ResearchQuick.open().catch(quickError);
  }
});
