export function combineCalendars(imported, google) {
  const byUid = new Map();
  for (const event of google) {
    if (!event.uid) continue;
    const occurrences = byUid.get(event.uid) ?? new Set();
    occurrences.add(event.date + '|' + event.time);
    if (event.original) occurrences.add(event.original);
    else occurrences.add('*');
    byUid.set(event.uid, occurrences);
  }
  const unmatched = imported.filter(event => {
    const position = event.id.lastIndexOf('|' + event.date + '|');
    if (position < 0) return true;
    const matches = byUid.get(event.id.slice(0, position));
    return !matches || !(matches.has('*') || matches.has(event.date + '|' + event.time));
  });
  return [...unmatched, ...google];
}
