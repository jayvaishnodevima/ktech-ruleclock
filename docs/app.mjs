import {audit, parseMarkdown, query, queryExportPayload} from './core.mjs';

const $ = selector => document.querySelector(selector);
const el = (tag, className = '', content = '') => {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = content;
  return node;
};

const sample = [
  {id:'refund-2025', topic:'refund', effective_from:'2025-01-01', text:'Refund requests are accepted within 30 days of purchase.', source:'sample/refund-2025.md'},
  {id:'refund-2026', topic:'refund', effective_from:'2026-01-01', supersedes:'refund-2025', text:'Refund requests are accepted within 14 days of purchase.', source:'sample/refund-2026.md'}
];
let documents = structuredClone(sample);
let currentQueryExport = null;

function downloadJson(filename, value) {
  const blob = new Blob([JSON.stringify(value,null,2)+'\n'],{type:'application/json'});
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function renderReview() {
  const issues = audit(documents);
  const view = $('#review');
  view.replaceChildren();
  view.className = `review ${issues.length ? 'warning' : 'good'}`;
  view.append(el('strong', '', issues.length ? `${issues.length} item${issues.length === 1 ? '' : 's'} need review` : 'Version metadata is ready'));
  view.append(el('span', '', issues.length ? 'Edit the document fields below. Overlaps remain visible in query results.' : 'No missing fields, invalid links, or unresolved overlaps found.'));
  if (issues.length) {
    const list = el('ul');
    for (const issue of issues) {
      const description = issue.type === 'overlap' ? `${issue.topic}: ${issue.ids.join(' and ')} overlap from ${issue.from}${issue.to ? ` to ${issue.to}` : ' onward'}`
        : `${issue.id || issue.ids?.join(', ') || 'Document'}: ${issue.type.replaceAll('_', ' ')}${issue.field ? ` (${issue.field})` : ''}${issue.parent ? ` (${issue.parent})` : ''}`;
      list.append(el('li', '', description));
    }
    view.append(list);
  }
  $('#doc-count').textContent = String(documents.length).padStart(2, '0');
}

function renderDocuments() {
  const container = $('#documents');
  container.replaceChildren();
  documents.forEach((doc, index) => {
    const card = el('article', 'document');
    const head = el('div', 'document-top');
    head.append(el('strong', '', doc.title || doc.id || `Document ${index + 1}`));
    const remove = el('button', '', 'Remove');
    remove.type = 'button';
    remove.setAttribute('aria-label', `Remove ${doc.id || `document ${index + 1}`}`);
    remove.addEventListener('click', () => { documents.splice(index, 1); render(); });
    head.append(remove);
    card.append(head);
    const grid = el('div', 'field-grid');
    for (const [key, label, type] of [
      ['id','Document ID','text'],['topic','Topic','text'],['effective_from','Effective from','date'],
      ['effective_to','Effective to (exclusive)','date'],['supersedes','Replaces document ID','text']
    ]) {
      const wrap = el('div');
      const fieldLabel = el('label', '', label);
      const input = el('input');
      input.type = type;
      input.value = doc[key] || '';
      input.id = `document-${index}-${key}`;
      fieldLabel.htmlFor = input.id;
      input.addEventListener('input', () => {
        doc[key] = input.value.trim();
        if (key === 'id') head.querySelector('strong').textContent = doc.title || doc.id || `Document ${index + 1}`;
        renderReview();
      });
      wrap.append(fieldLabel,input);
      grid.append(wrap);
    }
    card.append(grid);
    const body = el('textarea');
    body.value = doc.text || '';
    body.setAttribute('aria-label', `Text of ${doc.id || `document ${index + 1}`}`);
    body.addEventListener('input', () => {doc.text = body.value; renderReview();});
    card.append(body);
    card.append(el('div','source',`Source: ${doc.source || 'manual entry'}`));
    container.append(card);
  });
}

function render() { renderReview(); renderDocuments(); }

function showResult(result) {
  const view = $('#results');
  view.replaceChildren();
  view.append(el('div','result-intro',result.status === 'review_required' ? 'REVIEW BEFORE QUERYING' : `${result.matches.length} PASSAGE${result.matches.length === 1 ? '' : 'S'} FOUND`));
  if (result.status === 'review_required') view.append(el('div','status review_required','Correct missing or invalid metadata in the collection first.'));
  if (result.status === 'ambiguous') view.append(el('div','status ambiguous',`Conflicting active versions: ${result.conflicts.map(c => `${c.topic} (${c.ids.join(', ')})`).join('; ')}. Review the dates or replacement links.`));
  if (result.status === 'no_match') view.append(el('div','status no_match','No matching passage was found for this date and question.'));
  for (const match of result.matches) {
    const card = el('article','match');
    const meta = el('div','match-meta');
    meta.append(el('span','tag',match.topic));
    meta.append(el('span','',`${match.effective_from} → ${match.effective_to || 'present'}`));
    meta.append(el('span','',match.source || match.id));
    card.append(meta);
    card.append(el('blockquote','',match.passage));
    view.append(card);
  }
}

$('#query-form').addEventListener('submit', event => {
  event.preventDefault();
  const question = $('#question').value;
  const asOf = $('#as-of').value;
  try {
    const result = query(documents, question, asOf, $('#topic').value.trim());
    currentQueryExport = queryExportPayload(question, asOf, result);
    showResult(result);
    $('#export-result').hidden = false;
  } catch (error) {
    currentQueryExport = null;
    $('#export-result').hidden = true;
    $('#results').replaceChildren(el('div','status review_required',error.message));
  }
});

$('#files').addEventListener('change', async event => {
  const files = [...event.target.files];
  try {
    const imported = [];
    for (const file of files) {
      const content = await file.text();
      if (/\.json$/i.test(file.name)) {
        const parsed = JSON.parse(content);
        if (!Array.isArray(parsed.documents)) throw new Error(`${file.name}: expected a documents array`);
        imported.push(...parsed.documents);
      } else if (/\.(md|txt)$/i.test(file.name)) imported.push(parseMarkdown(content, file.name));
      else throw new Error(`Unsupported file: ${file.name}`);
    }
    if (!imported.length) throw new Error('No documents found.');
    documents = imported;
    $('#import-message').textContent = `Imported ${imported.length} document${imported.length === 1 ? '' : 's'}. Review the metadata below.`;
    render();
    $('#results').replaceChildren();
    currentQueryExport = null;
    $('#export-result').hidden = true;
  } catch (error) { $('#import-message').textContent = error.message; }
  event.target.value = '';
});

$('#sample').addEventListener('click', () => {documents = structuredClone(sample); $('#import-message').textContent = 'Loaded the two-version example.'; render(); $('#query-form').requestSubmit();});
$('#conflict-sample').addEventListener('click', () => {documents = [...structuredClone(sample), {id:'refund-parallel',topic:'refund',effective_from:'2026-01-15',text:'Refund requests are accepted within 7 days.',source:'sample/parallel.md'}]; $('#import-message').textContent = 'Loaded an example with two active versions.'; render(); $('#query-form').requestSubmit();});
$('#export').addEventListener('click', () => {
  const issues = audit(documents);
  downloadJson('ruleclock-manifest.json', {documents,review:{required:Boolean(issues.length),issues}});
});
$('#export-result').addEventListener('click', () => {
  if (currentQueryExport) downloadJson(`ruleclock-query-${currentQueryExport.as_of}.json`, currentQueryExport);
});

render();
$('#query-form').requestSubmit();
