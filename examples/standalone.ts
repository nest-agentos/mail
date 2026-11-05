import {createVFS, MemoryBackend} from '@nestos/vfs-core';
import {MailArchive} from '@nestos/mail';

const {manager} = await createVFS({rootBackend: new MemoryBackend()});
const files = await manager.openFileSystem('/emails'), storage = await manager.openFileSystem('/index');
const archive = new MailArchive({files, storage, indexPath: '/mail.seq', createOperationId: () => 'example'});
try {
    await files.driver.createFile({parentPath: '/inbox', name: '.mail-source.json', recursive: true,
        content: JSON.stringify({format: 'nestos.mail-source', version: 1, name: 'Inbox',
            provider: {id: 'example', name: 'Example'}, account: {id: 'reader', name: 'reader@example.test'}})});
    await files.driver.createFile({parentPath: '/inbox', name: 'welcome.email',
        content: 'Subject: Welcome\nFrom: sender@example.test\nTo: reader@example.test\n\nSearchable message body'});
    const page = await archive.queryMail({search: 'Welcome'});
    console.log(JSON.stringify({total: page.total, subjects: page.threads.map(thread => thread.subject)}));
    if (page.total !== 1) throw new Error('Expected one indexed thread');
} finally {await archive.dispose(); await manager.dispose();}
