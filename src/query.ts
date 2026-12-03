import {MAIL_PAGE_SIZE, type MailPage, type MailQuery, type MailThread, type MailThreadQuery} from './contracts';
import {normalizeSearch} from './model';
import type {IndexedMail, MailIndex} from './storage';
import {threadSnapshot} from './read-state';
export const newest = (a: IndexedMail, b: IndexedMail) => (b.summary.date || b.summary.modified) - (a.summary.date || a.summary.modified) || a.summary.id.localeCompare(b.summary.id);
function validText(value: unknown, limit: number): boolean {return value === undefined || typeof value === 'string' && value.length <= limit;}
function validInteger(value: unknown, minimum: number): boolean {return value === undefined || Number.isSafeInteger(value) && Number(value) >= minimum;}
export function validateQuery(query: MailQuery): void {
    if (!query || typeof query !== 'object') throw new Error('MAIL_QUERY_INVALID');
    const fields = [validText(query.search, 1000), validText(query.sourceId, 65536), validInteger(query.page, 1),
        query.searchMode === undefined || ['headers', 'content'].includes(query.searchMode),
        validInteger(query.fromDate, 0), validInteger(query.toDate, 1), (query.fromDate ?? 0) < (query.toDate ?? Infinity)];
    if (!fields.every(Boolean)) throw new Error('MAIL_QUERY_INVALID');
}
export function validateThreadQuery(query: MailThreadQuery): void {
    if (!query || typeof query !== 'object' || typeof query.id !== 'string') throw new Error('MAIL_QUERY_INVALID');
    if (![validText(query.id, 65536), validText(query.sourceId, 65536), validText(query.revision, 100), validInteger(query.offset, 0)].every(Boolean))
        throw new Error('MAIL_QUERY_INVALID');
}
function groupMessages(index: MailIndex, query: MailQuery, bounded: boolean) {
    const sources = new Map(index.sources.map(source => [source.id, source]));
    const tokens = normalizeSearch(query.search ?? '').split(' ').filter(Boolean);
    const groups = new Map<string, {rows: IndexedMail[]; latestMatch?: IndexedMail}>();
    const counts = new Map<string, number>();
    let messageCount = 0, missingDate = false;
    for (const row of index.rows) {
        const item = row.summary;
        counts.set(item.sourceId, (counts.get(item.sourceId) ?? 0) + 1);
        if (query.sourceId && item.sourceId !== query.sourceId) continue;
        const group = groups.get(row.thread) ?? {rows: []};
        groups.set(row.thread, group);
        group.rows.push(row);
        const source = sources.get(item.sourceId);
        const headers = normalizeSearch([item.subject, item.from, item.to, source?.account, source?.provider, source?.name].join(' '));
        const haystack = query.searchMode === 'content' ? headers + ' ' + row.text : headers;
        if (!tokens.every(token => haystack.includes(token))) continue;
        if (bounded && !item.date) {missingDate = true; continue;}
        if (item.date < (query.fromDate ?? -Infinity) || item.date >= (query.toDate ?? Infinity)) continue;
        messageCount++;
        if (!group.latestMatch || newest(row, group.latestMatch) < 0) group.latestMatch = row;
    }
    return {groups, counts, messageCount, missingDate};
}

export function queryIndex(index: MailIndex, query: MailQuery): MailPage {
    validateQuery(query);
    const bounded = query.fromDate !== undefined || query.toDate !== undefined;
    const {groups, counts, messageCount, missingDate} = groupMessages(index, query, bounded);
    const threads: MailThread[] = [...groups].filter(([, group]) => group.latestMatch).map(([id, group]) => {
        group.rows.sort(newest);
        const representative = bounded ? group.latestMatch! : group.rows[0];
        return {...representative.summary, id, count: group.rows.length, unread: true, readSnapshot: threadSnapshot(group.rows)};
    }).sort((a, b) => (b.date || b.modified) - (a.date || a.modified) || a.id.localeCompare(b.id));
    const page = Math.min(query.page ?? 1, Math.max(1, Math.ceil(threads.length / MAIL_PAGE_SIZE)));
    const warnings = missingDate ? [...index.warnings, 'MAIL_MESSAGE_DATE_MISSING'] : [...index.warnings];
    return {threads: threads.slice((page - 1) * MAIL_PAGE_SIZE, page * MAIL_PAGE_SIZE), total: threads.length, page, pageSize: MAIL_PAGE_SIZE,
        messageCount, warnings, sources: index.sources.map(source => ({...source, count: counts.get(source.id) ?? 0}))};
}
