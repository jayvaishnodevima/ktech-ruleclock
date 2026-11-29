// RuleClock's browser demo uses the same explicit date and supersession model.
const dateOK = value => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || "")) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};

export function parseMarkdown(content, filename) {
  let body = content.replace(/^\uFEFF/, "");
  const metadata = {};
  if (body.startsWith("---\n")) {
    const end = body.indexOf("\n---\n", 4);
    if (end < 0) throw new Error(`${filename}: unfinished metadata block`);
    for (const line of body.slice(4, end).split("\n")) {
      if (!line.trim()) continue;
      const index = line.indexOf(":");
      if (index < 0) throw new Error(`${filename}: invalid metadata line`);
      const key = line.slice(0, index).trim();
      if (!/^(id|topic|effective_from|effective_to|supersedes|title)$/.test(key) || key in metadata)
        throw new Error(`${filename}: unknown or duplicate metadata: ${key}`);
      metadata[key] = line.slice(index + 1).trim();
    }
    body = body.slice(end + 5);
  }
  if (!body.trim()) throw new Error(`${filename}: empty document`);
  return { id: metadata.id || filename.replace(/\.(md|txt)$/i, ""), ...metadata, text: body.trim(), source: filename };
}

function activeAt(documents, asOf, topic = "") {
  const live = documents.filter(d => (!topic || d.topic === topic) && d.effective_from <= asOf && (!d.effective_to || asOf < d.effective_to));
  const ids = new Map(documents.map(d => [d.id, d]));
  const suppressed = new Set();
  for (const doc of live) {
    let parent = doc.supersedes;
    while (parent) { suppressed.add(parent); parent = ids.get(parent)?.supersedes; }
  }
  return live.filter(d => !suppressed.has(d.id));
}

export function audit(documents) {
  const issues = [];
  const ids = new Map();
  for (const doc of documents) {
    if (!doc.id?.trim()) issues.push({type: "missing_metadata", id: doc.id, field: "id"});
    if (ids.has(doc.id)) issues.push({type: "duplicate_id", ids: [doc.id]});
    ids.set(doc.id, doc);
    for (const field of ["topic", "effective_from", "text"])
      if (!doc[field]?.trim()) issues.push({type: "missing_metadata", id: doc.id, field});
    if (doc.effective_from && !dateOK(doc.effective_from))
      issues.push({type: "invalid_date", id: doc.id, field: "effective_from"});
    if (doc.effective_to && !dateOK(doc.effective_to))
      issues.push({type: "invalid_date", id: doc.id, field: "effective_to"});
    if (dateOK(doc.effective_from) && dateOK(doc.effective_to) && doc.effective_to <= doc.effective_from)
      issues.push({type: "invalid_range", id: doc.id});
  }
  for (const doc of documents) {
    const seen = new Set([doc.id]);
    let parent = doc.supersedes;
    while (parent) {
      if (!ids.has(parent)) { issues.push({type: "unknown_parent", id: doc.id, parent}); break; }
      if (seen.has(parent)) { issues.push({type: "cycle", id: doc.id}); break; }
      if (ids.get(parent).topic !== doc.topic) { issues.push({type: "topic_mismatch", id: doc.id, parent}); break; }
      seen.add(parent);
      parent = ids.get(parent).supersedes;
    }
  }
  if (issues.length) return issues;
  const boundaries = [...new Set(documents.flatMap(d => [d.effective_from, ...(d.effective_to ? [d.effective_to] : [])]))].sort();
  for (let index = 0; index < boundaries.length; index++) {
    const from = boundaries[index], to = boundaries[index + 1] || null;
    const live = activeAt(documents, from);
    for (const topic of [...new Set(live.map(d => d.topic))].sort()) {
      const activeIds = live.filter(d => d.topic === topic).map(d => d.id).sort();
      if (activeIds.length < 2) continue;
      const last = issues.at(-1);
      if (last && last.topic === topic && last.to === from && JSON.stringify(last.ids) === JSON.stringify(activeIds)) last.to = to;
      else issues.push({type: "overlap", topic, ids: activeIds, from, to});
    }
  }
  return issues;
}

export function query(documents, question, asOf, topic = "") {
  if (!dateOK(asOf)) throw new Error("Choose a valid as-of date.");
  const issues = audit(documents);
  const blockers = issues.filter(i => i.type !== "overlap");
  if (blockers.length) return {status: "review_required", issues, matches: [], conflicts: []};
  const active = activeAt(documents, asOf, topic);
  const stop = new Set(["the", "a", "an", "is", "are", "what", "when", "how", "on", "for", "to", "in", "of", "my"]);
  const words = new Set((question.toLowerCase().match(/\p{L}[\p{L}\p{N}_]*/gu) || []).filter(w => !stop.has(w)));
  const matches = active.flatMap(doc => doc.text.split(/\n\s*\n/).map(passage => {
    const tokens = new Set((passage.toLowerCase().match(/\p{L}[\p{L}\p{N}_]*/gu) || []));
    const score = [...words].filter(w => tokens.has(w)).length;
    return { id: doc.id, topic: doc.topic, source: doc.source || null, effective_from: doc.effective_from,
      effective_to: doc.effective_to || null, passage: passage.trim(), score };
  }).filter(m => m.score > 0)).sort((a, b) => b.score - a.score || a.id.localeCompare(b.id)).slice(0, 5);
  const matchedTopics = new Set(matches.map(m => m.topic));
  const conflicts = [...new Set(active.map(d => d.topic))].filter(t => matchedTopics.has(t) && active.filter(d => d.topic === t).length > 1)
    .map(t => ({topic: t, ids: active.filter(d => d.topic === t).map(d => d.id).sort()}));
  return {status: conflicts.length ? "ambiguous" : matches.length ? "matched" : "no_match", issues, matches, conflicts};
}

export function queryExportPayload(question, asOf, result) {
  return {
    question,
    as_of: asOf,
    status: result.status,
    matches: result.matches,
    conflict_ids: [...new Set(result.conflicts.flatMap(conflict => conflict.ids))],
  };
}
