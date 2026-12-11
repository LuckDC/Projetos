import { openMailbox } from './mailbox.js';

const mailbox = await openMailbox(1025, (email, link) => console.log(email + '  ' + link));
console.log('Caixa local em smtp://127.0.0.1:' + mailbox.port + ' (domínios .test).');
