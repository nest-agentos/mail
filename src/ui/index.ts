import {formatDateTime} from '@nestos/ui-common';
import type {MailPage, MailQuery, MailThreadPage} from '../contracts';
import type {ThreadReader} from './reader';
import {button, element, type MailUIOptions} from './ports';
export type {MailUIOptions, MailPresentation, MailReader} from './ports';

let readerModule: Promise<typeof import('./reader')> | undefined;

export function preloadMailThreadReader(): Promise<unknown> {return loadThreadReader();}

function loadThreadReader() {
    return readerModule ??= import('./reader').catch(error => {
        readerModule = undefined;
        throw new Error('MAIL_READER_LOAD_FAILED', {cause: error});
    });
}

export class MailWorkbench {
    private readonly abort = new AbortController();
    private reader?: ThreadReader;
    private threadRevision = 0;
    private query: MailQuery = {page: 1};
    private revision = 0;
    private active = '';
    private opening = 0;
    private readonly snapshots = new Map<string, string>();
    private readonly confirmations = new Set<Promise<void>>();
    private visible = true;
    private navigationVisible = true;
    private dirty = false;
    private loading?: Promise<void>;
    private timer?: ReturnType<typeof setTimeout>;
    private source!: HTMLSelectElement;
    private search!: HTMLInputElement;
    private mode!: HTMLSelectElement;
    private list!: HTMLElement;
    private alert!: HTMLElement;
    private pageLabel!: HTMLElement;
    private previous!: HTMLButtonElement;
    private next!: HTMLButtonElement;
    constructor(private readonly options: MailUIOptions) {}
    async start(): Promise<void> {this.mount(); await this.refresh();}
    private mount(): void {
        const {sidebar, editor, presentation: p} = this.options, signal = this.abort.signal, t = p.text;
        sidebar.classList.add('mail__sidebar'); editor.classList.add('mail__reader');
        const header = element('header', 'mail__sidebar-header'); header.append(element('h2', 'mail__title', t('title')));
        header.append(button(t('refresh'), () => {void this.reload();}, signal, p.icons.refresh));
        if (this.options.scanners) header.append(button(t('scanners'), () => {void this.options.scanners!().catch(error => this.failure(error, 'scanners.open'));}, signal, p.icons.settings));
        this.source = element('select', 'mail__source'); this.source.setAttribute('aria-label', t('accounts'));
        this.search = element('input', 'mail__search'); this.search.type = 'search'; this.search.placeholder = t('search'); this.search.setAttribute('aria-label', t('search'));
        this.mode = element('select', 'mail__search-mode'); this.mode.setAttribute('aria-label', t('searchMode'));
        for (const value of ['headers', 'content']) {const option = element('option', '', t(value)); option.value = value; this.mode.append(option);}
        this.source.addEventListener('change', () => this.change({sourceId: this.source.value}), {signal});
        this.mode.addEventListener('change', () => this.change({searchMode: this.mode.value as 'headers' | 'content'}), {signal});
        this.search.addEventListener('input', () => {
            this.revision++; clearTimeout(this.timer);
            this.timer = setTimeout(() => this.change({search: this.search.value}), 200);
        }, {signal});
        this.list = element('div', 'mail__list');
        this.alert = element('p', 'mail__alert'); this.alert.setAttribute('role', 'status');
        const pager = element('nav', 'mail__pager'); pager.setAttribute('aria-label', t('pages'));
        this.previous = button(t('previous'), () => this.turn(-1), signal); this.next = button(t('next'), () => this.turn(1), signal);
        this.pageLabel = element('span', 'mail__page'); pager.append(this.previous, this.pageLabel, this.next);
        sidebar.replaceChildren(header, this.source, this.search, this.mode, this.alert, this.list, pager);
        editor.replaceChildren(element('p', 'mail__empty', t('emptyReader')));
    }
    private change(change: Partial<MailQuery>): void {this.query = {...this.query, ...change, page: 1}; this.revision++; void this.refresh();}
    private turn(delta: number): void {this.query.page = Math.max(1, (this.query.page ?? 1) + delta); this.revision++; void this.refresh();}
    private refresh(): Promise<void> {
        if (this.abort.signal.aborted) return Promise.resolve();
        this.dirty = true;
        return this.loading ??= this.drain().finally(() => {this.loading = undefined; if (this.dirty && this.listVisible()) void this.refresh();});
    }
    private async drain(): Promise<void> {
        while (this.dirty && this.listVisible()) {
            this.dirty = false; const revision = this.revision;
            this.options.sidebar.setAttribute('aria-busy', 'true');
            try {
                const page = await this.options.client.queryMail({...this.query});
                if (revision !== this.revision || this.abort.signal.aborted) continue;
                this.query.page = page.page; this.render(page);
            } catch (error) {if (revision === this.revision) this.failure(error, 'mail.query');}
            finally {this.options.sidebar.removeAttribute('aria-busy');}
        }
    }
    private render(page: MailPage): void {
        const t = this.options.presentation.text, selected = this.query.sourceId ?? '';
        const all = element('option', '', `${t('all')} (${page.sources.reduce((total, source) => total + source.count, 0)})`); all.value = '';
        this.source.replaceChildren(all);
        const groups = new Map<string, HTMLOptGroupElement>();
        for (const source of page.sources) {
            let group = groups.get(source.providerId);
            if (!group) {group = element('optgroup', ''); group.label = source.provider; groups.set(source.providerId, group); this.source.append(group);}
            const option = element('option', '', `${source.account} · ${source.name} (${source.count})`); option.value = source.id; group.append(option);
        }
        this.source.value = selected; this.list.replaceChildren(); this.snapshots.clear();
        for (const thread of page.threads) {
            const row = button(thread.subject, () => {void this.openResource(thread.id).catch(error => this.failure(error, 'thread.open'));}, this.abort.signal);
            row.className = 'mail__row'; row.dataset.threadId = thread.id;
            this.snapshots.set(thread.id, thread.readSnapshot);
            row.replaceChildren(element('strong', 'mail__subject', thread.subject), element('span', 'mail__summary',
                [thread.from, thread.date ? formatDateTime(new Date(thread.date)) : '', `${thread.count} ${t('messages')}`].filter(Boolean).join(' · ')));
            this.readStatus(row, thread.unread);
            row.setAttribute('aria-current', String(this.active === thread.id)); this.list.append(row);
        }
        if (!page.threads.length) this.list.append(element('p', 'mail__empty', t('noResults')));
        const pages = Math.max(1, Math.ceil(page.total / page.pageSize)); this.pageLabel.textContent = `${page.page} / ${pages} · ${page.total} ${t('threads')}`;
        this.previous.disabled = page.page <= 1; this.next.disabled = page.page >= pages;
        this.alert.textContent = page.warnings.length ? t('partial') + ' · ' + page.warnings.join(', ') : '';
    }
    private async reload(): Promise<void> {
        try {await this.options.client.refreshMail(); await this.refresh();} catch (error) {this.failure(error, 'mail.refresh');}
    }
    openResource(id: string): Promise<void> {return this.presentThread(id, true);}
    openInitialResource(id: string): Promise<void> {return this.presentThread(id, false);}
    private async presentThread(id: string, confirm: boolean): Promise<void> {
        if (!id || id === '/' || !this.visible || this.abort.signal.aborted) return;
        const revision = ++this.threadRevision;
        this.opening++;
        try {
            const page = this.reader ? await this.reader.open(id) : await this.openFirstThread(id, revision);
            if (!page || revision !== this.threadRevision || this.abort.signal.aborted) return;
            const active = page.id;
            this.active = active; this.options.selected?.(active);
            for (const row of this.list.querySelectorAll<HTMLElement>('[data-thread-id]')) row.setAttribute('aria-current', String(row.dataset.threadId === active));
            if (!confirm) return;
            const confirmation = this.confirmRead(page); this.confirmations.add(confirmation);
            void confirmation.then(() => this.confirmations.delete(confirmation), () => this.confirmations.delete(confirmation));
        } catch (error) {if (revision === this.threadRevision) this.failure(error, 'thread.open');}
        finally {this.opening--;}
    }
    private async openFirstThread(id: string, revision: number): Promise<MailThreadPage | undefined> {
        const [{ThreadReader}, page] = await Promise.all([loadThreadReader(), this.options.client.readThread({id})]);
        if (revision !== this.threadRevision || this.abort.signal.aborted) return;
        this.reader ??= new ThreadReader(this.options, (error, stage) => this.failure(error, stage));
        return this.reader.open(id, page);
    }
    getActiveResourceId(): string {return this.active;}
    firstSidebarResource(): string | undefined {return this.opening ? undefined : this.snapshots.keys().next().value;}
    private readStatus(row: HTMLElement, unread: boolean): void {
        row.dataset.unread = String(unread);
        let status = row.querySelector<HTMLElement>('.mail__read-status');
        if (!status) {status = element('span', 'mail__read-status'); row.append(status);}
        status.textContent = this.options.presentation.text(unread ? 'unread' : 'read');
        row.setAttribute('aria-label', `${row.querySelector('.mail__subject')?.textContent ?? ''} · ${status.textContent}`);
    }
    private async confirmRead(page: MailThreadPage): Promise<void> {
        try {
            await this.options.client.confirmThreadRead({id: page.id, readSnapshot: page.readSnapshot});
            if (this.abort.signal.aborted) return;
            this.revision++;
            if (this.snapshots.get(page.id) === page.readSnapshot) {
                for (const row of this.list.querySelectorAll<HTMLElement>('[data-thread-id]')) if (row.dataset.threadId === page.id) this.readStatus(row, false);
            }
            await this.refresh();
        } catch (error) {
            const code = (error as {code?: string})?.code ?? (error instanceof Error ? error.message : '');
            if (code === 'MAIL_READ_STALE') this.invalidateFromEvents();
            else this.failure(error, 'state.confirm');
        }
    }
    captureRecovery(): unknown {return {...this.query};}
    restoreRecovery(value: unknown): void {
        if (!value || typeof value !== 'object') return;
        const query = value as MailQuery & {source?: string; query?: string};
        this.query = {sourceId: query.sourceId ?? query.source, search: query.search ?? query.query, searchMode: query.searchMode, page: query.page ?? 1};
        this.search.value = this.query.search ?? ''; this.mode.value = this.query.searchMode ?? 'headers'; this.invalidateFromEvents();
    }
    private listVisible(): boolean {return this.visible && this.navigationVisible && !this.abort.signal.aborted;}
    invalidateFromEvents(): void {this.revision++; this.dirty = true; if (this.listVisible()) void this.refresh();}
    setVisible(visible: boolean): void {
        if (!visible) this.threadRevision++;
        this.visible = visible; this.reader?.setVisible(visible);
        if (this.listVisible() && this.dirty) void this.refresh();
    }
    setNavigationVisible(visible: boolean): void {this.navigationVisible = visible; if (this.listVisible() && this.dirty) void this.refresh();}
    suspendForRecovery(): void {this.abort.abort(); clearTimeout(this.timer); this.reader?.suspend();}
    async destroy(): Promise<void> {this.suspendForRecovery(); await this.loading; await this.reader?.destroy(); await Promise.allSettled([...this.confirmations]); await this.options.client.dispose();}
    private failure(error: unknown, stage: string): void {
        if (this.abort.signal.aborted) return;
        const raw = (error as {code?: string})?.code ?? (error instanceof Error ? error.message : '');
        const selection = stage === 'thread.selection';
        const code = selection && /^[A-Z][A-Z0-9_]{0,79}$/.test(raw) ? raw : /^(?:MAIL_[A-Z_]+|CALL_TARGET_UNAVAILABLE|SUBMISSION_UNKNOWN|DOCUMENT_CONTEXT_TOO_LARGE|EACCES|EIO|ENOENT|ECONFLICT|EROFS|ENOSPC|EDQUOT)$/.test(raw) ? raw : 'MAIL_READ_FAILED';
        this.alert.textContent = this.options.presentation.text(selection ? 'selectionFailed' : stage === 'state.confirm' ? 'readStateFailed' : 'failed') + ' · ' + code;
        try {this.options.presentation.diagnostic?.({operation: 'mail.view', operationId: this.options.presentation.createOperationId(), stage, result: 'failure', code, durationMs: 0});} catch { /* Diagnostics do not alter UI recovery. */ }
    }
}
