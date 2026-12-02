// @vitest-environment jsdom
import {expect, it, vi} from 'vitest';
import {MailWorkbench, preloadMailThreadReader} from '../src/ui';
import {fixture} from './fixture';

const loadReader = vi.hoisted(() => vi.fn<() => Promise<void>>());
vi.mock('../src/ui/reader', async importOriginal => {await loadReader(); return importOriginal();});

it('loads only the list until rendering starts, then prepares thread data without waiting for the renderer', async () => {
    let release!: () => void;
    loadReader.mockReturnValue(new Promise(resolve => {release = resolve;}));
    const f = await fixture(1), client = f.open();
    const readThread = vi.spyOn(client, 'readThread');
    const editor = document.createElement('main');
    const mail = new MailWorkbench({client, sidebar: document.createElement('aside'), editor,
        presentation: {text: key => key, icons: {refresh: '', settings: '', fold: '', unfold: '', copy: ''}, createOperationId: () => 'test'}});
    try {
        await mail.start();
        expect(loadReader).not.toHaveBeenCalled();
        expect(readThread).not.toHaveBeenCalled();
        const preload = preloadMailThreadReader();
        const opening = mail.openResource('/first/one/0.email');
        await vi.waitFor(() => expect(loadReader).toHaveBeenCalledOnce());
        expect(readThread).toHaveBeenCalledOnce();
        expect(editor.querySelector('.mail__thread')).toBeNull();
        release();
        await Promise.all([preload, opening]);
        expect(editor.textContent).toContain('secret0');
        expect(readThread).toHaveBeenCalledOnce();
    } finally {release(); await mail.destroy(); await f.manager.dispose();}
});
