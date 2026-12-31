"""Алонсо LIVE: сервер комнаты. Только стандартная библиотека Python 3.10+."""
import asyncio, base64, hashlib, hmac, json, mimetypes, os, secrets, struct, time
from pathlib import Path
from urllib.parse import urlsplit

STATIC = Path(__file__).parent / "static"
HOST_KEY = os.environ.get("HOST_KEY") or secrets.token_urlsafe(9)
CHANNEL = os.environ.get("TWITCH_CHANNEL", "alonsoroma22")
MAX_GUESTS = 2          # ведущий + 2 гостя = 3 человека
MAX_WAITING = 20
PAGES = {"/": "guest.html", "/host": "host.html", "/obs": "obs.html", "/chat": "chat.html"}

clients = {}            # id -> Client
history = []            # общий чат участников
settings = {"layout": "grid", "bg": True, "twitch": True, "roomlock": False, "hostvoice": False}
seq = 0


def ice_servers():
    ice = [{"urls": "stun:stun.l.google.com:19302"}]
    if os.environ.get("TURN_URL"):
        ice.append({"urls": os.environ["TURN_URL"].split(","),
                    "username": os.environ.get("TURN_USER", ""),
                    "credential": os.environ.get("TURN_PASS", "")})
    return ice


class Client:
    def __init__(self, writer):
        global seq
        seq += 1
        self.seq, self.id, self.w = seq, secrets.token_hex(6), writer
        self.role, self.name, self.ok = None, "", False
        self.muted, self.camoff, self.volume, self.last_chat = False, False, 100, 0.0
        self.forced, self.mirror = False, False

    def send(self, msg):
        if self.w.is_closing():
            return
        if self.w.transport.get_write_buffer_size() > 1_000_000:
            self.w.close()
            return
        self.w.write(frame(json.dumps(msg, ensure_ascii=False).encode()))

    def info(self):
        return {"id": self.id, "seq": self.seq, "role": self.role, "name": self.name,
                "muted": self.muted or self.forced, "forced": self.forced,
                "camoff": self.camoff, "mirror": self.mirror, "volume": self.volume}


def frame(data, opcode=1):
    n = len(data)
    if n < 126:
        head = struct.pack("!BB", 0x80 | opcode, n)
    elif n < 65536:
        head = struct.pack("!BBH", 0x80 | opcode, 126, n)
    else:
        head = struct.pack("!BBQ", 0x80 | opcode, 127, n)
    return head + data


async def read_message(reader, writer):
    """Читает одно текстовое сообщение WebSocket; None = соединение закрыто."""
    buf = b""
    while True:
        b1, b2 = await reader.readexactly(2)
        op, n = b1 & 0x0F, b2 & 0x7F
        if n == 126:
            n = struct.unpack("!H", await reader.readexactly(2))[0]
        elif n == 127:
            n = struct.unpack("!Q", await reader.readexactly(8))[0]
        if not b2 & 0x80 or n + len(buf) > 200_000:
            return None
        mask = await reader.readexactly(4)
        data = bytes(c ^ mask[i % 4] for i, c in enumerate(await reader.readexactly(n)))
        if op == 8:
            return None
        if op == 9:
            writer.write(frame(data, 10))
            continue
        if op == 10:
            continue
        buf += data
        if b1 & 0x80:
            return buf.decode("utf-8", "replace")


def members():
    return [c for c in clients.values() if c.ok]


def broadcast_state():
    roster = [c.info() for c in sorted(members(), key=lambda c: c.seq)]
    waiting = [c.info() for c in clients.values() if c.role == "guest" and not c.ok]
    for c in members():
        c.send({"type": "state", "peers": roster, "settings": settings,
                "waiting": waiting if c.role == "host" else []})


VKEY = __import__("secrets").token_hex(8)


def welcome(c):
    c.ok = True
    c.send({"type": "welcome", "vkey": VKEY, "id": c.id, "seq": c.seq, "role": c.role,
            "ice": ice_servers(), "channel": CHANNEL, "history": history})


def drop(c, reason):
    c.send({"type": "bye", "reason": reason})
    c.ok, c.role = False, None
    clients.pop(c.id, None)
    c.w.close()


def join(c, m):
    role = m.get("role")
    if role in ("host", "obs"):
        if not hmac.compare_digest(str(m.get("key", "")).encode(), HOST_KEY.encode()):
            return drop(c, "Неверный ключ ведущего")
        for old in [o for o in clients.values() if o.role == role and o is not c]:
            if role == "host":
                drop(old, "Ведущий зашёл с другой вкладки")
        c.role, c.name = role, str(m.get("name") or "Алонсо")[:24]
        welcome(c)
    elif role == "guest":
        if sum(o.role == "guest" and not o.ok for o in clients.values()) >= MAX_WAITING:
            return drop(c, "Очередь заполнена, попробуй позже")
        c.role, c.name = "guest", str(m.get("name") or "").strip()[:24] or "Гость"
        c.send({"type": "waiting"})
    broadcast_state()


