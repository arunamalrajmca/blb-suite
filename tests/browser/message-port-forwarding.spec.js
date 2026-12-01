const { test, expect } = require('./fixtures');

test('real browser forwards a transferred MessagePort through two workers', async ({ page }) => {
  await page.route('https://example.com/message-port-forwarding.html', route => route.fulfill({
    status:200,
    contentType:'text/html; charset=utf-8',
    body:'<!doctype html><html><head><title>MessagePort forwarding</title></head><body><main>MessagePort forwarding fixture</main></body></html>'
  }));
  await page.goto('https://example.com/message-port-forwarding.html', {waitUntil:'domcontentloaded'});
  const received = await page.evaluate(async () => {
    const sinkSource = `
      self.onmessage = event => {
        if (event.data?.type !== 'attach' || !event.ports[0]) return;
        const port = event.ports[0];
        port.onmessage = message => self.postMessage({
          type: 'received',
          payload: message.data
        });
        port.start();
        self.postMessage({type:'sink-ready'});
      };
    `;
    const relaySource = `
      let sink;
      self.onmessage = event => {
        if (event.data?.type === 'configure') {
          sink = new Worker(event.data.sinkUrl);
          sink.onmessage = message => self.postMessage(message.data);
          return;
        }
        if (event.data?.type !== 'attach' || !event.ports[0] || !sink) return;
        const inbound = event.ports[0];
        inbound.onmessage = message => {
          const forwardedPort = message.ports[0];
          if (!forwardedPort) return;
          sink.postMessage({type:'attach'}, [forwardedPort]);
        };
        inbound.start();
      };
    `;
    const sinkUrl = URL.createObjectURL(new Blob([sinkSource], {type:'text/javascript'}));
    const relayUrl = URL.createObjectURL(new Blob([relaySource], {type:'text/javascript'}));
    const relay = new Worker(relayUrl);
    try {
      const ready = new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('sink worker did not become ready')), 5000);
        relay.onmessage = event => {
          if (event.data?.type === 'sink-ready') {
            clearTimeout(timeout);
            resolve();
          }
        };
        relay.onerror = event => { clearTimeout(timeout); reject(new Error(event.message)); };
      });
      relay.postMessage({type:'configure', sinkUrl});
      const firstHop = new MessageChannel();
      const secondHop = new MessageChannel();
      relay.postMessage({type:'attach'}, [firstHop.port2]);
      firstHop.port1.postMessage({kind:'forward-port'}, [secondHop.port2]);
      await ready;

      const response = new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('forwarded port did not deliver payload')), 5000);
        relay.onmessage = event => {
          if (event.data?.type !== 'received') return;
          clearTimeout(timeout);
          resolve(event.data);
        };
      });
      secondHop.port1.postMessage('payload-delivered-through-two-workers');
      return await response;
    } finally {
      relay.terminate();
      URL.revokeObjectURL(relayUrl);
      URL.revokeObjectURL(sinkUrl);
    }
  });
  expect(received).toEqual({
    type:'received',
    payload:'payload-delivered-through-two-workers'
  });
});
