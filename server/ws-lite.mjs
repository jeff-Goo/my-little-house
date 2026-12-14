import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_BUFFERED_BYTES = 256 * 1024;
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function frame(opcode, payload) {
  const size = payload.length;
  const header = Buffer.alloc(size < 126 ? 2 : size <= 65535 ? 4 : 10);
  header[0] = 0x80 | opcode;
  if (size < 126) {
    header[1] = size;
  } else if (size <= 65535) {
    header[1] = 126;
    header.writeUInt16BE(size, 2);
  } else {
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(size), 2);
  }
  return Buffer.concat([header, payload]);
}

function validCloseCode(code) {
  return (code >= 1000 && code <= 1014 && ![1004, 1005, 1006].includes(code))
    || (code >= 3000 && code <= 4999);
}

function attachSocket(socket, maxPayloadBytes, clients) {
  const ws = new EventEmitter();
  // Error listeners can be added by callers after the upgrade.
  ws.on('error', () => {});
  let closeSent = false;
  let stopped = false;
  let closeCode = 1006;
  let closeTimer;
  let fragments = [];
  let fragmented = false;
  let messageSize = 0;
  let headerSize = 0;
  const header = Buffer.alloc(14);
  let current;

  function write(opcode, payload) {
    if (socket.destroyed || socket.writableEnded) return false;
    if (socket.writableLength > MAX_BUFFERED_BYTES) {
      socket.destroy();
      return false;
    }
    socket.write(frame(opcode, payload));
    if (socket.writableLength > MAX_BUFFERED_BYTES) socket.destroy();
    return !socket.destroyed;
  }

  function sendClose(payload) {
    closeSent = true;
    write(8, payload);
    closeTimer = setTimeout(() => socket.destroy(), 1000);
    closeTimer.unref();
  }

  function fail(code) {
    stopped = true;
    closeCode = code;
    if (!closeSent) {
      const payload = Buffer.alloc(2);
      payload.writeUInt16BE(code);
      sendClose(payload);
    }
    socket.end();
  }

  ws.isOpen = () => !closeSent && !stopped && !socket.destroyed && !socket.writableEnded;
  ws.sendText = (str) => ws.isOpen() && write(1, Buffer.from(str, 'utf8'));
  ws.sendJson = (obj) => ws.isOpen() && ws.sendText(JSON.stringify(obj));
  ws.ping = () => ws.isOpen() && write(9, Buffer.alloc(0));
  ws.close = (code = 1000, reason = '') => {
    if (!ws.isOpen()) return;
    if (!Number.isInteger(code) || !validCloseCode(code)) throw new RangeError('Invalid close code');
    const text = Buffer.from(reason, 'utf8');
    if (text.length > 123) throw new RangeError('Close reason exceeds 123 bytes');
    const payload = Buffer.alloc(2 + text.length);
    payload.writeUInt16BE(code);
    text.copy(payload, 2);
    sendClose(payload);
  };

  function completeFrame({ opcode, fin, payload }) {
    if (opcode === 8) {
      if (payload.length === 1) return fail(1002);
      const code = payload.length ? payload.readUInt16BE() : 1005;
      if (payload.length && !validCloseCode(code)) return fail(1002);
      try {
        decoder.decode(payload.subarray(2));
      } catch {
        return fail(1007);
      }
      closeCode = code;
      stopped = true;
      if (!closeSent) sendClose(payload);
      socket.end();
      return;
    }
    if (closeSent) return;
    if (opcode === 9) {
      write(10, payload);
      return;
    }
    if (opcode === 10) {
      ws.emit('pong');
      return;
    }

    if (!fin) {
      fragmented = true;
      if (payload.length) fragments.push(payload);
      messageSize += payload.length;
      return;
    }
    const message = fragmented ? Buffer.concat([...fragments, payload], messageSize + payload.length) : payload;
    fragments = [];
    fragmented = false;
    messageSize = 0;
    let str;
    try {
      str = decoder.decode(message);
    } catch {
      return fail(1007);
    }
    ws.emit('message', str);
  }

  function consume(chunk) {
    let offset = 0;
    while (offset < chunk.length && !stopped && !socket.destroyed) {
      if (!current) {
        while (headerSize < 2 && offset < chunk.length) header[headerSize++] = chunk[offset++];
        if (headerSize < 2) return;

        const opcode = header[0] & 15;
        const fin = (header[0] & 128) !== 0;
        const control = opcode >= 8;
        const shortLength = header[1] & 127;
        if ((header[0] & 112) || !(header[1] & 128) || ![0, 1, 2, 8, 9, 10].includes(opcode)
          || (control && (!fin || shortLength > 125))
          || (!control && !closeSent && (opcode === 0) !== fragmented)) return fail(1002);
        const maskOffset = shortLength < 126 ? 2 : shortLength === 126 ? 4 : 10;
        const headerEnd = maskOffset + 4;
        const copied = chunk.copy(header, headerSize, offset, offset + headerEnd - headerSize);
        headerSize += copied;
        offset += copied;
        if (headerSize < headerEnd) return;

        let size = shortLength;
        if (shortLength === 126) {
          size = header.readUInt16BE(2);
          if (size < 126) return fail(1002);
        } else if (shortLength === 127) {
          const extendedSize = header.readBigUInt64BE(2);
          if (extendedSize < 65536n || (header[2] & 128)) return fail(1002);
          if (extendedSize > BigInt(maxPayloadBytes)) return fail(1009);
          size = Number(extendedSize);
        }
        if (!control && messageSize + size > maxPayloadBytes) return fail(1009);
        if (opcode === 2) return fail(1003);
        current = { opcode, fin, maskOffset, payload: Buffer.allocUnsafe(size), filled: 0 };
      }

      const { payload, maskOffset } = current;
      const end = Math.min(payload.length, current.filled + chunk.length - offset);
      while (current.filled < end) {
        const index = current.filled++;
        payload[index] = chunk[offset++] ^ header[maskOffset + (index & 3)];
      }
      if (current.filled === payload.length) {
        const completed = current;
        current = undefined;
        headerSize = 0;
        completeFrame(completed);
      }
    }
  }

  clients.add(ws);
  socket.on('error', error => ws.emit('error', error));
  socket.on('end', () => socket.destroy());
  socket.on('close', () => {
    clearTimeout(closeTimer);
    stopped = true;
    clients.delete(ws);
    ws.emit('close', closeCode);
  });
  socket.on('data', consume);
  socket.setTimeout(0);
  socket.setNoDelay(true);
  return { ws, consume };
}