def handle(c, m):
    t = m.get("type")
    if c.role is None:
        if t == "join":
            join(c, m)
        return
    if not c.ok:
        return                                  # очередь ничего не может, кроме как ждать
    target = clients.get(str(m.get("to") or m.get("id") or ""))
    if t == "signal":
        if target and target.ok:
            target.send({"type": "signal", "from": c.id, "data": m.get("data")})
        return
    if t == "chat" and c.role != "obs":
        text = str(m.get("text", "")).strip()[:300]
        now = time.monotonic()
        if text and now - c.last_chat > 0.5 and (c.role == "host" or not settings["roomlock"]):
            c.last_chat = now
            item = {"name": c.name, "role": c.role, "text": text}
            history.append(item)
            del history[:-50]
            for o in members():
                o.send({"type": "chat", **item})
        return
    if t == "self" and c.role != "obs":         # свои кнопки микрофона/камеры
        c.camoff = bool(m.get("camoff"))
        c.muted = bool(m.get("muted"))          # принудительное выключение хранится отдельно
        c.mirror = bool(m.get("mirror"))
    elif c.role != "host":
        return
    elif t == "admit" and target and target.role == "guest" and not target.ok:
        if sum(o.role == "guest" for o in members()) >= MAX_GUESTS:
            return c.send({"type": "toast", "text": "Мест нет: максимум 2 гостя"})
        welcome(target)
    elif t == "kick" and target and target.role == "guest":
        drop(target, "Ведущий отключил тебя от эфира")
    elif t == "mute" and target and target.role == "guest":
        target.forced = bool(m.get("value"))
        target.send({"type": "forcemute", "value": target.forced})
    elif t == "volume" and target:
        try:
            target.volume = max(0, min(100, int(m.get("value"))))
        except (TypeError, ValueError):
            return
    elif t == "setting" and m.get("key") in settings:
        k, v = m["key"], m.get("value")
        if k == "layout" and v in ("grid", "focus"):
            settings[k] = v
        elif k != "layout":
            settings[k] = bool(v)
    elif t == "meme" and m.get("meme") in ("tea", "gomel", "salam", "vsem", "dog"):
        for o in members():
            o.send({"type": "meme", "meme": m["meme"]})
        return
    elif t == "clearchat":
        history.clear()
        for o in members():
            o.send({"type": "clearchat"})
        return
    broadcast_state()


async def websocket(reader, writer, headers):
    origin, host = headers.get("origin"), headers.get("host")
    if origin and urlsplit(origin).netloc != host:
        return writer.close()
    accept = base64.b64encode(hashlib.sha1(
        (headers.get("sec-websocket-key", "") + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").encode()).digest()).decode()
    writer.write(("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                  f"Sec-WebSocket-Accept: {accept}\r\n\r\n").encode())
    c = Client(writer)
    clients[c.id] = c
    try:
        while not writer.is_closing():
            raw = await asyncio.wait_for(read_message(reader, writer), 150)   # фоновые вкладки шлют ping редко
            if raw is None:
                break
            try:
                m = json.loads(raw)
            except ValueError:
                continue
            if isinstance(m, dict):
                handle(c, m)
    except (asyncio.TimeoutError, asyncio.IncompleteReadError, ConnectionError):
        pass
    finally:
        if clients.pop(c.id, None):
            broadcast_state()
        writer.close()


async def serve(reader, writer):
    try:
        head = (await asyncio.wait_for(reader.readuntil(b"\r\n\r\n"), 15)).decode("latin-1")
        first, *lines = head.split("\r\n")
        method, target, _ = first.split(" ", 2)
        headers = {k.strip().lower(): v.strip() for k, v in (l.split(":", 1) for l in lines if ":" in l)}
        path = urlsplit(target).path
        if path == "/ws" and headers.get("upgrade", "").lower() == "websocket":
            return await websocket(reader, writer, headers)
        file = (STATIC / PAGES.get(path, path.removeprefix("/static/"))).resolve()
        if method in ("GET", "HEAD") and file.is_relative_to(STATIC.resolve()) and file.is_file():
            body, code = file.read_bytes(), "200 OK"
            ctype = mimetypes.guess_type(file.name)[0] or "application/octet-stream"
        else:
            body, code, ctype = b"404", "404 Not Found", "text/plain"
        if ctype.startswith("text/") or ctype.endswith("javascript"):
            ctype += "; charset=utf-8"
        writer.write((f"HTTP/1.1 {code}\r\nContent-Type: {ctype}\r\nContent-Length: {len(body)}\r\n"
                      "Cache-Control: no-cache\r\nReferrer-Policy: no-referrer\r\nConnection: close\r\n\r\n").encode())
        if method != "HEAD":
            writer.write(body)
        await writer.drain()
    except (asyncio.TimeoutError, asyncio.IncompleteReadError, asyncio.LimitOverrunError, ValueError, ConnectionError):
        pass
    writer.close()


async def main():
    port = int(os.environ.get("PORT", 8000))
    server = await asyncio.start_server(serve, "0.0.0.0", port)
    print(f"Гостям:   http://localhost:{port}/\nВедущему: http://localhost:{port}/host#{HOST_KEY}", flush=True)
    async with server:
        await server.serve_forever()


if __name__ == "__main__":
    asyncio.run(main())
