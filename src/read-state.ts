import type {IndexedMail} from './storage';

/** Exact, order-independent membership; never includes message bodies. */
export function threadSnapshot(rows: IndexedMail[]): string {
    return JSON.stringify(rows.map(row => [row.summary.id, row.stamp]).sort((a, b) => a[0].localeCompare(b[0])));
}

export function validateReadConfirmation(value: {id: string; readSnapshot: string}): void {
    if (!value || typeof value.id !== 'string' || !value.id.length || value.id.length > 65536
        || typeof value.readSnapshot !== 'string' || value.readSnapshot.length > 4 * 1024 * 1024)
        throw new Error('MAIL_QUERY_INVALID');
}