export function createWebSocketServer({ maxPayloadBytes = 32768, maxConnections = 128 } = {}) {
  const clients = new Set();
  let closed = false;

  function handleUpgrade(req, socket, head) {
    const reject = (status, extra = '') => {
      socket.on('error', () => {});
      socket.end(`HTTP/1.1 ${status}\r\n${extra}Connection: close\r\nContent-Length: 0\r\n\r\n`, () => socket.destroy());
    };
    if (closed || clients.size >= maxConnections) return reject('503 Service Unavailable');
    const key = req.headers['sec-websocket-key'];
    const connection = req.headers.connection?.split(',').some(value => value.trim().toLowerCase() === 'upgrade');
    if (req.method !== 'GET' || req.headers.upgrade?.trim().toLowerCase() !== 'websocket'
      || !connection || !key || !/^[A-Za-z0-9+/]{22}==$/.test(key)
      || Buffer.from(key, 'base64').toString('base64') !== key) return reject('400 Bad Request');
    if (req.headers['sec-websocket-version'] !== '13') {
      return reject('426 Upgrade Required', 'Sec-WebSocket-Version: 13\r\n');
    }

    const accept = createHash('sha1').update(key + GUID).digest('base64');
    socket.pause();
    const { ws, consume } = attachSocket(socket, maxPayloadBytes, clients);
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n'
      + `Sec-WebSocket-Accept: ${accept}\r\n\r\n`);
    queueMicrotask(() => {
      if (head?.length) consume(head);
      if (!socket.destroyed) socket.resume();
    });
    return ws;
  }

  function close() {
    closed = true;
    for (const ws of clients) ws.close(1001, 'Server closing');
  }

  return { handleUpgrade, clients, close };
}
