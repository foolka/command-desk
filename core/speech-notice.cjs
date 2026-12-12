const http = require('node:http');
const {randomUUID} = require('node:crypto');

// Reserve only this outbound message; a missing ChatVoice never blocks chat delivery.
async function speechNotice(login, text, transport = postNotice) {
  const item = {key: randomUUID(), login, text};
  await transport(item);
  return {
    delivered: message_id => transport({...item, message_id}),
    cancel: () => transport({...item, cancel: true}),
  };
}

// A short loopback-only request cannot leak text to a remote endpoint or follow redirects.
function postNotice(item) {
  return new Promise(resolve => {
    let timer;
    const done = () => { clearTimeout(timer); resolve(); };
    const body = JSON.stringify(item);
    const request = http.request({host: '127.0.0.1', port: 8768, path: '/chat-outgoing', method: 'POST',
      headers: {'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body)}}, response => {
      response.resume();
      response.on('end', done);
      response.on('error', done);
    });
    timer = setTimeout(() => { request.destroy(); done(); }, 250);
    request.on('error', done);
    request.end(body);
  });
}

module.exports = {speechNotice, postNotice};
