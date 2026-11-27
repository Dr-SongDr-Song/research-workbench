'use strict';

const ResearchRecords = (() => {
  const lastKey = 'research-workbench.last-entry';

  function notes(record, source) {
    const legacy = source === 'project' ? record.processNotes : record.notes;
    let entries = legacy;
    if (!Array.isArray(entries)) {
      entries = source === 'pm' && Array.isArray(record.events) ? record.events.filter(event => event?.text) : [];
      if (source === 'pm' && record.lastProgress && !entries.some(event => event.text === record.lastProgress)) {
        entries = [...entries, { text: record.lastProgress, at: record.lastProgressAt || record.updatedAt }];
      }
    }
    return entries.filter(note => note?.text).map((note, index) => ({
      ...note,
      id: note.id || `legacy-${index}`,
      at: note.at || note.createdAt || record.createdAt || '',
      text: String(note.text)
    })).sort((a, b) => String(b.at).localeCompare(String(a.at)));
  }

  function entry(record, source) {
    return {
      id: record.id,
      key: `${source}:${record.id}`,
      taskId: source === 'project' ? record.id : `pm:${record.id}`,
      source,
      raw: record,
      name: record.name || '未命名条目',
      folder: (source === 'project' ? record.path : record.folder) || '',
      notes: notes(record, source),
      archived: Boolean(record.archivedAt)
    };
  }

  function combine(projects, pmProjects) {
    return [
      ...projects.map(record => entry(record, 'project')),
      ...pmProjects.map(record => entry(record, 'pm'))
    ];
  }

  function visibleNotes(item) { return item.notes.filter(note => !note.deletedAt); }

  function recent(items) {
    const activity = item => visibleNotes(item)[0]?.at || item.raw.updatedAt || item.raw.createdAt || '';
    return [...items].sort((a, b) => activity(b).localeCompare(activity(a)));
  }

  async function list(store) {
    const [projects, pmProjects] = await Promise.all([store.list('projects'), store.list('pmProjects')]);
    return combine(projects, pmProjects);
  }

  function localDay(value) {
    if (!value) return '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return '';
    return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
  }

  function agendaItem(item, task) {
    return task ? { ...item, title: task.title || item.title, done: task.status === 'done' } : item;
  }

  function notePatch(record, source, change, now) {
    const entries = notes(record, source);
    const existing = entries.find(note => note.id === change.id);
    const text = String(change.text || '').trim();
    if (['add', 'edit'].includes(change.action) && (!text || text.length > 600)) throw new Error('进度内容须为 1 至 600 个字');
    if (change.action === 'add') {
      if (!existing) entries.unshift({ id: change.id, text, at: now, createdAt: now, date: localDay(now) });
    } else {
      if (!existing) throw new Error('这条记录已不存在');
      switch (change.action) {
        case 'edit':
          if (existing.deletedAt || existing.text !== change.previous) throw new Error('记录已变动，请刷新后再编辑');
          if (existing.text !== text) {
            existing.revisions = [{ at: now, text: existing.text }, ...(existing.revisions || [])];
            existing.text = text;
          }
          break;
        case 'delete': existing.deletedAt = now; break;
        case 'restore': delete existing.deletedAt; break;
        default: throw new Error('无法识别的进度操作');
      }
    }
    return { [source === 'project' ? 'processNotes' : 'notes']: entries };
  }

  return { lastKey, entry, combine, list, visibleNotes, recent, localDay, agendaItem, notePatch };
})();

if (typeof module !== 'undefined') module.exports = ResearchRecords;
else window.ResearchRecords = ResearchRecords;
